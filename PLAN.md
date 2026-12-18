# ShareDraw deployment and operating limits

## Architecture

- React, TypeScript and Vite render the split interview workspace. The [MIT-licensed Excalidraw React editor](https://github.com/excalidraw/excalidraw) loads when a participant opens a board. The build copies fonts into the Worker assets.
- One [Worker serves static assets](https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/) and routes API calls. [Better Auth email codes](https://www.better-auth.com/docs/plugins/email-otp) verify identities. D1 stores auth records and the host board index. A comma-separated list of approved email addresses controls creation.
- One SQLite-backed [Durable Object per board](https://developers.cloudflare.com/durable-objects/best-practices/websockets/) stores the brief, access grants, timer, snapshots and Excalidraw elements. Hibernatable WebSockets carry changes and presence. The server checks membership and role before accepting edits. It forces periodic reauthorization after five minutes and disconnects guests on permission changes.
- The host copies a link with a random fragment. The room stores a digest and requires the intended verified email. A successful join consumes the link and creates membership. Unused links expire in 24 hours. Reissuing one invalidates the previous link. Refreshing during sign-in loses the fragment, so reopen the original link if needed.

## Stage first

1. Use an isolated Cloudflare account or project for staging. Choose a Worker name and its final HTTPS origin. Run `npx wrangler login` and `npx wrangler d1 create sharedraw`. Replace the placeholder D1 ID in [wrangler.jsonc](wrangler.jsonc), and set the Worker and database names for the target. Use a separate config with distinct resources for production. Pass its path with `--config` on each Wrangler command.
2. Configure a verified sending domain and a restricted [Resend email API key](https://resend.com/docs/api-reference/emails/send-email). The email provider is a hosted dependency. The Worker uses its HTTP API only for codes. To switch providers, replace the delivery callback in [worker/index.ts](worker/index.ts).
3. Install and validate the release. With the local server stopped, run `npm ci`, `npm run check` and `npm test` after installing Playwright Chromium. Apply D1 migrations before first traffic. The Durable Object migration is included in Wrangler configuration.
4. Supply each binding below with `npx wrangler secret put NAME` on the target Worker. Keep local test codes disabled. Set all bindings before inviting participants.

| Binding | Value |
| --- | --- |
| APP_ORIGIN | Exact HTTPS origin, without a trailing slash |
| HOST_EMAILS | Comma-separated authorized creator addresses |
| BETTER_AUTH_SECRET | Unique random secret for this environment, at least 32 bytes |
| EMAIL_FROM | Verified sender address |
| RESEND_API_KEY | Sending credential |

```sh
npx wrangler d1 migrations apply DB --remote
npm run build
npx wrangler deploy
```

5. Verify the production mail path and browser cookies with synthetic accounts. Rehearse timed interviews across two networks, including a disconnect, simultaneous edits, undo, viewer restrictions, role changes and an expired link. Check the expiry alarm, restore procedure, billing and error monitoring before expanding access. Keep logs free of codes, invite URLs, emails and drawings.
6. For a faulty release, stop new invitations and roll back compatible Worker code. A code rollback leaves D1 and room data intact. Use additive migrations. After any data recovery, invalidate restored invitations and memberships before reopening affected boards.

## Pilot constraints

- A board expires seven days after creation. Its alarm erases live room storage independently of D1. A scheduled Worker removes expired directory rows every 15 minutes, retrying at the next run after an outage. This policy does not purge identity records, provider backups or downloaded copies. Agree on retention with the hiring team before collecting interview data.
- Each room is capped at 32 grants including the host, 12 snapshots, 2,000 elements including deletion records and 1.5 MB of serialized scene data. Patches are limited to 400,000 UTF-8 bytes. Large drawings and offline work are outside this pilot.
- The client batches changes by element. Higher versions win, with a nonce tie break. Simultaneous changes to one shape can overwrite each other. Wait for **Live** before closing a tab. Pending edits are held in memory. Snapshots are downloadable drawings, without in-app restore.
- Images, embeds and links are excluded from synchronization. The default shape tools cover drawing and architecture diagrams. Validate resource limits and harden incoming element schema checks further before allowing untrusted public registration.

## Sign-in and synchronization

The [Cloudflare rate limit binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) caps sign-in attempts at 30 per client IP per minute per Cloudflare location before room lookup. D1 limits each eligible recipient to one send per minute and five per 15-minute window across IP addresses. A failed delivery still consumes its reservation. The sweep removes idle counters. Assign a distinct namespace ID per environment. Production email sign-in accepts approved hosts, existing members on a board URL, or invitees using an unexpired fragment and matching address. The loopback demo allows arbitrary local test accounts. Do not expose it through a tunnel. A returning member may reopen the original link. Membership grants access independently of the consumed invitation.

The client renews its five-minute connection lease every four minutes through an authenticated request. If renewal lapses, reconnect checks the session again. Sign-out in a different tab can leave an existing socket active until its lease expires. Removing a guest and ending the interview disconnect guests directly.

A room validates drawing fields, retains only the supported properties, and updates a cached scene after each SQLite transaction. Patches are split at element boundaries. A single oversized edit or full room pauses synchronization and leaves the canvas available for export. Rate bursts trigger a delayed reconnect. Idle tabs check for an automatic WebSocket response every 25 seconds and reconnect after 10 seconds without a reply. After four failed retries with no progress, local edits remain exportable. The browser reconnects after 12 seconds without an initial scene or progress on pending writes. Reconnection compares unsaved edits to the latest server versions. Wait for the saving indicator to clear before leaving. The status indicator is visible on desktop and mobile.
