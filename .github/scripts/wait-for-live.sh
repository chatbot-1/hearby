#!/usr/bin/env bash
# Waits until a live site runs the latest change to one folder, then succeeds. Fails after a time limit.
#
#   wait-for-live.sh <name> <url returning JSON with "commit"> <folder> [minutes]
#
# Render (API) and Cloudflare (website) deploy main on their own; this only watches. The site counts as live
# when it reports the folder's latest commit, or a newer commit that includes it (a later push won the race).
set -euo pipefail

name=$1
url=$2
folder=$3
minutes=${4:-20}

want=$(git log -1 --format=%H "${GITHUB_SHA:-HEAD}" -- "$folder")
if [ -z "$want" ]; then
  echo "::error::No commit has changed $folder/ yet."
  exit 1
fi
echo "Waiting for $name to run ${want:0:7} (the latest change to $folder/): $(git log -1 --format=%s "$want")"

deadline=$(($(date +%s) + minutes * 60))
while :; do
  # A cache-busting query keeps every check fresh. Anything that isn't JSON with a commit counts as "not yet".
  live=$(curl -fsS --max-time 30 "$url?check=$(date +%s)" 2>/dev/null | jq -r '.commit // empty' 2>/dev/null || true)

  if [ -n "$live" ]; then
    if [ "$live" = "$want" ]; then
      echo "✅ $name is live with ${want:0:7}."
      exit 0
    fi
    # The live commit may be newer than this checkout: fetch it before comparing
    git cat-file -e "$live^{commit}" 2>/dev/null || git fetch -q origin main 2>/dev/null || true
    if git cat-file -e "$live^{commit}" 2>/dev/null && git merge-base --is-ancestor "$want" "$live"; then
      echo "✅ $name is live with ${live:0:7}, which includes ${want:0:7}."
      exit 0
    fi
    echo "   $name still runs ${live:0:7}."
  else
    echo "   $name hasn't reported a commit yet (building, or waking up)."
  fi

  if [ "$(date +%s)" -ge "$deadline" ]; then
    echo "::error::$name didn't go live with ${want:0:7} within $minutes minutes. Open the $name dashboard to see if the build failed."
    exit 1
  fi
  sleep 20
done
