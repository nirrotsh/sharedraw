<img src="public/mark.svg" width="44" alt="">

# ShareDraw

An interview whiteboard with a collapsible brief, shared checklist, timer, architecture shapes, live cursors and PNG/SVG export. The host can invite editors and viewers, change permissions, save drawing snapshots and end access.

## Run a local interview

Use Node 24 and npm. From this directory run

```sh
npm ci
npm run dev
```

1. Open [ShareDraw locally](http://127.0.0.1:8787) and use the local owner key `local-demo`.
2. Choose **Manage hosts** to add a host, replace their key or revoke access. Copy each new key when issued and send it privately to that host. Only the owner can manage hosts.
3. Choose **Use example** to load the URL shortener prompt, then **Create board**.
4. Choose **Invite**, select **Editor** or **Viewer** and click **Create code**. Use **Copy link and code** to send the invitation in chat. Create one code per guest.
5. Open the link in a separate browser profile. Enter a display name and the code, then choose **Join board**. Returning guests can reopen the same link in the same browser. A new browser requires another code.
6. Draw together, start the timer and check off topics. A host can save up to 12 snapshots and download them as PNG. **End interview** permanently removes all guests and invitations. The host keeps access until expiry.

The first run creates a private local `.dev.vars` and initializes local storage under `.wrangler/local`. Restart the command after changing browser code. Keep the demo on loopback because it uses a public test key.

## Checks

```sh
npm run check
npx playwright install chromium
npm test
```

The test command runs unit tests, a bundled Worker integration test with simulated mail delivery, and browser interviews. Stop the dev server before testing. The suite uses port 8787 and separate data under `.wrangler/tests`. With Chrome installed, use `CHROME_CHANNEL=chrome npm test` to skip downloading Chromium.

See [Deployment and operating limits](PLAN.md) before hosting an interview. The three earlier mockups remain on branch `prototype/interview-room`.
