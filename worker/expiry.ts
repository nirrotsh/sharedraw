// Both cleanup paths are idempotent. A D1 outage cannot block room erasure.
export async function sweepDirectory(db: D1Database, now: number) {
  await db.prepare("DELETE FROM boards WHERE expires <= ?").bind(now).run();
  await db
    .prepare("DELETE FROM otp_delivery WHERE last_send <= ?")
    .bind(now - 900000)
    .run();
}
export async function handleAlarm(
  storage: Pick<DurableObjectStorage, "deleteAll" | "setAlarm">,
  sockets: WebSocket[],
  expires: number,
  now: number,
) {
  const expired = expires <= now;
  let next = expires;
  for (const socket of sockets) {
    let until = 0;
    if (!expired) {
      try {
        const lease = socket.deserializeAttachment()?.until;
        if (Number.isFinite(lease)) until = lease;
      } catch {
        /* An unreadable lease must be reauthorized. */
      }
    }
    if (expired || until <= now) {
      try {
        socket.close(
          expired ? 4003 : 4001,
          expired ? "Expired" : "Renew session",
        );
      } catch {
        /* A closing socket must not prevent cleanup. */
      }
    } else next = Math.min(next, until);
  }
  if (expired) await storage.deleteAll();
  else if (next !== Number.MAX_SAFE_INTEGER) await storage.setAlarm(next);
}
