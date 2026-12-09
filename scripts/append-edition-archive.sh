#!/usr/bin/env bash
# Append only validated content and never write to the application branch.
set -euo pipefail
[[ "$EDITION_DATE" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]]
target="content/editions/$EDITION_DATE.json"
archive_ref=refs/heads/edition-archive
if [[ -f "$target" ]]; then
  echo "Edition already exists in develop; leave it unchanged."
  exit 0
fi
if git ls-remote --exit-code origin "$archive_ref" >/dev/null; then
  git fetch --depth=1 origin "$archive_ref"
  base=$(git rev-parse FETCH_HEAD)
else
  status=$?
  if [[ "$status" != 2 ]]; then exit "$status"; fi
  base=$(git rev-parse HEAD)
fi
checkout=$PWD
git worktree add --detach "$RUNNER_TEMP/edition-archive" "$base"
cd "$RUNNER_TEMP/edition-archive"
if [[ -f "$target" ]]; then
  echo "Edition already exists in the archive; leave it unchanged."
  exit 0
fi
[[ "$NEW_EDITION" == true ]]
cp "$RUNNER_TEMP/edition/$EDITION_DATE.json" "$target"
git add -- "$target"
git -c user.name='github-actions[bot]' -c user.email='41898282+github-actions[bot]@users.noreply.github.com' \
  commit -m "content: archive automatic edition $EDITION_DATE"
git -C "$checkout" push origin "$(git rev-parse HEAD):$archive_ref"
