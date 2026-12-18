import { createFileRoute, notFound } from "@tanstack/react-router";
import { markUpstreamDown } from "@/lib/twitpic/upstream";
import { SeoPage } from "@/components/twitpic/SeoPage";
import {
  SITE,
  TRENDING,
  canonical,
  fetchTrending,
  isTrendingPeriod,
  itemList,
  jsonLd,
} from "@/lib/twitpic/seo";
import type { Video } from "@/lib/twitpic/types";

/** /trending/right-now, /today, /this-week: the ranking as a page search engines can read. */
export const Route = createFileRoute("/trending/$period")({
  loader: async ({ params }) => {
    if (!isTrendingPeriod(params.period)) throw notFound();
    let videos: Video[] = [];
    try {
      videos = await fetchTrending(params.period);
    } catch {
      // The page still renders, with its links, when the ranking can't be read (a 503 for bots).
      markUpstreamDown();
    }
    return { period: params.period, videos };
  },
  head: ({ loaderData, params }) => {
    if (!loaderData) return {};
    const t = TRENDING[loaderData.period];
    const path = `/trending/${params.period}`;
    const title = `${t.heading} — xvideo`;
    return {
      meta: [
        { title },
        { name: "description", content: t.blurb },
        { property: "og:title", content: title },
        { property: "og:description", content: t.blurb },
        { property: "og:url", content: `${SITE}${path}` },
        ...(loaderData.videos[0]?.video.poster
          ? [{ property: "og:image", content: loaderData.videos[0].video.poster }]
          : []),
      ],
      links: [canonical(path)],
      scripts: [jsonLd(itemList(t.heading, path, loaderData.videos))],
    };
  },
  component: TrendingPage,
});

function TrendingPage() {
  const { period, videos } = Route.useLoaderData();
  const t = TRENDING[period];
  return (
    <SeoPage
      heading={t.heading}
      blurb={t.blurb}
      videos={videos}
      empty="The ranking is refreshing. Check back in a minute."
    />
  );
}
