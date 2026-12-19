# ShareDraw deployment and operating limits

## Architecture

- React, TypeScript and Vite render the split interview workspace. The [MIT-licensed Excalidraw React editor](https://github.com/excalidraw/excalidraw) loads when a participant opens a board. The build copies fonts into the Worker assets.
- One [Worker serves static assets](https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/) and routes API calls. [Better Auth](https://better-auth.com/docs/concepts/plugins) issues host sessions through a private key sign-in endpoint. D1 stores host records and the board index. Only the owner can register hosts.
- One SQLite-backed [Durable Object per board](https://developers.cloudflare.com/durable-objects/best-practices/websockets/) stores the brief, access grants, timer, snapshots and Excalidraw elements. Hibernatable WebSockets carry changes and presence. The server checks membership and role before accepting edits. It forces periodic reauthorization after five minutes and disconnects guests on permission changes.
- Each guest gets a board link and a one-time code shared in chat. The first person to redeem the code chooses a display name. The room stores digests of pending codes and guest credentials. Unused codes expire after 24 hours or at board expiry, whichever comes first. A successful join sets a board-specific HttpOnly cookie.

## Stage first

1. Use an isolated Cloudflare account or project for staging. Choose a Worker name and its final HTTPS origin. Run `npx wrangler login` and `npx wrangler d1 create sharedraw`. Replace the placeholder D1 ID in [wrangler.jsonc](wrangler.jsonc), and set the Worker and database names for the target. Use a separate config with distinct resources for production. Pass its path with `--config` on each Wrangler command.
2. Generate a unique owner key with `openssl rand -hex 32` and store it in a password manager. Supply its lowercase SHA-256 hex digest as `HOST_KEY_HASH`. To calculate the digest, pipe the exact key without a trailing newline to `openssl dgst -sha256`. Use the original key on the host sign-in screen.
3. Install and validate the release. With the local server stopped, run `npm ci`, `npm run check` and `npm test` after installing Playwright Chromium. Apply D1 migrations before first traffic. The Durable Object migration is included in Wrangler configuration.
4. Supply each binding below with `npx wrangler secret put NAME` on the target Worker. Keep local test codes disabled. Set all bindings before inviting participants.

| Binding | Value |
| --- | --- |
| APP_ORIGIN | Exact HTTPS origin, without a trailing slash |
| HOST_KEY_HASH | SHA-256 digest of the private owner key |
| BETTER_AUTH_SECRET | Unique random secret for this environment, at least 32 bytes |

```sh
npx wrangler d1 migrations apply DB --remote
npm run build
npx wrangler deploy
```

5. Verify the owner sign-in, guest code redemption and browser cookies with synthetic accounts. Rehearse timed interviews across two networks, including a disconnect, simultaneous edits, undo, viewer restrictions, role changes and an expired link. Check the expiry alarm, restore procedure, billing and error monitoring before expanding access. Keep logs free of codes, invite URLs, emails and drawings.
6. For a faulty release, stop new invitations and roll back compatible Worker code. A code rollback leaves D1 and room data intact. Use additive migrations. After any data recovery, invalidate restored invitations and memberships before reopening affected boards.

## Pilot constraints

- A board expires seven days after creation. Its alarm erases live room storage independently of D1. A scheduled Worker removes expired directory rows every 15 minutes, retrying at the next run after an outage. This policy does not purge identity records, provider backups or downloaded copies. Agree on retention with the hiring team before collecting interview data.
- Each room is capped at 32 grants including the host, 12 snapshots, 2,000 elements including deletion records and 1.5 MB of serialized scene data. Patches are limited to 400,000 UTF-8 bytes. Large drawings and offline work are outside this pilot.
- The client batches changes by element. Higher versions win, with a nonce tie break. Simultaneous changes to one shape can overwrite each other. Wait for **Live** before closing a tab. Pending edits are held in memory. Snapshots are downloadable drawings, without in-app restore.
- Images, embeds and links are excluded from synchronization. The default shape tools cover drawing and architecture diagrams. Validate resource limits and harden incoming element schema checks further before allowing untrusted public registration.

## Sign-in and synchronization

The [Cloudflare rate limit binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) caps sign-in attempts at 30 per client IP per minute per Cloudflare location before room lookup. Guests can access only the board they joined. The host selects the role and can revoke pending codes or remove members from **Invite**. Display names are self-reported. Anyone who obtains an unused code and link can redeem them.

The owner can issue a separate key for each interviewer via **Manage hosts**. Keys are shown once. Replacing a key invalidates existing host sessions. Revoking a host closes access to their boards, including guest access, as current socket leases lapse. Recreating a host with the same name creates a new identity. Owner access is configured through the Worker secret. Rotating that secret changes future owner sign-ins. Invalidate existing owner sessions separately when needed.

The client renews its five-minute connection lease every four minutes through an authenticated request. If renewal lapses, reconnect checks the session again. Sign-out in a different tab can leave an existing socket active until its lease expires. Removing a guest and ending the interview disconnect guests directly.

A room validates drawing fields, retains only the supported properties, and updates a cached scene after each SQLite transaction. Patches are split at element boundaries. A single oversized edit or full room pauses synchronization and leaves the canvas available for export. Rate bursts trigger a delayed reconnect. Idle tabs check for an automatic WebSocket response every 25 seconds and reconnect after 10 seconds without a reply. After four failed retries with no progress, local edits remain exportable. The browser reconnects after 12 seconds without an initial scene or progress on pending writes. Reconnection compares unsaved edits to the latest server versions. Wait for the saving indicator to clear before leaving. The status indicator is visible on desktop and mobile.
