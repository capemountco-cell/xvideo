// twitpic: pure helpers for turning GetXAPI search results into feed videos.
// No I/O here so they can be unit-tested with Vitest (src/test/backend-parse.test.ts).

export type Video = {
  id: string;
  url: string;
  text: string;
  author: { handle: string; name: string; avatar: string | null; verified: boolean };
  video: {
    url: string;
    poster: string | null;
    durationMs: number | null;
    width: number | null;
    height: number | null;
  };
  stats: {
    likes: number;
    retweets: number;
    replies: number;
    quotes: number;
    views: number;
    bookmarks: number;
  };
  lang: string | null;
  sensitive: boolean;
  createdAt: string; // ISO 8601
  /** Thumbs-up votes from xvideo viewers. */
  votes: number;
  /** 64-bit difference hash of the poster, 16 hex digits; finds re-uploads of the same video. */
  posterHash?: string;
  /** True once the 18+ check found nudity or sexual content in the poster. */
  adult?: boolean;
  /** The poster is at least somewhat sexual (a teaser), 18+ or not: a taste signal. */
  suggestive?: boolean;
  /** What the poster looks like (VISUAL_TAGS); absent until the look classifier has run. */
  tags?: string[];
  /** Words the vision model used to describe the poster's scene (setting, action, colours, text). */
  scene?: string[];
  /** Who the video mainly shows, for the paid Women / Men filter; absent until classified. */
  people?: People;
};

/** Who a video mainly shows. */
export type People = "female" | "male" | "mixed" | "none";
/** The paid filter: everyone, or only videos mainly showing women or men. */
export type PeopleFilter = "all" | "female" | "male";

export function parsePeopleFilter(v: unknown): PeopleFilter {
  return v === "female" || v === "male" ? v : "all";
}

/** The classifier's answer ({"people":"female"} or a bare word) as a People value, else null. */
export function parsePeopleAnswer(text: unknown): People | null {
  if (typeof text !== "string") return null;
  let word = text;
  try {
    const j = JSON.parse(text) as { people?: unknown };
    if (typeof j?.people === "string") word = j.people;
  } catch {
    // a bare word
  }
  const w = word
    .trim()
    .toLowerCase()
    .replace(/[^a-z]/g, "");
  return w === "female" || w === "male" || w === "mixed" || w === "none" ? w : null;
}

/**
 * What a poster looks like, as tags a vision model picks from this fixed list (a fixed list, so two
 * videos that look alike share tags). They are For you taste features: liking a video teaches its look.
 */
export const VISUAL_TAGS = [
  // setting
  "bedroom",
  "bathroom",
  "shower",
  "kitchen",
  "car",
  "outdoors",
  "beach",
  "pool",
  "gym",
  "mirror",
  "office",
  "street",
  "stage",
  "studio",
  // framing
  "closeup",
  "face",
  "full-body",
  "from-behind",
  "pov",
  "selfie",
  // people
  "solo",
  "couple",
  // an ad or promotion rather than a moment
  "promo",
  // who is shown together in a romantic or sexual moment (kissing, intimacy, sex)
  "pair-mf",
  "pair-mm",
  "pair-ff",
  "group",
  // appearance
  "blonde",
  "brunette",
  "redhead",
  "black-hair",
  "tattoos",
  "curvy",
  "slim",
  "petite",
  "muscular",
  "glasses",
  // clothing
  "lingerie",
  "bikini",
  "dress",
  "casual",
  "sportswear",
  "uniform",
  "costume",
  "topless",
  "nude",
  // what is happening
  "dancing",
  "posing",
  "talking",
  "workout",
  "cooking",
  "sports",
  "animals",
  "gaming",
  "music",
  "comedy",
  "news",
  "vehicles",
  "food",
  "nature",
  "text-on-screen",
  "cartoon",
  "meme",
  "violence",
  // not a real video: X's "video not displayed / removed / unavailable" card (hidden from every list)
  "removed-notice",
] as const;

/** Tags that show bare skin: a picture with none of these and no person is seldom 18+. */
const SKIN_TAGS = ["nude", "topless", "lingerie", "bikini"];
/** Settings that are seldom 18+ without bare skin: performances, sport, news, music, games. */
const PUBLIC_TAGS = ["stage", "studio", "sports", "news", "music", "gaming", "comedy", "talking"];
/** A picture with no person and no bare skin counts as 18+ only from this sexual score up. */
export const NO_PERSON_ADULT = 0.8;
/** A picture in a PUBLIC_TAGS setting, with no bare skin, counts as 18+ only from this score up. */
export const PUBLIC_ADULT = 0.7;

/**
 * The sexual score a video needs to count as 18+, given what its picture shows; 0 when the usual
 * bar applies. No person and no bare skin (a doodle scored 0.56) needs NO_PERSON_ADULT; a stage,
 * studio, sport or music setting with no bare skin (a music snippet scored 0.57) needs PUBLIC_ADULT.
 * Unknown people or tags never raise it.
 */
export function adultBar(people: string | null | undefined, tags: string[] | null | undefined) {
  if (!tags || tags.some((t) => SKIN_TAGS.includes(t))) return 0;
  if (people === "none") return NO_PERSON_ADULT;
  if (tags.some((t) => PUBLIC_TAGS.includes(t))) return PUBLIC_ADULT;
  return 0;
}

/** True when a video scored as 18+ falls short of the bar its picture sets (see adultBar). */
export function notReallyAdult(
  people: string | null | undefined,
  tags: string[] | null | undefined,
  score: number,
): boolean {
  return score < adultBar(people, tags);
}

/** The tag that marks a poster as X's takedown or unavailable card rather than footage. */
export const REMOVED_TAG = "removed-notice";

/**
 * A video to drop: its poster is X's takedown card, or neither we (poster_hash "::") nor the vision
 * model (no tags) could read its poster, which is what a copyright-removed video's poster looks like.
 */
export function looksRemoved(row: {
  poster_hash?: string | null;
  visual_tags?: string[] | null;
}): boolean {
  const tags = row.visual_tags;
  if (tags?.includes(REMOVED_TAG)) return true;
  return row.poster_hash === "::" && Array.isArray(tags) && tags.length === 0;
}

/**
 * True when a video's poster, read again now, shows it was taken down after we stored it. X swaps the
 * poster (and the video) at the same address for its "Video not displayed" card, which reads as a
 * flat image ("::…") or as a different picture altogether. A poster that was already flat stays as
 * it was judged when stored. `was` and `now` are poster_hash values ("dhash:…|colour").
 */
export function posterReplaced(was: string | null | undefined, now: string): boolean {
  if (!was || !now) return false;
  const flat = (h: string) => h.startsWith(":");
  if (flat(now)) return !flat(was);
  const a = now.slice(0, 16);
  const b = was.slice(0, 16);
  if (!/^[0-9a-f]{16}$/.test(a) || !/^[0-9a-f]{16}$/.test(b)) return false;
  let bits = 0;
  for (let i = 0; i < 16; i += 4) {
    let x = parseInt(a.slice(i, i + 4), 16) ^ parseInt(b.slice(i, i + 4), 16);
    while (x) {
      bits += x & 1;
      x >>= 1;
    }
  }
  // The same picture re-encoded differs by a few bits; a new one by about half of the 64.
  return bits > 20;
}
const VISUAL_TAG_SET: ReadonlySet<string> = new Set(VISUAL_TAGS);

/** Scene words are stored in visual_tags behind this prefix, beside the VISUAL_TAGS. */
export const SCENE_PREFIX = "s:";
const SCENE_MAX = 14;
const SCENE_STOP = new Set(
  "the and with for from into onto over under near its their his her who what that this are has have a an of in on at to by is two one some image photo picture video frame shows showing person people".split(
    " ",
  ),
);

/** The distinct, lower-case words of a scene description, ready to compare. */
export function sceneWords(text: unknown): string[] {
  if (typeof text !== "string") return [];
  const words = text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .map((w) => (w.length > 4 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w))
    .filter((w) => w.length >= 3 && !SCENE_STOP.has(w));
  return [...new Set(words)].slice(0, SCENE_MAX);
}

/** A row's visual_tags as a Video's tags and scene (each left out when empty). */
export function lookFields(raw: string[] | null | undefined): {
  tags?: string[];
  scene?: string[];
} {
  const { tags, scene } = splitTags(raw);
  return { ...(tags.length ? { tags } : {}), ...(scene.length ? { scene } : {}) };
}

/** Splits a row's visual_tags into the VISUAL_TAGS and the scene words. */
export function splitTags(raw: string[] | null | undefined): { tags: string[]; scene: string[] } {
  const tags: string[] = [];
  const scene: string[] = [];
  for (const t of raw ?? []) {
    if (t.startsWith(SCENE_PREFIX)) scene.push(t.slice(SCENE_PREFIX.length));
    else tags.push(t);
  }
  return { tags, scene };
}

/** The look classifier's answer ({"people": ..., "tags": [...]}) as who is shown and known tags. */
export function parseLookAnswer(text: unknown): {
  people: People | null;
  tags: string[];
  scene: string[];
} {
  if (typeof text !== "string") return { people: null, tags: [], scene: [] };
  let tags: string[] = [];
  let scene: string[] = [];
  try {
    const j = JSON.parse(text) as { tags?: unknown; scene?: unknown };
    scene = sceneWords(j?.scene);
    if (Array.isArray(j?.tags)) {
      tags = [
        ...new Set(
          j.tags
            .filter((t): t is string => typeof t === "string")
            .map((t) =>
              t
                .trim()
                .toLowerCase()
                .replace(/[\s_]+/g, "-"),
            )
            .filter((t) => VISUAL_TAG_SET.has(t)),
        ),
      ].slice(0, 10);
    }
  } catch {
    // no tags
  }
  return { people: parsePeopleAnswer(text), tags, scene };
}

export type Range = "live" | "24h" | "3d" | "7d";
export type Sort = "trending" | "likes" | "views" | "latest";
/**
 * Which videos a viewer wants: X's safe ones (the default), everything, or only the ones X marks as
 * possibly sensitive. GetXAPI doesn't return X's sensitive flag, so it comes from the search
 * itself: "filter:safe" keeps only safe posts and "-filter:safe" only sensitive ones.
 */
export type Safety = "safe" | "all" | "only";

export function parseSafety(v: unknown): Safety {
  if (v === "only") return "only";
  return v === "0" || v === false || v === "false" || v === "all" ? "all" : "safe";
}

/**
 * 18+ adult videos (nudity, sexual content) are a part of what X marks sensitive, told apart by an
 * image check of each sensitive video's poster. "hide" (the default), "show" alongside the rest, or
 * "only" those.
 */
export type Adult = "hide" | "show" | "only";

/** Topics a viewer can hide or keep to (each a paid unlock), and the vision tag behind each. */
export const TOPICS = { memes: "meme", violence: "violence", ads: "promo" } as const;
export type Topic = keyof typeof TOPICS;
export type TopicLevels = Partial<Record<Topic, Adult>>;

/**
 * Which romantic or sexual pairings a viewer sees: "straight" (a man and a woman), "gay" (two men),
 * "lesbian" (two women) or "all". Videos without such a moment are never affected.
 */
export type Pairing = "straight" | "gay" | "lesbian" | "all";
const PAIR_TAGS = { straight: "pair-mf", gay: "pair-mm", lesbian: "pair-ff" } as const;

/** The request's pairing; anything else (older apps send none) is "all". */
export function parsePairing(v: string | null): Pairing {
  return v === "straight" || v === "gay" || v === "lesbian" ? v : "all";
}

/** The filter term that leaves out videos of men together (see topicWhere). */
const MEN_TOGETHER_HIDDEN =
  "or(people.is.null,people.neq.male,and(or(adult.is.null,adult.is.false)," +
  "or(visual_tags.is.null,visual_tags.not.ov.{couple,nude,topless}," +
  "visual_tags.cs.{solo})))";

/** The pairing tags a viewer's choice hides. */
export function pairingHides(p: Pairing): string[] {
  if (p === "all") return [];
  return Object.values(PAIR_TAGS).filter((t) => t !== PAIR_TAGS[p]);
}

/** Hide / Show / Only for each topic from the request (anything else is "show"). */
export function parseTopics(p: URLSearchParams): TopicLevels {
  const out: TopicLevels = {};
  for (const t of Object.keys(TOPICS) as Topic[]) {
    const v = p.get(t);
    if (v === "hide" || v === "only") out[t] = v;
  }
  return out;
}

/**
 * The database filter for topic levels. "Only" keeps videos tagged with any of those topics;
 * "Hide" drops tagged ones but keeps videos the vision model hasn't looked at yet.
 */
export function topicWhere(levels: TopicLevels, pairing: Pairing = "all"): string {
  const only = (Object.keys(levels) as Topic[]).filter((t) => levels[t] === "only");
  const hide = (Object.keys(levels) as Topic[]).filter((t) => levels[t] === "hide");
  const parts: string[] = [];
  if (only.length) parts.push(`visual_tags=ov.{${only.map((t) => TOPICS[t]).join(",")}}`);
  const terms = hide.map((t) => `or(visual_tags.is.null,visual_tags.not.cs.{${TOPICS[t]}})`);
  const pairs = pairingHides(pairing);
  if (pairs.length) terms.push(`or(visual_tags.is.null,visual_tags.not.ov.{${pairs.join(",")}})`);
  // The vision model seldom tags who is together in an intimate or explicit picture, so for Straight
  // and Lesbian a video showing only men counts as two men too when it is 18+, a couple, or nude
  // with more than one person: two men in anything sensual belongs under Gay, whatever the caption.
  if (pairs.includes(PAIR_TAGS.gay)) terms.push(MEN_TOGETHER_HIDDEN);
  if (terms.length) parts.push(`and=(${terms.join(",")})`);
  return parts.join("&");
}

/** A topic filter's one-time price in coins. */
export function topicCost(lim: Pick<Limits, "topicFilterCost" | "violenceFilterCost">, t: Topic) {
  // Violence has its own price (free by default); Ads & promos is always free.
  if (t === "ads") return 0;
  return t === "violence" ? lim.violenceFilterCost : lim.topicFilterCost;
}

export function parseAdult(v: unknown): Adult {
  return v === "show" || v === "only" ? v : "hide";
}

/**
 * Which pull a viewer's two choices need (safe, sensitive or both) and the PostgREST filter for the
 * stored rows. A sensitive video not yet checked for 18+ counts as adult while 18+ is hidden, and as
 * not adult in "only", so nothing unchecked slips into either.
 */
export function contentPlan(safety: Safety, adult: Adult): { pull: Safety; where: string } {
  if (adult === "only") return { pull: "only", where: "sensitive=eq.true&adult=eq.true" };
  if (adult === "show") {
    if (safety === "safe") return { pull: "all", where: "or=(sensitive.eq.false,adult.eq.true)" };
    return { pull: safety, where: safety === "only" ? "sensitive=eq.true" : "" };
  }
  if (safety === "safe") return { pull: "safe", where: "sensitive=eq.false" };
  if (safety === "only") return { pull: "only", where: "sensitive=eq.true&adult=eq.false" };
  return { pull: "all", where: "or=(sensitive.eq.false,adult.eq.false)" };
}

/** The same rule as contentPlan's filter, for videos already in memory. */
export function allowedBy(v: Pick<Video, "sensitive" | "adult">, safety: Safety, adult: Adult) {
  if (!v.sensitive) return adult !== "only" && safety !== "only";
  if (v.adult === true) return adult !== "hide";
  if (adult === "only") return false;
  // Unchecked counts as adult while 18+ is hidden.
  if (v.adult === undefined && adult === "hide") return false;
  return safety !== "safe";
}

/** The search operator for a safety mode ("" for everything). */
export function safetyFilter(s: Safety): string {
  return s === "safe" ? " filter:safe" : s === "only" ? " -filter:safe" : "";
}

/** The fixed shape of each window; its tunable limits (pages, likes, refresh) live in Limits.ranges. */
export const RANGES: Record<Range, { hours: number; queryType: "Top" | "Latest" }> = {
  live: { hours: 6, queryType: "Latest" },
  "24h": { hours: 24, queryType: "Top" },
  "3d": { hours: 72, queryType: "Top" },
  "7d": { hours: 168, queryType: "Top" },
};

// ---- coins and the credit guard (defaults; the admin center can change them) ----

export type Pack = { id: string; coins: number; cents: number };
export type RangeLimits = { refreshMin: number; pages: number; minFaves: number };

/** Every limit the admin center can change. Stored in public.twitpic_settings; missing fields use DEFAULT_LIMITS. */
export type Limits = {
  /** GetXAPI credits the server may spend per UTC day ($1 = 100,000 credits; a call is 100). */
  dailyCreditCap: number;
  /** Searches anyone can run for free each UTC day, shared by the whole site. */
  freeSearchesPerDay: number;
  /** Coins per search once the free pool is used up (0 = searches stay free). */
  searchCost: number;
  /** Coins for a "refresh now" of a ranking (0 = free). */
  refreshCost: number;
  /** Refreshes each device gets free per UTC day before a refresh costs coins. */
  freeRefreshesPerDay: number;
  /** After any refresh, nobody can pay for another one of the same window for this long. */
  refreshCooldownMin: number;
  /** A repeated search within this many minutes reuses the stored results (no GetXAPI call). */
  searchCacheMin: number;
  /** Stops every GetXAPI call; the site keeps serving what it has. */
  paused: boolean;
  /** One-time coins to unlock the Women / Men filter (0 = free for everyone). */
  peopleFilterCost: number;
  /** One-time coins to unlock the Memes filter (0 = free for everyone). */
  topicFilterCost: number;
  /** One-time coins to unlock the Violence filter (0 = free for everyone, the default). */
  violenceFilterCost: number;
  /** Pages of X results a search pulls (about 20 posts each, each costing credits). */
  searchPages: number;
  packs: Pack[];
  ranges: Record<Range, RangeLimits>;
  /** How rankings are curated: duplicates, diversity, scoring and blocked words. */
  feed: FeedConfig;
};

export type Weights = {
  likes: number;
  retweets: number;
  replies: number;
  quotes: number;
  bookmarks: number;
  views: number;
  votes: number;
};

export type FeedConfig = {
  /** Show each video once: re-shares of the same media, and re-uploads of the same file. */
  dedupe: boolean;
  /** Points per like, retweet, … in the trending score. */
  weights: Weights;
  /** How fast the trending score falls with age: score / (hours + 2) ^ gravity. 0 = age doesn't matter. */
  gravity: number;
  /** An account's 2nd video keeps decay of its score, its 3rd decay², … never less than floor (X uses 0.5 / 0.25). */
  authorDecay: number;
  authorFloor: number;
  /** The same for videos that share a hashtag, so one fandom or event can't fill the page. 1 = off. */
  topicDecay: number;
  topicFloor: number;
  /** Most videos one account can have in a ranking (0 = no limit). */
  maxPerAuthor: number;
  /** Most videos one hashtag can have in a ranking, so one event's fan clips can't fill it (0 = no limit). */
  maxPerTopic: number;
  /** Hide videos shorter / longer than this many seconds (0 = no limit). */
  minDurationSec: number;
  maxDurationSec: number;
  /** Left out of every GetXAPI search, so they cost no credits. */
  blockedWords: string[];
  blockedHandles: string[];
};

export const DEFAULT_FEED: FeedConfig = {
  dedupe: true,
  weights: {
    likes: 1,
    retweets: 2,
    replies: 0.5,
    quotes: 1.5,
    bookmarks: 0.5,
    views: 0.005,
    votes: 50,
  },
  gravity: 1.3,
  authorDecay: 0.5,
  authorFloor: 0.25,
  topicDecay: 0.7,
  topicFloor: 0.2,
  maxPerAuthor: 3,
  maxPerTopic: 3,
  minDurationSec: 0,
  maxDurationSec: 0,
  blockedWords: [],
  blockedHandles: [],
};

export const DEFAULT_LIMITS: Limits = {
  dailyCreditCap: 200_000,
  freeSearchesPerDay: 100,
  searchCost: 1,
  refreshCost: 2,
  freeRefreshesPerDay: 3,
  refreshCooldownMin: 5,
  searchCacheMin: 20,
  paused: false,
  peopleFilterCost: 1000,
  topicFilterCost: 300,
  violenceFilterCost: 0,
  searchPages: 10,
  packs: [
    { id: "small", coins: 50, cents: 99 },
    { id: "large", coins: 300, cents: 499 },
    { id: "xl", coins: 800, cents: 1199 },
    { id: "max", coins: 2000, cents: 2499 },
  ],
  ranges: {
    // Near real time: each window pulls new videos from X this often, but only while someone is
    // looking (a pull runs on the first request after it goes stale).
    live: { refreshMin: 10, pages: 4, minFaves: 300 },
    "24h": { refreshMin: 30, pages: 4, minFaves: 1500 },
    "3d": { refreshMin: 60, pages: 3, minFaves: 5000 },
    "7d": { refreshMin: 180, pages: 3, minFaves: 10000 },
  },
  feed: DEFAULT_FEED,
};

function int(v: unknown, fallback: number, min: number, max: number): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function dec(v: unknown, fallback: number, min: number, max: number): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n * 1000) / 1000));
}

function words(v: unknown, ok: (w: string) => boolean, max: number): string[] {
  const list = Array.isArray(v) ? v : typeof v === "string" ? v.split(/[\n,]/) : [];
  const out: string[] = [];
  for (const x of list) {
    if (typeof x !== "string") continue;
    const w = x.replace(/\s+/g, " ").trim().toLowerCase();
    if (w && ok(w) && !out.includes(w)) out.push(w);
    if (out.length >= max) break;
  }
  return out;
}

/** Words may hold letters, digits, spaces, # _ ' - ; nothing that changes the search's meaning. */
const BLOCKED_WORD = /^[\p{L}\p{N}#_' -]{1,40}$/u;
const HANDLE = /^[a-z0-9_]{1,15}$/;

export function parseFeed(raw: unknown): FeedConfig {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_FEED;
  const w = (r["weights"] && typeof r["weights"] === "object" ? r["weights"] : {}) as Record<
    string,
    unknown
  >;
  const weights = {} as Weights;
  for (const k of Object.keys(d.weights) as (keyof Weights)[]) {
    weights[k] = dec(w[k], d.weights[k], 0, 10_000);
  }
  const floor = (k: "authorFloor" | "topicFloor") => dec(r[k], d[k], 0, 1);
  return {
    dedupe: typeof r["dedupe"] === "boolean" ? r["dedupe"] : d.dedupe,
    weights,
    gravity: dec(r["gravity"], d.gravity, 0, 3),
    authorDecay: dec(r["authorDecay"], d.authorDecay, 0, 1),
    authorFloor: floor("authorFloor"),
    topicDecay: dec(r["topicDecay"], d.topicDecay, 0, 1),
    topicFloor: floor("topicFloor"),
    maxPerAuthor: int(r["maxPerAuthor"], d.maxPerAuthor, 0, 100),
    maxPerTopic: int(r["maxPerTopic"], d.maxPerTopic, 0, 100),
    minDurationSec: int(r["minDurationSec"], d.minDurationSec, 0, 36_000),
    maxDurationSec: int(r["maxDurationSec"], d.maxDurationSec, 0, 36_000),
    blockedWords: words(r["blockedWords"], (x) => BLOCKED_WORD.test(x), 30),
    blockedHandles: words(
      Array.isArray(r["blockedHandles"]) || typeof r["blockedHandles"] === "string"
        ? (Array.isArray(r["blockedHandles"])
            ? r["blockedHandles"]
            : String(r["blockedHandles"]).split(/[\n,\s]/)
          ).map((h) => (typeof h === "string" ? h.replace(/^@/, "") : h))
        : [],
      (x) => HANDLE.test(x),
      30,
    ),
  };
}

/** Reads stored or submitted limits: unknown fields are dropped, numbers are clamped to safe ranges. */
export function parseLimits(raw: unknown): Limits {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_LIMITS;
  const rangesIn = (r["ranges"] && typeof r["ranges"] === "object" ? r["ranges"] : {}) as Record<
    string,
    Record<string, unknown> | undefined
  >;
  const ranges = {} as Record<Range, RangeLimits>;
  for (const key of Object.keys(d.ranges) as Range[]) {
    const x = rangesIn[key] ?? {};
    const def = d.ranges[key];
    ranges[key] = {
      refreshMin: int(x["refreshMin"], def.refreshMin, 5, 10_080),
      pages: int(x["pages"], def.pages, 1, 10),
      minFaves: int(x["minFaves"], def.minFaves, 0, 10_000_000),
    };
  }
  let packs = d.packs;
  if (Array.isArray(r["packs"])) {
    const seen = new Set<string>();
    const parsed: Pack[] = [];
    for (const p of r["packs"] as Record<string, unknown>[]) {
      const id = typeof p?.["id"] === "string" ? p["id"].trim().toLowerCase() : "";
      if (!/^[a-z0-9_-]{1,20}$/.test(id) || seen.has(id)) continue;
      seen.add(id);
      // Stripe's smallest USD charge is $0.50.
      parsed.push({
        id,
        coins: int(p["coins"], 1, 1, 100_000),
        cents: int(p["cents"], 99, 50, 100_000),
      });
    }
    if (parsed.length) packs = parsed.slice(0, 6);
  }
  return {
    dailyCreditCap: int(r["dailyCreditCap"], d.dailyCreditCap, 0, 100_000_000),
    freeSearchesPerDay: int(r["freeSearchesPerDay"], d.freeSearchesPerDay, 0, 1_000_000),
    searchCost: int(r["searchCost"], d.searchCost, 0, 1000),
    refreshCost: int(r["refreshCost"], d.refreshCost, 0, 1000),
    freeRefreshesPerDay: int(r["freeRefreshesPerDay"], d.freeRefreshesPerDay, 0, 100),
    refreshCooldownMin: int(r["refreshCooldownMin"], d.refreshCooldownMin, 0, 1440),
    searchCacheMin: int(r["searchCacheMin"], d.searchCacheMin, 0, 1440),
    paused: typeof r["paused"] === "boolean" ? r["paused"] : d.paused,
    peopleFilterCost: int(r["peopleFilterCost"], d.peopleFilterCost, 0, 100_000),
    topicFilterCost: int(r["topicFilterCost"], d.topicFilterCost, 0, 100_000),
    violenceFilterCost: int(r["violenceFilterCost"], d.violenceFilterCost, 0, 100_000),
    searchPages: int(r["searchPages"], d.searchPages, 1, 10),
    packs,
    ranges,
    feed: parseFeed(r["feed"]),
  };
}

export function findPack(packs: Pack[], id: unknown): Pack | null {
  return packs.find((p) => p.id === id) ?? null;
}

/** GetXAPI bills $0.001 per call whatever it returns: 100 credits ($1 = 100,000 credits). */
export const CALL_CREDITS = 100;

/**
 * How long to wait before retrying a GetXAPI answer, or null if it shouldn't be retried. 429 says
 * how long in retry_after (seconds); 502/503 are passing hiccups. Never less than `fallbackMs`,
 * never more than 5 seconds.
 */
export function retryWaitMs(status: number, body: string, fallbackMs: number): number | null {
  if (status !== 429 && status !== 502 && status !== 503) return null;
  let after = 0;
  try {
    const s = Number((JSON.parse(body) as { retry_after?: unknown })?.retry_after);
    if (Number.isFinite(s) && s > 0) after = s * 1000;
  } catch {
    // not JSON: use the fallback
  }
  return Math.min(5000, Math.max(fallbackMs, after));
}

// ---- the daily harvest (more videos for the library and search engines) ----

/** Likes a harvested video needs: the same bar search engines use, so most of them are indexable. */
export const HARVEST_MIN_FAVES = 300;

/**
 * The search for one harvest term: popular native videos only, safe for search engines, original
 * posts (no replies or reposts), without the admin's blocked words and accounts.
 */
export function harvestQuery(term: string, feed: FeedConfig = DEFAULT_FEED): string | null {
  const t = term
    .replace(/\p{Cc}/gu, " ")
    .replace(/["()]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
  if (!t) return null;
  const phrase = t.includes(" ") ? `"${t}"` : t;
  return `${phrase} filter:native_video min_faves:${HARVEST_MIN_FAVES} -filter:replies -filter:retweets${safetyFilter("safe")}${exclusions(feed)}`;
}

/**
 * The day's harvest list: "q:<term>" searches (topics, X's and Google's trends) and "u:<handle>"
 * timelines of the accounts with the most indexable videos, without repeats.
 */
export function harvestPlan(terms: string[], handles: string[], maxHandles: number): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (k: string) => {
    const key = k.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(k);
  };
  for (const t of terms) {
    const clean = t.replace(/\s+/g, " ").trim();
    if (clean && clean.length <= 60) add(`q:${clean}`);
  }
  let n = 0;
  for (const h of handles) {
    if (n >= maxHandles) break;
    if (!/^[A-Za-z0-9_]{1,15}$/.test(h)) continue;
    const before = out.length;
    add(`u:${h}`);
    if (out.length > before) n++;
  }
  return out;
}

/** A GET to GetXAPI: the address with its parameters (an empty cursor is left out) and the auth header. */
export function getxRequest(
  path: string,
  params: Record<string, string>,
  key: string,
): { url: URL; headers: Record<string, string> } {
  const url = new URL(`https://api.getxapi.com${path}`);
  for (const [k, v] of Object.entries(params)) {
    if (k === "cursor" && !v) continue;
    url.searchParams.set(k, v);
  }
  return { url, headers: { Authorization: `Bearer ${key}` } };
}

/** Web origins Stripe may send buyers back to: Lovable hosting, local dev, or ones listed in `extra`. */
/** The site's own domains, allowed as checkout return addresses. */
const SITE_HOSTS: ReadonlySet<string> = new Set(["xvideo.it.com", "xvideo.omniiii.com"]);

export function isAllowedOrigin(origin: string | null | undefined, extra: string[] = []): boolean {
  if (!origin) return false;
  let u: URL;
  try {
    u = new URL(origin);
  } catch {
    return false;
  }
  if (u.origin !== origin) return false;
  if (extra.includes(origin)) return true;
  if (u.protocol === "http:") return u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:") return false;
  // xvideo's own domains.
  if (SITE_HOSTS.has(u.hostname)) return true;
  return [".lovable.app", ".lovableproject.com", ".lovable.dev"].some((d) =>
    u.hostname.endsWith(d),
  );
}

export function isCheckoutSessionId(s: unknown): s is string {
  return typeof s === "string" && /^cs_(test|live)_[A-Za-z0-9]{10,200}$/.test(s);
}

export function parseRange(s: string | null | undefined): Range {
  return s === "live" || s === "3d" || s === "7d" ? s : "24h";
}
export function parseSort(s: string | null | undefined): Sort {
  return s === "likes" || s === "views" || s === "latest" ? s : "trending";
}

/** Search query for a trending window. since_time is Unix seconds (X's search does not accept since:YYYY-MM-DD_…). */
export function trendingQuery(
  range: Range,
  nowMs: number,
  minFaves = DEFAULT_LIMITS.ranges[range].minFaves,
  feed: FeedConfig = DEFAULT_FEED,
  sensitive = false,
): string {
  const since = Math.floor(nowMs / 1000) - RANGES[range].hours * 3600;
  return `filter:native_video min_faves:${minFaves} -filter:replies -filter:retweets since_time:${since}${safetyFilter(sensitive ? "only" : "safe")}${exclusions(feed)}`;
}

/** " -word -\"two words\" -from:handle": blocked terms are dropped by X, so they cost no credits. */
export function exclusions(feed: FeedConfig): string {
  const parts = [
    ...feed.blockedWords.map((w) => (w.includes(" ") ? `-"${w.replace(/"/g, "")}"` : `-${w}`)),
    ...feed.blockedHandles.map((h) => `-from:${h}`),
  ];
  // X rejects very long queries; keep the exclusions to a safe length.
  let out = "";
  for (const p of parts) {
    if (out.length + p.length + 1 > 350) break;
    out += ` ${p}`;
  }
  return out;
}

/** Cleans a user search into a safe query fragment (≤ 100 chars, no operators that widen the search). */
export function searchQuery(
  q: string,
  feed: FeedConfig = DEFAULT_FEED,
  safety: Safety = "safe",
  /** Longer for the widened queries built here (sensualQueries), never for what a user typed. */
  maxLen = 100,
): string | null {
  const cleaned = q
    .replace(/\p{Cc}/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
  if (!cleaned) return null;
  return `${cleaned} filter:videos -filter:replies -filter:retweets${safetyFilter(safety)}${exclusions(feed)}`;
}

/** GetXAPI /twitter/trends items → trend names in rank order, short, unique, no control characters. */
export function trendNames(list: unknown[]): string[] {
  const out: { name: string; rank: number }[] = [];
  const seen = new Set<string>();
  list.forEach((item, i) => {
    const t = (item as J)?.trend ?? item;
    const name = typeof t?.name === "string" ? t.name.replace(/\p{Cc}/gu, " ").trim() : "";
    if (!name || name.length > 40 || seen.has(name.toLowerCase())) return;
    seen.add(name.toLowerCase());
    out.push({ name, rank: typeof t?.rank === "number" ? t.rank : i + 1 });
  });
  return out.sort((a, b) => a.rank - b.rank).map((x) => x.name);
}

/**
 * The "Trending now" chips: today's Google searches that found at least `minVideos` videos (in
 * Google's order), then X's trends to fill up to `max`, without repeating a topic.
 */
export function mergeTopics(
  google: { q: string; videos: number }[],
  x: string[],
  max = 12,
  minVideos = 3,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const key = (t: string) =>
    t
      .toLowerCase()
      .replace(/^#/, "")
      .replace(/[^\p{L}\p{N}]+/gu, "");
  const add = (t: string) => {
    const k = key(t);
    if (!k || seen.has(k) || out.length >= max) return;
    seen.add(k);
    out.push(t);
  };
  for (const g of google) if (g.videos >= minVideos) add(g.q);
  for (const t of x) add(t);
  return out;
}

/**
 * A PostgREST filter that finds stored videos for a search when X can't be reached: every word must
 * appear in the post's text, author name or handle. Null if nothing searchable is left.
 */
export function localSearchFilter(q: string): string | null {
  const words = q
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_ ]+/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2)
    .slice(0, 5);
  if (!words.length) return null;
  const any = (w: string) =>
    `or(text.ilike.*${w}*,author_name.ilike.*${w}*,author_handle.ilike.*${w}*)`;
  return `and=(${words.map(any).join(",")})`;
}

/** Lowercase words and hashtags of a text, with links and punctuation dropped. */
type Searchable = { text: string; author: { name: string; handle: string } };

function relevanceWords(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[^\p{L}\p{N}_ ]+/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * How well a video matches a search, from its words alone: likes, views and age play no part.
 * A word of the search that stands as a whole word in the post counts most, part of a word less,
 * the author's name or handle least; the whole phrase in order adds a bonus. 0 = no word matched.
 */
export function relevanceScore(v: Searchable, q: string): number {
  return relevanceMatch(v, q).score;
}

/** relevanceScore, with how many of the search's words matched and how many it has. */
export function relevanceMatch(
  v: Searchable,
  q: string,
): { score: number; matched: number; terms: number } {
  const terms = [...new Set(relevanceWords(q))].slice(0, 8);
  if (!terms.length) return { score: 0, matched: 0, terms: 0 };
  const words = relevanceWords(v.text);
  const text = ` ${words.join(" ")} `;
  const who = relevanceWords(`${v.author.name} ${v.author.handle}`).join(" ");
  let matched = 0;
  let score = 0;
  for (const t of terms) {
    if (text.includes(` ${t} `)) score += 3;
    else if (text.includes(t)) score += 2;
    else if (who.includes(t)) score += 1;
    else continue;
    matched++;
  }
  if (terms.length > 1 && text.includes(` ${terms.join(" ")} `)) score += 4;
  // Matching every word beats matching some of them strongly; a short post that is mostly the
  // search beats a long one that mentions it in passing.
  const total =
    matched * 100 + score * 10 + (matched ? Math.max(0, 10 - Math.floor(words.length / 6)) : 0);
  return { score: total, matched, terms: terms.length };
}

/**
 * Drops results that don't contain the search: every word of a search of up to three words (all
 * but one of a longer one) must appear in the post, the author's name or handle. X also returns
 * posts that only match through look-alike words, the quoted post or the account's bio, and a post
 * with only "sloppy" is no answer to "sloppy blowjob". A search with no plain words keeps everything.
 */
export function relevantOnly<T extends Searchable>(videos: T[], q: string): T[] {
  return videos.filter((v) => {
    const m = relevanceMatch(v, q);
    return m.terms === 0 || m.matched >= (m.terms <= 3 ? m.terms : m.terms - 1);
  });
}

/**
 * X's people matches for a search, best first: an account whose name or handle holds every word
 * of the search ("Honey Sasha", @RealSashaHoney) is who the search is about, whatever its
 * following; then accounts holding some of the words; followers break ties. X's own search leaves
 * out most posts of accounts it flags as adult, so reading the right account is often the only way
 * to find them.
 */
export function rankPeople<
  U extends {
    name?: unknown;
    screen_name?: unknown;
    userName?: unknown;
    followers_count?: unknown;
  },
>(users: U[], q: string): U[] {
  const terms = [...new Set(relevanceWords(q))].filter((t) => t.length >= 2).slice(0, 6);
  const hits = (u: U) => {
    const who = `${String(u.name ?? "")} ${String(u.screen_name ?? u.userName ?? "")}`
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "");
    return terms.filter((t) => who.includes(t)).length;
  };
  return users
    .map((u) => ({ u, h: hits(u), f: Number(u.followers_count) || 0 }))
    .sort((a, b) => {
      const allA = terms.length > 0 && a.h === terms.length ? 1 : 0;
      const allB = terms.length > 0 && b.h === terms.length ? 1 : 0;
      return allB - allA || b.h - a.h || b.f - a.f;
    })
    .map((x) => x.u);
}

/** True when an account's name or handle holds every word of the search. */
export function namesSearch(
  u: { name?: unknown; screen_name?: unknown; userName?: unknown },
  q: string,
): boolean {
  const terms = [...new Set(relevanceWords(q))].filter((t) => t.length >= 2);
  const who = `${String(u.name ?? "")} ${String(u.screen_name ?? u.userName ?? "")}`
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
  return terms.length > 0 && terms.every((t) => who.includes(t));
}

/** Videos in order of relevanceScore; equal scores keep the order they came in. */
export function rankByRelevance<T extends Searchable>(videos: T[], q: string): T[] {
  return videos
    .map((v, i) => ({ v, i, s: relevanceScore(v, q) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.v);
}

export function searchKey(q: string): string {
  return "search:" + q.toLowerCase().replace(/\s+/g, " ").trim().slice(0, 100);
}

/** "Tue Dec 10 07:00:30 +0000 2024" (classic X) or ISO → ISO string, or null. */
export function parseTwitterDate(s: unknown): string | null {
  if (typeof s !== "string" || !s) return null;
  const m = s.match(/^\w{3} (\w{3}) (\d{1,2}) (\d{2}):(\d{2}):(\d{2}) ([+-]\d{4}) (\d{4})$/);
  if (m) {
    const months = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ];
    const mon = months.indexOf(m[1]!);
    if (mon < 0) return null;
    const off = m[6]!;
    const offMin =
      (off[0] === "-" ? -1 : 1) * (Number(off.slice(1, 3)) * 60 + Number(off.slice(3, 5)));
    const t =
      Date.UTC(Number(m[7]), mon, Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])) -
      offMin * 60_000;
    return new Date(t).toISOString();
  }
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped third-party JSON, read defensively
type J = any;

const num = (v: unknown): number => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : 0;
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const httpsURL = (v: unknown): string | null => {
  const s = str(v);
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === "https:" || u.protocol === "http:"
      ? u.toString().replace(/^http:/, "https:")
      : null;
  } catch {
    return null;
  }
};

/** Picks the best MP4 (highest bitrate, capped so phones on cellular cope) from a video_info.variants list. */
export function bestVariant(variants: J[]): string | null {
  const mp4 = (Array.isArray(variants) ? variants : [])
    .filter((v) => (v?.content_type ?? v?.contentType) === "video/mp4" && httpsURL(v?.url))
    .map((v) => ({ url: httpsURL(v.url)!, bitrate: num(v.bitrate ?? v.bit_rate) }))
    .sort((a, b) => b.bitrate - a.bitrate);
  if (!mp4.length) return null;
  const capped = mp4.find((v) => v.bitrate <= 2_500_000);
  return (capped ?? mp4[mp4.length - 1]!).url;
}

function mediaList(t: J): J[] {
  const lists = [
    t?.extendedEntities?.media,
    t?.extended_entities?.media,
    t?.media,
    t?.entities?.media,
  ];
  for (const l of lists) if (Array.isArray(l) && l.length) return l;
  return [];
}

/** First video (not photo) in a tweet, from whichever media field the API filled. */
export function extractVideo(t: J): Video["video"] | null {
  for (const m of mediaList(t)) {
    if (m?.type !== "video" && m?.type !== "animated_gif") continue;
    // GetXAPI gives a single MP4 as video_url instead of the variants list.
    const url =
      bestVariant(m?.video_info?.variants ?? m?.videoInfo?.variants ?? m?.variants ?? []) ??
      (/\.mp4(\?|$)/i.test(str(m?.video_url) ?? "") ? httpsURL(m.video_url) : null);
    if (!url) continue;
    const ar = m?.video_info?.aspect_ratio;
    const w =
      num(m?.original_info?.width ?? m?.sizes?.large?.w ?? (Array.isArray(ar) ? ar[0] : 0)) || null;
    const h =
      num(m?.original_info?.height ?? m?.sizes?.large?.h ?? (Array.isArray(ar) ? ar[1] : 0)) ||
      null;
    return {
      url,
      poster: httpsURL(
        m?.media_url_https ??
          m?.media_url ??
          m?.thumbnail ??
          (/^https:\/\/pbs\.twimg\.com\//.test(str(m?.url) ?? "") ? m.url : null),
      ),
      durationMs: num(m?.video_info?.duration_millis ?? m?.duration_millis) || null,
      width: w,
      height: h,
    };
  }
  return null;
}

/** Strips the trailing t.co media link X appends to text. */
export function cleanText(text: string): string {
  return text.replace(/\s*https:\/\/t\.co\/\w+\s*$/g, "").trim();
}

/** A GetXAPI tweet → Video, or null if it has no playable video. Retweets resolve to the original. */
export function toVideo(raw: J, override?: Video["video"] | null): Video | null {
  const t = raw?.retweeted_tweet ?? raw;
  const id = str(t?.id);
  if (!id || !/^\d+$/.test(id)) return null;
  const video = extractVideo(t) ?? override ?? null;
  if (!video) return null;
  const createdAt = parseTwitterDate(t?.createdAt ?? t?.created_at);
  if (!createdAt) return null;
  const a = t?.author ?? {};
  const handle = str(a.userName) ?? str(a.screen_name) ?? "";
  return {
    id,
    url: httpsURL(t?.url) ?? `https://x.com/${handle || "i"}/status/${id}`,
    text: cleanText(str(t?.text) ?? ""),
    author: {
      handle,
      name: str(a.name) ?? handle,
      avatar: httpsURL(a.profilePicture)?.replace("_normal.", "_bigger.") ?? null,
      verified: a.isBlueVerified === true || !!str(a.verifiedType),
    },
    video,
    stats: {
      likes: num(t?.likeCount),
      retweets: num(t?.retweetCount),
      replies: num(t?.replyCount),
      quotes: num(t?.quoteCount),
      views: num(t?.viewCount),
      bookmarks: num(t?.bookmarkCount),
    },
    lang: str(t?.lang),
    sensitive: t?.possiblySensitive === true,
    createdAt,
    votes: 0,
  };
}

/** Tweet id whose video must be looked up elsewhere (the search result carried no media fields). */
export function tweetId(raw: J): string | null {
  const id = str((raw?.retweeted_tweet ?? raw)?.id);
  return id && /^\d+$/.test(id) ? id : null;
}

export function parseSearchPage(body: J): {
  videos: Video[];
  missing: J[];
  nextCursor: string | null;
} {
  const tweets: J[] = Array.isArray(body?.tweets) ? body.tweets : [];
  const seen = new Set<string>();
  const videos: Video[] = [];
  const missing: J[] = [];
  for (const t of tweets) {
    const id = tweetId(t);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const v = toVideo(t);
    if (v) videos.push(v);
    else missing.push(t);
  }
  const nextCursor = body?.has_more && str(body?.next_cursor) ? body.next_cursor : null;
  return { videos, missing, nextCursor };
}

/** api.fxtwitter.com/status/<id> → video, used when GetXAPI omits media. */
export function fxVideo(body: J): Video["video"] | null {
  const vids: J[] = body?.tweet?.media?.videos ?? [];
  const v = vids.find((m) => m?.type === "video" || m?.type === "gif") ?? vids[0];
  const url = httpsURL(v?.url);
  if (!url) return null;
  const dur = typeof v?.duration === "number" ? Math.round(v.duration * 1000) : 0;
  return {
    url,
    poster: httpsURL(v?.thumbnail_url),
    durationMs: dur || null,
    width: num(v?.width) || null,
    height: num(v?.height) || null,
  };
}

/**
 * A whole video from FxTwitter's status API, for a shared link to a post xvideo never stored.
 * Null when the post has no video or the answer is unusable.
 */
export function fxStatusToVideo(body: J): Video | null {
  const t = body?.tweet;
  const id = str(t?.id);
  if (!id || !/^\d{1,25}$/.test(id)) return null;
  const video = fxVideo(body);
  if (!video) return null;
  const ts = typeof t?.created_timestamp === "number" ? t.created_timestamp * 1000 : NaN;
  const createdAt = Number.isFinite(ts)
    ? new Date(ts).toISOString()
    : parseTwitterDate(t?.created_at);
  if (!createdAt) return null;
  const a = t?.author ?? {};
  const handle = str(a.screen_name) ?? "";
  return {
    id,
    url: httpsURL(t?.url) ?? `https://x.com/${handle || "i"}/status/${id}`,
    text: cleanText(str(t?.text) ?? ""),
    author: {
      handle,
      name: str(a.name) ?? handle,
      avatar: httpsURL(a.avatar_url) ?? null,
      verified: false,
    },
    video,
    stats: {
      likes: num(t?.likes),
      retweets: num(t?.retweets),
      replies: num(t?.replies),
      quotes: num(t?.quotes),
      views: num(t?.views),
      bookmarks: num(t?.bookmarks),
    },
    lang: str(t?.lang),
    sensitive: t?.possibly_sensitive === true,
    createdAt,
    votes: 0,
  };
}

/**
 * Id ranges a share code missing its last 1–4 characters could have come from (a link cut short
 * when it was pasted). Only ranges of 19-digit ids, the length of today's X ids, as [low, high].
 */
export function truncatedIdRanges(id: string): [string, string][] {
  if (!/^\d{1,18}$/.test(id)) return [];
  const out: [string, string][] = [];
  let scale = 1n;
  for (let k = 1; k <= 4; k++) {
    scale *= 62n;
    const lo = (BigInt(id) * scale).toString();
    const hi = (BigInt(id) * scale + scale - 1n).toString();
    if (lo.length === 19 && hi.length === 19) out.push([lo, hi]);
  }
  return out;
}

/** Engagement score with time decay, so a fresh post with fast likes beats an old post with more. */
export function trendScore(
  v: Video,
  nowMs: number,
  w: Weights = DEFAULT_FEED.weights,
  gravity = DEFAULT_FEED.gravity,
): number {
  const s = v.stats;
  // By default an xvideo vote counts like 50 likes on X, so viewers can lift a video.
  const engagement =
    w.votes * (v.votes ?? 0) +
    w.likes * s.likes +
    w.retweets * s.retweets +
    w.replies * s.replies +
    w.quotes * s.quotes +
    w.bookmarks * s.bookmarks +
    w.views * s.views;
  const hours = Math.max(0, (nowMs - Date.parse(v.createdAt)) / 3_600_000);
  return engagement / Math.pow(hours + 2, gravity);
}

/** The video's media id from its MP4 URL: shared across every tweet that re-posts the same upload. */
export function mediaId(url: string): string | null {
  return /\/(?:amplify_video|ext_tw_video)\/(\d+)\//.exec(url)?.[1] ?? null;
}

/**
 * Keeps the first of each video, in the order given. Two tweets are the same video when they carry the
 * same media (X's MediaIdDeduplicationFilter), or when the file has the same length to the millisecond
 * and the same shape (a re-upload of the same file; X uses visual clusters we don't have). Clips are
 * often cut to a standard length (15 s, 10 s, 8 s), so between two accounts a clip under a minute
 * counts only when the posters look alike too.
 */
export function dedupeVideos(videos: Video[]): Video[] {
  const media = new Set<string>();
  const files = new Map<number, { ar: number; handle: string; look: Look | null }[]>();
  const looks: (Look & { ar: number | null })[] = [];
  const events: EventKey[] = [];
  const out: Video[] = [];
  for (const v of videos) {
    const m = mediaId(v.video.url);
    if (m && media.has(m)) continue;
    const d = v.video.durationMs;
    const ar = v.video.width && v.video.height ? v.video.width / v.video.height : null;
    // Same poster picture (a re-upload, re-encode or re-edit, which gets a new media id and length).
    const look = posterLooks(v.posterHash);
    if (look) {
      if (looks.some((l) => sameLook(l, look, ar))) continue;
      looks.push({ ...look, ar });
    }
    // The same moment filmed by someone else: only the best-ranked one shows.
    const event = eventKey(v);
    if (event && events.some((e) => sameEventKey(e, event))) continue;
    // Very short clips collide by chance, so length only counts from 4 seconds.
    const handle = v.author.handle.toLowerCase();
    if (d && d >= 4000 && ar) {
      const seen = files.get(d) ?? [];
      if (
        seen.some(
          (x) =>
            Math.abs(x.ar - ar) / x.ar < 0.02 &&
            (d >= LENGTH_ALONE_MS || sameFileOwner(x, handle, look)),
        )
      )
        continue;
      seen.push({ ar, handle, look });
      files.set(d, seen);
    }
    if (m) media.add(m);
    if (event) events.push(event);
    out.push(v);
  }
  return out;
}

/**
 * Between two accounts, a clip of the same length and shape is the same only with posters this close;
 * short clips are often cut to a standard length (15 s, 10 s, 8 s), so a match there means little.
 */
export const LENGTH_POSTER_BITS = 12;
/** From this length on, the same length to the millisecond is evidence enough of the same file. */
export const LENGTH_ALONE_MS = 60_000;

function wholeBits(a: Look | null, b: Look | null): number | null {
  const x = a?.scales[0];
  const y = b?.scales[0];
  if (!x || !y) return null;
  return popcount(x.hi ^ y.hi) + popcount(x.lo ^ y.lo);
}

function sameFileOwner(
  x: { handle: string; look: Look | null },
  handle: string,
  look: Look | null,
) {
  if (x.handle === handle) return true;
  const bits = wholeBits(x.look, look);
  return bits !== null && bits <= LENGTH_POSTER_BITS;
}

/**
 * The candidates that are not plainly one of the `seen` videos again: the same upload (media id), the
 * same whole poster (a re-upload or re-encode), or a file of the same length and shape from the same
 * account (from any account for a clip of a minute or more).
 * Unlike dedupeVideos, nothing looser counts, so a different video that only resembles one already
 * seen (a similar picture, the same standard length, a similar scene) still shows.
 */
export function strictRepeatsOf(candidates: Video[], seen: Video[]): Video[] {
  const media = new Set<string>();
  const looks: (Look & { ar: number | null })[] = [];
  const files = new Map<string, number[]>();
  const shape = (v: Video) =>
    v.video.width && v.video.height ? v.video.width / v.video.height : null;
  for (const v of seen) {
    const m = mediaId(v.video.url);
    if (m) media.add(m);
    const look = posterLooks(v.posterHash);
    const ar = shape(v);
    if (look) looks.push({ ...look, ar });
    const d = v.video.durationMs;
    if (d && d >= 4000 && ar) {
      const k = d >= LENGTH_ALONE_MS ? `*|${d}` : `${v.author.handle.toLowerCase()}|${d}`;
      files.set(k, [...(files.get(k) ?? []), ar]);
    }
  }
  return candidates.filter((v) => {
    const m = mediaId(v.video.url);
    if (m && media.has(m)) return false;
    const look = posterLooks(v.posterHash);
    const ar = shape(v);
    if (look) {
      for (const l of looks) {
        const bits = wholeBits(l, look);
        const sameShape = !ar || !l.ar || Math.abs(l.ar - ar) / l.ar < SHAPE_TOLERANCE;
        if (bits !== null && sameShape && bits <= SAME_POSTER_BITS) return false;
      }
    }
    const d = v.video.durationMs;
    if (d && d >= 4000 && ar) {
      const prev =
        files.get(d >= LENGTH_ALONE_MS ? `*|${d}` : `${v.author.handle.toLowerCase()}|${d}`) ?? [];
      if (prev.some((x) => Math.abs(x - ar) / x < 0.02)) return false;
    }
    return true;
  });
}

/** Posters this many bits apart or fewer count as the same picture (unrelated videos start near 10). */
export const SAME_POSTER_BITS = 6;
/**
 * A zoomed-in or cropped poster against another's whole picture (or another zoom) counts as the same
 * only at a 95% match: this many of the 64 bits apart or fewer.
 */
export const ZOOM_POSTER_BITS = 3;
/** Re-edits of a clip (a screen recording, a little letterbox) can differ this much in shape. */
const SHAPE_TOLERANCE = 0.25;
/** Centre crops hashed besides the whole poster, as a share of its width and height. */
export const POSTER_ZOOMS = [0.8, 0.64];

type Bits = { hi: number; lo: number };
/** A poster's hashes: the whole picture, then each centre crop (null where flat). */
type Look = { scales: (Bits | null)[] };

/** Reads a stored poster hash: one 16-hex-digit hash (older rows), or "whole:zoom1:zoom2". */
export function posterLooks(hash: string | undefined | null): Look | null {
  if (!hash) return null;
  const scales = hash
    .split("|")[0]!
    .split(":")
    .map((h) =>
      /^[0-9a-f]{16}$/.test(h)
        ? { hi: parseInt(h.slice(0, 8), 16), lo: parseInt(h.slice(8), 16) }
        : null,
    );
  return scales.some(Boolean) ? { scales } : null;
}

function sameLook(a: Look & { ar: number | null }, b: Look, ar: number | null): boolean {
  const bits = (x: Bits, y: Bits) => popcount(x.hi ^ y.hi) + popcount(x.lo ^ y.lo);
  const sameShape = !ar || !a.ar || Math.abs(a.ar - ar) / a.ar < SHAPE_TOLERANCE;
  for (let i = 0; i < a.scales.length; i++) {
    const x = a.scales[i];
    if (!x) continue;
    for (let j = 0; j < b.scales.length; j++) {
      const y = b.scales[j];
      if (!y) continue;
      const d = bits(x, y);
      if (i === 0 && j === 0 ? sameShape && d <= SAME_POSTER_BITS : d <= ZOOM_POSTER_BITS)
        return true;
    }
  }
  return false;
}

/**
 * Hashes of a grayscale poster for finding the same video again: the whole picture, then centre crops
 * (so a zoomed-in re-edit still matches), joined by ":". A flat part hashes to "".
 */
export function posterHashes(gray: ArrayLike<number>, w: number, h: number): string {
  const parts = [dHash(gray, w, h)];
  for (const z of POSTER_ZOOMS) {
    const cw = Math.max(9, Math.round(w * z));
    const ch = Math.max(8, Math.round(h * z));
    const x0 = Math.max(0, Math.floor((w - cw) / 2));
    const y0 = Math.max(0, Math.floor((h - ch) / 2));
    const crop = new Float32Array(cw * ch);
    for (let y = 0; y < ch; y++)
      for (let x = 0; x < cw; x++) crop[y * cw + x] = gray[(y0 + y) * w + x0 + x] ?? 0;
    parts.push(dHash(crop, cw, ch));
  }
  return parts.join(":");
}

/** Whether a stored poster hash predates the colour signature (or is missing), so it should be redone. */
export function needsPosterHash(hash: string | null | undefined): boolean {
  if (hash == null) return true;
  // "::" is a poster nobody could read: done, nothing more to learn from it.
  if (hash === "::") return false;
  return !hash.includes("|");
}

/** Bins per colour channel in the colour signature (4 × 4 × 4 = 64 bins). */
const COLOR_LEVELS = 4;

/**
 * A poster's colour mix: the share of its pixels in each of 64 RGB bins, two hex digits a bin.
 * Unlike the picture hashes it ignores where things are, so two people filming the same moment
 * from different spots (the same lights, clothes, hair) still come out alike.
 */
export function colorSignature(rgba: ArrayLike<number>, w: number, h: number): string {
  const bins = new Array<number>(COLOR_LEVELS ** 3).fill(0);
  const n = w * h;
  if (!n) return "";
  const q = (v: number) => Math.min(COLOR_LEVELS - 1, Math.floor((v / 256) * COLOR_LEVELS));
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    bins[q(rgba[o]!) * 16 + q(rgba[o + 1]!) * 4 + q(rgba[o + 2]!)]!++;
  }
  return bins
    .map((c) =>
      Math.round((c / n) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");
}

/** The colour signature stored after "|" in a poster hash, as shares that add up to about 1. */
export function colorOf(hash: string | null | undefined): number[] | null {
  const hex = hash?.split("|")[1];
  if (!hex || hex.length !== 128) return null;
  const known = colorCache.get(hex);
  if (known) return known;
  const out: number[] = [];
  for (let i = 0; i < 128; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16) / 255);
  if (colorCache.size > 20_000) colorCache.clear();
  colorCache.set(hex, out);
  return out;
}
const colorCache = new Map<string, number[]>();

/** How much two colour mixes overlap: 1 for the same mix, 0 for nothing in common. */
export function colorOverlap(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.min(a[i]!, b[i] ?? 0);
  return s;
}

/** Same-event rule: colour mixes overlapping at least this much… */
export const EVENT_COLOR_OVERLAP = 0.8;
/** …posted within this many hours of each other… */
export const EVENT_HOURS = 12;
/** …and, where both have tags, sharing at least this many (scene, clothing, what's happening). */
export const EVENT_SHARED_TAGS = 2;

/**
 * Two videos of the same moment filmed by different people (another angle, another phone), which
 * share no picture hash: posted close together, with nearly the same colours, and, where the vision
 * model has looked at both, alike in what they show and who.
 */
export function sameEvent(a: EventFields, b: EventFields): boolean {
  const ea = eventKey(a);
  const eb = eventKey(b);
  return !!ea && !!eb && sameEventKey(ea, eb);
}

type EventFields = Pick<
  Video,
  "posterHash" | "createdAt" | "tags" | "people" | "scene" | "adult" | "suggestive"
>;

type EventKey = {
  t: number;
  color: number[];
  /** Average red, green and blue level (0–3): overlap ≥ x means each differs by ≤ 3·(1 − x). */
  mean: [number, number, number];
  tags: Set<string>;
  scene: Set<string>;
  people?: Video["people"] | undefined;
};

function eventKey(v: EventFields): EventKey | null {
  // "The same moment filmed by someone else" is for news and scenes; a creator's suggestive or 18+
  // clips look alike (one person, similar light) without being the same moment.
  if (v.adult === true || v.suggestive === true) return null;
  const color = colorOf(v.posterHash);
  const t = Date.parse(v.createdAt);
  if (!color || !Number.isFinite(t)) return null;
  const mean: [number, number, number] = [0, 0, 0];
  color.forEach((share, i) => {
    mean[0] += share * Math.floor(i / 16);
    mean[1] += share * (Math.floor(i / 4) % 4);
    mean[2] += share * (i % 4);
  });
  return {
    t,
    color,
    mean,
    tags: new Set(v.tags ?? []),
    scene: new Set(v.scene ?? []),
    people: v.people,
  };
}

const MEAN_SLACK = 3 * (1 - EVENT_COLOR_OVERLAP) + 0.02;

/** How alike two scene descriptions are: the words they share, and that over all their words. */
export function sceneMatch(a: Set<string>, b: Set<string>): { shared: number; jaccard: number } {
  let shared = 0;
  for (const w of a) if (b.has(w)) shared++;
  const all = a.size + b.size - shared;
  return { shared, jaccard: all ? shared / all : 0 };
}

/** Scenes described alike (≥ this many words, and this share of all their words) … */
export const SCENE_SHARED_WORDS = 4;
export const SCENE_JACCARD = 0.45;
/** … are the same moment when their colours are at least this alike (lighting and angle differ). */
export const SCENE_COLOR_OVERLAP = 0.5;

function sameEventKey(a: EventKey, b: EventKey): boolean {
  if (Math.abs(a.t - b.t) > EVENT_HOURS * 3_600_000) return false;
  if (a.people && b.people && a.people !== b.people) return false;
  // The vision model described the same scene: the same moment seen from another phone.
  const scene = sceneMatch(a.scene, b.scene);
  if (scene.shared >= SCENE_SHARED_WORDS && scene.jaccard >= SCENE_JACCARD) {
    return colorOverlap(a.color, b.color) >= SCENE_COLOR_OVERLAP;
  }
  for (let i = 0; i < 3; i++) if (Math.abs(a.mean[i]! - b.mean[i]!) > MEAN_SLACK) return false;
  if (a.tags.size && b.tags.size) {
    let shared = 0;
    for (const t of a.tags) if (b.tags.has(t)) shared++;
    if (shared < EVENT_SHARED_TAGS) return false;
  }
  return colorOverlap(a.color, b.color) >= EVENT_COLOR_OVERLAP;
}

function popcount(x: number): number {
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/**
 * Difference hash of a grayscale image (row-major, `w`×`h` luminance 0–255): shrinks it to 9×8 by
 * averaging, then sets a bit wherever a cell is brighter than its right neighbour. Returns 16 hex
 * digits, or "" for a near-flat picture (a black or white frame), whose hash would match anything flat.
 */
export function dHash(gray: ArrayLike<number>, w: number, h: number): string {
  const cells: number[] = [];
  for (let cy = 0; cy < 8; cy++) {
    const y0 = Math.floor((cy * h) / 8);
    const y1 = Math.max(y0 + 1, Math.floor(((cy + 1) * h) / 8));
    for (let cx = 0; cx < 9; cx++) {
      const x0 = Math.floor((cx * w) / 9);
      const x1 = Math.max(x0 + 1, Math.floor(((cx + 1) * w) / 9));
      let sum = 0;
      let n = 0;
      for (let y = y0; y < y1 && y < h; y++)
        for (let x = x0; x < x1 && x < w; x++) {
          sum += gray[y * w + x] ?? 0;
          n++;
        }
      cells.push(n ? sum / n : 0);
    }
  }
  const mean = cells.reduce((a, b) => a + b, 0) / cells.length;
  const sd = Math.sqrt(cells.reduce((a, b) => a + (b - mean) ** 2, 0) / cells.length);
  if (sd < 8) return "";
  let hex = "";
  for (let y = 0; y < 8; y++) {
    let byte = 0;
    for (let x = 0; x < 8; x++)
      byte = (byte << 1) | (cells[y * 9 + x]! > cells[y * 9 + x + 1]! ? 1 : 0);
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

/** The smallest copy of an X poster (about 36×64) for hashing, or null for other hosts. */
export function tinyPoster(url: string | null): string | null {
  return sizedPoster(url, "tiny");
}

/** An X poster at one of its stock sizes (tiny ≈ 64 px, small ≈ 680 px, medium ≈ 1200 px). */
export function sizedPoster(url: string | null, size: "tiny" | "small" | "medium"): string | null {
  if (!url) return null;
  const m = /^(https:\/\/pbs\.twimg\.com\/[^?#]+?)(?:\.(?:jpg|jpeg|png|webp))?(?:[?#].*)?$/.exec(
    url,
  );
  return m ? `${m[1]}?format=jpg&name=${size}` : null;
}

/**
 * Draws a play button (a dark, see-through disc with a white triangle) in the middle of an RGBA
 * picture, in place: the link-preview image then reads as a video. Edges are smoothed by sampling
 * each edge pixel 4×4 times.
 */
export function drawPlayButton(rgba: Uint8Array, w: number, h: number): void {
  const cx = w / 2;
  const cy = h / 2;
  const r = Math.max(12, Math.round(Math.min(w, h) * 0.13));
  // The triangle, pointing right, its centre of mass a little right of the disc's centre.
  const tr = r * 0.46;
  const ax = cx - tr * 0.7;
  const bx = cx + tr * 1.05;
  const inTriangle = (x: number, y: number) => {
    if (x < ax || x > bx) return false;
    const half = tr * ((bx - x) / (bx - ax));
    return Math.abs(y - cy) <= half;
  };
  const x0 = Math.max(0, Math.floor(cx - r - 1));
  const x1 = Math.min(w - 1, Math.ceil(cx + r + 1));
  const y0 = Math.max(0, Math.floor(cy - r - 1));
  const y1 = Math.min(h - 1, Math.ceil(cy + r + 1));
  const n = 4;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      let disc = 0;
      let tri = 0;
      for (let sy = 0; sy < n; sy++) {
        for (let sx = 0; sx < n; sx++) {
          const px = x + (sx + 0.5) / n;
          const py = y + (sy + 0.5) / n;
          if ((px - cx) ** 2 + (py - cy) ** 2 <= r * r) disc++;
          if (inTriangle(px, py)) tri++;
        }
      }
      if (!disc && !tri) continue;
      const o = (y * w + x) * 4;
      const dark = (disc / (n * n)) * 0.55;
      const white = tri / (n * n);
      for (let c = 0; c < 3; c++) {
        const v = rgba[o + c]! * (1 - dark);
        rgba[o + c] = Math.round(v * (1 - white) + 255 * white);
      }
    }
  }
}

/** Text from X with its HTML entities (&amp;, &gt; …) turned back into characters. */
export function plainText(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

export function hashtags(text: string): string[] {
  return [
    ...new Set(
      [...text.matchAll(/#([\p{L}\p{N}_]{2,60})/gu)].map((m) => (m[1] ?? "").toLowerCase()),
    ),
  ];
}

/** X's listwise diversity discount: (1 - floor) · decay^n + floor for the nth earlier video of the same group. */
export function discount(n: number, decay: number, floor: number): number {
  return (1 - floor) * Math.pow(decay, n) + floor;
}

/** Most engaging first: picks which copy of a duplicate survives. */
const engagement = (v: Video) =>
  v.stats.likes + 2 * v.stats.retweets + v.stats.views / 200 + 50 * (v.votes ?? 0);

export function sortVideos(
  videos: Video[],
  sort: Sort,
  nowMs: number,
  feed: FeedConfig = DEFAULT_FEED,
): Video[] {
  let out = videos.filter((v) => {
    const sec = (v.video.durationMs ?? 0) / 1000;
    if (feed.minDurationSec && v.video.durationMs && sec < feed.minDurationSec) return false;
    if (feed.maxDurationSec && sec > feed.maxDurationSec) return false;
    if (feed.blockedHandles.includes(v.author.handle.toLowerCase())) return false;
    const text = v.text.toLowerCase();
    return !feed.blockedWords.some((w) => text.includes(w));
  });
  if (feed.dedupe) out = dedupeVideos([...out].sort((a, b) => engagement(b) - engagement(a)));

  switch (sort) {
    case "likes":
      out.sort((a, b) => b.stats.likes - a.stats.likes);
      break;
    case "views":
      out.sort((a, b) => b.stats.views - a.stats.views);
      break;
    case "latest":
      out.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      break;
    default: {
      const base = new Map(
        out.map((v) => [v.id, trendScore(v, nowMs, feed.weights, feed.gravity)]),
      );
      out.sort((a, b) => base.get(b.id)! - base.get(a.id)!);
      // Walk the list best-first and discount repeats of an account or a hashtag, then re-rank.
      const byAuthor = new Map<string, number>();
      const byTag = new Map<string, number>();
      const final = new Map<string, number>();
      for (const v of out) {
        const a = v.author.handle.toLowerCase();
        const tags = hashtags(v.text);
        const na = byAuthor.get(a) ?? 0;
        const nt = Math.max(0, ...tags.map((t) => byTag.get(t) ?? 0));
        final.set(
          v.id,
          base.get(v.id)! *
            discount(na, feed.authorDecay, feed.authorFloor) *
            discount(nt, feed.topicDecay, feed.topicFloor),
        );
        byAuthor.set(a, na + 1);
        for (const t of tags) byTag.set(t, (byTag.get(t) ?? 0) + 1);
      }
      out.sort((a, b) => final.get(b.id)! - final.get(a.id)!);
    }
  }

  return capDiversity(out, feed);
}

/** Keeps, in order, at most maxPerAuthor videos per account and maxPerTopic per hashtag. */
export function capDiversity(videos: Video[], feed: FeedConfig): Video[] {
  let out = videos;
  if (feed.maxPerAuthor > 0) {
    const count = new Map<string, number>();
    out = out.filter((v) => {
      const a = v.author.handle.toLowerCase();
      const n = (count.get(a) ?? 0) + 1;
      count.set(a, n);
      return n <= feed.maxPerAuthor;
    });
  }
  if (feed.maxPerTopic > 0) {
    const count = new Map<string, number>();
    out = out.filter((v) => {
      const tags = hashtags(v.text);
      if (tags.some((t) => (count.get(t) ?? 0) >= feed.maxPerTopic)) return false;
      for (const t of tags) count.set(t, (count.get(t) ?? 0) + 1);
      return true;
    });
  }
  return out;
}

/**
 * Merges X's default Top results with its sensitive-only Top results for the same query, taking turns,
 * so "show everything" sees what X shows a viewer with sensitive media on. X's default search hides
 * posts it marks sensitive, so one query alone never returns them. The list whose first video has more
 * engagement goes first; a video in both appears once.
 */
export function interleave(a: Video[], b: Video[]): Video[] {
  const first = (b[0] ? engagement(b[0]) : -1) > (a[0] ? engagement(a[0]) : -1) ? [b, a] : [a, b];
  const out: Video[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    for (const list of first) {
      const v = list[i];
      if (v && !seen.has(v.id)) {
        seen.add(v.id);
        out.push(v);
      }
    }
  }
  return out;
}

// ---- database row mapping (public.twitpic_videos) ----

export type Row = {
  tweet_id: string;
  tweet_url: string;
  text: string;
  author_handle: string;
  author_name: string;
  author_avatar: string | null;
  author_verified: boolean;
  video_url: string;
  poster_url: string | null;
  duration_ms: number | null;
  width: number | null;
  height: number | null;
  like_count: number;
  retweet_count: number;
  reply_count: number;
  quote_count: number;
  view_count: number;
  bookmark_count: number;
  lang: string | null;
  /** Set to true by sensitive-only pulls; toRow leaves it out so other pulls never clear it. */
  sensitive?: boolean;
  tweeted_at: string;
  updated_at?: string;
  /** Maintained by twitpic_vote(); toRow never writes it, so refreshes don't reset votes. */
  vote_count?: number;
  /** Poster dHash ("" when the poster is flat); null until hashed. toRow never writes it. */
  poster_hash?: string | null;
  adult?: boolean | null;
  /** Set by the look classifier (VISUAL_TAGS); toRow never writes it. */
  visual_tags?: string[] | null;
  /** The poster's "sexual" score from the 18+ check; toRow never writes it. */
  adult_score?: number | null;
  /** Set by the people classifier; toRow never writes it. */
  people?: string | null;
};

export function toRow(v: Video): Row {
  return {
    tweet_id: v.id,
    tweet_url: v.url,
    text: v.text,
    author_handle: v.author.handle,
    author_name: v.author.name,
    author_avatar: v.author.avatar,
    author_verified: v.author.verified,
    video_url: v.video.url,
    poster_url: v.video.poster,
    duration_ms: v.video.durationMs,
    width: v.video.width,
    height: v.video.height,
    like_count: v.stats.likes,
    retweet_count: v.stats.retweets,
    reply_count: v.stats.replies,
    quote_count: v.stats.quotes,
    view_count: v.stats.views,
    bookmark_count: v.stats.bookmarks,
    lang: v.lang,
    tweeted_at: v.createdAt,
  };
}

export function fromRow(r: Row): Video {
  return {
    id: r.tweet_id,
    url: r.tweet_url,
    text: r.text,
    author: {
      handle: r.author_handle,
      name: r.author_name,
      avatar: r.author_avatar,
      verified: r.author_verified,
    },
    video: {
      url: r.video_url,
      poster: r.poster_url,
      durationMs: r.duration_ms,
      width: r.width,
      height: r.height,
    },
    stats: {
      likes: Number(r.like_count),
      retweets: Number(r.retweet_count),
      replies: Number(r.reply_count),
      quotes: Number(r.quote_count),
      views: Number(r.view_count),
      bookmarks: Number(r.bookmark_count),
    },
    lang: r.lang,
    sensitive: r.sensitive === true,
    createdAt: new Date(r.tweeted_at).toISOString(),
    votes: Number(r.vote_count ?? 0),
    ...(r.poster_hash ? { posterHash: r.poster_hash } : {}),
    ...(r.adult != null ? { adult: r.adult } : {}),
    ...(r.adult === true || (r.adult_score ?? 0) >= SUGGESTIVE_SCORE ? { suggestive: true } : {}),
    ...lookFields(r.visual_tags),
    ...(r.people === "female" || r.people === "male" || r.people === "mixed" || r.people === "none"
      ? { people: r.people }
      : {}),
  };
}

/** A poster scoring at least this for "sexual" makes a video suggestive (a teaser), 18+ or not. */
export const SUGGESTIVE_SCORE = 0.08;

/** Per-install voter id sent by the apps: a random UUID. */
export function isVoterId(s: unknown): s is string {
  return (
    typeof s === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)
  );
}

// ---- admin account (one account, password + PIN) ----

/** Why a new password can't be used, or null if it's fine. */
export function passwordProblem(p: unknown): string | null {
  if (typeof p !== "string" || p.length < 10) return "Use a password of at least 10 characters.";
  if (p.length > 200) return "That password is too long.";
  return null;
}

/** Why a new PIN can't be used, or null if it's fine. */
export function pinProblem(p: unknown): string | null {
  if (typeof p !== "string" || !/^\d{4,8}$/.test(p)) return "The PIN must be 4 to 8 digits.";
  return null;
}

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (s: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function pbkdf2(
  secret: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    key,
    256,
  );
  return new Uint8Array(bits);
}

/** Salted PBKDF2-SHA256 hash, stored as "pbkdf2$<iterations>$<salt>$<hash>". */
export async function hashSecret(secret: string, iterations = 210_000): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${iterations}$${b64(salt)}$${b64(await pbkdf2(secret, salt, iterations))}`;
}

export async function verifySecret(secret: string, stored: string): Promise<boolean> {
  const [kind, iter, salt, hash] = stored.split("$");
  if (kind !== "pbkdf2" || !iter || !salt || !hash) return false;
  const got = await pbkdf2(secret, unb64(salt), Number(iter));
  const want = unb64(hash);
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got[i]! ^ want[i]!;
  return diff === 0;
}

/** A random session token (sent to the browser) and the hash stored in the database. */
export async function newSessionToken(): Promise<{ token: string; hash: string }> {
  const token = b64(crypto.getRandomValues(new Uint8Array(32)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  return { token, hash: await tokenHash(token) };
}

export async function tokenHash(token: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return b64(new Uint8Array(d));
}

// ---------- personalization ("For you") ----------

export const EVENT_KINDS = [
  "view",
  "watch",
  "skip",
  "like",
  "unlike",
  "share",
  "open_x",
  "search",
] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
export type TasteEvent = {
  kind: EventKind;
  id: string | null;
  value: number | null;
  q: string | null;
};

/** Validates up to 50 events from a client body; drops the malformed ones. */
export function parseEvents(raw: unknown): TasteEvent[] {
  if (!Array.isArray(raw)) return [];
  const out: TasteEvent[] = [];
  for (const e of raw.slice(0, 50)) {
    if (!e || typeof e !== "object") continue;
    const o = e as Record<string, unknown>;
    const kind = o["kind"];
    if (typeof kind !== "string" || !(EVENT_KINDS as readonly string[]).includes(kind)) continue;
    const id = typeof o["id"] === "string" && /^\d{1,25}$/.test(o["id"]) ? o["id"] : null;
    const q = typeof o["q"] === "string" ? o["q"].trim().slice(0, 100) : null;
    const n = Number(o["value"]);
    const value = Number.isFinite(n) ? Math.max(0, Math.min(n, 20)) : null;
    if (kind === "search" ? !q : !id) continue;
    out.push({ kind: kind as EventKind, id, value, q });
  }
  return out;
}

/**
 * How much one event moves the taste weights of its video's features. A watch's value is the share
 * of the video played (1 = once through, 2 = watched twice); a skip is leaving within 2 seconds.
 */
export function eventDelta(e: TasteEvent): number {
  switch (e.kind) {
    case "watch": {
      const f = e.value ?? 0;
      if (f >= 1.8) return 2; // rewatched
      if (f >= 0.9) return 1; // completed
      if (f >= 0.5) return 0.4;
      return 0;
    }
    case "skip":
      return -0.6;
    case "like":
      return 3;
    case "unlike":
      return -3;
    case "share":
      return 4;
    case "open_x":
      return 2;
    case "search":
      return 1.5;
    default:
      return 0;
  }
}

const STOPWORDS = new Set(
  (
    "the and for that this with from have just what when your they them their there then than " +
    "were will would about into over after before been being very more most some such only also " +
    "here like what's it's i'm you're don't can't dont cant this that's these those which while " +
    "where who whom whose why how all any each every both few other again once does doing did " +
    "has had having our ours out off down because until against between through during above below " +
    "same so too can could should might must shall get got make made know look see watch video " +
    "videos https http amp via new one two now day today time year people thing things really"
  ).split(" "),
);

/** Lower-case words of 4+ letters that aren't stopwords, links, mentions or hashtags. */
export function keywords(text: string, max = 6): string[] {
  const words = text
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[@#][\p{L}\p{N}_]+/gu, " ")
    .match(/[\p{L}][\p{L}\p{N}']{3,30}/gu);
  const out: string[] = [];
  for (const w of words ?? []) {
    if (STOPWORDS.has(w) || out.includes(w)) continue;
    out.push(w);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * A video's taste features: its author, hashtags and main keywords, plus its kind (18+, other
 * sensitive, or general) and who it shows. Adult creators rarely share a handle or a caption, so
 * without the kind a taste for 18+ never builds up.
 */
export function videoFeatures(
  v: Pick<Video, "text"> & { author: { handle: string } } & Partial<
      Pick<Video, "sensitive" | "adult" | "suggestive" | "people" | "tags">
    >,
): string[] {
  const f = [`a:${v.author.handle.toLowerCase()}`];
  if (v.adult === true) f.push("c:adult");
  else if (v.sensitive === true) f.push("c:sensitive");
  else if (v.sensitive === false) f.push("c:general");
  if (v.suggestive) f.push("c:suggestive");
  if (v.people) f.push(`p:${v.people}`);
  for (const t of v.tags ?? []) f.push(`v:${t}`);
  for (const h of hashtags(v.text).slice(0, 6)) f.push(`h:${h}`);
  for (const k of keywords(v.text)) f.push(`k:${k}`);
  return f;
}

/** A search's features: its hashtags and keywords (a search for "@name" counts toward that author). */
export function queryFeatures(q: string): string[] {
  const f: string[] = [];
  for (const m of q.matchAll(/@([A-Za-z0-9_]{1,15})/g)) f.push(`a:${(m[1] ?? "").toLowerCase()}`);
  for (const h of hashtags(q)) f.push(`h:${h}`);
  for (const k of keywords(q, 4)) f.push(`k:${k}`);
  return f;
}

/** Sums event deltas per feature. */
export function tasteDeltas(
  events: TasteEvent[],
  featuresOf: (id: string) => string[] | undefined,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of events) {
    const d = eventDelta(e);
    if (!d) continue;
    const fs = e.kind === "search" ? queryFeatures(e.q ?? "") : featuresOf(e.id ?? "");
    for (const f of fs ?? []) {
      // The author is the strongest signal; each hashtag or keyword counts for less. A video's kind
      // learns from every like and watch, but a skip barely counts against it: skipping one video
      // in a feed of the kind you want says little about the kind.
      const w = f.startsWith("a:")
        ? d
        : f.startsWith("c:") || f.startsWith("p:")
          ? d > 0
            ? d * 0.5
            : d * 0.1
          : f.startsWith("v:")
            ? d > 0
              ? d * 0.4
              : d * 0.1
            : f.startsWith("h:")
              ? d * 0.6
              : d * 0.35;
      out.set(f, (out.get(f) ?? 0) + w);
    }
  }
  return out;
}

export type ForYouOptions = {
  nowMs: number;
  limit: number;
  /** Share of slots given to popular videos outside the viewer's taste, once it has one. */
  explore?: number;
  /** At most this many videos by one author on a page. */
  maxPerAuthor?: number;
  /** Authors kept off this page entirely (shown too recently; see `spacedOutAuthors`). */
  blocked?: Set<string>;
  /** A video counts as related to the taste from this match score up (1 is neutral). */
  related?: number;
  random?: () => number;
  weights?: Weights;
  gravity?: number;
  /** How much more (or less) this viewer engages with each kind of video; see `kindAffinity`. */
  kindBoost?: Partial<Record<Kind, number>>;
  /** Per segment (see `segmentAffinity`); when given, it replaces `kindBoost`. */
  segmentBoost?: Map<string, number>;
  /** Exploration slots only go to segments boosted at least this much (not ones skipped a lot). */
  exploreMinBoost?: number;
};

/** The kind of a video for the viewer's mix: 18+, suggestive, other sensitive, or general. */
export type Kind = "adult" | "suggestive" | "sensitive" | "general";

export function kindOf(v: Pick<Video, "adult" | "suggestive" | "sensitive">): Kind {
  if (v.adult === true) return "adult";
  if (v.suggestive) return "suggestive";
  if (v.sensitive === true) return "sensitive";
  return "general";
}

/** Below this many videos shown, the mix stays neutral. */
export const KIND_MIN_SHOWN = 30;

/**
 * How strongly a viewer prefers each kind, from what they actually did with each: the kind's
 * engagement rate (likes count 1, watches 0.5, per video shown) against their overall rate, kept
 * between 0.2 and 4. Unlike the taste weights, this can't saturate: someone who likes half the 18+
 * videos they see and a few percent of the rest gets 18+ boosted and the rest pushed down.
 */
export function kindAffinity(
  stats: Partial<Record<Kind, { shown: number; engaged: number }>>,
): Record<Kind, number> {
  const kinds: Kind[] = ["adult", "suggestive", "sensitive", "general"];
  const neutral = { adult: 1, suggestive: 1, sensitive: 1, general: 1 };
  let shown = 0;
  let engaged = 0;
  for (const k of kinds) {
    shown += stats[k]?.shown ?? 0;
    engaged += stats[k]?.engaged ?? 0;
  }
  if (shown < KIND_MIN_SHOWN) return neutral;
  const overall = (engaged + 1) / (shown + 5);
  const out = { ...neutral };
  for (const k of kinds) {
    const st = stats[k] ?? { shown: 0, engaged: 0 };
    const rate = (st.engaged + 1) / (st.shown + 5);
    out[k] = Math.min(4, Math.max(0.2, rate / overall));
  }
  return out;
}

/**
 * A video's segment for the viewer's mix: its kind and who it shows ("suggestive|female"). Kind
 * alone can't tell a viewer who likes women from one who likes men; segments can.
 */
export function segmentOf(v: Pick<Video, "adult" | "suggestive" | "sensitive" | "people">): string {
  return `${kindOf(v)}|${v.people ?? "?"}`;
}

/** How much one video counts as engaged with: a like 1, a full watch 0.4, half a watch 0.15. */
export function engagementOf(liked: boolean, watched: number | undefined): number {
  if (liked) return 1;
  if (watched === undefined) return 0;
  if (watched >= 0.9) return 0.4;
  if (watched >= 0.5) return 0.15;
  return 0;
}

/** Below this many videos shown, segments stay neutral. */
export const SEGMENT_MIN_SHOWN = 20;
/** Videos' worth of "average" each segment starts from, so a few lucky likes don't decide it. */
export const SEGMENT_PRIOR = 8;
export const SEGMENT_MIN_BOOST = 0.02;
export const SEGMENT_MAX_BOOST = 12;

/**
 * How strongly a viewer prefers each segment: its engagement rate against their overall rate,
 * squared, so the favourite segments fill the page (as on TikTok) and the ones skipped again and
 * again all but disappear. Segments with little evidence stay near 1: they are where exploration
 * happens. Each "who is shown" also gets an overall entry, "*|female" etc., across every kind: a
 * segment never shown takes it, and exploration skips people the viewer skips in every kind.
 */
export function segmentAffinity(
  stats: Map<string, { shown: number; engaged: number }>,
): Map<string, number> {
  let shown = 0;
  let engaged = 0;
  for (const st of stats.values()) {
    shown += st.shown;
    engaged += st.engaged;
  }
  const out = new Map<string, number>();
  if (shown < SEGMENT_MIN_SHOWN) return out;
  const overall = (engaged + 0.5) / (shown + 5);
  const byPeople = new Map<string, { shown: number; engaged: number }>();
  for (const [seg, st] of stats) {
    const key = `*|${seg.split("|")[1] ?? "?"}`;
    const p = byPeople.get(key) ?? { shown: 0, engaged: 0 };
    p.shown += st.shown;
    p.engaged += st.engaged;
    byPeople.set(key, p);
  }
  for (const [seg, st] of [...stats, ...byPeople]) {
    const rate = (st.engaged + SEGMENT_PRIOR * overall) / (st.shown + SEGMENT_PRIOR);
    const ratio = rate / overall;
    out.set(seg, Math.min(SEGMENT_MAX_BOOST, Math.max(SEGMENT_MIN_BOOST, ratio * ratio)));
  }
  return out;
}

/**
 * The query part (PostgREST) that loads a segment's videos, or null for "who is shown: unknown".
 * It may return a few videos of a neighbouring segment; ranking sorts them out.
 */
export function segmentWhere(seg: string): string | null {
  const [kind, people] = seg.split("|");
  if (!people || people === "?" || !/^[a-z]+$/.test(people)) return null;
  const who = `people=eq.${people}`;
  switch (kind) {
    case "adult":
      return `adult=eq.true&${who}`;
    case "suggestive":
      return `adult=not.is.true&adult_score=gte.${SUGGESTIVE_SCORE}&${who}`;
    case "sensitive":
      return `adult=not.is.true&sensitive=eq.true&${who}`;
    case "general":
      return `adult=not.is.true&sensitive=is.false&${who}`;
    default:
      return null;
  }
}

/** How well a video matches a taste: 1 is neutral, up to 3 for a strong match, down to 0.25. */
export function matchScore(features: string[], taste: Map<string, number>, scale = 6): number {
  let s = 0;
  for (const f of features) s += taste.get(f) ?? 0;
  return Math.max(0.25, 1 + 2 * Math.tanh(s / scale));
}

/**
 * The scale matchScore reads a taste on. Taste weights only grow, so with a fixed scale a long-time
 * viewer's taste saturates: nearly every video scores the maximum and the taste stops choosing.
 * Scaling with the largest weight keeps the gap between a strong and a weak match.
 */
export function tasteScale(taste: Map<string, number>): number {
  let top = 0;
  for (const w of taste.values()) top = Math.max(top, Math.abs(w));
  return Math.max(6, top / 3);
}

/** How many of these videos the taste counts as related. */
export function relatedCount(candidates: Video[], taste: Map<string, number>): number {
  return candidates.filter((v) => matchScore(videoFeatures(v), taste) >= RELATED_MATCH).length;
}

/** A taste this strong (sum of its positive weights) is enough to keep unrelated videos out. */
export const TASTE_ESTABLISHED = 6;
/** Match score from which a video counts as related to the viewer's taste. */
export const RELATED_MATCH = 1.15;

export function tasteStrength(taste: Map<string, number>): number {
  let s = 0;
  for (const w of taste.values()) if (w > 0) s += w;
  return s;
}

/**
 * Ranks unseen videos by popularity × taste match × novelty. Once the viewer has a taste, the page is
 * made of related videos (match ≥ `related`); only about one slot in twenty, or slots left when no
 * related video remains, go to popular videos the taste is neutral on. Each author gets at most
 * `maxPerAuthor` videos on the page, and `blocked` authors none, while anything else is left.
 * None of this ever ends the feed: when nothing else is left, the page is filled from every
 * candidate (disliked kinds and spaced-out authors included), best first.
 */
export function rankForYou(
  candidates: Video[],
  taste: Map<string, number>,
  o: ForYouOptions,
): Video[] {
  const random = o.random ?? Math.random;
  const explore = o.explore ?? 0.05;
  const perAuthor = o.maxPerAuthor ?? 1;
  const blocked = o.blocked ?? new Set<string>();
  const minMatch = o.related ?? RELATED_MATCH;
  const pops = candidates.map((v) => Math.log10(1 + trendScore(v, o.nowMs, o.weights, o.gravity)));
  const top = Math.max(1e-9, ...pops);
  const scale = tasteScale(taste);
  const all = candidates.map((v, i) => {
    const pop = 0.15 + 0.85 * ((pops[i] ?? 0) / top);
    const hours = Math.max(0, (o.nowMs - Date.parse(v.createdAt)) / 3_600_000);
    const novelty = 0.5 + 0.5 * Math.exp(-hours / 72);
    const raw = matchScore(videoFeatures(v), taste, scale);
    const who = `*|${v.people ?? "?"}`;
    const peopleBoost = o.segmentBoost?.get(who) ?? 1;
    const boost = o.segmentBoost
      ? (o.segmentBoost.get(segmentOf(v)) ?? peopleBoost)
      : (o.kindBoost?.[kindOf(v)] ?? 1);
    const match = raw * boost;
    return {
      v,
      handle: v.author.handle.toLowerCase(),
      pop,
      raw,
      boost,
      peopleBoost,
      match,
      score: pop * match * novelty,
    };
  });
  const scored = all.filter((s) => !blocked.has(s.handle));
  const strong = tasteStrength(taste) >= TASTE_ESTABLISHED;
  const byScore = (a: { score: number }, b: { score: number }) => b.score - a.score;
  const related = strong
    ? scored.filter((s) => s.match >= minMatch).sort(byScore)
    : [...scored].sort(byScore);
  // Popular videos the taste is neutral on (not disliked): a little discovery, and the fallback.
  // With segments, exploration is any segment not skipped again and again, so a new interest can
  // show up; one the viewer keeps skipping (boost under exploreMinBoost) is left out.
  const exploreMin = o.exploreMinBoost ?? 0.1;
  const neutral = strong
    ? scored
        .filter((s) =>
          o.segmentBoost
            ? s.match < minMatch &&
              s.raw >= 0.95 &&
              s.boost >= exploreMin &&
              s.peopleBoost >= exploreMin
            : s.match < minMatch && s.match >= 0.95,
        )
        .sort((a, b) => b.pop - a.pop)
    : [];
  const used = new Set<string>();
  const perPage = new Map<string, number>();
  const out: Video[] = [];
  const take = (pool: typeof scored, anyAuthor = false) => {
    for (const s of pool) {
      if (used.has(s.v.id) || (!anyAuthor && (perPage.get(s.handle) ?? 0) >= perAuthor)) continue;
      used.add(s.v.id);
      perPage.set(s.handle, (perPage.get(s.handle) ?? 0) + 1);
      out.push(s.v);
      return true;
    }
    return false;
  };
  // Last resort, so the feed never ends while anything unseen is left: the rest the taste itself
  // doesn't dislike (a kind the viewer engages with less still counts), best first.
  const rest = strong ? scored.filter((s) => s.raw >= 0.95).sort(byScore) : [];
  // Then, so the viewer decides when they're done: everything else, any author, best first.
  const anything = [...all].sort(byScore);
  while (out.length < o.limit) {
    const exploring = strong && random() < explore;
    if (take(exploring ? neutral : related) || take(exploring ? related : neutral)) continue;
    if (take(rest)) continue;
    if (take(anything, true)) continue;
    break;
  }
  return out;
}

/**
 * Authors this viewer has been shown too recently to show again now: `max` times in the last
 * `windowMin` minutes, or once in the last `gapMin` minutes. `recent` is when each video was on screen.
 */
export function spacedOutAuthors(
  recent: { handle: string; atMs: number }[],
  nowMs: number,
  o: { windowMin?: number; max?: number; gapMin?: number } = {},
): Set<string> {
  const windowMs = (o.windowMin ?? 30) * 60_000;
  const gapMs = (o.gapMin ?? 8) * 60_000;
  const max = o.max ?? 3;
  const count = new Map<string, number>();
  const blocked = new Set<string>();
  for (const r of recent) {
    const h = r.handle.toLowerCase();
    const age = nowMs - r.atMs;
    if (age > windowMs) continue;
    const n = (count.get(h) ?? 0) + 1;
    count.set(h, n);
    if (n >= max || age < gapMs) blocked.add(h);
  }
  return blocked;
}

/** The candidates that aren't another copy (re-post or re-upload) of a video already seen. */
export function notRepeatsOf(candidates: Video[], seen: Video[]): Video[] {
  const seenIds = new Set(seen.map((v) => v.id));
  const kept = new Set(
    dedupeVideos([...seen, ...candidates.filter((v) => !seenIds.has(v.id))]).map((v) => v.id),
  );
  return candidates.filter((v) => !seenIds.has(v.id) && kept.has(v.id));
}

/** Once unseen videos of a favourite segment run out, ones seen at least this long ago come back. */
export const REWATCH_AFTER_H = 24;
/** While favourites can be brought back, at most this many of a page's slots go to anything else. */
export const EXPLORE_SLOTS = 2;

/**
 * A page that stays with what the viewer likes when the unseen videos of that kind have run out: the
 * page's favourites first, then favourites seen a while ago (`rewatch`, best first, one per account),
 * with up to `exploreSlots` of the page's other videos kept for discovery, placed through the page.
 * Other videos fill in only when there is nothing of the favourite kind left to bring back.
 */
export function fillWithFavourites(
  page: Video[],
  rewatch: Video[],
  isFavourite: (v: Video) => boolean,
  limit: number,
  exploreSlots = EXPLORE_SLOTS,
  canExplore: (v: Video) => boolean = () => true,
): Video[] {
  const favs = page.filter(isFavourite);
  const others = page.filter((v) => !isFavourite(v));
  if (!others.length) return page.slice(0, limit);
  // Discovery only from kinds the viewer doesn't skip again and again.
  const explore = others.filter(canExplore).slice(0, exploreSlots);
  const ids = new Set(page.map((v) => v.id));
  const handles = new Set(favs.map((v) => v.author.handle.toLowerCase()));
  const main = [...favs];
  for (const v of rewatch) {
    if (main.length >= limit - explore.length) break;
    const h = v.author.handle.toLowerCase();
    if (ids.has(v.id) || handles.has(h) || !isFavourite(v)) continue;
    ids.add(v.id);
    handles.add(h);
    main.push(v);
  }
  // Short of favourites even so: the page's other videos fill the rest, best first.
  const rest = others
    .filter((v) => !explore.includes(v))
    .slice(0, Math.max(0, limit - explore.length - main.length));
  const out = [...main, ...rest];
  // The discovery picks go through the page (about every fifth), not all at the end.
  const step = Math.max(2, Math.floor(limit / (explore.length + 1)));
  explore.forEach((v, i) => out.splice(Math.min(out.length, step * (i + 1) - 1), 0, v));
  return out.slice(0, limit);
}

/** Clips of one story (fan accounts re-cutting the same moment) stay at least this many apart. */
export const STORY_GAP = 3;

const STORY_WORD = /[#@]?[\p{L}\p{N}_]{3,}/gu;
/** Hashtags (kept with their "#") and the words of a post, lower-cased, links and mentions left out. */
export function storyWords(text: string): string[] {
  const clean = text.toLowerCase().replace(/https?:\/\/\S+/g, " ");
  const out = new Set<string>();
  for (const m of clean.matchAll(STORY_WORD)) {
    const w = m[0];
    if (w.startsWith("@") || /^\d+$/.test(w)) continue;
    out.add(w);
  }
  return [...out];
}

/**
 * Reorders a ranked list so videos of the same story don't come within STORY_GAP of each other
 * (or of the `before` videos the viewer is about to watch): two videos are one story when they share
 * a hashtag, or two words that are rare among the candidates (a name, a phrase from the scene).
 * Each slot takes the best-ranked video that fits, else the best-ranked one left. Returns `limit`.
 */
export function spreadStories(ranked: Video[], before: Video[], limit: number): Video[] {
  const words = new Map<string, string[]>();
  const df = new Map<string, number>();
  for (const v of [...ranked, ...before]) {
    const ws = storyWords(v.text);
    words.set(v.id, ws);
    for (const w of ws) df.set(w, (df.get(w) ?? 0) + 1);
  }
  const all = ranked.length + before.length;
  // A word in more than 1 in 20 posts (and at least 3) is ordinary language, not a story.
  const rareMax = Math.max(3, Math.ceil(all / 20));
  const keys = (v: Video) => {
    const ws = words.get(v.id) ?? [];
    return {
      tags: new Set(ws.filter((w) => w.startsWith("#") && (df.get(w) ?? 0) <= rareMax * 4)),
      rare: new Set(ws.filter((w) => !w.startsWith("#") && (df.get(w) ?? 0) <= rareMax)),
    };
  };
  const sameStory = (a: Video, b: Video) => {
    const ka = keys(a);
    const kb = keys(b);
    for (const t of ka.tags) if (kb.tags.has(t)) return true;
    let shared = 0;
    for (const w of ka.rare) if (kb.rare.has(w) && ++shared >= 2) return true;
    return sameEvent(a, b);
  };
  const out: Video[] = [];
  const recent = before.slice(-STORY_GAP);
  const left = [...ranked];
  while (out.length < limit && left.length) {
    const near = [...recent, ...out].slice(-STORY_GAP);
    let i = left.findIndex((v) => !near.some((n) => sameStory(v, n)));
    if (i < 0) i = 0;
    out.push(left.splice(i, 1)[0]!);
  }
  return out;
}

// ---- coin usage (the Coins sheet) ----

export type LedgerRow = { delta: number; reason: string; created_at: string };
export type CoinUsage = {
  /** Searches and refreshes paid for in the last 7 days (refunded ones not counted). */
  searches: number;
  refreshes: number;
  /** Coins spent in the last 7 days, net of refunds. */
  spent: number;
  /** Average coins spent per day over the days this device has been spending (at most 7). */
  perDay: number;
  /** Coins added by the most recent purchase or grant (0 if none). */
  lastTopUp: number;
};

const DAY_MS = 86_400_000;

/** Sums a device's recent ledger rows (newest first is fine, any order works). */
export function coinUsage(rows: LedgerRow[], now: number, lastTopUp = 0): CoinUsage {
  const since = now - 7 * DAY_MS;
  let searches = 0;
  let refreshes = 0;
  let spent = 0;
  let first = now;
  for (const r of rows) {
    const t = Date.parse(r.created_at);
    if (!Number.isFinite(t) || t < since) continue;
    const reason = r.reason ?? "";
    if (reason.startsWith("search:") && r.delta < 0) {
      searches++;
      spent -= r.delta;
      first = Math.min(first, t);
    } else if (reason.startsWith("refresh:") && r.delta < 0) {
      refreshes++;
      spent -= r.delta;
      first = Math.min(first, t);
    } else if (reason.startsWith("refund: ") && r.delta > 0) {
      spent -= r.delta;
      if (reason.startsWith("refund: search")) searches = Math.max(0, searches - 1);
      else if (reason.startsWith("refund: refresh")) refreshes = Math.max(0, refreshes - 1);
    }
  }
  spent = Math.max(0, spent);
  const days = Math.min(7, Math.max(1, Math.ceil((now - first) / DAY_MS)));
  return {
    searches,
    refreshes,
    spent,
    perDay: spent > 0 ? Math.round((spent / days) * 10) / 10 : 0,
    lastTopUp: Math.max(0, lastTopUp),
  };
}

// ---------- search autocomplete ----------

/** The text a viewer has typed, tidied for autocomplete; null when there is nothing to complete. */
export function suggestInput(q: unknown): string | null {
  if (typeof q !== "string") return null;
  const t = q.replace(/\s+/g, " ").trim().slice(0, 100);
  return t ? t : null;
}

/** Google's free suggest endpoint (client=firefox) answers ["typed", ["one", "two", …]]. */
export function parseGoogleSuggest(body: unknown): string[] {
  if (!Array.isArray(body) || !Array.isArray(body[1])) return [];
  return body[1].filter((s: unknown): s is string => typeof s === "string" && !!s.trim());
}

/** Past xvideo searches from their cache keys ("search:busty|sensitive" → "busty"). */
export function searchesFromKeys(keys: string[]): string[] {
  return keys
    .filter((k) => k.startsWith("search:"))
    .map((k) => k.slice("search:".length).split("|")[0]?.trim() ?? "")
    .filter(Boolean);
}

/**
 * Autocomplete for what the viewer typed: searches that already found videos on xvideo first,
 * then Google's. No repeats (letter case ignored), never the typed text itself, at most `max`.
 */
export function mergeSuggestions(typed: string, ours: string[], google: string[], max = 8) {
  const seen = new Set([typed.toLowerCase()]);
  const out: string[] = [];
  for (const raw of [...ours, ...google]) {
    const s = raw.replace(/\s+/g, " ").trim().slice(0, 100);
    const k = s.toLowerCase();
    if (!s || seen.has(k)) continue;
    seen.add(k);
    out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

// ---- sensual search intent ----
//
// X matches the literal words of a search, but adult posts are mostly tagged with slang, hashtags and
// joined words ("#sloppyhead", "bj", "toppy"). For a search with sensual intent, and only when the
// viewer has 18+ on, the search is widened with those forms and adult videos are ranked first.
// Terms come from what people search most (Pornhub's 2024 and 2025 Year in Review: hentai, milf,
// pinay, pov, facesitting, femboy, anal, lesbian, threesome …) and the slang X posts use.

/**
 * Words that make a search sensual, each with the forms X posts use for it. A word with no list
 * stands for itself. Nothing that suggests a minor is here, and see MINOR_TERMS.
 */
const SENSUAL: Record<string, string[]> = {
  blowjob: ["blowjob", "bj", "head", "toppy", "deepthroat", "sucking"],
  blowjobs: ["blowjob", "bj", "head", "toppy", "deepthroat"],
  bj: ["bj", "blowjob", "head", "toppy"],
  toppy: ["toppy", "head", "blowjob", "bj"],
  deepthroat: ["deepthroat", "blowjob", "throat"],
  sloppy: ["sloppy", "messy", "wet"],
  milf: ["milf", "mature", "cougar"],
  milfs: ["milf", "mature", "cougar"],
  cougar: ["cougar", "milf", "mature"],
  pawg: ["pawg", "booty", "phat"],
  booty: ["booty", "ass", "pawg", "phat"],
  ass: ["ass", "booty", "pawg"],
  twerk: ["twerk", "twerking", "booty"],
  twerking: ["twerking", "twerk", "booty"],
  tits: ["tits", "boobs", "titties", "busty"],
  boobs: ["boobs", "tits", "titties", "busty"],
  busty: ["busty", "boobs", "tits"],
  nude: ["nude", "nudes", "naked"],
  nudes: ["nudes", "nude", "naked"],
  naked: ["naked", "nude", "nudes"],
  nsfw: ["nsfw", "18+"],
  porn: ["porn", "xxx", "nsfw"],
  xxx: ["xxx", "porn", "nsfw"],
  onlyfans: ["onlyfans", "of", "fansly"],
  fansly: ["fansly", "onlyfans"],
  sex: ["sex", "fucking", "fuck"],
  fucking: ["fucking", "sex", "fuck"],
  creampie: ["creampie"],
  anal: ["anal"],
  lesbian: ["lesbian", "lesbians", "girlongirl"],
  threesome: ["threesome", "3some"],
  facesitting: ["facesitting", "facesit"],
  pov: ["pov"],
  hentai: ["hentai", "rule34"],
  femboy: ["femboy", "femboys"],
  squirt: ["squirt", "squirting"],
  squirting: ["squirting", "squirt"],
  orgasm: ["orgasm", "cumming"],
  cum: ["cum", "cumming", "cumshot"],
  cumshot: ["cumshot", "cum", "facial"],
  pussy: ["pussy", "wet"],
  dick: ["dick", "cock", "bbc"],
  cock: ["cock", "dick", "bbc"],
  bbc: ["bbc", "cock"],
  dildo: ["dildo", "toy"],
  masturbation: ["masturbation", "masturbating", "solo"],
  horny: ["horny", "nsfw"],
  thot: ["thot", "baddie"],
  stripper: ["stripper", "striptease", "strip"],
  striptease: ["striptease", "stripper", "strip"],
  lingerie: ["lingerie", "lace"],
  sensual: ["sensual", "sexy"],
  sexy: ["sexy", "hot"],
  bikini: ["bikini"],
  thick: ["thick", "curvy", "booty"],
  ebony: ["ebony"],
  latina: ["latina"],
  pinay: ["pinay"],
  stepmom: ["stepmom", "milf"],
  stepsis: ["stepsis", "stepsister"],
  gangbang: ["gangbang"],
  bdsm: ["bdsm", "kink"],
  feet: ["feet", "footfetish"],
};

/** Words that must never get the widening or the adult-first ranking. */
const MINOR_TERMS =
  /\b(teen|teens|teenage|young|younger|kid|kids|child|children|minor|minors|underage|schoolgirl|schoolgirls|school|loli|lolita|preteen|jailbait|barely ?legal|1[0-7] ?(yo|y\/o|year))\b/i;

/** Lower-case words of a search, without punctuation (hashtags lose their "#"). */
function sensualWords(q: string): string[] {
  return q
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+ ]+/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 6);
}

/** True when a search asks for sensual content (and suggests no minor). */
export function sensualIntent(q: string): boolean {
  if (MINOR_TERMS.test(q)) return false;
  const words = sensualWords(q);
  const joined = words.join("");
  return words.some((w) => w in SENSUAL) || joined === "sloppytoppy";
}

/**
 * The widened X queries for a sensual search (each still needs searchQuery's filters): one where
 * every word may appear in any of its forms, and one for the whole search as a joined hashtag or
 * word ("#sloppyblowjob"). Empty when the search has no sensual intent.
 */
export function sensualQueries(q: string): string[] {
  if (!sensualIntent(q)) return [];
  const words = sensualWords(q);
  const out: string[] = [];
  const groups = words.map((w) => {
    const forms = [...new Set([w, ...(SENSUAL[w] ?? [])])].slice(0, 6);
    return forms.length > 1 ? `(${forms.join(" OR ")})` : forms[0]!;
  });
  if (groups.some((g) => g.startsWith("("))) out.push(groups.join(" "));
  if (words.length > 1) {
    const j = words.join("");
    out.push(`(#${j} OR ${j})`);
  }
  return out;
}

/** Every form of every word of a sensual search, for telling which results match it. */
export function sensualTerms(q: string): string[] {
  if (!sensualIntent(q)) return [];
  const words = sensualWords(q);
  return [...new Set([...words, words.join(""), ...words.flatMap((w) => SENSUAL[w] ?? [])])];
}

/**
 * Orders results of a sensual search for a viewer with 18+ on: 18+ videos first, then sensitive or
 * suggestive ones, then the rest, each group keeping the order it came in (its relevance order).
 */
export function sensualFirst<T extends Pick<Video, "adult" | "sensitive" | "suggestive">>(
  videos: T[],
): T[] {
  const tier = (v: T) => (v.adult === true ? 0 : v.sensitive || v.suggestive ? 1 : 2);
  return videos
    .map((v, i) => ({ v, i, t: tier(v) }))
    .sort((a, b) => a.t - b.t || a.i - b.i)
    .map((x) => x.v);
}

/** A result of a sensual search matches when its text holds any form of any of the search's words. */
export function matchesSensual(v: { text: string; author: { handle: string } }, terms: string[]) {
  const text = ` ${v.text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}+ ]+/gu, " ")
    .replace(/\s+/g, " ")} ${v.author.handle.toLowerCase()} `;
  return terms.some((t) => (t.length <= 3 ? text.includes(` ${t} `) : text.includes(t)));
}

// ---- search-engine pages ----

/** Videos with fewer likes than this stay out of search engines: too slight to rank or to help. */
export const SEO_MIN_LIKES = 300;

/** Topic pages for search engines: a visual tag, its address and how people search for it. */
export const SEO_TOPICS = [
  { slug: "animals", tag: "animals", name: "animal" },
  { slug: "sports", tag: "sports", name: "sports" },
  { slug: "comedy", tag: "comedy", name: "funny" },
  { slug: "music", tag: "music", name: "music" },
  { slug: "dance", tag: "dancing", name: "dance" },
  { slug: "gaming", tag: "gaming", name: "gaming" },
  { slug: "news", tag: "news", name: "news" },
  { slug: "food", tag: "food", name: "food" },
  { slug: "cooking", tag: "cooking", name: "cooking" },
  { slug: "fitness", tag: "workout", name: "fitness" },
  { slug: "cars", tag: "vehicles", name: "car" },
  { slug: "nature", tag: "nature", name: "nature" },
  { slug: "beach", tag: "beach", name: "beach" },
  { slug: "street", tag: "street", name: "street" },
  { slug: "concerts", tag: "stage", name: "concert" },
  { slug: "cartoons", tag: "cartoon", name: "cartoon" },
] as const;

export type SeoTopic = (typeof SEO_TOPICS)[number];

export function seoTopic(slug: string): SeoTopic | null {
  return SEO_TOPICS.find((t) => t.slug === slug) ?? null;
}

/**
 * Whether a video may be shown to search engines: never anything X marks sensitive, nothing the
 * 18+ check found or thought suggestive, nothing with sexual tags, and only videos with real reach.
 */
export function seoIndexable(v: Video): boolean {
  return seoSafe(v) && v.stats.likes >= SEO_MIN_LIKES;
}

/** seoIndexable without the reach: safe to show on a page search engines read. */
export function seoSafe(v: Video): boolean {
  if (v.sensitive || v.adult || v.suggestive) return false;
  return !v.tags?.some((t) => SEO_BLOCKED_TAGS.has(t));
}

export const SEO_BLOCKED_TAGS: ReadonlySet<string> = new Set([
  "lingerie",
  "bikini",
  "topless",
  "nude",
  "bedroom",
  "bathroom",
  "shower",
]);

/**
 * The part of seoIndexable a query can do (PostgREST syntax); seoIndexable then checks the rest
 * (suggestive posters, tags) on the rows that come back.
 */
export const SEO_WHERE = `hidden=is.false&sensitive=is.false&adult=not.is.true&like_count=gte.${SEO_MIN_LIKES}`;

/** A creator handle as an address segment (X handles: letters, digits, underscore). */
/**
 * Accounts taken off the site after a copyright notice (Google forwards them from Search Console):
 * no creator page, none of their videos anywhere, and they are never stored again. Lower case.
 */
export const REMOVED_HANDLES: ReadonlySet<string> = new Set([
  "_ren_agade_", // Google copyright notice 5-5986000042363-0352718444, 2026-12-19
]);

export function isRemovedHandle(handle: string | null | undefined): boolean {
  return !!handle && REMOVED_HANDLES.has(handle.toLowerCase());
}

export function seoHandle(h: string): string | null {
  return /^[A-Za-z0-9_]{1,15}$/.test(h) ? h : null;
}

// ---- daily trending searches (Google Trends) ----

/** One of the day's trending searches, with the news Google links to it. */
export type SearchTrend = {
  slug: string;
  q: string;
  /** "100K+" as Google gives it. */
  traffic: string | null;
  /** When it started trending (ISO). */
  at: string;
  news: { title: string; url: string; source: string }[];
};

/** "Spaceballs 2!" → "spaceballs-2"; null when nothing usable is left. */
export function trendSlug(q: string): string | null {
  const s = q
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
  return s.length >= 2 ? s : null;
}

function xmlText(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .trim();
}

function tag(block: string, name: string): string | null {
  const m = block.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return m ? xmlText(m[1]!) : null;
}

/** Google Trends' daily RSS (trends.google.com/trending/rss) as trends, in its order. */
export function parseTrendsRss(xml: string): SearchTrend[] {
  const out: SearchTrend[] = [];
  const seen = new Set<string>();
  for (const [, item] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const q = tag(item!, "title");
    const slug = q ? trendSlug(q) : null;
    if (!q || !slug || seen.has(slug)) continue;
    seen.add(slug);
    const date = tag(item!, "pubDate");
    const at =
      date && !Number.isNaN(Date.parse(date))
        ? new Date(date).toISOString()
        : new Date(0).toISOString();
    const news: SearchTrend["news"] = [];
    for (const [, n] of item!.matchAll(/<ht:news_item>([\s\S]*?)<\/ht:news_item>/g)) {
      const title = tag(n!, "ht:news_item_title");
      const url = tag(n!, "ht:news_item_url");
      const source = tag(n!, "ht:news_item_source") ?? "";
      if (title && url && /^https:\/\//.test(url)) news.push({ title, url, source });
    }
    out.push({ slug, q, traffic: tag(item!, "ht:approx_traffic"), at, news: news.slice(0, 4) });
  }
  return out;
}

// ---- weekly articles ----

/** The Monday (UTC) that starts the week holding `d`, as YYYY-MM-DD. */
export function weekStart(d: Date): string {
  const day = (d.getUTCDay() + 6) % 7; // Monday 0 … Sunday 6
  const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day));
  return m.toISOString().slice(0, 10);
}

/** A week's start if `s` is a Monday as YYYY-MM-DD, else null. */
export function parseWeek(s: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || weekStart(d) !== s ? null : s;
}

/** The day after the week's Sunday, YYYY-MM-DD. */
export function weekEnd(start: string): string {
  return new Date(Date.parse(`${start}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
}

/** The middle value (0 for none). */
export function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

// ---- performer pages (/star/<slug>) ----

/**
 * Performers with a page of their own. A page only ever shows videos the performer posted from
 * their own X account (found by `pickStarAccount`, or set by hand in STAR_HANDLES), never others'
 * posts that use the name. Nothing about the person is written beyond what the data shows.
 */
export const STAR_NAMES = [
  "Lana Rhoades",
  "Abella Danger",
  "Mia Malkova",
  "Angela White",
  "Mia Khalifa",
  "Eva Elfie",
  "Sophie Rain",
  "Sweetie Fox",
  "Blake Blossom",
  "Violet Myers",
  "Autumn Falls",
  "Emily Willis",
  "Brandi Love",
  "Valentina Nappi",
  "Kendra Lust",
  "Nicole Aniston",
  "Adriana Chechik",
  "Chloe Cherry",
  "Gianna Dior",
  "Sasha Grey",
  "Alexis Texas",
  "Carter Cruise",
  "Kali Roses",
  "Riley Reid",
  "Lena Paul",
  "Jane Wilde",
  "Dillon Harper",
  "Elsa Jean",
  "Jenna Sativa",
  "Lexi Luna",
  "Piper Perri",
  "Jillian Janson",
  "Gina Valentina",
  "Evelyn Claire",
  "Martina Smeraldi",
  "Kylie Quinn",
  "Jessa Rhodes",
  "Anya Olsen",
  "Skylar Vox",
  "Emma Hix",
  "Alina Lopez",
  "Ashley Lane",
  "Jasmine Sherni",
  "Charlotte Sins",
  "Haley Reed",
  "Serena Santos",
  "Skye Blue",
  "Rachael Cavalli",
  "Maya Woulfe",
  "Paige Owens",
  "Jewelz Blu",
  "Hazel Moore",
  "Alyx Star",
  "Mia Kay",
  "Amber Rain",
  "Chloe Temple",
  "Lexi Lore",
  "Natalie Knight",
  "Holly Day",
  "Sera Ryder",
  "Chloe Surreal",
  "Vanna Bardot",
  "Mona Azar",
  "Kyler Quinn",
  "Penelope Kay",
  "Lacy Lennon",
  "Kristen Scott",
  "Slimthick Vic",
  "Eliza Ibarra",
  "Milly Marks",
  "Izzy Lush",
  "Scarlett Hampton",
  "Codi Vore",
  "Brooklyn Gray",
  "Cecelia Taylor",
  "Aria Banks",
  "Leana Lovings",
  "Summer Col",
  "Ivy Lebelle",
  "Penny Barber",
  "Reagan Foxx",
  "Aaliyah Hadid",
  "Indica Monroe",
  "Jade Nile",
  "Carmen Caliente",
  "Jenna Foxx",
  "Melissa Moore",
  "Alexa Grace",
  "Layla London",
  "Brooke Haze",
  "Violet Gems",
  "Lauren Phillips",
  "Sophia Leone",
  "Tiny Texie",
  "Bishoujo Mom",
] as const;

export type Star = { slug: string; name: string };

/** "Lana Rhoades" → "lana-rhoades". */
export function starSlug(name: string): string {
  return name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export const STARS: Star[] = STAR_NAMES.map((name) => ({ slug: starSlug(name), name }));

export function starBySlug(slug: string): Star | null {
  return STARS.find((s) => s.slug === slug) ?? null;
}

/**
 * Accounts set by hand, by slug: an X handle (used instead of the lookup), or null to never make
 * a page for that performer (for example when the lookup found the wrong account).
 */
export const STAR_HANDLES: Record<string, string | null> = {};

/** A performer's own account has at least this many followers (fan and copy accounts rarely do). */
export const STAR_MIN_FOLLOWERS = 20_000;
/** A performer page is indexed from this many search-safe videos up. */
export const STAR_MIN_VIDEOS = 3;
/**
 * A creator page is indexed (and in the sitemap) from this many indexable videos up. Fewer is a
 * thin page Google tends to leave "crawled, not indexed", spending crawl time the site needs.
 */
export const CREATOR_MIN_VIDEOS = 5;
/** A Google-trend page is indexed (and in the sitemap) from this many videos up. */
export const TREND_MIN_VIDEOS = 6;

/** A creator's X profile as their page shows it (from GetXAPI's user info). */
export type CreatorProfile = {
  handle: string;
  name: string;
  bio: string;
  avatar: string | null;
  banner: string | null;
  /** The link on their own X profile (often their link-in-bio page); never an X address. */
  website: string | null;
  followers: number;
  verified: boolean;
};

const cleanLine = (v: unknown, max: number): string =>
  typeof v === "string"
    ? v
        .replace(/\p{Cc}/gu, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, max)
    : "";

/** An http(s) link that isn't X's own (their profile link already points there). */
function outsideLink(v: unknown): string | null {
  if (typeof v !== "string") return null;
  try {
    const u = new URL(v);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (/(^|\.)(x|twitter)\.com$/i.test(u.hostname)) return null;
    return u.toString();
  } catch {
    return null;
  }
}

/**
 * GetXAPI /twitter/user/info → the profile a creator page shows, or null for an account that is
 * gone (suspended, deleted) or an answer that names another account.
 */
export function parseUserInfo(body: unknown, handle: string): CreatorProfile | null {
  const d = (body as { data?: Record<string, unknown> } | null)?.data;
  if (!d || d["unavailable"] === true) return null;
  const spelled = cleanLine(d["userName"], 15);
  if (!spelled || spelled.toLowerCase() !== handle.toLowerCase()) return null;
  const entities = d["entities"] as { url?: { urls?: { expanded_url?: string }[] } } | undefined;
  const httpsPic = (v: unknown) =>
    typeof v === "string" && v.startsWith("https://") ? v.replace("_normal.", "_400x400.") : null;
  return {
    handle: spelled,
    name: cleanLine(d["name"], 60) || spelled,
    bio: cleanLine(d["description"], 300),
    avatar: httpsPic(d["profilePicture"]),
    banner: httpsPic(d["coverPicture"]),
    website: outsideLink(entities?.url?.urls?.[0]?.expanded_url) ?? outsideLink(d["url"]),
    followers: Math.max(0, Math.floor(Number(d["followers"]) || 0)),
    verified: d["isBlueVerified"] === true || d["isVerified"] === true,
  };
}

/** The topic tags a creator posts most, most used first (for related creators and topic links). */
export function creatorTopics(videos: { tags?: string[] }[], max = 3): string[] {
  const topicTags = new Set<string>(SEO_TOPICS.map((t) => t.tag));
  const n = new Map<string, number>();
  for (const v of videos) {
    for (const t of v.tags ?? []) if (topicTags.has(t)) n.set(t, (n.get(t) ?? 0) + 1);
  }
  return [...n.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, max)
    .map(([t]) => t);
}

const squash = (s: string) =>
  s
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

/** Words in a name or bio that mark an account as someone else's (a fan page, a parody…). */
const NOT_THEM =
  /\b(fans?|fanpage|fan ?account|parody|tribute|updates|daily|archive|leaks?|clips|best of|not affiliated|unofficial)\b/i;

export type XUser = {
  name?: unknown;
  screen_name?: unknown;
  userName?: unknown;
  description?: unknown;
  followers_count?: unknown;
  followers?: unknown;
  isBlueVerified?: unknown;
  verified?: unknown;
};

/**
 * The performer's own account among X's people results for their name: the full name in the
 * display name or the handle, at least STAR_MIN_FOLLOWERS followers, nothing saying it is a fan or
 * parody account; verified first, then the most followed. Null when no account passes.
 */
export function pickStarAccount(
  users: XUser[],
  star: Star,
): { handle: string; followers: number } | null {
  const want = squash(star.name);
  const ok = users
    .map((u) => {
      const handle = String(u.screen_name ?? u.userName ?? "");
      const name = String(u.name ?? "");
      const bio = String(u.description ?? "");
      const followers = Number(u.followers_count ?? u.followers ?? 0) || 0;
      const verified = u.isBlueVerified === true || u.verified === true;
      return { handle, name, bio, followers, verified };
    })
    .filter(
      (u) =>
        /^[A-Za-z0-9_]{1,15}$/.test(u.handle) &&
        (squash(u.name).includes(want) || squash(u.handle).includes(want)) &&
        u.followers >= STAR_MIN_FOLLOWERS &&
        !NOT_THEM.test(`${u.name} ${u.handle} ${u.bio}`),
    )
    .sort((a, b) => Number(b.verified) - Number(a.verified) || b.followers - a.followers);
  const best = ok[0];
  return best ? { handle: best.handle, followers: best.followers } : null;
}
