import { expect } from "@playwright/test";
import { painted, test } from "./sync-client";

test("paused rendering catches up to the latest edit on resume", async ({
  page,
  receiver,
}) => {
  const socket = receiver.waitForEvent("websocket", (ws) =>
    ws.url().includes("/api/boards/"),
  );
  await receiver.reload();
  const peer = await socket;
  await expect(receiver.locator(".status")).toHaveText("Live");
  await painted(receiver, "empty");
  const resume = await receiver.evaluateHandle(() => {
    const original = window.requestAnimationFrame;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    window.requestAnimationFrame = (callback) =>
      original((time) => {
        void gate.then(() => callback(time));
      });
    return () => {
      window.requestAnimationFrame = original;
      release();
    };
  });
  try {
    for (const button of [
      page.getByText("Database", { exact: true }),
      page.getByRole("button", { name: "Undo", exact: true }),
      page.getByText("Queue", { exact: true }),
    ]) {
      const patch = peer.waitForEvent("framereceived", {
        predicate: ({ payload }) =>
          JSON.parse(String(payload)).type === "patch",
        timeout: 5000,
      });
      await button.click();
      await patch;
    }
    await painted(receiver, "Database", 10);
  } finally {
    await resume.evaluate((release) => release());
  }
  await painted(receiver, "Queue");
});
