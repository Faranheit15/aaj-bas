#!/usr/bin/env bash
# Import only versioned edition JSON, never code, from the release archive.
set -euo pipefail
archive_ref=refs/heads/edition-archive
if git ls-remote --exit-code origin "$archive_ref" >/dev/null; then
  git fetch --depth=1 origin "$archive_ref"
else
  status=$?
  if [[ "$status" == 2 ]]; then
    echo 'No automated archive exists yet.'
    exit 0
  fi
  exit "$status"
fi
archive_commit=$(git rev-parse FETCH_HEAD)
mkdir -p content/editions
git ls-tree -r --name-only -z "$archive_commit" -- content/editions |
  while IFS= read -r -d '' path; do
    if [[ ! "$path" =~ ^content/editions/[0-9]{4}-[0-9]{2}-[0-9]{2}\.json$ ]]; then
      continue
    fi
    # A checked-in manual edition/correction remains authoritative.
    if [[ -e "$path" ]]; then
      continue
    fi
    git cat-file blob "$archive_commit:$path" > "$path"
  done
