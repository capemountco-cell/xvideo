import { Link } from "@tanstack/react-router";
import { Play } from "lucide-react";
import type { ReactNode } from "react";
import { AppShell } from "./AppShell";
import {
  SEO_TOPICS,
  TRENDING,
  compactCount,
  plainText,
  type TrendingPeriod,
} from "@/lib/twitpic/seo";
import type { Video } from "@/lib/twitpic/types";

/**
 * A page written for search engines as much as for people: a heading, a line on what it is, and
 * the videos as plain links (crawlers follow links, not buttons), then links to the other lists.
 */
export function SeoPage({
  heading,
  blurb,
  videos,
  empty,
  children,
  after,
}: {
  heading: string;
  blurb: string;
  videos: Video[];
  empty: string;
  children?: ReactNode;
  /** Shown under the videos (related pages, more links). */
  after?: ReactNode;
}) {
  return (
    <AppShell>
      <main className="mx-auto max-w-6xl px-4 pb-32 pt-6">
        <h1 className="text-[28px] font-extrabold leading-tight tracking-tight md:text-[34px]">
          {heading}
        </h1>
        <p className="mt-2 max-w-2xl text-[15px] leading-6 text-muted-foreground">{blurb}</p>
        {children}
        {videos.length ? (
          <ol className="mt-6 grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
            {videos.map((v, i) => (
              <li key={v.id}>
                <SeoTile video={v} rank={i + 1} />
              </li>
            ))}
          </ol>
        ) : (
          <p className="mt-8 rounded-2xl bg-surface px-4 py-6 text-center text-muted-foreground">
            {empty}
          </p>
        )}
        {after}
        <Explore />
      </main>
    </AppShell>
  );
}

export function SeoTile({ video: v, rank }: { video: Video; rank: number }) {
  const text = plainText(v);
  return (
    <article>
      <Link
        to="/v/$id"
        params={{ id: v.id }}
        className="group block outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-2xl"
      >
        <div className="relative aspect-[9/16] w-full overflow-hidden rounded-2xl bg-surface">
          {v.video.poster ? (
            <img
              src={v.video.poster}
              alt={text ? text.slice(0, 120) : `Video by ${v.author.name}`}
              loading={rank <= 4 ? "eager" : "lazy"}
              referrerPolicy="no-referrer"
              className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
            />
          ) : (
            <span className="grid size-full place-items-center text-muted-foreground">
              <Play className="size-8" />
            </span>
          )}
          <span className="absolute left-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-[12px] font-bold text-white">
            #{rank}
          </span>
        </div>
        <h2 className="mt-2 line-clamp-2 text-[14px] font-semibold leading-5">
          {text || `Video by ${v.author.name}`}
        </h2>
      </Link>
      <p className="mt-0.5 text-[13px] text-muted-foreground">
        <Link
          to="/creator/$handle"
          params={{ handle: v.author.handle }}
          className="hover:underline"
        >
          @{v.author.handle}
        </Link>{" "}
        · {compactCount(v.stats.likes)} likes
      </p>
    </article>
  );
}

/** Links to every list, so search engines (and people) can reach all of them from any one. */
export function Explore() {
  return (
    <nav aria-label="More viral videos" className="mt-12 border-t border-line/60 pt-6">
      <h2 className="text-[17px] font-bold">More viral videos on X</h2>
      <ul className="mt-3 flex flex-wrap gap-2">
        <li>
          <Link
            to="/trends"
            className="inline-flex min-h-10 items-center rounded-full bg-surface px-4 text-[14px] font-semibold hover:bg-secondary"
          >
            Trending searches
          </Link>
        </li>
        <li>
          <Link
            to="/stars"
            className="inline-flex min-h-10 items-center rounded-full bg-surface px-4 text-[14px] font-semibold hover:bg-secondary"
          >
            Performers
          </Link>
        </li>
        <li>
          <Link
            to="/articles"
            className="inline-flex min-h-10 items-center rounded-full bg-surface px-4 text-[14px] font-semibold hover:bg-secondary"
          >
            Weekly top 10
          </Link>
        </li>
        {(Object.keys(TRENDING) as TrendingPeriod[]).map((p) => (
          <li key={p}>
            <Link
              to="/trending/$period"
              params={{ period: p }}
              className="inline-flex min-h-10 items-center rounded-full bg-surface px-4 text-[14px] font-semibold hover:bg-secondary"
            >
              {TRENDING[p].label}
            </Link>
          </li>
        ))}
        {SEO_TOPICS.map((t) => (
          <li key={t.slug}>
            <Link
              to="/topic/$slug"
              params={{ slug: t.slug }}
              className="inline-flex min-h-10 items-center rounded-full bg-surface px-4 text-[14px] font-semibold capitalize hover:bg-secondary"
            >
              {t.name} videos
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
