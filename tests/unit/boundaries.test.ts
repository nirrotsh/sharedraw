import { test } from "node:test";
import assert from "node:assert/strict";
import { ESLint } from "eslint";
test("browser, Worker and shared module imports respect the runtime boundaries", async () => {
  const eslint = new ESLint();
  for (const [filePath, source, blocked] of [
    ["src/api.ts", "../worker", true],
    ["src/api.ts", "better-auth", true],
    ["src/api.ts", "cloudflare:workers", true],
    ["worker/index.ts", "lucide-react", true],
    ["worker/index.ts", "../src/api", true],
    ["worker/index.ts", "../src/shared", false],
    ["src/shared.ts", "./api", true],
    ["src/sync.ts", "react", true],
    ["src/sync.ts", "./shared", false],
  ] as const) {
    const [result] = await eslint.lintText('import "' + source + '";', {
      filePath,
    });
    assert.deepEqual(
      result.messages.map((m) => m.ruleId),
      blocked ? ["no-restricted-imports"] : [],
      filePath + " importing " + source,
    );
  }
});
