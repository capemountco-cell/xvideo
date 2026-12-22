import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { markUpstreamDown } from "@/lib/twitpic/upstream";
import { SeoPage } from "@/components/twitpic/SeoPage";
import {
  CREATOR_MIN_VIDEOS,
  SEO_TOPICS,
  canonical,
  compactCount,
  fetchCreator,
  isRemovedHandle,
  itemList,
  jsonLd,
  profilePage,
  seoHandle,
  type CreatorPageData,
} from "@/lib/twitpic/seo";

/**
 * /creator/<handle>: a creator's profile page, built only from their own public X posts. It names
 * them, shows their X bio, picture and own link (their link-in-bio), and their most viral videos.
 * It says plainly that it is xvideo's page about them, not theirs.
 */
export const Route = createFileRoute("/creator/$handle")({
  loader: async ({ params }) => {
    const handle = seoHandle(params.handle);
    // Taken off the site after a copyright notice: gone for good, not just empty.
    if (!handle || isRemovedHandle(handle)) throw notFound();
    let data: CreatorPageData = { videos: [], profile: null, related: [], topics: [] };
    let found: CreatorPageData | null = data;
    try {
      found = await fetchCreator(handle);
      if (found) data = found;
    } catch {
      // Renders with its links even when the list can't be read, as a 503 for search engines.
      markUpstreamDown();
    }
    // Taken off the site by the admin.
    if (!found) throw notFound();
    return { handle, ...data };
  },
  head: ({ loaderData }) => {
    if (!loaderData) return {};
    const { handle, videos, profile } = loaderData;
    // The handle as X spells it, for the canonical address.
    const spelled = profile?.handle ?? videos[0]?.author.handle ?? handle;
    const name = profile?.name || videos[0]?.author.name || `@${spelled}`;
    const path = `/creator/${spelled}`;
    const title = `${name} (@${spelled}): viral videos & latest clips on X — xvideo`;
    const description = (
      `Watch the most viral videos from ${name} (@${spelled}) on X, ranked by likes.` +
      (profile?.bio ? ` ${profile.bio}` : "")
    ).slice(0, 300);
    const picture = profile?.avatar ?? videos[0]?.video.poster ?? null;
    return {
      meta: [
        { title },
        { name: "description", content: description },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { property: "og:type", content: "profile" },
        ...(videos.length < CREATOR_MIN_VIDEOS
          ? [{ name: "robots", content: "noindex, follow" }]
          : []),
        ...(picture ? [{ property: "og:image", content: picture }] : []),
      ],
      links: [canonical(path)],
      scripts: [
        jsonLd(profilePage(path, spelled, profile)),
        jsonLd(itemList(`${name} (@${spelled}): most viral videos`, path, videos)),
      ],
    };
  },
  component: CreatorPage,
});

function CreatorPage() {
  const { handle, videos, profile, related, topics } = Route.useLoaderData();
  const spelled = profile?.handle ?? videos[0]?.author.handle ?? handle;
  const name = profile?.name || videos[0]?.author.name || `@${spelled}`;
  const avatar = profile?.avatar ?? videos[0]?.author.avatar ?? null;
  const [sort, setSort] = useState<"viral" | "latest">("viral");
  const shown = useMemo(
    () =>
      sort === "viral"
        ? videos
        : [...videos].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    [videos, sort],
  );
  const topicLinks = topics
    .map((slug) => SEO_TOPICS.find((t) => t.slug === slug))
    .filter((t): t is (typeof SEO_TOPICS)[number] => !!t);

  return (
    <SeoPage
      heading={name}
      blurb={`The most viral videos @${spelled} has posted on X, ranked by likes.`}
      videos={shown}
      empty="No videos from this creator here yet."
      after={
        related.length ? (
          <section className="mt-10">
            <h2 className="text-[18px] font-bold">Creators like {name}</h2>
            <ul className="mt-3 flex flex-wrap gap-2">
              {related.map((r) => (
                <li key={r.handle}>
                  <Link
                    to="/creator/$handle"
                    params={{ handle: r.handle }}
                    className="inline-block rounded-full bg-surface px-3 py-1.5 text-[14px] font-medium hover:bg-surface/70"
                  >
                    {r.name} <span className="text-muted-foreground">@{r.handle}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null
      }
    >
      <div className="mt-4 flex max-w-2xl items-start gap-4 rounded-2xl bg-surface p-4">
        {avatar ? (
          <img
            src={avatar}
            alt={name}
            width={72}
            height={72}
            className="h-[72px] w-[72px] shrink-0 rounded-full object-cover"
          />
        ) : null}
        <div className="min-w-0">
          <p className="text-[15px] font-semibold">
            @{spelled}
            {profile?.followers ? (
              <span className="ml-2 font-normal text-muted-foreground">
                {compactCount(profile.followers)} followers on X
              </span>
            ) : null}
          </p>
          {profile?.bio ? (
            <p className="mt-1 whitespace-pre-line text-[14px] leading-5">{profile.bio}</p>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2">
            <a
              href={`https://x.com/${spelled}`}
              target="_blank"
              rel="noopener nofollow"
              className="rounded-full bg-primary px-4 py-1.5 text-[14px] font-semibold text-primary-foreground hover:opacity-90"
            >
              Follow @{spelled} on X
            </a>
            {profile?.website ? (
              <a
                href={profile.website}
                target="_blank"
                rel="noopener nofollow ugc"
                className="rounded-full border px-4 py-1.5 text-[14px] font-semibold hover:bg-background"
              >
                {spelled}&apos;s links
              </a>
            ) : null}
          </div>
          {topicLinks.length ? (
            <p className="mt-3 text-[13px] text-muted-foreground">
              Posts about{" "}
              {topicLinks.map((t, i) => (
                <span key={t.slug}>
                  {i ? ", " : ""}
                  <Link
                    to="/topic/$slug"
                    params={{ slug: t.slug }}
                    className="font-medium text-foreground hover:underline"
                  >
                    {t.name}
                  </Link>
                </span>
              ))}
            </p>
          ) : null}
          <p className="mt-3 text-[12px] text-muted-foreground">
            Fan page by xvideo, built from @{spelled}&apos;s public posts on X. Not affiliated with
            or run by @{spelled}.
          </p>
        </div>
      </div>
      {videos.length > 1 ? (
        <div className="mt-5 flex gap-2" role="tablist" aria-label="Order">
          {(
            [
              ["viral", "Most viral"],
              ["latest", "Latest"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              role="tab"
              aria-selected={sort === k}
              onClick={() => setSort(k)}
              className={`rounded-full px-3 py-1.5 text-[14px] font-semibold ${
                sort === k ? "bg-foreground text-background" : "bg-surface"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}
    </SeoPage>
  );
}
