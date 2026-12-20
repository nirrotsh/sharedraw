<img src="public/mark.svg" width="44" alt="">

# ShareDraw

A collaborative interview whiteboard with an optional brief, checklist, timer, architecture shapes, live cursors, snapshots and PNG/SVG export. Sign in with Google or a verified email and password. Board owners can invite editors and viewers and change or revoke access.

## Run locally

Use Node 24 and npm. From this directory run

```sh
npm ci
npm run dev
```

1. Open [ShareDraw](http://127.0.0.1:8787), choose **Create account** and enter a name, a test email address and a password. Choose **Open local email** to follow the verification link and then sign in.
2. Choose **New board**. Enter a title or choose **Use example**. Boards stay until deleted unless you select automatic deletion after seven days.
3. Choose **Share**, select **Editor** or **Viewer** and click **Generate access key**. Copy the link and key for one recipient. Each key works once for up to 24 hours.
4. In a separate browser profile, open the link, sign in with a different account and enter the key. Alternatively, choose **Join shared board** and paste the board ID or link and the key. Returning members can use **Shared with me** on any device.
5. Draw together and check off topics. The owner can run the timer, save snapshots and manage access. **End interview** permanently closes sharing and removes all participants except the owner. Deleting a board from **My boards** also erases its snapshots.

The first run creates a private local `.dev.vars` and initializes storage under `.wrangler/local`. Restart the command after changing browser code. Keep this demo on loopback. Local verification and password reset links appear in the browser, so only use test accounts. Google appears once configured.

If you used the previous release, register an account first and choose **Claim existing boards**. Supply your previous host key (`local-demo` for the local owner). Active boards keep their original expiry. Issue fresh invitations after claiming them.

## Checks

```sh
npm run check
npx playwright install chromium
npm test
```

The suite runs unit tests, a bundled Worker integration test with simulated mail and Google OAuth, and browser interviews. Stop the dev server before testing. The suite uses port 8787 and separate data under `.wrangler/tests`. With Chrome installed, use `CHROME_CHANNEL=chrome npm test` to skip downloading Chromium.

See [deployment, provider setup and operating limits](PLAN.md) before hosting an interview.
