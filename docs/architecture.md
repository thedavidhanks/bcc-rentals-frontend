# BCC Rentals storefront architecture

What the BCC Rentals storefront is, the parts it is built from, and how
they work together, drawn for someone who has never seen it. This page
holds the design, not its status: [the roadmap](./roadmap.md) holds the
plan and why it comes in that order, and
[GitHub](https://github.com/thedavidhanks/bcc-rentals-frontend/issues)
holds the issues and progress. Where this page and GitHub disagree,
GitHub is current.

Change this page when a component or a process is added, removed, or
changes state, not as issues close. The system context, container,
and component diagrams always show every planned part, and grow as the
plan does. Edits ride on the branch whose change they describe, so this
page can lag GitHub by one pull request.

Drawn as of 2026-12-16.

## What it is

The storefront is the public website where renters book Bachman
Community Center equipment and spaces: tents, a popcorn machine, the
party room, and counted stock such as chairs and tables. A renter
browses the rentals by category, picks a date or a time slot, and pays
with PayPal, Venmo or a guest credit card. Only after the payment is
captured is the booking written, and then the renter gets a
confirmation email and BCC staff get a notification.

Staff don't use this site to manage anything. They edit products and
prices, and see bookings, in the separate
[admin app](https://github.com/thedavidhanks/bcc-rentals-admin), which
shares this site's database. Staff can also subscribe to a calendar
feed for each item.

The site is one Next.js application in a container on Google Cloud
Run. Bookings and the product catalog live in a Neon Postgres database;
short-lived checkout state lives in Upstash Redis. Today it runs only
as a staging service on a `run.app` address, using PayPal's sandbox and
a test copy of the database. The production address,
`rentals.bachmancc.org`, comes with go-live.

## How to read the diagrams

The diagrams follow two standards. The system diagrams use the
[C4 model](https://c4model.com/): a *context* level (the system, its
users, and the systems it talks to), a *container* level (each
separately deployed part), and a *component* level (the parts inside
one container). The process diagrams are
[UML sequence diagrams](https://www.omg.org/spec/UML/). All are
[Mermaid](https://mermaid.js.org/) source in this file, so GitHub
renders them, and every change to one is a reviewed diff.

Every part carries its state in its outline, not only its color, so
the state survives a greyscale print and a colorblind reader:

| State | Drawn as | Means |
|---|---|---|
| Complete | solid green outline, filled | On the base branch, and no open issue changes it |
| In progress | dashed amber outline | On the base branch or an open branch, and an open issue still changes it |
| Planned | dotted grey outline, faint text | Not built yet; a phase or an issue plans it |

Things outside the system (its users, other teams' services, vendors,
GitHub) have a plain outline: their state is not this team's. A solid
arrow is an interaction that runs today; a dotted arrow is planned.

## System context

```mermaid
flowchart LR
  classDef complete fill:#e6f4ea,stroke:#1e7e34,stroke-width:2px,color:#000
  classDef inprogress fill:#fff8e1,stroke:#b8860b,stroke-width:2px,stroke-dasharray:6 3,color:#000
  classDef planned fill:#f8f9fa,stroke:#6c757d,stroke-width:1.5px,stroke-dasharray:2 3,color:#6c757d
  classDef external fill:#ffffff,stroke:#444,stroke-width:1px,color:#000

  renter(["Renter<br/>member of the public"]):::external
  staff(["BCC staff"]):::external
  system["<b>BCC Rentals storefront</b><br/>browse, book and pay for rentals"]:::inprogress
  paypal["PayPal<br/>PayPal, Venmo, guest card"]:::external
  resend["Resend<br/>transactional email"]:::external
  admin["BCC Rentals admin app<br/>companion repo"]:::external
  calendar["Staff calendar app"]:::external
  monitor["Uptime monitor"]:::planned

  renter -- "browses, books, pays" --> system
  system -- "creates, captures, refunds payments" --> paypal
  paypal -- "payment webhooks" --> system
  system -- "sends emails" --> resend
  resend -- "confirmation email" --> renter
  resend -- "booking notification" --> staff
  calendar -- "polls the item feed" --> system
  staff -- "subscribes" --> calendar
  staff -- "edits products, sees bookings" --> admin
  admin -- "shares the database" --- system
  monitor -. "checks the site, alerts staff" .-> system
```

## Containers

The planned production service, its address, and the monitor come from
[Block G](https://github.com/thedavidhanks/bcc-rentals-frontend/milestone/8)
and [Block 7](https://github.com/thedavidhanks/bcc-rentals-frontend/milestone/9).

```mermaid
flowchart TB
  classDef complete fill:#e6f4ea,stroke:#1e7e34,stroke-width:2px,color:#000
  classDef inprogress fill:#fff8e1,stroke:#b8860b,stroke-width:2px,stroke-dasharray:6 3,color:#000
  classDef planned fill:#f8f9fa,stroke:#6c757d,stroke-width:1.5px,stroke-dasharray:2 3,color:#6c757d
  classDef external fill:#ffffff,stroke:#444,stroke-width:1px,color:#000

  renter(["Renter"]):::external
  admin["Admin app<br/><i>companion repo</i>"]:::external

  subgraph gcp["Google Cloud, project bcc-storefront-staging"]
    staging["Storefront, staging<br/><i>Next.js 16 on Cloud Run, run.app address</i>"]:::inprogress
    secrets["Secret Manager<br/><i>database, PayPal, Resend, Redis secrets</i>"]:::complete
  end

  subgraph prod["Google Cloud, production"]
    domain["rentals.bachmancc.org<br/><i>domain mapping</i>"]:::planned
    production["Storefront, production<br/><i>Next.js 16 on Cloud Run</i>"]:::planned
  end

  subgraph neon["Neon"]
    db[("Postgres<br/><i>items, item_prices, categories, reservations</i><br/>dev branch: staging, main branch: production")]:::complete
  end

  subgraph upstash["Upstash"]
    redis[("Redis<br/><i>pending orders, fulfill locks, webhook dedup keys</i>")]:::complete
  end

  subgraph github["GitHub"]
    ci["CI workflow<br/><i>lint, typecheck, test, build on every PR</i>"]:::complete
    deploy["Deploy job<br/><i>main to Cloud Run</i>"]:::inprogress
  end

  paypal["PayPal"]:::external
  resend["Resend"]:::external
  monitor["Uptime monitor"]:::planned

  renter -- "HTTPS" --> staging
  renter -. "HTTPS" .-> domain
  domain -.-> production
  staging -- "reads secrets at boot" --> secrets
  staging -- "catalog reads, reservation writes" --> db
  staging -- "orders, locks, dedup" --> redis
  staging -- "orders, captures, refunds" --> paypal
  paypal -- "webhooks" --> staging
  staging -- "emails" --> resend
  production -. "catalog, reservations" .-> db
  production -. "orders, locks, dedup" .-> redis
  production -. "live payments" .-> paypal
  admin -- "edits catalog, reads and writes reservations" --> db
  deploy -- "deploys" --> staging
  deploy -. "deploys" .-> production
  monitor -. "checks" .-> domain
```

## Components of the storefront

```mermaid
flowchart LR
  classDef complete fill:#e6f4ea,stroke:#1e7e34,stroke-width:2px,color:#000
  classDef inprogress fill:#fff8e1,stroke:#b8860b,stroke-width:2px,stroke-dasharray:6 3,color:#000
  classDef planned fill:#f8f9fa,stroke:#6c757d,stroke-width:1.5px,stroke-dasharray:2 3,color:#6c757d
  classDef external fill:#ffffff,stroke:#444,stroke-width:1px,color:#000

  subgraph pages["Pages"]
    listing["Listing by category<br/><i>/</i>"]:::inprogress
    product["Product page and booking widget<br/><i>/rentals/[slug]</i>"]:::inprogress
    confirm["Confirmation page<br/><i>/rentals/confirmation/[orderId]</i>"]:::inprogress
  end

  subgraph api["API routes"]
    checkout["Checkout<br/><i>/api/checkout/paypal/create-order, capture-order</i>"]:::complete
    webhook["PayPal webhook<br/><i>/api/webhooks/paypal</i>"]:::complete
    availability["Availability<br/><i>/api/availability</i>"]:::complete
    ics["Calendar feed<br/><i>/api/calendar/[itemSlug]</i>"]:::complete
  end

  subgraph libs["Server modules"]
    catalog["Catalog and pricing<br/><i>lib/products</i>"]:::complete
    orders["Preflight, fulfill, order store<br/><i>lib/orders</i>"]:::complete
    scheduler["Scheduler and booking policy<br/><i>lib/scheduler</i>"]:::complete
    payments["PayPal client and refunds<br/><i>lib/payments</i>"]:::complete
    email["Emails<br/><i>lib/email</i>"]:::complete
  end

  listing --> catalog
  product --> catalog
  product -- "booked dates and hours" --> availability
  product -- "create, capture" --> checkout
  confirm --> orders
  checkout --> orders
  checkout --> payments
  webhook --> payments
  webhook --> orders
  availability --> scheduler
  ics --> scheduler
  orders --> catalog
  orders --> scheduler
  orders --> payments
  orders --> email
```

The pages are in progress while
[Issue #4](https://github.com/thedavidhanks/bcc-rentals-frontend/issues/4)
(the end-to-end UI approval that gates the demo) is open. The booking
widget asks the availability route which dates and hours are already
booked, so a renter can't pick them. The route returns only the
booked windows and quantities, never renter details. Checkout still
re-checks the slot, because the widget's view can be out of date.

## Processes

One sequence diagram per process, in the order a user meets them. Each
heading carries the process's state. A process whose work has begun
has its sequence drawn, with guesses marked where the issues have not
settled it. A process whose work has not begun is a placeholder linking
its phase, so the page never draws a design nobody has started.

### Book and pay (in progress)

The happy path, from the product page to the confirmation page. Nothing
is written to `reservations` until PayPal has captured the payment.
In progress while
[Issue #4](https://github.com/thedavidhanks/bcc-rentals-frontend/issues/4)
is open.

```mermaid
sequenceDiagram
  autonumber
  actor R as Renter
  participant W as Booking widget
  participant AV as Availability route
  participant API as Checkout routes
  participant O as Preflight and fulfill
  participant DB as Neon Postgres
  participant RD as Upstash Redis
  participant PP as PayPal
  participant E as Resend

  R->>W: open the product page
  W->>AV: GET /api/availability over the booking window
  AV->>DB: reservations overlapping the window
  AV-->>W: booked windows and quantities, no renter details
  W->>R: show booked dates and hours, Eastern time
  R->>W: pick free dates or a slot, enter contact details, press Pay
  W->>API: POST /api/checkout/paypal/create-order
  API->>O: preflight
  O->>DB: load product and prices, check the slot is free
  O->>RD: save pending order, 1 hour expiry
  API->>PP: create order for the server-quoted total
  PP-->>W: PayPal order ID
  R->>PP: approve with PayPal, Venmo or card
  W->>API: POST /api/checkout/paypal/capture-order
  API->>PP: capture payment
  PP-->>API: capture ID and our order ID
  API->>O: fulfill
  O->>RD: take the fulfill lock, re-read the order
  O->>DB: lock the item, re-check capacity, insert reservation
  O->>RD: mark order confirmed
  O->>E: confirmation to renter, notification to staff
  API-->>W: confirmed
  W->>R: open /rentals/confirmation/[orderId]
```

### PayPal webhook fulfils a booking (complete)

PayPal also reports each capture by webhook, so a booking completes
even if the renter's browser closes before step 15 above. Whichever of
the capture route and the webhook reaches fulfill first does the work;
the other finds the order already confirmed or the lock taken.

```mermaid
sequenceDiagram
  autonumber
  participant PP as PayPal
  participant WH as Webhook route
  participant RD as Upstash Redis
  participant O as Fulfill

  PP->>WH: PAYMENT.CAPTURE.COMPLETED
  WH->>PP: verify the signature against the webhook ID
  WH->>RD: record the event ID, 24 hour expiry
  alt event already seen
    WH-->>PP: 200, duplicate ignored
  else first delivery
    WH->>O: fulfill with the order ID and capture ID
    O->>RD: fulfill lock, or stop if already confirmed
    WH-->>PP: 200
  end
```

### Two renters race for the last slot (complete)

Both payments are captured, but only one booking can be inserted. The
other is refunded automatically and its renter is told so.

```mermaid
sequenceDiagram
  autonumber
  participant A as Fulfill, renter A
  participant B as Fulfill, renter B
  participant DB as Neon Postgres
  participant PP as PayPal

  A->>DB: advisory lock on the item
  B->>DB: advisory lock on the item, waits
  A->>DB: capacity free, insert reservation, commit
  DB-->>B: lock granted
  B->>DB: capacity full
  DB-->>B: SchedulerConflictError
  B->>PP: refund the capture
  Note over B: order marked refunded-conflict, renter sees a refund message
```

### Staff follow an item's calendar (complete)

```mermaid
sequenceDiagram
  autonumber
  actor S as BCC staff
  participant C as Calendar app
  participant ICS as Calendar feed route
  participant DB as Neon Postgres

  S->>C: subscribe to /api/calendar/[itemSlug]
  loop on the calendar app's schedule
    C->>ICS: GET the feed
    ICS->>DB: reservations from now to the booking horizon
    ICS-->>C: iCalendar events, no renter details
  end
```

### A change reaches the site (in progress)

CI checks every pull request. After a merge to `main`, a deploy job in
the same workflow deploys that commit to staging. The job fails until a
person finishes the [one-time setup](./DEPLOY_CLOUD_RUN.md#one-time-setup).
[Issue #36](https://github.com/thedavidhanks/bcc-rentals-frontend/issues/36)
tracks that setup.

```mermaid
sequenceDiagram
  autonumber
  actor D as Developer
  participant GH as GitHub
  participant CI as CI workflow
  participant CR as Cloud Run

  D->>GH: open a pull request to main
  GH->>CI: run lint, typecheck, test, build
  CI-->>GH: pass or fail, required to merge
  D->>GH: merge
  GH->>CI: run the same checks on main
  CI->>CR: deploy job: gcloud run deploy --source .
  CI->>CR: check the revision label and that the site answers
```

### Go-live on rentals.bachmancc.org (planned)

The production service gets its own address, live PayPal, and its
secrets in Secret Manager. Planned in
[Block G](https://github.com/thedavidhanks/bcc-rentals-frontend/milestone/8).

### Outage alert (planned)

An external monitor checks the production site and alerts a named BCC
contact when it goes down. Planned in
[Issue #17](https://github.com/thedavidhanks/bcc-rentals-frontend/issues/17).
