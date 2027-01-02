# Changelog

## Unreleased

- Deliver invitation updates over WebSockets and stop polling idle inboxes.

## 0.2.0 - 2027-01-02

### Interview boards

- End an interview from **My boards** using the stop icon. Confirming permanently revokes shared access.
- Use the overlapping squares icon to duplicate an interview you ended. The new board keeps the prompt and checklist topics and starts with a blank canvas, unchecked topics, a reset timer and no participants or snapshots.

### Co-interviewer invitations

- Invite co-interviewers by email through Gmail, respond in ShareDraw and reuse recent recipients.
- Dismiss invitation alerts without declining. Alerts stay below the board controls. After Gmail consent, sharing reopens only for owners of open interviews.
- Recover interrupted invitation acceptances, distinguish inbox errors from an empty inbox and prevent stale invitations from taking effect.

### Reliability and maintenance

- Limit board API traffic and WebSocket traffic. Clean up expired guest access and invitations using an index for invitation expiry.
- Report board lifecycle failures with stable codes and identify the recovery step for pending claims and deletions.

## 0.1.2 - 2026-12-27

### Collaboration and performance

- Send drawing edits every 32 ms instead of 80 ms. Render isolated edits immediately and batch bursts of drawing and cursor updates.
- Restore the latest scene when rendering resumes. Cache drawing order and reduce copying while keeping editor changes isolated.
- Reuse room metadata across WebSocket frames while checking access on every message.
- Stop updating the interview timer while paused or closed.

### Reliability and maintenance

- Validate board and room requests and discard out-of-range cursor updates without disconnecting participants.
- Separate WebSocket connection, lease and retry handling from React. Reject invalid handshakes and stop retries after disposal.
- Share typed API contracts between the client and Worker. Check browser, Worker and test code in separate TypeScript projects.
- Extract shared dialogs, board joining, the interview timer and room grant logic into focused modules.

### Performance monitoring

- Report bundle sizes and contributors by loading stage. Compare browser startup and click-to-remote-canvas latency across revisions.
- Track room SQLite reads and writes for pointer bursts, drawing edits and replayed patches.
- Archive performance results on main, backfill early measurements and compare pull requests with historical baselines.

### Project information

- Show the current version and GitHub link in the top bar.
- License ShareDraw under the MIT License.

## 0.1.1 - 2026-12-25

- Run lint, formatting, build and browser checks on pull requests ([#8](https://github.com/nirrotsh/sharedraw/pull/8)).
- Test guest cookie protections and API cache policy ([#9](https://github.com/nirrotsh/sharedraw/pull/9)).
- Measure drawing synchronization, validation and scene updates ([#10](https://github.com/nirrotsh/sharedraw/pull/10)).
- Report timing and compressed bundle changes on pull requests ([#11](https://github.com/nirrotsh/sharedraw/pull/11)).
- Add semantic version preparation and changelog checks.

## 0.1.0 - 2026-12-24

- Record the existing ShareDraw baseline with Google sign-in, personal boards and named guest invitations.
- Collaborate on drawings with live cursors, an interview checklist, timer, snapshots and image export.
