import type {
  ApiFailure,
  BoardEntry,
  Created,
  ClaimResult,
  RoomResults,
} from "../src/contracts";
import { day } from "../src/shared";
import { legacyHost, displayName } from "./access";
import {
  boardFailures,
  completeDeletion,
  type ClaimOutcome,
} from "./lifecycle";
import { votingDiagram } from "./votingDiagram";
import type { BoardInput } from "./validation";
import type { Env } from "./index";

export function boardFailure(code: keyof typeof boardFailures) {
  const [status, error] = boardFailures[code];
  return Response.json({ error, code } satisfies ApiFailure, { status });
}

const batchSize = 20;
type Owner = { id: string; name: string; until: number };

export async function listBoards(env: Env, userId: string) {
  const { results } = await env.DB.prepare(
    `SELECT b.id,b.title,b.created,b.closed,b.updated_at AS updated,
        NULLIF(b.expires,?) AS expires,u.name AS owner,
        CASE WHEN b.owner=? THEN 'owner' ELSE m.role END AS role
        FROM boards b JOIN user u ON u.id=b.owner
        LEFT JOIN board_members m ON m.board_id=b.id AND m.user_id=?
        WHERE b.lifecycle='active' AND b.expires>? AND (b.owner=? OR b.id IN (SELECT board_id FROM board_members WHERE user_id=?))
        ORDER BY COALESCE(m.last_opened_at,b.updated_at) DESC`,
  )
    .bind(Number.MAX_SAFE_INTEGER, userId, userId, Date.now(), userId, userId)
    .all<Omit<BoardEntry, "closed"> & { closed: number | null }>();

  // Older boards only recorded closure in the room. Cache each successful
  // lookup once, without overwriting an interview that ended during the read.
  const legacy = results.filter((b) => b.role === "owner" && b.closed === null);
  for (let i = 0; i < legacy.length; i += batchSize) {
    const batch = legacy.slice(i, i + batchSize);
    await Promise.allSettled(
      batch.map(async (b) => {
        const closed = await env.ROOMS.getByName(b.id).interviewClosed();
        if (closed !== null) b.closed = Number(closed);
      }),
    );
    const updates = batch
      .filter((b) => b.closed !== null)
      .map((b) =>
        env.DB.prepare(
          "UPDATE boards SET closed=? WHERE id=? AND closed IS NULL",
        ).bind(b.closed, b.id),
      );
    if (updates.length)
      await env.DB.batch(updates).catch(() =>
        console.warn("Interview status cache unavailable"),
      );
  }
  return Response.json(
    results.map(
      (b) =>
        ({
          ...b,
          closed: b.closed === null ? null : Boolean(b.closed),
        }) satisfies BoardEntry,
    ),
  );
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

export async function createBoard(env: Env, actor: Owner, body: BoardInput) {
  const { title } = body;
  const id = crypto.randomUUID(),
    created = Date.now(),
    expires =
      body.temporary === true ? created + 7 * day : Number.MAX_SAFE_INTEGER;
  try {
    let exercise;
    if ("sourceId" in body) {
      const source = await env.DB.prepare(
        "SELECT id FROM boards WHERE id=? AND owner=? AND lifecycle='active' AND expires>?",
      )
        .bind(body.sourceId, actor.id, created)
        .first<string>("id");
      if (!source) return boardFailure("unavailable");
      exercise = await env.ROOMS.getByName(source).exercise(
        actor.id,
        body.includeDrawing === true,
      );
      if (!exercise) return boardFailure("unavailable");
    } else {
      exercise = {
        elements: body.drawing === "eurovision" ? votingDiagram(created) : [],
        prompt: body.prompt ?? "",
        tasks: (body.tasks ?? "")
          .split("\n")
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 12),
      };
    }
    const inserted = await env.DB.prepare(
      `INSERT INTO boards(id,owner,title,created,expires,updated_at,lifecycle,closed)
      SELECT ?,?,?,?,?,?,'creating',0 WHERE (SELECT COUNT(*) FROM boards WHERE owner=? AND expires>? AND lifecycle!='deleting')<100`,
    )
      .bind(id, actor.id, title, created, expires, created, actor.id, created)
      .run();
    if (!inserted.meta.changes) return boardFailure("quota");
    await env.ROOMS.getByName(id).initialize(
      { id, title, created, expires },
      actor,
      exercise.prompt,
      exercise.tasks,
      exercise.elements,
    );
    const ready = await env.DB.prepare(
      "UPDATE boards SET lifecycle='active' WHERE id=? AND lifecycle='creating'",
    )
      .bind(id)
      .run();
    if (!ready.meta.changes) return boardFailure("creationExpired");
  } catch {
    // Never erase a board whose activation may have committed despite a lost response.
    try {
      await markDeleting(env, id, actor.id, "creating");
    } catch {
      // D1 can still be down. The scheduled sweep reclaims stale reservations.
      console.warn("Board creation cleanup deferred");
    }
    return boardFailure("creationUnconfirmed");
  }
  return Response.json({ id } satisfies Created);
}
// Only active boards are discoverable. A durable state transition precedes
// each cross-store operation so the scheduled handler can finish interrupted work.
type Pending = {
  id: string;
  owner: string;
  lifecycle: "deleting" | "claiming";
};
async function finishDeletion(env: Env, id: string) {
  const result = await completeDeletion({
    eraseRoom: () => env.ROOMS.getByName(id).erase(),
    async removeRecord() {
      await env.DB.prepare(
        "DELETE FROM boards WHERE id=? AND lifecycle='deleting'",
      )
        .bind(id)
        .run();
    },
  });
  if (result.status === "pending")
    console.warn("Board deletion pending", result.step);
  return result;
}

async function finishClaim(
  env: Env,
  { id, owner }: Pending,
  name: string,
): Promise<ClaimOutcome> {
  let step: "transfer" | "directory" = "transfer";
  try {
    const outcome = await env.ROOMS.getByName(id).claim(owner, name);
    step = "directory";
    if (outcome === "missing") {
      // A room with no state has nothing to transfer. Never erase room data
      // or touch a row that another worker has already activated.
      await env.DB.prepare(
        "DELETE FROM boards WHERE id=? AND owner=? AND lifecycle='claiming'",
      )
        .bind(id, owner)
        .run();
      return { status: "unavailable", reason: outcome };
    }
    if (outcome === "expired") {
      await env.DB.prepare(
        "UPDATE boards SET lifecycle='deleting' WHERE id=? AND owner=? AND lifecycle='claiming'",
      )
        .bind(id, owner)
        .run();
      return { status: "unavailable", reason: outcome };
    }
    const activation = await env.DB.prepare(
      "UPDATE boards SET lifecycle='active' WHERE id=? AND owner=? AND lifecycle='claiming' AND expires>?",
    )
      .bind(id, owner, Date.now())
      .run();
    if (activation.meta.changes) return { status: "claimed" };

    // A scheduled retry may have completed the claim or started expiry.
    const state = await env.DB.prepare(
      "SELECT lifecycle FROM boards WHERE id=? AND owner=? AND expires>?",
    )
      .bind(id, owner, Date.now())
      .first<string>("lifecycle");
    if (state === "active") return { status: "claimed" };
    if (state !== "claiming")
      return { status: "unavailable", reason: "superseded" };
  } catch {
    // A failed RPC or directory write leaves a durable reservation.
  }
  console.warn("Board claim pending", step);
  return { status: "pending", step };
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
  return finishDeletion(env, id);
}

export async function removeBoard(env: Env, id: string, owner: string) {
  let result;
  try {
    result = await markDeleting(env, id, owner, "active");
  } catch {
    console.warn("Board deletion transition unconfirmed");
    return boardFailure("deletionUnconfirmed");
  }
  if (result === null) return boardFailure("unavailable");
  const done = result.status === "deleted";
  return Response.json(
    { ok: true, pending: !done } satisfies RoomResults<never>["delete"],
    { status: done ? 200 : 202 },
  );
}

export async function claimBoards(env: Env, key: unknown, actor: Owner) {
  let jobs: Pending[];
  try {
    const previous = await legacyHost(env, key);
    if (!previous) return boardFailure("invalidClaim");
    // A single conditional update prevents simultaneous claims by different users.
    const { results } = await env.DB.prepare(
      `UPDATE boards SET owner=?,lifecycle='claiming'
    WHERE owner=? AND expires>? AND lifecycle='active' RETURNING id,owner,lifecycle`,
    )
      .bind(actor.id, previous, Date.now())
      .all<Pending>();
    jobs = results;
  } catch {
    console.warn("Board claim transition unconfirmed");
    return boardFailure("claimUnconfirmed");
  }
  if (!jobs.length) return boardFailure("invalidClaim");
  const progress = {
    claimed: 0,
    pending: Math.max(0, jobs.length - batchSize),
    unavailable: 0,
  };
  for (const job of jobs.slice(0, batchSize)) {
    const outcome = await finishClaim(env, job, actor.name);
    progress[outcome.status]++;
  }
  return Response.json(
    {
      count: progress.claimed + progress.pending,
      ...progress,
    } satisfies ClaimResult,
    { status: progress.pending ? 202 : 200 },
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
  for (const job of results) {
    if (job.lifecycle === "deleting") await finishDeletion(env, job.id);
    else await finishClaim(env, job, displayName(job.name) || "Participant");
  }
}
