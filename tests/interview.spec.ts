import { test, expect, type Page } from "@playwright/test";
async function login(page: Page, email: string, url = "/") {
  page.on("pageerror", (e) => console.error(e.message));
  page.on("response", (r) => {
    if (r.status() >= 400) console.log(r.status(), r.url());
  });
  await page.goto(url);
  await page.getByLabel("Email address").fill(email);
  await page.getByText("Send code").click();
  const code = await page.locator(".notice strong").innerText();
  await page.getByLabel("Sign-in code").fill(code);
  await page.getByRole("button", { name: "Sign in" }).click();
}
async function invite(page: Page, email: string, role: string) {
  await page.getByRole("button", { name: "Invite" }).click();
  await page.getByLabel("Recipient email").fill(email);
  await page.getByLabel("Permission").selectOption(role);
  await page.getByText("Create link").click();
  const url = await page.getByLabel("Invitation link").inputValue();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  return url;
}
async function ready(page: Page, role: string) {
  await expect(page.locator(".role")).toHaveText(role);
  await expect(page.locator(".status")).toHaveText("Live");
}
async function readScene(page: Page, tryWrite = false) {
  return page.evaluate(
    (write) =>
      new Promise<string[]>((resolve) => {
        const ws = new WebSocket(
          "ws://" +
            location.host +
            "/api/boards/" +
            location.pathname.split("/").pop() +
            "/live",
        );
        ws.onmessage = (e) => {
          const data = JSON.parse(e.data);
          if (data.type === "init") {
            if (write) {
              ws.send(JSON.stringify({ type: "patch", elements: [] }));
              ws.onclose = (event) => resolve([String(event.code)]);
            } else {
              resolve(
                data.elements
                  .filter((el: any) => !el.isDeleted)
                  .map((el: any) => el.text || el.type),
              );
              ws.close();
            }
          }
        };
      }),
    tryWrite,
  );
}
test("host, editor and viewer share a persistent room", async ({
  browser,
  page: host,
}) => {
  const editorContext = await browser.newContext();
  const editor = await editorContext.newPage(),
    viewer = await browser.newPage();
  await login(host, "host@example.com");
  await host.getByText("Use example").click();
  await host.getByText("Create board").click();
  await ready(host, "host");
  const candidate = await invite(host, "alex@example.com", "editor");
  const observer = await invite(host, "sam@example.com", "viewer");
  await Promise.all([
    login(editor, "alex@example.com", candidate),
    login(viewer, "sam@example.com", observer),
  ]);
  for (const p of [editor, viewer]) await p.getByText("Join board").click();
  await ready(editor, "editor");
  await ready(viewer, "viewer");
  await expect(viewer.getByText("API server")).toHaveCount(0);
  expect(await readScene(viewer, true)).toEqual(["4003"]);
  await Promise.all([
    editor.getByText("Database", { exact: true }).click(),
    host.getByText("API server", { exact: true }).click(),
  ]);
  await expect
    .poll(() => readScene(viewer))
    .toEqual(expect.arrayContaining(["Database", "API server"]));
  await host.keyboard.press("Escape");
  await host.getByTitle("Draw — P or 7").click();
  await host.mouse.move(320, 480);
  await host.mouse.down();
  await host.mouse.move(405, 530, { steps: 10 });
  await host.mouse.up();
  await expect.poll(() => readScene(viewer)).toContain("freedraw");
  await host.keyboard.press("Escape");
  await host.screenshot({ path: "test-results/live.png" });
  await host.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => readScene(viewer)).not.toContain("freedraw");
  await host.getByRole("button", { name: "Redo" }).click();
  await expect.poll(() => readScene(viewer)).toContain("freedraw");
  await editor.getByText("Redirect flow").click();
  await expect(viewer.getByRole("checkbox").first()).toBeChecked();
  await host.getByTitle("Start timer").click();
  await expect(editor.getByTitle("Pause timer")).toBeVisible();
  await host.getByTitle("Save snapshot").click();
  await expect(host.getByText(/· PNG/)).toBeVisible();
  for (const format of ["PNG", "SVG"]) {
    await viewer.getByTitle("Export drawing").click();
    const saved = viewer.waitForEvent("download");
    await viewer.getByText("Save " + format, { exact: true }).click();
    const download = await saved;
    expect(await download.failure()).toBeNull();
    if (format === "SVG") {
      const fs = await import("node:fs");
      expect(fs.readFileSync(await download.path(), "utf8")).toContain(
        "Database",
      );
    }
  }
  await host.setViewportSize({ width: 390, height: 740 });
  await expect(host.locator(".status")).toBeVisible();
  await host.screenshot({ path: "test-results/mobile.png" });
  await host.setViewportSize({ width: 1280, height: 720 });
  await expect(host.locator(".status")).toBeVisible();
  await editor.goto("about:blank");
  await editor.goto(candidate);
  await editor.getByText("Join board").click();
  await ready(editor, "editor");
  await editor.reload();
  await ready(editor, "editor");
  await editor.getByText("Queue", { exact: true }).click();
  await expect
    .poll(() => readScene(viewer))
    .toEqual(
      expect.arrayContaining(["Database", "API server", "Queue", "freedraw"]),
    );
  const tab = await editor.context().newPage();
  await tab.goto(editor.url());
  await ready(tab, "editor");
  await host.getByRole("button", { name: "Invite" }).click();
  await host.getByLabel("Role for alex@example.com").selectOption("viewer");
  await ready(editor, "viewer");
  await ready(tab, "viewer");
  await tab.close();
  await expect(editor.getByText("API server")).toHaveCount(0);
  host.once("dialog", (d) => d.accept());
  await host.getByText("End interview").click();
  await expect(viewer.getByRole("alert")).toBeVisible();
  await expect(editor.getByRole("alert")).toBeVisible();
  await editorContext.close();
  await viewer.close();
});

test("a verified guest cannot create boards, reuse invitations or manage access", async ({
  request,
  browser,
}) => {
  const root = "http://127.0.0.1:8787";
  const guest = await browser.newContext(),
    other = await browser.newContext();
  const post = (client: typeof request, path: string, data = {}) =>
    client.post(root + "/api/" + path, { headers: { Origin: root }, data });
  async function signin(client: typeof request, email: string) {
    const { code } = await (
      await post(client, "auth/email-otp/send-verification-otp", {
        email,
        type: "sign-in",
      })
    ).json();
    expect(
      (
        await post(client, "auth/sign-in/email-otp", { email, otp: code })
      ).status(),
    ).toBe(200);
  }
  await signin(request, "host@example.com");
  await signin(guest.request, "dev@example.com");
  await signin(other.request, "wrong@example.com");
  expect(
    (await post(guest.request, "boards", { title: "Unauthorized" })).status(),
  ).toBe(403);
  const { id } = await (
    await post(request, "boards", { title: "Access test" })
  ).json();
  const path = "boards/" + id + "/";
  expect((await post(request, path + "snapshot")).status()).toBe(400);
  expect(
    (await (await request.get(root + "/api/" + path + "people")).json()).shots,
  ).toHaveLength(0);
  const { secret } = await (
    await post(request, path + "invite", {
      email: "dev@example.com",
      role: "viewer",
    })
  ).json();
  expect((await post(other.request, path + "join", { secret })).status()).toBe(
    403,
  );
  const attempts = await Promise.all(
    [1, 2].map(() => post(guest.request, path + "join", { secret })),
  );
  expect(attempts.map((r) => r.status()).sort()).toEqual([200, 403]);
  for (const op of [
    "invite",
    "access",
    "end",
    "check",
    "snapshot",
    "timer",
    "download",
    "renew",
  ]) {
    expect(
      (
        await post(guest.request, path + op, { index: 0, role: "editor" })
      ).status(),
    ).toBe(403);
  }
  expect(
    (
      await post(request, path + "access", {
        email: "dev@example.com",
        role: "remove",
      })
    ).status(),
  ).toBe(200);
  expect((await post(guest.request, path + "join", { secret })).status()).toBe(
    403,
  );
  await guest.close();
  await other.close();
});

test("a lost acknowledgement reconnects even with a valid lease, and a rejected edit remains exportable", async ({
  page,
}) => {
  await page.addInitScript(() => {
    let dropped = false;
    const Native = window.WebSocket;
    window.WebSocket = class extends Native {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        if (!String(url).endsWith("/live")) return;
        this.addEventListener("message", (event) => {
          const data = JSON.parse(event.data);
          if (data.type === "init") {
            document.body.dataset.peer = data.peer.id;
            Object.assign(window, { roomSocket: this });
          }
          if (data.type === "ack" && !dropped) {
            event.stopImmediatePropagation();
            dropped = true;
            document.body.dataset.dropped = "yes";
          }
        });
      }
    };
  });
  await login(page, "host@example.com");
  await page.getByText("Use example").click();
  await page.getByText("Create board").click();
  await ready(page, "host");
  const old = await page.locator("body").getAttribute("data-peer");
  await page.getByText("Database", { exact: true }).click();
  await expect(page.locator("body")).toHaveAttribute("data-dropped", "yes");
  await expect(page.locator(".status")).toHaveText("Saving…");
  const status = await page.evaluate(async () => {
    const res = await fetch(
      "/api/boards/" + location.pathname.split("/").pop() + "/renew",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ peer: document.body.dataset.peer }),
      },
    );
    return res.status;
  });
  expect(status).toBe(200);
  await expect(page.locator("body")).not.toHaveAttribute("data-peer", old!, {
    timeout: 20000,
  });
  await ready(page, "host");
  await page.evaluate(() =>
    (window as Window & { roomSocket?: WebSocket }).roomSocket?.send(
      JSON.stringify({ type: "patch", elements: [{}] }),
    ),
  );
  await expect(page.locator(".status")).toHaveText("Unsaved");
  await page.getByTitle("Export drawing").click();
  const file = page.waitForEvent("download");
  await page.getByText("Save SVG").click();
  const fs = await import("node:fs");
  expect(fs.readFileSync(await (await file).path(), "utf8")).toContain(
    "Database",
  );
});
