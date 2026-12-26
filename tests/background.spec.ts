import { expect } from "@playwright/test";
import { painted, test } from "./sync-client";

test("a frozen board displays the latest edit on resume", async ({
  page,
  receiver,
}) => {
  const session = await receiver.context().newCDPSession(receiver);
  await session.send("Page.setWebLifecycleState", { state: "frozen" });
  try {
    await page.getByText("Database", { exact: true }).click();
    await painted(page, "Database");
    await expect(page.locator(".status")).toHaveText("Live");
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await painted(page, "empty");
    await expect(page.locator(".status")).toHaveText("Live");
    await page.getByText("Queue", { exact: true }).click();
    await painted(page, "Queue");
    await expect(page.locator(".status")).toHaveText("Live");
  } finally {
    await session.send("Page.setWebLifecycleState", { state: "active" });
  }
  await receiver.bringToFront();
  await painted(receiver, "Queue");
});
