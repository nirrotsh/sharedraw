import { writeFileSync } from "node:fs";
import { expect } from "@playwright/test";
import { test, painted } from "./sync-client";

test("click to remote canvas latency", async ({ page, receiver }) => {
  const samples: number[] = [];
  const add = page.getByText("Database", { exact: true });
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  for (let i = 0; i < 24; i++) {
    // Vary the phase relative to the outgoing flush without assuming a fixed tick.
    await page.waitForTimeout((i * 37) % 97);
    const [end, start] = await Promise.all([
      painted(receiver, "Database"),
      add.evaluate((button: HTMLElement) => {
        const time = performance.timeOrigin + performance.now();
        button.click();
        return time;
      }),
    ]);
    expect(end).toBeGreaterThan(start);
    if (i >= 4) samples.push(end - start);
    await undo.click();
    await painted(receiver, "empty");
  }
  writeFileSync("test-results/sync.json", JSON.stringify(samples));
  const sorted = samples.slice().sort((a, b) => a - b);
  console.log(
    "Click to remote canvas (ms): median",
    (sorted[9] + sorted[10]) / 2,
    "p95",
    sorted[18],
  );
});
