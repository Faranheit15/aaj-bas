import type { StoryCluster } from "../clustering";
import { cleanTitle } from "../deduplication";
import type { SourceRegion } from "../source-registry";

// Generic institutions (parliament, congress, courts) exist worldwide.
// Do not use them as geographic evidence without a known India source.
const INDIA_HEADLINE_CONTEXT =
  /\b(?:india|indian|delhi|mumbai|bengaluru|bangalore|chennai|kolkata|hyderabad|pune|ahmedabad|rbi|isro|sebi|lok\s+sabha|rajya\s+sabha|modi|rupee|sensex|nifty|bjp|maharashtra|karnataka|tamil\s+nadu|kerala|gujarat|uttar\s+pradesh|bihar|rajasthan|ladakh|assam|odisha)\b/i;

// An India-region feed can also discuss other countries. Explicit foreign
// headline context must not turn into India solely because of its publisher.
export function hasForeignHeadlineContext(cluster: StoryCluster): boolean {
  const title = cleanTitle(cluster.representativeTitle);
  return (
    /(?:\b(?:US|UK|EU)\b|\b(?:U\.S\.|U\.K\.)(?!\w))/.test(title) ||
    /\b(?:united states|united kingdom|britain|british|england|sweden|european parliament|european commission|china|russia|ukraine)\b/i.test(
      title,
    )
  );
}

export function hasIndiaHeadlineContext(cluster: StoryCluster): boolean {
  return INDIA_HEADLINE_CONTEXT.test(cleanTitle(cluster.representativeTitle));
}

export function hasIndiaContext(
  cluster: StoryCluster,
  getSourceRegion?: (sourceId: string) => SourceRegion | undefined,
): boolean {
  return (
    hasIndiaHeadlineContext(cluster) ||
    (getSourceRegion?.(cluster.primaryItem.sourceId) === "india" &&
      !hasForeignHeadlineContext(cluster))
  );
}
