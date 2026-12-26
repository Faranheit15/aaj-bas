import { describe, expect, it } from "vitest";
import type { StoryCluster } from "../clustering";
import { sourceRegistrySchema } from "../source-registry";
import { calculateIndiaRelevanceScore } from "./features";
import { hasIndiaContext } from "./india-context";
import { classifyStoryTopic } from "./topic";

describe("Deterministic topic classification", () => {
  function makeCluster(title: string, description = ""): StoryCluster {
    return {
      id: "test-c",
      primaryItem: {
        sourceId: "source-1",
        guid: "g-1",
        title,
        description,
        url: "https://example.com",
        publishedAt: null,
        updatedAt: null,
        contentHash: "hash-1",
      },
      items: [
        {
          sourceId: "source-1",
          guid: "g-1",
          title,
          description,
          url: "https://example.com",
          publishedAt: null,
          updatedAt: null,
          contentHash: "hash-1",
        },
      ],
      sourceCount: 1,
      sources: ["source-1"],
      representativeTitle: title,
      cleanedTitle: title,
      confidenceScore: 1.0,
      mergeReasons: [],
      firstPublishedAt: null,
      lastPublishedAt: null,
    };
  }

  it("classifies business and economy stories", () => {
    expect(
      classifyStoryTopic(
        makeCluster("Sensex drops 800 points as inflation rises"),
      ),
    ).toBe("business-economy");
  });

  it("classifies science, health and climate stories", () => {
    expect(
      classifyStoryTopic(
        makeCluster("ISRO launches navigation satellite into orbit"),
      ),
    ).toBe("science-health-climate");
  });

  it("classifies technology and AI stories", () => {
    expect(
      classifyStoryTopic(
        makeCluster("OpenAI releases new semiconductor AI computing model"),
      ),
    ).toBe("technology-ai");
  });

  it("classifies sports stories", () => {
    expect(
      classifyStoryTopic(
        makeCluster(
          "India defeats Australia in cricket test match at Melbourne",
        ),
      ),
    ).toBe("sports");
  });

  it("classifies culture and entertainment stories", () => {
    expect(
      classifyStoryTopic(
        makeCluster("Bollywood actor wins best artist award at film festival"),
      ),
    ).toBe("culture-entertainment");
  });

  it("classifies policy and geopolitics stories", () => {
    expect(
      classifyStoryTopic(
        makeCluster("Global leaders sign bilateral treaty at BRICS summit"),
      ),
    ).toBe("policy-geopolitics");
  });

  it("classifies national Indian governance stories", () => {
    expect(
      classifyStoryTopic(
        makeCluster("Parliament passes digital governance bill in Lok Sabha"),
      ),
    ).toBe("india");
  });

  // Regression fixtures: false India labels in the Dec 22–23 editions.
  it.each([
    [
      "Statement by the Commission on the adoption by the US Congress of the MATCH Act",
      "world",
    ],
    ["Sweden: information for victims of rape and sexual assault", "world"],
    [
      "Decision: Coastal access: Section 52 notice for Silverdale to Cleveleys",
      "world",
    ],
    [
      "Independent report: Vaccination of poultry against highly pathogenic avian influenza (HPAI): taskforce update 2026",
      "science-health-climate",
    ],
    [
      "Notice: UK ETS allocation table for operators of installations",
      "science-health-climate",
    ],
    [
      "Guidance: UK ETS: Activity level report template",
      "science-health-climate",
    ],
    [
      "Submit tuberculosis (TB) test results using Sam",
      "science-health-climate",
    ],
    ["US Supreme Court issues new ruling", "world"],
    ["European Parliament passes Digital Services Act", "world"],
  ])("does not mislabel foreign coverage: %s", (title, expected) => {
    const cluster = makeCluster(title);
    expect(classifyStoryTopic(cluster, undefined, () => "world")).toBe(
      expected,
    );
    expect(hasIndiaContext(cluster, () => "world")).toBe(false);
    expect(calculateIndiaRelevanceScore(cluster, () => "world")).toBe(0.35);
  });

  it("recognizes Indian and bilateral coverage from a foreign publisher", () => {
    const domestic = makeCluster("India Cabinet passes new Bill");
    expect(classifyStoryTopic(domestic, undefined, () => "world")).toBe(
      "india",
    );
    expect(hasIndiaContext(domestic, () => "world")).toBe(true);
    const bilateral = makeCluster("EU-India bilateral trade treaty signed");
    expect(classifyStoryTopic(bilateral, undefined, () => "world")).toBe(
      "policy-geopolitics",
    );
    expect(hasIndiaContext(bilateral, () => "world")).toBe(true);
    expect(
      calculateIndiaRelevanceScore(bilateral, () => "world"),
    ).toBeGreaterThan(0.35);
  });

  it("uses reviewed India source context without mistaking generic governance for India", () => {
    const cluster = makeCluster("Supreme Court issues guidelines");
    expect(classifyStoryTopic(cluster)).toBe("world");
    expect(classifyStoryTopic(cluster, undefined, () => "india")).toBe("india");
    expect(calculateIndiaRelevanceScore(cluster)).toBe(0.35);
    const foreign = makeCluster("US Supreme Court issues guidelines");
    expect(classifyStoryTopic(foreign, undefined, () => "india")).toBe("world");
    expect(hasIndiaContext(foreign, () => "india")).toBe(false);
    expect(calculateIndiaRelevanceScore(foreign, () => "india")).toBe(0.35);
  });

  it("does not classify from a description the registry does not permit", () => {
    const cluster = makeCluster(
      "Government announces a new city measure",
      "The RBI repo rate changed after an inflation decision.",
    );
    const sourceRegistry = sourceRegistrySchema.parse({
      schemaVersion: 1,
      sources: [
        {
          id: "source-1",
          publisher: "Headline Only",
          siteUrl: "https://headline-only.example/",
          feedUrl: "https://headline-only.example/feed.xml",
          sourceType: "publisher",
          region: "india",
          language: "en",
          active: true,
          sample: false,
          termsUrl: "https://headline-only.example/terms",
          termsReviewedOn: "2026-08-22",
          termsReviewedBy: "faran",
          permittedUse:
            "Only the source headline may be reused; descriptions and generated summaries are not permitted.",
          permittedUses: ["headline"],
          attribution: "Headline Only",
        },
      ],
    });

    expect(classifyStoryTopic(cluster)).toBe("business-economy");
    expect(classifyStoryTopic(cluster, sourceRegistry)).toBe("india");
  });
});
