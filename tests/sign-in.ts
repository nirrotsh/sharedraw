import { expect, type Page } from "@playwright/test";
export function callback(
  url: string,
  identity: { name: string; email: string },
) {
  const auth = new URL(url);
  expect(auth.hostname).toBe("accounts.google.com");
  const target = new URL(auth.searchParams.get("redirect_uri")!);
  target.searchParams.set("state", auth.searchParams.get("state")!);
  target.searchParams.set(
    "code",
    JSON.stringify({
      ...identity,
      hd: "example.com",
      includeGranted:
        auth.searchParams.get("include_granted_scopes") === "true",
      gmail: auth.searchParams.get("scope")?.includes("gmail.send"),
      sub: identity.email,
      nonce: auth.searchParams.get("nonce"),
    }),
  );
  return target.href;
}
export async function signIn(
  page: Page,
  identity: { name: string; email: string },
) {
  await page.route(
    "https://accounts.google.com/**",
    (route) =>
      route.fulfill({
        status: 302,
        headers: { Location: callback(route.request().url(), identity) },
      }),
    { times: 1 },
  );
  await page.getByRole("button", { name: "Continue with Google" }).click();
}
