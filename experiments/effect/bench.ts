import { build } from "esbuild";
import { gzipSync } from "node:zlib";
import {
  completeDeletion,
  type DeletionSteps,
} from "../../worker/lifecycle.ts";
import { effectDeletion } from "./deletion.ts";
import assert from "node:assert/strict";
import { resolve } from "node:path";

const steps: DeletionSteps = { async eraseRoom() {}, async removeRecord() {} };
async function sample(run: typeof completeDeletion, n: number) {
  const start = performance.now(),
    usage = process.cpuUsage();
  let count = 0;
  for (let i = 0; i < n; i++)
    if ((await run(steps)).status === "deleted") count++;
  const elapsed = performance.now() - start,
    cpu = process.cpuUsage(usage);
  assert.equal(count, n);
  return { wallUs: (elapsed * 1000) / n, cpuUs: (cpu.user + cpu.system) / n };
}
function spread(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b);
  return {
    min: sorted[0],
    median: sorted[Math.floor(sorted.length / 2)],
    max: sorted.at(-1),
  };
}
const implementations = [completeDeletion, effectDeletion];
const rows = new Map(
  implementations.map((fn) => [fn, [] as Awaited<ReturnType<typeof sample>>[]]),
);
for (const fn of implementations) await sample(fn, 10000);
for (let i = 0; i < 11; i++) {
  for (const fn of i % 2 ? implementations.toReversed() : implementations)
    rows.get(fn)!.push(await sample(fn, 100000));
}
for (const [fn, samples] of rows) {
  const pilot = fn === effectDeletion;
  // Substitute only the deletion adapter in an in-memory Worker build.
  const result = await build({
    entryPoints: ["../../worker/index.ts"],
    bundle: true,
    format: "esm",
    platform: "browser",
    conditions: ["workerd", "worker"],
    external: ["cloudflare:*", "node:*"],
    minify: true,
    write: false,
    metafile: true,
    plugins: pilot
      ? [
          {
            name: "pilot",
            setup(b) {
              b.onResolve({ filter: /^\.\/lifecycle$/ }, (args) =>
                args.importer.endsWith("/worker/boards.ts")
                  ? { path: "adapter", namespace: "pilot" }
                  : undefined,
              );
              b.onLoad({ filter: /.*/, namespace: "pilot" }, () => ({
                resolveDir: resolve("."),
                contents:
                  'export {boardFailures} from "../../worker/lifecycle.ts"; export {effectDeletion as completeDeletion} from "./deletion.ts";',
              }));
            },
          },
        ]
      : [],
  });
  assert.equal(
    Object.keys(result.metafile.inputs).some((path) =>
      path.includes("node_modules/effect/"),
    ),
    pilot,
  );
  const js = result.outputFiles[0].contents;
  console.log(fn.name, {
    bytes: js.length,
    gzip: gzipSync(js).length,
    wallUs: spread(samples.map((s) => s.wallUs)),
    cpuUs: spread(samples.map((s) => s.cpuUs)),
  });
}
