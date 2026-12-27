# Changelog

## Unreleased

- Share typed board, account and room API contracts between the client and Worker.

- Track room SQLite reads and writes and fill gaps in early main and drawing latency history.

- Render isolated edits immediately and batch bursts of drawing and cursor updates.
- Check recovery from paused rendering and track click-to-remote-canvas latency across two browsers.
- Report bundle sizes and contributors by loading stage.
- Validate board and room inputs and bound incoming cursor coordinates.
- Measure room SQLite statements for cursor bursts, drawing edits and duplicate patches.
- Show the current version and link to GitHub in the top bar.
- Separate WebSocket connection, lease and retry handling from React rendering.
- Send pending drawing edits every 32 ms instead of 80 ms for faster collaboration.
- Archive main performance results and compare PRs with historical baselines.
- Cache drawing order and isolate mutable fields when copying elements.
- Isolate browser, Worker and test type checks and extract shared dialogs, joining, timer and grant logic.
- License ShareDraw under the MIT License.
- Compare cold browser startup and JavaScript loaded before each screen is ready.
- Reuse room metadata across WebSocket frames while checking access on every message.

## 0.1.1 - 2026-12-25

- Run lint, formatting, build and browser checks on pull requests ([#8](https://github.com/nirrotsh/sharedraw/pull/8)).
- Test guest cookie protections and API cache policy ([#9](https://github.com/nirrotsh/sharedraw/pull/9)).
- Measure drawing synchronization, validation and scene updates ([#10](https://github.com/nirrotsh/sharedraw/pull/10)).
- Report timing and compressed bundle changes on pull requests ([#11](https://github.com/nirrotsh/sharedraw/pull/11)).
- Add semantic version preparation and changelog checks.

## 0.1.0 - 2026-12-24

- Record the existing ShareDraw baseline with Google sign-in, personal boards and named guest invitations.
- Collaborate on drawings with live cursors, an interview checklist, timer, snapshots and image export.
