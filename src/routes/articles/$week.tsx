import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { markUpstreamDown } from "@/lib/twitpic/upstream";
import { AppShell } from "@/components/twitpic/AppShell";
import { Explore } from "@/components/twitpic/SeoPage";
import { weekIntro, weekLabel, whyItBlewUp } from "@/lib/twitpic/article";
import {
  SITE,
  canonical,
  compactCount,
  fetchWeek,
  jsonLd,
  plainText,
  topicsOf,
  videoTitle,
  type WeekArticle,
} from "@/lib/twitpic/seo";
import { parseWeek, weekStart } from "../../../backend/twitpic-api/parse.ts";

/**
 * /articles/<Monday>: the week's ten most viral videos on X, each with what made it take off,
 * written from the counts (nothing invented). The current week updates until Sunday.
 */
export const Route = createFileRoute("/articles/$week")({
  loader: async ({ params }) => {
    const start = parseWeek(params.week);
    if (!start || start > weekStart(new Date())) throw notFound();
    let article: WeekArticle | null = null;
    try {
      article = await fetchWeek(start);
    } catch {
      // Rendered as "loading" below, as a 503 for search engines.
      markUpstreamDown();
    }
    return { start, article, live: start === weekStart(new Date()) };
  },
  head: ({ loaderData }) => {
    if (!loaderData) return {};
    const { start, article, live } = loaderData;
    const title = `The 10 most viral videos on X: ${weekLabel(start)}`;
    const path = `/articles/${start}`;
    const description = article?.videos.length
      ? weekIntro(start, article.videos, live)
      : `The most viral videos on X, ${weekLabel(start)}.`;
    const published = live ? new Date().toISOString() : `${article?.end ?? start}T00:00:00Z`;
    return {
      meta: [
        { title: `${title} — xvideo` },
        { name: "description", content: description.slice(0, 300) },
        { property: "og:title", content: title },
        { property: "og:description", content: description.slice(0, 300) },
        { property: "og:type", content: "article" },
        ...(article?.videos[0]?.video.poster
          ? [{ property: "og:image", content: article.videos[0].video.poster }]
          : []),
        ...((article?.videos.length ?? 0) < 5
          ? [{ name: "robots", content: "noindex, follow" }]
          : []),
      ],
      links: [canonical(path)],
      scripts: [
        jsonLd({
          "@context": "https://schema.org",
          "@type": "Article",
          headline: title,
          description: description.slice(0, 300),
          datePublished: `${start}T00:00:00Z`,
          dateModified: published,
          url: `${SITE}${path}`,
          ...(article?.videos[0]?.video.poster ? { image: [article.videos[0].video.poster] } : {}),
          author: { "@type": "Organization", name: "xvideo", url: SITE },
          publisher: { "@type": "Organization", name: "xvideo", url: SITE },
        }),
      ],
    };
  },
  component: WeekPage,
});

function WeekPage() {
  const { start, article, live } = Route.useLoaderData();
  const videos = article?.videos ?? [];
  return (
    <AppShell>
      <main className="mx-auto max-w-3xl px-4 pb-32 pt-6">
        <article>
          <p className="text-[13px] font-semibold uppercase tracking-wide text-primary">
            Weekly top 10 · {weekLabel(start)}
          </p>
          <h1 className="mt-1 text-[28px] font-extrabold leading-tight tracking-tight md:text-[36px]">
            {live
              ? "The 10 most viral videos on X this week"
              : `The 10 most viral videos on X: ${weekLabel(start)}`}
          </h1>
          <p className="mt-3 text-[16px] leading-7 text-muted-foreground">
            {videos.length
              ? weekIntro(start, videos, live)
              : "This week's ranking is still being put together. Check back soon."}
          </p>
          {videos.map((v, i) => (
            <section key={v.id} className="mt-10">
              <h2 className="text-[22px] font-bold leading-snug">
                {i + 1}. {videoTitle(v)}
              </h2>
              <p className="mt-1 text-[14px] text-muted-foreground">
                Posted by{" "}
                <Link
                  to="/creator/$handle"
                  params={{ handle: v.author.handle }}
                  className="font-semibold text-foreground hover:underline"
                >
                  {v.author.name} (@{v.author.handle})
                </Link>{" "}
                ·{" "}
                {new Date(v.createdAt).toLocaleDateString("en-US", {
                  weekday: "long",
                  month: "short",
                  day: "numeric",
                  timeZone: "UTC",
                })}
              </p>
              <Link
                to="/v/$id"
                params={{ id: v.id }}
                className="mt-3 block overflow-hidden rounded-2xl bg-surface"
              >
                {v.video.poster && (
                  <img
                    src={v.video.poster}
                    alt={plainText(v).slice(0, 120) || `Video by ${v.author.name}`}
                    loading={i < 2 ? "eager" : "lazy"}
                    referrerPolicy="no-referrer"
                    className="max-h-[70vh] w-full object-contain bg-black"
                  />
                )}
                <span className="block px-4 py-3 text-[15px] font-semibold text-primary">
                  Watch the video ▸
                </span>
              </Link>
              {plainText(v) && (
                <blockquote className="mt-3 border-l-0 rounded-xl bg-surface px-4 py-3 text-[15px] leading-6">
                  “{plainText(v)}”
                </blockquote>
              )}
              <h3 className="mt-4 text-[16px] font-bold">Why it blew up</h3>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-[15px] leading-6">
                {whyItBlewUp(v, article!.baseline).map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
              <p className="mt-2 text-[13px] text-muted-foreground">
                {compactCount(v.stats.likes)} likes · {compactCount(v.stats.retweets)} reposts ·{" "}
                {compactCount(v.stats.views)} views
                {topicsOf(v).map((t) => (
                  <span key={t.slug}>
                    {" · "}
                    <Link
                      to="/topic/$slug"
                      params={{ slug: t.slug }}
                      className="capitalize hover:underline"
                    >
                      {t.name} videos
                    </Link>
                  </span>
                ))}
              </p>
            </section>
          ))}
          {videos.length > 0 && (
            <p className="mt-10 text-[13px] text-muted-foreground">
              Counts are from X as of the last update. Videos belong to their creators; each one
              links to the original post. How we rank: the most likes among safe videos posted that
              week, one entry per clip (re-uploads are left out). Sensitive and 18+ videos are never
              included.
            </p>
          )}
        </article>
        <p className="mt-6 text-[14px]">
          <Link to="/articles" className="font-semibold text-primary hover:underline">
            Every week's top 10
          </Link>
        </p>
        <Explore />
      </main>
    </AppShell>
  );
}
