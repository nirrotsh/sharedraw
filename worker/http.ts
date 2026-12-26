import type { ApiFailure } from "../src/contracts";
export const failure = (error: string, status = 400) =>
  Response.json({ error } satisfies ApiFailure, { status });
const MAX_BODY = 16_384;
export async function readBody(
  request: Request,
): Promise<Record<string, unknown> | Response> {
  if (
    request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !==
      "application/json" ||
    !request.body
  )
    return failure("Expected JSON.", 415);
  if (Number(request.headers.get("Content-Length")) > MAX_BODY)
    return failure("Request too large.", 413);
  const reader = request.body.getReader();
  const bytes = new Uint8Array(MAX_BODY);
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value.length > MAX_BODY - length) {
        void reader.cancel().catch(() => {});
        return failure("Request too large.", 413);
      }
      bytes.set(value, length);
      length += value.length;
    }
    const data = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        bytes.subarray(0, length),
      ),
    );
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch {
    return failure("Invalid JSON.");
  } finally {
    reader.releaseLock();
  }
  return failure("Expected a JSON object.");
}
