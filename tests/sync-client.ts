import { chromium, expect, test as base, type Page } from "@playwright/test";
import { signIn } from "./sign-in";

export const test = base.extend<{ receiver: Page }>({
  receiver: async ({ page, channel }, use) => {
    await page.goto("/");
    await signIn(page, {
      name: "Owner",
      email: crypto.randomUUID() + "@example.com",
    });
    await page.getByRole("button", { name: "New board" }).click();
    await page.getByText("Use example").click();
    await page.getByText("Create board").click();
    await expect(page.locator(".status")).toHaveText("Live");
    const second = await chromium.launch({ channel });
    try {
      const receiver = await second.newPage({
        storageState: await page.context().storageState(),
      });
      await receiver.goto(page.url());
      await expect(receiver.locator(".status")).toHaveText("Live");
      await painted(receiver, "empty");
      await use(receiver);
    } finally {
      await second.close();
    }
  },
});

// Sample inside the first component slot, clear of its label and outline.
// performance.timeOrigin puts both local Chromium clocks on the same timeline.
export async function painted(
  page: Page,
  shape: "empty" | "Database" | "Queue",
  polling: "raf" | number = "raf",
) {
  const color = {
    empty: [255, 255, 255],
    Database: [229, 219, 255],
    Queue: [255, 236, 153],
  }[shape];
  const result = await page.waitForFunction(
    (rgb) => {
      const canvas = document.querySelector<HTMLCanvasElement>(
        ".drawing canvas.excalidraw__canvas.static",
      );
      if (!canvas?.width) return 0;
      const context = canvas.getContext("2d")!;
      const x = Math.round(canvas.width / 2 - 215 * devicePixelRatio),
        y = Math.round(canvas.height / 2 + 25 * devicePixelRatio);
      const pixel = context.getImageData(x, y, 1, 1).data;
      return rgb.every((c, i) => pixel[i] === c) && pixel[3] === 255
        ? performance.timeOrigin + performance.now()
        : 0;
    },
    color,
    { timeout: 5000, polling },
  );
  return result.jsonValue();
}
