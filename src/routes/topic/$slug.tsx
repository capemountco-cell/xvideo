import { createFileRoute, notFound } from "@tanstack/react-router";
import { markUpstreamDown } from "@/lib/twitpic/upstream";
import { SeoPage } from "@/components/twitpic/SeoPage";
import {
  canonical,
  fetchTopicVideos,
  itemList,
  jsonLd,
  seoTopic,
  topicHeading,
} from "@/lib/twitpic/seo";
import type { Video } from "@/lib/twitpic/types";

/** /topic/animals etc.: a topic's most liked videos, for search engines and browsing. */
export const Route = createFileRoute("/topic/$slug")({
  loader: async ({ params }) => {
    const topic = seoTopic(params.slug);
    if (!topic) throw notFound();
    let videos: Video[] = [];
    try {
      videos = await fetchTopicVideos(topic.slug);
    } catch {
      // Renders with its links even when the list can't be read, as a 503 for search engines.
      markUpstreamDown();
    }
    return { slug: topic.slug, videos };
  },
  head: ({ loaderData }) => {
    const topic = loaderData && seoTopic(loaderData.slug);
    if (!loaderData || !topic) return {};
    const heading = topicHeading(topic);
    const path = `/topic/${topic.slug}`;
    const description = `The most liked ${topic.name} videos on X, collected and ranked by xvideo. Watch them in one place.`;
    return {
      meta: [
        { title: `${heading} — xvideo` },
        { name: "description", content: description },
        { property: "og:title", content: `${heading} — xvideo` },
        { property: "og:description", content: description },
        // Too few videos to be worth a search result yet.
        ...(loaderData.videos.length < 4 ? [{ name: "robots", content: "noindex, follow" }] : []),
        ...(loaderData.videos[0]?.video.poster
          ? [{ property: "og:image", content: loaderData.videos[0].video.poster }]
          : []),
      ],
      links: [canonical(path)],
      scripts: [jsonLd(itemList(heading, path, loaderData.videos))],
    };
  },
  component: TopicPage,
});

function TopicPage() {
  const { slug, videos } = Route.useLoaderData();
  const topic = seoTopic(slug)!;
  return (
    <SeoPage
      heading={topicHeading(topic)}
      blurb={`The most liked ${topic.name} videos on X, ranked by likes. New ones are added as they go viral.`}
      videos={videos}
      empty="No videos in this topic yet."
    />
  );
}
