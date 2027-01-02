import { callback, signIn } from "./sign-in";
import { readFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";
async function login(
  page: Page,
  name = "Owner",
  invitation?: { url: string; code: string },
) {
  await page.goto(invitation?.url ?? "/");
  const identity = { name, email: crypto.randomUUID() + "@example.com" };
  await signIn(page, identity);
  if (invitation) {
    await page.getByLabel("Access key").fill(invitation.code);
    await page.getByRole("button", { name: "Join board" }).click();
  } else {
    await page.getByRole("button", { name: "New board" }).click();
  }
  return identity;
}
async function invite(page: Page, role: string) {
  // Legacy keys are still redeemable for boards shared before the update.
  const url = page.url();
  const response = await page.request.post(
    "/api/boards/" + new URL(url).pathname.split("/")[2] + "/invite",
    { headers: { Origin: new URL(url).origin }, data: { role } },
  );
  expect(response.ok()).toBeTruthy();
  const { code } = await response.json();
  return { url, code };
}
test("pending invitations leave owner controls accessible on desktop and mobile", async ({
  page,
}) => {
  await login(page);
  await page.route("**/api/invitations", (route) =>
    route.fulfill({
      json: [
        {
          id: crypto.randomUUID(),
          board: crypto.randomUUID(),
          sender: "Alex",
          role: "editor",
        },
      ],
    }),
  );
  await page.getByLabel("Board title").fill("Active interview");
  await page.getByText("Create board").click();
  await ready(page, "owner");
  await expect(page.getByLabel("Dismiss invitation")).toBeVisible();
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.getByTitle("Export drawing").click({ trial: true });
    await page.getByRole("button", { name: "Share" }).click({ trial: true });
    await page.getByTitle("Toggle interview panel").click({ trial: true });
  }
});
test("an idle inbox stays connected without polling", async ({ page }) => {
  await page.clock.install();
  let reads = 0;
  page.on("request", (request) => {
    if (request.url().endsWith("/api/invitations")) reads++;
  });
  const connected = page.waitForEvent("websocket", (socket) =>
    socket.url().endsWith("/api/invitations/live"),
  );
  await login(page);
  const socket = await connected;
  await expect.poll(() => reads).toBe(1);
  const pong = socket.waitForEvent("framereceived");
  await page.clock.fastForward(31000);
  expect((await pong).payload).toBe('{"type":"pong"}');
  expect(reads).toBe(1);
});

test("a delayed inbox refresh cannot restore a declined invitation", async ({
  page,
}) => {
  await page.clock.install();
  await login(page);
  await page.keyboard.press("Escape");
  const invitation = {
    id: crypto.randomUUID(),
    board: crypto.randomUUID(),
    sender: "Alex",
    role: "editor",
  };
  const next = {
    ...invitation,
    id: crypto.randomUUID(),
    sender: "Taylor",
    expiresInMs: 2000,
  };
  let reads = 0;
  await page.route("**/api/invitations", (route) => {
    reads++;
    return route.fulfill({
      json: reads === 1 ? [invitation] : reads === 2 ? [next] : [],
    });
  });
  await page.route("**/respond", (route) =>
    route.fulfill({ json: { ok: true } }),
  );
  await page.goto("/");
  const decline = page.getByRole("button", { name: "Decline" });
  await expect(decline).toBeVisible();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    "**/api/invitations",
    async (route) => {
      await gate;
      await route.fulfill({ json: [invitation] });
    },
    { times: 1 },
  );
  const started = page.waitForRequest("**/api/invitations");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await started;
  await decline.click();
  await expect(decline).toHaveCount(0);
  release();
  await expect(page.getByText(/Taylor invited you/)).toBeVisible();
  await expect(page.getByText(/Alex invited you/)).toHaveCount(0);
  await page.clock.fastForward(2100);
  await expect(decline).toHaveCount(0);
});

test("an unauthorized inbox stops retries and focus refreshes", async ({
  page,
}) => {
  await page.clock.install();
  await login(page);
  let reads = 0;
  await page.route("**/api/invitations", (route) => {
    reads++;
    return route.fulfill({ status: 401, json: { error: "Sign in first." } });
  });
  await page.route("**/member", (route) =>
    route.fulfill({ json: { member: false } }),
  );
  await page.goto(
    "/board/" + crypto.randomUUID() + "?invitation=" + crypto.randomUUID(),
  );
  await expect(page.getByText(/Reload and sign in/)).toBeVisible();
  await page.clock.fastForward(65000);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForLoadState("networkidle");
  expect(reads).toBe(1);
});

test("resend locks pending controls until the replacement ID is loaded", async ({
  page,
}) => {
  await login(page);
  await page.getByLabel("Board title").fill("Resend");
  await page.getByText("Create board").click();
  await ready(page, "owner");
  const email = "alex@example.com";
  let id = "original",
    failed = false;
  await page.route("**/people", (route) =>
    failed
      ? route.fulfill({ status: 503, json: { error: "Directory unavailable" } })
      : route.fulfill({
          json: {
            people: [{ id, email, name: email, role: "editor", pending: true }],
            shots: [],
          },
        }),
  );
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/mail", async (route) => {
    await gate;
    id = "replacement";
    failed = true;
    await route.fulfill({ status: 502, json: { error: "Delivery uncertain" } });
  });
  await page.getByRole("button", { name: "Share" }).click();
  const resend = page.getByRole("button", { name: "Resend", exact: true }),
    role = page.getByLabel("Role for " + email),
    remove = page.getByTitle("Remove access");
  await resend.click();
  for (const control of [role, remove, resend])
    await expect(control).toBeDisabled();
  release();
  await expect(page.getByText(/Directory unavailable/)).toBeVisible();
  for (const control of [role, remove, resend])
    await expect(control).toBeDisabled();
  failed = false;
  await page.getByText("Retry", { exact: true }).click();
  await expect(role).toBeEnabled();
  await page.route("**/access", (route) =>
    route.fulfill({ json: { ok: true } }),
  );
  const changed = page.waitForRequest("**/access");
  await role.selectOption("viewer");
  expect((await changed).postDataJSON().id).toBe("replacement");
});
test("Gmail invitations survive sign-out and sign-in without reconnecting", async ({
  browser,
  page,
}) => {
  const owner = await login(page);
  await page.getByLabel("Board title").fill("Interview");
  await page.getByText("Create board").click();
  await ready(page, "owner");
  const colleague = await browser.newPage();
  const person = await login(colleague, "Alex");
  await colleague.keyboard.press("Escape");
  await page.getByRole("button", { name: "Share" }).click();
  await page.getByLabel("Invite as").selectOption("account");
  await page.route(
    "https://accounts.google.com/**",
    (route) => {
      const url = new URL(route.request().url());
      expect(url.searchParams.get("scope")).toContain("gmail.send");
      expect(url.searchParams.get("access_type")).toBe("offline");
      return route.fulfill({
        status: 302,
        headers: { Location: callback(url.href, owner) },
      });
    },
    { times: 1 },
  );
  await page.getByText("Connect Gmail", { exact: true }).click();
  await page.getByLabel("Email address").fill(person.email);
  await page.getByText("Send invite").click();
  await expect(page.getByText(/Invitation sent to/)).toBeVisible();
  await expect(colleague.getByLabel("Dismiss invitation")).toBeVisible();
  await colleague.getByTitle("Sign out").click({ trial: true });
  await colleague.getByLabel("Dismiss invitation").click();
  const polled = colleague.waitForResponse((r) =>
    r.url().endsWith("/api/invitations"),
  );
  await colleague.evaluate(() => window.dispatchEvent(new Event("focus")));
  expect(await (await polled).json()).toHaveLength(1);
  await expect(colleague.getByText("Accept & join")).toHaveCount(0);
  await colleague.goto("/");
  await expect(colleague.getByTitle("Sign out")).toBeVisible();
  // The room accepts the invitation, but the browser loses the response.
  await colleague.route("**/respond", async (route) => {
    const response = await route.fetch();
    expect(response.ok()).toBeTruthy();
    await route.abort("failed");
  });
  await colleague.getByText("Accept & join").click();
  await ready(colleague, "editor");
  await colleague.goto(colleague.url() + "?sharing=1");
  await ready(colleague, "editor");
  await expect(colleague.getByLabel("Invite as")).toHaveCount(0);
  await colleague.close();
  // A second recipient opens the emailed link before signing in.
  const offline = { name: "Sam", email: crypto.randomUUID() + "@example.com" };
  await page.getByLabel("Email address").fill(offline.email);
  await page.getByText("Send invite").click();
  await expect(
    page.getByText("Invitation sent to " + offline.email),
  ).toBeVisible();
  const board = new URL(page.url());
  const people = await page.request.get(
    "/api/boards/" + board.pathname.split("/")[2] + "/people",
  );
  const { id } = (await people.json()).people.find(
    (p: { email: string }) => p.email === offline.email,
  );
  const recipient = await browser.newPage();
  await recipient.goto(board.pathname + "?invitation=" + id);
  await recipient.route(
    "**/api/invitations",
    (route) => route.abort("failed"),
    { times: 1 },
  );
  await signIn(recipient, offline);
  await expect(recipient.getByRole("alert")).toContainText(
    "Couldn’t check this invitation",
  );
  await expect(recipient.getByText(/No pending invitation/)).toHaveCount(0);
  await recipient.evaluate(() => window.dispatchEvent(new Event("focus")));
  await recipient.locator(".card").getByText("Accept & join").click();
  await ready(recipient, "editor");
  await recipient.close();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Share" }).click();
  await expect(page.getByLabel("Invite as")).toHaveValue("guest");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "End interview" }).click();
  await expect(page.getByLabel("Invite as")).toHaveCount(0);
  await page.goto(board.pathname + "?sharing=1");
  await ready(page, "owner");
  await expect(page.getByLabel("Invite as")).toHaveCount(0);
  // A fresh identity sign-in must keep Gmail delivery working without reconnecting.
  await page.goto("/");
  await page.getByTitle("Sign out").click();
  await signIn(page, owner);
  await page.getByRole("button", { name: "New board" }).click();
  await page.getByLabel("Board title").fill("Next interview");
  await page.getByText("Create board").click();
  await ready(page, "owner");
  await page.getByRole("button", { name: "Share" }).click();
  await page.getByLabel("Invite as").selectOption("account");
  await page
    .locator(".person")
    .filter({ hasText: person.email })
    .getByText("Invite", { exact: true })
    .click();
  await expect(
    page.getByText("Invitation sent to " + person.email),
  ).toBeVisible();
});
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
  await login(host);
  await host.getByText("Use example").click();
  await host.getByText("Create board").click();
  await ready(host, "owner");
  const candidate = await invite(host, "editor");
  const observer = await invite(host, "viewer");
  await Promise.all([
    login(editor, "Alex", candidate),
    login(viewer, "Sam", observer),
  ]);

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
  await editor.goto(candidate.url);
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
  await host.getByRole("button", { name: "Share" }).click();
  await host.getByLabel("Role for Alex").selectOption("viewer");
  await ready(editor, "viewer");
  await ready(tab, "viewer");
  await tab.close();
  await expect(editor.getByText("API server")).toHaveCount(0);
  host.once("dialog", (d) => d.accept());
  await host.getByRole("button", { name: "End interview" }).click();
  await expect(viewer.getByRole("alert")).toBeVisible();
  await expect(editor.getByRole("alert")).toBeVisible();
  await editorContext.close();
  await viewer.close();
});

test("an owner can reuse a live drawing without changing the template", async ({
  page,
}) => {
  await login(page);
  await page.getByText("Eurovision example").click();
  await page.getByText("Create board").click();
  await ready(page, "owner");
  const original = page.url();
  await page.getByLabel("Identify bottlenecks").click();
  await expect(page.getByLabel("Identify bottlenecks")).toBeChecked();
  await page.getByText("Database", { exact: true }).click();
  await expect.poll(() => readScene(page)).toContain("Database");
  const drawing = await readScene(page);
  expect(drawing).toEqual(
    expect.arrayContaining([
      "Mobile app",
      "Cloud",
      "Java server",
      "MySQL",
      "country_code",
      "votes",
    ]),
  );
  expect(drawing.filter((x) => x === "arrow")).toHaveLength(3);
  await page.getByTitle("Back to boards").click();
  await page.getByRole("button", { name: "Use as template" }).click();
  await page.getByLabel("Board title").fill("Interview 1");
  await page.getByText("Create board").click();
  await expect(page.locator(".title")).toHaveText("Interview 1");
  await ready(page, "owner");
  expect(page.url()).not.toBe(original);
  await expect(page.getByText(/300 million people/)).toBeVisible();
  await expect(page.getByLabel("Identify bottlenecks")).not.toBeChecked();
  await expect(page.locator(".timer")).toHaveText("00:00");
  expect(await readScene(page)).toEqual(drawing);
  await page.getByText("API server", { exact: true }).click();
  await expect.poll(() => readScene(page)).toContain("API server");
  await page.goto(original);
  await ready(page, "owner");
  expect(await readScene(page)).toEqual(drawing);
  await expect(page.getByLabel("Identify bottlenecks")).toBeChecked();
});

test("only an ended interview can supply a blank exercise", async ({
  page,
}) => {
  await login(page);
  await page.getByText("Use example").click();
  await page.getByText("Create board").click();
  await ready(page, "owner");
  const source = new URL(page.url());
  const copy = page.getByRole("button", { name: "Duplicate" });
  await expect(copy).toHaveCount(0);
  const response = await page.request.post("/api/boards", {
    headers: { Origin: source.origin },
    data: { title: "Too early", sourceId: source.pathname.split("/")[2] },
  });
  expect(response.status()).toBe(404);
  await page.getByLabel("Redirect flow").click();
  await expect(page.getByLabel("Redirect flow")).toBeChecked();
  await page.getByText("Database", { exact: true }).click();
  await expect.poll(() => readScene(page)).toContain("Database");
  await page.getByRole("button", { name: "Share" }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "End interview" }).click();
  await expect(copy).toBeVisible();
  await page.getByTitle("Back to boards").click();
  await expect(page.getByText("Interview ended")).toBeVisible();
  await copy.click();
  await expect(page.getByLabel("Board title")).toHaveValue("URL shortener");
  await page.getByLabel("Board title").fill("Second interview");
  await page.getByText("Create board").click();
  await expect(page.locator(".title")).toHaveText("Second interview");
  await ready(page, "owner");
  expect(page.url()).not.toBe(source.href);
  await expect(page.getByText(/Design a service that turns/)).toBeVisible();
  for (const task of ["Redirect flow", "Unique short codes", "Expired links"]) {
    await expect(page.getByLabel(task)).not.toBeChecked();
  }
  await expect(page.getByTitle("Start timer")).toBeEnabled();
  await expect(page.locator(".timer")).toHaveText("00:00");
  expect(await readScene(page)).toEqual([]);
  await page.getByTitle("Back to boards").click();
  const active = page.locator(".card").filter({ hasText: "Second interview" });
  await expect(
    active.getByRole("button", { name: "Duplicate" }),
  ).toBeDisabled();
  const end = active.getByRole("button", { name: "End interview" });
  page.once("dialog", (dialog) => dialog.dismiss());
  await end.click();
  await expect(end).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await end.click();
  await expect(end).toHaveCount(0);
  await expect(active.getByRole("button", { name: "Duplicate" })).toBeEnabled();
  await page.goto(source.href);
  await ready(page, "owner");
  await expect(copy).toBeVisible();
  await expect(page.getByLabel("Redirect flow")).toBeChecked();
});

test("members cannot reuse invitations or manage other owners’ boards", async ({
  request,
  browser,
}) => {
  const root = "http://127.0.0.1:8787";
  const guest = await browser.newContext(),
    other = await browser.newContext();
  const post = (client: typeof request, path: string, data = {}) =>
    client.post(root + "/api/" + path, { headers: { Origin: root }, data });
  async function register(client: typeof request, name: string) {
    const start = await post(client, "auth/sign-in/social", {
      callbackURL: "/",
    });
    const { url } = await start.json();
    const result = await client.get(
      callback(url, { name, email: crypto.randomUUID() + "@example.com" }),
      { maxRedirects: 0 },
    );
    expect(result.status()).toBe(302);
  }
  await register(request, "Owner");
  await register(guest.request, "Alex");
  const { id } = await (
    await post(request, "boards", { title: "Access test" })
  ).json();
  const path = "boards/" + id + "/";
  expect((await post(request, path + "snapshot")).status()).toBe(400);
  expect(
    (await (await request.get(root + "/api/" + path + "people")).json()).shots,
  ).toHaveLength(0);
  const { code, id: grantId } = await (
    await post(request, path + "invite", { role: "viewer" })
  ).json();
  const details = { code, name: "Alex", role: "host" };
  expect((await post(other.request, path + "join", details)).status()).toBe(
    401,
  );
  expect(
    (await post(other.request, "boards", { title: "Anonymous" })).status(),
  ).toBe(401);
  await register(other.request, "Other");
  expect(
    (
      await post(other.request, path + "join", { ...details, code: "1234" })
    ).status(),
  ).toBe(403);
  const attempts = await Promise.all(
    [1, 2].map(() => post(guest.request, path + "join", details)),
  );
  expect(attempts.map((r) => r.status()).sort()).toEqual([200, 403]);
  expect((await post(other.request, path + "join", details)).status()).toBe(
    403,
  );
  expect(
    (await post(guest.request, "boards", { title: "Own board" })).status(),
  ).toBe(200);
  const another = await (
    await post(request, path + "invite", { role: "editor" })
  ).json();
  expect((await post(guest.request, path + "join", another)).status()).toBe(
    403,
  );
  expect((await post(other.request, path + "join", another)).status()).toBe(
    200,
  );
  expect(
    (await post(guest.request, path + "renew", { peer: "gone" })).status(),
  ).toBe(409);
  for (const op of [
    "invite",
    "access",
    "end",
    "check",
    "snapshot",
    "timer",
    "download",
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
        id: grantId,
        role: "remove",
      })
    ).status(),
  ).toBe(200);
  expect((await post(guest.request, path + "join", details)).status()).toBe(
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
        if (!String(url).includes("/api/boards/")) return;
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
  await login(page);
  await page.getByText("Use example").click();
  await page.getByText("Create board").click();
  await ready(page, "owner");
  const old = await page.locator("body").getAttribute("data-peer");
  await page.getByText("Database", { exact: true }).click();
  await expect(page.locator("body")).toHaveAttribute("data-dropped", "yes");
  await expect(page.locator(".status")).toHaveText("Saving…");
  await page.setViewportSize({ width: 390, height: 740 });
  await expect(page.locator(".status")).toHaveCSS("pointer-events", "none");
  await expect(page.locator(".status")).toBeVisible();
  await page.getByTitle("Toggle interview panel").click();
  await page.setViewportSize({ width: 1280, height: 720 });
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
  await ready(page, "owner");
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

test("repeated disconnects before a write stop at the retry limit and retain local export", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const Native = window.WebSocket;
    window.WebSocket = class extends Native {
      override send(data: Parameters<WebSocket["send"]>[0]) {
        if (typeof data === "string" && JSON.parse(data).type === "patch") {
          document.body.dataset.drops = String(
            Number(document.body.dataset.drops || 0) + 1,
          );
          this.close(4001, "Simulated disconnect");
        } else super.send(data);
      }
    };
  });
  await login(page);
  await page.getByText("Use example").click();
  await page.getByText("Create board").click();
  await ready(page, "owner");
  await page.getByText("Queue", { exact: true }).click();
  await expect(page.locator(".status")).toHaveText("Unsaved");
  await expect(page.locator("body")).toHaveAttribute("data-drops", "5");
  await page.getByTitle("Export drawing").click();
  const file = page.waitForEvent("download");
  await page.getByText("Save SVG").click();
  const fs = await import("node:fs");
  expect(fs.readFileSync(await (await file).path(), "utf8")).toContain("Queue");
});

test("a viewer detects a silent connection and rejoins the latest scene", async ({
  browser,
  page: host,
}) => {
  await login(host);
  await host.getByText("Use example").click();
  await host.getByText("Create board").click();
  await ready(host, "owner");
  const link = await invite(host, "viewer");
  const viewer = await browser.newPage();
  await viewer.clock.install();
  await viewer.addInitScript(() => {
    const Native = window.WebSocket;
    window.WebSocket = class extends Native {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        if (!String(url).includes("/api/boards/")) return;
        let silent = false;
        this.addEventListener("message", (event) => {
          const data = JSON.parse(event.data);
          if (data.type === "init") {
            document.body.dataset.peer = data.peer.id;
            silent = !document.body.dataset.pong;
          }
          if (data.type === "pong") document.body.dataset.pong = "received";
          if (silent && data.type !== "init") event.stopImmediatePropagation();
        });
      }
    };
  });
  await login(viewer, "Watch", link);

  await ready(viewer, "viewer");
  const old = await viewer.locator("body").getAttribute("data-peer");
  await host.getByText("Redirect flow").click();
  await viewer.clock.fastForward(26000);
  await expect(viewer.locator("body")).toHaveAttribute("data-pong", "received");
  await viewer.clock.fastForward(11000);
  await expect(viewer.locator("body")).not.toHaveAttribute("data-peer", old!);
  await ready(viewer, "viewer");
  await expect(viewer.getByRole("checkbox").first()).toBeChecked();
  await viewer.close();
});

test("a rejected session renewal stops reconnecting while an expired socket is replaced", async ({
  page,
}) => {
  // Trigger the renewal independently of the idle heartbeat and its timeout.
  await page.addInitScript(() => {
    const schedule = window.setInterval.bind(window);
    window.setInterval = ((
      fn: TimerHandler,
      ms?: number,
      ...args: unknown[]
    ) => {
      if (ms === 240000) Object.assign(window, { renewSession: fn });
      return schedule(fn, ms, ...args);
    }) as typeof window.setInterval;
  });
  const renew = () =>
    page.evaluate(() =>
      (
        window as unknown as Window & { renewSession: () => void }
      ).renewSession(),
    );
  let connections = 0,
    renewals = 0;
  page.on("websocket", (ws) => {
    if (ws.url().includes("/api/boards/")) connections++;
  });
  await page.route("**/renew", (route) =>
    route.fulfill({
      status: ++renewals === 1 ? 409 : 401,
      json: { error: "Expired" },
    }),
  );
  await login(page);
  await page.getByText("Use example").click();
  await page.getByText("Create board").click();
  await ready(page, "owner");
  await renew();
  await expect.poll(() => connections).toBe(2);
  await ready(page, "owner");
  await renew();
  await expect(page.getByRole("alert")).toBeVisible();
  expect(renewals).toBe(2);
  await renew();
  expect(renewals).toBe(2);
  expect(connections).toBe(2);
});

for (const offline of [false, true]) {
  test(`lost join response recovers ${offline ? "on retry after reconnect" : "automatically"}`, async ({
    page,
    browser,
  }) => {
    await login(page);
    await page.getByLabel("Board title").fill("Interrupted join");
    await page.getByText("Create board").click();
    await ready(page, "owner");
    const invitation = await invite(page, "editor");
    const guest = await browser.newPage();
    let joins = 0;
    let disconnected = false;
    await guest.route("**/api/boards/*/member", (route) =>
      disconnected ? route.abort("failed") : route.continue(),
    );
    await guest.route("**/api/boards/*/join", async (route) => {
      joins++;
      const response = await route.fetch();
      if (joins > 1) return route.fulfill({ response });
      expect(response.status()).toBe(200);
      disconnected = offline;
      await route.abort("failed");
    });
    await login(guest, "Alex", invitation);
    if (offline) {
      await expect(guest.getByRole("alert")).toContainText("try joining again");
      disconnected = false;
      await guest.getByLabel("Access key").clear();
      await guest.getByRole("button", { name: "Join board" }).click();
    }
    await ready(guest, "editor");
    expect(joins).toBe(1);
    await guest.close();
  });
}

test("a join that never reached the room still requires a valid key", async ({
  page,
  browser,
}) => {
  await login(page);
  await page.getByLabel("Board title").fill("Interrupted request");
  await page.getByText("Create board").click();
  await ready(page, "owner");
  const invitation = await invite(page, "viewer");
  const guest = await browser.newPage();
  await guest.route("**/api/boards/*/join", (route) => route.abort("failed"), {
    times: 1,
  });
  await login(guest, "Alex", invitation);
  await expect(guest.getByRole("alert")).toContainText("try joining again");
  const key = guest.getByLabel("Access key");
  const join = guest.getByRole("button", { name: "Join board" });
  await key.clear();
  await join.click();
  await expect(guest.getByRole("alert")).toContainText("Enter the access key");
  await key.fill("invalid");
  await join.click();
  await expect(guest.getByRole("alert")).toContainText(
    "Check your invitation code",
  );
  await key.fill(invitation.code);
  await join.click();
  await ready(guest, "viewer");
  await guest.close();
});

test("dashboard supports manual join, cross-device access and owner deletion", async ({
  page,
  browser,
}) => {
  await login(page);
  await page.getByLabel("Board title").fill("Persistent project");
  await page.getByText("Create board").click();
  await ready(page, "owner");
  const invitee = await browser.newPage();
  const invitation = await invite(page, "editor");
  const identity = await login(invitee, "Alex");
  await invitee.keyboard.press("Escape");
  await invitee.getByRole("button", { name: "Join shared board" }).click();
  await invitee
    .getByLabel("Board ID or link")
    .fill(invitation.url.split("/").pop()!);
  await invitee.getByLabel("Access key").fill(invitation.code);
  await invitee.getByRole("button", { name: "Join board" }).click();
  await ready(invitee, "editor");
  const device = await browser.newPage();
  await device.goto("/");
  await signIn(device, identity);
  await expect(
    device.getByRole("link", { name: /Persistent project/ }),
  ).toBeVisible();
  await device.getByRole("button", { name: "Join shared board" }).click();
  const link = device.getByLabel("Board ID or link");
  await link.fill(
    "https://other.example/board/" + invitation.url.split("/").pop(),
  );
  await device.getByRole("button", { name: "Join board" }).click();
  await expect(device.getByRole("alert")).toContainText("Paste the board ID");
  await link.fill(invitation.url + "/?ref=message#section");
  await device.getByRole("button", { name: "Join board" }).click();
  await ready(device, "editor");
  await device.goto(invitation.url + "/?ref=chat");
  await ready(device, "editor");
  await page.getByTitle("Back to boards").click();
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Delete Persistent project" }).click();
  await expect(page.getByText("Persistent project")).toHaveCount(0);
  await expect(device.getByRole("alert")).toBeVisible();
  await invitee.close();
  await device.close();
});

test("Google is the only sign-in option and signing out ends access", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Continue with Google" }),
  ).toBeVisible();
  await expect(page.locator("input")).toHaveCount(0);
  await expect(page.getByText(/password|create account/i)).toHaveCount(0);
  await signIn(page, {
    name: "Alex",
    email: crypto.randomUUID() + "@example.com",
  });
  await expect(page.getByText("My boards")).toBeVisible();
  await page.getByTitle("Sign out").click();
  await expect(
    page.getByRole("button", { name: "Continue with Google" }),
  ).toBeVisible();
  expect((await page.request.get("/api/boards")).status()).toBe(401);
});

test("dashboard recovers after the board list fails", async ({ page }) => {
  await page.route(
    "**/api/boards",
    (route) =>
      route.fulfill({ status: 503, json: { message: "Boards unavailable." } }),
    { times: 1 },
  );
  await page.goto("/");
  await signIn(page, {
    name: "Owner",
    email: crypto.randomUUID() + "@example.com",
  });
  await expect(page.getByRole("alert")).toHaveText("Boards unavailable.");
  await expect(page.getByText("Loading boards…")).toHaveCount(0);
  await page.getByRole("button", { name: "Retry loading boards" }).click();
  await expect(
    page.getByText("Create a board to start drawing."),
  ).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("claim results separate transferred, pending and unavailable boards", async ({
  page,
}) => {
  await login(page);
  await page.keyboard.press("Escape");
  await page.route("**/api/claim", (route) =>
    route.fulfill({
      status: 202,
      json: { count: 3, claimed: 1, pending: 2, unavailable: 3 },
    }),
  );
  await page.getByRole("button", { name: "Claim existing boards" }).click();
  await page.getByLabel("Previous host key").fill("old-host");
  await page.getByRole("button", { name: "Claim boards" }).click();
  const status = page.getByRole("dialog").getByRole("status");
  await expect(status).toContainText("Boards transferred · 1");
  await expect(status).toContainText("Still transferring · 2");
  await expect(status).toContainText("Expired or missing boards · 3");
  await page.getByRole("button", { name: "View boards" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a creation retry clears the previous error while keeping the draft", async ({
  page,
}) => {
  await login(page);
  const title = page.getByLabel("Board title");
  const create = page.getByRole("button", { name: "Create board" });
  const alert = page.getByRole("dialog").getByRole("alert");
  await title.fill("Creation retry");
  await page.route(
    "**/api/boards",
    (route) =>
      route.fulfill({
        status: 503,
        json: { error: "Creation unavailable" },
      }),
    { times: 1 },
  );
  await create.click();
  await expect(alert).toHaveText("Creation unavailable");

  let releaseRetry!: () => void;
  const retryGate = new Promise<void>((resolve) => {
    releaseRetry = resolve;
  });
  await page.route(
    "**/api/boards",
    async (route) => {
      await retryGate;
      await route.continue();
    },
    { times: 1 },
  );
  await create.click();
  try {
    await expect(create).toBeDisabled();
    await expect(alert).toHaveCount(0);
    await expect(title).toHaveValue("Creation retry");
  } finally {
    releaseRetry();
  }
  await ready(page, "owner");
});

test("named guest can rejoin but cannot share or reuse the key elsewhere", async ({
  page,
  browser,
}) => {
  await login(page);
  await page.getByText("Use example").click();
  await page.getByText("Create board").click();
  await ready(page, "owner");
  await page.getByRole("button", { name: "Share" }).click();
  await page.getByLabel("Guest name").fill("Alex");
  await expect(page.getByLabel("Hours")).toHaveValue("2");
  await page.getByText("Generate access key").click();
  const url = await page.getByLabel("Board link").inputValue();
  const code = await page.getByLabel("Access key").inputValue();
  await page.keyboard.press("Escape");
  const context = await browser.newContext();
  const guest = await context.newPage(),
    other = await browser.newPage();
  // Hold one tab's initial cookie response while a second opens the same invitation.
  const tab = await guest.context().newPage();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await tab.route("**/member?guest=*", async (route) => {
    await gate;
    await route.continue();
  });
  const started = tab.waitForRequest((r) => r.url().includes("/member?guest="));
  await tab.goto(url);
  await started;
  await guest.goto(url);
  try {
    await expect
      .poll(() =>
        guest.evaluate(
          async () => (await navigator.locks.query()).pending?.length,
        ),
      )
      .toBe(1);
  } finally {
    release();
  }
  await expect(tab.getByLabel("Access key")).toBeVisible();
  await tab.close();
  await other.route("**/member?guest=*", (route) => route.abort(), {
    times: 1,
  });
  await other.goto(url);
  await other.getByRole("link", { name: "Reopen invitation" }).click();
  for (const p of [guest, other]) {
    await p.getByLabel("Access key").fill(code);
    await p.getByRole("button", { name: "Join board" }).click();
    if (p === guest) await ready(p, "editor");
  }
  await expect(other.getByRole("alert")).toContainText("already used");
  for (const p of [guest, page])
    await expect(p.locator(".guest-name")).toHaveText("Alex [Guest]");
  await expect(
    guest.getByRole("button", { name: "Share", exact: true }),
  ).toHaveCount(0);
  const link = new URL(url);
  const endpoint =
    link.origin +
    link.pathname.replace("/board/", "/api/boards/") +
    "/invite" +
    link.search;
  expect(
    (
      await guest.request.post(endpoint, {
        headers: { Origin: link.origin },
        data: { role: "editor" },
      })
    ).status(),
  ).toBe(403);
  await guest.getByText("Redirect flow").click();
  await expect(
    page.getByRole("checkbox", { name: "Redirect flow" }),
  ).toBeChecked();
  await guest.getByText("Database", { exact: true }).click();
  await expect.poll(() => readScene(page)).toContain("Database");
  await guest.reload();
  await ready(guest, "editor");
  await page.getByRole("button", { name: "Share" }).click();
  await expect(page.getByText(/^Until /)).toBeVisible();
  await page.getByLabel("Role for Alex [Guest]").selectOption("viewer");
  await ready(guest, "viewer");
  expect(
    (
      await guest.request.post(endpoint.replace("/invite?", "/check?"), {
        headers: { Origin: link.origin },
        data: { index: 0, done: false },
      })
    ).status(),
  ).toBe(403);
  await page.getByTitle("Remove access").click();
  await expect(guest.getByRole("alert")).toBeVisible();
  await guest.reload();
  await expect(guest.getByLabel("Access key")).toBeVisible();
  await context.close();
  await other.close();
});

test("the GitHub link shows the package version across screens", async ({
  page,
}) => {
  const { version } = JSON.parse(readFileSync("package.json", "utf8"));
  const link = page.getByRole("link", { name: /on GitHub/ });
  async function checkLink() {
    await expect(link).toHaveText("v" + version);
    await expect(link).toHaveAttribute(
      "href",
      "https://github.com/nirrotsh/sharedraw",
    );
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toBeInViewport({ ratio: 1 });
    await expect
      .poll(() =>
        link
          .locator("img")
          .evaluate((img) => (img as HTMLImageElement).naturalWidth),
      )
      .toBeGreaterThan(0);
  }
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  await checkLink();
  await signIn(page, {
    name: "Owner",
    email: crypto.randomUUID() + "@example.com",
  });
  await expect(page.getByText("My boards")).toBeVisible();
  await checkLink();
  await page.getByRole("button", { name: "New board" }).click();
  await page.getByText("Use example").click();
  await page.getByText("Create board").click();
  await ready(page, "owner");
  await checkLink();
  await expect(page.getByTitle("Toggle interview panel")).toBeInViewport({
    ratio: 1,
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await checkLink();
});
