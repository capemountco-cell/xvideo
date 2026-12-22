import { API_BASE } from "./config";
import { feedURL } from "./api";
import type { FeedPage, Range, Video } from "./types";
import { SEO_TOPICS, seoIndexable, type SeoTopic } from "../../../backend/twitpic-api/parse.ts";

export {
  SEO_TOPICS,
  seoIndexable,
  seoTopic,
  seoHandle,
  STARS,
  STAR_MIN_VIDEOS,
  CREATOR_MIN_VIDEOS,
  TREND_MIN_VIDEOS,
  starBySlug,
  isRemovedHandle,
} from "../../../backend/twitpic-api/parse.ts";
export type { SeoTopic };
export type { CreatorProfile } from "../../../backend/twitpic-api/parse.ts";
import type { CreatorProfile } from "../../../backend/twitpic-api/parse.ts";
export type { Star } from "../../../backend/twitpic-api/parse.ts";
import type { Star } from "../../../backend/twitpic-api/parse.ts";

/** The one address search engines should list; every other host points (or redirects) here. */
export const SITE = "https://xvideo.it.com";

/** The name search engines should show for the site (instead of the domain's registrar). */
export const SITE_NAME = "xvideo";

/**
 * schema.org WebSite for the home page. Google takes the site name in its results from this
 * (name, then alternateName), so it shows "xvideo" rather than the it.com registrar's name.
 */
export function webSite() {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: SITE_NAME,
    alternateName: ["XVideo", "xvideo.it.com"],
    url: `${SITE}/`,
  };
}

/** The canonical link for a path on SITE. */
export function canonical(path: string) {
  return { rel: "canonical", href: `${SITE}${path}` };
}

/** A JSON-LD block for head().scripts. "<" is escaped so a caption can't end the script. */
export function jsonLd(data: unknown) {
  return {
    type: "application/ld+json",
    children: JSON.stringify(data).replace(/</g, "\\u003c"),
  };
}

/** The post's text on one line, without the t.co link X adds to every post with media. */
export function plainText(v: Video): string {
  return v.text
    .replace(/https?:\/\/t\.co\/\S+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** A short, readable title for a video page: the caption's start, else who posted it. */
export function videoTitle(v: Video): string {
  const text = plainText(v);
  if (!text) return `Video by ${v.author.name} (@${v.author.handle})`;
  return text.length > 70 ? `${text.slice(0, 67).trimEnd()}…` : text;
}

export function compactCount(n: number): string {
  return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(n);
}

/** ISO 8601 duration ("PT1M5S") for a VideoObject. */
export function isoDuration(ms: number | null): string | undefined {
  if (!ms || ms <= 0) return undefined;
  const s = Math.round(ms / 1000);
  return `PT${Math.floor(s / 60)}M${s % 60}S`;
}

/** schema.org VideoObject for one video (only for indexable videos). */
export function videoObject(v: Video) {
  const text = plainText(v);
  const duration = isoDuration(v.video.durationMs);
  return {
    "@context": "https://schema.org",
    "@type": "VideoObject",
    name: videoTitle(v),
    description: text || `A video by ${v.author.name} (@${v.author.handle}), trending on X.`,
    ...(v.video.poster ? { thumbnailUrl: [v.video.poster] } : {}),
    uploadDate: v.createdAt,
    ...(duration ? { duration } : {}),
    contentUrl: v.video.url,
    url: `${SITE}/v/${v.id}`,
    author: { "@type": "Person", name: v.author.name, url: `${SITE}/creator/${v.author.handle}` },
    interactionStatistic: [
      {
        "@type": "InteractionCounter",
        interactionType: { "@type": "WatchAction" },
        userInteractionCount: v.stats.views,
      },
      {
        "@type": "InteractionCounter",
        interactionType: { "@type": "LikeAction" },
        userInteractionCount: v.stats.likes,
      },
    ],
  };
}

/** schema.org ItemList of video pages, for the trending, topic and creator pages. */
export function itemList(name: string, path: string, videos: Video[]) {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name,
    url: `${SITE}${path}`,
    itemListElement: videos.map((v, i) => ({
      "@type": "ListItem",
      position: i + 1,
      url: `${SITE}/v/${v.id}`,
      name: videoTitle(v),
    })),
  };
}

// ---- the pages ----

export type TrendingPeriod = "right-now" | "today" | "this-week";

export const TRENDING: Record<
  TrendingPeriod,
  { range: Range; label: string; heading: string; blurb: string }
> = {
  "right-now": {
    range: "live",
    label: "Right now",
    heading: "Viral videos on X right now",
    blurb:
      "The videos taking off on X in the last few hours, ranked by how fast they're spreading.",
  },
  today: {
    range: "24h",
    label: "Today",
    heading: "Most viral videos on X today",
    blurb:
      "The most viral videos posted on X in the last 24 hours, ranked and refreshed through the day.",
  },
  "this-week": {
    range: "7d",
    label: "This week",
    heading: "Most viral videos on X this week",
    blurb:
      "The week's most viral videos on X, ranked by likes, reposts and views over the last 7 days.",
  },
};

export function isTrendingPeriod(p: string): p is TrendingPeriod {
  return p in TRENDING;
}

async function getJSON<T>(url: string): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

/** A trending ranking, safe videos only (nothing sensitive or 18+), as search engines see it. */
export async function fetchTrending(period: TrendingPeriod): Promise<Video[]> {
  const url = feedURL({
    range: TRENDING[period].range,
    sort: "trending",
    limit: 60,
    content: { sensitive: "hide", adult: "hide" },
  });
  const page = await getJSON<FeedPage>(url);
  return page.videos.filter((v) => !v.sensitive && !v.adult && !v.suggestive);
}

export async function fetchTopicVideos(slug: string): Promise<Video[]> {
  const u = new URL(API_BASE);
  u.searchParams.set("action", "seo");
  u.searchParams.set("kind", "topic");
  u.searchParams.set("slug", slug);
  return (await getJSON<{ videos: Video[] }>(u.toString())).videos ?? [];
}

export type CreatorPageData = {
  videos: Video[];
  profile: CreatorProfile | null;
  related: { handle: string; name: string }[];
  topics: string[];
};

/** A creator page's videos, X profile, related creators and topic slugs; null if removed. */
export async function fetchCreator(handle: string): Promise<CreatorPageData | null> {
  const u = new URL(API_BASE);
  u.searchParams.set("action", "seo");
  u.searchParams.set("kind", "creator");
  u.searchParams.set("handle", handle);
  const res = await fetch(u.toString(), { signal: AbortSignal.timeout(8000) });
  // 404: the creator was taken off the site.
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const d = (await res.json()) as Partial<CreatorPageData>;
  return {
    videos: d.videos ?? [],
    profile: d.profile ?? null,
    related: d.related ?? [],
    topics: d.topics ?? [],
  };
}

/** schema.org ProfilePage for a creator page: who the page is about, from their X profile. */
export function profilePage(path: string, handle: string, profile: CreatorProfile | null) {
  return {
    "@context": "https://schema.org",
    "@type": "ProfilePage",
    url: `${SITE}${path}`,
    mainEntity: {
      "@type": "Person",
      name: profile?.name || `@${handle}`,
      alternateName: `@${handle}`,
      ...(profile?.bio ? { description: profile.bio } : {}),
      ...(profile?.avatar ? { image: profile.avatar } : {}),
      sameAs: [`https://x.com/${handle}`, ...(profile?.website ? [profile.website] : [])],
    },
  };
}

export type SitemapData = {
  videos: { id: string; at: string }[];
  creators: string[];
  topics: string[];
  trends?: string[];
  weeks?: string[];
  stars?: string[];
};

export type StarPage = { star: Star & { handle: string | null }; videos: Video[] };

/**
 * A performer's page: their own X account and its videos. `all` adds the 18+ ones, for the app to
 * show by the viewer's settings; without it, only what search engines may see. Null: unknown.
 */
export async function fetchStar(slug: string, all = false): Promise<StarPage | null> {
  const u = new URL(API_BASE);
  u.searchParams.set("action", "seo");
  u.searchParams.set("kind", "star");
  u.searchParams.set("slug", slug);
  if (all) u.searchParams.set("all", "1");
  const res = await fetch(u.toString(), { signal: AbortSignal.timeout(8000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as StarPage;
}

/** Performers whose account was found, with how many search-safe videos each has. */
export async function fetchStars(): Promise<(Star & { handle: string; videos: number })[]> {
  const u = new URL(API_BASE);
  u.searchParams.set("action", "seo");
  u.searchParams.set("kind", "stars");
  return (
    (await getJSON<{ stars?: (Star & { handle: string; videos: number })[] }>(u.toString()))
      .stars ?? []
  );
}

/** Weeks with a top-10 article, newest first (Mondays, YYYY-MM-DD). */
export async function fetchWeeks(): Promise<string[]> {
  const u = new URL(API_BASE);
  u.searchParams.set("action", "seo");
  u.searchParams.set("kind", "weeks");
  return (await getJSON<{ weeks?: string[] }>(u.toString())).weeks ?? [];
}

export type WeekArticle = {
  start: string;
  end: string;
  videos: Video[];
  baseline: { likeRate: number; repostRate: number; likes: number; count: number };
};

export async function fetchWeek(start: string): Promise<WeekArticle | null> {
  const u = new URL(API_BASE);
  u.searchParams.set("action", "seo");
  u.searchParams.set("kind", "week");
  u.searchParams.set("start", start);
  const res = await fetch(u.toString(), { signal: AbortSignal.timeout(8000) });
  if (res.status === 400) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as WeekArticle;
}

export type { SearchTrend } from "../../../backend/twitpic-api/parse.ts";
import type { SearchTrend } from "../../../backend/twitpic-api/parse.ts";
export type TrendSummary = SearchTrend & { videos: number };

/** Today's trending searches (Google Trends, US) and past ones that found videos on X. */
export async function fetchTrendsIndex(): Promise<{ today: TrendSummary[]; past: TrendSummary[] }> {
  const u = new URL(API_BASE);
  u.searchParams.set("action", "seo");
  u.searchParams.set("kind", "trends");
  return getJSON(u.toString());
}

/** One trend with its safe X videos; null when there's no such trend. */
export async function fetchTrend(
  slug: string,
): Promise<{ trend: SearchTrend; videos: Video[] } | null> {
  const u = new URL(API_BASE);
  u.searchParams.set("action", "seo");
  u.searchParams.set("kind", "trend");
  u.searchParams.set("slug", slug);
  const res = await fetch(u.toString(), { signal: AbortSignal.timeout(8000) });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as { trend: SearchTrend; videos: Video[] };
}

/** "Dec 10, 2026" */
export function trendDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

export async function fetchSitemapData(): Promise<SitemapData> {
  const u = new URL(API_BASE);
  u.searchParams.set("action", "seo");
  u.searchParams.set("kind", "sitemap");
  return getJSON<SitemapData>(u.toString());
}

/** The topics a video belongs to (for links from its page). */
export function topicsOf(v: Video): SeoTopic[] {
  return SEO_TOPICS.filter((t) => v.tags?.includes(t.tag));
}

/** "Viral animal videos" etc. */
export function topicHeading(t: SeoTopic): string {
  return `Viral ${t.name} videos on X`;
}
