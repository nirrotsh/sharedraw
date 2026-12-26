// Compile-only fixtures. No browser globals are evaluated during unit tests.
import type { api, boardApi } from "../src/api";
declare const request: typeof api, room: typeof boardApi;
const creation: Promise<{ id: string }> = request("boards", {
  title: "Example",
});
const member: Promise<{ member: boolean }> = room("member", {});
room("check", { index: 0, done: true });
// @ts-expect-error Checklist updates require a boolean
room("check", { index: 0, done: 1 });
// @ts-expect-error A read does not accept a request body
room("people", {});
// @ts-expect-error Missing claim key
request("claim");
// @ts-expect-error Cannot assign the host role
room("access", { id: "invite", role: "host" });
// @ts-expect-error Board creation requires a title
request("boards", { temporary: true });
import type {
  Requests,
  Results,
  RoomRequests,
  RoomResults,
} from "../src/contracts";
type EqualKeys<A, B> = Exclude<keyof A, keyof B> | Exclude<keyof B, keyof A>;
type AssertNever<T extends never> = T;
type ApiKeys = AssertNever<EqualKeys<Requests, Results>>;
type RoomKeys = AssertNever<EqualKeys<RoomRequests, RoomResults<unknown>>>;
const list: Promise<Results["boards"]> = request("boards");
request("me");
request("auth/sign-in/social", { callbackURL: "/" });
request("auth/sign-out", {});
room("join", { code: "example" }, "board");
room("delete", {}, "board");
room("renew", { peer: "peer" });
room("download", { id: "shot" });
room("invite", { guest: true, role: "viewer", name: "Guest", hours: 2 });
// @ts-expect-error Guest invitations need a display name
room("invite", { guest: true, role: "viewer" });
// @ts-expect-error An empty POST body is required
room("timer");
// @ts-expect-error Do not accept arbitrary fields for an empty POST
room("end", { role: "host" });
// @ts-expect-error Sign-out is a POST
request("auth/sign-out");
// @ts-expect-error Account lookup is a GET
request("me", {});
