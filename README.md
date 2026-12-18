<img src="public/mark.svg" width="44" alt="">

# ShareDraw

An interview whiteboard with a collapsible brief, shared checklist, timer, architecture shapes, live cursors and PNG/SVG export. The host can invite verified editors and viewers, change permissions, save drawing snapshots and end access.

## Run a local interview

Use Node 24 and npm. From this directory run

```sh
npm ci
npm run dev
```

1. Open [ShareDraw locally](http://127.0.0.1:8787). Use **host@example.com** and enter the local code displayed on screen.
2. Choose **Use example** to load the URL shortener prompt, then **Create board**.
3. Choose **Invite**, enter a different email and select **Editor** or **Viewer**. Create and copy the link. The host sends it manually.
4. Open the link in a separate browser profile, sign in with that exact email, and confirm **Join board**. Bookmark the resulting clean URL for later access.
5. Draw together, start the timer and check off topics. A host can save up to 12 snapshots and download them as PNG. **End interview** permanently removes all guests and invitations. The host keeps access until expiry.

The first run creates a private local `.dev.vars` with a random secret and initializes local storage under `.wrangler/local`. Development uses a static Vite build. Restart the command after changing browser code. Keep this demo on loopback. Anyone with access to local test codes can impersonate a user.

## Checks

```sh
npm run check
npx playwright install chromium
npm test
```

The test command runs unit tests, a bundled Worker integration test with simulated mail delivery, and browser interviews. Stop the dev server before testing. The suite uses port 8787 and separate data under `.wrangler/tests`. With Chrome installed, use `CHROME_CHANNEL=chrome npm test` to skip downloading Chromium.

See [Deployment and operating limits](PLAN.md) before hosting an interview. The three earlier mockups remain on branch `prototype/interview-room`.
