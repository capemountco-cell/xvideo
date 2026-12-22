import { API_BASE } from "./config";
import type { Range } from "./types";

// Admin center client. There is one admin account (password + PIN); signing in returns a session token
// that lives in this tab's sessionStorage and expires on the server after 12 hours.

export const ADMIN_TOKEN_STORE = "xvideo.adminToken";

export type Pack = { id: string; coins: number; cents: number };
export type RangeLimits = { refreshMin: number; pages: number; minFaves: number };
export type Limits = {
  dailyCreditCap: number;
  freeSearchesPerDay: number;
  searchCost: number;
  refreshCost: number;
  freeRefreshesPerDay?: number;
  /** One-time price of the Women / Men filter. Older servers leave it out. */
  peopleFilterCost?: number;
  /** Pages of X results per search (about 20 posts each). Older servers leave it out. */
  searchPages?: number;
  refreshCooldownMin: number;
  searchCacheMin: number;
  paused: boolean;
  packs: Pack[];
  ranges: Record<Range, RangeLimits>;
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
  dedupe: boolean;
  weights: Weights;
  gravity: number;
  authorDecay: number;
  authorFloor: number;
  topicDecay: number;
  topicFloor: number;
  maxPerAuthor: number;
  maxPerTopic: number;
  minDurationSec: number;
  maxDurationSec: number;
  blockedWords: string[];
  blockedHandles: string[];
};

export type DayStats = {
  day: string;
  credits: number;
  searches: number;
  free_searches: number;
  refreshes: number;
  coins_spent: number;
  coins_sold: number;
  revenue_cents: number;
  visitors: number;
  views: number;
};

export type VideoStat = {
  tweet_id: string;
  author_handle: string;
  text: string;
  poster_url: string | null;
  tweet_url: string;
  like_count: number;
  views?: number;
  votes?: number;
  vote_count?: number;
  retweet_count?: number;
  reply_count?: number;
  view_count?: number;
  engagement?: number;
};

export type AdminStats = {
  stats: {
    days: number;
    daily: DayStats[];
    totals: {
      wallets: number;
      coins_outstanding: number;
      revenue_cents: number;
      purchases: number;
      videos: number;
      votes: number;
      visitors: number;
    };
    top_viewed: VideoStat[];
    top_voted: VideoStat[];
    top_engagement: VideoStat[];
    top_searches: { query: string; searches: number; free: number }[];
    purchases: {
      created_at: string;
      device_id: string;
      coins: number;
      cents: number | null;
      reason: string;
    }[];
    fetches: { fetch_key: string; fetched_at: string; error: string | null; videos: number }[];
  };
  limits: Limits;
  defaults: Limits;
  creditsToday: number;
  freeSearchesLeft: number;
  payments: boolean;
  stripeMode: "live" | "test" | null;
};

/** A creator the admin added or removed (Creators tab). */
export type AdminCreator = {
  screen_name: string;
  name: string;
  followers: number;
  avatar: string | null;
  pinned: boolean;
  removed: boolean;
  unavailable: boolean;
  added_at: string | null;
};

export class AdminError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Calls an admin action. Pass the session token, or null for admin_status / admin_setup / admin_login. */
export async function adminCall<T>(
  token: string | null,
  action: string,
  body: unknown = {},
): Promise<T> {
  const u = new URL(API_BASE);
  u.searchParams.set("action", action);
  const res = await fetch(u.toString(), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { "X-Admin-Token": token } : {}),
    },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !data)
    throw new AdminError(data?.error ?? `Request failed (${res.status})`, res.status);
  return data;
}

export const money = (cents: number) =>
  (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

/** GetXAPI credits as the admin center counts them: $1 = 100,000 credits ($0.001 = one call). */
export const creditsToDollars = (credits: number) => money(Math.round(credits / 1000));
