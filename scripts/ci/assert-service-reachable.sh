#!/usr/bin/env bash
#
# assert-service-reachable.sh: fail loudly when a deployed Cloud Run service is
# not answering anonymous callers.
#
# Ported from thedavidhanks/bcc-rentals-admin. A deploy can exit 0 and still
# leave a service that no visitor can load, so CI checks the end state instead.
#
# USAGE
#   scripts/ci/assert-service-reachable.sh <url>
#
#   ATTEMPTS=10       how many times to try (retryable statuses only)
#   SLEEP_SECONDS=6   delay between attempts (default budget is roughly 60s)
#   MAX_TIME=20       per-request curl timeout, in seconds
#
# EXIT STATUS
#   0  the service answered with a 2xx or 3xx
#   1  the service is not reachable (the message says how)
#   2  bad usage
#
# This script never prints the response body and never runs with `set -x`. The
# repo is public and CI logs are world-readable.

set -euo pipefail

usage() {
  cat >&2 <<'USAGE'
usage: assert-service-reachable.sh <url>

Asserts that <url> answers an anonymous HTTP request with a 2xx or 3xx status.

Environment:
  ATTEMPTS        number of attempts for retryable failures (default: 10)
  SLEEP_SECONDS   seconds to wait between attempts         (default: 6)
  MAX_TIME        per-request timeout in seconds           (default: 20)
USAGE
}

URL="${1-}"
if [ -z "$URL" ]; then
  echo "error: missing required argument: the service URL to check." >&2
  usage
  exit 2
fi

ATTEMPTS="${ATTEMPTS:-10}"
SLEEP_SECONDS="${SLEEP_SECONDS:-6}"
MAX_TIME="${MAX_TIME:-20}"

RUNBOOK="See docs/DEPLOY_CLOUD_RUN.md."

fix_403() {
  cat >&2 <<MSG

What a 403 here means
  Cloud Run rejected the request before it reached the container. The service
  is checking IAM for callers again. Staging is public only while that check is
  disabled. The deploy itself may have succeeded.

How a human fixes it
  1. Run this command:
       gcloud run services update bcc-rentals --project bcc-storefront-staging --region us-east1 --no-invoker-iam-check
  2. Re-run the deploy job.

  Do not add an allUsers binding. The org policy
  iam.allowedPolicyMemberDomains rejects it.

  $RUNBOOK
MSG
}

echo "Checking that the service answers an anonymous request: $URL"
echo "  (up to ${ATTEMPTS} attempt(s), ${SLEEP_SECONDS}s apart, ${MAX_TIME}s per request)"

status='000'
attempt=1
while [ "$attempt" -le "$ATTEMPTS" ]; do
  # No -L: a 3xx already proves the service answers anonymous callers.
  # `|| true` keeps `set -e` from killing us on a connection failure; curl still
  # writes a status (000) to stdout in that case.
  status="$(curl --silent --show-error --output /dev/null \
    --write-out '%{http_code}' --max-time "$MAX_TIME" "$URL" 2>/dev/null || true)"
  [ -n "$status" ] || status='000'

  echo "  attempt ${attempt}/${ATTEMPTS}: HTTP ${status}"

  case "$status" in
    2??|3??)
      echo "PASS: service is reachable (HTTP ${status})."
      exit 0
      ;;
    403)
      # Fail fast. A 403 from Cloud Run is a stable IAM state, so a retry only
      # buries the cause.
      echo "FAIL: ${URL} returned HTTP 403. The service is deployed but unreachable." >&2
      fix_403
      exit 1
      ;;
    401)
      # Also fail fast. The storefront is public and never challenges visitors.
      echo "FAIL: ${URL} returned HTTP 401." >&2
      echo "  The storefront is public, so an anonymous caller should not be challenged." >&2
      echo "  Check whether Cloud Run is requiring IAM auth. ${RUNBOOK}" >&2
      exit 1
      ;;
    5??|000)
      # Retryable: a cold start, a revision still rolling out, or DNS/TLS not
      # yet settled all look like this just after a deploy.
      if [ "$attempt" -eq "$ATTEMPTS" ]; then
        if [ "$status" = '000' ]; then
          echo "FAIL: no HTTP response from ${URL} after ${ATTEMPTS} attempt(s)." >&2
          echo "  curl could not complete a request (DNS, TLS, timeout or connection refused)." >&2
        else
          echo "FAIL: ${URL} still returning HTTP ${status} after ${ATTEMPTS} attempt(s)." >&2
          echo "  The service is routable but erroring. Check the Cloud Run revision logs." >&2
        fi
        echo "  ${RUNBOOK}" >&2
        exit 1
      fi
      ;;
    *)
      # Any other status is not transient, so a retry would not help.
      echo "FAIL: ${URL} returned an unexpected HTTP ${status}." >&2
      echo "  Expected 2xx or 3xx." >&2
      echo "  ${RUNBOOK}" >&2
      exit 1
      ;;
  esac

  sleep "$SLEEP_SECONDS"
  attempt=$((attempt + 1))
done

# Unreachable today: the 5xx/000 branch exits on the final attempt. This guard
# stops a future loop edit from turning an exhausted budget into a silent pass.
echo "FAIL: exhausted ${ATTEMPTS} attempt(s) against ${URL}; last status HTTP ${status}. ${RUNBOOK}" >&2
exit 1
