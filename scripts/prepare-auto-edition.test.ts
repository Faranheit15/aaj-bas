import { describe, expect, it } from "bun:test";
import { validateEdition } from "@aaj-bas/domain";
import { validEdition } from "../packages/test-fixtures/src/index";
import { prepareAutoEdition } from "./prepare-auto-edition";

const now = new Date("2026-08-31T06:00:00Z");
function evidence(): Parameters<typeof prepareAutoEdition>[0] {
  const fixture = validEdition();
  const edition = {
    ...fixture,
    date: "2026-08-31",
    status: "draft" as const,
    estimatedMinutes: 2,
    publishedAt: "2026-08-31T05:00:00Z",
    updatedAt: "2026-08-31T05:00:00Z",
    sources: fixture.sources.map((source, index) => ({
      ...source,
      publishedAt: "2026-08-31T01:00:00Z",
      url: `https://news-publisher-${index}.org/article`,
    })),
    stories: fixture.stories.map(({ generatedBy: _generatedBy, ...story }) => ({
      ...story,
      firstPublishedAt: "2026-08-31T02:00:00Z",
      updatedAt: "2026-08-31T05:00:00Z",
      reviewed: false,
    })),
  };
  const validation = validateEdition({
    file: "content/drafts/2026-08-31.json",
    text: JSON.stringify(edition),
  });
  return {
    edition,
    ingestionDiagnostics: {
      fixtureMode: false,
      successfulSources: 8,
    },
    hasBlockingIssues: false,
    isPublishable: true,
    factualReport: { passed: true },
    editionValidation: validation,
  };
}

describe("automatic edition release", () => {
  it("promotes a fresh validated edition without claiming human review", () => {
    const candidate = prepareAutoEdition(evidence(), now);
    expect(candidate.status).toBe("published");
    expect(candidate.reviewMode).toBe("automated");
    expect(candidate.stories.every((story) => !story.reviewed)).toBe(true);
    expect(
      candidate.stories.every(
        (story) => story.generatedBy === "deterministic-fallback",
      ),
    ).toBe(true);
  });

  it("fails closed on factual blockers, fixture mode, and stale or wrong-date editions", () => {
    const draft = evidence();
    expect(() =>
      prepareAutoEdition(
        { ...draft, factualReport: { ...draft.factualReport, passed: false } },
        now,
      ),
    ).toThrow();
    expect(() =>
      prepareAutoEdition(
        {
          ...draft,
          ingestionDiagnostics: draft.ingestionDiagnostics && {
            ...draft.ingestionDiagnostics,
            fixtureMode: true,
          },
        },
        now,
      ),
    ).toThrow();
    expect(() =>
      prepareAutoEdition(draft, new Date("2026-09-01T06:00:00Z")),
    ).toThrow();
    expect(() =>
      prepareAutoEdition(
        {
          ...draft,
          edition: {
            ...draft.edition,
            sources: draft.edition.sources.map((source) => ({
              ...source,
              publishedAt: "2026-08-27T01:00:00Z",
            })),
          },
        },
        now,
      ),
    ).toThrow(/no current lead source/);
  });

  it("rejects model output and does not trust a precomputed validation flag", () => {
    const draft = evidence();
    expect(() =>
      prepareAutoEdition(
        {
          ...draft,
          edition: {
            ...draft.edition,
            stories: draft.edition.stories.map((story) => ({
              ...story,
              generatedBy: "unapproved-model",
            })),
          },
        },
        now,
      ),
    ).toThrow(/deterministic/);
    expect(() =>
      prepareAutoEdition(
        {
          ...draft,
          edition: {
            ...draft.edition,
            coreStoryIds: draft.edition.coreStoryIds.slice(1),
          },
        },
        now,
      ),
    ).toThrow();
  });

  it("can write a positive fixture for a local build-to-reader integration test", async () => {
    const output = process.env.AAJ_TEST_CANDIDATE_PATH;
    if (output) {
      const candidate = prepareAutoEdition(evidence(), now);
      await Bun.write(output, `${JSON.stringify(candidate, null, 2)}\n`);
    }
  });
});
