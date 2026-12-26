import { writeFileSync } from "node:fs";
import { expect } from "@playwright/test";
import { test, painted } from "./sync-client";

test("click to remote canvas latency", async ({ page, receiver }) => {
  const samples: number[] = [];
  const add = page.getByText("Database", { exact: true });
  const undo = page.getByRole("button", { name: "Undo", exact: true });
  for (let i = 0; i < 24; i++) {
    // Vary the phase relative to the 80 ms outgoing flush interval.
    await page.waitForTimeout((i * 37) % 80);
    const start = await add.evaluate((button: HTMLElement) => {
      const time = performance.timeOrigin + performance.now();
      button.click();
      return time;
    });
    const end = await painted(receiver, "Database");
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
