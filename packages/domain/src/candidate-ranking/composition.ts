/**
 * Constraint satisfaction engine for Core edition selection and Topic Pool routing.
 *
 * Enforces hard diversity constraints:
 * - Exactly CORE_STORY_COUNT (8) core stories when sufficient candidates exist.
 * - Maximum MAX_CORE_STORIES_PER_TOPIC (3) per topic in Core.
 * - Maximum MAX_CORE_STORIES_PER_PRIMARY_PUBLISHER (2) per publisher in Core.
 * - Partitions unselected candidates into interest topic pools.
 */

import {
  INTEREST_SLUGS,
  type InterestSlug,
  type TopicSlug,
} from "@aaj-bas/schemas";
import { MIN_DISTINCT_PUBLISHERS } from "../editorial-diversity";
import { hasIndiaContext } from "./india-context";
import {
  type CandidateRankingResult,
  RANKING_DEFAULTS,
  type RankedStoryCandidate,
  type RankingOptions,
} from "./types";

const VALID_INTERESTS = new Set<string>(INTEREST_SLUGS);

function isInterestSlug(slug: string): slug is InterestSlug {
  return VALID_INTERESTS.has(slug);
}

export function composeEditionCandidates(
  scoredCandidates: readonly RankedStoryCandidate[],
  options?: RankingOptions,
): CandidateRankingResult {
  const coreStoryCount =
    options?.coreStoryCount ?? RANKING_DEFAULTS.coreStoryCount;
  const maxCoreStoriesPerTopic =
    options?.maxCoreStoriesPerTopic ?? RANKING_DEFAULTS.maxCoreStoriesPerTopic;
  const maxCoreStoriesPerPrimaryPublisher =
    options?.maxCoreStoriesPerPrimaryPublisher ??
    RANKING_DEFAULTS.maxCoreStoriesPerPrimaryPublisher;
  const maxPoolStoriesPerTopic =
    options?.maxPoolStoriesPerTopic ?? RANKING_DEFAULTS.maxPoolStoriesPerTopic;

  const coreCandidates: RankedStoryCandidate[] = [];
  const topicPools: Partial<Record<InterestSlug, RankedStoryCandidate[]>> = {};
  const allRanked: RankedStoryCandidate[] = [];

  const coreTopicCounts: Partial<Record<TopicSlug, number>> = {};
  const corePublisherCounts = new Map<string, number>();
  const publisherBySource = new Map(
    options?.sourceRegistry?.sources.map((source) => [
      source.id,
      source.publisher,
    ]),
  );

  const publisherOf = (candidate: RankedStoryCandidate) =>
    publisherBySource.get(candidate.primarySourceId) ??
    candidate.primarySourceId;

  // 1. Core Selection Pass (Greedy with hard diversity constraints)
  for (const candidate of scoredCandidates) {
    const currentTopicCount = coreTopicCounts[candidate.topic] ?? 0;
    const publisher = publisherOf(candidate);
    const currentPublisherCount = corePublisherCounts.get(publisher) ?? 0;

    if (coreCandidates.length < coreStoryCount) {
      if (currentTopicCount >= maxCoreStoriesPerTopic) {
        // Exceeded topic cap for core
        const rejectedCandidate: RankedStoryCandidate = {
          ...candidate,
          decision: "rejected",
          decisionReason: {
            code: "topic_cap_exceeded",
            details: `exceeded max ${maxCoreStoriesPerTopic} core stories for topic '${candidate.topic}'`,
          },
        };
        allRanked.push(rejectedCandidate);
      } else if (currentPublisherCount >= maxCoreStoriesPerPrimaryPublisher) {
        // Exceeded publisher cap for core
        const rejectedCandidate: RankedStoryCandidate = {
          ...candidate,
          decision: "rejected",
          decisionReason: {
            code: "publisher_cap_exceeded",
            details: `exceeded max ${maxCoreStoriesPerPrimaryPublisher} core stories for publisher '${candidate.primarySourceId}'`,
          },
        };
        allRanked.push(rejectedCandidate);
      } else {
        // Selected for Core!
        const selectedCandidate: RankedStoryCandidate = {
          ...candidate,
          decision: "selected_core",
          decisionReason: {
            code: "core_selection",
            details: `selected for core edition with composite score ${candidate.compositeScore.toFixed(2)}`,
          },
        };
        coreCandidates.push(selectedCandidate);
        coreTopicCounts[candidate.topic] = currentTopicCount + 1;
        corePublisherCounts.set(publisher, currentPublisherCount + 1);
        allRanked.push(selectedCandidate);
      }
    } else {
      // Core is full, candidate goes to pool evaluation
      const pendingCandidate: RankedStoryCandidate = {
        ...candidate,
        decision: "rejected",
        decisionReason: {
          code: "below_score_threshold",
          details: "core edition quota fulfilled by higher scoring stories",
        },
      };
      allRanked.push(pendingCandidate);
    }
  }

  // Only repair an underfilled core; preserve the ordinary ranked selection
  // whenever it already fills the quota. An augmenting path can exchange
  // selected edges for unselected ones while respecting both diversity caps.
  if (coreCandidates.length < coreStoryCount) {
    const selected = new Set(
      allRanked.flatMap((candidate, i) =>
        candidate.decision === "selected_core" ? [i] : [],
      ),
    );
    const publishers = [...new Set(allRanked.map(publisherOf))];
    const publisherNode = (publisher: string) => `publisher:${publisher}`;
    const topicNode = (topic: TopicSlug) => `topic:${topic}`;
    while (selected.size < coreStoryCount) {
      const publisherCounts = new Map<string, number>();
      const topicCounts = new Map<TopicSlug, number>();
      for (const i of selected) {
        const c = allRanked[i];
        if (!c) continue;
        const pub = publisherOf(c);
        publisherCounts.set(pub, (publisherCounts.get(pub) ?? 0) + 1);
        topicCounts.set(c.topic, (topicCounts.get(c.topic) ?? 0) + 1);
      }
      const queue = publishers
        .filter(
          (pub) =>
            (publisherCounts.get(pub) ?? 0) < maxCoreStoriesPerPrimaryPublisher,
        )
        .map(publisherNode);
      const previous = new Map<string, { from: string; index: number } | null>(
        queue.map((node) => [node, null]),
      );
      let end: string | undefined;
      for (let q = 0; q < queue.length && end === undefined; q += 1) {
        const node = queue[q];
        if (node === undefined) continue;
        // Forward edges in rank order, reverse edges lowest-ranked first.
        const forward = node.startsWith("publisher:");
        for (let offset = 0; offset < allRanked.length; offset += 1) {
          const i = forward ? offset : allRanked.length - offset - 1;
          const c = allRanked[i];
          if (!c) continue;
          const pub = publisherNode(publisherOf(c));
          const topic = topicNode(c.topic);
          if (
            forward
              ? pub !== node || selected.has(i)
              : topic !== node || !selected.has(i)
          )
            continue;
          const next = forward ? topic : pub;
          if (previous.has(next)) continue;
          previous.set(next, { from: node, index: i });
          if (
            forward &&
            (topicCounts.get(c.topic) ?? 0) < maxCoreStoriesPerTopic
          ) {
            end = next;
            break;
          }
          queue.push(next);
        }
      }
      if (end === undefined) break; // No feasible augmentation; fail closed.
      for (let node = end; ; ) {
        const edge = previous.get(node);
        if (!edge) break;
        if (selected.has(edge.index)) selected.delete(edge.index);
        else selected.add(edge.index);
        node = edge.from;
      }
    }
    if (selected.size > coreCandidates.length) {
      coreCandidates.length = 0;
      for (const topic of Object.keys(coreTopicCounts) as TopicSlug[])
        delete coreTopicCounts[topic];
      corePublisherCounts.clear();
      for (let i = 0; i < allRanked.length; i += 1) {
        const c = allRanked[i];
        if (!c) continue;
        if (selected.has(i)) {
          const candidate: RankedStoryCandidate =
            c.decision === "selected_core"
              ? c
              : {
                  ...c,
                  decision: "selected_core",
                  decisionReason: {
                    code: "core_selection",
                    details:
                      "selected to fill the core within the existing topic and publisher caps",
                  },
                };
          allRanked[i] = candidate;
          coreCandidates.push(candidate);
          coreTopicCounts[c.topic] = (coreTopicCounts[c.topic] ?? 0) + 1;
          const pub = publisherOf(c);
          corePublisherCounts.set(pub, (corePublisherCounts.get(pub) ?? 0) + 1);
        } else if (c.decision === "selected_core") {
          allRanked[i] = {
            ...c,
            decision: "rejected",
            decisionReason: {
              code: "below_score_threshold",
              details:
                "core slot reassigned to fill quota without exceeding diversity caps",
            },
          };
        }
      }
    }
  }

  // 2. Topic Pool Partitioning Pass
  for (let i = 0; i < allRanked.length; i += 1) {
    const candidate = allRanked[i];
    if (!candidate || candidate.decision === "selected_core") {
      continue;
    }

    if (isInterestSlug(candidate.topic)) {
      const existingPool = topicPools[candidate.topic] ?? [];
      if (existingPool.length < maxPoolStoriesPerTopic) {
        const poolCandidate: RankedStoryCandidate = {
          ...candidate,
          decision: "selected_topic_pool",
          decisionReason: {
            code: "topic_pool_selection",
            details: `assigned to ${candidate.topic} topic pool (${existingPool.length + 1}/${maxPoolStoriesPerTopic})`,
          },
        };
        existingPool.push(poolCandidate);
        topicPools[candidate.topic] = existingPool;
        allRanked[i] = poolCandidate;
      }
    }
  }

  // 3. Preserve publisher diversity in the stories readers can actually see.
  // If the initial selection falls short of the existing edition-wide floor,
  // prefer an underrepresented publisher in an already-full interest pool.
  // Only exchange a duplicated primary publisher; never alter core selection,
  // pool size, permissions, freshness, or the final fail-closed validator.
  const selectedPublisherCounts = new Map(corePublisherCounts);
  for (const pool of Object.values(topicPools)) {
    for (const candidate of pool ?? []) {
      const publisher = publisherOf(candidate);
      selectedPublisherCounts.set(
        publisher,
        (selectedPublisherCounts.get(publisher) ?? 0) + 1,
      );
    }
  }

  for (
    let i = 0;
    i < allRanked.length &&
    selectedPublisherCounts.size < MIN_DISTINCT_PUBLISHERS;
    i += 1
  ) {
    const candidate = allRanked[i];
    if (candidate?.decision !== "rejected" || !isInterestSlug(candidate.topic))
      continue;
    const publisher = publisherOf(candidate);
    if (selectedPublisherCounts.has(publisher)) continue;

    const pool = topicPools[candidate.topic];
    if (!pool) continue;
    // The lowest-ranked replaceable story is at the end of the ranked pool.
    let replaceIndex = pool.length - 1;
    while (replaceIndex >= 0) {
      const existing = pool[replaceIndex];
      if (
        existing &&
        (selectedPublisherCounts.get(publisherOf(existing)) ?? 0) > 1
      )
        break;
      replaceIndex -= 1;
    }
    const replaced = pool[replaceIndex];
    if (!replaced) continue;

    const replacedPublisher = publisherOf(replaced);
    const oldIndex = allRanked.indexOf(replaced);
    if (oldIndex < 0) continue;

    const selected: RankedStoryCandidate = {
      ...candidate,
      decision: "selected_topic_pool",
      decisionReason: {
        code: "topic_pool_selection",
        details:
          "selected to improve distinct publisher coverage within the existing pool cap",
      },
    };
    allRanked[oldIndex] = {
      ...replaced,
      decision: "rejected",
      decisionReason: {
        code: "below_score_threshold",
        details:
          "pool place assigned to a publisher not yet represented in the edition",
      },
    };
    pool.splice(replaceIndex, 1);
    pool.push(selected);
    allRanked[i] = selected;
    pool.sort((a, b) => allRanked.indexOf(a) - allRanked.indexOf(b));
    selectedPublisherCounts.set(
      replacedPublisher,
      (selectedPublisherCounts.get(replacedPublisher) ?? 1) - 1,
    );
    selectedPublisherCounts.set(publisher, 1);
  }

  const rejectedCandidates = allRanked.filter(
    (candidate) => candidate.decision === "rejected",
  );
  const distinctPublishers = corePublisherCounts.size;
  const topicDistribution: Record<TopicSlug, number> = {
    india: coreTopicCounts.india ?? 0,
    world: coreTopicCounts.world ?? 0,
    "business-economy": coreTopicCounts["business-economy"] ?? 0,
    "science-health-climate": coreTopicCounts["science-health-climate"] ?? 0,
    "technology-ai": coreTopicCounts["technology-ai"] ?? 0,
    "culture-entertainment": coreTopicCounts["culture-entertainment"] ?? 0,
    sports: coreTopicCounts.sports ?? 0,
    "policy-geopolitics": coreTopicCounts["policy-geopolitics"] ?? 0,
  };

  const poolCount = Object.values(topicPools).reduce(
    (sum, p) => sum + (p?.length ?? 0),
    0,
  );

  return {
    coreCandidates,
    topicPools,
    rejectedCandidates,
    allRanked,
    diagnostics: {
      totalEvaluated: scoredCandidates.length,
      coreCount: coreCandidates.length,
      poolCount,
      distinctPublishersInCore: distinctPublishers,
      topicDistributionInCore: topicDistribution,
      indiaContextCountInCore: coreCandidates.filter((candidate) =>
        hasIndiaContext(
          candidate.cluster,
          options?.getSourceRegion ??
            ((id) =>
              options?.sourceRegistry?.sources.find(
                (source) => source.id === id,
              )?.region),
        ),
      ).length,
      referenceDate:
        options?.referenceDate instanceof Date
          ? Number.isFinite(options.referenceDate.getTime())
            ? options.referenceDate.toISOString()
            : new Date().toISOString()
          : typeof options?.referenceDate === "string"
            ? options.referenceDate
            : new Date().toISOString(),
    },
  };
}
