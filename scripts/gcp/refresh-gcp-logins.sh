#!/usr/bin/env bash
#
# refresh-gcp-logins.sh — renew both Google ADC credentials used by BCC Rentals.
#
# Two ADC files live side by side in the gcloud config dir (~/.config/gcloud):
#
#   application_default_credentials.json  → $GCP_VERTEX_ACCOUNT (Vertex AI / Claude Code)
#   bcc-admin-adc.json                    → $GCP_RENTALS_ACCOUNT, impersonating
#                                           the Firebase Admin service account
#
# Both account emails come from the environment or, failing that, from
# .env.local at the repo root. The script exits before touching anything if
# either is missing.
#
# `gcloud auth application-default login` always writes the default path, so the
# script runs these steps in order:
#
#   1. Back up application_default_credentials.json.
#   2. Log in as $GCP_RENTALS_ACCOUNT (impersonating the Firebase Admin SA).
#   3. Move the new credential to bcc-admin-adc.json.
#   4. Log in as $GCP_VERTEX_ACCOUNT. That credential stays as the default ADC.
#
# Step 2 impersonates the service account because the admin app's
# createSessionCookie() needs a credential that can sign. A plain user login
# (type "authorized_user") cannot sign. See lib/auth/session.ts in
# bcc-rentals-admin.
#
# This file is kept identical in bcc-rentals-admin and bcc-rentals-frontend.
# Edit both copies together.
#
# Usage: scripts/gcp/refresh-gcp-logins.sh [--no-launch-browser]
#
set -euo pipefail

ADMIN_SA="firebase-adminsdk-fbsvc@bcc-admin-staging.iam.gserviceaccount.com"
ENV_FILE="$(cd "$(dirname "$0")/../.." && pwd)/.env.local"

usage() {
  cat <<EOF
Renew both Google ADC credentials used by BCC Rentals.

Steps:
  1. Back up the default ADC (application_default_credentials.json).
  2. Sign in as \$GCP_RENTALS_ACCOUNT (impersonating $ADMIN_SA).
  3. Move that credential to bcc-admin-adc.json.
  4. Sign in as \$GCP_VERTEX_ACCOUNT. That credential stays as the default ADC.

Both account emails are read from the environment, or else from
$ENV_FILE.

Usage: $(basename "$0") [--no-launch-browser]

Options:
  --no-launch-browser  Print a URL to paste instead of opening a browser.
                       Use it when the devcontainer's localhost callback
                       does not come back.
  -h, --help           Show this help.
EOF
}

BROWSER_ARGS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --no-launch-browser) BROWSER_ARGS+=(--no-launch-browser) ;;
    -h|--help) usage; exit 0 ;;
    *) echo "error: unknown option '$1'" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

# Prints the value of NAME from .env.local, or nothing if it is not set there.
# Kept self-contained because this file is shared with bcc-rentals-admin.
# The last NAME= line wins. Handles an optional "export " prefix, surrounding
# single or double quotes, a trailing CR, and an unquoted inline "# comment".
env_local_value() {
  local name="$1" line value="" found=""
  [ -f "$ENV_FILE" ] || return 0
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    line="${line#"${line%%[![:space:]]*}"}"
    case "$line" in
      export[[:space:]]*) line="${line#export}"; line="${line#"${line%%[![:space:]]*}"}" ;;
    esac
    case "$line" in
      "$name"=*) found="${line#*=}" ;;
    esac
  done < "$ENV_FILE"
  value="$found"
  value="${value#"${value%%[![:space:]]*}"}"
  case "$value" in
    \"*) value="${value#\"}"; value="${value%%\"*}" ;;
    \'*) value="${value#\'}"; value="${value%%\'*}" ;;
    \#*) value="" ;;
    *) value="${value%%[[:space:]]#*}" ;;
  esac
  value="${value%"${value##*[![:space:]]}"}"
  printf '%s' "$value"
}

RENTALS_ACCOUNT="${GCP_RENTALS_ACCOUNT:-$(env_local_value GCP_RENTALS_ACCOUNT)}"
VERTEX_ACCOUNT="${GCP_VERTEX_ACCOUNT:-$(env_local_value GCP_VERTEX_ACCOUNT)}"
for var in GCP_RENTALS_ACCOUNT GCP_VERTEX_ACCOUNT; do
  case "$var" in
    GCP_RENTALS_ACCOUNT) val="$RENTALS_ACCOUNT" ;;
    GCP_VERTEX_ACCOUNT) val="$VERTEX_ACCOUNT" ;;
  esac
  if [ -z "$val" ]; then
    echo "error: $var is not set. Add $var=<google account email> to $ENV_FILE" >&2
    exit 1
  fi
done

command -v gcloud >/dev/null 2>&1 || {
  echo "error: gcloud is not installed or not on PATH" >&2
  exit 1
}

# gcloud honours CLOUDSDK_CONFIG. Otherwise ask gcloud where its config lives,
# because on a Windows host it is %APPDATA%\gcloud rather than ~/.config/gcloud.
if [ -n "${CLOUDSDK_CONFIG:-}" ]; then
  GCLOUD_DIR="$CLOUDSDK_CONFIG"
else
  GCLOUD_DIR="$(gcloud info --format='value(config.paths.global_config_dir)' 2>/dev/null || true)"
  if [ -n "$GCLOUD_DIR" ] && command -v cygpath >/dev/null 2>&1; then
    GCLOUD_DIR="$(cygpath -u "$GCLOUD_DIR")"
  fi
  GCLOUD_DIR="${GCLOUD_DIR:-$HOME/.config/gcloud}"
fi
DEFAULT_ADC="$GCLOUD_DIR/application_default_credentials.json"
ADMIN_ADC="$GCLOUD_DIR/bcc-admin-adc.json"

# Prints the top-level "type" field of a credential JSON file.
# A real JSON parser is required here. An impersonated credential nests the
# user's own credential under "source_credentials", and that nested object has
# its own "type": "authorized_user". gcloud sorts keys, so the nested "type"
# comes first in the file, and a grep would pick the wrong one.
cred_type() {
  if command -v node >/dev/null 2>&1; then
    node -e 'try { const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.stdout.write(String(j.type || "")); } catch (e) {}' "$1"
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("type",""), end="")' "$1" 2>/dev/null || true
  else
    echo "error: node or python3 is required to read $1" >&2
  fi
}

# Prints the email that owns the current default ADC, or nothing if unknown.
default_adc_email() {
  command -v curl >/dev/null 2>&1 || return 0
  local token
  token="$(gcloud auth application-default print-access-token 2>/dev/null)" || return 0
  curl -fsS "https://oauth2.googleapis.com/tokeninfo?access_token=$token" 2>/dev/null \
    | grep -o '"email"[[:space:]]*:[[:space:]]*"[^"]*"' \
    | sed 's/.*"\([^"]*\)"$/\1/' || true
}

# Shows which Google account to choose, then waits for Enter so the
# instruction is read before gcloud opens the browser.
# Usage: announce_login <step label> <account> <purpose>
announce_login() {
  local line="================================================================"
  echo
  echo "$line"
  echo "  $1: sign in as   >>> $2 <<<"
  echo "  This credential is used for $3."
  echo "  If the browser is already signed in to another Google account,"
  echo "  choose \"Use another account\" and pick $2."
  echo "$line"
  if [ -t 0 ]; then
    read -r -p "Press Enter to open the sign-in page... " _
  fi
}

BACKUP=""
restore_default_adc() {
  if [ -n "$BACKUP" ] && [ -f "$BACKUP" ]; then
    cp -p "$BACKUP" "$DEFAULT_ADC"
    echo "Restored the previous default ADC from $BACKUP" >&2
  else
    rm -f "$DEFAULT_ADC"
  fi
}

mkdir -p "$GCLOUD_DIR"
chmod 700 "$GCLOUD_DIR"
echo "gcloud config dir: $GCLOUD_DIR"

# --- Step 1: back up the default ADC ---------------------------------------
if [ -f "$DEFAULT_ADC" ]; then
  BACKUP="$DEFAULT_ADC.bak.$(date +%Y%m%d-%H%M%S)"
  cp -p "$DEFAULT_ADC" "$BACKUP"
  chmod 600 "$BACKUP"
  echo "Step 1: Backed up the default ADC to $BACKUP"
else
  echo "Step 1: No default ADC exists, so there is nothing to back up."
fi

# --- Step 2: log in as the rentals admin account ---------------------------
announce_login "Step 2 of 4" "$RENTALS_ACCOUNT" \
  "Firebase Admin and GCP (it impersonates $ADMIN_SA)"
gcloud auth application-default login \
  --impersonate-service-account="$ADMIN_SA" "${BROWSER_ARGS[@]+"${BROWSER_ARGS[@]}"}"

if [ ! -f "$DEFAULT_ADC" ]; then
  echo "error: gcloud did not create $DEFAULT_ADC" >&2
  restore_default_adc
  exit 1
fi

got_type="$(cred_type "$DEFAULT_ADC")"
if [ "$got_type" != "impersonated_service_account" ]; then
  echo "error: expected an impersonated_service_account credential, got '${got_type:-unreadable}'" >&2
  restore_default_adc
  exit 1
fi

# Only an account that holds Token Creator on the SA can mint this token.
# Success therefore proves the right person signed in.
if ! gcloud auth application-default print-access-token >/dev/null; then
  echo "error: the new credential could not mint a token for $ADMIN_SA." >&2
  echo "       You probably signed in with an account other than $RENTALS_ACCOUNT." >&2
  echo "       $ADMIN_ADC was not changed." >&2
  restore_default_adc
  exit 1
fi

# --- Step 3: move the admin credential aside -------------------------------
if [ -f "$ADMIN_ADC" ]; then
  cp -p "$ADMIN_ADC" "$ADMIN_ADC.bak"
  echo "Step 3: Saved the previous admin credential to $ADMIN_ADC.bak"
fi
mv -f "$DEFAULT_ADC" "$ADMIN_ADC"
chmod 600 "$ADMIN_ADC"
echo "Step 3: Moved the $RENTALS_ACCOUNT credential to $ADMIN_ADC"

# --- Step 4: log in as the Vertex account ----------------------------------
announce_login "Step 4 of 4" "$VERTEX_ACCOUNT" "Google Vertex AI (Claude Code)"
gcloud auth application-default login "${BROWSER_ARGS[@]+"${BROWSER_ARGS[@]}"}"

if [ ! -f "$DEFAULT_ADC" ]; then
  echo "error: gcloud did not create $DEFAULT_ADC" >&2
  restore_default_adc
  exit 1
fi
chmod 600 "$DEFAULT_ADC"

signed_in_as="$(default_adc_email)"
if [ -z "$signed_in_as" ]; then
  echo "warning: could not confirm which account owns the default ADC." >&2
elif [ "$signed_in_as" != "$VERTEX_ACCOUNT" ]; then
  echo "error: the default ADC belongs to $signed_in_as, not $VERTEX_ACCOUNT." >&2
  echo "       The admin credential in $ADMIN_ADC is saved and valid." >&2
  echo "       Run 'gcloud auth application-default login' as $VERTEX_ACCOUNT to fix the default ADC." >&2
  restore_default_adc
  exit 1
fi

echo
echo "Done."
echo "  Vertex ADC: $DEFAULT_ADC ($VERTEX_ACCOUNT)"
echo "  Admin ADC:  $ADMIN_ADC ($RENTALS_ACCOUNT as $ADMIN_SA)"
