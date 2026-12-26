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
