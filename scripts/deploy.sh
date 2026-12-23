#!/usr/bin/env bash
# Deploys to Google Cloud. Safe to run again: it creates what is missing and updates the rest.
# Usage: PROJECT=my-project ACCOUNT=me@example.com scripts/deploy.sh
# With PREVIEW=1 the new version gets an address of its own, for testing. The live link stays as it is until a run without it.
set -euo pipefail
: "${PROJECT:?Set PROJECT}" "${ACCOUNT:?Set ACCOUNT}"
REGION=${REGION:-asia-south1}   # Mumbai
MODEL=${LLM_MODEL:-gemini-3.5-flash-lite}
FALLBACK=${LLM_FALLBACK_MODEL:-gemini-3.1-flash-lite,gemini-3.5-flash}
g() { gcloud "$@" --project="$PROJECT" --account="$ACCOUNT" --quiet 2>&1 | cat; }
exists() { gcloud "$@" --project="$PROJECT" --account="$ACCOUNT" --quiet >/dev/null 2>&1 || gcloud "$@" --project="$PROJECT" --account="$ACCOUNT" --quiet 2>/dev/null | grep -q .; }
SA="twiggy-run@$PROJECT.iam.gserviceaccount.com"
SQL="$PROJECT:$REGION:twiggy-db"

g services enable run.googleapis.com sqladmin.googleapis.com aiplatform.googleapis.com artifactregistry.googleapis.com cloudbuild.googleapis.com secretmanager.googleapis.com

IMAGE="$REGION-docker.pkg.dev/$PROJECT/twiggy/app:$(git rev-parse --short HEAD)"

# The app gets its own identity with only the three permissions it needs.
identity() {
  exists iam service-accounts describe "$SA" || g iam service-accounts create twiggy-run --display-name="Twiggy app"
  for role in aiplatform.user cloudsql.client secretmanager.secretAccessor; do
    # A new account can take a few seconds to become visible.
    for try in 1 2 3 4 5; do
      g projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$SA" --role="roles/$role" --condition=None >/dev/null && break
      [ "$try" = 5 ] && return 1
      sleep 5
    done
  done
}

database() {
  exists sql instances describe twiggy-db || g sql instances create twiggy-db --database-version=POSTGRES_17 --edition=enterprise \
    --tier=db-f1-micro --region="$REGION" --storage-size=10 --no-storage-auto-increase --backup-start-time=20:00 --timeout=1500 || return 1
  exists sql databases describe twiggy --instance=twiggy-db || g sql databases create twiggy --instance=twiggy-db || return 1
  exists secrets describe twiggy-database-url && return 0
  local password; password=$(openssl rand -hex 24)
  g sql users create twiggy --instance=twiggy-db --password="$password" >/dev/null || return 1
  printf 'postgres://twiggy:%s@/twiggy?host=/cloudsql/%s' "$password" "$SQL" | g secrets create twiggy-database-url --data-file=- >/dev/null
}

image() {
  exists artifacts docker images describe "$IMAGE" && return 0
  exists artifacts repositories describe twiggy --location="$REGION" || g artifacts repositories create twiggy --repository-format=docker --location="$REGION" || return 1
  g builds submit --region="$REGION" --tag="$IMAGE" .
}

# These three don't depend on each other, so they run together. The first deploy waits mostly for the database.
identity & I=$!; database & D=$!; image & B=$!
FAILED=
wait $I || FAILED="$FAILED identity"; wait $D || FAILED="$FAILED database"; wait $B || FAILED="$FAILED image"
[ -z "$FAILED" ] || { echo "Failed:$FAILED" >&2; exit 1; }

COMMON=(--image="$IMAGE" --region="$REGION" --service-account="$SA" --set-cloudsql-instances="$SQL" --set-secrets=DATABASE_URL=twiggy-database-url:latest)
g run jobs deploy twiggy-setup "${COMMON[@]}" --command=node --args=setup-db.mjs --max-retries=1
g run jobs execute twiggy-setup --region="$REGION" --wait

# One warm instance avoids cold starts. Three at most caps the cost.
g run deploy twiggy-genie --image="$IMAGE" --region="$REGION" --service-account="$SA" --add-cloudsql-instances="$SQL" \
  --set-secrets=DATABASE_URL=twiggy-database-url:latest --allow-unauthenticated --min-instances=1 --max-instances=3 --memory=512Mi --cpu=1 --timeout=600 \
  --set-env-vars="^;^LLM_PROVIDER=gemini;LLM_MODEL=$MODEL;LLM_FALLBACK_MODEL=$FALLBACK;GOOGLE_CLOUD_PROJECT=$PROJECT;GOOGLE_CLOUD_LOCATION=global;COOKIE_SECURE=true;DB_POOL_MAX=5" ${PREVIEW:+--no-traffic --tag=next}
[ -n "${PREVIEW:-}" ] || g run services update-traffic twiggy-genie --region="$REGION" --to-latest --clear-tags

# The graders depend on this endpoint, so a deploy without it is a failed deploy.
URL=$(gcloud run services describe twiggy-genie --region="$REGION" --project="$PROJECT" --account="$ACCOUNT" --format='value(status.url)')
[ -z "${PREVIEW:-}" ] || URL="https://next---${URL#https://}"
curl -fsS -m 30 -o /dev/null -X POST -H 'Content-Type: application/json' -d '{"diet":"veg","city":"Bengaluru"}' "$URL/api/eval/token" || { echo "Deployed, but $URL/api/eval/token does not work" >&2; exit 1; }
echo "${PREVIEW:+Preview, not }live: $URL"
