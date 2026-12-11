#!/usr/bin/env bash
# Replay only the observation when main moves. The derived ledger must be
# calculated and proved against that exact tree on each attempt.
set -euo pipefail
branch=${1:?missing destination branch}
observation=$(git rev-parse HEAD)
for attempt in 1 2 3; do
  git fetch origin "$branch"
  base=$(git rev-parse FETCH_HEAD)
  git switch --detach "$base"
  git cherry-pick "$observation"
  node scripts/build_all_packs.js --refresh-ledger
  git add data/cadence/lastmod_ledger.json
  if ! git diff --cached --quiet; then
    git commit -m "Record page freshness for the search observations"
  fi
  node scripts/build_all_packs.js
  if git push origin "HEAD:$branch"; then
    exit 0
  fi
  git fetch origin "$branch"
  if [ "$(git rev-parse FETCH_HEAD)" = "$base" ]; then
    echo "Refresh push refused while $branch was unchanged" >&2
    exit 1
  fi
  echo "$branch advanced during validation (attempt $attempt)"
done
echo "Refresh push could not converge after three validated builds" >&2
exit 1
