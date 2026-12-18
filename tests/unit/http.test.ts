import { test } from "node:test";
import assert from "node:assert/strict";
import { readBody } from "../../worker/http.ts";
function streamed(...parts: string[]) {
  const body = new ReadableStream({
    start(c) {
      for (const chunk of parts) c.enqueue(new TextEncoder().encode(chunk));
      c.close();
    },
  });
  return new Request("https://example.com", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    duplex: "half",
  } as RequestInit);
}
test("actual body bytes enforce the cap even without Content-Length", async () => {
  const result = await readBody(
    streamed('{"value":"', "界".repeat(5500), '"}'),
  );
  assert.ok(result instanceof Response);
  assert.equal(result.status, 413);
  assert.deepEqual(await readBody(streamed('{"v":', '"界"}')), { v: "界" });
  for (const value of ["[]", "null", "bad"]) {
    const res = await readBody(streamed(value));
    assert.ok(res instanceof Response);
    assert.equal(res.status, 400);
  }
});
