import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mockGoogle, migrate } from "./google.mjs";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";

// The harness is loaded only into an isolated Miniflare instance. It invokes
// the actual alarm and scheduled handlers, with no test routes in the bundle.
const harness = `
export {Inbox} from "./index.js";
import worker, {Room} from "./index.js";
export class LocalRoom extends Room {
 async exerciseRetention(){
   const now=Date.now()
   await this.initialize({id:"retention",title:"Test",created:now,expires:Number.MAX_SAFE_INTEGER},{id:"host",name:"Host"},"",[])
   const invite=await this.fetch(new Request("https://room/invite",{method:"POST",headers:{"X-Actor":JSON.stringify({id:"host"})},body:JSON.stringify({role:"viewer",guest:true,hours:1,name:"Guest"})}))
   if(!invite.ok)throw Error("Invite failed")
   const storage=this.ctx.storage
   const scheduled=await storage.getAlarm()
   const grants=()=>JSON.parse(storage.sql.exec("SELECT value FROM meta").one().value).grants
   const expected=grants()[1].expires
   const {code,id}=await invite.json()
   const result=await this.redeem(code,null,"guest","host",id)
   const shortened=!result.error && grants()[1].expires<expected && await storage.getAlarm()===grants()[1].expires
   storage.sql.exec("UPDATE meta SET value=json_set(value,'$.grants[1].expires',0)")
   storage.sql.exec("UPDATE meta SET value=json_insert(value,'$.grants[#]',json(?),'$.grants[#]',json(?))",JSON.stringify({id:"expired",role:"editor",expires:0}),JSON.stringify({id:"later",role:"viewer",expires:now+60000}))
   await storage.deleteAlarm()
   await this.alarm()
   return {shortened,scheduled:scheduled===expected,remaining:grants().map(g=>g.user||g.id),rescheduled:(await storage.getAlarm())===now+60000}
 }
 async exerciseBudget(){
   const now=Date.now()
   await this.initialize({id:"budget",title:"Test",created:now,expires:now+60000},{id:"host",name:"Host"},"",[])
   const clock=Date.now
   let closed=0
   const ws={deserializeAttachment:()=>({user:"host",until:now+60000,peer:{role:"host",id:"peer"}}),close(code){closed=code}}
   const raw=JSON.stringify({type:"pointer",x:1,y:2,padding:"界".repeat(130000)})
   try{
     Date.now=()=>now
     for(let i=0;i<10;i++)this.webSocketMessage(ws,raw)
     Date.now=()=>now+1000
     for(let i=0;i<10;i++)this.webSocketMessage(ws,raw)
     const before=closed
     this.webSocketMessage(ws,raw)
     return {before,after:closed}
   }finally{Date.now=clock}
 }
 async exerciseFrameAccess(){
   const now=Date.now()
   await this.initialize({id:"frames",title:"Frames",created:now,expires:now+60000},{id:"old",name:"Old"},"",[])
   const guest={id:"invite",user:"guest",name:"Guest",role:"editor",guestHours:1,expires:now+30000}
   this.ctx.storage.sql.exec("UPDATE meta SET value=json_insert(value,'$.grants[#]',json(?))",JSON.stringify(guest))
   const pointer=(user,role="host",until=now+120000,x=1)=>{
     let closed=0
     const socket={
       deserializeAttachment:()=>({user,until,peer:{id:"peer",role}}),
       close(code){closed=code}
     }
     const {reads}=this.measureFrames(socket,{type:"pointer",x,y:2},1)
     return {closed,reads}
   }
   const first=pointer("old")
   const warm=pointer("old")
   const expired=pointer("old","host",0).closed
   const farEditor=pointer("guest","editor",undefined,1e8).closed
   const editor=pointer("guest","editor").closed
   // Advance time only during synchronous frames, keeping the socket lease valid.
   const clock=Date.now
   let grantExpired,boardExpired
   try{
     Date.now=()=>guest.expires
     grantExpired=pointer("guest","editor").closed
     Date.now=()=>now+60000
     boardExpired=pointer("old").closed
   }finally{Date.now=clock}
   const post=async(action,body)=>{
     const response=await this.fetch(new Request("https://room/"+action,{
       method:"POST",headers:{"X-Actor":JSON.stringify({id:"old"})},body:JSON.stringify(body)
     }))
     if(!response.ok) throw Error("Failed "+action)
   }
   await post("access",{id:guest.id,role:"viewer"})
   const demoted=pointer("guest","editor").closed
   const farViewer=pointer("guest","viewer",undefined,-1e8).closed
   const viewer=pointer("guest","viewer").closed
   await post("end",{})
   const ended=pointer("guest","viewer").closed
   pointer("old")
   await this.claim("new","New")
   const revoked=pointer("old").closed,accepted=pointer("new").closed
   await this.erase()
   const erased=pointer("new").closed
   return {first,warm,expired,editor,farEditor,farViewer,grantExpired,boardExpired,demoted,viewer,ended,revoked,accepted,erased}
 }
 async claim(owner,name){
   if(this.ctx.storage.kv.get("unavailable")) throw Error("simulated room outage")
   const result=await super.claim(owner,name)
   const race=this.ctx.storage.kv.get("race")
   if(race){
     // Simulate the scheduled worker finishing expiry or activation during the RPC.
     const sql=race.expire
       ? "UPDATE boards SET lifecycle='deleting',expires=0 WHERE id=?"
       : "UPDATE boards SET lifecycle='active' WHERE id=?"
     await this.env.DB.prepare(sql).bind(race.id).run()
   }
   return result
 }
 async setRace(id,mode){
   if(mode==="room-expired"){
     this.ctx.storage.sql.exec("UPDATE meta SET value=json_set(value,'$.board.expires',0)")
     return
   }
   this.ctx.storage.kv.put("race",{id,expire:mode==="expire"})
 }
 legacyActive(){
   return this.ctx.getWebSockets().some(ws=>ws.readyState===1)
 }
 async erase(){
   if(this.ctx.storage.kv.get("unavailable")) throw Error("simulated unavailable room")
   await super.erase()
 }
 async setOutage(on){
   this.ctx.storage.kv.put("unavailable",on)
 }
 // Instrument only the synchronous handler. Exclude harness setup and verification.
 measureFrames(socket,message,count){
   const sql=this.ctx.storage.sql
   const exec=sql.exec
   const stats={reads:0,writes:0}
   sql.exec=(query,...args)=>{
     if(query.startsWith("SELECT")) stats.reads++
     else stats.writes++
     return exec.call(sql,query,...args)
   }
   try{
     const raw=JSON.stringify(message)
     for(let i=0;i<count;i++) this.webSocketMessage(socket,raw)
     return stats
   }finally{
     sql.exec=exec
   }
 }
 draw(elements,failSave){
   const storage=this.ctx.storage.sql
   const state=JSON.parse(storage.exec("SELECT value FROM meta").one().value)
   const time=Date.now()
   const socket={
     deserializeAttachment:()=>({until:time+60000,user:state.grants[0].user,peer:{role:"host"}}),
     send(){},
     close(){throw Error("Drawing rejected")}
   }
   const pointers=this.measureFrames(socket,{type:"pointer",x:10,y:20},20)
   if(failSave){
     const exec=storage.exec
     storage.exec=(query,...args)=>{
       if(query.startsWith("INSERT OR REPLACE INTO meta")) throw Error("metadata outage")
       return exec.call(storage,query,...args)
     }
     try{
       this.webSocketMessage(socket,JSON.stringify({type:"patch",elements}))
       throw Error("Expected metadata write")
     }catch(error){
       if(error.message!=="metadata outage") throw error
     }finally{storage.exec=exec}
     return this.measureFrames(socket,{type:"pointer",x:1,y:2},1)
   }
   const patch=this.measureFrames(socket,{type:"patch",elements},1)
   const replay=this.measureFrames(socket,{type:"patch",elements},1)
   const {version}=JSON.parse(storage.exec("SELECT value FROM shapes WHERE id=?",elements[0].id).one().value)
   return {time,version,pointers,patch,replay}
 }
 async flushDirectory(){
   await this.alarm()
 }
 async addLegacyEditor(){
   this.ctx.storage.sql.exec("UPDATE meta SET value=json_insert(value,'$.grants[#]',json(?))",JSON.stringify({id:"legacy-grant",name:"Old editor",role:"editor",user:"legacy-editor"}))
 }
 async expireInvitation(){
   const sockets=this.ctx.getWebSockets()
   const deadline=JSON.parse(this.ctx.storage.sql.exec("SELECT value FROM meta").one().value).grants[1].expires
   for(const ws of sockets) {
     const lease=ws.deserializeAttachment()
     if(lease.guestUntil!==deadline || lease.until>deadline) throw Error("Guest lease exceeds grant")
     ws.serializeAttachment({...lease,until:0,guestUntil:0})
   }
   this.ctx.storage.sql.exec("UPDATE meta SET value=json_set(value,'$.grants[1].expires',0)")
 }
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
 async fetch(request,env,ctx){
 const path=new URL(request.url).pathname
 if(path==='/test-retention')return Response.json(await env.ROOMS.getByName('retention').exerciseRetention())
 if(path==='/test-budget')return Response.json(await env.ROOMS.getByName('budget').exerciseBudget())
 if(path==='/test-frame-access')return Response.json(await env.ROOMS.getByName('frames').exerciseFrameAccess())
 if(path==='/test-outage'){
   const query=new URL(request.url).searchParams
   await env.ROOMS.getByName(query.get("id")).setOutage(query.has("on"))
   return new Response("done")
 }
 if(path==='/test-draw'){
   const id=new URL(request.url).searchParams.get("id")
   return Response.json(await env.ROOMS.getByName(id).draw(await request.json(),new URL(request.url).searchParams.has("failSave")))
 }
 if(path==='/test-flush'){
   await env.ROOMS.getByName(new URL(request.url).searchParams.get("id")).flushDirectory()
   return new Response("done")
 }
 if(path==='/test-legacy'){
   const now=Date.now(),id=crypto.randomUUID(),owner=new URL(request.url).searchParams.get("owner") || "sharedraw-owner"
   await env.DB.prepare("INSERT INTO user(id,email,name,emailVerified,createdAt,updatedAt) VALUES(?,?,?,0,?,?) ON CONFLICT(id) DO NOTHING").bind(owner,owner+"@hosts.invalid","Owner",now,now).run()
   await env.DB.prepare("INSERT INTO boards(id,owner,title,created,expires) VALUES(?,?,?,?,?)").bind(id,owner,"Legacy",now,now+60000).run()
   const room=env.ROOMS.getByName(id)
   await room.initialize({id,title:"Legacy",created:now,expires:now+60000},{id:owner,name:"Owner"},"keep",[])
   const race=new URL(request.url).searchParams.get("race")
   if(race) await room.setRace(id,race)
   return Response.json({id})
 }
 if(path==='/test-legacy-status'){
   const room=env.ROOMS.getByName(new URL(request.url).searchParams.get("id"))
   const actor=encodeURIComponent(JSON.stringify({id:"legacy-editor",until:Date.now()+60000}))
   const membership=await room.fetch("https://room/member",{method:"POST",headers:{"X-Actor":actor},body:"{}"})
   return Response.json({active:await room.legacyActive(),...await membership.json()})
 }
 if(path==='/test-legacy-live'){
   const room=env.ROOMS.getByName(new URL(request.url).searchParams.get("id"))
   await room.addLegacyEditor()
   const actor=encodeURIComponent(JSON.stringify({id:"legacy-editor",until:Date.now()+60000}))
   return room.fetch("https://room/live",{headers:{"X-Actor":actor,Upgrade:"websocket"}})
 }
 if(path==='/test-invitation'){
   const room=env.ROOMS.getByName(new URL(request.url).searchParams.get("id"))
   await room.expireInvitation()
   await room.flushDirectory()
   return new Response("done")
 }
 if(path==='/test-expire')return Response.json(await env.ROOMS.getByName('old').exerciseExpiry())
 if(path==='/test-sweep'){await worker.scheduled({},env);return new Response("done")}
 // Test-only fault injection around the actual D1 binding.
 const fault=new URL(request.url).searchParams.get("storageFault")
 if(fault){
   const db=env.DB
   const wrapper=Object.create(db)
   wrapper.prepare=(query)=>{
     if(fault==="lookup"&&query.startsWith("SELECT owner FROM boards JOIN"))throw Error("private lookup error")
     const statement=db.prepare(query)
     if(fault==="lost-claim"&&query.startsWith("UPDATE boards SET owner=")){
       return {bind(...args){return {async all(){await statement.bind(...args).all();throw Error("response lost")}}}}
     }
     return statement
   }
   return worker.fetch(request,{...env,DB:wrapper},ctx)
 }
 return worker.fetch(request,env,ctx)
 }
}
`;
test("verified accounts, board permissions and room cleanup", async (t) => {
  const origin = "https://board.example.com";
  const key = randomBytes(32).toString("hex");
  const messages = [];
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      outboundService: mockGoogle(messages),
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
        GOOGLE_CLIENT_ID: "google-test",
        GOOGLE_CLIENT_SECRET: "test-secret",
        HOST_KEY_HASH: createHash("sha256").update(key).digest("hex"),
        BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
      },
      d1Databases: ["DB"],
      durableObjects: {
        INBOXES: { className: "Inbox", useSQLite: true },
        ROOMS: { className: "LocalRoom", useSQLite: true },
      },
      ratelimits: {
        BOARD_LIMIT: {
          namespace_id: "8318",
          simple: { limit: 120, period: 60 },
        },
        AUTH_LIMIT: { namespace_id: "8317", simple: { limit: 30, period: 60 } },
      },
    }),
  );
  t.after(() => mf.dispose());
  const db = await migrate(mf);
  await t.test(
    "the invitation sweep can look up expired invitations by deadline",
    async () => {
      const plan = await db
        .prepare("EXPLAIN QUERY PLAN DELETE FROM invitations WHERE expires<=?")
        .bind(Date.now())
        .all();
      assert.match(
        plan.results.map((row) => row.detail).join(" "),
        /SEARCH invitations USING (?:COVERING )?INDEX invitation_expiry/,
      );
    },
  );
  await t.test(
    "permanent rooms erase expired invitations and guests and reschedule",
    async () => {
      assert.deepEqual(
        await (await mf.dispatchFetch(origin + "/test-retention")).json(),
        {
          shortened: true,
          scheduled: true,
          remaining: ["host", "later"],
          rescheduled: true,
        },
      );
    },
  );
  await t.test(
    "a socket cannot spend its entire frame budget on large payloads",
    async () => {
      assert.deepEqual(
        await (await mf.dispatchFetch(origin + "/test-budget")).json(),
        { before: 0, after: 4013 },
      );
    },
  );
  await t.test(
    "cached frames enforce expiry, role changes, interview end, claim and erasure",
    async () => {
      const result = await mf.dispatchFetch(origin + "/test-frame-access");
      assert.deepEqual(await result.json(), {
        first: { closed: 0, reads: 1 },
        warm: { closed: 0, reads: 0 },
        editor: 0,
        farEditor: 0,
        farViewer: 0,
        grantExpired: 4003,
        boardExpired: 4003,
        demoted: 4003,
        viewer: 0,
        ended: 4003,
        expired: 4001,
        revoked: 4003,
        accepted: 0,
        erased: 4003,
      });
    },
  );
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
  const get = (path, cookie = "") =>
    mf.dispatchFetch(origin + "/api/" + path, { headers: { Cookie: cookie } });
  await t.test("API successes and errors prevent caching", async () => {
    for (const [response, status] of [
      [await get("me"), 200],
      [await get("boards"), 401],
      [await post("claim", {}, "", "https://other.example.com"), 403],
    ]) {
      assert.equal(response.status, status);
      assert.equal(response.headers.get("Cache-Control"), "no-store");
    }
  });
  for (const route of [
    "sign-in/email",
    "sign-up/email",
    "request-password-reset",
    "reset-password",

    "host",
  ]) {
    assert.equal((await post("auth/" + route, {})).status, 404, route);
  }
  for (const route of ["verify-email", "reset-password/test"]) {
    assert.equal((await get("auth/" + route)).status, 404, route);
  }
  assert.equal(
    (await post("auth/sign-in/social", {}, "", "https://other.example.com"))
      .status,
    403,
  );
  const cookies = (response) =>
    response.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
  assert.equal((await post("auth/link-social", {})).status, 401);
  const google = async (name, verified = true, gmail = false) => {
    const session = gmail ? await google(name) : "";
    const start = await post(
      gmail ? "auth/link-social" : "auth/sign-in/social",
      {
        callbackURL: "/board/return",
      },
      session,
    );
    const url = new URL((await start.json()).url);
    assert.equal(url.hostname, "accounts.google.com");
    const identity = {
      gmail,
      hd: "example.com",
      sub: name,
      email_verified: verified,
      email: name + "@example.com",
      name,
      nonce: url.searchParams.get("nonce"),
    };
    const callback = new URL(url.searchParams.get("redirect_uri"));
    callback.searchParams.set("state", url.searchParams.get("state"));
    callback.searchParams.set("code", JSON.stringify(identity));
    const response = await mf.dispatchFetch(callback.href, {
      redirect: "manual",
      headers: { Cookie: cookies(start) + (session ? "; " + session : "") },
    });
    assert.equal(response.status, 302);
    if (!verified) return cookies(response);
    assert.equal(
      new URL(response.headers.get("location"), origin).pathname,
      "/board/return",
      response.headers.get("location"),
    );
    if (gmail) return session;
    const cookie = response.headers
      .getSetCookie()
      .find((value) => value.includes("session_token"));
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /Secure/i);
    return cookies(response);
  };
  const unverified = await google("Unverified", false);
  assert.equal((await get("boards", unverified)).status, 401);
  await t.test("board throttling is isolated by account", async () => {
    const limited = await google("Limited");
    const other = await google("Other");
    const board = "boards/" + crypto.randomUUID();
    // Allow one window rollover during the burst or the isolation checks.
    for (let i = 0; i < 242; i++) {
      const response = await get("boards", limited);
      if (response.status === 200) continue;
      assert.equal(response.status, 429);
      assert.ok(i >= 120);
      assert.equal(response.headers.get("Retry-After"), "60");
      assert.equal((await get("boards", other)).status, 200);
      assert.equal(
        (await post(board + "/renew", { peer: "p" }, limited)).status,
        404,
      );
      assert.equal((await get(board + "/live", limited)).status, 426);
      // Only accept the checks if the original account is still throttled.
      const probe = await get("boards", limited);
      if (probe.status === 429) return;
      assert.equal(probe.status, 200);
    }
    assert.fail("could not verify isolation within a throttled window");
  });
  await t.test("rotating guest and board IDs share one IP budget", async () => {
    for (let i = 0; i < 241; i++) {
      const response = await mf.dispatchFetch(
        origin +
          "/api/boards/" +
          crypto.randomUUID() +
          "/people?guest=" +
          crypto.randomUUID(),
        { headers: { "CF-Connecting-IP": "192.0.2.90" } },
      );
      if (response.status === 429) {
        assert.ok(i >= 120);
        return;
      }
      assert.equal(response.status, 404);
    }
    assert.fail("guest budget never enforced");
  });
  await t.test(
    "revoked sessions free inbox capacity on the next upgrade",
    async () => {
      const first = await google("Capacity");
      const second = await google("Capacity");
      const connect = (Cookie) =>
        mf.dispatchFetch(origin + "/api/invitations/live", {
          headers: { Upgrade: "websocket", Origin: origin, Cookie },
        });
      const sockets = [];
      for (let i = 0; i < 32; i++) {
        const { webSocket } = await connect(first);
        webSocket.accept();
        sockets.push(webSocket);
      }
      assert.equal((await connect(second)).status, 429);
      assert.equal((await post("auth/sign-out", {}, first)).status, 200);
      const replacement = await connect(second);
      assert.equal(replacement.status, 101);
      replacement.webSocket.accept();
      replacement.webSocket.close();
      for (const socket of sockets) socket.close();
    },
  );
  await t.test(
    "Workspace invitation delivery, recipient binding, resend, decline and acceptance",
    async () => {
      const sender = await google("Sender", true, true),
        other = await google("Other");
      const settings = async () => (await get("sharing", sender)).json();
      assert.equal((await settings()).connected, true);
      const { id } = await (
        await post("boards", { title: "Confidential" }, sender)
      ).json();
      const path = "boards/" + id + "/";
      const send = (resend) =>
        post(
          path + "mail",
          { email: "Recipient@example.com", role: "editor", resend },
          sender,
        );
      const recipient = await google("Recipient");
      const subscribe = (Cookie, Origin = origin) =>
        mf.dispatchFetch(origin + "/api/invitations/live", {
          headers: { Upgrade: "websocket", Origin, Cookie },
        });
      assert.equal((await subscribe("")).status, 401);
      assert.equal(
        (await subscribe(recipient, "https://other.example")).status,
        403,
      );
      const stale = await google("Recipient");
      const revoked = (await subscribe(stale)).webSocket;
      const signals = [];
      revoked.addEventListener("message", (event) => signals.push(event.data));
      const closed = new Promise((resolve) =>
        revoked.addEventListener("close", (event) => resolve(event.code), {
          once: true,
        }),
      );
      revoked.accept();
      assert.equal((await post("auth/sign-out", {}, stale)).status, 200);
      const live = (await subscribe(recipient)).webSocket;
      const updates = [];
      live.addEventListener("message", (event) => updates.push(event.data));
      live.accept();
      assert.equal((await send()).status, 200);
      assert.equal(await closed, 4001);
      assert.deepEqual(signals, []);
      revoked.close();
      const inbox = async () => (await get("invitations", recipient)).json();
      const [first] = await inbox();
      assert.equal(first.board, id);
      assert.match(
        messages[0],
        /From: sender@example.com\r\nTo: recipient@example.com/,
      );
      assert.ok(messages[0].includes("?invitation=" + first.id));
      assert.ok(!messages[0].includes("Confidential"));
      const code = messages[0].match(/Access key: ([A-Z0-9-]+)/)[1];
      assert.equal((await post(path + "join", { code }, other)).status, 403);
      const decide = (id, accept, who = recipient) =>
        post(path + "respond", { id, accept }, who);
      assert.equal((await decide(first.id, true, other)).status, 403);
      assert.equal((await send(first.id)).status, 200);
      assert.equal(
        (await post(path + "join", { code }, recipient)).status,
        403,
      );
      assert.equal((await decide((await inbox())[0].id, false)).status, 200);
      assert.deepEqual(await inbox(), []);
      assert.equal((await send()).status, 200);
      assert.equal((await decide((await inbox())[0].id, true)).status, 200);
      assert.deepEqual(await inbox(), []);
      assert.deepEqual((await settings()).recent, ["recipient@example.com"]);
      assert.deepEqual(updates, Array(5).fill("changed"));
      live.close();
      assert.equal((await send()).status, 400);
      const inviteOther = () =>
        post(
          path + "mail",
          { email: "other@example.com", role: "viewer" },
          sender,
        );
      assert.equal((await inviteOther()).status, 200);
      const [pending] = await (await get("invitations", other)).json();
      await post(path + "access", { id: pending.id, role: "remove" }, sender);
      assert.equal((await decide(pending.id, true, other)).status, 403);
      assert.equal((await inviteOther()).status, 200);
      const key = messages.at(-1).match(/Access key: ([A-Z0-9-]+)/)[1];
      assert.equal(
        (await post(path + "join", { code: key }, other)).status,
        200,
      );
      assert.equal(
        (await post(path + "join", { code: key }, other)).status,
        403,
      );
      await post("forget", { email: "other@example.com" }, sender);
      await post("forget", { email: "recipient@example.com" }, sender);
      assert.deepEqual((await settings()).recent, []);
      assert.equal(
        (
          await post(
            path + "mail",
            { email: "fail@example.com", role: "editor" },
            sender,
          )
        ).status,
        502,
      );
      await post(path + "end", {}, sender);
      assert.deepEqual(
        await (await get("invitations", await google("Fail"))).json(),
        [],
      );
      await post("disconnect", {}, sender);
      assert.equal((await settings()).connected, false);
      await post(path + "delete", {}, sender);
    },
  );
  const owner = await google("Nir");
  assert.equal((await (await get("me", owner)).json()).user.name, "Nir");
  const editor = await google("Alex");
  const boards = async (cookie) => (await get("boards", cookie)).json();
  await t.test(
    "failed activation and failed cleanup still return a recoverable error",
    async () => {
      await db.exec(
        "CREATE TRIGGER fail_creation BEFORE UPDATE OF lifecycle ON boards WHEN OLD.lifecycle='creating' BEGIN SELECT RAISE(ABORT, 'outage'); END;",
      );
      try {
        const failed = await post("boards", { title: "Interrupted" }, owner);
        assert.equal(failed.status, 503);
        const error = await failed.json();
        assert.equal(error.code, "creationUnconfirmed");
        assert.match(error.error, /Refresh your boards/);
        assert.deepEqual(await boards(owner), []);
      } finally {
        await db.exec("DROP TRIGGER fail_creation");
        await db.exec("UPDATE boards SET created=0 WHERE lifecycle='creating'");
        await mf.dispatchFetch(origin + "/test-sweep");
      }
      assert.equal(
        await db
          .prepare("SELECT 1 FROM boards WHERE lifecycle='creating'")
          .first(),
        null,
      );
    },
  );
  const { id } = await (
    await post("boards", { title: "Private" }, owner)
  ).json();
  assert.ok(id);
  assert.equal((await boards(owner))[0].expires, null);
  assert.equal((await boards(await google("Nir")))[0].id, id);
  const path = "boards/" + id + "/";
  await t.test(
    "malformed inputs cannot create, mutate or delete boards",
    async () => {
      for (const [route, body] of [
        ["boards", { title: ["bad"] }],
        [path + "member", { lookupOnly: "false" }],
        [path + "invite", { role: "editor", guest: "false" }],
        [path + "renew", { peer: [] }],
        [path + "delete", { id: "another" }],
      ])
        assert.equal((await post(route, body, owner)).status, 400, route);
      assert.deepEqual(
        (await boards(owner)).map((b) => b.id),
        [id],
      );
    },
  );
  await t.test(
    "timestamp retry records the latest accepted drawing",
    async () => {
      const rectangle = {
        type: "rectangle",
        id: "A",
        version: 1,
        versionNonce: 2,
        index: "a0",
        isDeleted: false,
        x: 0,
        y: 0,
        width: 60,
        height: 30,
        angle: 0,
        strokeColor: "#111111",
        backgroundColor: "transparent",
        fillStyle: "solid",
        strokeWidth: 2,
        strokeStyle: "solid",
        roundness: null,
        roughness: 1,
        opacity: 100,
        seed: 4,
        updated: 100,
        locked: false,
        link: null,
        frameId: null,
        groupIds: [],
        boundElements: null,
      };
      const sqlite = {};
      const draw = async (version) => {
        const result = await mf.dispatchFetch(origin + "/test-draw?id=" + id, {
          method: "POST",
          body: JSON.stringify([{ ...rectangle, version }]),
        });
        assert.equal(result.status, 200);
        const edit = await result.json();
        assert.equal(edit.version, version);
        const { pointers, patch, replay } = edit;
        t.diagnostic(
          "Room SQLite statements " +
            JSON.stringify({ version, pointers, patch, replay }),
        );
        assert.equal(pointers.writes, 0);
        // Only initial load and a successful alarm flush require fresh metadata.
        assert.equal(pointers.reads, version === 2 ? 0 : 1);
        // Only the first patch needs to hydrate the scene.
        assert.equal(patch.reads, version === 1 ? 1 : 0);
        assert.equal(patch.writes, 2);
        assert.equal(replay.reads, 0);
        assert.equal(replay.writes, 0);
        const phase = ["cold", "warm", "after flush"][version - 1];
        sqlite[phase] = { pointers, patch, replay };
        return edit.time;
      };
      const flush = async () =>
        assert.equal(
          (await mf.dispatchFetch(origin + "/test-flush?id=" + id)).status,
          200,
        );
      const before = (await boards(owner))[0].updated;
      await db.exec(
        "CREATE TRIGGER fail_timestamp BEFORE UPDATE OF updated_at ON boards BEGIN SELECT RAISE(ABORT, 'outage'); END;",
      );
      let firstEdit;
      try {
        firstEdit = await draw(1);
        await flush();
        assert.equal((await boards(owner))[0].updated, before);
      } finally {
        await db.exec("DROP TRIGGER fail_timestamp");
      }
      const secondEdit = await draw(2);
      assert.ok(secondEdit > firstEdit);
      await flush();
      assert.ok((await boards(owner))[0].updated >= secondEdit);
      const thirdEdit = await draw(3);
      if (process.env.SQLITE_REPORT)
        writeFileSync(process.env.SQLITE_REPORT, JSON.stringify(sqlite));
      await flush();
      assert.ok((await boards(owner))[0].updated >= thirdEdit);

      // A failed save must discard the mutated snapshot before the next frame.
      const retry = await mf.dispatchFetch(
        origin + "/test-draw?failSave&id=" + id,
        {
          method: "POST",
          body: JSON.stringify([{ ...rectangle, version: 4 }]),
        },
      );
      assert.deepEqual(await retry.json(), { reads: 1, writes: 0 });
    },
  );
  const invite = await (
    await post(path + "invite", { role: "editor" }, owner)
  ).json();
  assert.equal((await post(path + "join", invite)).status, 401);
  // A successful grant survives a failed D1 write. The room alarm retries
  // directory and timestamp writes against the latest room state.
  await db.exec(
    "CREATE TRIGGER fail_join BEFORE INSERT ON board_members BEGIN SELECT RAISE(ABORT, 'outage'); END;",
  );
  assert.equal((await post(path + "join", invite, editor)).status, 200);
  assert.deepEqual(await boards(editor), []);
  await db.exec("DROP TRIGGER fail_join");
  await db.exec("UPDATE boards SET updated_at=0");
  assert.equal((await post(path + "timer", {}, owner)).status, 200);
  assert.equal(
    (await mf.dispatchFetch(origin + "/test-flush?id=" + id)).status,
    200,
  );
  assert.ok((await boards(owner))[0].updated > 0);
  assert.equal((await boards(editor))[0].role, "editor");
  await t.test(
    "only the owner can revoke access and ownership is protected",
    async () => {
      const { people } = await (await get(path + "people", owner)).json();
      const host = people.find((person) => person.role === "host");
      const remove = (actor, id) =>
        post(path + "access", { id, role: "remove" }, actor);
      assert.equal((await remove(editor, invite.id)).status, 403);
      assert.equal((await remove(editor, host.id)).status, 403);
      assert.equal((await remove(owner, host.id)).status, 403);
      const after = await (await get(path + "people", owner)).json();
      assert.deepEqual(after.people, people);
    },
  );
  // A failed usage metric must not prevent a valid member opening a board.
  await db.exec(
    "CREATE TRIGGER fail_open BEFORE UPDATE OF last_opened_at ON board_members BEGIN SELECT RAISE(ABORT, 'outage'); END;",
  );
  const opened = await post(path + "member", {}, editor);
  assert.equal(opened.status, 200);
  assert.equal((await opened.json()).member, true);
  await db.exec("DROP TRIGGER fail_open");
  assert.equal((await post(path + "delete", {}, editor)).status, 403);
  assert.equal(
    (await post(path + "access", { id: invite.id, role: "viewer" }, owner))
      .status,
    200,
  );
  assert.equal((await boards(editor))[0].role, "viewer");
  assert.equal(
    (await post(path + "access", { id: invite.id, role: "remove" }, owner))
      .status,
    200,
  );
  assert.deepEqual(await boards(editor), []);
  assert.deepEqual(await (await post(path + "member", {}, editor)).json(), {
    member: false,
  });
  assert.equal((await post(path + "join", invite, editor)).status, 403);
  const second = await (
    await post(path + "invite", { role: "viewer" }, owner)
  ).json();
  assert.equal((await post(path + "join", second, editor)).status, 200);
  assert.equal((await boards(editor)).length, 1);
  await t.test(
    "failed deletion transition leaves the active board intact",
    async () => {
      await db.exec(
        "CREATE TRIGGER fail_start_delete BEFORE UPDATE OF lifecycle ON boards WHEN NEW.lifecycle='deleting' BEGIN SELECT RAISE(ABORT, 'private storage details'); END;",
      );
      try {
        const response = await post(path + "delete", {}, owner);
        assert.equal(response.status, 503);
        const result = await response.json();
        assert.equal(result.code, "deletionUnconfirmed");
        assert.doesNotMatch(result.error, /private storage/);
        assert.equal((await post(path + "member", {}, owner)).status, 200);
      } finally {
        await db.exec("DROP TRIGGER fail_start_delete");
      }
    },
  );
  const lookup = await post(path + "delete?storageFault=lookup", {}, owner);
  assert.equal(lookup.status, 503);
  assert.equal((await lookup.json()).code, "deletionUnconfirmed");
  // A D1 failure after erasing the room must not leave a permanent board.
  await db.exec(
    "CREATE TRIGGER fail_delete BEFORE DELETE ON boards BEGIN SELECT RAISE(ABORT, 'outage'); END;",
  );
  assert.equal((await post(path + "delete", {}, owner)).status, 202);
  assert.deepEqual(await boards(owner), []);
  assert.equal((await post(path + "member", {}, owner)).status, 404);
  assert.deepEqual(await boards(editor), []);
  const repeated = await post(path + "delete", {}, owner);
  assert.equal(repeated.status, 404);
  assert.equal((await repeated.json()).code, "unavailable");
  await db.exec("DROP TRIGGER fail_delete");
  await mf.dispatchFetch(origin + "/test-sweep");
  assert.equal(
    await db.prepare("SELECT 1 FROM boards WHERE id=?").bind(id).first(),
    null,
  );
  assert.deepEqual(await boards(owner), []);
  assert.equal((await post(path + "member", {}, owner)).status, 404);
  assert.equal(
    await db
      .prepare("SELECT 1 FROM board_members WHERE board_id=?")
      .bind(id)
      .first(),
    null,
  );

  const temporary = await (
    await post("boards", { title: "Interview", temporary: true }, owner)
  ).json();
  const [entry] = await boards(owner);
  assert.equal(entry.expires - entry.created, 7 * 86400000);
  const shortPath = "boards/" + temporary.id + "/";
  const guestInvite = { role: "editor", guest: true, name: "Alex" };
  assert.equal(
    (await post(shortPath + "invite", { ...guestInvite, hours: 0 }, owner))
      .status,
    400,
  );
  for (const invalid of [
    { hours: 25 },
    { hours: 1.5 },
    { name: " " },
    { name: "x".repeat(41) },
  ])
    assert.equal(
      (await post(shortPath + "invite", { ...guestInvite, ...invalid }, owner))
        .status,
      400,
    );
  assert.equal((await post(shortPath + "member?guest=oops", {})).status, 400);
  const pass = await (
    await post(shortPath + "invite", { ...guestInvite, hours: 3 }, owner)
  ).json();
  const duplicate = await (
    await post(shortPath + "invite", guestInvite, owner)
  ).json();
  assert.equal(duplicate.name, "Alex (2)");
  assert.equal(
    (
      await post(
        shortPath + "access",
        { id: duplicate.id, role: "remove" },
        owner,
      )
    ).status,
    200,
  );
  const guestPath = (action) => shortPath + action + "?guest=" + pass.id;
  assert.equal((await post(guestPath("join"), pass)).status, 401);
  const membership = await post(guestPath("member"), {});
  const browser = cookies(membership);
  await t.test(
    "HTTPS guest cookies stay host-only and expire after two days",
    async () => {
      assert.equal(membership.status, 200);
      assert.equal(membership.headers.get("Cache-Control"), "no-store");
      const guestCookies = membership.headers
        .getSetCookie()
        .filter((c) => c.startsWith("__Host-sd_guest="));
      assert.equal(guestCookies.length, 1);
      const [pair, ...attributes] = guestCookies[0].split(/;\s*/);
      assert.match(pair, /^__Host-sd_guest=.+$/);
      assert.deepEqual(attributes.sort(), [
        "HttpOnly",
        "Max-Age=172800",
        "Path=/",
        "SameSite=Strict",
        "Secure",
      ]);
    },
  );
  assert.equal((await post(shortPath + "join", pass, editor)).status, 403);
  const earliestExpiry = Date.now() + 3 * 3600000;
  assert.equal((await post(guestPath("join"), pass, browser)).status, 200);
  assert.equal(
    await db
      .prepare("SELECT 1 FROM board_members WHERE board_id=?")
      .bind(temporary.id)
      .first(),
    null,
  );
  const { people: guests } = await (
    await get(shortPath + "people", owner)
  ).json();
  const { guestUntil } = guests.find((person) => person.id === pass.id);
  assert.ok(
    guestUntil >= earliestExpiry && guestUntil <= Date.now() + 3 * 3600000,
  );
  const guestAccess = async () =>
    (await (await post(guestPath("member"), {}, browser)).json()).member;
  assert.equal(await guestAccess(), true);
  for (const action of [
    "access",
    "end",
    "delete",
    "invite",
    "timer",
    "snapshot",
    "download",
  ])
    assert.equal(
      (await post(guestPath(action), {}, browser)).status,
      403,
      action,
    );
  assert.equal((await get(guestPath("people"), browser)).status, 403);
  const liveGuest = await mf.dispatchFetch(
    origin + "/api/" + guestPath("live"),
    { headers: { Upgrade: "websocket", Origin: origin, Cookie: browser } },
  );
  const socket = liveGuest.webSocket;
  const initial = new Promise((resolve) =>
    socket.addEventListener("message", (e) => resolve(JSON.parse(e.data)), {
      once: true,
    }),
  );
  const closed = new Promise((resolve) =>
    socket.addEventListener("close", (e) => resolve(e.code), { once: true }),
  );
  socket.accept();
  const { peer } = await initial;
  const renewGuest = async () =>
    (await post(guestPath("renew"), { peer: peer.id }, browser)).status;
  assert.equal(await renewGuest(), 200);
  assert.equal(
    (await mf.dispatchFetch(origin + "/test-invitation?id=" + temporary.id))
      .status,
    200,
  );
  assert.equal(await guestAccess(), false);
  assert.equal(await renewGuest(), 403);
  assert.equal(await closed, 4003);
  socket.close();
  assert.equal((await post(guestPath("join"), pass, browser)).status, 403);
  const unused = await (
    await post(shortPath + "invite", { role: "viewer" }, owner)
  ).json();
  await mf.dispatchFetch(origin + "/test-invitation?id=" + temporary.id);
  assert.equal((await post(shortPath + "join", unused, editor)).status, 403);
  const fresh = await (
    await post(shortPath + "invite", { role: "viewer" }, owner)
  ).json();
  assert.equal((await post(shortPath + "join", fresh, editor)).status, 200);
  assert.equal(
    (
      await post(
        "boards",
        {
          title: "Unauthorized template",
          sourceId: temporary.id,
          includeDrawing: true,
        },
        editor,
      )
    ).status,
    404,
  );
  assert.equal((await post(shortPath + "end", {}, owner)).status, 200);
  assert.deepEqual(await boards(editor), []);
  assert.equal((await boards(owner))[0].closed, true);
  // Simulate an interview ended before the dashboard tracked closure.
  await db
    .prepare("UPDATE boards SET closed=NULL WHERE id=?")
    .bind(temporary.id)
    .run();
  assert.equal((await boards(owner))[0].closed, true);
  assert.equal(
    await db
      .prepare("SELECT closed FROM boards WHERE id=?")
      .bind(temporary.id)
      .first("closed"),
    1,
  );
  const copy = { title: "Next interview", sourceId: temporary.id };
  assert.equal((await post("boards", copy, editor)).status, 404);
  // Keep the deletion job through expiry even if a room stays unavailable.
  const outage = origin + "/test-outage?id=" + temporary.id;
  assert.equal((await mf.dispatchFetch(outage + "&on")).status, 200);
  assert.equal((await post(shortPath + "delete", {}, owner)).status, 202);
  assert.equal((await post("boards", copy, owner)).status, 404);
  await db
    .prepare("UPDATE boards SET expires=0 WHERE id=?")
    .bind(temporary.id)
    .run();
  const lifecycle = () =>
    db
      .prepare("SELECT lifecycle FROM boards WHERE id=?")
      .bind(temporary.id)
      .first("lifecycle");
  await mf.dispatchFetch(origin + "/test-sweep");
  assert.equal(await lifecycle(), "deleting");
  await mf.dispatchFetch(outage);
  await mf.dispatchFetch(origin + "/test-sweep");
  assert.equal(await lifecycle(), null);
  await t.test(
    "claims distinguish expiry, a concurrent activation and a missing room",
    async () => {
      const expired = await (
        await mf.dispatchFetch(
          origin + "/test-legacy?owner=expiring-host&race=expire",
        )
      ).json();
      const roomExpired = await (
        await mf.dispatchFetch(
          origin + "/test-legacy?owner=expiring-host&race=room-expired",
        )
      ).json();
      const active = await (
        await mf.dispatchFetch(
          origin + "/test-legacy?owner=expiring-host&race=activate",
        )
      ).json();
      await db.exec(
        "INSERT INTO boards(id,owner,title,created,expires) VALUES('missing','expiring-host','Missing',0,9007199254740991)",
      );
      const hostKey = randomBytes(20).toString("hex");
      await db
        .prepare("INSERT INTO hosts VALUES('expiring-host',?,'Expiring')")
        .bind(createHash("sha256").update(hostKey).digest("hex"))
        .run();
      const response = await post("claim", { key: hostKey }, editor);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), {
        count: 1,
        claimed: 1,
        pending: 0,
        unavailable: 3,
      });
      assert.deepEqual(
        (await boards(editor)).map((b) => b.id),
        [active.id],
      );
      await mf.dispatchFetch(origin + "/test-sweep");
      assert.equal(
        await db
          .prepare("SELECT 1 FROM boards WHERE id IN (?, ?, 'missing')")
          .bind(expired.id, roomExpired.id)
          .first(),
        null,
      );
      assert.equal(
        (await post("boards/" + active.id + "/delete", {}, editor)).status,
        200,
      );
    },
  );
  await t.test(
    "a room outage keeps a claim retryable until recovery",
    async () => {
      const { id } = await (
        await mf.dispatchFetch(origin + "/test-legacy?owner=offline-host")
      ).json();
      const hostKey = randomBytes(20).toString("hex");
      await db
        .prepare("INSERT INTO hosts VALUES('offline-host',?,'Offline')")
        .bind(createHash("sha256").update(hostKey).digest("hex"))
        .run();
      const outage = origin + "/test-outage?id=" + id;
      await mf.dispatchFetch(outage + "&on");
      const response = await post("claim", { key: hostKey }, editor);
      assert.equal(response.status, 202);
      assert.deepEqual(await response.json(), {
        count: 1,
        claimed: 0,
        pending: 1,
        unavailable: 0,
      });
      await mf.dispatchFetch(origin + "/test-sweep");
      assert.equal(
        await db
          .prepare("SELECT lifecycle FROM boards WHERE id=?")
          .bind(id)
          .first("lifecycle"),
        "claiming",
      );
      await mf.dispatchFetch(outage);
      await mf.dispatchFetch(origin + "/test-sweep");
      assert.deepEqual(
        (await boards(editor)).map((b) => b.id),
        [id],
      );
      assert.equal(
        (await post("boards/" + id + "/delete", {}, editor)).status,
        200,
      );
    },
  );
  const legacy = await (await mf.dispatchFetch(origin + "/test-legacy")).json();
  const live = await mf.dispatchFetch(
    origin + "/test-legacy-live?id=" + legacy.id,
    { headers: { Upgrade: "websocket" } },
  );
  const oldEditor = live.webSocket;
  oldEditor.accept();
  const legacyStatus = async () =>
    (
      await mf.dispatchFetch(origin + "/test-legacy-status?id=" + legacy.id)
    ).json();
  assert.equal((await post("claim", { key: "bad" }, owner)).status, 403);
  assert.deepEqual(await legacyStatus(), { active: true, member: true });
  assert.equal((await post("claim", { key }, owner)).status, 200);
  // Check the old socket and membership before the new owner's first visit.
  assert.deepEqual(await legacyStatus(), { active: false, member: false });
  oldEditor.close();
  assert.equal((await boards(owner))[0].id, legacy.id);
  assert.equal((await post("claim", { key }, editor)).status, 403);
  const people = await (
    await get("boards/" + legacy.id + "/people", owner)
  ).json();
  assert.equal(people.people[0].name, "Nir");
  // An interrupted claim via the hosts table must complete without a visit.
  const other = await (
    await mf.dispatchFetch(origin + "/test-legacy?owner=old-host")
  ).json();
  const hostKey = randomBytes(20).toString("hex");
  await db
    .prepare("INSERT INTO hosts VALUES('old-host',?,'Other')")
    .bind(createHash("sha256").update(hostKey).digest("hex"))
    .run();
  await db.exec(
    "CREATE TRIGGER fail_claim BEFORE UPDATE OF lifecycle ON boards WHEN NEW.lifecycle='active' BEGIN SELECT RAISE(ABORT, 'outage'); END;",
  );
  await db.exec(
    "CREATE TRIGGER fail_reservation BEFORE UPDATE OF lifecycle ON boards WHEN NEW.lifecycle='claiming' BEGIN SELECT RAISE(ABORT, 'outage'); END;",
  );
  try {
    const failed = await post("claim", { key: hostKey }, owner);
    assert.equal(failed.status, 503);
    assert.equal((await failed.json()).code, "claimUnconfirmed");
  } finally {
    await db.exec("DROP TRIGGER fail_reservation");
  }
  const claim = await post("claim", { key: hostKey }, owner);
  assert.equal(claim.status, 202);
  assert.deepEqual(await claim.json(), {
    count: 1,
    claimed: 0,
    pending: 1,
    unavailable: 0,
  });
  assert.equal((await boards(owner)).length, 1);
  await db.exec("DROP TRIGGER fail_claim");
  await db.exec(
    "INSERT INTO boards(id,owner,title,created,expires,lifecycle) VALUES('abandoned','old-host','Interrupted',0,9007199254740991,'creating')",
  );
  assert.equal((await mf.dispatchFetch(origin + "/test-sweep")).status, 200);
  assert.equal(
    await db.prepare("SELECT 1 FROM boards WHERE id='abandoned'").first(),
    null,
  );
  assert.ok((await boards(owner)).some((b) => b.id === other.id));
  assert.equal((await post("claim", { key: hostKey }, editor)).status, 403);

  await t.test(
    "a lost reservation response recovers without resubmitting the claim",
    async () => {
      const lost = await (
        await mf.dispatchFetch(origin + "/test-legacy?owner=lost-host")
      ).json();
      const lostKey = randomBytes(20).toString("hex");
      await db
        .prepare("INSERT INTO hosts VALUES('lost-host',?,'Lost')")
        .bind(createHash("sha256").update(lostKey).digest("hex"))
        .run();
      const response = await post(
        "claim?storageFault=lost-claim",
        { key: lostKey },
        editor,
      );
      assert.equal(response.status, 503);
      const failure = await response.json();
      assert.equal(failure.code, "claimUnconfirmed");
      assert.match(failure.error, /15 minutes/);
      assert.equal(
        await db
          .prepare("SELECT lifecycle FROM boards WHERE id=?")
          .bind(lost.id)
          .first("lifecycle"),
        "claiming",
      );
      await mf.dispatchFetch(origin + "/test-sweep");
      assert.ok((await boards(editor)).some((b) => b.id === lost.id));
      assert.equal(
        (await post("boards/" + lost.id + "/delete", {}, editor)).status,
        200,
      );
    },
  );
  // Two claimed boards plus 98 active boards fill the owner's quota.
  await db.exec(
    "WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<98) INSERT INTO boards(id,owner,title,created,expires) SELECT 'quota-'||x,owner,'Full',0,9007199254740991 FROM n CROSS JOIN (SELECT owner FROM boards LIMIT 1)",
  );
  assert.equal(
    (await post("boards", { title: "Overflow" }, owner)).status,
    409,
  );
  await db.prepare("INSERT INTO otp_delivery VALUES('old',0,0,1)").run();
  await db.prepare("DELETE FROM boards").run();
  await db
    .prepare(
      "INSERT INTO boards(id,owner,title,created,expires) VALUES('old','host','old',0,1),('active','host','new',0,9999999999999)",
    )
    .run();
  assert.deepEqual(
    await (await mf.dispatchFetch(origin + "/test-expire")).json(),
    { failed: true, exists: 0 },
  );
  assert.equal((await mf.dispatchFetch(origin + "/test-sweep")).status, 200);
  assert.equal(
    (
      await db
        .prepare("SELECT count(*) AS n FROM otp_delivery WHERE last_send < 1")
        .first()
    ).n,
    0,
  );
  assert.deepEqual((await db.prepare("SELECT id FROM boards").all()).results, [
    { id: "active" },
  ]);
});
