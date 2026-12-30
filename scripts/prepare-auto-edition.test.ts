import { describe, expect, it } from "bun:test";
import { validateEdition } from "@aaj-bas/domain";
import { validEdition } from "../packages/test-fixtures/src/index";
import { autoEditionWindow, isEligibleFeedItem } from "./auto-edition-window";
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

describe("automatic edition dates and diagnostics", () => {
  const cron = "30 0 * * *";
  const delayed = new Date("2026-12-15T19:46:48Z");

  it("keeps the intended India date when the run arrives after midnight", () => {
    const window = autoEditionWindow(delayed, {
      cron,
      createdAt: "2026-12-15T19:46:00Z",
    });
    expect(window.date).toBe("2026-12-15");
    expect(new Date(window.latest).toISOString()).toBe(
      "2026-12-15T18:29:59.999Z",
    );
    expect(delayed.getTime() - window.earliest).toBe(48 * 60 * 60 * 1000);
    expect(autoEditionWindow(delayed).date).toBe("2026-12-16");
  });

  it("uses the cron occurrence and original creation time, even after queuing", () => {
    const nextMorning = new Date("2026-12-16T04:00:00Z");
    expect(
      autoEditionWindow(nextMorning, {
        cron,
        createdAt: "2026-12-15T19:46:00Z",
      }).date,
    ).toBe("2026-12-15");
    expect(
      autoEditionWindow(nextMorning, {
        cron,
        createdAt: "2026-12-16T00:30:00Z",
      }).date,
    ).toBe("2026-12-16");
    expect(
      autoEditionWindow(nextMorning, {
        cron: "47 3 * * *",
        createdAt: "2026-12-16T03:47:00Z",
      }).date,
    ).toBe("2026-12-16");
    expect(() =>
      autoEditionWindow(nextMorning, {
        cron,
        createdAt: "2026-12-14T00:30:00Z",
      }),
    ).toThrow(/older than yesterday/);
    expect(() =>
      autoEditionWindow(nextMorning, {
        cron,
        createdAt: "",
      }),
    ).toThrow(/invalid scheduled-run metadata/);
  });

  it("keeps all workflow cron slots aligned with the India date resolver", async () => {
    const workflow = await Bun.file(
      new URL("../.github/workflows/auto-edition.yml", import.meta.url)
        .pathname,
    ).text();
    const crons = [...workflow.matchAll(/^\s*- cron: "([^"]+)"/gm)].map(
      (match) => match[1],
    );
    expect(crons).toEqual(["30 0 * * *", "47 3 * * *", "23 8 * * *"]);
    for (const slot of crons) {
      if (!slot) throw new Error("Missing cron");
      const window = autoEditionWindow(new Date("2026-12-30T14:21:00Z"), {
        cron: slot,
        createdAt: "2026-12-30T14:20:00Z",
      });
      expect(window.date).toBe("2026-12-30");
      expect(new Date(window.latest).toISOString()).toBe(
        "2026-12-30T14:21:00.000Z",
      );
    }
  });

  it("keeps a late third retry on its original date and preserves freshness", () => {
    const slot = {
      cron: "23 8 * * *",
      createdAt: "2026-12-30T14:20:00Z",
    };
    const queued = new Date("2026-12-31T09:00:00Z");
    const window = autoEditionWindow(queued, slot);
    expect(window.date).toBe("2026-12-30");
    expect(new Date(window.latest).toISOString()).toBe(
      "2026-12-30T18:29:59.999Z",
    );
    expect(queued.getTime() - window.earliest).toBe(48 * 60 * 60 * 1000);
    expect(
      isEligibleFeedItem(
        { publishedAt: "2026-12-30T18:00:00Z", updatedAt: null },
        window,
      ),
    ).toBe(true);
    expect(
      isEligibleFeedItem(
        { publishedAt: "2026-12-30T18:31:00Z", updatedAt: null },
        window,
      ),
    ).toBe(false);
    expect(
      isEligibleFeedItem(
        { publishedAt: "2026-12-29T08:59:59Z", updatedAt: null },
        window,
      ),
    ).toBe(false);
    expect(() =>
      autoEditionWindow(new Date("2027-01-01T00:00:00Z"), slot),
    ).toThrow(/older than yesterday/);
  });

  it("does not reuse source text updated after the selected edition cutoff", () => {
    const window = autoEditionWindow(delayed, {
      cron,
      createdAt: "2026-12-15T19:46:00Z",
    });
    const item = { publishedAt: "2026-12-15T15:00:00Z", updatedAt: null };
    expect(isEligibleFeedItem(item, window)).toBe(true);
    expect(
      isEligibleFeedItem(
        { ...item, updatedAt: "2026-12-15T19:00:00Z" },
        window,
      ),
    ).toBe(false);
    expect(
      isEligibleFeedItem(
        { ...item, publishedAt: "2026-12-13T17:00:00Z" },
        window,
      ),
    ).toBe(false);
  });

  it("reports blocking rule IDs and inventory rather than publishing an undersupplied draft", () => {
    const draft = evidence();
    const validation = validateEdition({
      file: "content/drafts/2026-08-31.json",
      text: JSON.stringify({ ...draft.edition, coreStoryIds: [] }),
    });
    expect(() =>
      prepareAutoEdition(
        {
          ...draft,
          editionValidation: validation,
          diagnostics: {
            totalNormalizedItems: 3,
            totalClusters: 3,
            coreStoriesCount: 3,
            poolStoriesCount: 0,
            distinctPublishersCount: 3,
            eligiblePrimaryPublishersCount: 3,
          },
        },
        now,
      ),
    ).toThrow(
      /edition\/schema.*eligible items=3.*core=3.*eligible primary publishers=3.*cited publishers=3.*schema paths=coreStoryIds/,
    );
  });
});
