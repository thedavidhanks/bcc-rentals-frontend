# Deploy to GCP Cloud Run

Runbook for [EXECUTION_PLAN.md](./EXECUTION_PLAN.md) Block 3 steps **N3.2–N3.5**.
N3.1 (containerization) is done in-repo: [`Dockerfile`](../Dockerfile), [`.dockerignore`](../.dockerignore),
and `output: 'standalone'` in [`next.config.ts`](../next.config.ts).

The app is a single Next.js 16 container. Cloud Run runs it scale-to-zero
(min-instances 0), so idle cost is ~$0/mo. Neon + Upstash stay in AWS `us-east-1`,
so deploy Cloud Run to a nearby region (`us-east1`).

These `gcloud` commands act on **your** GCP account (plus GoDaddy/PayPal dashboard
steps), so I couldn't run them for you — but you **can** run them from this
devcontainer: `gcloud` is installed here. First authenticate (the container has no
logged-in account by default), then replace `PROJECT_ID` and the placeholder
values. The only non-shell steps are the GoDaddy CNAME entry (N3.4) and the
PayPal webhook creation (N3.5), done in those web dashboards.

```bash
gcloud auth login          # one-time: log in as yourself (opens a browser link)
export PROJECT_ID=your-gcp-project
export REGION=us-east1
export SERVICE=bcc-rentals
gcloud config set project "$PROJECT_ID"
```

---

## Automated deploy (the normal path for staging)

GitHub Actions deploys staging on every merge to `main`. The `deploy` job in
[`.github/workflows/ci.yml`](../.github/workflows/ci.yml) does this work. It
starts only after the `ci` job passes. It never runs for a pull request. A human
must finish the [one-time setup](#one-time-setup) before the job can succeed.

The job does these steps:

1. It fails at once if a GitHub variable is missing.
2. It signs in to Google Cloud with Workload Identity Federation. No
   service-account key exists.
3. It runs `gcloud run deploy --source .` and labels the revision
   `commit-sha=<7-character SHA>`.
4. It runs
   [`scripts/ci/assert-revision-commit.sh`](../scripts/ci/assert-revision-commit.sh).
   The script fails unless the newest revision is ready, carries that label and
   receives all traffic.
5. It runs
   [`scripts/ci/assert-service-reachable.sh`](../scripts/ci/assert-service-reachable.sh).
   The script fails unless an anonymous request gets a 2xx or 3xx response.

The job deploys code only. Cloud Run keeps the env vars, the secrets and the
`--no-invoker-iam-check` setting from the previous configuration. A human still
runs `set-staging-env.sh` (N3.3) to change an env var or a secret.

Keep these behaviours in mind:

1. **Quick merges.** GitHub runs one workflow on `main` at a time and keeps only
   one more waiting. A third merge replaces the waiting run. The newest commit
   still deploys.
2. **Re-running old runs.** A re-run deploys the commit of that run. Re-run only
   the newest run, unless you intend to deploy older code.
3. **Rollbacks.** A human who moves traffic to an older revision pins that
   traffic. Later deploys then fail the revision check. Run
   `gcloud run services update-traffic bcc-rentals --to-latest --project bcc-storefront-staging --region us-east1`
   to release the pin.
4. **Red runs.** A failed check does not roll anything back. A human reads the
   job log and decides what to do.

### One-time setup

A human does these steps once, before merging the change that adds the `deploy`
job. Every merge to `main` shows a failed `deploy` job until the setup is done.
The human needs the Owner role on `bcc-storefront-staging` (or equivalent IAM
rights) and admin rights on the GitHub repo. Run all the commands in one
terminal.

1. Sign in and set the variables. All of these values are identifiers, not
   secrets.

   ```bash
   gcloud auth login
   gh auth status
   export PROJECT_ID=bcc-storefront-staging
   export PROJECT_NUMBER=78017895905
   export REGION=us-east1
   export REPO=thedavidhanks/bcc-rentals-frontend
   export REPO_ID=1223953067      # gh api repos/$REPO -q .id
   export OWNER_ID=13823414       # gh api repos/$REPO -q .owner.id
   export DEPLOY_SA=github-deployer@$PROJECT_ID.iam.gserviceaccount.com
   export RUNTIME_SA=$PROJECT_NUMBER-compute@developer.gserviceaccount.com
   ```

2. Check the service accounts. The first command shows the runtime service
   account. The second command shows the Cloud Build service account. This
   runbook expects both to be `$RUNTIME_SA`. If the runtime account differs, put
   its email in place of `$RUNTIME_SA` in step 6. If the build account differs,
   put its email in place of `$RUNTIME_SA` in step 7. The second command prints
   a full resource name, and the email is the part after the last `/`.

   ```bash
   gcloud run services describe bcc-rentals --project $PROJECT_ID --region $REGION --format 'value(spec.template.spec.serviceAccountName)'
   gcloud builds get-default-service-account --project $PROJECT_ID
   ```

3. Enable the APIs.

   ```bash
   gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com storage.googleapis.com serviceusage.googleapis.com cloudresourcemanager.googleapis.com iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com --project $PROJECT_ID
   ```

4. Create the deployer service account.

   ```bash
   gcloud iam service-accounts create github-deployer --project $PROJECT_ID --display-name "GitHub Actions deployer"
   ```

5. Grant the deployer its two project roles.

   ```bash
   gcloud projects add-iam-policy-binding $PROJECT_ID --member "serviceAccount:$DEPLOY_SA" --role roles/run.sourceDeveloper --condition=None
   gcloud projects add-iam-policy-binding $PROJECT_ID --member "serviceAccount:$DEPLOY_SA" --role roles/serviceusage.serviceUsageConsumer --condition=None
   ```

6. Let the deployer act as the runtime service account.

   ```bash
   gcloud iam service-accounts add-iam-policy-binding $RUNTIME_SA --project $PROJECT_ID --member "serviceAccount:$DEPLOY_SA" --role roles/iam.serviceAccountUser
   ```

7. Let the Cloud Build service account build the source. Manual deploys already
   work, so the account may have enough access through a broader role. Google
   documents `roles/run.builder` as the role it needs.

   ```bash
   gcloud projects add-iam-policy-binding $PROJECT_ID --member "serviceAccount:$RUNTIME_SA" --role roles/run.builder --condition=None
   ```

8. Create the workload identity pool and provider in this project. The attribute
   condition accepts tokens only from this repo's `main` branch. It uses numeric
   IDs because someone else could reuse a deleted repo's name.

   ```bash
   gcloud iam workload-identity-pools create github --project $PROJECT_ID --location global --display-name "GitHub Actions"
   gcloud iam workload-identity-pools providers create-oidc bcc-rentals-frontend --project $PROJECT_ID --location global --workload-identity-pool github --issuer-uri "https://token.actions.githubusercontent.com" --attribute-mapping "google.subject=assertion.sub,attribute.repository_id=assertion.repository_id,attribute.repository_owner_id=assertion.repository_owner_id,attribute.ref=assertion.ref" --attribute-condition "assertion.repository_id == '$REPO_ID' && assertion.repository_owner_id == '$OWNER_ID' && assertion.ref == 'refs/heads/main'"
   ```

9. Let this repo's tokens impersonate the deployer.

   ```bash
   gcloud iam service-accounts add-iam-policy-binding $DEPLOY_SA --project $PROJECT_ID --role roles/iam.workloadIdentityUser --member "principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/attribute.repository_id/$REPO_ID"
   ```

10. Create the `staging` GitHub Environment and limit it to `main`.

    ```bash
    gh api --method PUT repos/$REPO/environments/staging -F "deployment_branch_policy[protected_branches]=false" -F "deployment_branch_policy[custom_branch_policies]=true"
    gh api --method POST repos/$REPO/environments/staging/deployment-branch-policies -f name=main -f type=branch
    ```

11. Set the two variables on that environment.

    ```bash
    gh variable set GCP_WORKLOAD_IDENTITY_PROVIDER --repo $REPO --env staging --body "projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/github/providers/bcc-rentals-frontend"
    gh variable set GCP_DEPLOY_SERVICE_ACCOUNT --repo $REPO --env staging --body "$DEPLOY_SA"
    ```

12. Wait a few minutes for the IAM grants to take effect. Then merge the pull
    request. If it is already merged, re-run the failed `deploy` job of the
    newest run on `main`.
13. Check the result. The first command prints the latest ready revision. The
    second command prints that revision's commit label, which should be the
    short SHA of the merge commit.

    ```bash
    REVISION=$(gcloud run services describe bcc-rentals --project $PROJECT_ID --region $REGION --format 'value(status.latestReadyRevisionName)')
    gcloud run revisions describe $REVISION --project $PROJECT_ID --region $REGION --format 'value(metadata.labels.commit-sha)'
    ```

    Then open the staging URL. Check that a product page renders and that the
    PayPal button appears.

Nobody has run these commands against the project yet. The role names come from
Google's documentation for
[source deploys](https://cloud.google.com/run/docs/deploying-source-code) and
[Workload Identity Federation](https://cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines).
The first real run is the test of this list.

### Manual deploy (fallback)

A human deploys by hand only when GitHub Actions cannot. Run this command from
the repo root on an up-to-date `main` with no uncommitted changes.

```bash
gcloud run deploy bcc-rentals \
  --source . \
  --project bcc-storefront-staging \
  --region us-east1 \
  --port 8080 \
  --labels commit-sha=$(git rev-parse --short=7 HEAD)
```

---

## N3.2 — Create the Cloud Run service

This section applies only to a project that has no service yet. Cloud Build reads
the repo `Dockerfile` when you deploy `--source .`, so local Docker is **not**
required.

```bash
# One-time: enable the APIs
gcloud services enable \
  run.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com \
  secretmanager.googleapis.com

# Deploy from source. The Docker build needs no env or build args: the PayPal
# client ID reaches the browser at request time (the server page reads
# PAYPAL_CLIENT_ID and passes it down), so all config is runtime env (N3.3).
gcloud run deploy "$SERVICE" \
  --source . \
  --region "$REGION" \
  --port 8080 \
  --min-instances 0

# Make the storefront public. The org policy iam.allowedPolicyMemberDomains
# rejects --allow-unauthenticated, so disable the invoker IAM check instead.
gcloud run services update "$SERVICE" \
  --region "$REGION" \
  --no-invoker-iam-check
```

> Don't add `--set-build-env-vars`: it only applies to buildpack builds, never to
> this repo's `Dockerfile` build, so any value passed that way is silently
> dropped (Issue #29).

The first deploy prints the service URL (`https://bcc-rentals-xxxx.a.run.app`).
Use it for the initial smoke test before the custom domain is live.

---

## N3.3 — Env vars & secrets

[`lib/env.ts`](../lib/env.ts) is the source of truth for the full var list, split
into **secrets** (Secret Manager) and **plain config** (`--set-env-vars`). The
helper script [`scripts/deploy/set-staging-env.sh`](../scripts/deploy/set-staging-env.sh)
performs the entire step — run it instead of assembling the commands by hand:

```bash
# Run from the repo root, authenticated as yourself (see `gcloud auth login` above).
bash scripts/deploy/set-staging-env.sh
```

**What it does**, in one idempotent pass: (1) upserts the four secrets
(`PAYPAL_CLIENT_SECRET`, `RESEND_API_KEY`, `UPSTASH_REDIS_REST_TOKEN`,
`DATABASE_URL`) into Secret Manager, (2) grants the Cloud Run runtime service
account `secretmanager.secretAccessor` on each, and (3) updates the service with
`--set-secrets` plus the non-secret `--set-env-vars`.

**Why the script rather than raw `gcloud`:** it reads each value straight from
your local `.env.local` and pipes it into `gcloud` over stdin, so **no secret is
ever printed, pasted into a command, or written to shell history**. Being
idempotent, it's also safe to re-run after any `.env.local` edit.

**Safety checks (Issue #26).** `.env.local` is parsed the way Next.js reads it
([`scripts/deploy/lib/dotenv.sh`](../scripts/deploy/lib/dotenv.sh)): inline
`# comments` and quotes are stripped, CRLF is tolerated, and `$VAR` / `${VAR}`
references are expanded (not in single quotes). Before step 1/3 the script
validates every value and exits non-zero, naming the variable (never its value),
if any is empty, still contains an unexpanded `$VAR`, or is malformed
(`PAYPAL_ENV` not exactly `sandbox`/`live`, `DATABASE_URL` not `postgres…`,
`RESEND_API_KEY` not `re_…`, `UPSTASH_REDIS_REST_URL` not `https://`,
`PAYPAL_WEBHOOK_ID` a `pending-…` placeholder). It then prints the non-secret
plain config it is about to set and asks for confirmation (`--yes` skips the
prompt; `--check` validates and prints without calling `gcloud`). Because
`--set-env-vars` **replaces** the service's whole plain-config set, a value
changed directly on Cloud Run (e.g. `PAYPAL_WEBHOOK_ID` after N3.5) is overwritten
by `.env.local` — update `.env.local` first and check the summary.

**When to run it:** immediately after the N3.2 deploy, and any time the service is
missing or has stale env vars. The tell-tale symptom is the service returning
**HTTP 500 on every route** — that means `lib/env.ts` failed its boot-time Zod
validation because a required var is unset. Env vars do **not** carry across GCP
projects, so a newly created project/service always needs this step.

The script is preset for the **staging** target (project `bcc-storefront-staging`,
service `bcc-rentals`, the run.app `SITE_URL`). For a different project — or for
**production** — edit the config block at the top of the script: set `SITE_URL` to
the custom domain and change `PAYPAL_ENV` to `live` in `.env.local` (the script
sources it from there).

Notes:
- No build-time env is needed. The browser gets the PayPal client ID from the
  runtime `PAYPAL_CLIENT_ID` (the product page passes it to the booking widget),
  so changing it here takes effect on the next revision with no rebuild.
- Stripe has been removed (Block D / D1) — no `STRIPE_*` vars are needed. PayPal
  handles cards via guest checkout.
- `DATABASE_URL` defaults to Neon's **pooled `main`** endpoint (read from
  `.env.local`). For a staging service that must not touch production data, point
  the `DATABASE_URL` secret at the **dev** branch instead — e.g. set
  `DATABASE_URL="$DATABASE_URL_DEV"` in `.env.local`; the script expands the
  reference. (Staging has used the dev branch since 2026-11-27.)

---

## N3.4 — Custom domain

```bash
# Lower the GoDaddy TTL on the existing record FIRST (e.g. 600s), wait for it to
# propagate, then:
gcloud beta run domain-mappings create \
  --service "$SERVICE" --region "$REGION" \
  --domain rentals.bachmancc.org
```

The command prints the DNS record to add. Create the matching **CNAME** in
GoDaddy (`rentals` → `ghs.googlehosted.com` or the exact target returned). Cloud
Run provisions the TLS cert automatically once DNS resolves (can take
minutes–hours). Verify: `curl -sI https://rentals.bachmancc.org/` → `200`.

---

## N3.5 — PayPal live webhook

1. In the PayPal Developer dashboard (Live), add a webhook for your app:
   URL `https://rentals.bachmancc.org/api/webhooks/paypal`, subscribed to the
   payment/checkout order events the app handles.
2. Copy the generated **Webhook ID** into the `PAYPAL_WEBHOOK_ID` env var:
   ```bash
   gcloud run services update "$SERVICE" --region "$REGION" \
     --update-env-vars "PAYPAL_WEBHOOK_ID=YOUR_WEBHOOK_ID"
   ```
3. Send a test event from the dashboard and confirm it's accepted (the route
   verifies the signature with `PAYPAL_WEBHOOK_ID`).

Then run the Block 5 production smoke tests.
