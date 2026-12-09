/** Prepare a dated production candidate without using AI or a write token. */
import {
  editorialDateInIndia,
  parseDailyDraftPrArgs,
  validateEdition,
} from "@aaj-bas/domain";
import { type Edition, editionSchema } from "@aaj-bas/schemas";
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
  readonly factualReport: Pick<PipelineResult["factualReport"], "passed">;
  readonly editionValidation: Pick<
    PipelineResult["editionValidation"],
    "publishable"
  >;
}

export function prepareAutoEdition(
  evidence: DraftEvidence,
  now: Date,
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
    throw new Error(
      "Refusing publication: live ingestion or edition validation did not pass.",
    );
  }
  if (
    edition.date !== editorialDateInIndia(now) ||
    edition.status !== "draft" ||
    edition.editionVersion !== 1 ||
    edition.correctionNotes.length !== 0
  ) {
    throw new Error(
      "Only a new draft for the current editorial date can be published automatically.",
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
  const cutoff = now.getTime() - 48 * 60 * 60 * 1000;
  const sources = new Map(edition.sources.map((source) => [source.id, source]));
  for (const id of edition.coreStoryIds) {
    const story = edition.stories.find((item) => item.id === id);
    const lead = story ? sources.get(story.sourceIds[0] ?? "") : undefined;
    const publishedAt = lead ? Date.parse(lead.publishedAt) : Number.NaN;
    if (!(publishedAt >= cutoff && publishedAt <= now.getTime())) {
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
  const now = new Date();
  const date = editorialDateInIndia(now);
  const outPath = process.argv[2];
  if (!outPath || process.argv.length !== 3) {
    throw new Error(
      "Usage: bun scripts/prepare-auto-edition.ts <candidate-output>",
    );
  }
  const options = parseDailyDraftPrArgs(["--date", date, "--dry-run"]);
  const outcome = await runDailyDraftWorkflow(options, {
    earliest: now.getTime() - 48 * 60 * 60 * 1000,
    latest: now.getTime(),
  });
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    const file = Bun.file(summaryPath);
    const previous = (await file.exists()) ? await file.text() : "";
    await Bun.write(
      summaryPath,
      `${previous}\n${outcome.result.summaryMarkdown}\n`,
    );
  }
  const candidate = prepareAutoEdition(outcome.result, now);
  await Bun.write(outPath, `${JSON.stringify(candidate, null, 2)}\n`);
  console.log(`Validated automated edition for ${date}.`);
}

if ((import.meta as ImportMeta & { main?: boolean }).main) {
  await main();
}
