import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { AppShell } from "@/components/twitpic/AppShell";
import { AuthorRow, Stats } from "@/components/twitpic/PlayerDialog";
import { StatusMessage, pillButton } from "@/components/twitpic/StatusMessage";
import { VideoActions } from "@/components/twitpic/VideoActions";
import { ApiError, fetchVideo, recordView } from "@/lib/twitpic/api";
import { markUpstreamDown } from "@/lib/twitpic/upstream";
import { API_BASE } from "@/lib/twitpic/config";
import { useWatchedHistory } from "@/lib/twitpic/watched";
import { canWatch, startPlayback, useSettings } from "@/lib/twitpic/settings";
import { SoundOverlay } from "@/components/twitpic/TapForSound";
import { showNotice } from "@/components/twitpic/TopNotice";
import { Explore } from "@/components/twitpic/SeoPage";
import {
  SITE,
  canonical,
  compactCount,
  jsonLd,
  seoIndexable,
  topicsOf,
  videoObject,
  videoTitle,
} from "@/lib/twitpic/seo";

const GENERIC = "Watch this trending video from X on xvideo.";

/**
 * The link-preview picture: the video's poster with a play button, made by the API (action=og).
 */
const PLAY_PREVIEWS = true;
const previewImage = (id: string) =>
  PLAY_PREVIEWS ? `${API_BASE}?action=og&id=${encodeURIComponent(id)}` : null;

/** X sends post text with HTML entities (&amp;gt; …); the head escapes it again, so undo them. */
const unescapeX = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&");

export const Route = createFileRoute("/v/$id")({
  // On the server only: link previews (Messages, X, WhatsApp…) read this page's tags, so each
  // shared link shows its own video's poster. In the browser the page loads the video itself.
  loader: async ({ params }) => {
    if (typeof window !== "undefined") return { video: null, down: false };
    // A slow or cold API must not turn the page into a "noindex" one for search engines: try
    // twice, and if it still fails answer 503 (try later) rather than a page without the video.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return { video: await fetchVideo(params.id, AbortSignal.timeout(6000)), down: false };
      } catch (e) {
        // The video is really gone (or never existed): the noindex page below is right.
        if (e instanceof ApiError && (e.status === 404 || e.status === 400)) {
          return { video: null, down: false };
        }
      }
    }
    markUpstreamDown();
    return { video: null, down: true };
  },
  head: ({ loaderData, params }) => {
    const v = loaderData?.video;
    if (!v) {
      // The video didn't load in time: the preview still gets its picture (the API finds it).
      const image = /^\d{1,25}$/.test(params.id) ? previewImage(params.id) : null;
      return {
        meta: [
          { title: "Video — xvideo" },
          { name: "description", content: GENERIC },
          { property: "og:title", content: "Video — xvideo" },
          { property: "og:description", content: GENERIC },
          { property: "og:type", content: "video.other" },
          ...(image
            ? [
                { property: "og:image", content: image },
                { name: "twitter:image", content: image },
              ]
            : []),
          { name: "twitter:card", content: "summary_large_image" },
          { name: "twitter:title", content: "Video — xvideo" },
          { name: "twitter:description", content: GENERIC },
          { property: "og:url", content: `${SITE}/v/${params.id}` },
          // Only a video that is really gone is noindex; an API outage is a 503 (see the loader).
          ...(loaderData?.down ? [] : [{ name: "robots", content: "noindex, follow" }]),
        ],
      };
    }
    // Search engines see only safe videos with real reach; the rest still preview when shared.
    const index = seoIndexable(v);
    const title = unescapeX(
      index ? `${videoTitle(v)} — @${v.author.handle} on X | xvideo` : `${v.author.name} on xvideo`,
    );
    // One line, without the t.co link X adds to every post with media.
    const plain = unescapeX(v.text)
      .replace(/https?:\/\/t\.co\/\S+/g, "")
      .replace(/\s+/g, " ")
      .trim();
    const text = plain ? plain.slice(0, 200) : GENERIC;
    // With a poster, the preview shows it with a play button in the middle.
    const poster = v.video.poster ? (previewImage(v.id) ?? v.video.poster) : null;
    return {
      meta: [
        { title },
        { name: "description", content: text },
        { property: "og:title", content: title },
        { property: "og:description", content: text },
        { property: "og:type", content: "video.other" },
        ...(poster
          ? [
              { property: "og:image", content: poster },
              ...(v.video.width && v.video.height
                ? [
                    { property: "og:image:width", content: String(v.video.width) },
                    { property: "og:image:height", content: String(v.video.height) },
                  ]
                : []),
              { name: "twitter:image", content: poster },
            ]
          : []),
        { name: "twitter:card", content: "summary_large_image" },
        { name: "twitter:title", content: title },
        { name: "twitter:description", content: text },
        { property: "og:url", content: `${SITE}/v/${v.id}` },
        ...(index ? [] : [{ name: "robots", content: "noindex, follow" }]),
      ],
      links: [canonical(`/v/${v.id}`)],
      scripts: index ? [jsonLd(videoObject(v))] : [],
    };
  },
  component: VideoPage,
});

function VideoPage() {
  const { id } = Route.useParams();
  // The server loads the video for link previews and search engines; the page starts from it, so
  // it is in the first HTML rather than a loading box.
  const loaded = Route.useLoaderData().video;
  const q = useQuery({
    queryKey: ["video", id],
    queryFn: ({ signal }) => fetchVideo(id, signal),
    ...(loaded && loaded.id === id ? { initialData: loaded } : {}),
    retry: false,
  });
  const settings = useSettings();
  const blocked = !!q.data && !canWatch(q.data, settings);
  const video = blocked ? undefined : q.data;
  const player = useRef<HTMLVideoElement | null>(null);
  useWatchedHistory(player, video, !!video);
  const navigate = useNavigate();
  const gone = q.isError;
  // A link to a video that can't be shown never dead-ends: back to the feed, with a short notice.
  useEffect(() => {
    if (!gone) return;
    showNotice("This video was removed or is unavailable");
    void navigate({ to: "/", replace: true });
  }, [gone, navigate]);
  useEffect(() => {
    if (video) {
      recordView(video.id);
    }
  }, [video]);

  return (
    <AppShell>
      <section className="mx-auto max-w-[560px] px-0 pt-0 sm:px-4 sm:pt-5">
        {q.isPending ? (
          <div className="aspect-[9/12] w-full animate-pulse bg-secondary sm:rounded-2xl" />
        ) : blocked ? (
          <StatusMessage
            title="Hidden by your settings"
            action={
              <Link to="/settings" className={pillButton}>
                Open settings
              </Link>
            }
          >
            This video is marked sensitive or 18+. Turn those videos on in Settings to watch it.
          </StatusMessage>
        ) : !video ? (
          <div className="aspect-[9/12] w-full animate-pulse bg-secondary sm:rounded-2xl" />
        ) : (
          <article className="overflow-hidden sm:rounded-2xl sm:border">
            <div className="relative">
              <video
                ref={(el) => {
                  player.current = el;
                  if (el && !el.dataset["started"]) {
                    el.dataset["started"] = "1";
                    startPlayback(el);
                  }
                }}
                src={video.video.url}
                poster={video.video.poster ?? undefined}
                controls
                playsInline
                loop
                className="max-h-[75dvh] w-full bg-black object-contain"
              />
              <SoundOverlay video={player} />
            </div>
            <div className="space-y-3 p-4">
              <AuthorRow video={video} />
              {video.text && (
                <p className="whitespace-pre-line text-[15px] leading-snug">{video.text}</p>
              )}
              <Stats video={video} />
              <VideoActions video={video} />
              <p className="text-[13px] text-muted-foreground">
                Posted on X by{" "}
                <a
                  href={video.url}
                  target="_blank"
                  rel="noopener nofollow"
                  className="font-semibold text-foreground hover:underline"
                >
                  @{video.author.handle}
                </a>{" "}
                · {compactCount(video.stats.views)} views. All rights belong to the creator.
              </p>
            </div>
          </article>
        )}
        {video && (
          <nav aria-label="Related" className="px-4 pt-6 sm:px-0">
            <ul className="flex flex-wrap gap-2 text-[14px] font-semibold">
              <li>
                <Link
                  to="/creator/$handle"
                  params={{ handle: video.author.handle }}
                  className="inline-flex min-h-10 items-center rounded-full bg-surface px-4 hover:bg-secondary"
                >
                  More from @{video.author.handle}
                </Link>
              </li>
              {topicsOf(video).map((t) => (
                <li key={t.slug}>
                  <Link
                    to="/topic/$slug"
                    params={{ slug: t.slug }}
                    className="inline-flex min-h-10 items-center rounded-full bg-surface px-4 capitalize hover:bg-secondary"
                  >
                    {t.name} videos
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
        {video && seoIndexable(video) && (
          <div className="px-4 sm:px-0">
            <Explore />
          </div>
        )}
      </section>
    </AppShell>
  );
}
