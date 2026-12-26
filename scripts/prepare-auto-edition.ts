/** Prepare a dated production candidate without using AI or a write token. */
import { parseDailyDraftPrArgs, validateEdition } from "@aaj-bas/domain";
import { type Edition, editionSchema } from "@aaj-bas/schemas";
import { autoEditionContext, autoEditionWindow } from "./auto-edition-window";
import { runDailyDraftWorkflow } from "./open-daily-draft-pr";

type PipelineResult = Awaited<
  ReturnType<typeof runDailyDraftWorkflow>
>["result"];
interface DraftEvidence
  extends Pick<
    PipelineResult,
    "edition" | "hasBlockingIssues" | "isPublishable"
  > {
  readonly ingestionDiagnostics?:
    | Pick<
        NonNullable<PipelineResult["ingestionDiagnostics"]>,
        "fixtureMode" | "successfulSources"
      >
    | undefined;
  readonly factualReport: Pick<PipelineResult["factualReport"], "passed"> &
    Partial<Pick<PipelineResult["factualReport"], "stories">>;
  readonly editionValidation: Pick<
    PipelineResult["editionValidation"],
    "publishable"
  > &
    Partial<Pick<PipelineResult["editionValidation"], "findings">>;
  readonly diagnostics?: Pick<
    PipelineResult["diagnostics"],
    | "totalNormalizedItems"
    | "totalClusters"
    | "coreStoriesCount"
    | "poolStoriesCount"
    | "distinctPublishersCount"
    | "eligiblePrimaryPublishersCount"
  >;
}

export function prepareAutoEdition(
  evidence: DraftEvidence,
  now: Date,
  window = autoEditionWindow(now),
): Edition {
  const { edition, ingestionDiagnostics } = evidence;
  if (
    evidence.hasBlockingIssues ||
    !evidence.factualReport.passed ||
    !evidence.editionValidation.publishable ||
    !evidence.isPublishable ||
    !ingestionDiagnostics ||
    ingestionDiagnostics.fixtureMode ||
    ingestionDiagnostics.successfulSources === 0
  ) {
    const rules = new Set([
      ...(evidence.editionValidation.findings ?? [])
        .filter((finding) => finding.severity === "blocking")
        .map((finding) => finding.ruleId),
      ...(evidence.factualReport.stories ?? [])
        .flatMap((story) => story.findings)
        .filter((finding) => finding.severity === "blocking")
        .map((finding) => finding.ruleId),
    ]);
    // Log schema field paths, not publisher text, feed contents or messages.
    const schemaPaths = [
      ...new Set(
        (evidence.editionValidation.findings ?? [])
          .filter(
            (finding) =>
              finding.severity === "blocking" &&
              finding.ruleId === "edition/schema",
          )
          .map((finding) => finding.path)
          .filter(
            (path): path is string =>
              typeof path === "string" &&
              /^[A-Za-z][A-Za-z0-9._[\]-]{0,79}$/.test(path),
          ),
      ),
    ]
      .sort()
      .slice(0, 8);
    const d = evidence.diagnostics;
    throw new Error(
      `Refusing publication for ${window.date}: ${rules.size ? [...rules].sort().join(", ") : "no blocking rule ID reported"}; ` +
        `live sources=${ingestionDiagnostics?.successfulSources ?? 0}, fixture=${ingestionDiagnostics?.fixtureMode ?? "unknown"}, factual passed=${evidence.factualReport.passed}, edition publishable=${evidence.editionValidation.publishable}` +
        (d
          ? `; eligible items=${d.totalNormalizedItems}, clusters=${d.totalClusters}, core=${d.coreStoriesCount}, pool=${d.poolStoriesCount}, eligible primary publishers=${d.eligiblePrimaryPublishersCount}, cited publishers=${d.distinctPublishersCount}`
          : "") +
        (schemaPaths.length
          ? `; schema paths=${schemaPaths.join(", ")}.`
          : "."),
    );
  }
  if (
    edition.date !== window.date ||
    edition.status !== "draft" ||
    edition.editionVersion !== 1 ||
    edition.correctionNotes.length !== 0
  ) {
    throw new Error(
      "Only a new draft for the selected editorial date can be published automatically.",
    );
  }
  if (
    edition.stories.some(
      (story) => story.generatedBy !== undefined || story.reviewed,
    )
  ) {
    throw new Error(
      "Automatic publication only accepts deterministic, unreviewed source material.",
    );
  }
  const sources = new Map(edition.sources.map((source) => [source.id, source]));
  for (const id of edition.coreStoryIds) {
    const story = edition.stories.find((item) => item.id === id);
    const lead = story ? sources.get(story.sourceIds[0] ?? "") : undefined;
    const publishedAt = lead ? Date.parse(lead.publishedAt) : Number.NaN;
    if (!(publishedAt >= window.earliest && publishedAt <= window.latest)) {
      throw new Error(
        `Core story ${id} has no current lead source within 48 hours.`,
      );
    }
  }

  const timestamp = now.toISOString();
  const candidate = editionSchema.parse({
    ...edition,
    status: "published",
    reviewMode: "automated",
    publishedAt: timestamp,
    updatedAt: timestamp,
    stories: edition.stories.map((story) => ({
      ...story,
      generatedBy: "deterministic-fallback",
      reviewed: false,
    })),
  });
  const text = JSON.stringify(candidate);
  const validation = validateEdition({
    file: `content/editions/${candidate.date}.json`,
    text,
  });
  if (!validation.publishable) {
    const rules = [
      ...new Set(
        validation.findings
          .filter(
            (finding) =>
              finding.severity === "blocking" ||
              finding.ruleId === "url/sample-data-hosts",
          )
          .map((finding) => finding.ruleId),
      ),
    ].join(", ");
    throw new Error(
      `The promoted edition failed production validation: ${rules}.`,
    );
  }
  return candidate;
}

async function main() {
  const { now, window } = autoEditionContext();
  const { date } = window;
  if (process.argv.length === 3 && process.argv[2] === "--date") {
    console.log(date);
    return;
  }
  const outPath = process.argv[2];
  if (!outPath || process.argv.length !== 3) {
    throw new Error(
      "Usage: bun scripts/prepare-auto-edition.ts <candidate-output>",
    );
  }
  const options = parseDailyDraftPrArgs(["--date", date, "--dry-run"]);
  if (outPath.split("/").at(-1) !== `${date}.json`) {
    throw new Error(
      `Candidate filename must match the selected date: ${date}.json.`,
    );
  }
  const outcome = await runDailyDraftWorkflow(options, window);
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    await Bun.write(summaryPath, outcome.result.summaryMarkdown);
  }
  const candidate = prepareAutoEdition(outcome.result, now, window);
  await Bun.write(outPath, `${JSON.stringify(candidate, null, 2)}\n`);
  console.log(`Validated automated edition for ${date}.`);
}

if ((import.meta as ImportMeta & { main?: boolean }).main) {
  await main();
}
