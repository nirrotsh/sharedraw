import { writeFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import { signIn } from "./sign-in";

test("cold browser startup", async ({ browser, page, baseURL }) => {
  await page.goto("/");
  await signIn(page, {
    name: "Owner",
    email: crypto.randomUUID() + "@example.com",
  });
  await page.getByRole("button", { name: "New board" }).click();
  await page.getByText("Use example").click();
  await page.getByText("Create board").click();
  await expect(page.locator(".status")).toHaveText("Live");
  const board = page.url();
  const storageState = await page.context().storageState();
  await page.close();

  const samples = [];
  for (let i = 0; i < 20; i++) {
    for (const screen of ["login", "dashboard", "board"] as const) {
      const context = await browser.newContext({
        baseURL,
        storageState: screen === "login" ? undefined : storageState,
      });
      try {
        const tab = await context.newPage();
        await tab.goto(screen === "board" ? board : "/", {
          waitUntil: "commit",
        });
        const ready = await tab.waitForFunction(
          (screen) => {
            const visible = (element: Element | null) =>
              !!element?.getClientRects().length;
            if (screen === "board") {
              if (
                !visible(document.querySelector(".drawing canvas")) ||
                !document.querySelector('.status[data-state="Live"]')
              )
                return 0;
            } else {
              const target =
                screen === "login" ? "Continue with Google" : "New board";
              if (
                !Array.from(document.querySelectorAll("button")).some(
                  (b) =>
                    b.textContent?.trim() === target &&
                    !b.disabled &&
                    visible(b),
                )
              )
                return 0;
            }
            return new Promise<number>((resolve) =>
              requestAnimationFrame(() => resolve(performance.now())),
            );
          },
          screen,
          { timeout: 10000 },
        );
        const ms = await ready.jsonValue();
        const scripts = await tab.evaluate(
          (end) =>
            performance
              .getEntriesByType("resource")
              .map((e) => e as PerformanceResourceTiming)
              .filter(
                (e) =>
                  e.responseEnd <= end &&
                  new URL(e.name).pathname.endsWith(".js"),
              )
              .map((e) => ({
                file: new URL(e.name).pathname,
                bytes: e.decodedBodySize,
              })),
          Number(ms),
        );
        expect(scripts.length).toBeGreaterThan(0);
        samples.push({ screen, ms, scripts });
      } finally {
        await context.close();
      }
    }
  }
  writeFileSync("test-results/startup.json", JSON.stringify(samples, null, 2));
  for (const screen of ["login", "dashboard", "board"]) {
    const times = samples
      .filter((s) => s.screen === screen)
      .map((s) => Number(s.ms))
      .sort((a, b) => a - b);
    console.log(
      screen,
      "median",
      (times[9] + times[10]) / 2,
      "p95",
      times[18],
      "ms",
    );
  }
});
