import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { markUpstreamDown } from "@/lib/twitpic/upstream";
import { SeoPage, SeoTile } from "@/components/twitpic/SeoPage";
import {
  STAR_MIN_VIDEOS,
  canonical,
  fetchStar,
  itemList,
  jsonLd,
  starBySlug,
  type StarPage,
} from "@/lib/twitpic/seo";
import { canWatch, useSettings } from "@/lib/twitpic/settings";

/**
 * /star/<slug>: a performer's own videos on X, from their own account only (never others' posts
 * that use the name). Search engines get the search-safe ones; the rest show in the app by the
 * viewer's 18+ setting, after the page loads, so they're never in what a crawler reads.
 */
export const Route = createFileRoute("/star/$slug")({
  loader: async ({ params }): Promise<StarPage> => {
    const star = starBySlug(params.slug);
    if (!star) throw notFound();
    try {
      const page = await fetchStar(star.slug);
      if (!page) throw notFound();
      return page;
    } catch (e) {
      if (e && typeof e === "object" && "isNotFound" in e) throw e;
      markUpstreamDown();
      return { star: { ...star, handle: null }, videos: [] };
    }
  },
  head: ({ loaderData }) => {
    if (!loaderData) return {};
    const { star, videos } = loaderData;
    const path = `/star/${star.slug}`;
    const heading = star.handle
      ? `${star.name} (@${star.handle}): videos on X`
      : `${star.name}: videos on X`;
    const description = star.handle
      ? `Videos ${star.name} posted on X from @${star.handle}, most liked first.`
      : `Videos ${star.name} posts on X, collected by xvideo.`;
    return {
      meta: [
        { title: `${heading} — xvideo` },
        { name: "description", content: description },
        { property: "og:title", content: `${heading} — xvideo` },
        { property: "og:description", content: description },
        // Listed once the account is known and has enough to show.
        ...(!star.handle || videos.length < STAR_MIN_VIDEOS
          ? [{ name: "robots", content: "noindex, follow" }]
          : []),
        ...(videos[0]?.video.poster
          ? [{ property: "og:image", content: videos[0].video.poster }]
          : []),
      ],
      links: [canonical(path)],
      scripts: [jsonLd(itemList(heading, path, videos))],
    };
  },
  component: StarRoute,
});

function StarRoute() {
  const { star, videos } = Route.useLoaderData();
  return (
    <SeoPage
      heading={`${star.name}: videos on X`}
      blurb={
        star.handle
          ? `Videos ${star.name} posted on X from their own account, @${star.handle}, most liked first.`
          : `${star.name}'s own X account hasn't been confirmed yet, so there's nothing to show here yet.`
      }
      videos={videos}
      empty="No videos here yet."
    >
      {star.handle && (
        <p className="mt-3 text-[14px]">
          <a
            href={`https://x.com/${star.handle}`}
            target="_blank"
            rel="noopener nofollow"
            className="font-semibold text-primary hover:underline"
          >
            Follow @{star.handle} on X
          </a>
          {" · "}
          <Link to="/stars" className="font-semibold text-primary hover:underline">
            All performers
          </Link>
        </p>
      )}
      {star.handle && <MoreBySettings slug={star.slug} shown={videos.map((v) => v.id)} />}
    </SeoPage>
  );
}

/** The account's other videos (18+ ones) for viewers who turned 18+ on; nothing otherwise. */
function MoreBySettings({ slug, shown }: { slug: string; shown: string[] }) {
  const settings = useSettings();
  const on = settings.adult !== "hide";
  const q = useQuery({
    queryKey: ["star-all", slug],
    queryFn: () => fetchStar(slug, true),
    enabled: on,
    staleTime: 5 * 60_000,
  });
  if (!on || !q.data) return null;
  const skip = new Set(shown);
  const more = q.data.videos.filter((v) => !skip.has(v.id) && canWatch(v, settings));
  if (!more.length) return null;
  return (
    <section className="mt-8">
      <h2 className="text-[17px] font-bold">More from this account (18+)</h2>
      <ol className="mt-3 grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
        {more.map((v, i) => (
          <li key={v.id}>
            <SeoTile video={v} rank={i + 1} />
          </li>
        ))}
      </ol>
    </section>
  );
}
