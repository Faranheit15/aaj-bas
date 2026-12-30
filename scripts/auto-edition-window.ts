import { editorialDateInIndia } from "@aaj-bas/domain";

const dayMs = 24 * 60 * 60 * 1000;
const schedules: Readonly<Record<string, number>> = {
  "30 0 * * *": 30,
  "47 3 * * *": 3 * 60 + 47,
  "23 8 * * *": 8 * 60 + 23,
};

export function autoEditionWindow(
  now: Date,
  scheduled?: { cron: string; createdAt: string },
) {
  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs)) throw new Error("Invalid preparation time.");
  let date = editorialDateInIndia(now);
  if (scheduled) {
    const minute = schedules[scheduled.cron];
    const created = Date.parse(scheduled.createdAt);
    if (minute === undefined || !Number.isFinite(created) || created > nowMs) {
      throw new Error("Missing or invalid scheduled-run metadata.");
    }
    // GitHub supplies the cron expression, not the intended occurrence.
    // Use the most recent occurrence of that cron at run creation, not at
    // job start: runner queues and reruns must not move the edition date.
    let slot = Math.floor(created / dayMs) * dayMs + minute * 60_000;
    if (slot > created) slot -= dayMs;
    date = editorialDateInIndia(new Date(slot));
    const yesterday = editorialDateInIndia(new Date(nowMs - dayMs));
    if (date < yesterday) {
      throw new Error("Scheduled edition is older than yesterday in India.");
    }
  }

  const endOfDate = Date.parse(`${date}T00:00:00+05:30`) + dayMs - 1;
  return {
    date,
    earliest: nowMs - 2 * dayMs,
    latest: Math.min(nowMs, endOfDate),
  };
}

export function autoEditionContext(
  env: Readonly<Record<string, string | undefined>> = process.env,
) {
  const now = env.AAJ_AUTO_NOW ? new Date(env.AAJ_AUTO_NOW) : new Date();
  const window = autoEditionWindow(
    now,
    env.GITHUB_EVENT_NAME === "schedule"
      ? {
          cron: env.AAJ_AUTO_CRON ?? "",
          createdAt: env.AAJ_AUTO_CREATED_AT ?? "",
        }
      : undefined,
  );
  return { now, window };
}

export function isEligibleFeedItem(
  item: { publishedAt: string | null; updatedAt: string | null },
  window: { earliest: number; latest: number },
): boolean {
  const published = Date.parse(item.publishedAt ?? "");
  const updated = Date.parse(item.updatedAt ?? item.publishedAt ?? "");
  return (
    published >= window.earliest &&
    published <= window.latest &&
    updated <= window.latest
  );
}
