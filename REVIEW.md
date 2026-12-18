# ShareDraw pilot review

Reviewers used the same 100-point rubric for a small interview pilot. Correctness and synchronization carry 30 points, access control and security 25, maintainability 20, tests 15, and usability and operations 10. A score is a reviewer's judgment of this revision. It does not certify a live deployment.

## Scores by revision

The stopping rule was a score above 95 from both reviewers or three rounds of implementation. The last application revision reviewed was `d3f5acb`. Each row reflects a fresh assessment. Individual category scores can fall as new issues come to light.

| Revision | Reviewer | Sync | Access | Maintainability | Tests | UX and operations | Total |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Baseline · `f95d935` | Codex Astra 6.3 | 21 | 22 | 14 | 11 | 8 | 76 |
| Baseline · `f95d935` | OpenCode Gemini Neon | 22 | 18 | 13 | 10 | 7 | 70 |
| 1 · `1a1f16c` | Codex Astra 6.3 | 25 | 21 | 17 | 12 | 8 | 83 |
| 1 · `1a1f16c` | OpenCode Gemini Neon | 26 | 21 | 17 | 11 | 8 | 83 |
| 2 · `fbaa657` | Codex Astra 6.3 | 25 | 24 | 17 | 13 | 8 | 87 |
| 2 · `fbaa657` | OpenCode Gemini Neon | 27 | 22 | 18 | 12 | 8 | 87 |
| 3 · `d3f5acb` | Codex Astra 6.3 | 27 | 23 | 18 | 14 | 9 | **91** |
| 3 · `d3f5acb` | OpenCode Gemini Neon | 27 | 23 | 17 | 14 | 9 | **90** |

Neither reviewer scored the application above 95. Astra gained 15 points and Gemini gained 20. Both gave the same final marks in four categories. Gemini deducted one additional maintainability point and flagged inconsistent formatting in new code. Gemini judged the revision suitable for a controlled pilot.

## Priorities after round 3

Implementation stopped after round 3. The following order reflects the impact on a live interview, followed by operational risk. Astra raised items 1, 3 and 5. Gemini raised items 2, 4 and 6.

1. **Protect unsaved work when access changes.** [Renewal denial](src/useRoom.ts#L77) hides the canvas behind an error. [Demotion](src/sync.ts#L55) can discard pending edits silently. Stop writes immediately, warn the user and offer recovery of their own unsent edits where policy permits. Test both events during an unacknowledged edit.
2. **Let participants retry without reloading.** Four [reconnect delays](src/useRoom.ts#L89) can run out in about five seconds when failures are immediate. Offer an in-place retry for temporary failures that preserves pending changes and rechecks access before sending.
3. **Bound concurrent connections.** The [room](worker/room.ts#L239) caps grants, but a member can open multiple sockets. Each has an independent message budget and adds broadcast work. Enforce per-member and per-room connection budgets and verify that reconnecting releases the previous slot.
4. **Protect sign-in availability.** Someone who knows a host email can consume its [delivery allowance](worker/access.ts#L58) before the host signs in. Evaluate a challenge for suspicious requests. Extend the [hosted sign-in tests](tests/worker.test.mjs#L36) to cover invited guests, the five-send limit over 15 minutes and failed deliveries counting against the quota.
5. **Verify automatic cleanup retries.** The [Worker integration test](tests/worker.test.mjs#L17) calls the alarm again manually. Check automatic rescheduling after failure and alert if repeated failures leave expired data behind.
6. **Check database retention and indexing.** The [delivery index](migrations/0004_recipient_limit.sql#L7) covers `window_start` while the [sweep](worker/expiry.ts#L4) filters on `last_send`. Align the index with the query. Check Better Auth's retention behavior and add cleanup for stale verification and rate-limit records if needed.

## Baseline findings

### Spec

Astra found three user-visible issues. Big batches could strand the only copy of edits, a conflict could leave the board stuck on Saving, and a blank snapshot could consume a slot permanently. Gemini highlighted four gaps in the interview flow. Mobile hid sync state, unsupported drawing fields crossed the room boundary, the five-minute access check interrupted editing, and a returning member could get stuck on an already consumed link.

### Standards

The repository had no dedicated coding standards. Both reviewers flagged duplicated conflict rules and oversized handlers as maintenance risks. Gemini also identified unnecessary scene-wide work per edit and weakly typed messages. The refactoring suggestions are judgments, separate from the behavior required by the interview brief.

## Peer grades and implementation priority

Each model graded the other model's recommendations on validity and implementation priority, both out of 100. A identifies an Astra recommendation graded by Gemini. G identifies a Gemini recommendation graded by Astra. Rows are ordered by peer priority within each round. Overlapping proposals were implemented together.

### Round 1 decisions

| ID | Validity | Priority | Decision |
| --- | ---: | ---: | --- |
| G1 | 96 | 94 | Limit incoming bytes as they arrive and validate each supported shape on the server. Preserve partial updates and bindings by applying validated diffs directly. |
| A1 | 95 | 90 | Bound batches by serialized length, limit outstanding work and preserve export after a rejected edit. |
| G4 | 96 | 86 | Cover conflicts, improve mobile save feedback, allow existing members to reopen links and split room operations. |
| G2 | 94 | 82 | Cache committed elements and UTF-8 sizes for the lifetime of the room instance. Isolate send failures. |
| A2 | 100 | 78 | Derive save status from queued and unacknowledged edits after processing conflicts. |
| A3 | 100 | 68 | Reject snapshots without visible elements before writing a row. |
| G3 | 84 | 68 | Restrict production email delivery to hosts, valid invitees and members. Keep the existing provider, apply CSP and disable response caching. |
| A4 | 88 | 45 | Share deterministic ordering and version decisions, type room actions and keep membership mutations synchronous. |

### Round 2 decisions

| ID | Validity | Priority | Recommendation and disposition |
| --- | ---: | ---: | --- |
| G5 | 96 | 90 | Check the D1 directory before room access, including requests with local codes disabled. |
| A5 | 95 | 85 | Apply a rate limit before sign-in lookups, check the D1 index and defer room schema creation until initialization. |
| G6 | 88 | 78 | Count UTF-8 payload bytes, retry throttled sockets and distinguish an expired lease from denied renewal. |
| A6 | 90 | 75 | Add a WebSocket progress deadline independent of successful HTTP lease renewals. |
| G7 | 93 | 55 | Reposition mobile save status and make it transparent to taps. Check the control while a save is pending. |
| A7 | 88 | 45 | Separate room deletion from D1 cleanup. The scheduled sweep retries expired entries without retaining room contents. |

### Round 3 decisions

| ID | Validity | Priority | Recommendation and disposition |
| --- | ---: | ---: | --- |
| G8 | 90 | 82 | Keep the expired room eligible for a retry when storage deletion fails. This shares the fix with A9. |
| A9 | 88 | 78 | Clear initialization state only after expiry succeeds. Ignore attachment data during final erasure. |
| A8 | 92 | 75 | Count disconnects across handshakes until the server confirms the changes or reconciliation determines they were saved. |
| G9 | 95 | 72 | Reserve email deliveries atomically in D1 across IPs using a hashed recipient key. Allow one send per minute and five in a 15-minute window. |
| G10 | 98 | 68 | Test the production sign-in branch, Origin checks, cleanup sweep and retry in an isolated Worker with simulated mail delivery. |
| A10 | 78 | 45 | Check the incoming path for idle viewers using an automatic WebSocket response so heartbeat packets can be served while the room hibernates. |

## Verification log

- Round 1, `1a1f16c`. Nine unit tests and two Playwright scenarios passed. These covered bounded batches, replay, conflict handling, validation, cache rollback, concurrent drawing, permission changes, single-use invitations and export.

- Round 2, `fbaa657`. Twelve unit tests and three Playwright scenarios passed. One browser test withheld a save acknowledgement while allowing the HTTP lease to renew, then verified recovery and SVG export.

- Round 3, `d3f5acb`. All 21 tests passed with `CHROME_CHANNEL=chrome npm test`. Fourteen unit tests, one bundled Worker integration test in Miniflare and six Playwright scenarios passed. Tests covered cross-IP requests for the same email, sign-in, expiration, repeated disconnects before saving, idle viewer recovery, mobile status and denied renewal.

`npm run check` passed TypeScript, the Vite build and the Wrangler deployment dry run. The local test harness intercepted outgoing mail. No live email delivery or Cloudflare deployment was tested.
