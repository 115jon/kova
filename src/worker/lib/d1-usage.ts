/**
 * Daily D1 usage history (daily cron): queries, rows read and written, and
 * batch latency per UTC day from Cloudflare's GraphQL analytics, stored in
 * d1_usage_daily so changes to the query load can be compared over time.
 *
 * Needs CF_ANALYTICS_TOKEN (Account Analytics read), CF_ACCOUNT_ID and
 * D1_DATABASE_ID; without all three it does nothing. Each run rewrites the
 * last few days, since analytics can arrive late.
 */

const ANALYTICS_URL = "https://api.cloudflare.com/client/v4/graphql";
const DAYS = 3;

const QUERY = `query D1Usage($account: string!, $database: string!, $since: Date!, $until: Date!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      d1AnalyticsAdaptiveGroups(
        limit: 10
        filter: { databaseId: $database, date_geq: $since, date_leq: $until }
        orderBy: [date_ASC]
      ) {
        dimensions { date }
        sum { readQueries writeQueries rowsRead rowsWritten }
        quantiles { queryBatchTimeMsP50 queryBatchTimeMsP90 }
      }
    }
  }
}`;

type Group = {
  dimensions: { date: string };
  sum: { readQueries: number; writeQueries: number; rowsRead: number; rowsWritten: number };
  quantiles?: { queryBatchTimeMsP50?: number | null; queryBatchTimeMsP90?: number | null };
};
type AnalyticsResponse = {
  data?: { viewer?: { accounts?: Array<{ d1AnalyticsAdaptiveGroups?: Group[] }> } } | null;
  errors?: Array<{ message: string }> | null;
};

export type D1UsageEnv = Pick<Env, "DB" | "CF_ANALYTICS_TOKEN" | "CF_ACCOUNT_ID" | "D1_DATABASE_ID">;

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Fetches the last DAYS full UTC days and upserts them. Returns the days written, or null when not configured. */
export async function recordD1Usage(env: D1UsageEnv, now = Date.now(), fetcher: typeof fetch = fetch): Promise<string[] | null> {
  if (!env.CF_ANALYTICS_TOKEN || !env.CF_ACCOUNT_ID || !env.D1_DATABASE_ID) return null;
  const day = 86_400_000;
  const variables = {
    account: env.CF_ACCOUNT_ID,
    database: env.D1_DATABASE_ID,
    since: isoDay(now - DAYS * day),
    until: isoDay(now - day),
  };
  const response = await fetcher(ANALYTICS_URL, {
    method: "POST",
    headers: { authorization: `Bearer ${env.CF_ANALYTICS_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ query: QUERY, variables }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`D1 analytics: HTTP ${response.status}`);
  const body = (await response.json()) as AnalyticsResponse;
  if (body.errors?.length) throw new Error(`D1 analytics: ${body.errors.map((error) => error.message).join("; ")}`);
  const groups = body.data?.viewer?.accounts?.[0]?.d1AnalyticsAdaptiveGroups ?? [];

  // Database size now, from any statement's metadata; it goes on the newest day.
  const probe = await env.DB.prepare("SELECT 1").run().catch(() => null);
  const size = (probe?.meta as { size_after?: number } | undefined)?.size_after ?? null;

  const recordedAt = Date.now();
  const statements = groups.map((group) =>
    env.DB.prepare(
      `INSERT INTO d1_usage_daily (date, read_queries, write_queries, rows_read, rows_written, batch_ms_p50, batch_ms_p90, size_bytes, recorded_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
       ON CONFLICT(date) DO UPDATE SET
         read_queries = excluded.read_queries, write_queries = excluded.write_queries,
         rows_read = excluded.rows_read, rows_written = excluded.rows_written,
         batch_ms_p50 = excluded.batch_ms_p50, batch_ms_p90 = excluded.batch_ms_p90,
         size_bytes = COALESCE(excluded.size_bytes, d1_usage_daily.size_bytes), recorded_at = excluded.recorded_at`,
    ).bind(
      group.dimensions.date,
      group.sum.readQueries,
      group.sum.writeQueries,
      group.sum.rowsRead,
      group.sum.rowsWritten,
      group.quantiles?.queryBatchTimeMsP50 ?? null,
      group.quantiles?.queryBatchTimeMsP90 ?? null,
      group.dimensions.date === variables.until ? size : null,
      recordedAt,
    ),
  );
  if (statements.length) await env.DB.batch(statements);
  return groups.map((group) => group.dimensions.date);
}
