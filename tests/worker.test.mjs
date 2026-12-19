import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";

// The harness is loaded only into an isolated Miniflare instance. It invokes
// the actual alarm and scheduled handlers, with no test routes in the bundle.
const harness = `
import worker, {Room} from "./index.js";
export class LocalRoom extends Room {
 async exerciseExpiry(){
   const now=Date.now()
   await this.initialize({id:"old",title:"Private",created:now,expires:now+60000},{id:"test",name:"Test"},"interview",[])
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
test("host registration, key replacement, revocation and room cleanup", async (t) => {
  const origin = "https://board.example.com";
  const key = randomBytes(32).toString("hex");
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
        HOST_KEY_HASH: createHash("sha256").update(key).digest("hex"),
        BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
      },
      d1Databases: ["DB"],
      durableObjects: { ROOMS: { className: "LocalRoom", useSQLite: true } },
      ratelimits: {
        AUTH_LIMIT: { namespace_id: "8317", simple: { limit: 30, period: 60 } },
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
  const post = (path, body, cookie = "", source = origin) =>
    mf.dispatchFetch(origin + "/api/" + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: source,
        Cookie: cookie,
        "CF-Connecting-IP": "192.0.2.1",
      },
      body: JSON.stringify(body),
    });
  const login = async (key) => {
    const r = await post("auth/host", { key });
    assert.equal(r.status, 200);
    const cookie = r.headers.get("set-cookie");
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /Secure/i);
    return cookie.split(";")[0];
  };
  assert.equal(
    (await post("auth/host", { key }, "", "https://other.example.com")).status,
    403,
  );
  assert.equal((await post("auth/host", { key: "local-demo" })).status, 403);
  const owner = await login(key);
  const add = { action: "add", name: "Alex" };
  const created = await (await post("hosts", add, owner)).json();
  assert.ok(created.key);
  assert.equal((await post("hosts", add, owner)).status, 409);
  const host = await login(created.key);
  assert.equal((await post("hosts", add, host)).status, 403);
  const { id } = await (
    await post("boards", { title: "Private" }, host)
  ).json();
  assert.ok(id);
  assert.equal(
    (await post("boards/" + id + "/invite", { role: "viewer" }, owner)).status,
    403,
  );
  const hosts = await (
    await mf.dispatchFetch(origin + "/api/hosts", {
      headers: { Cookie: owner },
    })
  ).json();
  assert.equal(hosts.length, 1);
  assert.equal(hosts[0].key, undefined);
  const target = hosts[0].id;
  const rotated = await (
    await post("hosts", { id: target, action: "rotate" }, owner)
  ).json();
  assert.equal((await post("auth/host", { key: created.key })).status, 403);
  assert.equal(
    (await post("boards", { title: "Old session" }, host)).status,
    401,
  );
  const newCookie = await login(rotated.key);
  assert.equal(
    (await post("boards/" + id + "/invite", { role: "editor" }, newCookie))
      .status,
    200,
  );
  assert.equal(
    (await post("hosts", { action: "revoke", id: target }, owner)).status,
    200,
  );
  assert.equal((await post("auth/host", { key: rotated.key })).status, 403);
  assert.equal(
    (await post("boards", { title: "Revoked" }, newCookie)).status,
    401,
  );
  assert.equal(
    (
      await post("boards/" + id + "/join", {
        name: "Guest",
        code: "AAAA-BBBB-CCCC",
      })
    ).status,
    404,
  );
  await db.prepare("DELETE FROM boards").run();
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
