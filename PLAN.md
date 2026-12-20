# ShareDraw deployment and operating limits

## Architecture

- React, TypeScript and Vite render the split interview workspace. The [MIT-licensed Excalidraw React editor](https://github.com/excalidraw/excalidraw) loads when a participant opens a board. The build copies fonts into the Worker assets.
- One [Worker serves static assets](https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/) and routes API calls. Better Auth handles Google OAuth, verified email/password accounts, recovery, linking and sessions. D1 stores identities, board ownership and the shared board directory.
- A SQLite-backed [Durable Object per board](https://developers.cloudflare.com/durable-objects/best-practices/websockets/) stores the brief, access grants, timer, snapshots and Excalidraw elements. Hibernatable WebSockets carry changes and presence. The room enforces membership and role for live and HTTP operations. A stale directory entry cannot grant access.
- A signed-in recipient redeems a single-use key against a board ID. The room stores the key digest and binds the grant to an account on redemption. Anyone with an unused key and link can redeem it first. Keys expire after 24 hours or at board expiry, whichever comes first. Share them privately.
- Room grants are copied to the D1 membership directory on join, role change, removal and interview end. The room records pending changes in SQLite and retries failed directory writes by alarm. Drawing and brief timestamps are written to D1 in batches.

## Stage first

1. Use an isolated Cloudflare account or project for staging. Choose a Worker name and its final HTTPS origin. Run `npx wrangler login` and `npx wrangler d1 create sharedraw`. Replace the placeholder D1 ID in [wrangler.jsonc](wrangler.jsonc), and set the Worker and database names for the target. Use a separate config with distinct resources for production. Pass its path with `--config` on each Wrangler command.
2. Configure a [Google OAuth web client](https://better-auth.com/docs/authentication/google) with the exact callback URL `https://YOUR_ORIGIN/api/auth/callback/google`. Use a separate development client for `http://127.0.0.1:8787/api/auth/callback/google`. Enable the appropriate test users while the OAuth app is in testing. Only basic identity scopes are needed.
3. Verify a sender domain in [Resend](https://resend.com/docs/send-with-cloudflare-workers) for verification and password recovery messages. Configure both providers for the full sign-in screen. Each method appears only when configured. Local email previews require both `LOCAL_CODES=true` and the exact loopback origin. Never enable them in staging or production.
4. Supply each required binding with `npx wrangler secret put NAME` on the target Worker. Use distinct credentials per environment. Never put provider secrets in Vite variables or source control.

| Binding | Value |
|---|---|
| APP_ORIGIN | Exact HTTPS origin without a trailing slash |
| BETTER_AUTH_SECRET | Unique random secret of at least 32 bytes, retained between deployments |
| GOOGLE_CLIENT_ID | Google web client ID |
| GOOGLE_CLIENT_SECRET | Google web client secret |
| RESEND_API_KEY | Resend sending key |
| MAIL_FROM | Sender address on the verified domain |
| HOST_KEY_HASH | Existing owner key digest during migration only |

5. Stop local development, run `npm ci`, `npm run check` and `npm test` with Chromium installed. Back up existing data and apply the D1 migrations before routing traffic to the new Worker. Migration 0006 adds a column to the boards table. The previous Worker uses positional inserts and cannot create boards against the migrated schema. Schedule a maintenance window and prepare a compatible rollback build.

```sh
npx wrangler d1 migrations apply DB --remote
npm run build
npx wrangler deploy
```

6. Test real Google sign-in, registration, mail delivery, password reset and a shared link across two devices. For an existing email account, sign in with the password first and choose **Link Google account** using the same address. Automatic linking by email is disabled. Verify role changes, reconnection, deletion and expiry before admitting users. Monitor Worker CPU, storage, provider quotas and billing. Keep logs free of keys, verification links, tokens, emails and drawings.

## Moving existing interviews

- Announce the change before deployment. The new release requires a verified account for every participant. Existing host keys are only accepted by **Claim existing boards**. Keep the existing owner digest during the claim period. Other host keys are checked against the existing hosts table.
- The first successful claim moves all active boards for the key to the signed-in account. The original seven-day expiry remains in force. The first owner visit replaces the legacy room grant and discards guest grants and unused invitations. Reissue keys for collaborators. Drawings, brief and snapshots remain in the same room. Expired boards cannot be recovered by claiming.
- Complete migrations before the original expiry dates. Retire the old owner secret after claims. A rollback must preserve the migrated ownership and account permissions. Restoring a database backup alone does not restore room data.

## Operating limits

- New boards are persistent by default. Owners can opt into automatic deletion seven days after creation. D1 uses the maximum safe integer as the no-expiry marker. Permanent rooms do not schedule an expiry alarm. Temporary rooms erase storage at expiry independently of D1. Every 15 minutes the Worker removes expired board rows and old email rate counters. Deleting a board also deletes its directory memberships. Account records, backups and downloads have separate lifetimes.
- New board creation stops at 100 active owned boards. A room allows 64 simultaneous connections, up to five per member. Sign-in, sign-up, board creation, recovery, key claim and join requests are rate limited by operation and client IP at each Cloudflare location. Email delivery is limited to five messages per recipient per 15-minute window.
- Each room is capped at 32 grants including the owner, 12 snapshots, 2,000 elements including deletion records and 1.5 MB of serialized scene data. Patches are limited to 400,000 UTF-8 bytes. Large drawings and offline work are outside this pilot.
- The client batches changes by element. Higher versions win, with a nonce tie break. Simultaneous changes to one shape can overwrite each other. Wait for **Live** before closing a tab. Pending edits are held in memory. Snapshots are downloadable drawings, without in-app restore.
- Images, embeds and links are excluded from synchronization. The default shape tools cover drawing and architecture diagrams. Review resource usage and retention requirements before opening registration to a wider audience.

## Sign-in and synchronization

The client renews its five-minute connection lease every four minutes through an authenticated request. If renewal lapses, reconnect checks the session again. Sign-out in a different tab can leave an existing socket active until its lease expires. Removing a member and ending the interview disconnect affected members directly.

A room validates drawing fields, retains only the supported properties, and updates a cached scene after each SQLite transaction. Patches are split at element boundaries. A single oversized edit or full room pauses synchronization and leaves the canvas available for export. Rate bursts trigger a delayed reconnect. Idle tabs check for an automatic WebSocket response every 25 seconds and reconnect after 10 seconds without a reply. After four failed retries with no progress, local edits remain exportable. The browser reconnects after 12 seconds without an initial scene or progress on pending writes. Reconnection compares unsaved edits to the latest server versions. Wait for the saving indicator to clear before leaving. The status indicator is visible on desktop and mobile.
