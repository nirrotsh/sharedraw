import { randomBytes } from "node:crypto";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { migrate, mockGoogle } from "./google.mjs";

// Only this isolated test process substitutes Google's HTTP responses.
// The production Worker and the interactive dev server always use Google.
const mf = new Miniflare(
  convertV4MiniflareOptions({
    host: "127.0.0.1",
    port: 8787,
    modules: true,
    scriptPath: ".wrangler/bundle/index.js",
    compatibilityDate: "2026-06-01",
    compatibilityFlags: ["nodejs_compat"],
    bindings: {
      APP_ORIGIN: "http://127.0.0.1:8787",
      BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
      GOOGLE_CLIENT_ID: "google-test",
      GOOGLE_CLIENT_SECRET: "test-secret",
    },
    outboundService: mockGoogle(),
    assets: {
      directory: "./dist",
      binding: "ASSETS",
      run_worker_first: ["/api/*"],
      routerConfig: { has_user_worker: true },
      assetConfig: { not_found_handling: "single-page-application" },
    },
    d1Databases: ["DB"],
    durableObjects: {
      INBOXES: { className: "Inbox", useSQLite: true },
      ROOMS: { className: "Room", useSQLite: true },
    },
    ratelimits: {
      BOARD_LIMIT: { namespace_id: "8318", simple: { limit: 120, period: 60 } },
      AUTH_LIMIT: { namespace_id: "8317", simple: { limit: 30, period: 60 } },
    },
  }),
);
await migrate(mf);
console.log("ShareDraw tests ready", (await mf.ready).origin);
