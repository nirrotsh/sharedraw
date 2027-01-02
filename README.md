<img src="public/mark.svg" width="44" alt="">

# ShareDraw

A collaborative interview whiteboard with an optional brief, checklist, timer, architecture shapes, live cursors, snapshots and PNG/SVG export. Sign in with Google. No email delivery service or sender DNS setup is required. Board owners can invite editors and viewers and change or revoke access.

## License

ShareDraw is available under the [MIT License](LICENSE). The [GitHub icon](https://github.com/simple-icons/simple-icons/blob/develop/icons/github.svg) comes from Simple Icons.

## Performance history

[Open the dashboard](https://nirrotsh.github.io/sharedraw/) or
[browse the archive](https://github.com/nirrotsh/sharedraw/tree/performance-history).
The dashboard separates main snapshots from imported PR runs. Use the metric,
series and UTC date controls to inspect changes. Click a run or commit in the
table for details.

SQLite metrics count statements for 20 pointer frames, one patch and its
replay, on cold, warm and post-flush paths. Worker tests enforce exact counts
because percentage budgets cannot represent a zero baseline.

Main snapshots for #15 and #16 reuse verified PR builds. The #17 and #22
sync samples compare the 80 ms and 32 ms drawing intervals using the same
two-browser harness on the original revisions. Their sync links point to the
backfill run. Dates identify commits, not the later measurement time.

Each successful measurement on a push to main archives JSON samples in the
performance-history branch. The first measured snapshot of a version becomes
its release reference. PR checks compare with the latest main snapshot, the
median of up to ten main snapshots, the current version reference and the
commit in `scripts/history/baseline.txt`. Change this pin only in a reviewed PR
with an explanation of the new baseline. Missing measurements show a dash.

| Cumulative increase | Warning | Failure |
| --- | ---: | ---: |
| Gzipped JS | 5% | 10% |
| CPU timings | 10% | 20% |
| Browser startup and sync latency | 15% | 25% |

An overrun against any reference triggers the policy. Timing failures require a historical median over budget and three paired
runs that also exceed the limit against the pinned code on the same runner. Bundle sizes
are checked directly. The separate same-runner PR comparison stays advisory.
Startup is measured when the browser benchmark is present. Inspect runner
and browser changes before interpreting timing shifts. The measurement check
reports failures to GitHub. Repository merge requirements are managed separately.

## Versions

Add a bullet under **Unreleased** in the [changelog](CHANGELOG.md) for each change.
To prepare a version, run `npm run release -- patch` for fixes and maintenance,
`npm run release -- minor` for compatible features, or `npm run release -- major`
for breaking changes. The command updates both package files, dates the notes
in UTC and opens a fresh Unreleased section. Review and commit all three files
together. It creates no commit, tag or deployment. `npm run check` verifies
the version history and package metadata.

## Run locally

Use Node 24 and npm. From this directory run

```sh
npm ci
npm run setup
```

Create a Google OAuth web client for development with the redirect URI `http://127.0.0.1:8787/api/auth/callback/google`. Add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` to the generated private `.dev.vars` file, then run `npm run dev`. Keep the existing local origin and Better Auth secret. See [provider setup](PLAN.md#stage-first).

1. Open [ShareDraw](http://127.0.0.1:8787) and choose **Continue with Google**. The first successful sign-in creates your account.
2. Choose **New board**. Enter a title or choose **Use example**. Boards stay until deleted unless you select automatic deletion after seven days.
3. Choose **Share** and enter a guest name. Set access to **Editor** or **Viewer** and choose 1–24 hours (default 2). Generate the key and send the link and key to one person.
4. Guests open the link and enter the key without signing in. The key must be used within 24 hours. First use starts the access window and binds the invitation to that browser. Reopen the same link there to reconnect. Switching browsers or clearing cookies requires a fresh invitation. Guests appear as **Name [Guest]** and cannot invite others. Revocation, interview end or board expiry ends access immediately.
5. For a co-interviewer, choose **Share → Co-interviewer → Connect Gmail**. Use your signed-in Google account. Enter their primary Google email or pick a recent co-interviewer. Editor is the default. Each invitation sends an email and appears in ShareDraw for matching Gmail and Google Workspace users. They can accept or decline, or sign in with the invited address and use the board ID and key. Resending replaces the old key. Invitations expire after 24 hours or earlier if the interview ends or the board expires. Accepted members can reopen the board from **Shared with me**.

### Gmail setup

Apply the D1 migrations (including `0008_invites.sql` and `0009_invitation_expiry.sql`) before deploying. Enable the Gmail API in the Google Cloud project that owns your OAuth client. Add `https://www.googleapis.com/auth/gmail.send` to the OAuth consent screen and authorize test users while the app is in testing. Public use may require Google verification. The existing Google callback URI is reused. Gmail connection requests offline access so Better Auth can refresh encrypted credentials. Disconnect Gmail clears the stored sending credentials. To revoke the Google grant, remove the app in Google Account settings.

Use a Gmail or Google Workspace mailbox, including a Workspace primary address on a personal domain. Alternate sender aliases are unsupported. If Gmail delivery fails, the invitation remains pending. Check permissions and resend or remove access. Guest links require no Gmail authorization.
6. To remove someone, open **Share** and choose the trash icon next to their name under **Board access**. This disconnects them immediately or cancels a pending invitation. Only the owner can remove access, and the owner cannot be removed.
7. Draw together and check off topics. The owner can run the timer, save snapshots and manage access. The **End interview** stop icon on **My boards** or in **Share** permanently closes sharing and removes all participants except the owner. Deleting a board from **My boards** also erases its snapshots.
8. To prepare a template, create a board with your prompt and draw the starting diagram. For a ready-made example, select **New board → Eurovision example**. Keep the original private and choose **Use as template** on its card in **My boards** for each interview. Give the new board a name and share it with the candidate. Each copy starts with the current saved drawing, prompt and checklist topics, a fresh timer, unchecked topics and no participants or snapshots. You can edit the original for future interviews without changing existing copies.
9. To reuse just the exercise with a blank canvas, select the **Duplicate** icon (overlapping squares) on an ended interview in **My boards** or from inside the board. You can rename the new board and choose its expiry. It keeps the prompt and checklist topics and starts with a blank canvas, unchecked topics, a reset timer and no snapshots or participants.

Local storage lives under `.wrangler/local`. Keep the demo on loopback and restart the command after changing browser code or credentials.

If you used the previous release, sign in with Google first and choose **Claim existing boards**. Supply your previous host key (`local-demo` for the local owner). Active boards keep their original expiry. The claim retires previous access and invitations before each board appears. If processing is delayed, refresh the dashboard later. Issue fresh invitations after claiming them.

## Checks

```sh
npm run check
npx playwright install chromium
npm test
```

The suite runs unit tests, a bundled Worker integration test and browser interviews. Google OAuth is simulated in the test process, so tests require no provider credentials. Stop the dev server before testing. The suite uses port 8787 and isolated in-memory storage. With Chrome installed, use `CHROME_CHANNEL=chrome npm test` to skip downloading Chromium.

See [deployment, provider setup and operating limits](PLAN.md) before hosting an interview.

### Bundle analysis

Run `npm run analyze` to build the client and rank large JavaScript files by
minified bytes. The report groups static imports by initial load and additional
board code. Other chunks may load dynamically. The top packages are estimates
from module output before final minification. The gzip column measures each
complete file. See `test-results/bundle.json` for every chunk, import edge and
package breakdown. The Performance artifact includes both revisions.

### Performance measurements

Run `npm run --silent bench > results.json` with Node 24 after `npm ci`.
Each case warms up for 20 iterations and reports median and p95 milliseconds
over 100 more. Fixed rectangles and increasing versions keep the work repeatable.
The suite measures client sync, patch validation and in-memory scene changes
at up to 2,000 shapes. Reconnect covers client initialization and copying.
SQLite, network transit and browser rendering are outside these timings.
Compare revisions on the same idle machine.

The Performance workflow runs the head benchmark harness against both PR
commits on one runner. The Actions job summary compares timings and gzipped
bytes for the initial JavaScript, additional room imports and Worker bundle.
Download the performance artifact to inspect the four JSON files. Run
`node scripts/performance-report.mjs` from the repository root with those
files in the current directory to reproduce the report.

Size increases above 3% and time increases above 10% trigger a warning.
Above 5% and 15% respectively, the report marks a budget overrun. These
thresholds are advisory during calibration. Missing or invalid measurements
fail the workflow. Confirm timing changes over repeated runs before acting.

### Live drawing latency

Run `npm run bench:sync` with Chromium installed and port 8787 available.
Two Chromium processes open the same board with the same test account. The
sender inserts a Database shape. The receiver samples a canvas pixel each
animation frame until the fill appears. Undo clears the slot between samples.
The benchmark varies the delay before each edit to sample the outgoing flush
interval. It discards four warmups and reports median and p95 for 20 edits.

Times include synchronization and canvas drawing over loopback. They exclude
physical display scanout and internet latency. Raw milliseconds are saved in
`test-results/sync.json` and the startup CI artifact. The history dashboard
starts recording this metric with the first measured merge.

### Browser startup

After installing Chromium as described above, run `npm run bench:startup`
with port 8787 available. The benchmark starts a production build on a local
test Worker. It creates an example board once, then measures 20 navigations
per screen in fresh Chromium contexts. The browser process and Worker stay
warm. Authenticated contexts reuse only test session state.

Times start at navigation and end one frame after the sign-in or New board
button is visible and enabled, or the board has a visible canvas and Live
status. This measures readiness on loopback, excluding Google sign-in and
real network latency. `test-results/startup.json` records times and decoded
JavaScript file sizes by that point. Download the startup artifact from
Actions for both revisions. The comparison is advisory during calibration.

### Room storage measurements

Run `npm run test:worker` and look for **Room SQLite statements**. The
Miniflare harness counts statements inside the synchronous WebSocket handler
for 20 pointer events, one accepted single-shape patch and its duplicate.
The first edit hydrates the scene. The second reuses it after a directory
flush. Counts exclude fixture queries, alarms and D1. These measure SQL calls,
not billable rows or time. The harness restores the SQL method after each sample.

### Type checking and module boundaries

Run `npm run typecheck` to check the browser (`src/tsconfig.json`), Cloudflare
Worker (`worker/tsconfig.json`) and test harness (root `tsconfig.json`).
Tests exercise both environments. Production projects declare their own globals.
Keep shared types and synchronization helpers free of browser and Worker APIs.
ESLint restricts cross-layer imports to the shared modules.
