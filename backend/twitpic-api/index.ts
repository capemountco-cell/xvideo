// twitpic-api: public read API for the xvideo iOS and web apps.
//
//   GET  ?action=feed&range=live|24h|3d|7d&sort=trending|likes|views|latest&limit=30&offset=0
//        &safe=1 (X-safe only, default) | 0 (everything) | only (only videos X marks sensitive)
//        &adult=hide (default) | show | only   (18+ adult videos, a part of the sensitive ones)
//   GET  ?action=video&id=<tweet id>
//   GET  ?action=health
//   GET  ?action=topics                                         → {"topics": [names], "refreshedAt"}
//   GET  ?action=suggest&q=…                                    → {"suggestions": [text]} (autocomplete, free)
//   POST ?action=vote      {"id", "voter", "on"}               → {"votes"}
//   Coins (header X-Twitpic-Device: <install uuid>, the device's wallet key):
//   GET  ?action=wallet                                         → {"balance", "costs", "packs", ...}
//   POST ?action=search    {"q", "safe", "adult"}  (free while today's shared pool lasts, then 1 coin)
//                                                               → {"query", "videos", "balance", "free"}
//   POST ?action=refresh   {"range"}            (2 coins)       → {"refreshedAt", "balance"}
//   POST ?action=checkout  {"pack", "platform": "web"|"ios"}    → {"url"}   (Stripe Checkout)
//   POST ?action=claim     {"sessionId"}                        → {"balance", "added"}
//   GET  ?action=checkout_done&session_id=…  (iOS return page: redirects to twitpic://coins?…)
//   POST ?action=view      {"id"}   (counts one site view per device per video per day)
//   POST ?action=events    {"events": [{"kind", "id"?, "value"?, "q"?}]}  (engagement → taste profile)
//   GET  ?action=foryou&limit=30&safe=…&adult=…&exclude=<ids>  (personalized ranking of stored videos)
//   POST ?action=taste_reset                             (forgets this device's events and taste)
//   POST ?action=unlock    {"feature": "people"}  (one-time coins) → {"balance", "unlocks"}
//   feed / foryou take people=female|male once this device has unlocked "people".
//   Admin center: one account, password + PIN; the first visitor creates it.
//   POST ?action=admin_status → {"exists"} · admin_setup / admin_login {"password","pin"} → {"token"}
//   With header X-Admin-Token: admin_stats {"days"} · admin_limits {"limits"} · admin_refresh {"range"}
//   · admin_grant {"device","coins"} · admin_change {"password","pin","newPassword","newPin"} · admin_logout
//
// Trending windows are pulled from GetXAPI (advanced search, native videos only) once a day, or when a viewer pays for a refresh, cached in
// public.twitpic_videos and served from there. Spending is capped at the admin-set daily credit cap.
// The X data and Stripe keys (GETXAPI_KEY, STRIPE_SECRET_KEY) stay in this
// function's secrets and never reach a device.
// Sensitive videos are checked for 18+ adult content by OpenAI's free moderation model, judged on
// the poster (the caption only supports it), once each (XVIDEO_OPENAI_API_KEY, this app's own key); the answer
// is stored in twitpic_videos.adult.
import {
  DEFAULT_LIMITS,
  parseLimits,
  CALL_CREDITS,
  getxRequest,
  retryWaitMs,
  harvestPlan,
  harvestQuery,
  parseUserInfo,
  creatorTopics,
  type CreatorProfile,
  findPack,
  isAllowedOrigin,
  isCheckoutSessionId,
  RANGES,
  isVoterId,
  fromRow,
  SUGGESTIVE_SCORE,
  SEO_WHERE,
  seoTopic,
  seoHandle,
  seoIndexable,
  isRemovedHandle,
  SEO_TOPICS,
  SEO_BLOCKED_TAGS,
  seoSafe,
  parseTrendsRss,
  mergeTopics,
  parseWeek,
  weekStart,
  weekEnd,
  median,
  type SearchTrend,
  fxStatusToVideo,
  fxVideo,
  toVideo,
  tweetId,
  parseRange,
  parseSearchPage,
  parseSort,
  parseSafety,
  parseAdult,
  contentPlan,
  allowedBy,
  sizedPoster,
  searchKey,
  localSearchFilter,
  rankByRelevance,
  relevantOnly,
  searchQuery,
  sortVideos,
  capDiversity,
  spreadStories,
  STORY_GAP,
  dedupeVideos,
  posterHashes,
  needsPosterHash,
  drawPlayButton,
  SCENE_PREFIX,
  splitTags,
  colorSignature,
  tinyPoster,
  interleave,
  toRow,
  parseLookAnswer,
  VISUAL_TAGS,
  REMOVED_TAG,
  posterReplaced,
  notReallyAdult,
  adultBar,
  TOPICS,
  parseTopics,
  topicWhere,
  rankPeople,
  namesSearch,
  parsePairing,
  topicCost,
  type Topic,
  type TopicLevels,
  parsePeopleFilter,
  type People,
  type PeopleFilter,
  type TasteEvent,
  mergeSuggestions,
  parseGoogleSuggest,
  searchesFromKeys,
  suggestInput,
  truncatedIdRanges,
  trendingQuery,
  trendNames,
  hashSecret,
  verifySecret,
  newSessionToken,
  tokenHash,
  passwordProblem,
  pinProblem,
  parseEvents,
  sensualIntent,
  sensualQueries,
  sensualTerms,
  sensualFirst,
  matchesSensual,
  tasteDeltas,
  videoFeatures,
  notRepeatsOf,
  strictRepeatsOf,
  fillWithFavourites,
  REWATCH_AFTER_H,
  EXPLORE_SLOTS,
  kindAffinity,
  STARS,
  STAR_HANDLES,
  STAR_MIN_VIDEOS,
  CREATOR_MIN_VIDEOS,
  TREND_MIN_VIDEOS,
  pickStarAccount,
  starBySlug,
  type Star,
  segmentAffinity,
  segmentOf,
  segmentWhere,
  engagementOf,
  kindOf,
  type Kind,
  rankForYou,
  relatedCount,
  spacedOutAuthors,
  type Limits,
  type Range,
  type Safety,
  type Row,
  type Video,
  coinUsage,
  type CoinUsage,
  type LedgerRow,
} from "./parse.ts";
import jpeg from "npm:jpeg-js@0.4.4";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
/** X data comes from GetXAPI (api.getxapi.com). */
const API_KEY = Deno.env.get("GETXAPI_KEY") ?? "";
const STRIPE_KEY = Deno.env.get("STRIPE_SECRET_KEY") ?? "";
const EXTRA_ORIGINS = (Deno.env.get("TWITPIC_SITE_ORIGINS") ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const SELF_URL = `${SUPABASE_URL}/functions/v1/twitpic-api`;

// ---------- limits (editable in the admin center) ----------

let limitsCache: { at: number; value: Limits } | null = null;

async function getLimits(): Promise<Limits> {
  if (limitsCache && Date.now() - limitsCache.at < 15_000) return limitsCache.value;
  let value = DEFAULT_LIMITS;
  try {
    const r = await db("twitpic_settings?id=eq.1&select=limits");
    if (r.ok) value = parseLimits(((await r.json()) as { limits: unknown }[])[0]?.limits ?? {});
  } catch (e) {
    console.error("limits", e);
  }
  limitsCache = { at: Date.now(), value };
  return value;
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "apikey, authorization, content-type, x-client-info, x-twitpic-device, x-admin-token",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

function json(body: unknown, status = 200, maxAge = 0): Response {
  const headers: Record<string, string> = { ...CORS, "Content-Type": "application/json" };
  if (maxAge > 0) headers["Cache-Control"] = `public, max-age=${maxAge}`;
  return new Response(JSON.stringify(body), { status, headers });
}

const db = (path: string, init: RequestInit = {}) =>
  fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });

/** The database returns at most this many rows per request. */
const DB_PAGE = 1000;

/**
 * Every row of a GET (up to `max`), read a page at a time: one request alone stops at 1000 rows,
 * which silently cut off a device's history once it passed 1000 events. `path` must be ordered.
 */
async function dbAll<T>(path: string, max = 10_000): Promise<T[]> {
  const out: T[] = [];
  for (let offset = 0; offset < max; offset += DB_PAGE * 4) {
    const pages = await Promise.all(
      [0, 1, 2, 3]
        .map((i) => offset + i * DB_PAGE)
        .filter((o) => o < max)
        .map(async (o) => {
          const r = await db(`${path}&limit=${DB_PAGE}&offset=${o}`);
          return r.ok ? ((await r.json()) as T[]) : [];
        }),
    );
    for (const page of pages) out.push(...page);
    if (pages.some((page) => page.length < DB_PAGE)) break;
  }
  return out;
}

// ---------- in-memory cache (stale-while-revalidate) ----------

/**
 * Answers that are the same for every viewer (a ranking page, the For You candidate pool) are kept
 * in this isolate's memory. Within `freshMs` they are served as they are; until `staleMs` they are
 * still served at once while one background reload replaces them; after that the caller waits.
 * A cold isolate starts empty, so this only ever makes a request faster, never different in kind.
 */
type Memo = { at: number; value?: unknown; loading?: Promise<unknown> };
const memo = new Map<string, Memo>();
const MEMO_MAX = 400;

function background(job: Promise<unknown>): void {
  const rt = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime;
  if (rt) rt.waitUntil(job);
}

function cached<T>(
  key: string,
  freshMs: number,
  staleMs: number,
  load: () => Promise<T>,
): Promise<T> {
  const now = Date.now();
  const hit = memo.get(key);
  const reload = (): Promise<T> => {
    const entry = memo.get(key) ?? { at: 0 };
    if (entry.loading) return entry.loading as Promise<T>;
    const job = load()
      .then((value) => {
        memo.delete(key);
        memo.set(key, { at: Date.now(), value });
        while (memo.size > MEMO_MAX) memo.delete(memo.keys().next().value!);
        return value;
      })
      .finally(() => {
        const e = memo.get(key);
        if (e?.loading === job) delete e.loading;
      });
    memo.set(key, { ...entry, loading: job });
    return job;
  };
  if (hit && "value" in hit) {
    const age = now - hit.at;
    if (age < freshMs) return Promise.resolve(hit.value as T);
    if (age < staleMs) {
      background(reload().catch((e) => console.error("memo", key, String(e))));
      return Promise.resolve(hit.value as T);
    }
  }
  return reload();
}

// ---------- X data (GetXAPI) ----------

/** GetXAPI calls in flight at once from this server: bursts beyond this get 429 "try again shortly". */
const GETX_PARALLEL = 4;
let getxActive = 0;
const getxWaiting: (() => void)[] = [];

async function getxSlot(): Promise<() => void> {
  if (getxActive >= GETX_PARALLEL) await new Promise<void>((r) => getxWaiting.push(r));
  getxActive++;
  return () => {
    getxActive--;
    getxWaiting.shift()?.();
  };
}

/**
 * One GET to GetXAPI: at most GETX_PARALLEL at once, retried on 429/502/503 after the wait GetXAPI
 * asks for (retry_after), never past the deadline. Returns the last answer (ok or not), or null if
 * nothing came back.
 */
async function getxFetch(
  path: string,
  params: Record<string, string>,
  deadline: number,
  { attempts = 5, timeoutMs = 15000 } = {},
): Promise<Response | null> {
  const { url, headers } = getxRequest(path, params, API_KEY);
  let wait = 0;
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (deadline - Date.now() < wait + 1500) return null;
    if (wait) await new Promise((r) => setTimeout(r, wait));
    const release = await getxSlot();
    let res: Response;
    try {
      res = await fetch(url, {
        headers,
        signal: AbortSignal.timeout(Math.min(timeoutMs, deadline - Date.now())),
      });
    } catch (e) {
      console.error("getx fetch", path, String(e));
      wait = Math.max(wait * 2, 500);
      continue;
    } finally {
      release();
    }
    if (res.ok || attempt === attempts - 1) return res;
    const text = await res.text();
    const next = retryWaitMs(res.status, text, Math.max(wait * 2, 400));
    if (next === null) return new Response(text, { status: res.status });
    console.log(`getx ${res.status} ${path}: retry in ${next}ms`);
    wait = next;
  }
  return null;
}

/** A search may read this many times its page setting when it has to dig back in time. */
const DIG_FACTOR = 3;
/** How many times one search starts again further back. */
const MAX_RESTARTS = 8;
/** How far back each restart of a Top search moves (30 days). */
const TOP_STEP_S = 30 * 86_400;

/** The second just before the oldest post found so far (unix time), or null if none has a date. */
function oldestSecond(tweets: J[], found: Map<string, Video>): number | null {
  let min = Infinity;
  for (const t of tweets) {
    const ms = Date.parse(t?.createdAt ?? "");
    if (ms < min) min = ms;
  }
  for (const v of found.values()) {
    const ms = Date.parse(v.createdAt);
    if (ms < min) min = ms;
  }
  return Number.isFinite(min) ? Math.floor(min / 1000) - 1 : null;
}

async function searchTwitter(
  query: string,
  queryType: "Top" | "Latest",
  pages: number,
  /** When to give up (ms since epoch). Searches pass one so the app gets an answer in time. */
  deadline = Date.now() + 60_000,
  /** Searches dig back in time when X runs out of pages; the feed's dated windows don't. */
  dig = false,
): Promise<Video[]> {
  if (!API_KEY) throw new Error("GETXAPI_KEY is not set");
  const all = new Map<string, Video>();
  let cursor = "";
  // X hands out only a few pages per search (often one or two), then says there are no more though
  // there are. When it stops, the same search starts again before the oldest post found so far
  // (until_time:), and so on back in time, until the pages or the clock run out.
  let ask = query;
  let restarts = 0;
  let until: number | null = null;
  const limit = dig ? pages * DIG_FACTOR : pages;
  for (let p = 0; p < limit; p++) {
    const lim = await getLimits();
    if (lim.paused || (await creditsToday()) >= lim.dailyCreditCap) {
      if (p === 0) throw new BudgetError();
      break;
    }
    // GetXAPI answers 502 when X hiccups (not billed), and 503 or 429 under load: getxFetch waits
    // as asked and retries, but never past the deadline (the app is waiting).
    const res = await getxFetch(
      "/twitter/tweet/advanced_search",
      { q: ask, product: queryType, cursor },
      deadline,
      { attempts: 7 },
    );
    if (!res || !res.ok) {
      const msg = res ? `${res.status} ${(await res.text()).slice(0, 200)}` : "no response";
      if (p === 0) throw new Error(`GetXAPI: ${msg}`);
      break;
    }
    const body = await res.json();
    await addCredits(CALL_CREDITS);
    const page = parseSearchPage(body);
    const before = all.size;
    for (const v of page.videos) all.set(v.id, v);
    const enriched = await enrich(page.missing, deadline);
    for (const v of enriched) all.set(v.id, v);
    const tweets: J[] = Array.isArray(body?.tweets) ? body.tweets : [];
    // One line per page, so a thin search can be traced to X, the video check or the clock.
    console.log(
      `search ${queryType} p${p + 1}: tweets=${Array.isArray(body?.tweets) ? body.tweets.length : 0} ` +
        `videos=${page.videos.length} missing=${page.missing.length} enriched=${enriched.length} ` +
        `next=${!!page.nextCursor} left=${deadline - Date.now()}ms q=${ask.slice(0, 100)}`,
    );
    if (deadline - Date.now() < 5000) break;
    if (page.nextCursor && tweets.length) {
      cursor = page.nextCursor;
      continue;
    }
    // Out of pages: dig further back. A search whose first pull found nothing stops; so does a Latest
    // restart that found nothing new (there is nothing older). A month of Top can be empty though
    // older months aren't, so Top keeps stepping.
    // Latest is newest first, so the next start is just before the oldest post found. Top is by
    // popularity across all time, so it steps back a month at a time instead.
    const next: number | null =
      queryType === "Latest"
        ? oldestSecond(tweets, all)
        : (until ?? Math.floor(Date.now() / 1000)) - TOP_STEP_S;
    const nothingNew = cursor === "" && all.size === before;
    if (!dig || next === null || restarts >= MAX_RESTARTS) break;
    if (nothingNew && (restarts === 0 || queryType === "Latest")) break;
    restarts++;
    until = next;
    ask = `${query} until_time:${until}`;
    cursor = "";
  }
  return [...all.values()];
}

// ---------- accounts that match a search (X hides their posts from search, not their profiles) ----------

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = any;

/** How many matching accounts a search reads; each costs one timeline page (up to 20 posts). */
const CREATOR_ACCOUNTS = 6;
/** A sensual search reads more: X keeps most adult accounts' posts out of search. */
const SENSUAL_CREATOR_ACCOUNTS = 12;
/** After the image check, the authors of passing results not read yet whose profiles are read too. */
const PROFILE_READS = 8;

/** One GET to GetXAPI (see getxFetch), parsed. Null on failure. */
async function twitterGet(
  path: string,
  params: Record<string, string>,
  deadline: number,
): Promise<J | null> {
  const res = await getxFetch(path, params, deadline, { attempts: 4, timeoutMs: 10000 });
  if (!res?.ok) {
    await res?.body?.cancel();
    return null;
  }
  return (await res.json().catch(() => null)) as J | null;
}

/**
 * Videos from the accounts that match a search. X's search leaves out posts it treats as sensitive,
 * and most adult accounts are flagged as a whole, so a search like "sloppy blowjob" finds almost
 * nothing even though those accounts post it daily. Their profile timelines are not filtered: this
 * finds accounts by name and bio (X's people search), adds the authors of stored 18+ videos that
 * match, and reads one timeline page of each. Returns the videos and the accounts' handles.
 */
async function creatorVideos(
  raw: string,
  deadline: number,
  /** A sensual search's forms: stored 18+ videos holding any of them name more accounts to read. */
  terms: string[] = [],
): Promise<{ videos: Video[]; handles: Set<string> }> {
  const handles = new Set<string>();
  const lim = await getLimits();
  if (!API_KEY || lim.paused || (await creditsToday()) >= lim.dailyCreditCap) {
    return { videos: [], handles };
  }
  const filter = localSearchFilter(raw);
  const words = terms.filter((t) => /^[\p{L}\p{N}]{5,30}$/u.test(t)).slice(0, 12);
  const [people, stored, themed] = await Promise.all([
    twitterGet("/twitter/user/search", { q: raw.slice(0, 100) }, deadline),
    filter
      ? db(
          `twitpic_videos?select=author_handle&${filter}&adult=is.true&hidden=is.false&order=likes.desc&limit=40`,
        )
          .then((r) => (r.ok ? (r.json() as Promise<{ author_handle: string }[]>) : []))
          .catch(() => [])
      : Promise.resolve([] as { author_handle: string }[]),
    words.length
      ? db(
          `twitpic_videos?select=author_handle&adult=is.true&hidden=is.false` +
            `&or=(${words.map((w) => `text.ilike.*${w}*`).join(",")})&order=like_count.desc&limit=80`,
        )
          .then((r) => (r.ok ? (r.json() as Promise<{ author_handle: string }[]>) : []))
          .catch(() => [])
      : Promise.resolve([] as { author_handle: string }[]),
  ]);
  const most = words.length ? SENSUAL_CREATOR_ACCOUNTS : CREATOR_ACCOUNTS;
  const users: J[] = Array.isArray(people?.users) ? people.users : [];
  if (people) await addCredits(CALL_CREDITS);
  const picks: { userId?: string; userName: string }[] = [];
  const seen = new Set<string>();
  const add = (pick: { userId?: string; userName: string }) => {
    const h = pick.userName.toLowerCase();
    if (!h || seen.has(h) || picks.length >= most) return;
    seen.add(h);
    picks.push(pick);
  };
  // Accounts named by the search come first (the person searched for), then stored adult authors
  // (known to post videos), then X's other people matches, those holding more of the words first.
  const ranked = rankPeople(
    users.filter((u) => (u?.screen_name || u?.userName) && u?.id),
    raw,
  );
  const pick = (u: J) => ({ userId: String(u.id), userName: String(u.screen_name || u.userName) });
  for (const u of ranked) if (namesSearch(u, raw)) add(pick(u));
  for (const r of stored) add({ userName: r.author_handle });
  for (const r of themed) add({ userName: r.author_handle });
  for (const u of ranked) add(pick(u));

  const videos = await readTimelines(picks, deadline, handles);
  console.log(
    `creators q=${raw.slice(0, 60)} people=${users.length} stored=${stored.length} read=${picks.length} ` +
      `videos=${videos.length} with=${[...handles].join(",").slice(0, 200)}`,
  );
  return { videos, handles };
}

/** Reads one timeline page of each account; the handles of those with videos go into `handles`. */
async function readTimelines(
  picks: { userId?: string; userName: string }[],
  deadline: number,
  handles: Set<string>,
): Promise<Video[]> {
  const pages = await Promise.all(
    picks.map(async (pick) => {
      const body = pick.userId
        ? await twitterGet("/twitter/user/tweets", { userId: pick.userId }, deadline)
        : await twitterGet("/twitter/user/tweets", { userName: pick.userName }, deadline);
      const tweets: J[] = Array.isArray(body?.tweets)
        ? body.tweets
        : Array.isArray(body?.data?.tweets)
          ? body.data.tweets
          : [];
      if (body) await addCredits(CALL_CREDITS);
      const page = parseSearchPage({ tweets });
      if (page.videos.length) handles.add(pick.userName.toLowerCase());
      return page.videos;
    }),
  );
  return pages.flat();
}

// ---------- trending topics (search suggestions) ----------

const TRENDS_KEY = "trends:us";
/** X's trends move hourly; one pull an hour costs about 30 trends' worth of credits. */
const TRENDS_REFRESH_MIN = 60;

/** Pulls X's US trends (WOEID 23424977) into twitpic_fetches, the names kept in tweet_ids. */
async function refreshTrends(): Promise<void> {
  try {
    const lim = await getLimits();
    if (!API_KEY || lim.paused || (await creditsToday()) >= lim.dailyCreditCap) return;
    const r = await getxFetch(
      "/twitter/trends",
      { woeid: "23424977", count: "30" },
      Date.now() + 20000,
      { attempts: 3 },
    );
    if (!r) throw new Error("trends: no response");
    const body = await r.json().catch(() => null);
    const list: unknown[] = Array.isArray(body?.trends) ? body.trends : [];
    await addCredits(CALL_CREDITS);
    const names = trendNames(list);
    if (!r.ok || !names.length)
      throw new Error(`trends ${r.status} ${body?.msg ?? body?.error ?? ""}`.trim());
    await recordFetch(TRENDS_KEY, names, null, TRENDS_REFRESH_MIN);
  } catch (e) {
    console.error("trends", e);
    // Keep the last good list; just let the next request try again soon.
    await db(`twitpic_fetches?fetch_key=eq.${encodeURIComponent(TRENDS_KEY)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        fetched_at: new Date(Date.now() - (TRENDS_REFRESH_MIN - 5) * 60_000).toISOString(),
      }),
    });
  }
}

/**
 * Search autocomplete, free: past xvideo searches that found videos, then Google's suggestions.
 * Spends no coins and no GetXAPI credits.
 */
async function suggest(p: URLSearchParams): Promise<Response> {
  const q = suggestInput(p.get("q"));
  if (!q) return json({ suggestions: [] }, 200, 3600);
  const like = q
    .toLowerCase()
    .replace(/[%_*,()"\\]/g, " ")
    .trim();
  const [ours, google] = await Promise.all([
    like
      ? db(
          `twitpic_fetches?select=fetch_key&fetch_key=like.${encodeURIComponent(`search:${like}*`)}` +
            `&tweet_ids=neq.%7B%7D&order=fetched_at.desc&limit=12`,
        )
          .then(async (r) => (r.ok ? ((await r.json()) as { fetch_key: string }[]) : []))
          .then((rows) => searchesFromKeys(rows.map((r) => r.fetch_key)))
          .catch(() => [] as string[])
      : Promise.resolve([] as string[]),
    fetch(
      `https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&hl=en&ie=utf-8&oe=utf-8&q=${encodeURIComponent(q)}`,
      { headers: { "User-Agent": "twitpic-api/1.0" }, signal: AbortSignal.timeout(2500) },
    )
      .then(async (r) => (r.ok ? parseGoogleSuggest(JSON.parse(await r.text())) : []))
      .catch(() => [] as string[]),
  ]);
  return json({ suggestions: mergeSuggestions(q, ours, google) }, 200, 3600);
}

async function topics(): Promise<Response> {
  const state = await getFetch(TRENDS_KEY);
  const ageMin = state ? (Date.now() - Date.parse(state.fetched_at)) / 60_000 : Infinity;
  if (ageMin > TRENDS_REFRESH_MIN && (await claim(TRENDS_KEY, TRENDS_REFRESH_MIN))) {
    if (!state?.tweet_ids?.length) await refreshTrends();
    else {
      const rt = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } })
        .EdgeRuntime;
      if (rt) rt.waitUntil(refreshTrends());
      else void refreshTrends();
    }
  }
  // Google's searches for today come first (only those that found videos), X's US trends fill in.
  background(trendStep().catch((e) => console.error("gtrends", e)));
  const [now, google] = await Promise.all([getFetch(TRENDS_KEY), todaysTrendsWithVideos()]);
  const names = mergeTopics(google, now?.tweet_ids ?? []);
  return json(
    { topics: names, refreshedAt: names.length ? (now?.fetched_at ?? null) : null },
    200,
    300,
  );
}

/** Today's Google Trends searches with how many videos each found, in Google's order. */
async function todaysTrendsWithVideos(): Promise<{ q: string; videos: number }[]> {
  const today = readTrends(await getFetch(GT_LIST));
  if (!today.length) return [];
  const keys = today.map((t) => `"gtrend:${t.slug}"`).join(",");
  const r = await db(`twitpic_fetches?select=fetch_key,tweet_ids&fetch_key=in.(${keys})`);
  const counts = new Map<string, number>();
  if (r.ok)
    for (const f of (await r.json()) as { fetch_key: string; tweet_ids: string[] }[])
      counts.set(f.fetch_key.slice("gtrend:".length), f.tweet_ids.length);
  return today.map((t) => ({ q: t.q, videos: counts.get(t.slug) ?? 0 }));
}

// ---------- daily warm-up of the most searched words ----------

/** The search keys pulled by the warm-up, kept for a day (tweet_ids). */
const WARM_KEY = "warm:daily";
/** The words still to pull in the current round (tweet_ids); fetched_at is when the round began. */
const WARM_QUEUE = "warm:queue";
/** Held while one warm-up search runs, so visits don't start several at once. */
const WARM_LOCK = "warm:lock";
/** How often the most searched words are pulled again, and how long such a pull is kept. */
const WARM_EVERY_MIN = 24 * 60;
const WARM_KEEP_MIN = WARM_EVERY_MIN + 60;
/** How many of the most searched words (over the last week) are kept warm. */
const WARM_TOP = 20;
/** The device the warm-up searches as (it holds no coins and is never charged). */
const WARM_DEVICE = "00000000-0000-4000-8000-00000000a11d";

let warmCache: { at: number; keys: Set<string> } | null = null;

/** The search keys the warm-up has pulled (read at most once every 10 minutes). */
async function warmKeys(): Promise<Set<string>> {
  if (warmCache && Date.now() - warmCache.at < 10 * 60_000) return warmCache.keys;
  const state = await getFetch(WARM_KEY).catch(() => null);
  warmCache = { at: Date.now(), keys: new Set(state?.tweet_ids ?? []) };
  return warmCache.keys;
}

async function saveFetchIds(key: string, ids: string[], fetchedAt?: string): Promise<void> {
  await db("twitpic_fetches?on_conflict=fetch_key", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({
      fetch_key: key,
      tweet_ids: ids,
      ...(fetchedAt ? { fetched_at: fetchedAt } : {}),
    }),
  });
}

/** The week's most searched words, most searched first. */
async function topSearches(): Promise<string[]> {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const r = await db(
    `twitpic_search_log?select=query&created_at=gte.${encodeURIComponent(since)}&order=created_at.desc&limit=20000`,
  );
  if (!r.ok) return [];
  const counts = new Map<string, { q: string; n: number }>();
  for (const { query } of (await r.json()) as { query: string }[]) {
    const k = searchKey(query ?? "");
    if (k === searchKey("")) continue;
    const c = counts.get(k) ?? { q: query.trim(), n: 0 };
    c.n++;
    counts.set(k, c);
  }
  return [...counts.values()]
    .sort((a, b) => b.n - a.n)
    .slice(0, WARM_TOP)
    .map((c) => c.q);
}

/**
 * The daily warm-up, a step per visit: the server stops background work after well under a minute,
 * so each For you visit pulls at most one of the day's most searched words (as an 18+ viewer would
 * search it), at most one at a time, until the round is done. A new round starts a day after the
 * last began.
 */
async function warmStep(): Promise<void> {
  if (!API_KEY) return;
  let queue = await getFetch(WARM_QUEUE).catch(() => null);
  const ageMin = queue ? (Date.now() - Date.parse(queue.fetched_at)) / 60_000 : Infinity;
  const due = ageMin >= WARM_EVERY_MIN;
  if (!due && !queue?.tweet_ids.length) return;
  // One search runs at a time; a lock left by a cut-off run frees itself after two minutes.
  if (!(await claim(WARM_LOCK, 2))) return;
  try {
    if (due) {
      await saveFetchIds(WARM_QUEUE, await topSearches(), new Date().toISOString());
      queue = await getFetch(WARM_QUEUE);
    }
    const q = queue?.tweet_ids[0];
    if (!q) return;
    // Taken off the queue first: a word that fails isn't retried all day.
    await saveFetchIds(WARM_QUEUE, queue!.tweet_ids.slice(1));
    const res = await search(
      new Request("http://warm/?action=search", {
        method: "POST",
        headers: { "X-Twitpic-Device": WARM_DEVICE, "Content-Type": "application/json" },
        body: JSON.stringify({ q, adult: "show" }),
      }),
      true,
    ).catch(() => null);
    await res?.body?.cancel();
    if (res?.ok) {
      const warmed = await getFetch(WARM_KEY).catch(() => null);
      const keys = [searchKey(q), ...(warmed?.tweet_ids ?? []).filter((k) => k !== searchKey(q))];
      await saveFetchIds(WARM_KEY, keys.slice(0, WARM_TOP * 2));
      warmCache = null;
    }
    console.log(`warm: ${q} ${res?.status ?? "failed"}, ${queue!.tweet_ids.length - 1} left`);
  } finally {
    // Free the lock for the next visit.
    await db(`twitpic_fetches?fetch_key=eq.${encodeURIComponent(WARM_LOCK)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ fetched_at: "1970-01-01T00:00:00Z" }),
    }).catch(() => null);
  }
}

/** The day's GetXAPI budget is used up; nothing was fetched or charged. */
class BudgetError extends Error {
  constructor() {
    super("budget: daily GetXAPI credit cap reached");
  }
}

async function creditsToday(): Promise<number> {
  const day = new Date().toISOString().slice(0, 10);
  const r = await db(`twitpic_credit_spend?day=eq.${day}&select=credits`);
  if (!r.ok) return 0;
  return Number(((await r.json()) as { credits: number }[])[0]?.credits ?? 0);
}

async function addCredits(n: number): Promise<void> {
  const r = await db("rpc/twitpic_add_credits", {
    method: "POST",
    body: JSON.stringify({ p_credits: n }),
  });
  if (!r.ok) console.error("add credits", r.status, await r.text());
}

/** Looks up the MP4 for tweets whose search result had no media fields (free fxtwitter API), 6 at a time. */
async function enrich(tweets: unknown[], deadline = Date.now() + 60_000): Promise<Video[]> {
  const out: Video[] = [];
  // Up to 20 lookups at once: one search page in a single round trip, so paging isn't held up.
  for (let i = 0; i < tweets.length; i += 20) {
    const left = deadline - Date.now();
    if (left < 1500) break;
    const batch = tweets.slice(i, i + 20);
    const found = await Promise.all(
      batch.map(async (t) => {
        try {
          const r = await fetch(`https://api.fxtwitter.com/status/${tweetId(t)}`, {
            headers: { "User-Agent": "twitpic-api/1.0" },
            signal: AbortSignal.timeout(Math.min(8000, left - 500)),
          });
          return r.ok ? toVideo(t, fxVideo(await r.json())) : null;
        } catch {
          return null;
        }
      }),
    );
    for (const v of found) if (v) out.push(v);
  }
  return out;
}

// ---------- removed creators ----------

/** Creators the admin removed (lower case), read from twitpic_creators at most once a minute. */
let removedByAdmin = { at: 0, set: new Set<string>() };

async function loadRemoved(): Promise<void> {
  if (Date.now() - removedByAdmin.at < 60_000) return;
  removedByAdmin.at = Date.now();
  const r = await db("twitpic_creators?removed=is.true&select=handle&limit=10000");
  if (r.ok) {
    const rows = (await r.json()) as { handle: string }[];
    removedByAdmin = { at: Date.now(), set: new Set(rows.map((x) => x.handle)) };
  }
}

/**
 * An account off the site: removed after a copyright notice (REMOVED_HANDLES), or by the admin.
 * Either way it has no page, none of its videos show anywhere and none are stored again.
 */
function isRemoved(handle: string | null | undefined): boolean {
  return isRemovedHandle(handle) || (!!handle && removedByAdmin.set.has(handle.toLowerCase()));
}

// ---------- cache ----------

/** Saves videos. `sensitive` marks them as X-sensitive (they came from a "-filter:safe" search). */
async function upsertVideos(all: Video[], sensitive = false): Promise<void> {
  const videos = all.filter((v) => !isRemoved(v.author.handle));
  if (!videos.length) return;
  const now = new Date().toISOString();
  const r = await db("twitpic_videos?on_conflict=tweet_id", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(
      videos.map((v) => ({ ...toRow(v), updated_at: now, ...(sensitive ? { sensitive } : {}) })),
    ),
  });
  if (!r.ok) console.error("upsert", r.status, await r.text());
  // Every new video gets the 18+ check: many adult teasers aren't marked sensitive by X.
  else checkAdultLater(videos.map((v) => v.id));
}

type Fetch = { fetch_key: string; tweet_ids: string[]; fetched_at: string; error: string | null };

async function getFetch(key: string): Promise<Fetch | null> {
  const r = await db(`twitpic_fetches?fetch_key=eq.${encodeURIComponent(key)}&select=*`);
  if (!r.ok) return null;
  return ((await r.json()) as Fetch[])[0] ?? null;
}

/** Claims the right to refresh `key` if its last fetch is older than `staleMin`. Only one caller wins. */
async function claim(key: string, staleMin: number): Promise<boolean> {
  await db("twitpic_fetches?on_conflict=fetch_key", {
    method: "POST",
    headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
    body: JSON.stringify({ fetch_key: key, fetched_at: "1970-01-01T00:00:00Z" }),
  });
  const threshold = new Date(Date.now() - staleMin * 60_000).toISOString();
  const r = await db(
    `twitpic_fetches?fetch_key=eq.${encodeURIComponent(key)}&fetched_at=lt.${encodeURIComponent(threshold)}`,
    {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ fetched_at: new Date().toISOString() }),
    },
  );
  return r.ok && ((await r.json()) as unknown[]).length > 0;
}

/** After a failure the next request may retry this soon, instead of waiting the full refresh interval. */
const RETRY_AFTER_ERROR_MIN = 1;

async function recordFetch(key: string, ids: string[], error: string | null, refreshMin: number) {
  // On error, backdate fetched_at so the window turns stale again in RETRY_AFTER_ERROR_MIN.
  const retryAt = new Date(
    Date.now() - Math.max(refreshMin - RETRY_AFTER_ERROR_MIN, 0) * 60_000,
  ).toISOString();
  await db(`twitpic_fetches?fetch_key=eq.${encodeURIComponent(key)}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify(
      error
        ? { error, fetched_at: retryAt }
        : { tweet_ids: ids.slice(0, 300), fetched_at: new Date().toISOString(), error: null },
    ),
  });
}

/** The cache key of a window's safe pull, or of its sensitive-only pull. */
const rangeKey = (range: Range, sensitive = false) =>
  `range:${range}${sensitive ? ":sensitive" : ""}`;

/** Sensitive posts get far fewer likes (X limits their reach), so their pulls need fewer to qualify. */
const SENSITIVE_FAVES = 0.2;

/** Pulls a window from GetXAPI into the cache. Returns whether it worked. */
async function refreshRange(range: Range, sensitive = false): Promise<boolean> {
  const key = rangeKey(range, sensitive);
  const lim = await getLimits();
  const cfg = { ...RANGES[range], ...lim.ranges[range] };
  try {
    const videos = await searchTwitter(
      trendingQuery(
        range,
        Date.now(),
        sensitive ? Math.round(cfg.minFaves * SENSITIVE_FAVES) : cfg.minFaves,
        lim.feed,
        sensitive,
      ),
      // X's Latest search leaves sensitive posts out, so their pulls always use Top.
      sensitive ? "Top" : cfg.queryType,
      cfg.pages,
    );
    await upsertVideos(videos, sensitive);
    await recordFetch(
      key,
      videos.map((v) => v.id),
      null,
      cfg.refreshMin,
    );
    return true;
  } catch (e) {
    console.error("refresh", range, e);
    await recordFetch(key, [], String(e).slice(0, 300), cfg.refreshMin);
    return false;
  }
}

async function loadRows(query: string): Promise<Video[]> {
  // Videos the 18+ check hid for everyone never leave the database.
  const r = await db(`twitpic_videos?${query}&hidden=is.false`);
  if (!r.ok) throw new Error(`db ${r.status}`);
  // Accounts removed after a copyright notice never leave the database either.
  const rows = ((await r.json()) as Row[]).filter((x) => !isRemoved(x.author_handle));
  hashLater(rows.filter((x) => needsPosterHash(x.poster_hash)).map((x) => x.tweet_id));
  return rows.map(fromRow);
}

// ---------- poster hashes (finding re-uploads of the same video) ----------

/** How many unhashed videos one request hashes in the background. */
const HASH_BATCH = 120;
const hashing = new Set<string>();

/** Hashes these videos' posters after the response is sent; later requests de-duplicate with them. */
function hashLater(ids: string[]): void {
  const todo = ids.filter((id) => !hashing.has(id)).slice(0, HASH_BATCH - hashing.size);
  if (!todo.length) return;
  for (const id of todo) hashing.add(id);
  const job = hashPosters(todo).finally(() => todo.forEach((id) => hashing.delete(id)));
  const rt = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime;
  if (rt) rt.waitUntil(job);
  else void job;
}

async function posterHash(url: string | null): Promise<string> {
  const tiny = tinyPoster(url);
  if (!tiny) return "";
  const r = await fetch(tiny, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`poster ${r.status}`);
  const bytes = new Uint8Array(await r.arrayBuffer());
  const decode = () =>
    jpeg.decode(bytes, { useTArray: true, maxResolutionInMP: 1, maxMemoryUsageInMB: 32 });
  let img: ReturnType<typeof decode>;
  try {
    img = decode();
  } catch {
    // Not a JPEG we can read: marked as hashed (with nothing to compare), so it isn't retried forever.
    return "::";
  }
  const gray = new Float32Array(img.width * img.height);
  for (let i = 0; i < gray.length; i++) {
    const o = i * 4;
    gray[i] = 0.299 * img.data[o]! + 0.587 * img.data[o + 1]! + 0.114 * img.data[o + 2]!;
  }
  return (
    posterHashes(gray, img.width, img.height) +
    "|" +
    colorSignature(img.data, img.width, img.height)
  );
}

async function hashPosters(ids: string[]): Promise<void> {
  const r = await db(
    `twitpic_videos?select=tweet_id,poster_url&tweet_id=in.(${ids.map((i) => `"${i}"`).join(",")})`,
  );
  if (!r.ok) return;
  const rows = (await r.json()) as { tweet_id: string; poster_url: string | null }[];
  let next = 0;
  const worker = async () => {
    while (next < rows.length) {
      const row = rows[next++]!;
      try {
        const poster_hash = await posterHash(row.poster_url);
        await db(`twitpic_videos?tweet_id=eq.${row.tweet_id}`, {
          method: "PATCH",
          headers: { Prefer: "return=minimal" },
          body: JSON.stringify({ poster_hash }),
        });
      } catch (e) {
        // Left null, so a later request tries again.
        console.error("poster hash", row.tweet_id, String(e));
      }
    }
  };
  await Promise.all(Array.from({ length: 10 }, worker));
  await hideDeadPosters();
}

/**
 * Hides videos whose poster neither we nor the vision model could read (see looksRemoved): X's
 * copyright takedowns leave exactly that, and the video itself plays only a "not displayed" card.
 */
async function hideDeadPosters(): Promise<void> {
  const r = await db("twitpic_videos?poster_hash=eq.%3A%3A&visual_tags=eq.%7B%7D&hidden=is.false", {
    method: "PATCH",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ hidden: true }),
  }).catch(() => null);
  if (r?.ok) {
    const n = ((await r.json()) as unknown[]).length;
    if (n) console.log(`hid ${n} removed videos`);
  }
}

// ---------- takedowns after a video was stored ----------

// The poster check above runs once, when a video is first stored. A copyright takedown that comes
// later swaps the poster and the video for X's "Video not displayed" card at the same addresses, so
// each video is looked at again as it is served: at most every RECHECK_MS per poster per isolate.
const RECHECK_MS = 15 * 60_000;
/** How long a page waits for its checks; the rest finish after the answer is sent. */
const RECHECK_WAIT_MS = 1200;
const posterCheckedAt = new Map<string, number>();
/** Posters found taken down by this isolate, left out of every answer even from a cached page. */
const takenDown = new Set<string>();

async function posterTakenDown(v: Video): Promise<boolean> {
  let now: string;
  try {
    now = await posterHash(v.video.poster);
  } catch (e) {
    // Gone outright; a timeout or rate limit is no proof, so that poster is checked again later.
    if (/poster (404|410)\b/.test(String(e))) return true;
    posterCheckedAt.delete(v.video.poster ?? "");
    return false;
  }
  return posterReplaced(v.posterHash, now);
}

/** Hides every stored video that shares this poster: one takedown removes all its reposts. */
async function hideTakenDown(poster: string): Promise<void> {
  const r = await db(`twitpic_videos?poster_url=eq.${encodeURIComponent(poster)}&hidden=is.false`, {
    method: "PATCH",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ hidden: true }),
  }).catch(() => null);
  if (r?.ok) console.log(`hid ${((await r.json()) as unknown[]).length} taken-down videos`, poster);
}

/**
 * The videos of a page minus any taken down since they were stored. Posters not checked lately are
 * read again (in parallel); the page waits up to RECHECK_WAIT_MS for them, then goes without.
 */
async function withoutTakenDown(videos: Video[]): Promise<Video[]> {
  const now = Date.now();
  const due = videos.filter((v) => {
    const p = v.video.poster;
    if (!p || takenDown.has(p)) return false;
    const at = posterCheckedAt.get(p);
    return at === undefined || now - at > RECHECK_MS;
  });
  if (posterCheckedAt.size > 20_000) posterCheckedAt.clear();
  const checks = [...new Map(due.map((v) => [v.video.poster!, v])).values()].map(async (v) => {
    const poster = v.video.poster!;
    posterCheckedAt.set(poster, Date.now());
    if (await posterTakenDown(v)) {
      takenDown.add(poster);
      await hideTakenDown(poster);
    }
  });
  if (checks.length) {
    const all = Promise.allSettled(checks);
    background(all);
    await Promise.race([all, new Promise((r) => setTimeout(r, RECHECK_WAIT_MS))]);
  }
  return videos.filter((v) => !v.video.poster || !takenDown.has(v.video.poster));
}

// ---------- 18+ check (which sensitive videos are adult content) ----------

// OpenAI's moderation model scores a post's text and poster for sexual content apart from violence,
// so it splits X's one "sensitive" mark in two. It is free to call.
const MODERATION_URL = "https://api.openai.com/v1/moderations";
const MODERATION_MODEL = "omni-moderation-latest";
/**
 * 18+ is judged on the picture, not the caption: a podcast clip *about* sex scores 0.98 on its text
 * alone, while its poster (people talking) scores near 0. A poster scoring at least POSTER_ADULT counts
 * as 18+; one between POSTER_MAYBE and that counts only when the caption is clearly sexual too
 * (X's teasers often crop the poster). Text alone never makes a video 18+. At 0.3, cosplay, music
 * snippets and red-carpet clips (scoring 0.37 to 0.38) filled the Newest 18+ list, so the bar is 0.5.
 */
const POSTER_ADULT = 0.5;
const POSTER_MAYBE = 0.08;
const TEXT_ADULT = 0.6;
/** Kept low on purpose: a possible minor hides the video for everyone. */
const MINOR_SCORE = 0.2;
/** How many unchecked videos one request checks in the background. */
const ADULT_BATCH = 48;
const checkingAdult = new Set<string>();
/** After the key is refused or rate-limited, checks wait this long (instead of retrying in a storm). */
let adultPausedUntil = 0;

const adultKey = () => Deno.env.get("XVIDEO_OPENAI_API_KEY") ?? "";
const adultReady = () => !!adultKey() && Date.now() >= adultPausedUntil;

type AdultRow = {
  tweet_id: string;
  poster_url: string | null;
  text: string;
  author_name: string;
  people?: string | null;
  visual_tags?: string[] | null;
};

/** Checks these videos for 18+ after the response is sent. */
function checkAdultLater(ids: string[]): void {
  const todo = ids
    .filter((id) => !checkingAdult.has(id))
    .slice(0, ADULT_BATCH - checkingAdult.size);
  if (!todo.length || !adultReady()) return;
  for (const id of todo) checkingAdult.add(id);
  const job = checkAdult(todo)
    .catch((e) => console.error("adult check", String(e)))
    .finally(() => todo.forEach((id) => checkingAdult.delete(id)));
  const rt = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime;
  if (rt) rt.waitUntil(job);
  else void job;
}

/** Videos still waiting for their 18+ check get one, in the background. */
async function checkPendingAdult(): Promise<void> {
  if (!adultReady()) return;
  const r = await db(
    // Every video, not only those X marks sensitive: many adult teasers aren't marked.
    "twitpic_videos?select=tweet_id&adult=is.null&order=tweeted_at.desc&limit=" + ADULT_BATCH,
  );
  if (r.ok) checkAdultLater(((await r.json()) as { tweet_id: string }[]).map((x) => x.tweet_id));
}

/** Runs the 18+ check on these videos now, stores each answer and returns the adult ones. */
async function checkAdult(ids: string[]): Promise<Set<string>> {
  const adult = new Set<string>();
  if (!ids.length || !adultReady()) return adult;
  const r = await db(
    `twitpic_videos?select=tweet_id,poster_url,text,author_name,people,visual_tags&adult=is.null&tweet_id=in.(${ids
      .map((i) => `"${i}"`)
      .join(",")})`,
  );
  if (!r.ok) return adult;
  const rows = (await r.json()) as AdultRow[];
  let next = 0;
  const worker = async () => {
    while (next < rows.length && adultReady()) {
      const row = rows[next++]!;
      const result = await isAdult(row);
      if (result === null) continue; // left unchecked; a later request tries again
      // Some pictures need a higher score to be 18+ (see adultBar): a doodle scored 0.56.
      const verdict =
        result.verdict === true && notReallyAdult(row.people, row.visual_tags, result.sexual)
          ? false
          : result.verdict;
      if (verdict) adult.add(row.tweet_id);
      const scores = { adult_score: result.sexual, minor_score: result.minors };
      await db(`twitpic_videos?tweet_id=eq.${row.tweet_id}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        // An adult video is sensitive too, wherever it came from, so safe pages never show it.
        // Anything that may sexualise minors is hidden from everyone, in every mode.
        body: JSON.stringify({
          ...scores,
          ...(verdict === "minor"
            ? { adult: true, sensitive: true, hidden: true }
            : verdict
              ? { adult: true, sensitive: true }
              : { adult: false }),
        }),
      });
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  return adult;
}

type AdultVerdict = { verdict: boolean | "minor"; sexual: number; minors: number };
type Scores = { sexual: number; minors: number; flaggedMinor: boolean };

/** One moderation call on a single input (text or picture). Null for a picture OpenAI can't fetch. */
async function moderate(input: unknown[]): Promise<Scores | null> {
  const res = await fetch(MODERATION_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${adultKey()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: MODERATION_MODEL, input }),
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 401 || res.status === 403 || res.status === 429) {
    adultPausedUntil = Date.now() + (res.status === 429 ? 60_000 : 15 * 60_000);
    throw new Error(`moderation ${res.status}: ${(await res.text()).slice(0, 160)}`);
  }
  if (res.status === 400) return null;
  if (!res.ok) throw new Error(`moderation ${res.status}: ${(await res.text()).slice(0, 160)}`);
  const out = (await res.json()) as {
    results?: { categories?: Record<string, boolean>; category_scores?: Record<string, number> }[];
  };
  const r0 = out.results?.[0];
  if (!r0) throw new Error("moderation: no result");
  return {
    sexual: r0.category_scores?.["sexual"] ?? 0,
    minors: r0.category_scores?.["sexual/minors"] ?? 0,
    flaggedMinor: r0.categories?.["sexual/minors"] === true,
  };
}

/**
 * Whether a video is 18+, judged on its poster with the caption as support: "minor" if either may
 * sexualise minors. Returns the poster's sexual score (stored as adult_score, so the cut-offs can be
 * re-tuned with SQL). Null if the check couldn't run.
 */
async function isAdult(row: AdultRow): Promise<AdultVerdict | null> {
  const img = sizedPoster(row.poster_url, "small");
  try {
    const [text, pic] = await Promise.all([
      moderate([
        { type: "text", text: `${row.author_name.slice(0, 60)}: ${row.text.slice(0, 500)}` },
      ]),
      img ? moderate([{ type: "image_url", image_url: { url: img } }]) : Promise.resolve(null),
    ]);
    const t = text ?? { sexual: 0, minors: 0, flaggedMinor: false };
    const sexual = pic?.sexual ?? 0;
    const minors = Math.max(t.minors, pic?.minors ?? 0);
    const verdict =
      t.flaggedMinor || pic?.flaggedMinor || minors >= MINOR_SCORE
        ? "minor"
        : sexual >= POSTER_ADULT || (sexual >= POSTER_MAYBE && t.sexual >= TEXT_ADULT);
    return { verdict, sexual, minors };
  } catch (e) {
    console.error("adult check", row.tweet_id, String(e));
    return null;
  }
}

// ---------- who a video shows (paid Women / Men filter) ----------

const PEOPLE_URL = "https://api.openai.com/v1/chat/completions";
const PEOPLE_MODEL = "gpt-4o-mini";
/** How many unclassified videos one request classifies in the background. */
const PEOPLE_BATCH = 40;
const classifyingPeople = new Set<string>();
let peoplePausedUntil = 0;
const peopleReady = () => !!adultKey() && Date.now() >= peoplePausedUntil;

/**
 * Videos tagged before this time get one more look, for what the look has gained since (the meme
 * and violence tags, then the scene description used to find other recordings of a moment).
 */
const RELOOK_KEY = "look:pairs";
const TOPIC_TAGS_SINCE = "2026-12-31T00:00:00Z";
let relookRunning = false;

/**
 * The next batch of videos to look at again, older than the stored cursor (newest first). The
 * cursor moves past the batch at once, so two instances don't look at the same videos twice.
 */
async function relookBatch(): Promise<{ tweet_id: string; poster_url: string }[]> {
  if (relookRunning) return [];
  const before = (await getFetch(RELOOK_KEY).catch(() => null))?.tweet_ids?.[0] ?? TOPIC_TAGS_SINCE;
  if (before === "done") return [];
  const r = await db(
    "twitpic_videos?select=tweet_id,poster_url,tweeted_at&hidden=is.false&poster_url=not.is.null" +
      `&visual_tags=not.is.null&tweeted_at=lt.${encodeURIComponent(before)}` +
      `&order=tweeted_at.desc&limit=${PEOPLE_BATCH}`,
  );
  if (!r.ok) return [];
  const rows = (await r.json()) as { tweet_id: string; poster_url: string; tweeted_at: string }[];
  if (!rows.length) {
    await saveFetchIds(RELOOK_KEY, ["done"]);
    return [];
  }
  relookRunning = true;
  relookNext = rows[rows.length - 1]!.tweeted_at;
  return rows;
}

/** Where the re-look goes on once the current batch has been looked at. */
let relookNext = "";

/** Classifies a batch of not-yet-classified videos after the response is sent. */
async function classifyPendingPeople(): Promise<void> {
  if (!peopleReady() || classifyingPeople.size >= PEOPLE_BATCH) return;
  const r = await db(
    // Videos without tags yet (who is shown and the tags come from the same look at the poster).
    "twitpic_videos?select=tweet_id,poster_url&visual_tags=is.null&hidden=is.false&poster_url=not.is.null" +
      `&order=tweeted_at.desc&limit=${PEOPLE_BATCH}`,
  );
  if (!r.ok) return;
  let rows = ((await r.json()) as { tweet_id: string; poster_url: string }[]).filter(
    (x) => !classifyingPeople.has(x.tweet_id),
  );
  // Nothing new to look at: look again at videos tagged before the meme and violence tags existed,
  // newest first, so the topic filters cover them too.
  let relook = false;
  if (!rows.length) {
    rows = await relookBatch();
    relook = rows.length > 0;
  }
  if (!rows.length) return;
  for (const x of rows) classifyingPeople.add(x.tweet_id);
  const job = (async () => {
    let next = 0;
    let looked = 0;
    const worker = async () => {
      while (next < rows.length && peopleReady()) {
        const row = rows[next++]!;
        const look = await lookOf(row.poster_url);
        if (!look) continue;
        looked++;
        await db(`twitpic_videos?tweet_id=eq.${row.tweet_id}`, {
          method: "PATCH",
          headers: { Prefer: "return=minimal" },
          body: JSON.stringify(lookPatch(look)),
        });
        await undoAdultWithoutPerson(row.tweet_id, look);
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    // The re-look moves on only past a batch that was really looked at (not one lost to an outage).
    if (relook && looked >= rows.length / 2) await saveFetchIds(RELOOK_KEY, [relookNext]);
    await hideDeadPosters();
  })()
    .catch((e) => console.error("people", String(e)))
    .finally(() => {
      rows.forEach((x) => classifyingPeople.delete(x.tweet_id));
      if (relook) relookRunning = false;
    });
  const rt = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime;
  if (rt) rt.waitUntil(job);
  else void job;
}

/**
 * Tags a slice (up to 500) of the videos still without a look, there and then (the maintenance backfill). It
 * runs only for a caller that sends the token stored in the twitpic_fetches row "backfill:token",
 * which only someone with database access can set; with none set, it refuses everyone.
 */
async function lookBackfill(req: Request, p: URLSearchParams): Promise<Response> {
  const token = (await getFetch("backfill:token").catch(() => null))?.tweet_ids[0] ?? "";
  if (token.length < 24 || req.headers.get("x-backfill-token") !== token) {
    return json({ error: "Not allowed" }, 403);
  }
  const offset = Math.min(Math.max(Number(p.get("offset")) || 0, 0), 100_000);
  const limit = Math.min(Math.max(Number(p.get("limit")) || 50, 1), 500);
  const r = await db(
    "twitpic_videos?select=tweet_id,poster_url&visual_tags=is.null&hidden=is.false&poster_url=not.is.null" +
      `&order=tweeted_at.desc&limit=${limit}&offset=${offset}`,
  );
  if (!r.ok) return json({ error: "db" }, 500);
  const rows = (await r.json()) as { tweet_id: string; poster_url: string }[];
  let next = 0;
  let tagged = 0;
  const step = async () => {
    const row = rows[next++]!;
    const look = await lookOf(row.poster_url);
    if (!look) return;
    await db(`twitpic_videos?tweet_id=eq.${row.tweet_id}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify(lookPatch(look)),
    });
    await undoAdultWithoutPerson(row.tweet_id, look);
    tagged++;
  };
  // Stops short of the server's time limit; what's left is there for the next call.
  const stopAt = Date.now() + 50_000;
  const timed = async () => {
    while (next < rows.length && peopleReady() && Date.now() < stopAt) await step();
  };
  await Promise.all(Array.from({ length: 12 }, timed));
  return json({ rows: rows.length, tagged, paused: !peopleReady() });
}

type Look = { people: People; tags: string[]; scene: string[] };

/**
 * When the look shows a picture that needs a higher score to be 18+ (no person, or a stage or sport
 * setting, without bare skin), a video already marked 18+ below that bar stops counting as 18+. The
 * 18+ check can run before the look or after it, so both apply the bar.
 */
async function undoAdultWithoutPerson(id: string, look: Look): Promise<void> {
  const bar = adultBar(look.people, look.tags);
  if (!bar) return;
  await db(`twitpic_videos?tweet_id=eq.${id}&adult=is.true&hidden=is.false&adult_score=lt.${bar}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ adult: false }),
  }).catch(() => {});
}

/** The row update for a look: scene words go in visual_tags behind SCENE_PREFIX. */
function lookPatch(look: Look) {
  return {
    people: look.people,
    visual_tags: [...look.tags, ...look.scene.map((w) => SCENE_PREFIX + w)],
    ...(look.tags.includes(REMOVED_TAG) ? { hidden: true } : {}),
  };
}

/**
 * Asks a small vision model (low detail, about $0.0001 a poster) who the poster mainly shows and
 * which VISUAL_TAGS describe it. Null if it couldn't answer.
 */
async function lookOf(poster: string): Promise<Look | null> {
  const img = sizedPoster(poster, "small");
  if (!img) return { people: "none", tags: [], scene: [] };
  try {
    const res = await fetch(PEOPLE_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${adultKey()}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: PEOPLE_MODEL,
        max_tokens: 160,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              "You describe video thumbnails for a viewer's recommendations and content filter. " +
              'Answer JSON {"people": X, "tags": [...], "scene": S}. X is "female" if the people shown are ' +
              'women or girls, "male" if men or boys, "mixed" if both clearly appear, "none" if no ' +
              "person is clearly visible. tags: up to 8 that clearly fit, only from this list: " +
              VISUAL_TAGS.join(", ") +
              ". When two or more people share a romantic, sensual or sexual moment (kissing, " +
              "cuddling, in bed together, touching or undressing each other, any sex act, " +
              'explicit or not), add "pair-mf" if a man and a woman, "pair-mm" if only men, ' +
              '"pair-ff" if only women. Always add it for explicit pictures too: it is used ' +
              "only to filter, so leaving it out shows people what they chose not to see. " +
              "Judge from what is shown, not the caption. " +
              'Use "promo" when the video is an ad or promotion: a product, app or software ' +
              "showcase or demo, a branded promo graphic or launch card, a sales pitch, a " +
              "giveaway or a sponsored spot. " +
              'Use "meme" for a meme or reaction/joke edit (captioned image or clip, ' +
              'impact text, a known meme template). Use "violence" for fighting, assault, weapons ' +
              "used on people, shootings, blood or injuries, accidents with people hurt." +
              ' Use "removed-notice" (alone) when the picture is a notice instead of footage, such ' +
              'as "Video not displayed", "This media has been removed", "unavailable" or a ' +
              "copyright-report message. S: 8 to 12 plain lower-case words naming what makes " +
              "this exact moment recognisable, so another phone's recording of it gets the same " +
              "words: the place (airport, stage, street, studio…), the action, the main " +
              "clothing and its colours, the background and any readable text or logo. Nouns and " +
              "colours, no names of people, no full sentences.",
          },
          {
            role: "user",
            content: [{ type: "image_url", image_url: { url: img, detail: "low" } }],
          },
        ],
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status === 401 || res.status === 403 || res.status === 429) {
      const body = await res.text();
      // A rate limit passes in a minute; an empty account (or a bad key) won't, so wait longer.
      const outOfCredits = /quota|no credits|billing/i.test(body);
      peoplePausedUntil = Date.now() + (res.status === 429 && !outOfCredits ? 60_000 : 15 * 60_000);
      throw new Error(`look ${res.status}: ${body.slice(0, 160)}`);
    }
    // A poster OpenAI can't download: nothing to see.
    if (res.status === 400) return { people: "none", tags: [], scene: [] };
    if (!res.ok) throw new Error(`look ${res.status}: ${(await res.text()).slice(0, 160)}`);
    const out = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const look = parseLookAnswer(out.choices?.[0]?.message?.content);
    // A refusal or an empty answer: leave it for a later try rather than store nothing.
    if (!look.people) return null;
    return { people: look.people, tags: look.tags, scene: look.scene };
  } catch (e) {
    console.error("look", String(e));
    return null;
  }
}

/** Features this device has bought with coins, e.g. ["people"]. */
async function unlocksOf(device: string): Promise<string[]> {
  const r = await db(`twitpic_unlocks?device_id=eq.${device}&select=feature`);
  return r.ok ? ((await r.json()) as { feature: string }[]).map((x) => x.feature) : [];
}

/** The Women / Men filter a request asked for, if its device has unlocked it; else "all". */
async function peopleFilterFor(req: Request, p: URLSearchParams): Promise<PeopleFilter> {
  const want = parsePeopleFilter(p.get("people"));
  if (want === "all") return "all";
  const device = deviceOf(req);
  if (!device) return "all";
  if ((await getLimits()).peopleFilterCost === 0) return want;
  return (await unlocksOf(device)).includes("people") ? want : "all";
}

/** The topic filters a request asked for, keeping only those its device has unlocked. */
async function topicFilterFor(req: Request, p: URLSearchParams): Promise<TopicLevels> {
  const want = parseTopics(p);
  const asked = Object.keys(want) as Topic[];
  if (!asked.length) return {};
  const lim = await getLimits();
  const paid = asked.filter((t) => topicCost(lim, t) > 0);
  const device = deviceOf(req);
  const owned = new Set(paid.length && device ? await unlocksOf(device) : []);
  const out: TopicLevels = {};
  for (const t of asked) if (topicCost(lim, t) === 0 || owned.has(t)) out[t] = want[t];
  return out;
}

const UNLOCKABLE = new Set(["people", ...Object.keys(TOPICS)]);

/** Buys a one-time feature with coins (only once per device, even if tapped twice at once). */
async function unlock(req: Request): Promise<Response> {
  const device = deviceOf(req);
  if (!device) return noDevice();
  const feature = String((await readBody(req))["feature"] ?? "");
  if (!UNLOCKABLE.has(feature)) return json({ error: "Unknown feature" }, 400);
  const lim = await getLimits();
  const cost = feature === "people" ? lim.peopleFilterCost : topicCost(lim, feature as Topic);
  // Claim the unlock first: a second request at the same moment finds the row and pays nothing.
  const claimed = await db("twitpic_unlocks?on_conflict=device_id,feature", {
    method: "POST",
    headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
    body: JSON.stringify({ device_id: device, feature, coins: cost }),
  });
  if (!claimed.ok) return json({ error: "Couldn't unlock right now. Try again." }, 500);
  const fresh = ((await claimed.json()) as unknown[]).length > 0;
  if (fresh && cost > 0) {
    const balance = await spend(device, cost, `unlock: ${feature}`);
    if (balance === null) {
      await db(`twitpic_unlocks?device_id=eq.${device}&feature=eq.${feature}`, {
        method: "DELETE",
      });
      return notEnough(await balanceOf(device), cost);
    }
  }
  return json({ balance: await balanceOf(device), unlocks: await unlocksOf(device) });
}

// ---------- handlers ----------

async function feed(req: Request, p: URLSearchParams): Promise<Response> {
  const range = parseRange(p.get("range"));
  const sort = parseSort(p.get("sort"));
  const limit = Math.min(Math.max(Number(p.get("limit")) || 30, 1), 60);
  // No end: past the ranking, pages keep going through every stored video (see below).
  const offset = Math.min(Math.max(Number(p.get("offset")) || 0, 0), 1_000_000);
  const plan = contentPlan(parseSafety(p.get("safe")), parseAdult(p.get("adult")));
  const [people, topics] = await Promise.all([peopleFilterFor(req, p), topicFilterFor(req, p)]);
  const where = [
    plan.where,
    people === "all" ? "" : `people=eq.${people}`,
    topicWhere(topics, parsePairing(p.get("pair"))),
  ]
    .filter(Boolean)
    .join("&");
  void classifyPendingPeople();
  const lim = await getLimits();
  const cfg = { ...RANGES[range], ...lim.ranges[range] };
  // "safe" uses the safe pull, "only" the sensitive pull, "all" both. Each pull only runs (and costs
  // credits) once someone asks for it.
  const pulls = plan.pull === "safe" ? [false] : plan.pull === "only" ? [true] : [false, true];
  // Waiting videos get their 18+ check after the answer is sent, not before it.
  if (plan.pull !== "safe") background(checkPendingAdult().catch(() => {}));
  const states = await pullStates(range, pulls, cfg.refreshMin);
  const build = () => feedBody(range, sort, limit, offset, where, states, cfg, lim);
  // The same page for everyone who asks for it: kept in memory and keyed by when each pull last
  // ran, so a refresh (paid or scheduled) shows at once while repeat visits skip the heavy reads.
  const body =
    people === "all"
      ? await cached(
          [
            "feed",
            range,
            sort,
            limit,
            offset,
            where,
            ...states.map((x) => x?.fetched_at ?? ""),
          ].join("|"),
          FEED_FRESH_MS,
          FEED_STALE_MS,
          build,
        )
      : await build();
  // A filtered page depends on the device's unlock, so shared caches must not keep it.
  const personal = people !== "all" || Object.keys(parseTopics(p)).length > 0;
  const shown = { ...body, videos: await withoutTakenDown(body.videos) };
  return json(shown, 200, personal ? 0 : 30);
}

/** How long a ranking page is served from memory as it is… */
const FEED_FRESH_MS = 60_000;
/** …and how long it is still served at once while it reloads in the background. */
const FEED_STALE_MS = 15 * 60_000;

async function feedBody(
  range: Range,
  sort: ReturnType<typeof parseSort>,
  limit: number,
  offset: number,
  where: string,
  states: (Fetch | null)[],
  cfg: { hours: number },
  lim: Limits,
) {
  // Serve the videos of the last successful pull (refreshes are daily, so a clock-based window would
  // empty out); fall back to the time window before the first pull.
  const fresh = states[0] ?? null;
  const ids = [...new Set(states.flatMap((s) => s?.tweet_ids ?? []))];
  const since = new Date(Date.now() - cfg.hours * 3600_000).toISOString();
  const filter = [
    ids.length
      ? `tweet_id=in.(${ids.map((i) => `"${i}"`).join(",")})`
      : `tweeted_at=gte.${encodeURIComponent(since)}`,
    where,
  ]
    .filter(Boolean)
    .join("&");
  // Pull a generous slice of the window, then rank in memory (trend score needs the clock).
  const order =
    sort === "latest"
      ? "tweeted_at.desc"
      : sort === "views"
        ? "view_count.desc"
        : "like_count.desc";
  const now = Date.now();
  const uncapped = { ...lim.feed, maxPerAuthor: 0, maxPerTopic: 0 };
  const rows = await loadRows(`select=*&${filter}&order=${order}&limit=600`);
  let sorted = sortVideos(rows, sort, now, uncapped);
  if (ids.length) {
    // After the window's ranking, keep going with other stored videos from a little past the window
    // (ranked the same way), so the page never runs dry without filling it with old videos. These
    // cost no GetXAPI credits.
    const taken = new Set(ids);
    const extraHours = Math.min(Math.max(cfg.hours * 2, EXTRA_MIN_HOURS), EXTRA_DAYS * 24);
    const week = new Date(now - extraHours * 3600_000).toISOString();
    const more = (
      await loadRows(
        [
          "select=*",
          `tweeted_at=gte.${encodeURIComponent(week)}`,
          where,
          `order=${order}`,
          "limit=600",
        ]
          .filter(Boolean)
          .join("&"),
      )
    ).filter((v) => !taken.has(v.id));
    sorted = [...sorted, ...sortVideos(more, sort, now, uncapped)];
    if (lim.feed.dedupe) sorted = dedupeVideos(sorted);
  }
  sorted = capDiversity(sorted, lim.feed);
  let page = sorted.slice(offset, offset + limit);
  // Past the end of the ranking the list keeps going, in the same order, through every other stored
  // video of any age, so the viewer decides when they're done. No GetXAPI credits.
  let more = false;
  if (page.length < limit) {
    // Exact positions in the full list, so pages never overlap; a video already in the ranking can
    // turn up again here, and apps keep only its first appearance.
    const tailOffset = Math.max(0, offset - sorted.length);
    const want = limit - page.length;
    const tail = await loadRows(
      ["select=*", where, `order=${order},tweet_id.desc`, `limit=${want}`, `offset=${tailOffset}`]
        .filter(Boolean)
        .join("&"),
    ).catch(() => [] as Video[]);
    more = tail.length === want;
    page = [...page, ...tail];
  }
  const nextOffset = offset + limit < sorted.length || more ? offset + limit : null;
  // A spent daily budget isn't an outage: apps keep showing the last ranking.
  const failed = !!fresh?.error && !fresh.error.startsWith("budget");
  return {
    range,
    sort,
    total: sorted.length,
    videos: page,
    nextOffset,
    refreshedAt: lastRefresh(fresh),
    // The raw provider error stays in twitpic_fetches.error; apps get a plain message.
    error: failed && !page.length ? "The live video source is unavailable right now." : null,
  };
}

/** Stored videos shown after a window's ranking go back twice the window, at least this far… */
const EXTRA_MIN_HOURS = 12;
/** …and never further than this. */
const EXTRA_DAYS = 7;

/**
 * The state of each pull a page needs, refreshing stale ones. Read from the database at most every
 * few seconds per isolate: each read is a round trip, and a page served from memory needs none.
 */
function pullStates(range: Range, pulls: boolean[], refreshMin: number) {
  return cached(`states|${range}|${pulls.join(",")}`, STATES_FRESH_MS, STATES_STALE_MS, () =>
    Promise.all(pulls.map((s) => ensureFresh(range, s, refreshMin))),
  );
}
const STATES_FRESH_MS = 15_000;
const STATES_STALE_MS = 2 * 60_000;

/** Forgets the remembered pull states, so a refresh just paid for shows on the next page load. */
function forgetStates(): void {
  for (const k of memo.keys()) if (k.startsWith("states|")) memo.delete(k);
}

/** Refreshes a pull if it's stale (waiting only when there's nothing to show yet); returns its state. */
async function ensureFresh(range: Range, sensitive: boolean, refreshMin: number) {
  const key = rangeKey(range, sensitive);
  const state = await getFetch(key);
  const ageMin = state ? (Date.now() - Date.parse(state.fetched_at)) / 60_000 : Infinity;
  const hasData = !!state?.tweet_ids?.length;
  if (ageMin > refreshMin && (await claim(key, refreshMin))) {
    if (!hasData) {
      await refreshRange(range, sensitive);
    } else {
      const rt = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } })
        .EdgeRuntime;
      if (rt) rt.waitUntil(refreshRange(range, sensitive));
      else void refreshRange(range, sensitive);
    }
  }
  return await getFetch(key);
}

/** When the window's videos were last pulled successfully (fetched_at is backdated after errors). */
function lastRefresh(f: Fetch | null): string | null {
  return f && !f.error && f.fetched_at > "1971" ? f.fetched_at : null;
}

// ---------- coins ----------

function deviceOf(req: Request): string | null {
  const d = req.headers.get("x-twitpic-device")?.trim().toLowerCase() ?? "";
  return isVoterId(d) ? d : null;
}

async function rpcNumber(fn: string, args: Record<string, unknown>): Promise<number> {
  const r = await db(`rpc/${fn}`, { method: "POST", body: JSON.stringify(args) });
  if (!r.ok) throw new Error(`${fn} ${r.status} ${await r.text()}`);
  return Number(await r.json());
}

async function balanceOf(device: string): Promise<number> {
  const r = await db(`twitpic_wallets?device_id=eq.${device}&select=balance`);
  if (!r.ok) throw new Error(`wallet ${r.status}`);
  return Number(((await r.json()) as { balance: number }[])[0]?.balance ?? 0);
}

/** Takes coins; returns the new balance, or null if the balance is too low. */
async function spend(device: string, amount: number, reason: string): Promise<number | null> {
  const b = await rpcNumber("twitpic_spend_coins", {
    p_device: device,
    p_amount: amount,
    p_reason: reason,
  });
  return b < 0 ? null : b;
}

function refund(device: string, amount: number, reason: string): Promise<number> {
  return rpcNumber("twitpic_grant_coins", {
    p_device: device,
    p_amount: amount,
    p_reason: `refund: ${reason}`,
    p_ref: null,
  });
}

const noDevice = () => json({ error: "Missing device id" }, 400);
const notEnough = (balance: number, cost: number) =>
  json({ error: "Not enough coins", code: "coins", balance, cost }, 402);
const budgetSpent = () =>
  json(
    {
      error: "xvideo has used today's search allowance. Try again tomorrow.",
      code: "budget",
    },
    503,
  );

const FREE_POOL = "free-search";

/** Free searches left in today's shared pool (the pool's count lives in twitpic_usage). */
async function freeSearchesLeft(): Promise<number> {
  const day = new Date().toISOString().slice(0, 10);
  const r = await db(`twitpic_usage?caller=eq.${FREE_POOL}&day=eq.${day}&select=calls`);
  const used = r.ok ? Number(((await r.json()) as { calls: number }[])[0]?.calls ?? 0) : 0;
  return Math.max(0, (await getLimits()).freeSearchesPerDay - used);
}

/** Takes one search from today's free pool; false once it's used up. */
async function takeFreeSearch(): Promise<boolean> {
  if ((await freeSearchesLeft()) <= 0) return false;
  const n = await rpcNumber("twitpic_bump_usage", { p_caller: FREE_POOL });
  return n <= (await getLimits()).freeSearchesPerDay;
}

/** The usage counter of a device's free refreshes (twitpic_usage, one row per day). */
const freeRefreshKey = (device: string) => `free-refresh:${device}`;

/** Free refreshes this device has left today. */
async function freeRefreshesLeft(device: string): Promise<number> {
  const day = new Date().toISOString().slice(0, 10);
  const r = await db(
    `twitpic_usage?caller=eq.${encodeURIComponent(freeRefreshKey(device))}&day=eq.${day}&select=calls`,
  );
  const used = r.ok ? Number(((await r.json()) as { calls: number }[])[0]?.calls ?? 0) : 0;
  return Math.max(0, (await getLimits()).freeRefreshesPerDay - used);
}

async function wallet(req: Request): Promise<Response> {
  const device = deviceOf(req);
  if (!device) return noDevice();
  const lim = await getLimits();
  await markActive(device);
  return json({
    balance: await balanceOf(device),
    freeSearchesLeft: await freeSearchesLeft(),
    freeRefreshesLeft: await freeRefreshesLeft(device),
    costs: {
      search: lim.searchCost,
      refresh: lim.refreshCost,
      people: lim.peopleFilterCost,
      memes: lim.topicFilterCost,
      violence: lim.violenceFilterCost,
      ads: 0,
    },
    unlocks: await unlocksOf(device),
    packs: lim.packs,
    refreshCooldownMin: lim.refreshCooldownMin,
    payments: !!STRIPE_KEY,
    freeSearchesPerDay: lim.freeSearchesPerDay,
    usage: await usageOf(device),
  });
}

/** This device's last 7 days of coin spending, for the Coins sheet. */
async function usageOf(device: string): Promise<CoinUsage> {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const d = encodeURIComponent(device);
  const [recent, topUp] = await Promise.all([
    db(
      `twitpic_coin_ledger?device_id=eq.${d}&created_at=gte.${since}&select=delta,reason,created_at&order=created_at.desc&limit=2000`,
    ),
    db(
      `twitpic_coin_ledger?device_id=eq.${d}&delta=gt.0&or=(reason.like.purchase*,reason.eq.admin%20grant)&select=delta&order=created_at.desc&limit=1`,
    ),
  ]);
  const rows = recent.ok ? ((await recent.json()) as LedgerRow[]) : [];
  const last = topUp.ok ? Number(((await topUp.json()) as { delta: number }[])[0]?.delta ?? 0) : 0;
  return coinUsage(rows, Date.now(), last);
}

async function readBody(req: Request): Promise<Record<string, unknown>> {
  const b = await req.json().catch(() => null);
  return b && typeof b === "object" ? (b as Record<string, unknown>) : {};
}

async function search(req: Request, warm = false): Promise<Response> {
  const started = Date.now();
  const device = deviceOf(req);
  if (!device) return noDevice();
  const body = await readBody(req);
  const raw = typeof body["q"] === "string" ? body["q"] : "";
  const lim = await getLimits();
  const choice = { safety: parseSafety(body["safe"]), adult: parseAdult(body["adult"]) };
  // The pull a viewer's choices need; which of its videos they see is decided after.
  const safety: Safety = contentPlan(choice.safety, choice.adult).pull;
  const q = searchQuery(raw, lim.feed, safety);
  if (!q) return json({ error: "Type something to search" }, 400);
  // A sensual search by a viewer with 18+ on: X is also asked for the slang, hashtag and joined
  // forms adult posts use, and 18+ videos come first (see sensualQueries).
  const sensual = choice.adult !== "hide" && safety !== "safe" && sensualIntent(raw);
  // The page count (and "l": Top plus Latest) is part of the key, so an older, thinner pull isn't reused.
  const key =
    searchKey(raw) +
    (safety === "safe" ? "" : `|${safety}`) +
    (lim.searchPages > 1 ? `|p${lim.searchPages}l` : "") +
    (safety === "safe" ? "" : "|c") +
    (sensual ? "|x" : "") +
    // "d2": pulled digging back in time and reading the profiles of adult results; "d3": accounts
    // named by the search are read first. A thinner pull from before isn't reused.
    "|d3";
  const cost = lim.searchCost;

  const state = await getFetch(key);
  const cached =
    !!state &&
    (!state.error || state.error.startsWith("creators:")) &&
    // An empty result is never reused: X may simply have had a bad moment.
    state.tweet_ids.length > 0 &&
    // The daily warm-up always pulls afresh; a search it warmed is kept for a day.
    !warm &&
    Date.now() - Date.parse(state.fetched_at) <
      ((await warmKeys()).has(searchKey(raw)) ? WARM_KEEP_MIN : lim.searchCacheMin) * 60_000;
  if (!cached && (lim.paused || (await creditsToday()) >= lim.dailyCreditCap)) {
    return budgetSpent();
  }

  // Free while today's pool lasts (or when searches cost nothing), then coins.
  // The warm-up is the server's own: it costs nobody coins and isn't logged as a search.
  const free = warm || cost <= 0 || (await takeFreeSearch());
  const balance = warm
    ? 0
    : free
      ? await balanceOf(device)
      : await spend(device, cost, `search: ${raw.slice(0, 60)}`);
  if (balance === null) return notEnough(await balanceOf(device), cost);
  const meta = { balance, free, freeSearchesLeft: warm ? 0 : await freeSearchesLeft() };
  if (!warm) await logSearch(raw, device, free, cached);

  // The app must hear back in time, whatever X's search provider is doing.
  const deadline = started + SEARCH_BUDGET_MS;
  let ids: string[];
  let fallback = false;
  // Accounts whose videos count as matches though their posts don't spell out the search.
  let creators = new Set<string>();
  // Whether this request pulled from X itself (not a cached or running result).
  let pulled = false;
  // The same search already running (a double tap, or the app and the site at once): wait for it
  // instead of paying X twice.
  const running = await waitForRunning(key, state, deadline);
  if (running) {
    ids = running.tweet_ids;
    creators = new Set(running.creators);
  } else if (cached) {
    ids = state.tweet_ids;
    creators = new Set(creatorsOf(state));
  } else {
    pulled = true;
    await markRunning(key, state);
    try {
      let videos: Video[];
      // X's Top tab stops after a page or two for most searches; its Latest tab lists every match,
      // newest first, page after page. Both run, then relevance decides the order.
      const latestPull = searchTwitter(
        searchQuery(raw, lim.feed, safety === "safe" ? "safe" : "all")!,
        "Latest",
        lim.searchPages,
        deadline,
        true,
      ).catch((e) => {
        console.error("latest search", e);
        return [] as Video[];
      });
      if (safety !== "safe") {
        // X's default search leaves posts it marks sensitive out, so both modes also run the sensitive-only
        // query. "Only" lists those first, then the default results: X marks few adult posts sensitive
        // one by one (most accounts are flagged as a whole instead), so "-filter:safe" alone often finds
        // nothing for a search X itself answers with thousands of posts. Latest leaves sensitive posts
        // out, so the sensitive query stays on Top.
        const creatorPull = creatorVideos(raw, deadline, sensual ? sensualTerms(raw) : []).catch(
          (e) => {
            console.error("creator search", e);
            return { videos: [] as Video[], handles: new Set<string>() };
          },
        );
        // The widened queries, on Top only and with fewer pages: they find what the plain words miss.
        const widePages = Math.min(lim.searchPages, 5);
        const widePull = sensual
          ? Promise.all(
              sensualQueries(raw).flatMap((wq) => [
                searchTwitter(
                  searchQuery(wq, lim.feed, "all", 300)!,
                  "Top",
                  widePages,
                  deadline,
                  true,
                ),
                searchTwitter(
                  searchQuery(wq, lim.feed, "only", 300)!,
                  "Top",
                  widePages,
                  deadline,
                  true,
                ),
              ]),
            ).catch((e) => {
              console.error("sensual search", e);
              return [] as Video[][];
            })
          : Promise.resolve([] as Video[][]);
        const [plainTop, sensitive, latest, fromCreators, wide] = await Promise.all([
          searchTwitter(searchQuery(raw, lim.feed, "all")!, "Top", lim.searchPages, deadline, true),
          searchTwitter(
            searchQuery(raw, lim.feed, "only")!,
            "Top",
            lim.searchPages,
            deadline,
            true,
          ).catch((e) => {
            console.error("sensitive search", e);
            return [] as Video[];
          }),
          latestPull,
          creatorPull,
          widePull,
        ]);
        creators = fromCreators.handles;
        // Odd pulls of the widened queries are the sensitive-only ones.
        const wideSensitive = wide.filter((_, i) => i % 2 === 1).flat();
        const widePlain = wide.filter((_, i) => i % 2 === 0).flat();
        const plain = mergeUnique(
          mergeUnique(mergeUnique(plainTop, latest), fromCreators.videos),
          widePlain,
        );
        await upsertVideos(plain, false);
        await upsertVideos(mergeUnique(sensitive, wideSensitive), true);
        if (safety === "only") {
          const taken = new Set(sensitive.map((v) => v.id));
          videos = [...sensitive, ...plain.filter((v) => !taken.has(v.id))];
        } else {
          videos = mergeUnique(
            mergeUnique(mergeUnique(interleave(plainTop, sensitive), latest), fromCreators.videos),
            mergeUnique(wideSensitive, widePlain),
          );
        }
      } else {
        const [top, latest] = await Promise.all([
          searchTwitter(q, "Top", lim.searchPages, deadline, true),
          latestPull,
        ]);
        videos = mergeUnique(top, latest);
        await upsertVideos(videos, false);
      }
      ids = videos.map((v) => v.id);
      await db("twitpic_fetches?on_conflict=fetch_key", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({
          fetch_key: key,
          tweet_ids: ids,
          fetched_at: new Date().toISOString(),
          // The matching accounts ride along, so a cached answer keeps their videos.
          error: creators.size ? `creators:${[...creators].join(",")}`.slice(0, 2000) : null,
        }),
      });
    } catch (e) {
      console.error("search", e);
      // Let the next request pull again at once, with the older result still there.
      await db(`twitpic_fetches?fetch_key=eq.${encodeURIComponent(key)}&error=eq.${RUNNING}`, {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          error: state?.error ?? "failed",
          fetched_at: state?.fetched_at ?? "1970-01-01T00:00:00Z",
        }),
      }).catch(() => null);
      if (e instanceof BudgetError) {
        if (!free) await refund(device, cost, "search failed");
        return budgetSpent();
      }
      // X couldn't be searched just now: answer from what we already have (an older result for the
      // same search, or stored videos that match), and give the coin back.
      ids = await savedResults(state, raw, safety);
      if (!free) meta.balance = (await refund(device, cost, "search failed")) ?? meta.balance;
      if (!ids.length) {
        return json(
          {
            error: free
              ? "Search is unavailable right now. Try again in a minute."
              : "Search is unavailable right now. Your coin was refunded.",
            balance: meta.balance,
          },
          502,
        );
      }
      fallback = true;
    }
  }
  if (!ids.length && !cached) {
    // X found nothing (or only what the filters drop): stored matches beat an empty page.
    ids = await savedResults(state, raw, safety);
    fallback = ids.length > 0;
  }
  // Videos already stored that contain every word join in after X's: X hides many adult posts from
  // search, and the feeds have often saved them anyway. They cost nothing.
  ids = mergeIds(ids, await storedMatches(raw, safety));
  if (sensual) ids = mergeIds(ids, await storedSensual(sensualTerms(raw)));
  if (!ids.length) return json({ query: raw, videos: [], ...meta });
  const idList = `tweet_id=in.(${ids.map((i) => `"${i}"`).join(",")})`;
  let rows = await loadRows(`select=*&${idList}${safety === "safe" ? "&sensitive=eq.false" : ""}`);
  const unchecked = rows.filter((v) => v.adult === undefined).map((v) => v.id);
  if (safety !== "safe" && unchecked.length) {
    // The unfiltered query also returns posts of accounts X flags as a whole, which arrive unmarked,
    // so every result gets the 18+ check. When the viewer hides 18+ or wants only that, it runs now.
    // A sensual search ranks and keeps results by that check, so it waits for it too.
    if (choice.adult === "show" && !sensual) checkAdultLater(unchecked);
    else {
      // Wait for the check only while there is time; what's still unchecked stays out of these
      // modes (allowedBy treats it as unknown) and is checked in the background.
      const left = Math.max(0, deadline + 3000 - Date.now());
      await Promise.race([
        checkAdult(unchecked),
        new Promise((r) => setTimeout(r, Math.min(6000, left))),
      ]);
      rows = await loadRows(`select=*&${idList}`);
    }
  }
  if (sensual && pulled && !fallback) {
    // X keeps most adult accounts' posts out of search, but not their profiles: the authors of the
    // results the image check passed are read too, once per fresh pull, and their videos that pass
    // the same check join in (they are kept with the cached result).
    const passed = new Map(rows.map((v) => [v.id, v]));
    const authors = [
      ...new Set(
        ids
          .map((i) => passed.get(i))
          .filter((v): v is Video => !!v && (v.adult === true || !!v.suggestive))
          .map((v) => v.author.handle.toLowerCase()),
      ),
    ]
      .filter((h) => !creators.has(h))
      .slice(0, PROFILE_READS);
    if (authors.length) {
      const read = new Set<string>();
      const more = await readTimelines(
        authors.map((userName) => ({ userName })),
        Date.now() + 6000,
        read,
      ).catch(() => [] as Video[]);
      const fresh = more.filter((v) => !passed.has(v.id));
      if (fresh.length) {
        await upsertVideos(fresh, false);
        await Promise.race([
          checkAdult(fresh.map((v) => v.id)),
          new Promise((r) => setTimeout(r, 5000)),
        ]);
        ids = mergeIds(
          ids,
          fresh.map((v) => v.id),
        );
        for (const h of read) creators.add(h);
        rows = [
          ...rows,
          ...(await loadRows(`select=*&tweet_id=in.(${fresh.map((v) => `"${v.id}"`).join(",")})`)),
        ];
        await db(`twitpic_fetches?fetch_key=eq.${encodeURIComponent(key)}`, {
          method: "PATCH",
          headers: { Prefer: "return=minimal" },
          body: JSON.stringify({
            tweet_ids: ids,
            error: `creators:${[...creators].join(",")}`.slice(0, 2000),
          }),
        }).catch(() => null);
      }
      console.log(
        `profiles q=${raw.slice(0, 60)} read=${authors.length} videos=${more.length} new=${fresh.length}`,
      );
    }
  }
  rows = rows.filter((v) => allowedBy(v, choice.safety, choice.adult));
  const byId = new Map(rows.map((v) => [v.id, v]));
  // Search results go by how well they match the words, never by popularity; the apps can re-sort
  // them by likes, views or date.
  const found = ids.map((i) => byId.get(i)).filter((v): v is Video => !!v);
  const matching = new Set(relevantOnly(found, raw).map((v) => v.id));
  // A sensual search also keeps 18+ and sensitive results that hold any form of its words (adult
  // posts rarely spell out the search), and lists 18+ ones first.
  const terms = sensual ? sensualTerms(raw) : [];
  const relevant = rankByRelevance(
    found.filter(
      (v) =>
        matching.has(v.id) ||
        creators.has(v.author.handle.toLowerCase()) ||
        (sensual && (v.adult === true || v.sensitive) && matchesSensual(v, terms)),
    ),
    raw,
  );
  // For a sensual search the picture decides: a video stays only if the image check rated its poster
  // 18+ or at least suggestive. A caption alone ("sloppy toppy ACE #Valorant") isn't enough. One the
  // check hasn't reached yet stays only if X itself marks it sensitive (it is checked meanwhile).
  // Within that, videos the look check tagged with a word of the search ("lingerie", "shower",
  // "pov" …) come first.
  const asked = new Set(raw.toLowerCase().split(/[^a-z-]+/));
  const looksRight = (v: Video) => (v.tags ?? []).some((t) => asked.has(t));
  const ordered = sensual
    ? sensualFirst(
        relevant
          .filter((v) => v.adult === true || v.suggestive || (v.adult === undefined && v.sensitive))
          .map((v, i) => ({ v, i, k: looksRight(v) ? 0 : 1 }))
          .sort((a, b) => a.k - b.k || a.i - b.i)
          .map((x) => x.v),
      )
    : relevant;
  const videos = lim.feed.dedupe ? dedupeVideos(ordered) : ordered;
  return json({ query: raw, videos, ...meta, ...(fallback ? { saved: true } : {}) });
}

/** `a`, then whatever of `b` isn't already in it. */
function mergeUnique(a: Video[], b: Video[]): Video[] {
  const seen = new Set(a.map((v) => v.id));
  return [...a, ...b.filter((v) => !seen.has(v.id) && seen.add(v.id))];
}

/** How long a search may wait on X before answering from saved results (the app waits longer). */
const SEARCH_BUDGET_MS = 22_000;

/** An older result for the same search, else stored videos whose text or author matches. */
async function savedResults(state: Fetch | null, raw: string, safety: Safety): Promise<string[]> {
  if (state?.tweet_ids.length) return state.tweet_ids;
  return await storedMatches(raw, safety);
}

/** Stored videos whose text, author name or handle holds every word of the search, newest first. */
async function storedMatches(raw: string, safety: Safety): Promise<string[]> {
  const filter = localSearchFilter(raw);
  if (!filter) return [];
  const r = await db(
    `twitpic_videos?select=tweet_id&${filter}&hidden=is.false${safety === "safe" ? "&sensitive=eq.false" : safety === "only" ? "&sensitive=eq.true" : ""}&order=tweeted_at.desc&limit=200`,
  ).catch(() => null);
  if (!r?.ok) return [];
  return ((await r.json()) as { tweet_id: string }[]).map((x) => x.tweet_id);
}

/**
 * Stored 18+ videos whose caption holds one of a sensual search's distinctive forms (5+ letters, so
 * "head" or "wet" alone don't match everything), most liked first. They cost nothing.
 */
async function storedSensual(terms: string[]): Promise<string[]> {
  const words = terms.filter((t) => /^[\p{L}\p{N}]{5,30}$/u.test(t)).slice(0, 12);
  if (!words.length) return [];
  const r = await db(
    `twitpic_videos?select=tweet_id&adult=eq.true&hidden=is.false` +
      `&or=(${words.map((w) => `text.ilike.*${w}*`).join(",")})&order=like_count.desc&limit=150`,
  ).catch(() => null);
  if (!r?.ok) return [];
  return ((await r.json()) as { tweet_id: string }[]).map((x) => x.tweet_id);
}

/** The matching accounts a stored search result carries in its error column ("creators:a,b"). */
function creatorsOf(state: Fetch | null): string[] {
  return state?.error?.startsWith("creators:")
    ? state.error.slice(9).split(",").filter(Boolean)
    : [];
}

const RUNNING = "running";

/** Marks a search as being pulled, keeping its older result for anyone who needs a fallback. */
async function markRunning(key: string, state: Fetch | null): Promise<void> {
  await db("twitpic_fetches?on_conflict=fetch_key", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({
      fetch_key: key,
      tweet_ids: state?.tweet_ids ?? [],
      fetched_at: new Date().toISOString(),
      error: RUNNING,
    }),
  }).catch(() => null);
}

/**
 * If another request started this same search in the last 30 seconds, waits (until the deadline)
 * for its answer. Null when nothing is running or it didn't finish in time.
 */
async function waitForRunning(
  key: string,
  state: Fetch | null,
  deadline: number,
): Promise<{ tweet_ids: string[]; creators: string[] } | null> {
  if (state?.error !== RUNNING || Date.now() - Date.parse(state.fetched_at) > 30_000) return null;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1500));
    const now = await getFetch(key);
    if (!now || now.error === RUNNING) continue;
    if (now.error && !now.error.startsWith("creators:")) return null;
    return { tweet_ids: now.tweet_ids, creators: creatorsOf(now) };
  }
  return null;
}

/** `a`, then whatever of `b` isn't already in it. */
function mergeIds(a: string[], b: string[]): string[] {
  const seen = new Set(a);
  return [...a, ...b.filter((i) => !seen.has(i) && seen.add(i))];
}

/** A paid refresh of one window. Free if it's refused (cooldown, budget, failure). */
async function paidRefresh(req: Request): Promise<Response> {
  const device = deviceOf(req);
  if (!device) return noDevice();
  const body = await readBody(req);
  const range = parseRange(typeof body["range"] === "string" ? body["range"] : null);
  // A viewer who only sees sensitive videos refreshes that pull; everyone else the safe one.
  const sensitive =
    contentPlan(parseSafety(body["safe"]), parseAdult(body["adult"])).pull === "only";
  const key = rangeKey(range, sensitive);
  const lim = await getLimits();
  const cost = lim.refreshCost;
  const cooldown = lim.refreshCooldownMin;

  const state = await getFetch(key);
  const ageMin = state ? (Date.now() - Date.parse(state.fetched_at)) / 60_000 : Infinity;
  if (ageMin < cooldown) {
    return json(
      {
        error: "This ranking was just updated.",
        code: "cooldown",
        refreshedAt: lastRefresh(state),
        retryInSec: Math.ceil((cooldown - ageMin) * 60),
        balance: await balanceOf(device),
      },
      409,
    );
  }
  if (lim.paused || (await creditsToday()) >= lim.dailyCreditCap) return budgetSpent();

  // The first few refreshes of each day are free (counted only once one works).
  const freeLeft = cost > 0 ? await freeRefreshesLeft(device) : 0;
  const paid = cost > 0 && freeLeft === 0;
  const charge = (reason: string) => (paid ? spend(device, cost, reason) : balanceOf(device));
  const giveBack = (reason: string) => (paid ? refund(device, cost, reason) : balanceOf(device));
  const balance = await charge(`refresh: ${range}`);
  if (balance === null) return notEnough(await balanceOf(device), cost);
  if (!(await claim(key, cooldown))) {
    const back = await giveBack("refresh already running");
    return json(
      { error: "Someone just refreshed this ranking.", code: "cooldown", balance: back },
      409,
    );
  }
  if (!(await refreshRange(range, sensitive))) {
    const back = await giveBack("refresh failed");
    const f = await getFetch(key);
    if (f?.error?.startsWith("budget")) return budgetSpent();
    return json(
      { error: "Couldn't refresh right now. Your coins were refunded.", balance: back },
      502,
    );
  }
  forgetStates();
  let left = freeLeft;
  if (!paid && cost > 0) {
    const used = await rpcNumber("twitpic_bump_usage", { p_caller: freeRefreshKey(device) });
    left = Math.max(0, lim.freeRefreshesPerDay - used);
  }
  return json({
    refreshedAt: lastRefresh(await getFetch(key)),
    balance,
    free: !paid,
    freeRefreshesLeft: left,
  });
}

// ---------- Stripe ----------

async function stripe(path: string, form?: URLSearchParams): Promise<Record<string, unknown>> {
  const r = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: form ? "POST" : "GET",
    headers: {
      Authorization: `Bearer ${STRIPE_KEY}`,
      ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
    },
    body: form,
    signal: AbortSignal.timeout(15000),
  });
  const body = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok) throw new Error(`stripe ${r.status} ${JSON.stringify(body).slice(0, 300)}`);
  return body;
}

async function checkout(req: Request): Promise<Response> {
  const device = deviceOf(req);
  if (!device) return noDevice();
  if (!STRIPE_KEY) return json({ error: "Coin purchases aren't set up yet." }, 503);
  const body = await readBody(req);
  const pack = findPack((await getLimits()).packs, body["pack"]);
  if (!pack) return json({ error: "Unknown coin pack" }, 400);

  let success: string;
  let cancel: string;
  if (body["platform"] === "ios") {
    success = `${SELF_URL}?action=checkout_done&session_id={CHECKOUT_SESSION_ID}`;
    cancel = `${SELF_URL}?action=checkout_done&cancel=1`;
  } else {
    const origin = req.headers.get("origin");
    if (!isAllowedOrigin(origin, EXTRA_ORIGINS)) return json({ error: "Unknown site" }, 400);
    success = `${origin}/?coins_session={CHECKOUT_SESSION_ID}`;
    cancel = `${origin}/?coins_cancel=1`;
  }
  const f = new URLSearchParams({
    mode: "payment",
    success_url: success,
    cancel_url: cancel,
    client_reference_id: device,
    "metadata[device]": device,
    "metadata[pack]": pack.id,
    "metadata[coins]": String(pack.coins),
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": "usd",
    "line_items[0][price_data][unit_amount]": String(pack.cents),
    "line_items[0][price_data][product_data][name]": `${pack.coins} xvideo coins`,
    "line_items[0][price_data][product_data][description]": `Use coins to search and refresh rankings on xvideo.`,
  });
  try {
    const session = await stripe("checkout/sessions", f);
    return json({ url: session["url"], sessionId: session["id"] });
  } catch (e) {
    console.error("checkout", e);
    return json({ error: "Couldn't start checkout. Try again in a minute." }, 502);
  }
}

/** Credits a paid Checkout session to its device, once. */
async function claimCoins(req: Request): Promise<Response> {
  const device = deviceOf(req);
  if (!device) return noDevice();
  if (!STRIPE_KEY) return json({ error: "Coin purchases aren't set up yet." }, 503);
  const body = await readBody(req);
  const id = body["sessionId"];
  if (!isCheckoutSessionId(id)) return json({ error: "Bad session" }, 400);
  let session: Record<string, unknown>;
  try {
    session = await stripe(`checkout/sessions/${id}`);
  } catch (e) {
    console.error("claim", e);
    return json({ error: "Couldn't check the payment. Try again in a minute." }, 502);
  }
  const meta = (session["metadata"] ?? {}) as Record<string, string>;
  if (meta["device"] !== device)
    return json({ error: "This purchase belongs to another device" }, 403);
  if (session["payment_status"] !== "paid") {
    return json(
      { error: "Payment not completed", code: "unpaid", balance: await balanceOf(device) },
      402,
    );
  }
  // The coins bought are fixed at checkout, so changing pack sizes later doesn't change old purchases.
  const coins = Number(meta["coins"]);
  if (!Number.isInteger(coins) || coins < 1 || coins > 100_000) {
    return json({ error: "Unknown coin pack" }, 400);
  }
  const before = await balanceOf(device);
  const balance = await rpcNumber("twitpic_grant_coins", {
    p_device: device,
    p_amount: coins,
    p_reason: `purchase: ${meta["pack"] ?? "pack"}`,
    p_ref: id,
  });
  const added = balance - before > 0 ? coins : 0;
  if (added) {
    // Revenue for the admin center.
    await db(`twitpic_coin_ledger?ref=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ cents: Number(session["amount_total"]) || null }),
    });
  }
  return json({ balance, added });
}

/** Stripe's success/cancel page for the iOS app: hands the result back to the app. */
function checkoutDone(p: URLSearchParams): Response {
  const id = p.get("session_id");
  const target = isCheckoutSessionId(id)
    ? `twitpic://coins?session_id=${id}`
    : "twitpic://coins?cancel=1";
  return new Response(null, { status: 303, headers: { Location: target } });
}

// ---------- usage tracking ----------

const today = () => new Date().toISOString().slice(0, 10);

async function markActive(device: string): Promise<void> {
  await db("twitpic_active?on_conflict=day,device_id", {
    method: "POST",
    headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
    body: JSON.stringify({ day: today(), device_id: device }),
  }).catch(() => {});
}

async function logSearch(q: string, device: string, free: boolean, cached: boolean) {
  await db("twitpic_search_log", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ query: q.slice(0, 100), device_id: device, free, cached }),
  }).catch(() => {});
}

/** A feed video's start time as a viewer's browser measured it: logged only, nothing stored. */
async function perf(req: Request): Promise<Response> {
  const b = await readBody(req);
  const s = Number(b["s"]);
  if (!Number.isFinite(s)) return json({ ok: false }, 400);
  const str = (k: string, n: number) =>
    typeof b[k] === "string" ? (b[k] as string).slice(0, n) : "";
  console.log(
    `perf ${b["left"] === true ? "left-before-start" : "start"}=${s.toFixed(1)}s id=${str("id", 25)} host=${str("host", 40)} ` +
      `size=${Number(b["w"]) || 0}x${Number(b["h"]) || 0} ua=${str("ua", 160)}`,
  );
  return json({ ok: true });
}

/** One view per device per video per UTC day. */
async function view(req: Request): Promise<Response> {
  const device = deviceOf(req);
  if (!device) return noDevice();
  const body = await readBody(req);
  const id = typeof body["id"] === "string" ? body["id"] : "";
  if (!/^\d{1,25}$/.test(id)) return json({ error: "Bad id" }, 400);
  await db("twitpic_views?on_conflict=tweet_id,device_id,day", {
    method: "POST",
    headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
    body: JSON.stringify({ tweet_id: id, device_id: device, day: today() }),
  });
  await markActive(device);
  return json({ ok: true });
}

// ---------- personalization ("For you") ----------
// Only stored videos are ranked: personalization never triggers extra GetXAPI pulls.

/** Records engagement events and moves the device's taste weights. */
async function events(req: Request): Promise<Response> {
  const device = deviceOf(req);
  if (!device) return noDevice();
  const list = parseEvents((await readBody(req))["events"]);
  if (!list.length) return json({ ok: true, recorded: 0 });
  await db("twitpic_events", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify(
      list.map((e) => ({
        device_id: device,
        tweet_id: e.id,
        kind: e.kind,
        value: e.kind === "search" ? null : e.value,
      })),
    ),
  });
  const ids = [...new Set(list.filter((e) => e.id && e.kind !== "view").map((e) => e.id!))];
  const feats = new Map<string, string[]>();
  if (ids.length) {
    const r = await db(
      `twitpic_videos?select=tweet_id,text,author_handle,sensitive,adult,adult_score,people,visual_tags&tweet_id=in.(${ids.map((i) => `"${i}"`).join(",")})`,
    );
    if (r.ok) {
      for (const row of (await r.json()) as {
        tweet_id: string;
        text: string;
        author_handle: string;
        sensitive: boolean | null;
        adult: boolean | null;
        adult_score: number | null;
        people: People | null;
        visual_tags: string[] | null;
      }[]) {
        feats.set(
          row.tweet_id,
          videoFeatures({
            text: row.text,
            author: { handle: row.author_handle },
            sensitive: row.sensitive ?? undefined,
            adult: row.adult ?? undefined,
            suggestive: row.adult === true || (row.adult_score ?? 0) >= SUGGESTIVE_SCORE,
            people: row.people ?? undefined,
            tags: splitTags(row.visual_tags).tags,
          }),
        );
      }
    }
  }
  const deltas = tasteDeltas(list, (id) => feats.get(id));
  if (deltas.size) {
    const r = await db("rpc/twitpic_taste_add", {
      method: "POST",
      body: JSON.stringify({
        p_device: device,
        p_features: [...deltas.keys()],
        p_deltas: [...deltas.values()],
      }),
    });
    if (!r.ok) console.error("taste_add", r.status, await r.text());
  }
  await markActive(device);
  return json({ ok: true, recorded: list.length });
}

async function tasteOf(device: string): Promise<Map<string, number>> {
  const r = await db("rpc/twitpic_taste_of", {
    method: "POST",
    body: JSON.stringify({ p_device: device }),
  });
  if (!r.ok) return new Map();
  const rows = (await r.json()) as { feature: string; weight: number }[];
  return new Map(rows.filter((x) => Math.abs(x.weight) > 0.05).map((x) => [x.feature, x.weight]));
}

/** The videos this device has had on screen in the last 30 days, with when it last saw each (ms). */
async function seenBy(device: string): Promise<Map<string, number>> {
  const since = new Date(Date.now() - 30 * 86400_000).toISOString();
  const rows = await dbAll<{ tweet_id: string | null; created_at: string }>(
    `twitpic_events?select=tweet_id,created_at&device_id=eq.${device}&kind=in.(view,watch,skip)` +
      `&created_at=gte.${encodeURIComponent(since)}&order=created_at.desc`,
    20_000,
  );
  const seen = new Map<string, number>();
  for (const x of rows) {
    if (x.tweet_id && !seen.has(x.tweet_id)) seen.set(x.tweet_id, Date.parse(x.created_at));
  }
  return seen;
}

/** Videos this device liked (and hasn't unliked since) and ones it watched, in the last 90 days. */
async function actedOn(
  device: string,
): Promise<{ liked: Set<string>; watched: Map<string, number> }> {
  const since = new Date(Date.now() - 90 * 86400_000).toISOString();
  const rows = await dbAll<{ tweet_id: string | null; kind: string; value: number | null }>(
    `twitpic_events?select=tweet_id,kind,value&device_id=eq.${device}&kind=in.(like,unlike,watch)` +
      `&created_at=gte.${encodeURIComponent(since)}&order=created_at.desc`,
    20_000,
  );
  const liked = new Set<string>();
  // The most of each video played (1 = once through).
  const watched = new Map<string, number>();
  const decided = new Set<string>();
  for (const x of rows) {
    if (!x.tweet_id) continue;
    if (x.kind === "watch") {
      watched.set(x.tweet_id, Math.max(watched.get(x.tweet_id) ?? 0, x.value ?? 0));
    }
    // Newest first: the latest like/unlike decides.
    else if (!decided.has(x.tweet_id)) {
      decided.add(x.tweet_id);
      if (x.kind === "like") liked.add(x.tweet_id);
    }
  }
  return { liked, watched };
}

/** Below this many unseen videos, For you pulls more from the accounts this device likes. */
const FORYOU_LOW_WATER = 120;
/** How long For You's shared candidate pool is used as it is, and how long while it reloads. */
const POOL_FRESH_MS = 60_000;
const POOL_STALE_MS = 10 * 60_000;
/** At most one such pull per device this often, and each account at most this often. */
const TOPUP_EVERY_MIN = 4;
const TOPUP_AUTHOR_EVERY_H = 3;
/** Accounts read per pull (one timeline page of up to 20 posts each). */
const TOPUP_AUTHORS = 16;
/** Of those, up to this many are new accounts of the viewer's favourite kind (not yet liked). */
const TOPUP_DISCOVER = 6;

/**
 * Fresh videos for a device that has seen nearly everything stored: one timeline page from each of
 * the accounts whose videos it liked or watched most (not read in the last few hours). Their profile
 * timelines also carry posts X keeps out of search. Runs in the background; the next page has them.
 */
async function topUpFromTaste(
  device: string,
  favourite: Set<string> = new Set(),
  discover: string[] = [],
): Promise<void> {
  if (!API_KEY || !(await claim(`topup:${device}`, TOPUP_EVERY_MIN))) return;
  const lim = await getLimits();
  if (lim.paused || (await creditsToday()) >= lim.dailyCreditCap) return;
  const since = new Date(Date.now() - 30 * 86400_000).toISOString();
  const r = await db(
    `twitpic_events?select=tweet_id,kind&device_id=eq.${device}&kind=in.(like,watch,share)` +
      `&created_at=gte.${encodeURIComponent(since)}&order=created_at.desc&limit=600`,
  );
  if (!r.ok) return;
  const events = (await r.json()) as { tweet_id: string | null; kind: string }[];
  const weight = new Map<string, number>();
  for (const e of events) {
    if (e.tweet_id)
      weight.set(e.tweet_id, (weight.get(e.tweet_id) ?? 0) + (e.kind === "watch" ? 1 : 3));
  }
  if (!weight.size) return;
  const ids = [...weight.keys()].slice(0, 300);
  const a = await db(
    `twitpic_videos?select=tweet_id,author_handle&tweet_id=in.(${ids.map((i) => `"${i}"`).join(",")})`,
  );
  if (!a.ok) return;
  const byAuthor = new Map<string, number>();
  for (const row of (await a.json()) as { tweet_id: string; author_handle: string }[]) {
    const h = row.author_handle?.toLowerCase();
    // Accounts behind the viewer's favourite kind of video (usually 18+) count three times.
    const w = (weight.get(row.tweet_id) ?? 0) * (favourite.has(row.tweet_id) ? 3 : 1);
    if (h) byAuthor.set(h, (byAuthor.get(h) ?? 0) + w);
  }
  const ranked = [...byAuthor.entries()].sort((x, y) => y[1] - x[1]).map(([h]) => h);
  const picks: string[] = [];
  // New accounts of that kind first, so the pool keeps growing past the ones already liked.
  for (const h of discover.map((x) => x.toLowerCase())) {
    if (picks.length >= TOPUP_DISCOVER) break;
    if (!byAuthor.has(h) && (await claim(`author:${h}`, TOPUP_AUTHOR_EVERY_H * 60))) picks.push(h);
  }
  for (const h of ranked) {
    if (picks.length >= TOPUP_AUTHORS) break;
    if (await claim(`author:${h}`, TOPUP_AUTHOR_EVERY_H * 60)) picks.push(h);
  }
  const deadline = Date.now() + 25_000;
  const pages = await Promise.all(
    picks.map(async (h) => {
      const body = await twitterGet("/twitter/user/tweets", { userName: h }, deadline);
      const tweets: J[] = Array.isArray(body?.data?.tweets)
        ? body.data.tweets
        : Array.isArray(body?.tweets)
          ? body.tweets
          : [];
      if (body) await addCredits(CALL_CREDITS);
      return parseSearchPage({ tweets }).videos;
    }),
  );
  const videos = pages.flat();
  if (videos.length) await upsertVideos(videos, false);
  console.log(
    `topup device=${device.slice(0, 8)} authors=${picks.join(",")} videos=${videos.length}`,
  );
}

/** Stored videos read per extra page when a device has seen most of what's loaded. */
const FORYOU_DEEP_PAGE = 1000;
/** At most this many stored videos are read for one page (the rest come on later pages). */
const FORYOU_DEEP_MAX = 12_000;
/** Per-account spacing in For you: at most SPACING_MAX videos per window, SPACING_GAP_MIN apart. */
const SPACING_WINDOW_MIN = 30;
const SPACING_MAX = 3;
const SPACING_GAP_MIN = 8;

/** Minutes of recent activity that steer the next page, and how much more they count. */
const SESSION_MIN = 20;
const SESSION_BOOST = 2;
/** In the segment mix, a video seen in the last SESSION_MIN minutes counts this many times. */
const SESSION_SEGMENT_WEIGHT = 3;
/** Seen videos (newest first) whose segment is looked up for the mix. */
const SEGMENT_IDS = 3000;
/** Segments boosted at least this much get their own candidate pool; at most this many. */
const FAVOURITE_SEGMENT_BOOST = 1.5;
const FAVOURITE_SEGMENTS = 3;

/** Each stored video's segment, kept in memory: it rarely changes, and a viewer has seen thousands. */
const segmentMemo = new Map<string, string>();
const SEGMENT_MEMO_MAX = 200_000;

/** The segment of each of these videos (from `known`, memory, or a light database read). */
async function segmentsOfIds(
  ids: string[],
  known: Map<string, Video>,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const missing: string[] = [];
  for (const id of ids) {
    const v = known.get(id);
    const seg = v ? segmentOf(v) : segmentMemo.get(id);
    if (seg) out.set(id, seg);
    else missing.push(id);
  }
  const chunks: string[][] = [];
  for (let i = 0; i < missing.length; i += 200) chunks.push(missing.slice(i, i + 200));
  await Promise.all(
    chunks.map(async (chunk) => {
      const r = await db(
        `twitpic_videos?select=tweet_id,adult,adult_score,sensitive,people&tweet_id=in.(${chunk.map((i) => `"${i}"`).join(",")})`,
      ).catch(() => null);
      if (!r?.ok) return;
      for (const row of (await r.json()) as {
        tweet_id: string;
        adult: boolean | null;
        adult_score: number | null;
        sensitive: boolean | null;
        people: People | null;
      }[]) {
        const seg = segmentOf({
          adult: row.adult ?? undefined,
          suggestive: row.adult === true || (row.adult_score ?? 0) >= SUGGESTIVE_SCORE,
          sensitive: row.sensitive === true,
          people: row.people ?? undefined,
        });
        out.set(row.tweet_id, seg);
        if (segmentMemo.size >= SEGMENT_MEMO_MAX) segmentMemo.clear();
        segmentMemo.set(row.tweet_id, seg);
      }
    }),
  );
  return out;
}

/**
 * What this device did in the last few minutes, as taste deltas. Added on top of its long-run taste,
 * they make the next page follow what it is watching and liking right now, and fade out when it moves on.
 */
async function sessionTaste(
  device: string,
  byId: Map<string, Video>,
): Promise<Map<string, number>> {
  const since = new Date(Date.now() - SESSION_MIN * 60_000).toISOString();
  const r = await db(
    `twitpic_events?select=tweet_id,kind,value&device_id=eq.${device}` +
      `&kind=in.(like,unlike,share,watch,skip,open_x)&created_at=gte.${encodeURIComponent(since)}` +
      "&order=created_at.desc&limit=300",
  );
  if (!r.ok) return new Map();
  const list = (
    (await r.json()) as { tweet_id: string | null; kind: string; value: number | null }[]
  )
    .filter((e) => e.tweet_id)
    .map((e) => ({ kind: e.kind, id: e.tweet_id, value: e.value, q: null }) as TasteEvent);
  const missing = [...new Set(list.map((e) => e.id!))].filter((id) => !byId.has(id)).slice(0, 150);
  const extra = missing.length
    ? await loadRows(`select=*&tweet_id=in.(${missing.map((i) => `"${i}"`).join(",")})`).catch(
        () => [] as Video[],
      )
    : [];
  const all = new Map(byId);
  for (const v of extra) all.set(v.id, v);
  return tasteDeltas(list, (id) => {
    const v = all.get(id);
    return v ? videoFeatures(v) : undefined;
  });
}

/** Who posted each of these videos and when it was on screen, from the pool or the database. */
async function recentShown(
  pool: Video[],
  ids: string[],
  at: (id: string) => number,
): Promise<{ handle: string; atMs: number }[]> {
  const author = new Map(pool.map((v) => [v.id, v.author.handle]));
  const missing = ids.filter((id) => !author.has(id)).slice(0, 200);
  if (missing.length) {
    const r = await db(
      `twitpic_videos?select=tweet_id,author_handle&tweet_id=in.(${missing.map((i) => `"${i}"`).join(",")})`,
    );
    if (r.ok) {
      for (const x of (await r.json()) as { tweet_id: string; author_handle: string }[])
        author.set(x.tweet_id, x.author_handle);
    }
  }
  return ids.flatMap((id) => {
    const handle = author.get(id);
    return handle ? [{ handle, atMs: at(id) }] : [];
  });
}

/** Accounts this device likes most (by taste weight), for loading their stored videos. */
const FAVOURITE_AUTHORS = 25;
/** How long one device's favourite-account videos are kept in memory, fresh then stale. */
const AUTHORS_FRESH_MS = 5 * 60_000;
const AUTHORS_STALE_MS = 60 * 60_000;
/** How long For you waits for them once everything else is ready; later, they come next time. */
const AUTHORS_WAIT_MS = 250;

function favouriteAuthors(taste: Map<string, number>): string[] {
  return [...taste.entries()]
    .filter(([f, w]) => f.startsWith("a:") && w > 0.5 && /^a:[a-z0-9_]{1,15}$/.test(f))
    .sort((x, y) => y[1] - x[1])
    .slice(0, FAVOURITE_AUTHORS)
    .map(([f]) => f.slice(2));
}

/** The device's "For you" page: stored videos it hasn't watched, ranked by its taste. */
async function forYou(req: Request, p: URLSearchParams, retried = false): Promise<Response> {
  const device = deviceOf(req);
  if (!device) return noDevice();
  // How long each part of the answer took, logged at the end, so a slow For you can be traced.
  const t0 = Date.now();
  const took: Record<string, number> = {};
  const timed = <T>(name: string, job: Promise<T>): Promise<T> =>
    job.finally(() => (took[name] = Date.now() - t0));
  const limit = Math.min(Math.max(Number(p.get("limit")) || 30, 1), 60);
  const plan = contentPlan(parseSafety(p.get("safe")), parseAdult(p.get("adult")));
  const [people, topics] = await timed(
    "people",
    Promise.all([peopleFilterFor(req, p), topicFilterFor(req, p)]),
  );
  void classifyPendingPeople();
  // The client's list, in order: sent already (most recent last), not necessarily watched yet.
  const excludeList = (p.get("exclude") ?? "")
    .split(",")
    .filter((i) => /^\d{1,25}$/.test(i))
    .slice(-300);
  const exclude = new Set(excludeList);
  const lim = await getLimits();
  // Keep the live window pulling as the Live tab did (same schedule, same credit cap).
  const cfg = { ...RANGES.live, ...lim.ranges.live };
  const pulls = plan.pull === "safe" ? [false] : plan.pull === "only" ? [true] : [false, true];
  if (plan.pull !== "safe") background(checkPendingAdult().catch(() => {}));
  const states = await timed("states", pullStates("live", pulls, cfg.refreshMin));
  // Videos of any age: the viewer decides when they're done, not a date.
  const filter = [
    plan.where,
    people === "all" ? "" : `people=eq.${people}`,
    topicWhere(topics, parsePairing(p.get("pair"))),
  ]
    .filter(Boolean)
    .join("&");
  // 18+ videos are loaded on their own as well, so a taste for them isn't cut off by the row limit
  // (the database returns at most 1000 rows per query, most liked first).
  // The candidate pool is the same for every device with the same settings, so it is shared from
  // memory (see cached); only this device's taste, history and favourite accounts are read live.
  // The second pass after a top-up reads it afresh, to see the videos the top-up just added.
  const shared = (query: string) =>
    retried
      ? loadRows(query)
      : cached(`pool|${query}`, POOL_FRESH_MS, POOL_STALE_MS, () => loadRows(query));
  // This device's favourite accounts are read as soon as its taste is known, alongside the rest.
  const tasteP = tasteOf(device);
  // The match is by name without regard to case, which the database can only do row by row, so
  // it is kept short (the closest accounts, their latest videos), kept in memory per device, and
  // never allowed to hold up the page: if it's late, the page goes without it this time.
  const byAuthorsP = tasteP
    .then((t) => {
      const authors = favouriteAuthors(t);
      if (!authors.length) return [] as Video[];
      const query =
        `select=*&${filter}&author_handle=ilike(any).{${authors.join(",")}}` +
        "&order=tweeted_at.desc&limit=400";
      return cached(`authors|${device}|${query}`, AUTHORS_FRESH_MS, AUTHORS_STALE_MS, () =>
        loadRows(query),
      );
    })
    .catch(() => [] as Video[]);
  background(byAuthorsP);
  const [general, adultRows, newest, longTaste, seen, acted] = await Promise.all([
    timed("general", shared(`select=*&${filter}&order=like_count.desc&limit=1000`)),
    // With 18+ on "show" (on "only" every row is 18+ already).
    parseAdult(p.get("adult")) !== "show"
      ? Promise.resolve([] as Video[])
      : timed("adult", shared(`select=*&${filter}&adult=eq.true&order=like_count.desc&limit=1000`)),
    timed(
      "newest",
      shared(`select=*&${filter}&order=tweeted_at.desc&limit=1000`).catch(() => [] as Video[]),
    ),
    timed("taste", tasteP),
    timed("seen", seenBy(device)),
    timed("acted", actedOn(device)),
  ]);
  // The most liked alone leave out what this device is most likely to want: videos from the
  // accounts it engages with (top-ups bring in many with few likes) and the newest ones.
  const byAuthors = await timed(
    "authors",
    Promise.race([
      byAuthorsP,
      new Promise<Video[]>((done) => setTimeout(() => done([]), AUTHORS_WAIT_MS)),
    ]),
  );
  let rows = mergeUnique(mergeUnique(mergeUnique(general, adultRows), byAuthors), newest);
  // Seen most of those? Read further into the stored videos (most liked first) until there are
  // enough this device hasn't seen, so the feed keeps going for as long as anything is stored.
  const fresh = (vs: Video[]) =>
    vs.filter((v) => !seen.has(v.id) && !acted.liked.has(v.id) && !exclude.has(v.id)).length;
  for (
    let offset = FORYOU_DEEP_PAGE;
    fresh(rows) < FORYOU_LOW_WATER && offset < FORYOU_DEEP_MAX;
    offset += FORYOU_DEEP_PAGE
  ) {
    const more = await shared(
      `select=*&${filter}&order=like_count.desc&limit=${FORYOU_DEEP_PAGE}&offset=${offset}`,
    ).catch(() => [] as Video[]);
    rows = mergeUnique(rows, more);
    if (more.length < FORYOU_DEEP_PAGE) break;
  }
  // The long-run taste plus what the device did in the last few minutes, counted double.
  took["deep"] = Date.now() - t0;
  const taste = new Map(longTaste);
  for (const [f, d] of await sessionTaste(device, new Map(rows.map((v) => [v.id, v])))) {
    taste.set(f, (taste.get(f) ?? 0) + d * SESSION_BOOST);
  }
  // Which kinds of video this device engages with, by rate: shown vs liked or watched.
  const byId = new Map(rows.map((v) => [v.id, v]));
  const stats: Partial<Record<Kind, { shown: number; engaged: number }>> = {};
  for (const id of seen.keys()) {
    const v = byId.get(id);
    if (!v) continue;
    const st = (stats[kindOf(v)] ??= { shown: 0, engaged: 0 });
    st.shown += 1;
    st.engaged += acted.liked.has(id) ? 1 : acted.watched.has(id) ? 0.5 : 0;
  }
  const kindBoost = kindAffinity(stats);
  // The same by segment (kind and who is shown), over every video seen, not only those in the
  // pool; the last few minutes count SESSION_SEGMENT_WEIGHT times, so a session steers at once.
  const segs = await timed("segments", segmentsOfIds([...seen.keys()].slice(0, SEGMENT_IDS), byId));
  const segStats = new Map<string, { shown: number; engaged: number }>();
  const sessionSince = Date.now() - SESSION_MIN * 60_000;
  for (const [id, at] of seen) {
    const seg = segs.get(id);
    if (!seg) continue;
    const w = at >= sessionSince ? SESSION_SEGMENT_WEIGHT : 1;
    const st = segStats.get(seg) ?? { shown: 0, engaged: 0 };
    st.shown += w;
    st.engaged += w * engagementOf(acted.liked.has(id), acted.watched.get(id));
    segStats.set(seg, st);
  }
  const segmentBoost = segmentAffinity(segStats);
  // The pool is mostly the most liked videos overall; the favourite segments are loaded on their
  // own as well, so they don't run short while unrelated ones are plentiful.
  const favouriteSegs = [...segmentBoost.entries()]
    .filter(([seg, b]) => b >= FAVOURITE_SEGMENT_BOOST && !seg.startsWith("*|"))
    .sort((a, b) => b[1] - a[1])
    .slice(0, FAVOURITE_SEGMENTS)
    .map(([seg]) => segmentWhere(seg))
    .filter((w): w is string => !!w);
  const segRows = await timed(
    "segpools",
    Promise.all(
      favouriteSegs.map((w) =>
        shared(`select=*&${filter}&${w}&order=like_count.desc&limit=1000`).catch(
          () => [] as Video[],
        ),
      ),
    ),
  );
  for (const more of segRows) rows = mergeUnique(rows, more);
  for (const v of rows) byId.set(v.id, v);
  // The admin's blocked words/handles, duration limits and de-duplication apply here too. Liked
  // videos never come back: they live on the Likes page. De-duplication runs over the unseen videos
  // only: run over the seen ones too, a popular video already watched would stand for every unseen
  // one that merely resembles it, and a viewer who watched a lot of one kind would get none of it.
  const feedCfg = { ...lim.feed, maxPerAuthor: 0, maxPerTopic: 0 };
  const pool = sortVideos(
    rows.filter((v) => !seen.has(v.id)),
    "likes",
    Date.now(),
    feedCfg,
  ).filter((v) => !exclude.has(v.id) && !acted.liked.has(v.id));
  const favouriteKind = (Object.entries(kindBoost) as [Kind, number][]).sort(
    (a, b) => b[1] - a[1],
  )[0];
  const wantsAdult = favouriteKind?.[0] === "adult" && favouriteKind[1] >= 1.5;
  const now = Date.now();
  // Never a re-post or re-upload of a video already seen or already sent (it has a new id, the
  // same picture): those it is compared with are read even when this page's pool left them out.
  const shownIds = [
    ...new Set([
      ...excludeList,
      ...[...seen.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id),
    ]),
  ].slice(0, 400);
  const sentVideos = await timed("sent", videosByIds(shownIds, byIdAll(rows)));
  // Never a plain repeat (the same upload or picture) of a video seen or sent already.
  const unseen = strictRepeatsOf(pool, [...rows.filter((v) => seen.has(v.id)), ...sentVideos]);
  // Spread each account out: at most 3 of its videos per 30 minutes, at least 8 minutes apart.
  // Videos already sent but not yet viewed (the client's list) count as shown now.
  const recentIds = [...seen.entries()]
    .filter(([, at]) => at >= now - SPACING_WINDOW_MIN * 60_000)
    .map(([id]) => id);
  const pending = [...exclude].filter((id) => !seen.has(id));
  const blocked = spacedOutAuthors(
    await recentShown(rows, [...recentIds, ...pending], (id) => seen.get(id) ?? now),
    now,
    { windowMin: SPACING_WINDOW_MIN, max: SPACING_MAX, gapMin: SPACING_GAP_MIN },
  );
  const opts = {
    nowMs: now,
    limit,
    blocked,
    weights: lim.feed.weights,
    gravity: lim.feed.gravity,
    kindBoost,
    segmentBoost,
  };
  // Unseen videos first, always; a video already seen comes back only once nothing unseen is left.
  // Ranked three deep, then spread so clips of one story (fan re-cuts of the same moment) don't
  // come back to back, the client's last videos included.
  const sentById = new Map(sentVideos.map((v) => [v.id, v]));
  const lastSent = excludeList
    .slice(-STORY_GAP)
    .map((id) => sentById.get(id))
    .filter((v): v is Video => !!v);
  const ranked = spreadStories(
    rankForYou(unseen, taste, { ...opts, limit: limit * 3 }),
    lastSent,
    limit,
  );
  // Like TikTok: once the unseen videos of the kinds this device engages with run out, it stays with
  // those kinds (ones seen a day or more ago, the best watched first) rather than turning to whatever
  // else is unseen; a couple of slots per page still go to other videos, so a new interest can show.
  const favouriteSegNames = new Set(
    [...segmentBoost.entries()]
      .filter(([seg, b]) => b >= FAVOURITE_SEGMENT_BOOST && !seg.startsWith("*|"))
      .map(([seg]) => seg),
  );
  const isFavourite = (v: Video) => favouriteSegNames.has(segmentOf(v));
  let videos = ranked;
  if (favouriteSegNames.size && ranked.some((v) => !isFavourite(v))) {
    const rewatchBefore = now - REWATCH_AFTER_H * 3_600_000;
    const rewatch = sortVideos(
      rows.filter(
        (v) =>
          isFavourite(v) &&
          (seen.get(v.id) ?? now) < rewatchBefore &&
          !exclude.has(v.id) &&
          !acted.liked.has(v.id) &&
          !blocked.has(v.author.handle.toLowerCase()),
      ),
      "likes",
      now,
      feedCfg,
    ).sort(
      (a, b) =>
        (acted.watched.get(b.id) ?? 0) - (acted.watched.get(a.id) ?? 0) ||
        (seen.get(a.id) ?? 0) - (seen.get(b.id) ?? 0),
    );
    // Unseen favourites the ranking put lower come first, then the ones seen a while ago.
    const moreUnseen = rankForYou(unseen.filter(isFavourite), taste, { ...opts, limit: limit * 2 });
    videos = fillWithFavourites(
      ranked,
      [...moreUnseen, ...strictRepeatsOf(rewatch, sentVideos)],
      isFavourite,
      limit,
      EXPLORE_SLOTS,
      (v) =>
        (segmentBoost.get(segmentOf(v)) ?? 1) >= 0.1 &&
        (segmentBoost.get(`*|${v.people ?? "?"}`) ?? 1) >= 0.1,
    );
  }
  took["ranked"] = Date.now() - t0;
  const rt = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime;
  if (wantsAdult) {
    // Someone who mostly engages with 18+ also gets the ranked 18+ pulls of every window, which
    // find accounts they haven't seen yet (each on its own schedule, so no extra cost per page).
    for (const r of ["24h", "3d", "7d"] as const) {
      const c = { ...RANGES[r], ...lim.ranges[r] };
      const job = ensureFresh(r, true, c.refreshMin).catch(() => null);
      if (rt) rt.waitUntil(job);
    }
  }
  const favouriteIds = new Set(
    rows.filter((v) => favouriteKind && kindOf(v) === favouriteKind[0]).map((v) => v.id),
  );
  // New accounts of the favourite kind: the most liked of them this device hasn't seen yet.
  const discover = wantsAdult
    ? [
        ...new Set(
          adultRows
            .filter((v) => !seen.has(v.id) && !acted.liked.has(v.id))
            .map((v) => v.author.handle),
        ),
      ].slice(0, 20)
    : [];
  const related = (vs: Video[]) =>
    vs.filter((v) => (kindBoost[kindOf(v)] ?? 1) >= 1 || relatedCount([v], taste) > 0);
  if (
    unseen.length < FORYOU_LOW_WATER ||
    videos.length < limit ||
    (taste.size > 0 && relatedCount(related(unseen), taste) < FORYOU_LOW_WATER)
  ) {
    // Running out: pull more from the accounts this device likes (and new ones of its favourite
    // kind). At the very end, wait for it once and rank again, instead of repeating videos.
    const job = topUpFromTaste(device, favouriteIds, discover).catch((e) =>
      console.error("topup", String(e)),
    );
    if (videos.length < limit && !retried) {
      await job;
      return forYou(req, p, true);
    }
    if (rt) rt.waitUntil(job);
  }
  if (videos.length < limit) {
    // Everything stored has been seen. Rather than end the feed, bring back the videos seen longest
    // ago (liked ones stay on the Likes page); the top-ups above keep adding new ones meanwhile.
    const taken = new Set(videos.map((v) => v.id));
    const again = sortVideos(
      rows.filter((v) => seen.has(v.id)),
      "likes",
      Date.now(),
      feedCfg,
    )
      .filter((v) => !exclude.has(v.id) && !acted.liked.has(v.id) && !taken.has(v.id))
      .sort((a, b) => (seen.get(a.id) ?? 0) - (seen.get(b.id) ?? 0));
    videos.push(...notRepeatsOf(again, videos).slice(0, limit - videos.length));
  }
  console.log(
    `foryou timing total=${Date.now() - t0}ms retried=${retried} seen=${seen.size} rows=${rows.length} ` +
      Object.entries(took)
        .map(([k, v]) => `${k}=${v}`)
        .join(" "),
  );
  return json({
    videos: await withoutTakenDown(videos),
    personalized: taste.size > 0,
    refreshedAt: lastRefresh(states[0] ?? null),
    error:
      !videos.length && states[0]?.error ? "The live video source is unavailable right now." : null,
  });
}

const byIdAll = (vs: Video[]) => new Map(vs.map((v) => [v.id, v]));

/** These videos, from `known` where possible, the rest read from the database (hidden ones too). */
async function videosByIds(ids: string[], known: Map<string, Video>): Promise<Video[]> {
  const missing = ids.filter((id) => !known.has(id));
  const read: Video[] = [];
  for (let i = 0; i < missing.length; i += 150) {
    const chunk = missing.slice(i, i + 150);
    const r = await db(
      `twitpic_videos?select=*&tweet_id=in.(${chunk.map((id) => `"${id}"`).join(",")})`,
    ).catch(() => null);
    if (r?.ok) read.push(...((await r.json()) as Row[]).map(fromRow));
  }
  const readById = byIdAll(read);
  return ids.map((id) => known.get(id) ?? readById.get(id)).filter((v): v is Video => !!v);
}

async function tasteReset(req: Request): Promise<Response> {
  const device = deviceOf(req);
  if (!device) return noDevice();
  await Promise.all([
    db(`twitpic_taste?device_id=eq.${device}`, { method: "DELETE" }),
    db(`twitpic_events?device_id=eq.${device}`, { method: "DELETE" }),
  ]);
  return json({ ok: true });
}

// ---------- admin center ----------

type AdminRow = {
  password_hash: string;
  pin_hash: string;
  failed_attempts: number;
  locked_until: string | null;
};
const SESSION_HOURS = 12;
const MAX_FAILED = 5;
const LOCK_MIN = 15;

async function adminRow(): Promise<AdminRow | null> {
  const r = await db(
    "twitpic_admin?id=eq.1&select=password_hash,pin_hash,failed_attempts,locked_until",
  );
  if (!r.ok) throw new Error(`admin ${r.status}`);
  return ((await r.json()) as AdminRow[])[0] ?? null;
}

async function startSession(): Promise<string> {
  const { token, hash } = await newSessionToken();
  await db("twitpic_admin_sessions?expires_at=lt." + encodeURIComponent(new Date().toISOString()), {
    method: "DELETE",
  });
  const r = await db("twitpic_admin_sessions", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      token_hash: hash,
      expires_at: new Date(Date.now() + SESSION_HOURS * 3600_000).toISOString(),
    }),
  });
  if (!r.ok) throw new Error(`session ${r.status}`);
  return token;
}

async function hasSession(req: Request): Promise<boolean> {
  const token = req.headers.get("x-admin-token") ?? "";
  if (token.length < 20 || token.length > 100) return false;
  const now = encodeURIComponent(new Date().toISOString());
  const h = encodeURIComponent(await tokenHash(token));
  const r = await db(
    `twitpic_admin_sessions?token_hash=eq.${h}&expires_at=gt.${now}&select=token_hash`,
  );
  return r.ok && ((await r.json()) as unknown[]).length > 0;
}

const slow = () => new Promise((r) => setTimeout(r, 700)); // slows down guessing

/** Checks password + PIN, with a lock after repeated failures. Returns an error response, or null if right. */
async function checkCredentials(row: AdminRow, password: unknown, pin: unknown) {
  if (row.locked_until && Date.parse(row.locked_until) > Date.now()) {
    const min = Math.ceil((Date.parse(row.locked_until) - Date.now()) / 60_000);
    return json({ error: `Too many wrong tries. Try again in ${min} min.` }, 429);
  }
  const ok =
    typeof password === "string" &&
    typeof pin === "string" &&
    (await verifySecret(password, row.password_hash)) &&
    (await verifySecret(pin, row.pin_hash));
  if (ok) {
    if (row.failed_attempts) {
      await db("twitpic_admin?id=eq.1", {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ failed_attempts: 0, locked_until: null }),
      });
    }
    return null;
  }
  const failed = row.failed_attempts + 1;
  const lock = failed >= MAX_FAILED;
  await db("twitpic_admin?id=eq.1", {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      failed_attempts: lock ? 0 : failed,
      locked_until: lock ? new Date(Date.now() + LOCK_MIN * 60_000).toISOString() : null,
    }),
  });
  await slow();
  return json(
    {
      error: lock
        ? `Too many wrong tries. Sign-in is locked for ${LOCK_MIN} min.`
        : "Wrong password or PIN.",
    },
    lock ? 429 : 401,
  );
}

/** Sign-in actions that don't need a session. */
async function adminAuth(req: Request, action: string): Promise<Response> {
  const body = await readBody(req);
  const row = await adminRow();
  switch (action) {
    case "admin_status":
      return json({ exists: !!row });
    case "admin_setup": {
      if (row) return json({ error: "An admin account already exists. Sign in instead." }, 409);
      const problem = passwordProblem(body["password"]) ?? pinProblem(body["pin"]);
      if (problem) return json({ error: problem }, 400);
      // id is always 1, so if two people race, the second insert fails.
      const r = await db("twitpic_admin", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          id: 1,
          password_hash: await hashSecret(body["password"] as string),
          pin_hash: await hashSecret(body["pin"] as string),
        }),
      });
      if (r.status === 409) return json({ error: "An admin account already exists." }, 409);
      if (!r.ok) return json({ error: `Couldn't create the account (${r.status})` }, 500);
      return json({ token: await startSession() });
    }
    case "admin_login": {
      if (!row)
        return json({ error: "No admin account yet. Create one first.", code: "setup" }, 404);
      const bad = await checkCredentials(row, body["password"], body["pin"]);
      return bad ?? json({ token: await startSession() });
    }
  }
  return json({ error: "Unknown action" }, 400);
}

async function admin(req: Request, action: string): Promise<Response> {
  if (!(await hasSession(req))) {
    await slow();
    return json({ error: "Please sign in again." }, 401);
  }
  const body = await readBody(req);
  switch (action) {
    case "admin_stats": {
      const days = Number(body["days"]) || 7;
      const stats = await rpcJson("twitpic_admin_stats", { p_days: days });
      return json({
        stats,
        limits: await getLimits(),
        defaults: DEFAULT_LIMITS,
        creditsToday: await creditsToday(),
        freeSearchesLeft: await freeSearchesLeft(),
        payments: !!STRIPE_KEY,
        stripeMode: STRIPE_KEY.startsWith("sk_live") ? "live" : STRIPE_KEY ? "test" : null,
      });
    }
    case "admin_limits": {
      const limits = parseLimits(body["limits"]);
      const r = await db("twitpic_settings?on_conflict=id", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({ id: 1, limits, updated_at: new Date().toISOString() }),
      });
      if (!r.ok) return json({ error: `Couldn't save (${r.status})` }, 500);
      limitsCache = { at: Date.now(), value: limits };
      return json({ limits });
    }
    case "admin_refresh": {
      const range = parseRange(typeof body["range"] === "string" ? body["range"] : null);
      const key = rangeKey(range);
      await claim(key, 0);
      const ok = await refreshRange(range);
      const f = await getFetch(key);
      return ok
        ? json({ refreshedAt: lastRefresh(f), videos: f?.tweet_ids?.length ?? 0 })
        : json({ error: f?.error ?? "Refresh failed" }, 502);
    }
    case "admin_logout": {
      const h = encodeURIComponent(await tokenHash(req.headers.get("x-admin-token") ?? ""));
      await db(`twitpic_admin_sessions?token_hash=eq.${h}`, { method: "DELETE" });
      return json({ ok: true });
    }
    case "admin_change": {
      const row = await adminRow();
      if (!row) return json({ error: "No admin account" }, 404);
      const bad = await checkCredentials(row, body["password"], body["pin"]);
      if (bad) return bad;
      const newPassword = body["newPassword"] || body["password"];
      const newPin = body["newPin"] || body["pin"];
      const problem = passwordProblem(newPassword) ?? pinProblem(newPin);
      if (problem) return json({ error: problem }, 400);
      await db("twitpic_admin?id=eq.1", {
        method: "PATCH",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({
          password_hash: await hashSecret(newPassword as string),
          pin_hash: await hashSecret(newPin as string),
          updated_at: new Date().toISOString(),
        }),
      });
      // Sign out everywhere else; this browser gets a fresh session.
      await db("twitpic_admin_sessions?token_hash=neq.x", { method: "DELETE" });
      return json({ token: await startSession() });
    }
    case "admin_creators":
      return json({ creators: await adminCreators() });
    case "admin_creator_add":
      return await addCreator(body["handle"]);
    case "admin_creator_remove":
    case "admin_creator_restore": {
      const raw = typeof body["handle"] === "string" ? body["handle"].trim().replace(/^@/, "") : "";
      const handle = seoHandle(raw);
      if (!handle) return json({ error: "That isn't an X handle" }, 400);
      const removed = action === "admin_creator_remove";
      await setCreator(
        handle,
        removed
          ? { removed: true, pinned: false, added_at: new Date().toISOString() }
          : { removed: false },
      );
      if (removed) removedByAdmin.set.add(handle.toLowerCase());
      else removedByAdmin.set.delete(handle.toLowerCase());
      memo.delete(`seo|creator|${handle.toLowerCase()}`);
      memo.delete("seo|sitemap");
      return json({ creators: await adminCreators() });
    }
    case "admin_grant": {
      const device = typeof body["device"] === "string" ? body["device"].trim().toLowerCase() : "";
      const coins = Math.round(Number(body["coins"]));
      if (!isVoterId(device)) return json({ error: "That isn't a device id" }, 400);
      if (!Number.isFinite(coins) || coins === 0 || Math.abs(coins) > 100_000) {
        return json({ error: "Coins must be a whole number" }, 400);
      }
      if (coins > 0) {
        const balance = await rpcNumber("twitpic_grant_coins", {
          p_device: device,
          p_amount: coins,
          p_reason: "admin grant",
          p_ref: null,
        });
        return json({ balance });
      }
      const balance = await spend(device, -coins, "admin removal");
      if (balance === null) return json({ error: "The device has fewer coins than that" }, 400);
      return json({ balance });
    }
  }
  return json({ error: "Unknown action" }, 400);
}

async function rpcJson(fn: string, args: Record<string, unknown>): Promise<unknown> {
  const r = await db(`rpc/${fn}`, { method: "POST", body: JSON.stringify(args) });
  if (!r.ok) throw new Error(`${fn} ${r.status} ${await r.text()}`);
  return await r.json();
}

/** How long pages for search engines are kept in memory: they change with the daily rankings. */
const SEO_FRESH_MS = 10 * 60_000;
const SEO_STALE_MS = 6 * 60 * 60_000;

/**
 * Data for the pages search engines read: a topic's or a creator's most liked videos, or the
 * sitemap's list of everything worth indexing. Only videos seoIndexable passes: no 18+, nothing
 * X marks sensitive, nothing suggestive, and only videos with real reach.
 */
async function seo(p: URLSearchParams): Promise<Response> {
  const kind = p.get("kind");
  if (kind === "topic") {
    const topic = seoTopic(p.get("slug") ?? "");
    if (!topic) return json({ error: "Unknown topic" }, 404);
    const videos = await cached(`seo|topic|${topic.slug}`, SEO_FRESH_MS, SEO_STALE_MS, async () =>
      (
        await loadRows(
          `select=*&${SEO_WHERE}&visual_tags=cs.{${topic.tag}}&order=like_count.desc&limit=300`,
        )
      )
        .filter(seoIndexable)
        .slice(0, 60),
    );
    return json({ videos }, 200, 600);
  }
  if (kind === "creator") {
    const handle = seoHandle(p.get("handle") ?? "");
    if (!handle) return json({ error: "Bad handle" }, 400);
    if (isRemoved(handle)) return json({ error: "Removed" }, 404);
    const videos = await cached(
      `seo|creator|${handle.toLowerCase()}`,
      SEO_FRESH_MS,
      SEO_STALE_MS,
      async () =>
        (
          await loadRows(
            `select=*&${SEO_WHERE}&author_handle=ilike.${handle}&order=like_count.desc&limit=120`,
          )
        )
          // ilike reads _ as any character: keep only this exact handle.
          .filter((v) => v.author.handle.toLowerCase() === handle.toLowerCase() && seoIndexable(v))
          .slice(0, 60),
    );
    const [profile, related] = await Promise.all([
      creatorProfile(handle),
      cached(`seo|related|${handle.toLowerCase()}`, SEO_STALE_MS, SEO_STALE_MS, () =>
        relatedCreators(handle, videos),
      ).catch(() => []),
    ]);
    const topics: string[] = [];
    for (const tag of creatorTopics(videos)) {
      const t = SEO_TOPICS.find((x) => x.tag === tag);
      if (t) topics.push(t.slug);
    }
    return json({ videos, profile, related, topics }, 200, 600);
  }
  if (kind === "trends") {
    const body = await cached("seo|trends", 5 * 60_000, 60 * 60_000, trendsIndex);
    return json(body, 200, 300);
  }
  if (kind === "trend") {
    const slug = p.get("slug") ?? "";
    if (!/^[a-z0-9-]{2,80}$/.test(slug)) return json({ error: "Bad trend" }, 400);
    const body = await cached(`seo|trend|${slug}`, 5 * 60_000, 60 * 60_000, () => trendPage(slug));
    if (!body) return json({ error: "Unknown trend" }, 404);
    return json(body, 200, 300);
  }
  if (kind === "weeks") {
    const data = await cached("seo|sitemap", 60 * 60_000, 24 * 60 * 60_000, seoSitemap);
    return json({ weeks: data.weeks }, 200, 3600);
  }
  if (kind === "week") {
    const start = parseWeek(p.get("start") ?? "");
    if (!start || start > weekStart(new Date())) return json({ error: "Bad week" }, 400);
    const body = await cached(`seo|week|${start}`, 30 * 60_000, 6 * 60 * 60_000, () =>
      weekArticle(start),
    );
    return json(body, 200, 1800);
  }
  if (kind === "sitemap") {
    const body = await cached("seo|sitemap", 60 * 60_000, 24 * 60 * 60_000, seoSitemap);
    return json(body, 200, 3600);
  }
  if (kind === "star") {
    const star = starBySlug(p.get("slug") ?? "");
    if (!star) return json({ error: "Unknown performer" }, 404);
    // all=1: every video of the account (18+ included), for the app to show by the viewer's
    // settings after the page loads. Without it, only search-safe ones: what search engines read.
    const all = p.get("all") === "1";
    const body = await cached(`seo|star|${star.slug}|${all}`, SEO_FRESH_MS, SEO_STALE_MS, () =>
      starPage(star, all),
    );
    return json(body, 200, 600);
  }
  if (kind === "stars") {
    const body = await cached("seo|stars", SEO_FRESH_MS, SEO_STALE_MS, starsIndex);
    return json({ stars: body }, 200, 600);
  }
  return json({ error: "Unknown kind" }, 400);
}

/** Everything the sitemap lists: indexable videos (most liked first), their creators and topics. */
async function seoSitemap() {
  type Slim = {
    tweet_id: string;
    tweeted_at: string;
    author_handle: string;
    adult_score: number | null;
    visual_tags: string[] | null;
    poster_hash: string | null;
  };
  const rows: Slim[] = [];
  for (let offset = 0; offset < 30_000; offset += 1000) {
    const r = await db(
      `twitpic_videos?select=tweet_id,tweeted_at,author_handle,adult_score,visual_tags,poster_hash&${SEO_WHERE}` +
        `&order=like_count.desc&limit=1000&offset=${offset}`,
    );
    if (!r.ok) break;
    const page = (await r.json()) as Slim[];
    rows.push(...page);
    if (page.length < 1000) break;
  }
  // The same rules the pages use for their robots tag, so nothing listed here is a noindex page:
  // an account removed after a copyright notice has no pages at all (its videos answer 404).
  const ok = rows.filter(
    (r) =>
      !isRemoved(r.author_handle) &&
      (r.adult_score ?? 0) < SUGGESTIVE_SCORE &&
      !(r.visual_tags ?? []).some((t) => SEO_BLOCKED_TAGS.has(t)),
  );
  // A clip re-uploaded by other accounts is listed once, as its most liked copy (rows are most
  // liked first): near-identical pages are what Google leaves out, and they cost crawl time.
  const seenClip = new Set<string>();
  const unique = ok.filter((r) => {
    if (!r.poster_hash) return true;
    if (seenClip.has(r.poster_hash)) return false;
    seenClip.add(r.poster_hash);
    return true;
  });
  const perCreator = new Map<string, number>();
  const perTag = new Map<string, number>();
  for (const r of ok) {
    perCreator.set(r.author_handle, (perCreator.get(r.author_handle) ?? 0) + 1);
    for (const t of splitTags(r.visual_tags).tags) perTag.set(t, (perTag.get(t) ?? 0) + 1);
  }
  return {
    videos: unique.map((r) => ({ id: r.tweet_id, at: new Date(r.tweeted_at).toISOString() })),
    // Counted over every copy: the creator page lists all of its own indexable videos.
    creators: [...perCreator.entries()]
      .filter(([h, n]) => n >= CREATOR_MIN_VIDEOS && seoHandle(h))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2000)
      .map(([h]) => h),
    topics: SEO_TOPICS.filter((t) => (perTag.get(t.tag) ?? 0) >= 4).map((t) => t.slug),
    weeks: weeksWithVideos(ok.map((r) => r.tweeted_at)),
    stars: (await starsIndex().catch(() => []))
      .filter((s) => s.videos >= STAR_MIN_VIDEOS)
      .map((s) => s.slug),
    trends: (await trendsWithVideos())
      .filter((t) => t.videos >= TREND_MIN_VIDEOS)
      .map((t) => t.slug),
  };
}

// ---------- weekly articles ----------

/** Weeks (newest first) with enough indexable videos for a top 10, at most a year back. */
function weeksWithVideos(dates: string[]): string[] {
  const n = new Map<string, number>();
  for (const d of dates) {
    const w = weekStart(new Date(d));
    n.set(w, (n.get(w) ?? 0) + 1);
  }
  return [...n.entries()]
    .filter(([, c]) => c >= 10)
    .map(([w]) => w)
    .sort()
    .reverse()
    .slice(0, 52);
}

/**
 * A week's ten most viral indexable videos (one per re-upload), with what was typical for the
 * week's viral videos, so the article can say what set each one apart. Nothing here is invented.
 */
async function weekArticle(start: string) {
  const end = weekEnd(start);
  const rows = (
    await loadRows(
      `select=*&${SEO_WHERE}&tweeted_at=gte.${start}T00:00:00Z&tweeted_at=lt.${end}T00:00:00Z` +
        "&order=like_count.desc&limit=200",
    )
  ).filter(seoIndexable);
  const seen = new Set<string>();
  const top: Video[] = [];
  for (const v of rows) {
    const key = v.posterHash ?? v.id;
    if (seen.has(key)) continue;
    seen.add(key);
    top.push(v);
    if (top.length === 10) break;
  }
  const withViews = rows.filter((v) => v.stats.views > 0);
  return {
    start,
    end,
    videos: top,
    baseline: {
      likeRate: median(withViews.map((v) => v.stats.likes / v.stats.views)),
      repostRate: median(
        rows.filter((v) => v.stats.likes > 0).map((v) => v.stats.retweets / v.stats.likes),
      ),
      likes: median(rows.map((v) => v.stats.likes)),
      count: rows.length,
    },
  };
}

// ---------- daily trending searches (Google Trends → pages of X videos) ----------

/** Today's trending searches in the US (tweet_ids hold SearchTrend JSON), pulled every few hours. */
const GT_LIST = "gtrends:us";
/** Every trend seen, newest first (SearchTrend JSON), so a trend's page outlives its day. */
const GT_ARCHIVE = "gtrends:archive";
/** Trend slugs still to search on X. */
const GT_QUEUE = "gtrends:queue";
const GT_LOCK = "gtrends:lock";
const GT_REFRESH_MIN = 180;
/** How many of the day's trends get an X search (each costs a search's credits). */
const GT_SEARCH_TOP = 20;
const GT_ARCHIVE_MAX = 1500;
const trendKey = (slug: string) => `gtrend:${slug}`;

function readTrends(f: Fetch | null): SearchTrend[] {
  const out: SearchTrend[] = [];
  for (const s of f?.tweet_ids ?? []) {
    try {
      out.push(JSON.parse(s) as SearchTrend);
    } catch {
      // skip a damaged entry
    }
  }
  return out;
}

/**
 * A step per visit, as the warm-up does: every few hours read Google Trends' daily list, then
 * search X for one queued trend at a time (as a viewer with safe settings, never charged).
 */
async function trendStep(): Promise<void> {
  if (await claim(GT_LIST, GT_REFRESH_MIN)) {
    try {
      const r = await fetch("https://trends.google.com/trending/rss?geo=US", {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; xvideo/1.0)" },
        signal: AbortSignal.timeout(10000),
      });
      const trends = r.ok ? parseTrendsRss(await r.text()) : [];
      if (!trends.length) throw new Error(`rss ${r.status}`);
      await saveFetchIds(
        GT_LIST,
        trends.map((t) => JSON.stringify(t)),
        new Date().toISOString(),
      );
      const archive = readTrends(await getFetch(GT_ARCHIVE));
      const known = new Set(trends.map((t) => t.slug));
      const merged = [...trends, ...archive.filter((t) => !known.has(t.slug))].slice(
        0,
        GT_ARCHIVE_MAX,
      );
      await saveFetchIds(
        GT_ARCHIVE,
        merged.map((t) => JSON.stringify(t)),
      );
      await saveFetchIds(
        GT_QUEUE,
        trends.slice(0, GT_SEARCH_TOP).map((t) => t.slug),
      );
      memo.delete("seo|trends");
      console.log(
        `gtrends: ${trends.length} trends, ${Math.min(trends.length, GT_SEARCH_TOP)} queued`,
      );
    } catch (e) {
      console.error("gtrends list", e);
      // Try again in a quarter of an hour.
      await saveFetchIds(
        GT_LIST,
        (await getFetch(GT_LIST))?.tweet_ids ?? [],
        new Date(Date.now() - (GT_REFRESH_MIN - 15) * 60_000).toISOString(),
      );
    }
  }
  const queue = await getFetch(GT_QUEUE);
  const slug = queue?.tweet_ids[0];
  if (!slug || !(await claim(GT_LOCK, 2))) return;
  try {
    await saveFetchIds(GT_QUEUE, queue!.tweet_ids.slice(1));
    const trend = readTrends(await getFetch(GT_LIST)).find((t) => t.slug === slug);
    if (!trend) return;
    const res = await search(
      new Request("http://trends/?action=search", {
        method: "POST",
        headers: { "X-Twitpic-Device": WARM_DEVICE, "Content-Type": "application/json" },
        body: JSON.stringify({ q: trend.q }),
      }),
      true,
    ).catch(() => null);
    const body = res?.ok
      ? ((await res.json().catch(() => null)) as { videos?: Video[] } | null)
      : null;
    if (!res?.ok) await res?.body?.cancel();
    const ids = (body?.videos ?? []).filter(seoSafe).map((v) => v.id);
    if (ids.length) await saveFetchIds(trendKey(slug), ids, new Date().toISOString());
    memo.delete(`seo|trend|${slug}`);
    console.log(`gtrends: ${trend.q} → ${ids.length} videos (${res?.status ?? "failed"})`);
  } finally {
    await db(`twitpic_fetches?fetch_key=eq.${encodeURIComponent(GT_LOCK)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ fetched_at: "1970-01-01T00:00:00Z" }),
    }).catch(() => null);
  }
}

/** Archived trends with how many videos each found (newest first). */
async function trendsWithVideos(): Promise<(SearchTrend & { videos: number })[]> {
  const archive = readTrends(await getFetch(GT_ARCHIVE));
  const r = await db(
    "twitpic_fetches?select=fetch_key,tweet_ids&fetch_key=like.gtrend:*&limit=5000",
  );
  const lists = new Map<string, string[]>();
  if (r.ok) {
    for (const f of (await r.json()) as { fetch_key: string; tweet_ids: string[] }[]) {
      lists.set(f.fetch_key.slice("gtrend:".length), f.tweet_ids);
    }
  }
  // Counted as the trend page counts them (search-safe videos only), so the sitemap never lists a
  // trend whose page then says noindex.
  const all = [...new Set([...lists.values()].flat())];
  const safe = new Set<string>();
  for (let i = 0; i < all.length; i += 200) {
    const chunk = all.slice(i, i + 200);
    const rows = await loadRows(
      `select=*&tweet_id=in.(${chunk.map((id) => `"${id}"`).join(",")})`,
    ).catch(() => [] as Video[]);
    for (const v of rows) if (seoSafe(v)) safe.add(v.id);
  }
  return archive.map((t) => ({
    ...t,
    videos: (lists.get(t.slug) ?? []).filter((id) => safe.has(id)).length,
  }));
}

/** The trends list page: today's trends, then the past ones that found videos. */
async function trendsIndex() {
  const all = await trendsWithVideos();
  const today = new Set(readTrends(await getFetch(GT_LIST)).map((t) => t.slug));
  return {
    today: all.filter((t) => today.has(t.slug)),
    past: all.filter((t) => !today.has(t.slug) && t.videos >= TREND_MIN_VIDEOS).slice(0, 300),
  };
}

// ---------- performer pages (only their own X accounts' posts) ----------

/** star:<slug> holds the performer's own handle ([] when none passed), fetched_at when last read. */
const starKey = (slug: string) => `star:${slug}`;
const STAR_LOCK = "stars:lock";
/** Each performer's account is found once and re-read this often, a few per step. */
const STAR_REFRESH_H = 24;
/** After a failed lookup (no credits, X down) the performer is tried again after about this long. */
const STAR_RETRY_H = 1;
const STARS_PER_STEP = 2;

// ---------- creator profiles (their X bio, picture and link for their page) ----------

/** How often a creator's profile is read again (one $0.001 call each). */
const PROFILE_REFRESH_DAYS = 7;
/** Profiles read per step; a step must end well inside a minute. */
const PROFILES_PER_STEP = 12;
const PROFILE_LOCK = "profiles:lock";

type CreatorRow = {
  handle: string;
  screen_name: string;
  name: string;
  bio: string;
  avatar: string | null;
  banner: string | null;
  website: string | null;
  followers: number;
  verified: boolean;
  unavailable: boolean;
  refreshed_at: string;
};

/** Creators the admin added: always harvested daily and their profiles kept fresh. */
async function pinnedCreators(): Promise<string[]> {
  const r = await db(
    "twitpic_creators?pinned=is.true&removed=is.false&select=screen_name&limit=2000",
  );
  if (!r.ok) return [];
  return ((await r.json()) as { screen_name: string }[]).map((x) => x.screen_name);
}

/** Sets fields on a creator's row, creating it (spelled `screenName`) if there is none. */
async function setCreator(
  handle: string,
  fields: Record<string, unknown>,
  screenName = handle,
): Promise<void> {
  const key = encodeURIComponent(handle.toLowerCase());
  const r = await db(`twitpic_creators?handle=eq.${key}`, {
    method: "PATCH",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify(fields),
  });
  if (r.ok && ((await r.json()) as unknown[]).length) return;
  const ins = await db("twitpic_creators", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      handle: handle.toLowerCase(),
      screen_name: screenName,
      // Not read yet: the next profile step reads it.
      refreshed_at: "1970-01-01T00:00:00Z",
      ...fields,
    }),
  });
  if (!ins.ok) throw new Error(`creator ${ins.status}`);
}

/** The admin's creator list: added and removed creators, newest first. */
async function adminCreators(): Promise<unknown[]> {
  const r = await db(
    "twitpic_creators?or=(pinned.is.true,removed.is.true)" +
      "&select=screen_name,name,followers,avatar,pinned,removed,unavailable,added_at" +
      "&order=added_at.desc.nullslast&limit=500",
  );
  if (!r.ok) throw new Error(`creators ${r.status}`);
  return await r.json();
}

/**
 * Adds a creator by X handle: checks the account exists, stores its profile, reads its newest
 * posts now (their videos show at once) and keeps it in the daily harvest from then on.
 */
async function addCreator(raw: unknown): Promise<Response> {
  const handle = seoHandle(typeof raw === "string" ? raw.trim().replace(/^@/, "") : "");
  if (!handle) return json({ error: "That isn't an X handle" }, 400);
  if (isRemovedHandle(handle)) {
    return json({ error: "That account was removed after a copyright notice" }, 400);
  }
  if (!API_KEY) return json({ error: "No GetXAPI key" }, 500);
  const deadline = Date.now() + 25_000;
  const info = await twitterGet("/twitter/user/info", { userName: handle }, deadline);
  if (info) await addCredits(CALL_CREDITS);
  const p = parseUserInfo(info, handle);
  if (!p) return json({ error: `No X account @${handle} (or it is suspended)` }, 404);
  const now = new Date().toISOString();
  await setCreator(
    p.handle,
    {
      screen_name: p.handle,
      name: p.name,
      bio: p.bio,
      avatar: p.avatar,
      banner: p.banner,
      website: p.website,
      followers: p.followers,
      verified: p.verified,
      unavailable: false,
      refreshed_at: now,
      pinned: true,
      removed: false,
      added_at: now,
    },
    p.handle,
  );
  removedByAdmin.set.delete(p.handle.toLowerCase());
  let videos: Video[] = [];
  const body = await twitterGet("/twitter/user/tweets", { userName: p.handle }, deadline);
  if (body) {
    await addCredits(CALL_CREDITS);
    videos = parseSearchPage({ tweets: Array.isArray(body?.tweets) ? body.tweets : [] }).videos;
    if (videos.length) await upsertVideos(videos, false);
  }
  memo.delete(`seo|creator|${p.handle.toLowerCase()}`);
  return json({ creator: p, videos: videos.length });
}

/** A creator's stored profile, or null (not read yet, or the account is gone). */
async function creatorProfile(handle: string): Promise<CreatorProfile | null> {
  const r = await db(
    `twitpic_creators?handle=eq.${encodeURIComponent(handle.toLowerCase())}&unavailable=is.false&select=*`,
  ).catch(() => null);
  if (!r?.ok) return null;
  const row = ((await r.json()) as CreatorRow[])[0];
  if (!row) return null;
  return {
    handle: row.screen_name,
    name: row.name,
    bio: row.bio,
    avatar: row.avatar,
    banner: row.banner,
    website: row.website,
    followers: Number(row.followers) || 0,
    verified: row.verified,
  };
}

/**
 * Up to 8 other creators with pages who post the same topics, most liked first: links between
 * creator pages, so search engines find them through each other and not only the sitemap.
 */
async function relatedCreators(
  handle: string,
  videos: Video[],
): Promise<{ handle: string; name: string }[]> {
  const tags = creatorTopics(videos);
  if (!tags.length) return [];
  const [r, map] = await Promise.all([
    db(
      `twitpic_videos?select=author_handle,author_name&${SEO_WHERE}` +
        `&visual_tags=ov.{${tags.join(",")}}&order=like_count.desc&limit=500`,
    ),
    cached("seo|sitemap", 60 * 60_000, 24 * 60 * 60_000, seoSitemap),
  ]);
  if (!r.ok) return [];
  const withPages = new Set(map.creators.map((h) => h.toLowerCase()));
  const count = new Map<string, { handle: string; name: string; n: number }>();
  for (const row of (await r.json()) as { author_handle: string; author_name: string }[]) {
    const k = row.author_handle.toLowerCase();
    if (k === handle.toLowerCase() || !withPages.has(k)) continue;
    const c = count.get(k) ?? { handle: row.author_handle, name: row.author_name, n: 0 };
    c.n++;
    count.set(k, c);
  }
  return [...count.values()]
    .sort((a, b) => b.n - a.n)
    .slice(0, 8)
    .map(({ handle: h, name }) => ({ handle: h, name: name || h }));
}

/**
 * Reads the X profiles of creators with pages that have none yet or an old one, a few per step:
 * their bio, picture, follower count and own link (their link-in-bio) for the page's header.
 */
async function profileStep(): Promise<void> {
  if (!API_KEY) return;
  const lim = await getLimits();
  if (lim.paused || (await creditsToday()) >= lim.dailyCreditCap) return;
  if (!(await claim(PROFILE_LOCK, 2))) return;
  try {
    const map = await cached("seo|sitemap", 60 * 60_000, 24 * 60 * 60_000, seoSitemap);
    const r = await db("twitpic_creators?select=handle,refreshed_at&limit=20000");
    const seen = new Map<string, number>();
    if (r.ok) {
      for (const row of (await r.json()) as { handle: string; refreshed_at: string }[]) {
        seen.set(row.handle, Date.parse(row.refreshed_at));
      }
    }
    const stale = Date.now() - PROFILE_REFRESH_DAYS * 86_400_000;
    // Never read first, then the oldest; the sitemap lists creators with the most videos first.
    const due = [...new Set([...(await pinnedCreators()), ...map.creators])]
      .filter((h) => !isRemoved(h))
      .filter((h) => (seen.get(h.toLowerCase()) ?? 0) < stale)
      .sort((a, b) => (seen.get(a.toLowerCase()) ?? 0) - (seen.get(b.toLowerCase()) ?? 0))
      .slice(0, PROFILES_PER_STEP);
    const deadline = Date.now() + 40_000;
    for (const h of due) {
      if (deadline - Date.now() < 5000) break;
      const body = await twitterGet("/twitter/user/info", { userName: h }, deadline);
      if (!body) continue;
      await addCredits(CALL_CREDITS);
      const p = parseUserInfo(body, h);
      await db("twitpic_creators?on_conflict=handle", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify({
          handle: h.toLowerCase(),
          screen_name: p?.handle ?? h,
          name: p?.name ?? "",
          bio: p?.bio ?? "",
          avatar: p?.avatar ?? null,
          banner: p?.banner ?? null,
          website: p?.website ?? null,
          followers: p?.followers ?? 0,
          verified: p?.verified ?? false,
          unavailable: !p,
          refreshed_at: new Date().toISOString(),
        }),
      });
    }
    if (due.length) console.log(`profiles: read ${due.length}`);
  } finally {
    await db(`twitpic_fetches?fetch_key=eq.${encodeURIComponent(PROFILE_LOCK)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ fetched_at: "1970-01-01T00:00:00Z" }),
    }).catch(() => null);
  }
}

// ---------- daily harvest (a bigger, fresher library for search engines) ----------

const HARVEST_QUEUE = "harvest:queue";
const HARVEST_LOCK = "harvest:lock";
/** A new round starts a day after the last one was planned. */
const HARVEST_EVERY_MIN = 24 * 60;
/** Search pages read per term (about 20 posts a page, $0.001 a page). */
const HARVEST_PAGES = 5;
/** Accounts whose latest posts are read each day (one page each), most indexable videos first. */
const HARVEST_ACCOUNTS = 200;
/** Queue items worked per visit; one visit's background work must end well inside a minute. */
const HARVEST_PER_STEP = 2;
const HARVEST_STEP_MS = 40_000;

/** Today's harvest list: topics, X's and Google's trends, then the best accounts' timelines. */
async function harvestList(): Promise<string[]> {
  const [xTrends, google, map] = await Promise.all([
    getFetch(TRENDS_KEY).catch(() => null),
    getFetch(GT_LIST).catch(() => null),
    cached("seo|sitemap", 60 * 60_000, 24 * 60 * 60_000, seoSitemap).catch(() => null),
  ]);
  const terms = [
    ...SEO_TOPICS.map((t) => t.name),
    ...(xTrends?.tweet_ids ?? []),
    ...readTrends(google).map((t) => t.q),
  ];
  const handles = [...(await pinnedCreators()), ...(map?.creators ?? [])].filter(
    (h) => !isRemoved(h),
  );
  return harvestPlan(terms, handles, HARVEST_ACCOUNTS);
}

/**
 * The daily harvest, a step per visit (as the warm-up and the trends do): searches each topic and
 * trend for popular videos (HARVEST_PAGES pages) and reads the newest posts of the accounts with the
 * most indexable videos, storing every video found. About 500–700 calls ($0.50–0.70) a day, and
 * always inside the admin's daily credit cap.
 */
async function harvestStep(): Promise<void> {
  if (!API_KEY) return;
  const lim = await getLimits();
  if (lim.paused || (await creditsToday()) >= lim.dailyCreditCap) return;
  let queue = await getFetch(HARVEST_QUEUE).catch(() => null);
  const ageMin = queue ? (Date.now() - Date.parse(queue.fetched_at)) / 60_000 : Infinity;
  const due = ageMin >= HARVEST_EVERY_MIN;
  if (!due && !queue?.tweet_ids.length) return;
  // One step at a time; a lock left by a cut-off run frees itself after two minutes.
  if (!(await claim(HARVEST_LOCK, 2))) return;
  const deadline = Date.now() + HARVEST_STEP_MS;
  try {
    if (due) {
      await saveFetchIds(HARVEST_QUEUE, await harvestList(), new Date().toISOString());
      queue = await getFetch(HARVEST_QUEUE);
    }
    const items = (queue?.tweet_ids ?? []).slice(0, HARVEST_PER_STEP);
    if (!items.length) return;
    // Taken off the queue first: an item that fails isn't retried all day.
    await saveFetchIds(HARVEST_QUEUE, queue!.tweet_ids.slice(items.length));
    for (const item of items) {
      if (deadline - Date.now() < 8000) break;
      let videos: Video[] = [];
      if (item.startsWith("q:")) {
        const q = harvestQuery(item.slice(2), lim.feed);
        if (q) videos = await searchTwitter(q, "Top", HARVEST_PAGES, deadline).catch(() => []);
      } else if (item.startsWith("u:")) {
        const body = await twitterGet(
          "/twitter/user/tweets",
          { userName: item.slice(2) },
          deadline,
        );
        if (body) {
          await addCredits(CALL_CREDITS);
          videos = parseSearchPage({
            tweets: Array.isArray(body?.tweets) ? body.tweets : [],
          }).videos;
        }
      }
      if (videos.length) await upsertVideos(videos, false);
      console.log(`harvest ${item.slice(0, 80)}: ${videos.length} videos`);
    }
    console.log(`harvest: ${queue!.tweet_ids.length - items.length} left`);
  } finally {
    await db(`twitpic_fetches?fetch_key=eq.${encodeURIComponent(HARVEST_LOCK)}`, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ fetched_at: "1970-01-01T00:00:00Z" }),
    }).catch(() => null);
  }
}

/** A few performers whose account is due: find it (once), then read its latest posts. */
async function starStep(): Promise<void> {
  const lim = await getLimits();
  if (!API_KEY || lim.paused || (await creditsToday()) >= lim.dailyCreditCap) return;
  if (!(await claim(STAR_LOCK, 5))) return;
  const r = await db(
    "twitpic_fetches?select=fetch_key,fetched_at&fetch_key=like.star:*&limit=1000",
  );
  const last = new Map<string, number>();
  if (r.ok) {
    for (const f of (await r.json()) as { fetch_key: string; fetched_at: string }[]) {
      last.set(f.fetch_key.slice("star:".length), Date.parse(f.fetched_at));
    }
  }
  const now = Date.now();
  const due = STARS.filter((s) => STAR_HANDLES[s.slug] !== null)
    .filter((s) => now - (last.get(s.slug) ?? 0) > STAR_REFRESH_H * 3_600_000)
    .sort((a, b) => (last.get(a.slug) ?? 0) - (last.get(b.slug) ?? 0))
    .slice(0, STARS_PER_STEP);
  for (const star of due) await refreshStar(star).catch((e) => console.error("star", star.slug, e));
}

async function refreshStar(star: Star): Promise<void> {
  const deadline = Date.now() + 25_000;
  const key = starKey(star.slug);
  const prev = (await getFetch(key))?.tweet_ids ?? [];
  const retryLater = () =>
    saveFetchIds(
      key,
      prev,
      new Date(Date.now() - (STAR_REFRESH_H - STAR_RETRY_H) * 3_600_000).toISOString(),
    );
  let handle: string | null = STAR_HANDLES[star.slug] ?? prev[0] ?? null;
  if (!handle) {
    const people = await twitterGet("/twitter/user/search", { q: star.name }, deadline);
    if (!people) return retryLater();
    const users: J[] = Array.isArray(people?.users) ? people.users : [];
    await addCredits(CALL_CREDITS);
    handle = pickStarAccount(users, star)?.handle ?? null;
  }
  if (!handle) {
    // No account passed: no page. Looked for again after STAR_REFRESH_H.
    await saveFetchIds(key, [], new Date().toISOString());
    console.log(`star ${star.slug}: no account found`);
    return;
  }
  const body = await twitterGet("/twitter/user/tweets", { userName: handle }, deadline);
  if (!body) return retryLater();
  const tweets: J[] = Array.isArray(body?.tweets)
    ? body.tweets
    : Array.isArray(body?.data?.tweets)
      ? body.data.tweets
      : [];
  await addCredits(CALL_CREDITS);
  // Their own posts only: a repost shows someone else's video.
  const own = handle.toLowerCase();
  const videos = parseSearchPage({ tweets }).videos.filter(
    (v) => v.author.handle.toLowerCase() === own,
  );
  await upsertVideos(videos, false);
  await saveFetchIds(key, [handle], new Date().toISOString());
  for (const k of [...memo.keys()]) if (k.startsWith("seo|star")) memo.delete(k);
  console.log(`star ${star.slug}: @${handle}, ${videos.length} videos`);
}

/** The performer's handle: set by hand, or the account the lookup found; null for none (yet). */
async function starHandle(star: Star): Promise<string | null> {
  const set = STAR_HANDLES[star.slug];
  if (set !== undefined) return set;
  return (await getFetch(starKey(star.slug)))?.tweet_ids[0] ?? null;
}

/** A performer's page: their account and its videos, most liked first (search-safe unless `all`). */
async function starPage(star: Star, all: boolean) {
  const handle = await starHandle(star);
  const videos = handle
    ? (
        await loadRows(
          `select=*&author_handle=ilike.${handle}&order=like_count.desc&limit=${all ? 200 : 120}`,
        )
      )
        // ilike reads _ as any character: keep only this exact handle.
        .filter(
          (v) => v.author.handle.toLowerCase() === handle.toLowerCase() && (all || seoSafe(v)),
        )
        .slice(0, all ? 200 : 60)
    : [];
  return { star: { ...star, handle }, videos };
}

/** Every performer with an account, and how many search-safe videos of theirs are stored. */
async function starsIndex(): Promise<(Star & { handle: string; videos: number })[]> {
  const r = await db("twitpic_fetches?select=fetch_key,tweet_ids&fetch_key=like.star:*&limit=1000");
  const found = new Map<string, string>();
  if (r.ok) {
    for (const f of (await r.json()) as { fetch_key: string; tweet_ids: string[] }[]) {
      if (f.tweet_ids[0]) found.set(f.fetch_key.slice("star:".length), f.tweet_ids[0]);
    }
  }
  const withHandle = STARS.flatMap((s) => {
    const set = STAR_HANDLES[s.slug];
    const handle = set === undefined ? found.get(s.slug) : set;
    return handle ? [{ ...s, handle }] : [];
  });
  if (!withHandle.length) return [];
  const counts = new Map<string, number>();
  const rows = await loadRows(
    `select=*&author_handle=ilike(any).{${withHandle.map((s) => s.handle).join(",")}}` +
      "&sensitive=is.false&adult=not.is.true&limit=5000",
  ).catch(() => [] as Video[]);
  for (const v of rows) {
    if (!seoSafe(v)) continue;
    const h = v.author.handle.toLowerCase();
    counts.set(h, (counts.get(h) ?? 0) + 1);
  }
  return withHandle.map((s) => ({ ...s, videos: counts.get(s.handle.toLowerCase()) ?? 0 }));
}

/** One trend's page: the trend, its news and its safe X videos, most liked first. */
async function trendPage(slug: string) {
  const trend = readTrends(await getFetch(GT_ARCHIVE)).find((t) => t.slug === slug);
  if (!trend) return null;
  const ids = (await getFetch(trendKey(slug)))?.tweet_ids ?? [];
  const videos = ids.length
    ? (await loadRows(`select=*&tweet_id=in.(${ids.map((i) => `"${i}"`).join(",")})`))
        .filter(seoSafe)
        .sort((a, b) => b.stats.likes - a.stats.likes)
        .slice(0, 40)
    : [];
  return { trend, videos };
}

/**
 * The link-preview picture of a video: its poster with a play button in the middle, as a JPEG.
 * Share pages name it as og:image and twitter:image. Without a readable poster it sends the plain
 * poster (or 404), so a preview still shows something.
 */
async function ogImage(p: URLSearchParams): Promise<Response> {
  const id = p.get("id") ?? "";
  if (!/^\d{1,25}$/.test(id)) return new Response("Bad id", { status: 400, headers: CORS });
  let poster: string | null = null;
  const r = await db(`twitpic_videos?select=poster_url&hidden=is.false&tweet_id=eq.${id}`);
  if (r.ok) poster = ((await r.json()) as { poster_url: string | null }[])[0]?.poster_url ?? null;
  if (!poster) {
    try {
      const fx = await fetch(`https://api.fxtwitter.com/status/${id}`, {
        headers: { "User-Agent": "twitpic-api/1.0" },
        signal: AbortSignal.timeout(5000),
      });
      const v = fx.ok ? fxStatusToVideo(await fx.json()) : null;
      if (v && !v.adult) poster = v.video.poster;
    } catch {
      // no poster
    }
  }
  if (!poster) return new Response("Not found", { status: 404, headers: CORS });
  const src = sizedPoster(poster, "medium") ?? poster;
  try {
    const img = await fetch(src, { signal: AbortSignal.timeout(6000) });
    if (!img.ok) throw new Error(`poster ${img.status}`);
    const pic = jpeg.decode(new Uint8Array(await img.arrayBuffer()), {
      useTArray: true,
      maxResolutionInMP: 3,
      maxMemoryUsageInMB: 64,
    });
    drawPlayButton(pic.data, pic.width, pic.height);
    const out = jpeg.encode({ data: pic.data, width: pic.width, height: pic.height }, 85);
    return new Response(out.data, {
      headers: {
        ...CORS,
        "Content-Type": "image/jpeg",
        "Cache-Control": "public, max-age=604800, immutable",
      },
    });
  } catch (e) {
    console.error("og image", id, String(e));
    return Response.redirect(poster, 302);
  }
}

async function video(p: URLSearchParams): Promise<Response> {
  const id = p.get("id") ?? "";
  if (!/^\d{1,25}$/.test(id)) return json({ error: "Bad id" }, 400);
  const rows = await loadRows(`select=*&tweet_id=eq.${id}`);
  if (rows[0]) return json({ video: rows[0] }, 200, 60);
  // A share link must open whether or not the video is still trending. Videos are never deleted,
  // so a miss is either a code cut short when it was pasted, or a post xvideo never stored.
  for (const [lo, hi] of truncatedIdRanges(id)) {
    const near = await loadRows(`select=*&tweet_id=gte.${lo}&tweet_id=lte.${hi}&limit=2`);
    if (near.length === 1) return json({ video: near[0] }, 200, 60);
  }
  if (id.length < 15) return json({ error: "Not found" }, 404);
  // Hidden by the 18+ check for everyone: never fetched again.
  const hidden = await db(`twitpic_videos?select=tweet_id&tweet_id=eq.${id}`);
  if (hidden.ok && ((await hidden.json()) as unknown[]).length) {
    return json({ error: "Not found" }, 404);
  }
  try {
    const r = await fetch(`https://api.fxtwitter.com/status/${id}`, {
      headers: { "User-Agent": "twitpic-api/1.0" },
      signal: AbortSignal.timeout(8000),
    });
    const v = r.ok ? fxStatusToVideo(await r.json()) : null;
    if (!v || v.id !== id || isRemoved(v.author.handle)) {
      return json({ error: "Not found" }, 404);
    }
    await upsertVideos([v], v.sensitive);
    return json({ video: v }, 200, 60);
  } catch {
    return json({ error: "Not found" }, 404);
  }
}

async function vote(req: Request): Promise<Response> {
  const body = (await req.json().catch(() => null)) as {
    id?: unknown;
    voter?: unknown;
    on?: unknown;
  } | null;
  const id = typeof body?.id === "string" ? body.id : "";
  const voter = body?.voter;
  const on = body?.on;
  if (!/^\d{1,25}$/.test(id) || !isVoterId(voter) || typeof on !== "boolean") {
    return json({ error: "Bad vote" }, 400);
  }
  const r = await db("rpc/twitpic_vote", {
    method: "POST",
    body: JSON.stringify({ p_tweet_id: id, p_voter: voter.toLowerCase(), p_on: on }),
  });
  if (!r.ok)
    return json(
      { error: r.status === 409 ? "Not found" : "Couldn't record the vote" },
      r.status === 409 ? 404 : 500,
    );
  return json({ votes: Number(await r.json()) });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const p = new URL(req.url).searchParams;
  const action = p.get("action") ?? "feed";
  await loadRemoved().catch(() => {});
  if (req.method === "POST") {
    try {
      switch (action) {
        case "vote":
          return await vote(req);
        case "search":
          return await search(req);
        case "refresh":
          return await paidRefresh(req);
        case "unlock":
          return await unlock(req);
        case "checkout":
          return await checkout(req);
        case "claim":
          return await claimCoins(req);
        case "view":
          return await view(req);
        case "perf":
          return await perf(req);
        case "events":
          return await events(req);
        case "taste_reset":
          return await tasteReset(req);
        case "admin_status":
        case "admin_setup":
        case "admin_login":
          return await adminAuth(req, action);
        case "admin_stats":
        case "admin_logout":
        case "admin_change":
        case "admin_limits":
        case "admin_refresh":
        case "admin_grant":
        case "admin_creators":
        case "admin_creator_add":
        case "admin_creator_remove":
        case "admin_creator_restore":
          return await admin(req, action);
        default:
          return json({ error: "Unknown action" }, 400);
      }
    } catch (e) {
      console.error(e);
      return json({ error: "Something went wrong" }, 500);
    }
  }
  if (req.method !== "GET") return json({ error: "Use GET or POST" }, 405);
  try {
    switch (action) {
      case "feed":
        background(harvestStep().catch((e) => console.error("harvest", e)));
        return await feed(req, p);
      case "look_backfill":
        return await lookBackfill(req, p);
      case "wallet":
        return await wallet(req);
      case "foryou":
        // Any visit can start the daily warm-up; it runs after the answer is sent.
        {
          const warmUp = warmStep().catch((e) => console.error("warm", e));
          const rt = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } })
            .EdgeRuntime;
          if (rt) rt.waitUntil(warmUp);
        }
        background(trendStep().catch((e) => console.error("gtrends", e)));
        return await forYou(req, p);
      case "checkout_done":
        return checkoutDone(p);
      case "search":
        return json({ error: "Update xvideo: search now costs coins." }, 410);
      case "video":
        return await video(p);
      case "og":
        return await ogImage(p);
      case "seo":
        background(trendStep().catch((e) => console.error("gtrends", e)));
        background(starStep().catch((e) => console.error("stars", e)));
        background(harvestStep().catch((e) => console.error("harvest", e)));
        return await seo(p);
      case "topics":
        return await topics();
      case "suggest":
        return await suggest(p);
      case "tick": {
        // Called every two minutes by a pg_cron job, so the background work runs day and night and
        // not only when someone visits. Each job has its own lock and the daily credit cap.
        const jobs = await Promise.allSettled([
          harvestStep(),
          profileStep(),
          trendStep(),
          starStep(),
        ]);
        return json({
          ok: true,
          failed: jobs.filter((j) => j.status === "rejected").length,
          harvestLeft: (await getFetch(HARVEST_QUEUE).catch(() => null))?.tweet_ids.length ?? 0,
        });
      }
      case "health":
        return json({
          ok: true,
          key: !!API_KEY,
          provider: "getxapi",
          harvestLeft: (await getFetch(HARVEST_QUEUE).catch(() => null))?.tweet_ids.length ?? 0,
          moderation: !!adultKey(),
          payments: !!STRIPE_KEY,
          creditsToday: await creditsToday(),
          creditCap: (await getLimits()).dailyCreditCap,
        });
      default:
        return json({ error: "Unknown action" }, 400);
    }
  } catch (e) {
    console.error(e);
    return json({ error: "Something went wrong" }, 500);
  }
});
