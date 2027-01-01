// Both cleanup paths are idempotent. A D1 outage cannot block room erasure.
export async function sweepDirectory(db: D1Database, now: number) {
  // Keep the retry record until room storage has actually been erased.
  await db
    .prepare(
      "UPDATE boards SET lifecycle='deleting' WHERE expires<=? AND lifecycle!='deleting'",
    )
    .bind(now)
    .run();
  await db.prepare("DELETE FROM invitations WHERE expires<=?").bind(now).run();
  await db
    .prepare("DELETE FROM otp_delivery WHERE last_send <= ?")
    .bind(now - 900000)
    .run();
}
type AlarmStorage = Pick<DurableObjectStorage, "getAlarm" | "setAlarm">;

export async function scheduleEarlier(storage: AlarmStorage, at: number) {
  const pending = await storage.getAlarm();
  if (pending === null || pending > at) await storage.setAlarm(at);
}

export function closeLease(ws: WebSocket, expired: boolean) {
  try {
    ws.close(expired ? 4003 : 4001, expired ? "Expired" : "Renew session");
  } catch {
    // A failed transport must not interrupt delivery to the remaining peers.
  }
}

export function hasConnectionSlot(
  sockets: WebSocket[],
  user: string,
  now: number,
) {
  let total = 0,
    personal = 0;
  for (const ws of sockets) {
    if (ws.readyState !== 1) continue;
    const lease = ws.deserializeAttachment();
    if (!Number.isFinite(lease?.until) || lease.until <= now) {
      closeLease(ws, lease?.guestUntil <= now);
      continue;
    }
    total++;
    if (lease.user === user) personal++;
  }
  return total < 64 && personal < 5;
}

export async function handleAlarm(
  storage: AlarmStorage & Pick<DurableObjectStorage, "deleteAll">,
  sockets: WebSocket[],
  expires: number,
  now: number,
) {
  const expired = expires <= now;
  let next = expires;
  for (const socket of sockets) {
    let until = 0,
      guestExpired = false;
    if (!expired) {
      try {
        const lease = socket.deserializeAttachment();
        guestExpired = lease?.guestUntil <= now;
        if (Number.isFinite(lease?.until)) until = lease.until;
      } catch {
        /* An unreadable lease must be reauthorized. */
      }
    }
    if (expired || guestExpired || until <= now) {
      closeLease(socket, expired || guestExpired);
    } else next = Math.min(next, until);
  }
  if (expired) await storage.deleteAll();
  else if (next !== Number.MAX_SAFE_INTEGER)
    await scheduleEarlier(storage, next);
}
