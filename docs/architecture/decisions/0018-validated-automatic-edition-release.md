# ADR-0018: Validated automatic edition release

## Status

Proposed. Supersedes ADR-0016's mandatory per-edition review only for the
deterministic, validated lane described here; enabling the repository variable
records the maintainer's rollout decision.

## Decision

Use the same public GitHub Actions, Bun, versioned JSON and Cloudflare Pages
direct uploads. No new service, model, token, runtime or paid dependency.
At 06:00 IST the default branch can build the current day's edition from
reviewed feeds using only deterministic source text and explicitly mark it as
not human reviewed. The automatic lane never calls Workers AI. The existing
GitHub draft workflow remains available for deterministic, human-reviewed
drafts, including manual dry runs. It does not receive Cloudflare credentials
or opt into Workers AI. Model-generated drafts remain a separate explicit
local CLI option for a maintainer who has approved the provider and cost;
they still require human review and cannot enter the automatic release lane.

Factual support, citations taken from each actual article, source permissions,
freshness, structural/content validation, the production build and smoke tests
must pass. Failed or undersupplied runs do not archive or deploy a candidate.
The last successfully deployed edition stays available. There is no synthetic
backfill of missing days and no relaxation of the story/publisher criteria.

Keep protected `develop` for reviewed code and manual editorial overrides.
The release job appends one validated dated JSON to `edition-archive`, never
rewrites dated files, force pushes, or pushes to `develop`. CI/CD overlays
only dated edition JSON, with a checked-in edition taking precedence for
manual corrections. The automatic workflow calls the same CI/CD workflow
rather than assuming a push by `GITHUB_TOKEN` triggers CI. It deploys only the
reader and smoke-tests the production alias for the exact date. Normal code
deployments include the same archive, so they cannot discard auto editions.

## Rollout, recovery and cost

1. Merge this code through normal check, E2E and code-owner review.
2. On `develop`, dispatch **Automatic Daily Edition** with **dry run** enabled.
   Check the step summary. A dry run produces only a short-lived artifact.
3. To enable unattended publishing, set the Actions repository variable
   `AUTO_PUBLISH_EDITIONS=true`. This disables the old scheduled draft job,
   not its manual trigger. Dispatch with dry run off to verify the production
   release, or wait for the next daily run. Existing Cloudflare credentials and
   the production environment must permit the reader deployment.
4. To pause, unset the variable. To withdraw or correct an automated edition,
   disable automatic publishing during the incident, use a reviewed commit to
   correct/remove the dated file on the archive branch (or override with a
   proper versioned correction in develop), and redeploy known-good content
   through normal CI. Use Cloudflare Pages rollback for an immediate incident;
   correct the archive before the next deployment so it cannot reintroduce the
   withdrawn file. Archive Git history preserves the old bytes.
5. Production smoke failure after an upload is an operational incident, not a
   claim of automatic rollback. Verify the alias, use the existing rollback
   runbook if necessary, and retry only after checking the archived edition.

GitHub Actions and Cloudflare Pages usage still count against their existing
free-tier limits; no new resource or billing setting is required. Current
source diversity might prevent some editions from passing; add only reviewed
sources with adequate editorial permissions rather than lowering the gates.

## Delayed runs and retry

The primary schedule requests 06:00 IST, with retries at 09:17 and 13:53 IST.
The later retry gives reviewed feeds more time to publish when morning inventory
was insufficient. GitHub Actions may delay or drop any trigger. Scheduled runs use the most
recent occurrence of their triggering cron at the workflow run's creation
time, not the runner wall-clock date. GitHub does not expose the original
intended occurrence: a delay spanning an entire cron interval is ambiguous.
A run that starts after midnight can still prepare the prior India date if
it has enough eligible material. It never uses feed entries published or
updated after that date ended, or lead articles older than 48 hours at
preparation. Runs for dates older than yesterday are refused; manual
dispatch still targets today.

When a newer edition exists, the late scheduled run does not replace it.
When the same edition is archived and the live smoke test confirms it is
already served, the retry skips release. If it is archived but not live,
the retry can re-release the validated archive. Blocking rule IDs and
eligible-item, cluster, and story counts appear in the prepare log; the
existing job summary retains details. A thin news day remains a valid
reason not to publish. No retry bypasses editorial validation.
