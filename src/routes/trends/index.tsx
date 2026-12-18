import { createFileRoute, Link } from "@tanstack/react-router";
import { markUpstreamDown } from "@/lib/twitpic/upstream";
import { AppShell } from "@/components/twitpic/AppShell";
import { Explore } from "@/components/twitpic/SeoPage";
import { canonical, fetchTrendsIndex, trendDate, type TrendSummary } from "@/lib/twitpic/seo";

const HEADING = "Trending searches today: the videos on X";
const BLURB =
  "What people are searching for today, with the videos about each trend that are spreading on X. Updated through the day.";

/** /trends: today's trending searches, then earlier ones, each linking to its videos. */
export const Route = createFileRoute("/trends/")({
  loader: async () => {
    try {
      return await fetchTrendsIndex();
    } catch {
      markUpstreamDown();
      return { today: [] as TrendSummary[], past: [] as TrendSummary[] };
    }
  },
  head: () => ({
    meta: [
      { title: `${HEADING} — xvideo` },
      { name: "description", content: BLURB },
      { property: "og:title", content: `${HEADING} — xvideo` },
      { property: "og:description", content: BLURB },
    ],
    links: [canonical("/trends")],
  }),
  component: TrendsPage,
});

function TrendsPage() {
  const { today, past } = Route.useLoaderData();
  return (
    <AppShell>
      <main className="mx-auto max-w-3xl px-4 pb-32 pt-6">
        <h1 className="text-[28px] font-extrabold leading-tight tracking-tight md:text-[34px]">
          {HEADING}
        </h1>
        <p className="mt-2 text-[15px] leading-6 text-muted-foreground">{BLURB}</p>
        <TrendList
          trends={today}
          empty="Today's trends are loading. Check back in a few minutes."
        />
        {past.length > 0 && (
          <>
            <h2 className="mt-10 text-[20px] font-bold">Earlier trends</h2>
            <TrendList trends={past} empty="" />
          </>
        )}
        <Explore />
      </main>
    </AppShell>
  );
}

function TrendList({ trends, empty }: { trends: TrendSummary[]; empty: string }) {
  if (!trends.length) {
    return empty ? (
      <p className="mt-6 rounded-2xl bg-surface px-4 py-6 text-center text-muted-foreground">
        {empty}
      </p>
    ) : null;
  }
  return (
    <ol className="mt-4 divide-y divide-line/60 rounded-2xl border border-line/60">
      {trends.map((t) => (
        <li key={t.slug}>
          <Link
            to="/trends/$slug"
            params={{ slug: t.slug }}
            className="flex min-h-14 items-center justify-between gap-3 px-4 py-3 hover:bg-surface"
          >
            <span className="min-w-0">
              <span className="block truncate text-[16px] font-semibold capitalize">{t.q}</span>
              <span className="text-[13px] text-muted-foreground">
                {t.traffic ? `${t.traffic} searches · ` : ""}
                {trendDate(t.at)}
              </span>
            </span>
            <span className="shrink-0 text-[13px] font-semibold text-muted-foreground">
              {t.videos ? `${t.videos} videos` : "Finding videos…"}
            </span>
          </Link>
        </li>
      ))}
    </ol>
  );
}
