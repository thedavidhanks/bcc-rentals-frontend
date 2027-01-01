# Runbook: a customer paid but got no confirmation

Use this runbook when a renter says that they paid and received no confirmation email.

**Start quickly if the payment is recent.** The app keeps an unfinished order for only one hour. Some repairs are possible only during that hour.

## Who does what

1. Staff do steps 1 and 2. These steps need no developer skills.
2. A developer does steps 3 to 7. A developer is a person who can open Upstash, Neon and Google Cloud.
3. Staff keep the renter informed while the developer works.

## Which system you are looking at

1. Staging is the only deployed site today. It uses the PayPal **sandbox**, so no real money moves.
2. Staging stores bookings on the Neon **dev** branch.
3. Production is not deployed yet. Production will use live PayPal and the Neon **main** branch.
4. The staging Google Cloud project is `bcc-storefront-staging`. The Cloud Run service is `bcc-rentals` in region `us-east1`.

## Two rules before you change anything

1. **Check for a booking before you refund a payment.** Otherwise the renter could keep a booking that BCC has refunded.
2. **Check the payment for a refund before you create a booking.** Otherwise the renter could get a booking for free.

## Step 1. Ask the renter for details (staff)

1. Ask for the name and email address that they typed on the booking form.
2. Ask which item they booked.
3. Ask for the rental date and time.
4. Ask when they paid. The time of payment matters because of the one-hour limit.
5. Ask for the amount and the PayPal transaction ID from their PayPal receipt or card statement.
6. Ask for the web address of the page that they saw, if they still have it. An address such as `/rentals/confirmation/<order ID>` contains the order ID.
7. Ask what the screen said after they paid.
8. Ask them to check their spam folder.

## Step 2. Find the payment in PayPal (staff)

1. Sign in to the PayPal business account. Use <https://www.sandbox.paypal.com> with the sandbox business account for staging. Use <https://www.paypal.com> for production.
2. Open the account activity.
3. Search for the transaction by its ID, the renter's email, the date or the amount.
4. Write down the payment status. Note whether it is completed, pending, declined or refunded.
5. Write down the transaction ID. The app calls this the **capture ID**.
6. Write down the custom ID if PayPal shows it. The app stores the **order ID** there.
7. Give your notes to the developer.

The renter's PayPal email can differ from the email on the booking form. Search by amount and date if the email search finds nothing.

If PayPal does not show the order ID, a developer can read `custom_id` from the `PAYMENT.CAPTURE.COMPLETED` event. The PayPal Developer dashboard lists this event on its webhook events page.

## Step 3. Find the order in Redis (developer)

1. Open the Upstash console.
2. Open the app's Redis database and then its data browser.
3. Look up the key `order:<order ID>`.
4. Do not edit or delete the key.

The value holds `status`, `productSlug`, `startISO`, `endISO`, `totalCents`, `customer`, `paymentRef` and `reservationRef`. If you do not know the order ID, browse the `order:*` keys and match the `customer.email` value.

The key can be missing. A missing key does not show that the renter never paid. These are the expiry times.

1. A `pending` order expires one hour after checkout created it.
2. A `failed` or `refunded-conflict` order expires one hour after the app set that status.
3. A `confirmed` order expires after seven days.

| Status | What it means |
| --- | --- |
| `pending` | The app has not recorded a finished booking. The renter may not have paid, or the booking step may have failed. A booking can still exist, so you must check step 4. |
| `confirmed` | The app created the booking. `reservationRef` holds the reservation ID. |
| `refunded-conflict` | Another booking took the slot first. The app tried to refund the payment. You must confirm the refund in PayPal. |
| `failed` | The app received the payment but could not find an active product for the order. The app made no booking and no refund. |

## Step 4. Check the reservations table (developer)

1. Open the Neon console at <https://console.neon.tech>.
2. Open the SQL Editor.
3. Select the branch first. Staging uses **dev**. Production will use **main**.
4. Run only `SELECT` statements. The SQL Editor can also change data.

Search by order ID, capture ID and email together. Replace the three placeholders. Leave a placeholder unchanged if you do not know its value.

```sql
SELECT r.id, i.slug, r.quantity, r.status, r.order_id,
       r.start_at AT TIME ZONE 'America/New_York' AS start_eastern,
       r.end_at   AT TIME ZONE 'America/New_York' AS end_eastern,
       r.customer_name, r.customer_email, r.customer_phone,
       r.notes, r.created_at
  FROM reservations r
  JOIN items i ON i.id = r.item_id
 WHERE r.order_id = 'ORDER-ID'
    OR r.notes LIKE '%CAPTURE-ID%'
    OR lower(r.customer_email) = lower('EMAIL-ADDRESS')
 ORDER BY r.created_at DESC;
```

The app writes the order ID and the capture ID into `notes` on every paid booking that it creates.

Then check who holds the slot that the renter wanted. The item slug is the last part of the item's web address. Replace the first timestamp with the rental **end** time. Replace the second timestamp with the rental **start** time. Both times are Eastern time.

```sql
SELECT r.id, r.status, r.quantity, i.total_stock, r.order_id,
       r.start_at AT TIME ZONE 'America/New_York' AS start_eastern,
       r.end_at   AT TIME ZONE 'America/New_York' AS end_eastern,
       r.customer_name, r.notes
  FROM reservations r
  JOIN items i ON i.id = r.item_id
 WHERE i.slug = 'ITEM-SLUG'
   AND r.status <> 'cancelled'
   AND r.start_at < timestamptz '2027-01-15 14:00 America/New_York' + make_interval(mins => i.buffer_minutes)
   AND r.end_at   > timestamptz '2027-01-15 10:00 America/New_York' - make_interval(mins => i.buffer_minutes)
 ORDER BY r.start_at;
```

The slot is full when the sum of `quantity` reaches `total_stock`.

The `status` column holds one of three values.

1. `confirmed` marks a paid booking from the storefront.
2. `block` marks a staff hold.
3. `cancelled` marks a row that no longer holds the slot.

## Step 5. Read the Cloud Run logs (developer)

1. Open Logs Explorer in the Google Cloud console for the project.
2. Run this query with the order ID.

```text
resource.type="cloud_run_revision"
resource.labels.service_name="bcc-rentals"
jsonPayload.orderId="ORDER-ID"
```

3. Widen the time range so that it covers the payment.
4. Run this second query around the time of payment. Some errors carry no order ID.

```text
resource.type="cloud_run_revision"
resource.labels.service_name="bcc-rentals"
jsonPayload.msg=~"paypal|fulfill|Resend|PayPal"
```

The message text is in `jsonPayload.msg`. A `jsonPayload.level` of 40 is a warning, and 50 is an error. Google keeps logs for a limited time. Check the retention setting of the project if you find nothing.

| Log message | What it tells you |
| --- | --- |
| `fulfill: reservation created` | The app created the booking. The entry holds the reservation ID in `referenceNumber`. |
| `fulfill: confirmation email failed` | The booking exists. The renter's email failed. |
| `fulfill: staff notification email failed` | The booking exists. The staff email failed. |
| `Resend send failed` | The email service rejected the renter's email. |
| `Resend staff notification failed` | The email service rejected the staff email. |
| `fulfill: already confirmed` | A second caller found the finished order. This message is normal. |
| `fulfill: lost race for fulfill lock` | Another attempt held the lock. Look for the result of that attempt. |
| `fulfill: order not found` | The order had expired when the booking step ran. |
| `fulfill: product config missing` | The product was missing or inactive. The order became `failed`. |
| `fulfill: slot conflict — issuing refund` | The slot was full. The app started a refund. |
| `fulfill: refund failed` | **The refund did not happen.** Refund the payment in PayPal. |
| `fulfill: unexpected failure` | The booking step threw an error. Check the reservations table. |
| `paypal capture failed` | The checkout request failed. PayPal may or may not have captured the payment. Check PayPal. |
| `paypal capture missing custom_id or capture id` | PayPal returned a response that the app could not use. |
| `paypal fulfill failed` | The webhook tried to finish the booking and failed. |
| `paypal webhook signature failed` | The app rejected a webhook. Check the `PAYPAL_WEBHOOK_ID` setting. |
| `paypal webhook missing orderId or capture id` | The webhook event lacked an ID that the app needs. |
| `PayPal API error` | A call to PayPal failed. The entry holds the path and status. |

## Step 6. Decide what to do (developer, with staff)

**An order that is still `pending` can still change.** A webhook from PayPal can finish it during its hour. Choose one of these two actions before any refund or manual booking.

1. Replay the webhook now, if the rules in step 7 allow it.
2. Wait until the `order:<order ID>` key has expired. Then run step 4 again.

| What you found | Safe fix |
| --- | --- |
| **A booking exists, and the email is missing.** | Do not refund. Do not replay any webhook. Do not create another booking. Staff send the confirmation by hand. |
| **PayPal shows a completed payment. No booking exists. The order is `pending`.** | Replay the webhook if step 7 allows it. Otherwise wait for the order to expire and follow the next row. |
| **PayPal shows a completed payment. No booking exists. The order is `failed` or missing.** | Staff ask the renter whether they want the booking or a refund. Then follow "Book by hand" or "Refund". |
| **The order status is `refunded-conflict`.** | Do not replay any webhook. Do not create a booking for that slot. Confirm the refund in PayPal. Refund the payment there if PayPal shows no refund. Staff tell the renter and offer another time. |
| **PayPal shows no captured payment. No booking exists.** | BCC has not been paid, so do not refund or book. Staff tell the renter to book again on the site. |
| **PayPal shows a pending payment.** | Wait until PayPal completes or declines the payment. Then run this runbook again. |
| **A booking exists. PayPal shows no completed payment, or it shows a refund.** | The developer investigates. The developer cancels the booking if BCC has no money for it. |
| **Two bookings exist for one order or one payment.** | The developer cancels the extra booking. Do not refund unless the renter paid twice. |

### Send the confirmation by hand (staff)

The app cannot send a booking email a second time.

1. Write to the renter from `reservations@bachmancc.org`.
2. Give the item name.
3. Give the start and end time in Eastern time.
4. Give the total that the renter paid.
5. Give the reference number. The reference number is the reservation `id` from step 4.
6. Forward the message to the staff who prepare rentals, because their notification may have failed too.
7. Ask the developer to check the Resend dashboard for the reason that the email failed.

### Book by hand (developer)

**Never add a booking with a raw `INSERT`.** A raw insert skips the lock that prevents double-booking.

1. Check PayPal again. Confirm that the payment is completed and not refunded.
2. Run both queries from step 4 again. Confirm that no booking exists for this payment and that the slot is free.
3. Do not book if the slot is no longer free. Staff offer the renter another time or a refund.
4. Point the [admin app](https://github.com/thedavidhanks/bcc-rentals-admin) at the correct Neon branch. The admin app is a separate project, so check its README for its current deployment state.
5. Create the booking in the admin app. Its specification requires calendar writes to use the same lock as the storefront. See [ADMIN_APP_SPEC.md, section 8](../ADMIN_APP_SPEC.md#8-writing-to-the-calendar-race-safety).
6. Write the order ID and the capture ID in the booking's notes. The admin app saves a staff `block` with no `order_id`.
7. Staff send the confirmation by hand, because a hand-made booking sends no email.

The developer has two fallbacks if the admin app is unavailable.

1. The developer can call `scheduler.createReservation` from [lib/scheduler/client.ts](../../lib/scheduler/client.ts). The repository has no ready-made script for this.
2. The developer can refund the payment, and staff ask the renter to book again on the site.

### Refund (developer or treasurer)

1. Run step 4 again. Confirm whether a booking exists for this payment.
2. If a booking exists and must be cancelled, the developer cancels it first. The developer uses the admin app or `scheduler.cancelReservation`.
3. Open the transaction in PayPal and refund it.
4. Run step 4 once more. Confirm that no active booking remains.
5. Staff tell the renter that BCC sent the refund.

A refund in PayPal does not cancel a booking. The app does not react to refunds.

## Step 7. Can a replayed webhook finish the booking? (developer)

**Usually it cannot.** PayPal can show a successful delivery while the app does nothing.

The webhook route handles a delivery in this order. See [app/api/webhooks/paypal/route.ts](../../app/api/webhooks/paypal/route.ts).

1. The route verifies the PayPal signature.
2. The route records the event ID in the key `webhook:paypal:<event ID>` for 24 hours.
3. The route runs the booking step, called fulfill, only for `PAYMENT.CAPTURE.COMPLETED` events.

The route records the event ID **before** fulfill runs. A replayed event keeps its event ID. The app therefore answers `{"received":true,"dedup":true}` and skips the work, even if the first attempt failed. The app writes no log message when it skips.

Waiting 24 hours does not help. The `pending` order expires long before the event ID does.

A replay can finish the booking only when **all** of these statements are true.

1. The `order:<order ID>` key still exists.
2. The order status is `pending` or `failed`. A `failed` order also needs its product to be active again.
3. No booking exists for the order or the capture ID.
4. PayPal shows the payment as completed and not refunded.
5. The key `webhook:paypal:<event ID>` does not exist.
6. More than 60 seconds have passed since the last attempt. The `order:<order ID>:lock` key lasts 60 seconds. A replay during that time does nothing and uses up the event ID.
7. Someone has fixed the cause of the first failure.

Statement 5 is true in these cases.

1. No delivery of the event ever reached the app.
2. The app rejected the signature and logged `paypal webhook signature failed` on every delivery.
3. Every delivery failed before the app saved the event ID. The request log shows status 500, and the app log shows no `paypal fulfill failed`.
4. A developer deletes the key in Upstash. This is a manual write, and only a developer does it.

**Never replay if statement 2, 3 or 4 is false.**

To replay, the developer does these steps.

1. Open the PayPal Developer dashboard.
2. Open the webhook events for the app.
3. Find the `PAYMENT.CAPTURE.COMPLETED` event whose `custom_id` equals the order ID.
4. Resend that event.
5. Wait one minute.
6. Run steps 3 and 4 again. Trust the database, not the delivery status in PayPal.

Use the real event. The PayPal webhook simulator does not send the data of this order.

## Related

1. The [Neon incident runbook](./neon-incident.md) covers a database outage.
2. [lib/orders/fulfill.ts](../../lib/orders/fulfill.ts) is the booking step.
3. [lib/orders/store.ts](../../lib/orders/store.ts) defines the Redis keys and expiry times.
