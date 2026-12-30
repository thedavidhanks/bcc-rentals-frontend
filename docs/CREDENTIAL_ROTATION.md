# Credential rotation

The developer rotates the PayPal, Resend and Neon credentials. This page gives the schedule and the steps. Staging is the only deployed storefront. It uses the PayPal sandbox and the Neon `dev` branch. The storefront's production service is not deployed yet.

This repository is public. Never write a secret, a part of a secret or a connection string into this file, an issue, a pull request or a commit.

## Cadence (PROPOSAL)

**This schedule is a proposal. David approves it by merging the pull request that adds it.**

| Credential | Proposed interval | Reason |
| --- | --- | --- |
| `PAYPAL_CLIENT_SECRET` | Every 6 months | This secret can issue refunds, so a leak can cost money. |
| `RESEND_API_KEY` | Every 12 months | The developer can replace this key without downtime, and a yearly check is enough for a key that has not leaked. |
| Neon role password on `main` | Every 6 months | This branch is the production database for renter details. |
| Neon role password on `dev` | Every 12 months | This branch is meant to hold only test bookings. |

The developer rotates a credential immediately, whatever the schedule says, in each of these cases:

1. Someone suspects a leak.
2. A person who had access to the credential leaves.
3. The credential appears in a log.
4. The credential appears in a commit, an issue, a pull request or a chat.

For a leak, follow [Emergency: a leaked credential](#emergency-a-leaked-credential).

`PAYPAL_CLIENT_ID` and `PAYPAL_WEBHOOK_ID` are identifiers. They are not secrets that need a schedule. The browser already receives the client ID. The app uses the webhook ID to verify PayPal's webhook signatures.

`UPSTASH_REDIS_REST_TOKEN` is also a secret but is outside the scope of this page, and the developer should consider rotating it every 12 months.

## How a new value reaches Cloud Run

The developer runs [`scripts/deploy/set-staging-env.sh`](../scripts/deploy/set-staging-env.sh) to send new values to staging. The script behaves as follows:

1. It reads every value from `.env.local`.
2. It adds a new Secret Manager version for all four of its secrets, including the secrets which did not change.
3. It points the Cloud Run service at the `:latest` version of each secret.
4. It replaces the whole set of plain environment variables on the service.
5. It runs `gcloud run services update`, which creates a new revision. The developer does not need to run a separate deploy. The `gcloud` CLI adds a random label to each template change, so this holds even when only a secret value changed. This was read from the source of Google Cloud SDK 596.0.1 and has not been tested on the service.

Cloud Run reads a `:latest` secret environment variable when an instance starts. An old revision can therefore pick up a new value when it starts a new instance. See Google's [secrets documentation](https://docs.cloud.google.com/run/docs/configuring/services/secrets).

### Before you start

1. Sign in to `gcloud` with an account which can change the `bcc-storefront-staging` project.
2. Confirm that every value in your `.env.local` is current. The script uploads all of them.
3. Run the check from the repository root. It changes nothing.

   ```bash
   bash scripts/deploy/set-staging-env.sh --check
   ```

### Apply the new value to staging

The PayPal, Resend and Neon procedures all use these steps.

1. Run the script from the repository root.

   ```bash
   bash scripts/deploy/set-staging-env.sh
   ```

2. Read the printed summary, then answer the confirmation prompt.
3. Check that the service has a new revision and that the new revision receives the traffic.

   ```bash
   gcloud run services describe bcc-rentals --project=bcc-storefront-staging --region=us-east1 \
     --format='yaml(status.latestReadyRevisionName,status.traffic)'
   ```

4. Check the logs for errors after you run the verification step of the procedure.

   ```bash
   gcloud run services logs read bcc-rentals --project=bcc-storefront-staging --region=us-east1 --limit=50
   ```

### Disable the old Secret Manager version

The developer does this after the new value is verified. `SECRET_NAME` is the variable name, such as `RESEND_API_KEY`.

1. List the versions.

   ```bash
   gcloud secrets versions list SECRET_NAME --project=bcc-storefront-staging
   ```

2. Disable each older version which is still enabled. Never disable the newest version.

   ```bash
   gcloud secrets versions disable VERSION_NUMBER --secret=SECRET_NAME --project=bcc-storefront-staging
   ```

Disabling a Secret Manager version does not revoke the credential at the provider. The provider step in each procedure does that.

## Rules for handling a new value

1. Paste a new value only into `.env.local` in an editor, a provider dashboard or a hidden prompt.
2. Never type a value as part of a command, because the shell saves commands in its history.
3. Never print a value with `echo` or `cat`.

## PayPal (`PAYPAL_CLIENT_SECRET`)

Sandbox and Live have separate credentials. Staging uses Sandbox.

PayPal's [REST API guide](https://developer.paypal.com/api/rest/) says where to find the credentials. It does not describe rotation. We could not confirm whether PayPal keeps the old secret working after you create a new one. **Plan for checkout to fail from step 3 until step 6**, and choose a quiet time.

1. Open the PayPal Developer Dashboard and go to **Apps & Credentials**.
2. Choose Sandbox or Live, then open the app whose client ID matches `PAYPAL_CLIENT_ID`.
3. Create a new secret for that app (confirm in the dashboard). If the dashboard offers to keep the old secret active, keep it active until step 8.
4. Replace `PAYPAL_CLIENT_SECRET` in `.env.local` with the new secret.
5. Restart `npm run dev` if it is running.
6. [Apply the new value to staging](#apply-the-new-value-to-staging).
7. Verify by making a sandbox booking on staging. The payment must succeed, and the logs must not show `PayPal auth failed`.
8. Revoke the old secret in the dashboard if it is still active (confirm in the dashboard).
9. [Disable the old Secret Manager version](#disable-the-old-secret-manager-version).

Creating a second PayPal app is not the same as rotating a secret. A new app changes `PAYPAL_CLIENT_ID` and needs a new webhook with a new `PAYPAL_WEBHOOK_ID`.

## Resend (`RESEND_API_KEY`)

Resend lets the old key and the new key work at the same time, so this rotation needs no downtime. Resend documents its [API key screens](https://resend.com/docs/dashboard/api-keys/introduction).

1. Open the [API keys page](https://resend.com/api-keys) in Resend.
2. Create a key with a name which includes the date. Give it permission to send only, and restrict it to the sending domain (confirm the option names in the dashboard).
3. Replace `RESEND_API_KEY` in `.env.local` with the new key. Resend does not show the key again.
4. Restart `npm run dev` if it is running.
5. [Apply the new value to staging](#apply-the-new-value-to-staging).
6. Verify by making a sandbox booking on staging with an email address which you can read. Check that the confirmation email arrives. A successful booking alone proves nothing, because the app still confirms the booking when an email fails.
7. Check that the logs show neither `fulfill: confirmation email failed` nor `fulfill: staff notification email failed`.
8. Remove the old key in Resend. Open **More options** for that key and choose **Remove API key**.
9. [Disable the old Secret Manager version](#disable-the-old-secret-manager-version).

## Neon (`DATABASE_URL` role password)

The developer rotates the `dev` branch and the `main` branch separately. Neon keeps role passwords per branch, as its [roles documentation](https://neon.com/docs/manage/roles) explains.

**Resetting a password causes a short outage.** Neon rejects the old password on the next new connection, so there is no later "revoke" step. Connections which are already open stay open until they close or the compute restarts. Choose a quiet time.

A second database role would avoid the outage, because the developer could move every consumer to the new role before disabling the old one. This project has not set up or tested a second role. The second role would need permissions on the existing tables.

### Check who uses the role first

The developer checks each item below before resetting a password. Do not assume any of them.

1. Check which role name each connection string uses on the branch.
2. Check whether the admin app, [`thedavidhanks/bcc-rentals-admin`](https://github.com/thedavidhanks/bcc-rentals-admin), uses the same role. It uses the same database. If it shares the role, update its credential in the same session.
3. Check whether anything else uses the role on that branch, such as another developer's machine.

### `dev` branch

The `dev` branch serves staging and local devcontainers.

1. Open the Neon Console, select the project and select the `dev` branch.
2. Under **Postgres database**, select **Roles**.
3. Open the role's menu, choose **Reset password** and confirm.
4. Copy the new connection string from Neon into `DATABASE_URL_DEV` in `.env.local`. Keep the same kind of endpoint (direct or pooled) as the old value.
5. Check `DATABASE_URL` in `.env.local`. If it is `"$DATABASE_URL_DEV"`, leave it. If it is a full connection string for the `dev` branch, replace it too.
6. [Apply the new value to staging](#apply-the-new-value-to-staging).
7. Verify staging by opening `https://bcc-rentals-78017895905.us-east1.run.app/`. The page must list the rental products, which come from the database.
8. Verify the local connection. This command reads the database and changes nothing.

   ```bash
   npm run db:apply -- --check
   ```

9. Restart `npm run dev` if it is running.
10. Update `.env.local` in every other devcontainer which uses this role. This includes the admin app's devcontainer.
11. [Disable the old Secret Manager version](#disable-the-old-secret-manager-version) of `DATABASE_URL`.

### `main` branch

**Do not run `set-staging-env.sh` with a `main` connection string.** The script would point staging at production data.

The storefront has no production service yet. The admin app's [deploy runbook](https://github.com/thedavidhanks/bcc-rentals-admin/blob/master/docs/DEPLOY_CLOUD_RUN.md) describes a service in the `bcc-admin-prod` project which uses the `main` branch. Check whether that service is running before you start.

1. Reset the password as in steps 1 to 3 above, but select the `main` branch.
2. Copy the new pooled connection string from Neon.
3. Add it to the admin app's secret. Run this command, then paste the connection string at the hidden prompt.

   ```bash
   bash -c 'read -rsp "Connection string: " v; echo; [ -n "$v" ] && printf %s "$v" | gcloud secrets versions add DATABASE_URL --project=bcc-admin-prod --data-file=-'
   ```

4. Create a new revision of the admin service so that it reads the new version.

   ```bash
   gcloud run services update bcc-rentals-admin --project=bcc-admin-prod --region=us-east1 \
     --update-secrets=DATABASE_URL=DATABASE_URL:latest
   ```

5. Verify by signing in to the admin app and opening the reservations calendar.
6. Update every `.env.local` which holds a `main` connection string. Check both repositories. In this repository, check `DATABASE_URL_PROD`, and check `DATABASE_URL` if it points at `main`.
7. Disable the old version of `DATABASE_URL` in `bcc-admin-prod`. Use the [same commands](#disable-the-old-secret-manager-version) with `--project=bcc-admin-prod`.

`npm run db:apply:prod` and `npm run db:seed:prod` read `DATABASE_URL`, not `DATABASE_URL_PROD`. Do not use them to verify a `main` rotation unless you know where `DATABASE_URL` points.

When the storefront's production service exists, the developer must add its update steps to this section.

## Emergency: a leaked credential

The developer revokes the leaked credential first and accepts the downtime. Removing the value from a file or from git history does not make it safe.

1. Revoke the leaked credential at the provider.
   1. For PayPal, create a new secret and make sure the old secret is disabled (confirm in the dashboard). Ask PayPal whether access tokens which were already issued can be revoked.
   2. For Resend, remove the leaked key.
   3. For Neon, reset the role password on every branch where the leaked password works. Then restart the compute to drop open connections (confirm in the dashboard).
2. Follow the matching procedure above to install the new value.
3. Disable every older Secret Manager version of that secret.
4. Check for misuse.
   1. In PayPal, review recent transactions and refunds.
   2. In Resend, review the request logs for the leaked key before you remove it if you can do so without delay. Also review the sent emails.
   3. In Neon, look for unexpected changes to `reservations`, `items`, `item_prices`, `categories` and the admin app's `app_users` table.
   4. In Cloud Run, review the logs for both services.
5. If renter details may have been read, tell David so that he can decide whom to notify.
6. Record the rotation in the log below.

## Rotation log

The developer adds one row after each rotation. Write dates and names only. Never write a value.

| Date | Credential | Branch or environment | Reason (scheduled or incident) | Rotated by | Verified |
| --- | --- | --- | --- | --- | --- |
| | | | | | |
