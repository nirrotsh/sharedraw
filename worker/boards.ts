import { day } from "../src/shared";
import { legacyHost, displayName } from "./access";
import { failure } from "./http";
import type { Env } from "./index";

const batchSize = 20;
type Owner = { id: string; name: string; until: number };

export async function listBoards(env: Env, userId: string) {
  const { results } = await env.DB.prepare(
    `SELECT b.id,b.title,b.created,b.updated_at AS updated,
        NULLIF(b.expires,?) AS expires,u.name AS owner,
        CASE WHEN b.owner=? THEN 'owner' ELSE m.role END AS role
        FROM boards b JOIN user u ON u.id=b.owner
        LEFT JOIN board_members m ON m.board_id=b.id AND m.user_id=?
        WHERE b.lifecycle='active' AND b.expires>? AND (b.owner=? OR b.id IN (SELECT board_id FROM board_members WHERE user_id=?))
        ORDER BY COALESCE(m.last_opened_at,b.updated_at) DESC`,
  )
    .bind(Number.MAX_SAFE_INTEGER, userId, userId, Date.now(), userId, userId)
    .all();
  return Response.json(results);
}

export async function recordVisit(env: Env, id: string, userId: string) {
  try {
    await env.DB.prepare(
      "UPDATE board_members SET last_opened_at=? WHERE board_id=? AND user_id=?",
    )
      .bind(Date.now(), id, userId)
      .run();
  } catch {
    console.warn("Board visit time unavailable");
  }
}

export async function createBoard(
  env: Env,
  actor: Owner,
  body: Record<string, unknown>,
) {
  const title = String(body.title ?? "")
    .trim()
    .slice(0, 90);
  if (!title) return failure("Give the board a name.");
  const id = crypto.randomUUID(),
    created = Date.now(),
    expires =
      body.temporary === true ? created + 7 * day : Number.MAX_SAFE_INTEGER;
  const inserted = await env.DB.prepare(
    `INSERT INTO boards(id,owner,title,created,expires,updated_at,lifecycle)
      SELECT ?,?,?,?,?,?,'creating' WHERE (SELECT COUNT(*) FROM boards WHERE owner=? AND expires>? AND lifecycle!='deleting')<100`,
  )
    .bind(id, actor.id, title, created, expires, created, actor.id, created)
    .run();
  if (!inserted.meta.changes)
    return failure("Delete a board to stay within the 100-board limit.", 409);
  try {
    await env.ROOMS.getByName(id).initialize(
      { id, title, created, expires },
      actor,
      String(body.prompt ?? "").slice(0, 2000),
      String(body.tasks ?? "")
        .split("\n")
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 12),
    );
    const ready = await env.DB.prepare(
      "UPDATE boards SET lifecycle='active' WHERE id=? AND lifecycle='creating'",
    )
      .bind(id)
      .run();
    if (!ready.meta.changes)
      return failure("Board creation expired. Try again.", 503);
  } catch {
    // Never erase a board whose activation may have committed despite a lost response.
    await markDeleting(env, id, actor.id, "creating");
    return failure(
      "Could not confirm board creation. Refresh your boards before retrying.",
      503,
    );
  }
  return Response.json({ id });
}
// Only active boards are discoverable. A durable state transition precedes
// each cross-store operation so the scheduled handler can finish interrupted work.
type Pending = {
  id: string;
  owner: string;
  lifecycle: "deleting" | "claiming";
};
async function finish(env: Env, job: Pending, name: string) {
  const { id, owner, lifecycle } = job;
  try {
    const room = env.ROOMS.getByName(id);
    if (lifecycle === "deleting") {
      await room.erase();
      await env.DB.prepare(
        "DELETE FROM boards WHERE id=? AND lifecycle='deleting'",
      )
        .bind(id)
        .run();
    } else {
      if (!(await room.claim(owner, name))) return false;
      await env.DB.prepare(
        "UPDATE boards SET lifecycle='active' WHERE id=? AND owner=? AND lifecycle='claiming'",
      )
        .bind(id, owner)
        .run();
    }
    return true;
  } catch {
    console.warn("Board operation pending", lifecycle);
    return false;
  }
}

async function markDeleting(
  env: Env,
  id: string,
  owner: string,
  from: "active" | "creating",
) {
  const changed = await env.DB.prepare(
    "UPDATE boards SET lifecycle='deleting' WHERE id=? AND owner=? AND lifecycle=?",
  )
    .bind(id, owner, from)
    .run();
  if (!changed.meta.changes) return null;
  return finish(env, { id, owner, lifecycle: "deleting" }, "");
}

export async function removeBoard(env: Env, id: string, owner: string) {
  const done = await markDeleting(env, id, owner, "active");
  if (done === null) return failure("Board unavailable.", 404);
  return Response.json(
    { ok: true, pending: !done },
    { status: done ? 200 : 202 },
  );
}

export async function claimBoards(env: Env, key: unknown, actor: Owner) {
  const previous = await legacyHost(env, key);
  const invalid = () =>
    failure(
      "Check your key or whether the boards have already expired or moved.",
      403,
    );
  if (!previous) return invalid();
  // A single conditional update prevents simultaneous claims by different users.
  const { results } = await env.DB.prepare(
    `UPDATE boards SET owner=?,lifecycle='claiming'
    WHERE owner=? AND expires>? AND lifecycle='active' RETURNING id,owner,lifecycle`,
  )
    .bind(actor.id, previous, Date.now())
    .all<Pending>();
  if (!results.length) return invalid();
  let pending = results.length;
  for (const job of results.slice(0, batchSize)) {
    if (await finish(env, job, actor.name)) pending--;
  }
  return Response.json(
    { count: results.length, pending },
    { status: pending ? 202 : 200 },
  );
}

export async function retryBoardChanges(env: Env, now: number) {
  await env.DB.prepare(
    "UPDATE boards SET lifecycle='deleting' WHERE lifecycle='creating' AND created<?",
  )
    .bind(now - 15 * 60000)
    .run();
  const { results } = await env.DB.prepare(
    `SELECT b.id,b.owner,b.lifecycle,u.name FROM boards b
    LEFT JOIN user u ON b.owner=u.id WHERE lifecycle IN ('deleting','claiming')
    ORDER BY attempted_at,created LIMIT ?`,
  )
    .bind(batchSize)
    .all<Pending & { name: string }>();
  if (!results.length) return;
  // Rotate failed jobs behind other pending work, even on a worker timeout.
  await env.DB.prepare(
    "UPDATE boards SET attempted_at=? WHERE id IN (SELECT value FROM json_each(?)) AND lifecycle IN ('deleting','claiming')",
  )
    .bind(now, JSON.stringify(results.map((job) => job.id)))
    .run();
  for (const job of results)
    await finish(env, job, displayName(job.name) || "Participant");
}
