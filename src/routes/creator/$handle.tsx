import { createFileRoute, notFound } from "@tanstack/react-router";
import { markUpstreamDown } from "@/lib/twitpic/upstream";
import { SeoPage } from "@/components/twitpic/SeoPage";
import {
  CREATOR_MIN_VIDEOS,
  canonical,
  fetchCreatorVideos,
  isRemovedHandle,
  itemList,
  jsonLd,
  seoHandle,
} from "@/lib/twitpic/seo";
import type { Video } from "@/lib/twitpic/types";

/** /creator/<handle>: a creator's most viral videos on X. */
export const Route = createFileRoute("/creator/$handle")({
  loader: async ({ params }) => {
    const handle = seoHandle(params.handle);
    // Taken off the site after a copyright notice: gone for good, not just empty.
    if (!handle || isRemovedHandle(handle)) throw notFound();
    let videos: Video[] = [];
    try {
      videos = await fetchCreatorVideos(handle);
    } catch {
      // Renders with its links even when the list can't be read, as a 503 for search engines.
      markUpstreamDown();
    }
    return { handle, videos };
  },
  head: ({ loaderData }) => {
    if (!loaderData) return {};
    const { handle, videos } = loaderData;
    const name = videos[0]?.author.name ?? `@${handle}`;
    // The handle as X spells it, for the canonical address.
    const spelled = videos[0]?.author.handle ?? handle;
    const heading = `${name} (@${spelled}): most viral videos`;
    const path = `/creator/${spelled}`;
    const description = `The most viral videos from ${name} (@${spelled}) on X, ranked by likes.`;
    return {
      meta: [
        { title: `${heading} — xvideo` },
        { name: "description", content: description },
        { property: "og:title", content: `${heading} — xvideo` },
        { property: "og:description", content: description },
        ...(videos.length < CREATOR_MIN_VIDEOS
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
  component: CreatorPage,
});

function CreatorPage() {
  const { handle, videos } = Route.useLoaderData();
  const name = videos[0]?.author.name ?? `@${handle}`;
  const spelled = videos[0]?.author.handle ?? handle;
  return (
    <SeoPage
      heading={`${name}: most viral videos`}
      blurb={`The most viral videos @${spelled} has posted on X, ranked by likes.`}
      videos={videos}
      empty="No videos from this creator here yet."
    >
      <p className="mt-3 text-[14px]">
        <a
          href={`https://x.com/${spelled}`}
          target="_blank"
          rel="noopener nofollow"
          className="font-semibold text-primary hover:underline"
        >
          Follow @{spelled} on X
        </a>
      </p>
    </SeoPage>
  );
}
