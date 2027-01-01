#!/usr/bin/env bash
#
# assert-revision-commit.sh: fail when the Cloud Run service is not serving a
# revision built from the expected commit.
#
# `gcloud run deploy --labels` labels both the service and the new revision.
# The service label alone proves nothing, because it can change even when the
# new revision never becomes ready. This script reads the revision's own label.
#
# It fails in these cases:
#   1. The newest revision did not become ready, so an older one is still the
#      latest ready revision.
#   2. The latest ready revision has a different commit-sha label.
#   3. The latest ready revision does not receive all traffic, for example
#      because a rollback pinned traffic to an older revision.
#
# USAGE
#   scripts/ci/assert-revision-commit.sh <short-sha>
#
# Requires GCP_PROJECT_ID, GCP_REGION, SERVICE_NAME, gcloud and jq.
#
# EXIT STATUS: 0 pass, 1 assertion failed, 2 bad usage.

set -euo pipefail

SHA="${1-}"
if [ -z "$SHA" ] || [ -z "${GCP_PROJECT_ID-}" ] || [ -z "${GCP_REGION-}" ] || [ -z "${SERVICE_NAME-}" ]; then
  echo "usage: GCP_PROJECT_ID=.. GCP_REGION=.. SERVICE_NAME=.. assert-revision-commit.sh <short-sha>" >&2
  exit 2
fi

fail() {
  echo "FAIL: $1" >&2
  echo "  See docs/DEPLOY_CLOUD_RUN.md, section 'Automated deploy'." >&2
  exit 1
}

# Only the fields below are printed. The full JSON holds env var values, and CI
# logs of a public repo are world-readable.
service="$(gcloud run services describe "$SERVICE_NAME" \
  --project "$GCP_PROJECT_ID" --region "$GCP_REGION" --format json)"
ready="$(jq -r '.status.latestReadyRevisionName // ""' <<<"$service")"
created="$(jq -r '.status.latestCreatedRevisionName // ""' <<<"$service")"

[ -n "$ready" ] || fail "$SERVICE_NAME has no ready revision."
[ "$ready" = "$created" ] ||
  fail "the newest revision '$created' is not ready. The latest ready revision is still '$ready'."

revision="$(gcloud run revisions describe "$ready" \
  --project "$GCP_PROJECT_ID" --region "$GCP_REGION" --format json)"
label="$(jq -r '.metadata.labels["commit-sha"] // ""' <<<"$revision")"
[ "$label" = "$SHA" ] ||
  fail "revision '$ready' has commit-sha='${label}', expected '${SHA}'."

percent="$(jq -r --arg rev "$ready" \
  '[.status.traffic[]? | select(.revisionName == $rev) | .percent // 0] | add // 0' <<<"$service")"
[ "$percent" = "100" ] ||
  fail "revision '$ready' receives ${percent}% of traffic, not 100%. Run: gcloud run services update-traffic $SERVICE_NAME --to-latest --project $GCP_PROJECT_ID --region $GCP_REGION"

echo "PASS: revision '$ready' serves all traffic and has commit-sha=${SHA}."
