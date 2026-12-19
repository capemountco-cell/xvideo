import { createFileRoute, Link } from "@tanstack/react-router";
import { markUpstreamDown } from "@/lib/twitpic/upstream";
import { AppShell } from "@/components/twitpic/AppShell";
import { Explore } from "@/components/twitpic/SeoPage";
import { STAR_MIN_VIDEOS, canonical, fetchStars, type Star } from "@/lib/twitpic/seo";

const HEADING = "Performers' own videos on X";
const BLURB =
  "Videos performers post on X from their own accounts, one page each, most liked first.";

type Listed = Star & { handle: string; videos: number };

/** /stars: every performer whose own X account was found, linking to their page. */
export const Route = createFileRoute("/stars/")({
  loader: async (): Promise<{ stars: Listed[] }> => {
    try {
      return { stars: await fetchStars() };
    } catch {
      markUpstreamDown();
      return { stars: [] };
    }
  },
  head: ({ loaderData }) => ({
    meta: [
      { title: `${HEADING} — xvideo` },
      { name: "description", content: BLURB },
      { property: "og:title", content: `${HEADING} — xvideo` },
      { property: "og:description", content: BLURB },
      ...((loaderData?.stars.filter((s) => s.videos >= STAR_MIN_VIDEOS).length ?? 0) === 0
        ? [{ name: "robots", content: "noindex, follow" }]
        : []),
    ],
    links: [canonical("/stars")],
  }),
  component: StarsPage,
});

function StarsPage() {
  const { stars } = Route.useLoaderData();
  const listed = [...stars].sort((a, b) => b.videos - a.videos || a.name.localeCompare(b.name));
  return (
    <AppShell>
      <main className="mx-auto max-w-3xl px-4 pb-32 pt-6">
        <h1 className="text-[28px] font-extrabold leading-tight tracking-tight md:text-[34px]">
          {HEADING}
        </h1>
        <p className="mt-2 text-[15px] leading-6 text-muted-foreground">{BLURB}</p>
        {listed.length ? (
          <ul className="mt-4 divide-y divide-line/60 rounded-2xl border border-line/60">
            {listed.map((s) => (
              <li key={s.slug}>
                <Link
                  to="/star/$slug"
                  params={{ slug: s.slug }}
                  className="flex min-h-14 items-center justify-between gap-3 px-4 py-3 hover:bg-surface"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-[16px] font-semibold">{s.name}</span>
                    <span className="text-[13px] text-muted-foreground">@{s.handle}</span>
                  </span>
                  <span className="shrink-0 text-[13px] text-muted-foreground">
                    {s.videos} {s.videos === 1 ? "video" : "videos"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-6 rounded-2xl bg-surface px-4 py-6 text-center text-muted-foreground">
            Performers' accounts are being looked up. Check back soon.
          </p>
        )}
        <Explore />
      </main>
    </AppShell>
  );
}
