/**
 * Deterministic topic classification for story clusters.
 *
 * Maps story clusters into one of the 8 canonical TopicSlug categories
 * based on headline tokens, item descriptions, and source tags.
 */

import type { TopicSlug } from "@aaj-bas/schemas";
import type { StoryCluster } from "../clustering";
import { cleanTitle, tokenizeTitle } from "../deduplication";
import {
  type SourceRegion,
  type SourceRegistry,
  sourcePermitsUse,
} from "../source-registry";

import { hasIndiaContext } from "./india-context";

const TOPIC_KEYWORDS: Record<TopicSlug, readonly string[]> = {
  "business-economy": [
    "sensex",
    "nifty",
    "market",
    "markets",
    "inflation",
    "gdp",
    "rbi",
    "repo",
    "rate",
    "stocks",
    "shares",
    "bank",
    "banks",
    "banking",
    "fiscal",
    "trade",
    "tax",
    "gst",
    "rupee",
    "startup",
    "investment",
    "profit",
    "revenue",
    "economy",
    "economic",
    "bse",
    "nse",
    "gold",
    "crude",
    "sebi",
  ],
  "science-health-climate": [
    "isro",
    "space",
    "satellite",
    "nasa",
    "health",
    "disease",
    "vaccine",
    "vaccination",
    "influenza",
    "tuberculosis",
    "uk ets",
    "emissions",
    "hospital",
    "medical",
    "virus",
    "climate",
    "weather",
    "cyclone",
    "monsoon",
    "pollution",
    "emission",
    "species",
    "environment",
    "cancer",
    "aiims",
    "research",
    "scientists",
    "drdo",
  ],
  "technology-ai": [
    "ai",
    "software",
    "chip",
    "chips",
    "semiconductor",
    "cyber",
    "hacker",
    "google",
    "microsoft",
    "apple",
    "openai",
    "tech",
    "technology",
    "smartphone",
    "app",
    "telecom",
    "5g",
    "computing",
    "robotics",
    "meta",
  ],
  sports: [
    "cricket",
    "test match",
    "bcci",
    "ipl",
    "football",
    "fifa",
    "olympics",
    "badminton",
    "tennis",
    "hockey",
    "chess",
    "medal",
    "tournament",
    "championship",
    "wrestler",
    "wrestling",
    "goal",
  ],
  "culture-entertainment": [
    "film",
    "movie",
    "cinema",
    "actor",
    "actress",
    "bollywood",
    "hollywood",
    "music",
    "artist",
    "art",
    "museum",
    "festival",
    "dance",
    "theatre",
    "book",
    "literature",
    "award",
    "awards",
    "oscar",
    "ott",
  ],
  "policy-geopolitics": [
    "summit",
    "treaty",
    "diplomacy",
    "bilateral",
    "foreign",
    "embassy",
    "sanctions",
    "nato",
    "geopolitics",
    "war",
    "conflict",
    "border",
    "security",
    "pact",
    "accord",
    "g20",
    "brics",
  ],
  india: [
    "india",
    "indian",
    "parliament",
    "lok sabha",
    "rajya sabha",
    "supreme court",
    "high court",
    "cabinet",
    "bjp",
    "congress",
    "election",
    "delhi",
    "mumbai",
    "police",
    "cm",
    "governor",
    "bill",
    "act",
    "scheme",
    "modi",
  ],
  world: [
    "global",
    "international",
    "un",
    "china",
    "russia",
    "ukraine",
    "europe",
    "asia",
    "president",
  ],
};

export function classifyStoryTopic(
  cluster: StoryCluster,
  sourceRegistry?: SourceRegistry,
  getSourceRegion?: (sourceId: string) => SourceRegion | undefined,
): TopicSlug {
  const titleTokens = tokenizeTitle(cluster.representativeTitle);
  const indiaContext = hasIndiaContext(
    cluster,
    getSourceRegion ??
      ((id) =>
        sourceRegistry?.sources.find((source) => source.id === id)?.region),
  );

  // Tokenize descriptions as additional context
  const descriptionText = cluster.items
    .filter((item) =>
      sourcePermitsUse(item.sourceId, "supplied-description", sourceRegistry),
    )
    .map((i) => i.description)
    .filter(Boolean)
    .join(" ");
  const descTokens = tokenizeTitle(descriptionText);

  let bestTopic: TopicSlug = indiaContext ? "india" : "world";
  let maxScore = -1;

  // Evaluate each topic
  for (const [topic, keywords] of Object.entries(TOPIC_KEYWORDS) as [
    TopicSlug,
    readonly string[],
  ][]) {
    if (topic === "india" && !indiaContext) continue;
    // US is a country code here, not the pronoun stripped by the shared tokenizer.
    let score =
      topic === "world" &&
      /(?:\bUS\b|\bU\.S\.(?!\w))/.test(cleanTitle(cluster.representativeTitle))
        ? 3
        : 0;
    for (const kw of keywords) {
      if (titleTokens.unigrams.has(kw) || titleTokens.bigrams.has(kw)) {
        score += 3;
      } else if (descTokens.unigrams.has(kw) || descTokens.bigrams.has(kw)) {
        score += 1;
      }
    }

    if (score > maxScore) {
      maxScore = score;
      bestTopic = topic;
    }
  }

  // Only default to national coverage when there is India context.
  if (maxScore <= 0) {
    return indiaContext ? "india" : "world";
  }

  return bestTopic;
}
