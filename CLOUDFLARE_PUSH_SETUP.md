# SEERU free background push setup

This deploys the SEERU scheduler on Cloudflare Workers Free. It uses Firebase Cloud Messaging HTTP v1. No Firebase Cloud Functions, Cloud Scheduler, or paid Firebase Blaze plan is required. Cloudflare's free limits still apply.

## 1. Create a Cloudflare KV namespace
1. Sign in to Cloudflare.
2. Open **Workers & Pages → KV** and create a namespace named `SEERU_REMINDERS`.
3. Copy its namespace ID.
4. In this repo, edit `cloudflare/wrangler.toml` and replace `REPLACE_WITH_KV_NAMESPACE_ID` with that ID.

## 2. Create a Firebase service account key (keep it private)
1. Open Firebase Console → project **seeru-2e819** → Project settings → Service accounts.
2. Create/use a dedicated service account with the **Firebase Cloud Messaging API Admin** role for this project.
3. Generate a JSON private key and download it. Do not upload it to GitHub, paste it into SEERU, or send it in chat.
4. Ensure the Firebase Cloud Messaging API is enabled for the project.

## 3. Deploy the Worker
1. Open **Workers & Pages → Create → Worker** in Cloudflare and name it `seeru-push-scheduler`.
2. Deploy a starter Worker, then open its **Edit code** screen.
3. Replace the starter code with the complete contents of `cloudflare/worker.js`, then Deploy.
4. In the Worker **Settings → Bindings**, add a KV namespace binding:
   - Variable name: `REMINDERS`
   - KV namespace: `SEERU_REMINDERS`
5. In **Settings → Variables and Secrets**, add these secrets:
   - `FIREBASE_SERVICE_ACCOUNT`: paste the entire contents of the downloaded service-account JSON file
   - `SEERU_API_TOKEN`: generate a long random value (at least 32 characters); keep it private
   Add this plain-text variable:
   - `FIREBASE_PROJECT_ID`: `seeru-2e819`
6. Under **Settings → Triggers → Cron Triggers**, add `* * * * *` (every minute). Save.
7. Your Worker URL will look like `https://seeru-push-scheduler.<your-subdomain>.workers.dev`.

## 4. Connect SEERU
1. Open the SEERU app and go to **More → Analytics & backup → Notification settings**.
2. Under **Free background reminders**, paste the Worker URL and the same `SEERU_API_TOKEN` value.
3. Click **Save & Sync**.
4. Click **Send test push**. A successful message confirms the Worker can send to this device.
5. Add/edit a task with a future date and start time. SEERU syncs pending task reminders when you save.

## Notes
- The app's FCM registration token and scheduled reminders are stored in Cloudflare KV. The Firebase service-account private key is stored only as a Cloudflare secret.
- The Worker checks due reminders once per minute, so delivery can be up to about a minute late, plus provider/browser delivery time.
- Keep the API token and service-account JSON private. If either is exposed, rotate it immediately.
- Browser notification permission must remain allowed. Device/browser power-saving settings may delay delivery.
- Cloudflare Workers Free currently has 100,000 requests/day and up to 5 Cron Triggers per account; usage limits and product terms can change.
