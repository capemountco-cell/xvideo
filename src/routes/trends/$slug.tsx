import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { markUpstreamDown } from "@/lib/twitpic/upstream";
import { SeoPage } from "@/components/twitpic/SeoPage";
import {
  TREND_MIN_VIDEOS,
  canonical,
  fetchTrend,
  itemList,
  jsonLd,
  trendDate,
} from "@/lib/twitpic/seo";

/**
 * /trends/<slug>: one of the day's trending searches (Google Trends), the news about it (credited,
 * linked) and the safe videos about it on X. Written from the data only: nothing is made up.
 */
export const Route = createFileRoute("/trends/$slug")({
  loader: async ({ params }) => {
    let data: Awaited<ReturnType<typeof fetchTrend>> = null;
    try {
      data = await fetchTrend(params.slug);
    } catch {
      markUpstreamDown();
      return { trend: null, videos: [] };
    }
    if (!data) throw notFound();
    return data;
  },
  head: ({ loaderData, params }) => {
    const t = loaderData?.trend;
    if (!t) return { meta: [{ name: "robots", content: "noindex" }] };
    const heading = `${capitalize(t.q)}: videos from X`;
    const path = `/trends/${params.slug}`;
    const description = intro(t.q, t.traffic, t.at);
    return {
      meta: [
        { title: `${heading} — xvideo` },
        { name: "description", content: description },
        { property: "og:title", content: `${heading} — xvideo` },
        { property: "og:description", content: description },
        ...(loaderData.videos.length < TREND_MIN_VIDEOS
          ? [{ name: "robots", content: "noindex, follow" }]
          : []),
        ...(loaderData.videos[0]?.video.poster
          ? [{ property: "og:image", content: loaderData.videos[0].video.poster }]
          : []),
      ],
      links: [canonical(path)],
      scripts: [jsonLd(itemList(heading, path, loaderData.videos))],
    };
  },
  component: TrendPage,
});

function capitalize(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function intro(q: string, traffic: string | null, at: string) {
  return `"${q}" is trending on Google${traffic ? ` with ${traffic} searches` : ""} (${trendDate(at)}). Here are the most-liked videos about it on X.`;
}

function TrendPage() {
  const { trend, videos } = Route.useLoaderData();
  if (!trend) {
    return (
      <SeoPage
        heading="Trending videos"
        blurb="This trend couldn't be loaded just now."
        videos={[]}
        empty="Try again in a minute."
      />
    );
  }
  return (
    <SeoPage
      heading={`${capitalize(trend.q)}: videos from X`}
      blurb={intro(trend.q, trend.traffic, trend.at)}
      videos={videos}
      empty="We're finding videos about this on X. Check back in a few minutes."
    >
      {trend.news.length > 0 && (
        <section className="mt-5">
          <h2 className="text-[17px] font-bold">In the news</h2>
          <ul className="mt-2 space-y-2">
            {trend.news.map((n) => (
              <li key={n.url} className="text-[15px] leading-6">
                <a
                  href={n.url}
                  target="_blank"
                  rel="noopener nofollow"
                  className="font-semibold hover:underline"
                >
                  {n.title}
                </a>
                {n.source && <span className="text-muted-foreground"> · {n.source}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="mt-4 text-[14px]">
        <Link to="/trends" className="font-semibold text-primary hover:underline">
          All of today's trending searches
        </Link>
      </p>
    </SeoPage>
  );
}
