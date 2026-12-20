<img src="public/mark.svg" width="44" alt="">

# ShareDraw

A collaborative interview whiteboard with an optional brief, checklist, timer, architecture shapes, live cursors, snapshots and PNG/SVG export. Sign in with Google. No email delivery service or sender DNS setup is required. Board owners can invite editors and viewers and change or revoke access.

## Run locally

Use Node 24 and npm. From this directory run

```sh
npm ci
npm run setup
```

Create a Google OAuth web client for development with the redirect URI `http://127.0.0.1:8787/api/auth/callback/google`. Add `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` to the generated private `.dev.vars` file, then run `npm run dev`. Keep the existing local origin and Better Auth secret. See [provider setup](PLAN.md#stage-first).

1. Open [ShareDraw](http://127.0.0.1:8787) and choose **Continue with Google**. The first successful sign-in creates your account.
2. Choose **New board**. Enter a title or choose **Use example**. Boards stay until deleted unless you select automatic deletion after seven days.
3. Choose **Share**, select **Editor** or **Viewer** and click **Generate access key**. Copy the link and key for one recipient. Each key works once for up to 24 hours.
4. In a separate browser profile, open the link, sign in with a different account and enter the key. Alternatively, choose **Join shared board** and paste the board ID or link and the key. Returning members can use **Shared with me** on any device.
5. Draw together and check off topics. The owner can run the timer, save snapshots and manage access. **End interview** permanently closes sharing and removes all participants except the owner. Deleting a board from **My boards** also erases its snapshots.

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
