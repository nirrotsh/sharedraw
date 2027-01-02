# ShareDraw deployment and operating limits

## Architecture

- React, TypeScript and Vite render the split interview workspace. The [MIT-licensed Excalidraw React editor](https://github.com/excalidraw/excalidraw) loads when a participant opens a board. The build copies fonts into the Worker assets.
- One [Worker serves static assets](https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/) and routes API calls. Better Auth handles Google OAuth and sessions. Google is the sole sign-in method. [Issue #2](https://github.com/nirrotsh/sharedraw/issues/2) tracks future email/password support. D1 stores identities, board ownership and the shared board directory.
- A SQLite-backed [Durable Object per board](https://developers.cloudflare.com/durable-objects/best-practices/websockets/) stores the brief, access grants, timer, snapshots and Excalidraw elements. Hibernatable WebSockets carry changes and presence. The room enforces membership and role for live and HTTP operations. A stale directory entry cannot grant access.
- Each eligible recipient has a hibernating inbox WebSocket. After invitation changes commit to D1, the room signals affected recipients to refresh their authenticated inbox. The browser also refreshes on connection, focus and invitation expiry. Failed connections retry with backoff.
- The room binds email invitations to a recipient address and stores only the key digest. Gmail and Google Workspace users can respond through the private D1 inbox. The fallback key requires the same signed-in address. Legacy account keys remain transferable until first use. Keys expire after 24 hours or at board expiry, whichever comes first. Share them privately.
- Guest links bypass account sign-in. First redemption binds the invitation to a browser via an HttpOnly cookie. The room limits HTTP requests and socket leases to the fixed access window (1–24 hours from redemption, default 2). Guest grants stay in the room and never enter D1.
- Account grants are copied to the D1 membership directory on join, role change, removal and interview end. The room records pending changes in SQLite and retries failed directory writes by alarm. Drawing and brief timestamps are written to D1 in batches. A shared board visit updates its dashboard ordering in the background. Pasting a link to check membership does not record a visit.

## Stage first

1. Use an isolated Cloudflare account or project for staging. Choose a Worker name and its final HTTPS origin. Run `npx wrangler login` and `npx wrangler d1 create sharedraw`. Replace the placeholder D1 ID in [wrangler.jsonc](wrangler.jsonc), and set the Worker and database names for the target. Use a separate config with distinct resources for production. Pass its path with `--config` on each Wrangler command.
2. Configure a [Google OAuth web client](https://better-auth.com/docs/authentication/google) with the exact callback URL `https://YOUR_ORIGIN/api/auth/callback/google`. Use a separate development client for `http://127.0.0.1:8787/api/auth/callback/google`. Enable the appropriate test users while the OAuth app is in testing. Basic sign-in uses identity scopes. For co-interviewer invitations enable the Gmail API and configure the additional send permission as described in [Gmail setup](README.md#gmail-setup).
3. Supply each required binding with `npx wrangler secret put NAME` on the target Worker. Use distinct credentials per environment. Never put provider secrets in Vite variables or source control.

| Binding | Value |
|---|---|
| APP_ORIGIN | Exact HTTPS origin without a trailing slash |
| BETTER_AUTH_SECRET | Unique random secret of at least 32 bytes, retained between deployments |
| GOOGLE_CLIENT_ID | Google web client ID |
| GOOGLE_CLIENT_SECRET | Google web client secret |
| HOST_KEY_HASH | Existing owner key digest during migration only |

4. Stop local development, run `npm ci`, `npm run check` and `npm test` with Chromium installed. Back up existing data and apply the D1 migrations before routing traffic to the new Worker. Migrations 0006 and 0007 add directory timestamps and lifecycle tracking to the boards table. The previous Worker uses positional inserts and cannot create boards against the migrated schema. Schedule a maintenance window and prepare a compatible rollback build.

```sh
npx wrangler d1 migrations apply DB --remote
npm run build
npx wrangler deploy
```

5. Test real Google sign-in, sign-out and opening a shared link across two devices. Confirm the first sign-in creates an account and returning members can reopen boards without a key. Verify role changes, reconnection, deletion and expiry before admitting users. Monitor Worker CPU, storage, provider quotas and billing. Keep logs free of keys, tokens, emails and drawings.

## Moving existing interviews

- Announce the change before deployment. Owners and account members need a verified Google account. Guests join with the link and code in a browser that accepts the `__Host-sd_guest` cookie (`sd_guest` on local HTTP). Existing host keys are only accepted by **Claim existing boards**. Keep the existing owner digest during the claim period. Other host keys are checked against the existing hosts table.
- The first successful claim moves all active boards for the key to the signed-in account. The original seven-day expiry remains in force. Before a claimed board becomes available, the room replaces the legacy grant, discards guest grants and unused invitations, and closes existing connections. This happens without waiting for the first owner visit. Reissue keys for collaborators. Drawings, brief and snapshots remain in the same room. The claim summary separates transferred boards, pending transfers and boards that expired or were missing. A confirmed missing room releases its directory entry. A failed room request remains eligible for retry.
- Complete migrations before the original expiry dates. Retire the old owner secret after claims. A rollback must preserve the migrated ownership and account permissions. Restoring a database backup alone does not restore room data.

## Operating limits

- Configure the BOARD_LIMIT binding alongside AUTH_LIMIT. Board endpoints share 120 requests per minute per authenticated user or guest client IP at each Cloudflare location. Live connections and lease renewals are exempt. Session verification precedes throttling, so it still incurs authentication reads. The limits are local abuse safeguards, not global billing caps. Guest clients behind a shared IP share the guest budget.

- New boards are persistent by default. Owners can opt into automatic deletion seven days after creation. D1 uses the maximum safe integer as the no-expiry marker. Permanent rooms have no board expiry. Issuing an invitation or redeeming guest access schedules cleanup. Room alarms purge expired grants and schedule the next deadline. Older idle rooms pick this up on their next alarm or invitation. Temporary rooms erase storage at expiry independently of D1. Every 15 minutes the Worker queues expired boards for deletion and removes old email rate counters. The directory retains a retry record through expiry until the room confirms erasure. Deleting a board also deletes its directory memberships. Account records, backups and downloads have separate lifetimes.
- Only active boards can be opened or listed. Creation first reserves a slot. If activation and immediate cleanup both fail, the client receives a 503 and can refresh the dashboard before retrying. An interrupted creation older than 15 minutes is queued for erasure. A delete request hides the board and frees the slot before erasing room data. The same cleanup process retries interrupted deletions.
- Claim and delete return HTTP 202 when work remains. A claim processes up to 20 rooms immediately. The 15-minute scheduled handler retries up to 20 pending operations per run, rotating earlier attempts behind other work. During a delay a previously connected client can retain access until its lease expires (at most five minutes). Pending boards cannot renew leases. Refresh the dashboard to see completed claims. If a backlog persists, inspect `SELECT lifecycle, count(*), min(attempted_at) FROM boards WHERE lifecycle != 'active' GROUP BY lifecycle` and Worker warnings.
- New board creation stops at 100 active owned boards. A room allows 64 simultaneous connections, up to five per member. Sign-in, board creation, key claim and join requests are rate limited by operation and client IP at each Cloudflare location.
- Each room is capped at 32 grants including the owner, 12 snapshots, 2,000 elements including deletion records and 1.5 MB of serialized scene data. Patches are limited to 400,000 UTF-8 bytes. Each socket permits up to 80 frames and 4 MB per wall-clock second while the room stays resident. Clients pace drawing patches at 1.6 MB/s with a 1.6 MB burst and coalesce queued edits. Reconnecting or waking the room resets these in-memory counters. Large drawings and offline work are outside this pilot.
- The client batches changes by element. Higher versions win, with a nonce tie break. Simultaneous changes to one shape can overwrite each other. Wait for **Live** before closing a tab. Pending edits are held in memory. Snapshots are downloadable drawings, without in-app restore.
- Images, embeds and links are excluded from synchronization. The default shape tools cover drawing and architecture diagrams. Review resource usage and retention requirements before opening registration to a wider audience.

## Sign-in and synchronization

The client renews its five-minute connection lease every four minutes through an authenticated request. If renewal lapses, reconnect checks the session again. Sign-out in a different tab can leave an existing socket active until its lease expires. Removing a member and ending the interview disconnect affected members directly.

A room validates drawing fields, retains only the supported properties, and updates a cached scene after each SQLite transaction. Patches are split at element boundaries. A single oversized edit or full room pauses synchronization and leaves the canvas available for export. Rate bursts trigger a delayed reconnect. Idle tabs check for an automatic WebSocket response every 25 seconds and reconnect after 10 seconds without a reply. After four failed retries with no progress, local edits remain exportable. The browser reconnects after 12 seconds without an initial scene or progress on pending writes. Reconnection compares unsaved edits to the latest server versions. Wait for the saving indicator to clear before leaving. The status indicator is visible on desktop and mobile.

## Board recovery

A 202 response means a durable claim or deletion job remains for the scheduled
sweep. Wait for the next sweep and refresh the board list. A 503 with
`creationUnconfirmed`, `claimUnconfirmed` or `deletionUnconfirmed` means the
transition could not be confirmed. Refresh before retrying to avoid duplicate
work. For an unconfirmed claim, first wait for the next 15-minute sweep.
A transfer in progress is hidden from the board list and its original key
cannot claim the same rows again. A 503 with `creationExpired` can be retried.
These codes cover lifecycle operations after authentication. Authentication
and session storage outages are outside this contract. A 409 quota error requires freeing capacity. A missing board or invalid
claim key requires checking the board or key.

Pending deletion logs identify room erasure or directory removal. Claim logs
identify ownership transfer or directory activation. These logs omit board
contents, keys, identities and raw storage errors. Never remove the directory
retry record before the room is erased.
