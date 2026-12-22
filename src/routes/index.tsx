import { type InfiniteData, useInfiniteQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Loader2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { AppShell } from "@/components/twitpic/AppShell";
import { SlidersIcon } from "@/components/twitpic/icons";
import { Segmented } from "@/components/twitpic/Segmented";
import { PaidRefresh } from "@/components/twitpic/Coins";
import { PlayerDialog } from "@/components/twitpic/PlayerDialog";
import { StatusMessage, pillButton } from "@/components/twitpic/StatusMessage";
import { TileSkeleton, VideoTile } from "@/components/twitpic/VideoTile";
import { fetchFeed } from "@/lib/twitpic/api";
import { readSnapshot, saveSnapshot } from "@/lib/twitpic/snapshot";
import { SortMenu } from "@/components/twitpic/SortMenu";
import { contentKey, updateSettings, useSettings } from "@/lib/twitpic/settings";
import { RANGE_OPTIONS, isTall, type FeedPage, type Range, type Sort } from "@/lib/twitpic/types";
import { Explore } from "@/components/twitpic/SeoPage";
import { canonical, jsonLd, webSite } from "@/lib/twitpic/seo";
import { parseRange, parseSort } from "../../backend/twitpic-api/parse.ts";

/** A saved ranking older than this is not shown while the live one loads. */
const SNAPSHOT_MAX_AGE = 3 * 86_400_000;

const RANGE_TITLES: Record<Range, string> = {
  live: "Newest",
  "24h": "Top today",
  "3d": "Top, last 3 days",
  "7d": "Top this week",
};

export const Route = createFileRoute("/")({
  validateSearch: (s: Record<string, unknown>): { range?: Range; sort?: Sort } => ({
    ...(s["range"] ? { range: parseRange(String(s["range"])) } : {}),
    ...(s["sort"] ? { sort: parseSort(String(s["sort"])) } : {}),
  }),
  head: () => ({
    meta: [
      { title: "xvideo — trending videos on X, ranked live" },
      {
        name: "description",
        content:
          "The most-liked videos on X right now, ranked and refreshed live. Watch them in one feed.",
      },
      { property: "og:title", content: "xvideo — trending videos on X" },
      {
        property: "og:description",
        content: "The most-liked videos on X right now, ranked and refreshed live.",
      },
    ],
    // ?range= and ?sort= views are the same page to search engines.
    links: [canonical("/")],
    // Tells Google the site's name ("xvideo"); without it Google shows the registrar, it.com Domains.
    scripts: [jsonLd(webSite())],
  }),
  component: Ranking,
});

function Ranking() {
  const search = Route.useSearch();
  const range = search.range ?? "24h";
  const sort = search.sort ?? "trending";
  const navigate = useNavigate({ from: "/" });
  const [open, setOpen] = useState<number | null>(null);

  const { tallOnly, sensitive, adult, people, memes, violence, ads, pairing } = useSettings();
  const content = { sensitive, adult, people, memes, violence, ads, pairing };
  // The ranking this browser last saw, drawn at once while the live one loads. Read after the
  // first render, so the server's HTML and the browser's first render still match.
  const snapKey = `feed:${range}:${sort}:${contentKey(content)}`;
  const [snap, setSnap] = useState<{ key: string; page: FeedPage } | null>(null);
  useEffect(() => {
    const s = readSnapshot<FeedPage>(snapKey, SNAPSHOT_MAX_AGE);
    setSnap(s ? { key: snapKey, page: s.value } : null);
  }, [snapKey]);
  const q = useInfiniteQuery({
    queryKey: ["feed", range, sort, contentKey(content)],
    queryFn: ({ pageParam, signal }) =>
      fetchFeed({ range, sort, offset: pageParam, limit: 30, content }, signal),
    initialPageParam: 0,
    getNextPageParam: (last) => last.nextOffset ?? undefined,
    placeholderData: (): InfiniteData<FeedPage, number> | undefined =>
      snap?.key === snapKey ? { pages: [snap.page], pageParams: [0] } : undefined,
    // Rankings change daily or when someone pays to refresh; polling only reads the cache.
    refetchInterval: 120_000,
    staleTime: 30_000,
  });
  const firstPage = q.isPlaceholderData ? undefined : q.data?.pages[0];
  useEffect(() => {
    if (firstPage?.videos.length) saveSnapshot(snapKey, firstPage);
  }, [firstPage, snapKey]);

  // Past the ranking, pages go on through every stored video, so one can appear twice: keep the first.
  const all = useMemo(() => {
    const ids = new Set<string>();
    return (q.data?.pages.flatMap((p) => p.videos) ?? []).filter(
      (v) => !ids.has(v.id) && !!ids.add(v.id),
    );
  }, [q.data]);
  // "Portrait Only": just the vertical ones.
  const videos = useMemo(() => (tallOnly ? all.filter((v) => isTall(v)) : all), [all, tallOnly]);
  const first = q.data?.pages[0];

  return (
    <AppShell
      headerLeft={
        <>
          <Link
            to="/settings"
            aria-label="Settings"
            className="grid size-11 shrink-0 place-items-center rounded-full border border-line bg-surface text-foreground transition-colors hover:bg-secondary"
          >
            <SlidersIcon className="size-5" />
          </Link>
          <PaidRefresh
            range={range}
            refreshedAt={first?.refreshedAt}
            onDone={() => q.refetch()}
            iconOnly
          />
        </>
      }
    >
      <section className="mx-auto max-w-6xl px-4 pt-4">
        {/* Not shown, but still the page's heading for search engines and screen readers. */}
        <h1 className="sr-only">{RANGE_TITLES[range]}</h1>
        <div className="flex items-center justify-between gap-2">
          <Segmented
            label="Time range"
            options={RANGE_OPTIONS}
            value={range}
            onChange={(r) => navigate({ search: (s) => ({ ...s, range: r }) })}
            compact
          />
          <div className="shrink-0">
            <SortMenu
              sort={sort}
              tallOnly={tallOnly}
              onSort={(v) => navigate({ search: (s) => ({ ...s, sort: v }) })}
              onTallOnly={(on) => updateSettings({ tallOnly: on })}
            />
          </div>
        </div>

        {q.isPending ? (
          <div className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
            {Array.from({ length: 15 }, (_, i) => (
              <TileSkeleton key={i} />
            ))}
          </div>
        ) : q.isError ? (
          <StatusMessage
            title="Couldn't load the ranking"
            action={
              <button type="button" className={pillButton} onClick={() => q.refetch()}>
                Try again
              </button>
            }
          >
            {q.error.message}
          </StatusMessage>
        ) : videos.length === 0 && all.length > 0 ? (
          <StatusMessage
            title="No tall videos here yet"
            action={
              <button
                type="button"
                className={pillButton}
                onClick={() => updateSettings({ tallOnly: false })}
              >
                Show all videos
              </button>
            }
          >
            None of the videos loaded so far are vertical. Try another time range, or turn off Tall
            videos only.
          </StatusMessage>
        ) : videos.length === 0 ? (
          <StatusMessage
            title={first?.error ? "The live source is offline" : "No videos yet"}
            action={
              <button type="button" className={pillButton} onClick={() => q.refetch()}>
                Check again
              </button>
            }
          >
            {first?.error
              ? "xvideo couldn't reach X just now. The ranking fills in automatically as soon as it's back."
              : "Nothing has crossed the like threshold in this window yet. Try a longer range."}
          </StatusMessage>
        ) : (
          <>
            <ol className="mt-4 grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
              {videos.map((v, i) => (
                <li key={v.id}>
                  <VideoTile
                    video={v}
                    rank={sort === "latest" ? undefined : i + 1}
                    onOpen={() => setOpen(i)}
                  />
                </li>
              ))}
            </ol>
            {q.hasNextPage && !q.isPlaceholderData && (
              <LoadMore
                busy={q.isFetchingNextPage}
                failed={q.isFetchNextPageError}
                onMore={() => void q.fetchNextPage()}
              />
            )}
          </>
        )}
      </section>
      <PlayerDialog videos={videos} index={open} onIndex={setOpen} />
      <div className="mx-auto max-w-6xl px-4 pb-32">
        <Explore />
      </div>
    </AppShell>
  );
}

/** Loads the next page as the viewer nears the bottom; a button only if loading failed. */
function LoadMore({
  busy,
  failed,
  onMore,
}: {
  busy: boolean;
  failed: boolean;
  onMore: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const more = useRef(onMore);
  useEffect(() => {
    more.current = onMore;
  }, [onMore]);
  useEffect(() => {
    const el = ref.current;
    if (!el || busy || failed) return;
    const io = new IntersectionObserver((e) => e[0]?.isIntersecting && more.current(), {
      rootMargin: "1200px 0px",
    });
    io.observe(el);
    return () => io.disconnect();
  }, [busy, failed]);
  return (
    <div ref={ref} className="flex min-h-24 items-center justify-center py-8">
      {failed ? (
        <button type="button" className={pillButton} onClick={onMore}>
          Try again
        </button>
      ) : (
        <Loader2
          aria-label="Loading more videos"
          className="size-6 animate-spin text-muted-foreground"
        />
      )}
    </div>
  );
}
