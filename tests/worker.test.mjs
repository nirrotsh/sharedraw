import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { randomBytes } from "node:crypto";

// The harness is loaded only into an isolated Miniflare instance. It invokes
// the actual alarm and scheduled handlers, with no test routes in the bundle.
const harness = `
import worker, {Room} from "./index.js";
export class LocalRoom extends Room {
 async exerciseExpiry(){
   const now=Date.now()
   await this.initialize({id:"old",title:"Private",created:now,expires:now+60000},{id:"test",email:"test@example.com"},"interview",[])
   const storage=this.ctx.storage
   storage.sql.exec("UPDATE meta SET value=json_set(value,'$.board.expires',0)")
   const remove=storage.deleteAll.bind(storage)
   let failed=false
   storage.deleteAll=async()=>{throw Error("simulated failure")}
   try{await this.alarm()}catch(e){failed=e.message==="simulated failure"}
   storage.deleteAll=remove
   await this.alarm()
   const exists=storage.sql.exec("SELECT name FROM sqlite_master WHERE name='meta'").toArray().length
   return {failed,exists}
 }
}
export default {
 async fetch(request,env){
 const path=new URL(request.url).pathname
 if(path==='/test-expire')return Response.json(await env.ROOMS.getByName('old').exerciseExpiry())
 if(path==='/test-sweep'){await worker.scheduled({},env);return new Response("done")}
 return worker.fetch(request,env)
 }
}
`;
test("hosted Worker gates OTP delivery, rejects foreign origins, and expires data independently", async (t) => {
  const origin = "https://board.example.com",
    deliveries = [];
  let rejectDelivery = false;
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: [
        { type: "ESModule", path: "harness.js", contents: harness },
        {
          type: "ESModule",
          path: "index.js",
          contents: readFileSync(".wrangler/bundle/index.js", "utf8"),
        },
      ],
      compatibilityDate: "2026-06-01",
      compatibilityFlags: ["nodejs_compat"],
      bindings: {
        APP_ORIGIN: origin,
        HOST_EMAILS: "host@example.com",
        BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
        EMAIL_FROM: "test@example.com",
        RESEND_API_KEY: "fake",
      },
      d1Databases: ["DB"],
      durableObjects: { ROOMS: { className: "LocalRoom", useSQLite: true } },
      ratelimits: {
        AUTH_LIMIT: { namespace_id: "8317", simple: { limit: 30, period: 60 } },
      },
      outboundService: async (req) => {
        assert.equal(req.url, "https://api.resend.com/emails");
        deliveries.push(await req.json());
        if (rejectDelivery) return Response.json({}, { status: 403 });
        return Response.json({ id: "mock" });
      },
    }),
  );
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  for (const file of readdirSync("migrations").sort()) {
    for (const statement of readFileSync("migrations/" + file, "utf8")
      .split(";")
      .filter((s) => s.trim()))
      await db.prepare(statement).run();
  }
  const send = (email, ip, source = origin) =>
    mf.dispatchFetch(origin + "/api/auth/email-otp/send-verification-otp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: source,
        "CF-Connecting-IP": ip,
      },
      body: JSON.stringify({ email, type: "sign-in" }),
    });
  const host = "host@example.com";
  assert.equal(
    (await send(host, "192.0.2.1", "https://elsewhere.example.com")).status,
    403,
  );
  assert.equal((await send("other@example.com", "192.0.2.1")).status, 403);
  assert.equal(deliveries.length, 0);
  const results = await Promise.all([
    send(host, "192.0.2.1"),
    send(host.toUpperCase(), "192.0.2.2"),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 429]);
  assert.equal(deliveries.length, 1);
  const ok = results.find((r) => r.ok);
  assert.equal(ok.headers.get("cache-control"), "no-store");
  assert.equal((await ok.json()).code, undefined);
  const otp = deliveries[0].text.match(/[0-9]{6}/)[0];
  const signin = await mf.dispatchFetch(
    origin + "/api/auth/sign-in/email-otp",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: origin,
        "CF-Connecting-IP": "192.0.2.1",
      },
      body: JSON.stringify({ email: host, otp }),
    },
  );
  assert.equal(signin.status, 200);
  assert.ok(signin.headers.get("set-cookie")?.includes("HttpOnly"));
  await db.prepare("UPDATE otp_delivery SET last_send=0,window_start=0").run();
  rejectDelivery = true;
  const rejected = await send(host, "192.0.2.3");
  assert.equal(rejected.status, 502);
  assert.match((await rejected.json()).error, /could not be sent/);
  assert.equal((await send(host, "192.0.2.4")).status, 429);
  await db.prepare("UPDATE otp_delivery SET last_send=0,window_start=0").run();
  await db
    .prepare(
      "INSERT INTO boards VALUES('old','host','old',0,1),('active','host','new',0,9999999999999)",
    )
    .run();
  assert.deepEqual(
    await (await mf.dispatchFetch(origin + "/test-expire")).json(),
    { failed: true, exists: 0 },
  );
  assert.equal((await mf.dispatchFetch(origin + "/test-sweep")).status, 200);
  assert.equal(
    (await db.prepare("SELECT count(*) AS n FROM otp_delivery").first()).n,
    0,
  );
  assert.deepEqual((await db.prepare("SELECT id FROM boards").all()).results, [
    { id: "active" },
  ]);
});
