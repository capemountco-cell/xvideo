import { createFileRoute } from "@tanstack/react-router";
import {
  SITE,
  TRENDING,
  fetchSitemapData,
  isRemovedHandle,
  type SitemapData,
} from "@/lib/twitpic/seo";

/**
 * /sitemap.xml: every page worth a search result. The rankings and topics first, then creators,
 * then the indexable videos (most liked first). Built from the API, hourly at most.
 */
export const Route = createFileRoute("/sitemap.xml")({
  server: {
    handlers: {
      GET: async () => {
        let data: SitemapData = { videos: [], creators: [], topics: [] };
        try {
          data = await fetchSitemapData();
        } catch {
          // The fixed pages are still listed.
        }
        const now = new Date().toISOString();
        const urls: string[] = [
          entry("/", now, "hourly", "1.0"),
          ...Object.keys(TRENDING).map((p) => entry(`/trending/${p}`, now, "hourly", "0.9")),
          entry("/trends", now, "hourly", "0.9"),
          entry("/articles", now, "weekly", "0.8"),
          ...(data.weeks ?? []).map((w) => entry(`/articles/${w}`, undefined, "weekly", "0.7")),
          ...(data.trends ?? []).map((t) => entry(`/trends/${t}`, undefined, "daily", "0.7")),
          ...data.topics.map((t) => entry(`/topic/${t}`, now, "daily", "0.8")),
          ...((data.stars ?? []).length ? [entry("/stars", now, "daily", "0.8")] : []),
          ...(data.stars ?? []).map((t) => entry(`/star/${t}`, undefined, "daily", "0.7")),
          ...data.creators
            .filter((h) => !isRemovedHandle(h))
            .map((h) => entry(`/creator/${h}`, undefined, "weekly", "0.5")),
          ...data.videos.map((v) => entry(`/v/${v.id}`, v.at, undefined, "0.6")),
        ];
        const xml =
          '<?xml version="1.0" encoding="UTF-8"?>\n' +
          '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
          urls.join("\n") +
          "\n</urlset>\n";
        return new Response(xml, {
          headers: {
            "content-type": "application/xml; charset=utf-8",
            "cache-control": "public, max-age=3600",
          },
        });
      },
    },
  },
});

function entry(path: string, lastmod?: string, changefreq?: string, priority?: string): string {
  return (
    `<url><loc>${escapeXml(SITE + path)}</loc>` +
    (lastmod ? `<lastmod>${lastmod}</lastmod>` : "") +
    (changefreq ? `<changefreq>${changefreq}</changefreq>` : "") +
    (priority ? `<priority>${priority}</priority>` : "") +
    "</url>"
  );
}

function escapeXml(s: string): string {
  return s.replace(/[<>&'"]/g, (c) =>
    c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === "&" ? "&amp;" : c === "'" ? "&apos;" : "&quot;",
  );
}
