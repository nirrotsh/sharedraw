import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync, mkdirSync } from "node:fs";
if (!existsSync(".dev.vars")) {
  writeFileSync(
    ".dev.vars",
    [
      "APP_ORIGIN=http://127.0.0.1:8787",
      "HOST_EMAILS=host@example.com",
      "LOCAL_CODES=true",
      "BETTER_AUTH_SECRET=" + randomBytes(32).toString("hex"),
      "",
    ].join("\n"),
    { mode: 0o600, flag: "wx" },
  );
}
mkdirSync("dist", { recursive: true });
