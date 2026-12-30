# Runbook: Neon database incident

Use this runbook when the database is down, slow, or holding wrong data.

Neon stores the product catalog and every reservation. Upstash Redis and PayPal are separate services, so they keep working during a Neon outage.

## Who does what

1. Staff can do steps 1 and 2.
2. A developer does every other step.
3. **Only a developer restores data or writes to the database.**

## Which system you are looking at

1. Staging is the only deployed site today. It uses the PayPal sandbox and the Neon **dev** branch.
2. Production is not deployed yet. Production will use live PayPal and the Neon **main** branch.
3. An incident on staging loses no real money.

## Step 1. Recognize the symptoms (staff)

A database outage can cause these symptoms.

1. The home page shows an error or never finishes loading.
2. An item page shows an error.
3. A renter cannot start the PayPal payment.
4. A renter sees "Capture failed" after approving a payment.
5. A confirmation page shows an error.
6. A calendar subscription stops updating.

A page can look healthy for about 30 seconds after the database fails, because the app caches the product list briefly.

Tell a developer at once if you see these symptoms. Give the developer the time when you first saw them.

## Step 2. Confirm the cause (staff and developer)

1. Staff open the Neon status page at <https://neonstatus.com>.
2. The developer opens the Neon console at <https://console.neon.tech>.
3. The developer opens the BCC project and selects the branch. Staging uses **dev**.
4. The developer runs `SELECT 1;` in the SQL Editor.
5. The developer searches the Cloud Run logs for the messages below. The message text is in `jsonPayload.msg`.

| Log message | What logs it |
| --- | --- |
| `availability lookup failed` | The availability route logs it. |
| `calendar feed failed` | The calendar feed route logs it. |
| `paypal create-order failed` | Checkout logs it before any payment. |
| `paypal capture failed` | Checkout logs it at the payment step. |
| `paypal fulfill failed` | The PayPal webhook route logs it. |
| `fulfill: unexpected failure` | The booking step logs it. |

Some of these messages have other causes. Read the `err` field to see whether the database caused the error. A failing page can also leave an error in the logs with none of these messages.

If Neon is healthy, the developer checks the `DATABASE_URL` secret and the latest Cloud Run revision.

## What works during an outage

| Part | State |
| --- | --- |
| PayPal | PayPal works. It can still capture money. |
| Redis | Redis works. It still holds pending orders. |
| Email | The email service works, but the app sends no booking email without a booking. |
| Home and item pages | These pages fail. |
| Availability and calendar feeds | These requests fail. |
| New checkouts | A renter cannot start a new checkout. |
| Admin app | The admin app cannot read or save bookings. |

### Payments that PayPal captures while the database is down

**A renter can still be charged.** A renter whose checkout started before the outage can still approve the payment. The app then behaves as follows.

1. The capture route asks PayPal to capture the money. This step needs no database.
2. PayPal captures the money.
3. The booking step, called fulfill, reads the order from Redis and takes the fulfill lock.
4. Fulfill fails when it reaches the database.
5. The order stays `pending`.
6. The app makes **no booking**.
7. The app makes **no refund**.
8. The app sends **no email** to the renter or to staff.
9. The renter sees an error.

The app does not repair this later. The webhook route saves each event ID before it runs fulfill, so the app ignores a repeat delivery. The pending order expires one hour after checkout created it.

The database can also fail just after it saved a booking. Never assume that a booking is missing. Check the table after the database returns.

See [lib/orders/fulfill.ts](../../lib/orders/fulfill.ts) and [app/api/webhooks/paypal/route.ts](../../app/api/webhooks/paypal/route.ts).

## Step 3. Stop new payments (developer)

The app has no maintenance switch. An outage blocks new checkouts, but it does not block checkouts that already started. Closing the whole site blocks those too. Close the site during an outage, during an unreliable database, or before a data restore.

1. Run this command for staging.

```bash
gcloud run services update bcc-rentals \
  --project=bcc-storefront-staging --region=us-east1 \
  --invoker-iam-check
```

2. Open the site in a private browser window. Confirm that the site refuses the request.
3. Write down the time.
4. Tell staff that the site is closed.

This command closes every page. It also blocks PayPal webhooks and calendar feeds.

The developer reopens the site with this command after recovery.

```bash
gcloud run services update bcc-rentals \
  --project=bcc-storefront-staging --region=us-east1 \
  --no-invoker-iam-check
```

## Step 4. Recover (developer)

**Wait if Neon reports a service outage and your data is intact.** A restore does not fix a Neon service outage. Check the site after Neon recovers. Deploy a new revision if errors continue.

Restore only when data is lost or wrong.

**A restore removes every change that was made after the chosen time.** Those changes include bookings, staff blocks, price edits and product edits. The admin app shares this database.

1. Stop new payments first, as described in step 3.
2. Ask staff to stop using the admin app.
3. Find the time of the last good data.
4. Open **Branches** in the Neon console.
5. Check how far back your project can restore. The limit depends on the Neon plan and the project settings. Read them in the console and in Neon's documentation.
6. Create a new branch from a time before the damage.
7. Query that branch and confirm that the data is good. This step changes nothing on the live branch.
8. Save a copy of the current `reservations` rows. You need them to reconcile. Store the copy privately, because it holds renter details.
9. Choose one of these two recoveries.
   1. Restore the live branch to the chosen time with Neon's restore feature. Read what the console says about backups and connection strings before you confirm.
   2. Point the app at the new branch. Change the `DATABASE_URL` secret to the pooled connection string of that branch.
10. If you change the secret on staging, update `.env.local` and run [scripts/deploy/set-staging-env.sh](../../scripts/deploy/set-staging-env.sh). The script is set up for staging only. Confirm that Cloud Run created a new revision. See [DEPLOY_CLOUD_RUN.md](../DEPLOY_CLOUD_RUN.md).
11. Point the admin app at the same branch.
12. Reopen the site and load the home page.
13. Reconcile the data, as described in step 5.

## Step 5. Reconcile PayPal against reservations (developer and staff)

Do this after every incident.

1. Choose a window. Start at least one hour before the incident began. If you restored data, start at least one hour before the restore time.
2. Wait at least one hour after the last failed payment. The pending orders have expired by then.
3. Download the PayPal activity for the window. Use the sandbox account for staging.
4. Run this query on the live branch. Replace the timestamp with the start of your window.

```sql
SELECT r.id, i.slug, r.status, r.order_id,
       substring(r.notes from 'paypal:([A-Za-z0-9]+)') AS capture_id,
       r.customer_name, r.customer_email,
       r.start_at AT TIME ZONE 'America/New_York' AS start_eastern,
       r.end_at   AT TIME ZONE 'America/New_York' AS end_eastern,
       r.created_at
  FROM reservations r
  JOIN items i ON i.id = r.item_id
 WHERE r.created_at >= timestamptz '2027-01-15 09:00 America/New_York'
 ORDER BY r.created_at;
```

5. Match each completed PayPal payment to one booking by its transaction ID. Check staff blocks for hand-made bookings too.
6. Follow the [paid but no confirmation runbook](./paid-no-confirmation.md) for each payment with no booking.
7. Check each paid booking against PayPal. A booking needs a completed payment with no refund.
8. Look for duplicate bookings with this query.

```sql
SELECT order_id, count(*)
  FROM reservations
 WHERE status <> 'cancelled' AND order_id IS NOT NULL
 GROUP BY order_id
HAVING count(*) > 1;
```

9. If you restored data, look in Upstash for `order:*` keys with the status `confirmed`. Redis keeps them for seven days. They show paid bookings that the restore may have removed.
10. Recreate a lost booking only through the [book by hand procedure](./paid-no-confirmation.md#book-by-hand-developer).
11. Staff contact every affected renter.

## Optional: keep a `pg_dump` backup (developer)

This backup is a fallback for the case where Neon's own restore is unavailable. **Nothing in this repository makes this backup automatically.** A developer must make it.

**The backup file holds renter names, email addresses and phone numbers.** It can also hold staff account details from the admin app. Follow these rules.

1. Store the file in private and encrypted storage.
2. Limit who can read it.
3. Never commit it to git. This repository is public.
4. Never attach it to an issue or a message.
5. Delete old copies.

### Make a backup

1. Install the PostgreSQL client tools. The `pg_dump` version must be at least as new as the server version.
2. Copy the **direct** connection string, not the pooled one, from the Neon console.
3. Run these commands outside the repository.

```bash
umask 077
mkdir -p ~/bcc-backups
printf 'Paste the direct connection string, then press Enter: '
read -rs PGURL; echo
pg_dump --format=custom --no-owner --no-privileges \
  --file="$HOME/bcc-backups/bcc-$(date +%Y%m%d-%H%M).dump" \
  --dbname="$PGURL"
unset PGURL
```

4. Check the file with `pg_restore --list <backup file>`.

### Restore a backup

**Never restore a backup straight onto the live database.**

1. Create a new branch in Neon.
2. Create a new, empty database on that branch.
3. Copy the direct connection string of the empty database.
4. Run these commands.

```bash
printf 'Paste the target connection string, then press Enter: '
read -rs TARGET; echo
pg_restore --no-owner --no-privileges --exit-on-error \
  --dbname="$TARGET" <backup file>
unset TARGET
```

5. Query the restored data and confirm that it is correct.
6. Switch the app to it, as described in step 4.
7. Reconcile from the time of the backup, as described in step 5.

## After the incident

1. The developer reopens the site if it is still closed.
2. The developer makes one test booking on staging.
3. Staff confirm that every affected renter has an answer.
4. The developer records what happened in a GitHub issue. The issue must hold no renter details and no secret values.
