import { describe, expect, it } from "vitest";
import { sortSearchResults } from "@/lib/twitpic/types";
import {
  looksRemoved,
  posterReplaced,
  notReallyAdult,
  parseTopics,
  topicWhere,
  colorSignature,
  colorOf,
  sameEvent,
  rankPeople,
  namesSearch,
  parsePairing,
  drawPlayButton,
  sceneWords,
  splitTags,
  lookFields,
  parseLookAnswer,
  topicCost,
  hashSecret,
  interleave,
  localSearchFilter,
  verifySecret,
  newSessionToken,
  tokenHash,
  passwordProblem,
  pinProblem,
  DEFAULT_LIMITS,
  parseLimits,
  CALL_CREDITS,
  getxRequest,
  retryWaitMs,
  harvestQuery,
  harvestPlan,
  parseUserInfo,
  creatorTopics,
  findPack,
  isAllowedOrigin,
  isCheckoutSessionId,
  bestVariant,
  cleanText,
  fromRow,
  fxStatusToVideo,
  rankByRelevance,
  relevantOnly,
  relevanceScore,
  parsePeopleAnswer,
  parsePeopleFilter,
  mergeSuggestions,
  parseGoogleSuggest,
  searchesFromKeys,
  suggestInput,
  truncatedIdRanges,
  isVoterId,
  fxVideo,
  parseRange,
  parseSearchPage,
  parseSort,
  parseTwitterDate,
  searchKey,
  searchQuery,
  sortVideos,
  DEFAULT_FEED,
  dedupeVideos,
  dHash,
  posterHashes,
  needsPosterHash,
  tinyPoster,
  sizedPoster,
  contentPlan,
  allowedBy,
  parseAdult,
  exclusions,
  mediaId,
  parseFeed,
  parseSafety,
  discount,
  toRow,
  toVideo,
  trendingQuery,
  type Video,
  trendNames,
} from "../../backend/twitpic-api/parse.ts";

const tweet = (over: Record<string, unknown> = {}) => ({
  type: "tweet",
  id: "1866000000000000001",
  url: "https://x.com/alice/status/1866000000000000001",
  text: "Look at this https://t.co/abc123",
  createdAt: "Tue Dec 10 07:00:30 +0000 2024",
  likeCount: 12000,
  retweetCount: 800,
  replyCount: 90,
  quoteCount: 10,
  viewCount: 900000,
  bookmarkCount: 50,
  lang: "en",
  possiblySensitive: false,
  author: {
    userName: "alice",
    name: "Alice",
    profilePicture: "https://pbs.twimg.com/a_normal.jpg",
    isBlueVerified: true,
  },
  extendedEntities: {
    media: [
      {
        type: "video",
        media_url_https: "https://pbs.twimg.com/thumb.jpg",
        original_info: { width: 720, height: 1280 },
        video_info: {
          duration_millis: 15400,
          variants: [
            { content_type: "application/x-mpegURL", url: "https://video.twimg.com/pl.m3u8" },
            { content_type: "video/mp4", bitrate: 632000, url: "https://video.twimg.com/320.mp4" },
            { content_type: "video/mp4", bitrate: 2176000, url: "https://video.twimg.com/720.mp4" },
            {
              content_type: "video/mp4",
              bitrate: 10368000,
              url: "https://video.twimg.com/1080.mp4",
            },
          ],
        },
      },
    ],
  },
  ...over,
});

describe("twitpic backend parsing", () => {
  it("parses classic X dates with offsets", () => {
    expect(parseTwitterDate("Tue Dec 10 07:00:30 +0000 2024")).toBe("2024-12-10T07:00:30.000Z");
    expect(parseTwitterDate("Tue Dec 10 09:00:30 +0200 2024")).toBe("2024-12-10T07:00:30.000Z");
    expect(parseTwitterDate("2024-12-10T07:00:30Z")).toBe("2024-12-10T07:00:30.000Z");
    expect(parseTwitterDate("nope")).toBeNull();
    expect(parseTwitterDate(undefined)).toBeNull();
  });

  it("picks the best MP4 under the bitrate cap", () => {
    expect(bestVariant(tweet().extendedEntities.media[0]!.video_info.variants)).toBe(
      "https://video.twimg.com/720.mp4",
    );
    expect(bestVariant([{ content_type: "video/mp4", bitrate: 9e6, url: "https://v/x.mp4" }])).toBe(
      "https://v/x.mp4",
    );
    expect(
      bestVariant([{ content_type: "application/x-mpegURL", url: "https://v/x.m3u8" }]),
    ).toBeNull();
  });

  it("turns a tweet into a video", () => {
    const v = toVideo(tweet())!;
    expect(v.id).toBe("1866000000000000001");
    expect(v.text).toBe("Look at this");
    expect(v.author).toEqual({
      handle: "alice",
      name: "Alice",
      avatar: "https://pbs.twimg.com/a_bigger.jpg",
      verified: true,
    });
    expect(v.video).toEqual({
      url: "https://video.twimg.com/720.mp4",
      poster: "https://pbs.twimg.com/thumb.jpg",
      durationMs: 15400,
      width: 720,
      height: 1280,
    });
    expect(v.stats.likes).toBe(12000);
    expect(v.stats.views).toBe(900000);
  });

  it("resolves retweets to the original and skips tweets without video", () => {
    const rt = tweet({ id: "5", retweeted_tweet: tweet({ id: "77" }) });
    expect(toVideo(rt)?.id).toBe("77");
    expect(toVideo(tweet({ extendedEntities: { media: [{ type: "photo" }] } }))).toBeNull();
  });

  it("reports tweets without media fields as missing so they can be looked up", () => {
    const page = parseSearchPage({
      tweets: [tweet(), tweet(), tweet({ id: "2", extendedEntities: undefined })],
      has_more: true,
      next_cursor: "c1",
    });
    expect(page.videos).toHaveLength(1);
    expect(page.missing).toHaveLength(1);
    expect(page.nextCursor).toBe("c1");
    expect(parseSearchPage({ tweets: [], has_more: false, next_cursor: "" }).nextCursor).toBeNull();
    expect(parseSearchPage(null).videos).toEqual([]);
  });

  it("builds video info from fxtwitter", () => {
    const fx = fxVideo({
      tweet: {
        media: {
          videos: [
            {
              type: "video",
              url: "https://video.twimg.com/a.mp4",
              thumbnail_url: "https://pbs/t.jpg",
              width: 1280,
              height: 720,
              duration: 12.5,
            },
          ],
        },
      },
    });
    expect(fx).toEqual({
      url: "https://video.twimg.com/a.mp4",
      poster: "https://pbs/t.jpg",
      durationMs: 12500,
      width: 1280,
      height: 720,
    });
    expect(toVideo(tweet({ extendedEntities: undefined }), fx)?.video.url).toBe(
      "https://video.twimg.com/a.mp4",
    );
    expect(fxVideo({})).toBeNull();
  });

  it("builds safe queries", () => {
    expect(trendingQuery("24h", 1_700_000_000_000)).toBe(
      "filter:native_video min_faves:1500 -filter:replies -filter:retweets since_time:1699913600 filter:safe",
    );
    expect(searchQuery("  cats \n dogs ")).toBe(
      "cats dogs filter:videos -filter:replies -filter:retweets filter:safe",
    );
    expect(searchQuery("   ")).toBeNull();
    expect(searchQuery("x".repeat(300))!.startsWith("x".repeat(100) + " ")).toBe(true);
    expect(searchKey(" Cats  Dogs")).toBe("search:cats dogs");
  });

  it("validates range and sort", () => {
    expect(parseRange("7d")).toBe("7d");
    expect(parseRange("bogus")).toBe("24h");
    expect(parseSort("views")).toBe("views");
    expect(parseSort(null)).toBe("trending");
  });

  it("ranks fresh fast videos above old ones when trending", () => {
    const now = Date.parse("2024-12-10T12:00:00Z");
    const old = {
      ...toVideo(
        tweet({ id: "1", createdAt: "Mon Dec 09 12:00:00 +0000 2024", likeCount: 20000 }),
      )!,
    };
    const fresh = {
      ...toVideo(tweet({ id: "2", createdAt: "Tue Dec 10 11:00:00 +0000 2024", likeCount: 8000 }))!,
    };
    expect(sortVideos([old, fresh], "trending", now, ALL).map((v) => v.id)).toEqual(["2", "1"]);
    expect(sortVideos([fresh, old], "likes", now, ALL).map((v) => v.id)).toEqual(["1", "2"]);
    expect(sortVideos([old, fresh], "latest", now, ALL).map((v) => v.id)).toEqual(["2", "1"]);
  });

  it("lets twitpic votes lift a video in the trending sort", () => {
    const now = Date.parse("2024-12-10T12:00:00Z");
    const a = toVideo(tweet({ id: "1", likeCount: 1000 }))!;
    const b = { ...toVideo(tweet({ id: "2", likeCount: 900 }))!, votes: 10 };
    expect(sortVideos([a, b], "trending", now, ALL).map((v) => v.id)).toEqual(["2", "1"]);
    expect(isVoterId("3f2a1c4e-1111-4a2b-9c3d-123456789abc")).toBe(true);
    expect(isVoterId("nope")).toBe(false);
  });

  it("never writes votes when upserting, and reads them back", () => {
    const v = toVideo(tweet())!;
    expect("vote_count" in toRow(v)).toBe(false);
    expect(fromRow({ ...toRow(v), vote_count: 7 }).votes).toBe(7);
  });

  it("round-trips through a database row", () => {
    const v = toVideo(tweet()) as Video;
    expect(fromRow(toRow(v))).toEqual(v);
    expect(cleanText("hi https://t.co/x1")).toBe("hi");
  });
});

describe("coins and credit guard", () => {
  it("bills GetXAPI a flat 100 credits ($0.001) per call", () => {
    expect(CALL_CREDITS).toBe(100);
  });
  it("defaults: near real-time refreshes, 100 free searches, coin prices", () => {
    expect(DEFAULT_LIMITS.ranges.live.refreshMin).toBe(10);
    for (const r of Object.values(DEFAULT_LIMITS.ranges))
      expect(r.refreshMin).toBeLessThanOrEqual(180);
    expect(DEFAULT_LIMITS.searchCost).toBe(1);
    expect(DEFAULT_LIMITS.refreshCost).toBe(2);
    expect(DEFAULT_LIMITS.freeSearchesPerDay).toBe(100);
    expect(DEFAULT_LIMITS.dailyCreditCap).toBe(200_000);
    expect(DEFAULT_LIMITS.packs.map((p) => [p.coins, p.cents])).toEqual([
      [50, 99],
      [300, 499],
      [800, 1199],
      [2000, 2499],
    ]);
    expect(findPack(DEFAULT_LIMITS.packs, "large")?.coins).toBe(300);
    expect(findPack(DEFAULT_LIMITS.packs, "free")).toBeNull();
  });
  it("reads admin limits safely", () => {
    expect(parseLimits(null)).toEqual(DEFAULT_LIMITS);
    expect(parseLimits({ bogus: 1 })).toEqual(DEFAULT_LIMITS);
    // Three free refreshes a day unless the admin changes it; kept within 0–100.
    expect(DEFAULT_LIMITS.freeRefreshesPerDay).toBe(3);
    expect(parseLimits({ freeRefreshesPerDay: 0 }).freeRefreshesPerDay).toBe(0);
    expect(parseLimits({ freeRefreshesPerDay: 999 }).freeRefreshesPerDay).toBe(100);
    const l = parseLimits({
      dailyCreditCap: "500000",
      freeSearchesPerDay: -5,
      searchCost: 0,
      refreshCost: 9999,
      paused: true,
      ranges: { live: { refreshMin: 1, pages: 50 }, "7d": { minFaves: 2000 } },
      packs: [
        { id: "Big", coins: 1000, cents: 10 },
        { id: "big", coins: 5, cents: 500 },
        { id: "bad id!", coins: 1, cents: 99 },
      ],
    });
    expect(l.dailyCreditCap).toBe(500_000);
    expect(l.freeSearchesPerDay).toBe(0);
    expect(l.searchCost).toBe(0);
    expect(l.refreshCost).toBe(1000);
    expect(l.paused).toBe(true);
    expect(l.ranges.live).toEqual({ refreshMin: 5, pages: 10, minFaves: 300 });
    expect(l.ranges["7d"].minFaves).toBe(2000);
    expect(l.ranges["24h"]).toEqual(DEFAULT_LIMITS.ranges["24h"]);
    // Duplicate and malformed ids dropped; Stripe's $0.50 minimum enforced.
    expect(l.packs).toEqual([{ id: "big", coins: 1000, cents: 50 }]);
    expect(parseLimits({ packs: [] }).packs).toEqual(DEFAULT_LIMITS.packs);
  });
  it("uses the admin's like threshold in the trending query", () => {
    expect(trendingQuery("live", 1_700_000_000_000, 42)).toContain("min_faves:42 ");
  });
  it("only sends buyers back to known sites", () => {
    expect(isAllowedOrigin("https://twitpic.lovable.app")).toBe(true);
    expect(isAllowedOrigin("https://xvideo.it.com")).toBe(true);
    expect(isAllowedOrigin("https://evilxvideo.it.com")).toBe(false);
    expect(isAllowedOrigin("http://localhost:5173")).toBe(true);
    expect(isAllowedOrigin("https://evil.com")).toBe(false);
    expect(isAllowedOrigin("https://lovable.app.evil.com")).toBe(false);
    expect(isAllowedOrigin("http://twitpic.lovable.app")).toBe(false);
    expect(isAllowedOrigin("https://twitpic.com", ["https://twitpic.com"])).toBe(true);
    expect(isAllowedOrigin(null)).toBe(false);
  });
  it("recognises Stripe Checkout session ids", () => {
    expect(isCheckoutSessionId("cs_test_a1B2c3D4e5F6g7")).toBe(true);
    expect(isCheckoutSessionId("cs_live_a1B2c3D4e5F6g7")).toBe(true);
    expect(isCheckoutSessionId("cs_test_../../x")).toBe(false);
    expect(isCheckoutSessionId(42)).toBe(false);
  });
});

describe("admin account", () => {
  it("requires a 10+ character password and a 4-8 digit PIN", () => {
    expect(passwordProblem("short")).not.toBeNull();
    expect(passwordProblem("long enough pass")).toBeNull();
    expect(pinProblem("123")).not.toBeNull();
    expect(pinProblem("12a4")).not.toBeNull();
    expect(pinProblem("123456")).toBeNull();
    expect(pinProblem(1234)).not.toBeNull();
  });
  it("hashes with a salt and verifies", async () => {
    const h = await hashSecret("correct horse", 1000);
    expect(h).toMatch(/^pbkdf2\$1000\$/);
    expect(h).not.toBe(await hashSecret("correct horse", 1000));
    expect(await verifySecret("correct horse", h)).toBe(true);
    expect(await verifySecret("wrong horse", h)).toBe(false);
    expect(await verifySecret("x", "garbage")).toBe(false);
  });
  it("makes unguessable session tokens and stores only their hash", async () => {
    const a = await newSessionToken();
    const b = await newSessionToken();
    expect(a.token).not.toBe(b.token);
    expect(a.token.length).toBeGreaterThanOrEqual(40);
    expect(a.hash).toBe(await tokenHash(a.token));
    expect(a.hash).not.toContain(a.token);
  });

  describe("feed curation", () => {
    const now = Date.parse("2024-12-10T12:00:00Z");
    const vid = (
      id: string,
      o: {
        media?: string;
        ms?: number;
        w?: number;
        h?: number;
        likes?: number;
        handle?: string;
        text?: string;
      } = {},
    ) => {
      const v = toVideo(tweet({ id, likeCount: o.likes ?? 1000 }))!;
      return {
        ...v,
        text: o.text ?? v.text,
        author: { ...v.author, handle: o.handle ?? `user${id}` },
        video: {
          ...v.video,
          url: `https://video.twimg.com/amplify_video/${o.media ?? "9" + id}/vid/avc1/720x1280/a.mp4`,
          durationMs: o.ms ?? 10_000 + Number(id),
          width: o.w ?? 720,
          height: o.h ?? 1280,
        },
      };
    };

    it("reads the media id from the MP4 URL", () => {
      expect(mediaId("https://video.twimg.com/ext_tw_video/123/pu/vid/a.mp4")).toBe("123");
      expect(mediaId("https://example.com/a.mp4")).toBeNull();
    });

    it("keeps one copy of a re-shared or re-uploaded video, the most engaging one", () => {
      const original = vid("1", { media: "77", likes: 5000 });
      const reshare = vid("2", { media: "77", likes: 9000 });
      const reupload = vid("3", { ms: 174_098, w: 1280, h: 720 });
      const reupload2 = vid("4", { ms: 174_098, w: 1920, h: 1080 });
      const otherShape = vid("5", { ms: 174_098, w: 720, h: 720 });
      const short = [vid("6", { ms: 1500 }), vid("7", { ms: 1500 })];
      expect(
        dedupeVideos([original, reshare, reupload, reupload2, otherShape, ...short]).map(
          (v) => v.id,
        ),
      ).toEqual(["1", "3", "5", "6", "7"]);
      expect(sortVideos([original, reshare], "likes", now).map((v) => v.id)).toEqual(["2"]);
      expect(sortVideos([original, reshare], "likes", now, ALL)).toHaveLength(2);
    });

    it("drops re-uploads whose poster looks the same, even with a new media id and length", () => {
      const a = { ...vid("1", { ms: 46_368 }), posterHash: "f0f0f0f0f0f0f0f0" };
      const b = { ...vid("2", { ms: 46_371 }), posterHash: "f0f0f0f0f0f0f0f1" }; // 1 bit off
      const c = { ...vid("3", { ms: 46_400 }), posterHash: "0f0f0f0f0f0f0f0f" }; // different picture
      const wide = { ...vid("4", { w: 1280, h: 720 }), posterHash: "f0f0f0f0f0f0f0f0" }; // other shape
      expect(dedupeVideos([a, b, c, wide]).map((v) => v.id)).toEqual(["1", "3", "4"]);
    });

    it("drops a zoomed-in re-edit when a crop matches at 95% or better", () => {
      // Whole picture, then the 80% and 64% centre crops.
      const a = {
        ...vid("1", { ms: 30_163 }),
        posterHash: "f0f0f0f0f0f0f0f0:0123456789abcdef:aaaaaaaaaaaaaaaa",
      };
      // Its whole picture is the first one's 80% crop, 2 bits off.
      const zoomed = {
        ...vid("2", { ms: 2_366 }),
        posterHash: "0123456789abcdee:1111111111111111:",
      };
      // 4 bits off a crop: under 95%, so a different video.
      const near = { ...vid("3", { ms: 9_000 }), posterHash: "0123456789abc000:2222222222222222:" };
      // A screen recording a little wider than the original, same picture.
      const wider = {
        ...vid("4", { ms: 31_000, w: 2000, h: 1000 }),
        posterHash: "f0f0f0f0f0f0f0f1",
      };
      const tall = vid("5", { ms: 31_000, w: 1000, h: 2000 });
      expect(
        dedupeVideos([
          { ...a, video: { ...a.video, width: 1600, height: 900 } },
          zoomed,
          near,
          wider,
          { ...tall, posterHash: "f0f0f0f0f0f0f0f0" },
        ]).map((v) => v.id),
      ).toEqual(["1", "3", "5"]);
    });

    it("hashes the whole poster and its centre crops", () => {
      const w = 36;
      const h = 64;
      const ramp = Array.from({ length: w * h }, (_, i) => 255 - ((i % w) * 255) / w);
      expect(posterHashes(ramp, w, h)).toBe("ffffffffffffffff:ffffffffffffffff:ffffffffffffffff");
      expect(posterHashes(new Array(w * h).fill(0), w, h)).toBe("::");
      expect(needsPosterHash(null)).toBe(true);
      expect(needsPosterHash("f0f0f0f0f0f0f0f0")).toBe(true);
      expect(needsPosterHash("")).toBe(true);
      expect(needsPosterHash("::")).toBe(false);
    });

    it("hashes a poster by brightness steps and skips flat frames", () => {
      const w = 36;
      const h = 64;
      const ramp = Array.from({ length: w * h }, (_, i) => 255 - ((i % w) * 255) / w);
      expect(dHash(ramp, w, h)).toBe("ffffffffffffffff");
      expect(dHash(new Array(w * h).fill(0), w, h)).toBe("");
      expect(tinyPoster("https://pbs.twimg.com/amplify_video_thumb/1/img/a.jpg")).toBe(
        "https://pbs.twimg.com/amplify_video_thumb/1/img/a?format=jpg&name=tiny",
      );
      expect(tinyPoster("https://example.com/a.jpg")).toBeNull();
    });

    it("spreads accounts and hashtags out like X's diversity discount", () => {
      expect(discount(0, 0.5, 0.25)).toBe(1);
      expect(discount(1, 0.5, 0.25)).toBe(0.625);
      const feed = { ...DEFAULT_FEED, maxPerAuthor: 0, maxPerTopic: 0 };
      const a1 = vid("1", { handle: "fan", likes: 3000 });
      const a2 = vid("2", { handle: "fan", likes: 2900 });
      const b = vid("3", { handle: "other", likes: 2000 });
      expect(sortVideos([a1, a2, b], "trending", now, feed).map((v) => v.id)).toEqual([
        "1",
        "3",
        "2",
      ]);
      const t1 = vid("4", { text: "wow #Show", likes: 3000 });
      const t2 = vid("5", { text: "omg #show", likes: 2900 });
      const t3 = vid("6", { text: "news", likes: 2200 });
      expect(sortVideos([t1, t2, t3], "trending", now, feed).map((v) => v.id)).toEqual([
        "4",
        "6",
        "5",
      ]);
      const capped = sortVideos([a1, a2, b], "likes", now, { ...DEFAULT_FEED, maxPerAuthor: 1 });
      expect(capped.map((v) => v.id)).toEqual(["1", "3"]);
    });

    it("caps how many videos one hashtag gets in a ranking", () => {
      const clips = ["1", "2", "3", "4", "5"].map((id, i) =>
        vid(id, { handle: `fan${id}`, text: `clip ${id} #JeoLee`, likes: 5000 - i * 100 }),
      );
      const other = vid("9", { handle: "news", text: "news", likes: 100 });
      const feed = { ...ALL, maxPerTopic: 3 };
      expect(sortVideos([...clips, other], "likes", now, feed).map((v) => v.id)).toEqual([
        "1",
        "2",
        "3",
        "9",
      ]);
      expect(parseFeed({ maxPerTopic: 500 }).maxPerTopic).toBe(100);
      expect(parseFeed({}).maxPerTopic).toBe(3);
    });

    it("merges X's default and sensitive search results, taking turns", () => {
      const a = [vid("1", { likes: 10 }), vid("2", { likes: 5 })];
      const b = [vid("3", { likes: 900 }), vid("1", { likes: 10 }), vid("4", { likes: 1 })];
      expect(interleave(a, b).map((v) => v.id)).toEqual(["3", "1", "2", "4"]);
      expect(interleave(a, []).map((v) => v.id)).toEqual(["1", "2"]);
    });

    it("filters blocked words, accounts and lengths, and keeps them out of searches", () => {
      const feed = parseFeed({
        blockedWords: "Spoiler\n#jeolee, two words, bad:op, x".split("\n").join("\n"),
        blockedHandles: ["@SpamBot", "not a handle"],
        minDurationSec: 5,
      });
      expect(feed.blockedWords).toEqual(["spoiler", "#jeolee", "two words", "x"]);
      expect(feed.blockedHandles).toEqual(["spambot"]);
      expect(exclusions(feed)).toBe(' -spoiler -#jeolee -"two words" -x -from:spambot');
      expect(trendingQuery("24h", 1_700_000_000_000, 10, feed)).toContain("-from:spambot");
      expect(searchQuery("cats", feed)).toContain(' -"two words"');
      const kept = sortVideos(
        [
          vid("1", { text: "big SPOILER" }),
          vid("2", { handle: "SpamBot" }),
          vid("3", { ms: 3000 }),
          vid("4"),
        ],
        "latest",
        now,
        feed,
      );
      expect(kept.map((v) => v.id)).toEqual(["4"]);
    });

    it("clamps feed settings", () => {
      const f = parseFeed({
        gravity: 9,
        authorDecay: -1,
        weights: { likes: "2.5", views: "x" },
        maxPerAuthor: 500,
      });
      expect(f.gravity).toBe(3);
      expect(f.authorDecay).toBe(0);
      expect(f.weights.likes).toBe(2.5);
      expect(f.weights.views).toBe(DEFAULT_FEED.weights.views);
      expect(f.maxPerAuthor).toBe(100);
      expect(parseLimits({}).feed).toEqual(DEFAULT_FEED);
    });
  });

  it("asks X for safe, sensitive-only or all videos", () => {
    expect(parseSafety(null)).toBe("safe");
    expect(parseSafety("1")).toBe("safe");
    expect(parseSafety("0")).toBe("all");
    expect(parseSafety(false)).toBe("all");
    expect(parseSafety("only")).toBe("only");
    expect(trendingQuery("live", 1_700_000_000_000, 300, DEFAULT_FEED, true)).toContain(
      "since_time:1699978400 -filter:safe",
    );
    expect(searchQuery("cats", DEFAULT_FEED, "only")).toMatch(/ -filter:safe$/);
    expect(searchQuery("cats", DEFAULT_FEED, "all")).not.toContain("filter:safe");
    // Rows never write the flag themselves, so a later safe pull can't clear a sensitive mark.
    const v = { ...toVideo(tweet())!, sensitive: true };
    expect("sensitive" in toRow(v)).toBe(false);
    expect(fromRow({ ...toRow(v), sensitive: true }).sensitive).toBe(true);
  });
});

/** Every video shown: no dedupe, diversity or caps, for tests about plain ordering. */
const ALL = {
  ...DEFAULT_FEED,
  dedupe: false,
  authorDecay: 1,
  topicDecay: 1,
  maxPerAuthor: 0,
  maxPerTopic: 0,
};

describe("trendNames", () => {
  it("keeps names in rank order, drops duplicates, blanks and long ones", () => {
    expect(
      trendNames([
        { trend: { name: "#WWE", rank: 2, target: { query: "#WWE" } } },
        { trend: { name: "Lakers", rank: 1 } },
        { trend: { name: "lakers", rank: 3 } },
        { trend: { name: "" } },
        { trend: { name: "x".repeat(41), rank: 4 } },
        { trend: { name: "Taylor Swift", rank: 5 } },
      ]),
    ).toEqual(["Lakers", "#WWE", "Taylor Swift"]);
    expect(trendNames([])).toEqual([]);
  });

  it("splits 18+ adult videos from other sensitive ones", () => {
    expect(parseAdult("only")).toBe("only");
    expect(parseAdult("show")).toBe("show");
    expect(parseAdult(undefined)).toBe("hide");
    expect(parseAdult("yes")).toBe("hide");

    expect(contentPlan("safe", "hide")).toEqual({ pull: "safe", where: "sensitive=eq.false" });
    expect(contentPlan("safe", "show").pull).toBe("all");
    expect(contentPlan("all", "only")).toEqual({
      pull: "only",
      where: "sensitive=eq.true&adult=eq.true",
    });
    expect(contentPlan("only", "hide").where).toBe("sensitive=eq.true&adult=eq.false");

    const safe = { sensitive: false };
    const gore = { sensitive: true, adult: false };
    const porn = { sensitive: true, adult: true };
    const unchecked = { sensitive: true };
    const see = (s: "safe" | "all" | "only", a: "hide" | "show" | "only") =>
      [safe, gore, porn, unchecked].map((v) => allowedBy(v, s, a));
    expect(see("safe", "hide")).toEqual([true, false, false, false]);
    expect(see("all", "hide")).toEqual([true, true, false, false]);
    expect(see("safe", "show")).toEqual([true, false, true, false]);
    expect(see("all", "show")).toEqual([true, true, true, true]);
    expect(see("only", "hide")).toEqual([false, true, false, false]);
    expect(see("only", "show")).toEqual([false, true, true, true]);
    expect(see("all", "only")).toEqual([false, false, true, false]);

    expect(sizedPoster("https://pbs.twimg.com/amplify_video_thumb/1/img/abc.jpg", "small")).toBe(
      "https://pbs.twimg.com/amplify_video_thumb/1/img/abc?format=jpg&name=small",
    );
  });
});

describe("saved-video search (when X can't be reached)", () => {
  it("needs every word in the text, author name or handle", () => {
    expect(localSearchFilter("Busty  Blonde!")).toBe(
      "and=(or(text.ilike.*busty*,author_name.ilike.*busty*,author_handle.ilike.*busty*)," +
        "or(text.ilike.*blonde*,author_name.ilike.*blonde*,author_handle.ilike.*blonde*))",
    );
  });
  it("drops characters that would break the filter, and empty searches", () => {
    expect(localSearchFilter("a,b)(*.")).toBeNull();
    expect(localSearchFilter("é_x),(")).toBe(
      "and=(or(text.ilike.*é_x*,author_name.ilike.*é_x*,author_handle.ilike.*é_x*))",
    );
  });
});

describe("share links", () => {
  it("finds the ids a cut-off code could have come from", () => {
    // "2xlWZb7" decodes to 144157215877; the full code was 4 characters longer.
    const ranges = truncatedIdRanges("144157215877");
    const id = 2130115458632237471n;
    expect(ranges.some(([lo, hi]) => BigInt(lo) <= id && id <= BigInt(hi))).toBe(true);
    for (const [lo, hi] of ranges) {
      expect(lo).toHaveLength(19);
      expect(hi).toHaveLength(19);
    }
    expect(truncatedIdRanges("2130115458632237471")).toEqual([]);
    expect(truncatedIdRanges("abc")).toEqual([]);
  });

  it("builds a video from an FxTwitter status", () => {
    const body = {
      tweet: {
        id: "2130115458632237471",
        url: "https://x.com/someone/status/2130115458632237471",
        text: "hello",
        author: {
          screen_name: "someone",
          name: "Some One",
          avatar_url: "https://pbs.twimg.com/a.jpg",
        },
        created_timestamp: 1765000000,
        likes: 10,
        retweets: 2,
        replies: 1,
        views: 500,
        bookmarks: 3,
        lang: "en",
        possibly_sensitive: true,
        media: {
          videos: [
            {
              url: "https://video.twimg.com/v.mp4",
              thumbnail_url: "https://pbs.twimg.com/t.jpg",
              width: 720,
              height: 1280,
              duration: 12.5,
            },
          ],
        },
      },
    };
    const v = fxStatusToVideo(body);
    expect(v?.id).toBe("2130115458632237471");
    expect(v?.author.handle).toBe("someone");
    expect(v?.sensitive).toBe(true);
    expect(v?.stats.likes).toBe(10);
    expect(v?.video.url).toContain("video.twimg.com");
    expect(v?.createdAt).toBe(new Date(1765000000 * 1000).toISOString());
    expect(fxStatusToVideo({ tweet: { ...body.tweet, media: {} } })).toBeNull();
    expect(fxStatusToVideo({})).toBeNull();
  });
});

describe("search autocomplete", () => {
  it("reads Google's answer", () => {
    expect(parseGoogleSuggest(["bus", ["busty", "bus times", 3, ""]])).toEqual([
      "busty",
      "bus times",
    ]);
    expect(parseGoogleSuggest({})).toEqual([]);
  });
  it("reads past searches from cache keys", () => {
    expect(searchesFromKeys(["search:busty|sensitive", "search:bus driver", "trends"])).toEqual([
      "busty",
      "bus driver",
    ]);
  });
  it("puts xvideo searches first, drops repeats and the typed text", () => {
    expect(mergeSuggestions("bus", ["busty", "bus"], ["Busty", "bus times", "bus 12"], 3)).toEqual([
      "busty",
      "bus times",
      "bus 12",
    ]);
    expect(suggestInput("  hello   world ")).toBe("hello world");
    expect(suggestInput("   ")).toBeNull();
  });
});

describe("people filter", () => {
  it("reads the classifier's answer", () => {
    expect(parsePeopleAnswer('{"people":"female"}')).toBe("female");
    expect(parsePeopleAnswer('{"people":"Male"}')).toBe("male");
    expect(parsePeopleAnswer("mixed")).toBe("mixed");
    expect(parsePeopleAnswer('{"people":"cat"}')).toBeNull();
    expect(parsePeopleAnswer(undefined)).toBeNull();
  });
  it("accepts only women or men as a filter", () => {
    expect(parsePeopleFilter("female")).toBe("female");
    expect(parsePeopleFilter("male")).toBe("male");
    expect(parsePeopleFilter("mixed")).toBe("all");
    expect(parsePeopleFilter(null)).toBe("all");
  });
  it("prices the unlock in the limits, editable by the admin", () => {
    expect(parseLimits({}).peopleFilterCost).toBe(1000);
    expect(parseLimits({ peopleFilterCost: 2500 }).peopleFilterCost).toBe(2500);
  });
});

describe("search relevance", () => {
  const vid = (text: string, likes = 0, name = "Someone", handle = "someone") => ({
    text,
    author: { name, handle },
    likes,
  });
  it("ranks by how well the words match, not by likes", () => {
    const list = [
      vid("random clip with lots of likes", 1_000_000),
      vid("my cat does a backflip", 5),
      vid("cat video", 10),
      vid("a backflip", 50_000),
    ];
    const ranked = rankByRelevance(list, "cat backflip").map((v) => v.text);
    expect(ranked[0]).toBe("my cat does a backflip");
    expect(ranked.at(-1)).toBe("random clip with lots of likes");
  });
  it("prefers whole words, then the author, and keeps ties in order", () => {
    expect(relevanceScore(vid("sexy back"), "sexy")).toBeGreaterThan(
      relevanceScore(vid("sexyyy"), "sexy"),
    );
    expect(relevanceScore(vid("hello", 0, "Sexy Name"), "sexy")).toBeGreaterThan(0);
    expect(relevanceScore(vid("nothing here"), "sexy")).toBe(0);
    expect(relevanceScore(vid("see https://t.co/sexy"), "sexy")).toBe(0);
    const ties = [vid("a"), vid("b")];
    expect(rankByRelevance(ties, "zzz").map((v) => v.text)).toEqual(["a", "b"]);
  });
});

describe("search result sorting", () => {
  it("re-sorts a copy and keeps relevance order by default", () => {
    const mk = (id: string, likes: number, views: number, createdAt: string) =>
      ({ id, stats: { likes, views }, createdAt }) as unknown as Video;
    const list = [
      mk("a", 1, 30, "2026-01-01"),
      mk("b", 9, 10, "2026-03-01"),
      mk("c", 5, 20, "2026-02-01"),
    ];
    expect(sortSearchResults(list, "relevant")).toBe(list);
    expect(sortSearchResults(list, "likes").map((v) => v.id)).toEqual(["b", "c", "a"]);
    expect(sortSearchResults(list, "views").map((v) => v.id)).toEqual(["a", "c", "b"]);
    expect(sortSearchResults(list, "newest").map((v) => v.id)).toEqual(["b", "c", "a"]);
    expect(list.map((v) => v.id)).toEqual(["a", "b", "c"]);
  });
});

describe("search relevance filter", () => {
  it("drops results that don't contain the search", () => {
    const vid = (text: string, handle = "someone") => ({ text, author: { name: "A", handle } });
    const out = relevantOnly(
      [
        vid("busty edit"),
        vid("whole bussy into it"),
        vid("lucia was killin that"),
        vid("hi", "BustyTheAmazon"),
      ],
      "busty",
    ).map((v) => v.text);
    expect(out).toEqual(["busty edit", "hi"]);
    expect(relevantOnly([vid("sloppy kiss")], "sloppy blowjob")).toHaveLength(0);
    expect(relevantOnly([vid("so sloppy, best blowjobs")], "sloppy blowjob")).toHaveLength(1);
    expect(relevantOnly([vid("a b c")], "a1 b1 c1 d1")).toHaveLength(0);
    expect(relevantOnly([vid("aa bb cc")], "aa bb cc dd")).toHaveLength(1);
    expect(relevantOnly([vid("random")], "sloppy blowjob")).toHaveLength(0);
    expect(relevantOnly([vid("random")], "🔥")).toHaveLength(1);
  });
  it("defaults to ten pages, admin-editable from 1 to 10", () => {
    expect(parseLimits({}).searchPages).toBe(10);
    expect(parseLimits({ searchPages: 4 }).searchPages).toBe(4);
    expect(parseLimits({ searchPages: 50 }).searchPages).toBe(10);
  });
});

describe("looksRemoved", () => {
  it("drops X's takedown card and posters nobody could read", () => {
    expect(looksRemoved({ poster_hash: "a:b:c", visual_tags: ["removed-notice"] })).toBe(true);
    expect(looksRemoved({ poster_hash: "::", visual_tags: [] })).toBe(true);
  });
  it("keeps videos still waiting for a look, or with a readable poster", () => {
    expect(looksRemoved({ poster_hash: "::", visual_tags: null })).toBe(false);
    expect(looksRemoved({ poster_hash: "::", visual_tags: ["sports"] })).toBe(false);
    expect(looksRemoved({ poster_hash: "a:b:c", visual_tags: [] })).toBe(false);
  });
});

describe("notReallyAdult", () => {
  it("drops 18+ from a drawing with no person or skin unless it scores very high", () => {
    expect(notReallyAdult("none", ["cartoon", "text-on-screen"], 0.564)).toBe(true);
    expect(notReallyAdult("none", ["cartoon"], 0.9)).toBe(false);
  });
  it("asks more of a stage, studio or sport setting without bare skin", () => {
    expect(notReallyAdult("mixed", ["stage", "dancing", "solo"], 0.57)).toBe(true);
    expect(notReallyAdult("male", ["studio", "talking"], 0.68)).toBe(true);
    expect(notReallyAdult("mixed", ["stage", "dancing"], 0.75)).toBe(false);
    expect(notReallyAdult("female", ["stage", "lingerie"], 0.55)).toBe(false);
    expect(notReallyAdult("female", ["bedroom", "posing"], 0.57)).toBe(false);
  });
  it("keeps pictures with a person, bare skin, or not looked at yet", () => {
    expect(notReallyAdult("female", ["posing"], 0.55)).toBe(false);
    expect(notReallyAdult("none", ["cartoon", "nude"], 0.55)).toBe(false);
    expect(notReallyAdult(null, null, 0.55)).toBe(false);
    expect(notReallyAdult("none", null, 0.55)).toBe(false);
  });
});

describe("posterReplaced", () => {
  const was = "7587075d334f4f3e:4585475cbbab4ece:29c68f1efb619b8f|2400";
  it("spots a poster swapped for X's takedown card", () => {
    expect(posterReplaced(was, "::")).toBe(true);
    expect(posterReplaced(was, "::|ff00")).toBe(true);
    expect(posterReplaced(was, "8a78f8a2ccb0b0c1:0000:0000|00")).toBe(true);
  });
  it("keeps the same picture, re-encoded or unchanged", () => {
    expect(posterReplaced(was, was)).toBe(false);
    expect(posterReplaced(was, "7587075d334f4f3f:4585475cbbab4ece:29c68f1efb619b8f|2400")).toBe(
      false,
    );
  });
  it("leaves posters that were flat or unhashed when stored as they were judged", () => {
    expect(posterReplaced("::", "::")).toBe(false);
    expect(posterReplaced(null, "::")).toBe(false);
    expect(posterReplaced(was, "")).toBe(false);
  });
});

describe("topic filters", () => {
  it("reads only hide and only from the request", () => {
    const p = new URLSearchParams("memes=hide&violence=bogus");
    expect(parseTopics(p)).toEqual({ memes: "hide" });
  });
  it("builds the database filter", () => {
    expect(topicWhere({})).toBe("");
    expect(topicWhere({ memes: "only" })).toBe("visual_tags=ov.{meme}");
    expect(topicWhere({ memes: "hide", violence: "hide" })).toBe(
      "and=(or(visual_tags.is.null,visual_tags.not.cs.{meme}),or(visual_tags.is.null,visual_tags.not.cs.{violence}))",
    );
  });
});

describe("topic prices", () => {
  it("makes violence free by default and keeps memes paid", () => {
    expect(topicCost(DEFAULT_LIMITS, "violence")).toBe(0);
    expect(topicCost(DEFAULT_LIMITS, "memes")).toBe(300);
  });
});

describe("same event, other angle", () => {
  // A picture whose pixels are all one colour, as RGBA.
  const flat = (r: number, g: number, b: number, n = 64) =>
    Array.from({ length: n }, () => [r, g, b, 255]).flat();
  const hash = (rgba: number[]) =>
    `0123456789abcdef::|${colorSignature(rgba, 8, rgba.length / 32)}`;
  const purple = hash([...flat(150, 80, 220, 48), ...flat(240, 230, 250, 16)]);
  const purple2 = hash([...flat(140, 90, 210, 44), ...flat(250, 240, 250, 20)]);
  const street = hash([...flat(120, 110, 100, 40), ...flat(40, 120, 60, 24)]);
  const at = (h: number) => new Date(Date.UTC(2026, 11, 10, h)).toISOString();

  it("needs a colour signature to be redone", () => {
    expect(needsPosterHash("a:b:c")).toBe(true);
    expect(needsPosterHash(purple)).toBe(false);
    expect(needsPosterHash("::")).toBe(false);
    expect(colorOf(purple)?.length).toBe(64);
  });
  it("groups clips of one moment posted close together", () => {
    const tags = ["dancing", "dress", "group"];
    expect(
      sameEvent(
        { posterHash: purple, createdAt: at(10), tags, people: "mixed" },
        { posterHash: purple2, createdAt: at(11), tags: ["dancing", "dress"], people: "mixed" },
      ),
    ).toBe(true);
  });
  it("keeps apart other colours, other days, other people or other scenes", () => {
    const a = { posterHash: purple, createdAt: at(10), tags: ["dancing", "dress"] };
    expect(sameEvent(a, { posterHash: street, createdAt: at(10), tags: a.tags })).toBe(false);
    expect(sameEvent(a, { ...a, posterHash: purple2, createdAt: at(23) })).toBe(false);
    expect(sameEvent(a, { ...a, posterHash: purple2, tags: ["sports", "outdoors"] })).toBe(false);
    expect(
      sameEvent({ ...a, people: "female" }, { ...a, posterHash: purple2, people: "male" }),
    ).toBe(false);
  });

  // The same airport walk filmed by two fans: lit differently, described alike by the vision model.
  const hall = hash([...flat(150, 80, 220, 36), ...flat(60, 60, 70, 28)]);
  const scene = sceneWords(
    "airport terminal, man walking, black jacket, white cap, crowd, cameras",
  );
  const scene2 = sceneWords("Airport terminal: man walking in black jacket and white cap, cameras");

  it("turns a scene description into words to compare", () => {
    expect(scene).toEqual([
      "airport",
      "terminal",
      "man",
      "walking",
      "black",
      "jacket",
      "white",
      "cap",
      "crowd",
      "camera",
    ]);
    expect(sceneWords(42)).toEqual([]);
    expect(
      parseLookAnswer('{"people":"male","tags":["outdoors"],"scene":"Red car, rainy street"}'),
    ).toEqual({
      people: "male",
      tags: ["outdoors"],
      scene: ["red", "car", "rainy", "street"],
    });
    expect(splitTags(["sports", "s:stage", "s:red"])).toEqual({
      tags: ["sports"],
      scene: ["stage", "red"],
    });
    expect(lookFields(["s:stage"])).toEqual({ scene: ["stage"] });
    expect(lookFields(null)).toEqual({});
  });
  it("groups clips the vision model described alike even when their colours differ more", () => {
    const a = { posterHash: purple, createdAt: at(10), tags: ["indoors"] };
    const b = { posterHash: hall, createdAt: at(12), tags: ["crowd"] };
    expect(sameEvent(a, b)).toBe(false);
    expect(sameEvent({ ...a, scene }, { ...b, scene: scene2 })).toBe(true);
    // Described alike but nothing alike in colour, or a day apart: other moments.
    expect(sameEvent({ ...a, scene }, { ...b, posterHash: street, scene: scene2 })).toBe(false);
    expect(sameEvent({ ...a, scene }, { ...b, createdAt: at(30), scene: scene2 })).toBe(false);
    // Only a few words in common: not enough.
    expect(
      sameEvent({ ...a, scene }, { ...b, scene: sceneWords("airport, man, sunglasses, car") }),
    ).toBe(false);
  });
});

describe("link-preview play button", () => {
  it("draws a white triangle on a darkened disc in the middle, nothing at the edges", () => {
    const w = 200;
    const h = 100;
    const px = new Uint8Array(w * h * 4).fill(100);
    drawPlayButton(px, w, h);
    const at = (x: number, y: number) => px[(y * w + x) * 4]!;
    expect(at(101, 50)).toBe(255);
    expect(at(94, 42)).toBeLessThan(100);
    expect(at(5, 5)).toBe(100);
    expect(at(195, 95)).toBe(100);
  });
});

describe("couples filter", () => {
  it("hides the other pairings, keeps untagged videos, and is off for older apps", () => {
    expect(parsePairing(null)).toBe("all");
    expect(parsePairing("gay")).toBe("gay");
    expect(topicWhere({}, "all")).toBe("");
    expect(topicWhere({}, "straight")).toBe(
      "and=(or(visual_tags.is.null,visual_tags.not.ov.{pair-mm,pair-ff}),or(people.is.null,people.neq.male,and(or(adult.is.null,adult.is.false),or(visual_tags.is.null,visual_tags.not.ov.{couple,nude,topless},visual_tags.cs.{solo}))))",
    );
    expect(topicWhere({ memes: "hide" }, "lesbian")).toBe(
      "and=(or(visual_tags.is.null,visual_tags.not.cs.{meme}),or(visual_tags.is.null,visual_tags.not.ov.{pair-mf,pair-mm}),or(people.is.null,people.neq.male,and(or(adult.is.null,adult.is.false),or(visual_tags.is.null,visual_tags.not.ov.{couple,nude,topless},visual_tags.cs.{solo}))))",
    );
    // Gay viewers keep 18+ videos of men; only mixed and women-only pairings are hidden.
    expect(topicWhere({}, "gay")).toBe(
      "and=(or(visual_tags.is.null,visual_tags.not.ov.{pair-mf,pair-ff}))",
    );
  });
});

describe("ads & promos filter", () => {
  it("hides promo-tagged videos and is always free", () => {
    expect(topicWhere({ ads: "hide" })).toBe(
      "and=(or(visual_tags.is.null,visual_tags.not.cs.{promo}))",
    );
    expect(parseTopics(new URLSearchParams("ads=hide"))).toEqual({ ads: "hide" });
  });
});

describe("people named by a search", () => {
  const users = [
    { name: "Honey Cash", screen_name: "honeycashh", followers_count: 90000 },
    { name: "Sasha Colby", screen_name: "sashacolby", followers_count: 500000 },
    { name: "Honey_Official", screen_name: "RealSashaHoney", followers_count: 4000 },
  ];
  it("puts the account whose name and handle hold every word first, whatever its following", () => {
    expect(rankPeople(users, "Honey Sasha").map((u) => u.screen_name)).toEqual([
      "RealSashaHoney",
      "sashacolby",
      "honeycashh",
    ]);
    expect(namesSearch(users[2]!, "honey sasha")).toBe(true);
    expect(namesSearch(users[0]!, "honey sasha")).toBe(false);
  });
});

describe("GetXAPI", () => {
  it("builds requests with Bearer auth and no empty cursor", () => {
    const r = getxRequest(
      "/twitter/tweet/advanced_search",
      { q: "cats filter:videos", product: "Top", cursor: "" },
      "k",
    );
    expect(r.url.toString()).toBe(
      "https://api.getxapi.com/twitter/tweet/advanced_search?q=cats+filter%3Avideos&product=Top",
    );
    expect(r.headers).toEqual({ Authorization: "Bearer k" });
    expect(
      getxRequest("/twitter/user/tweets", { userName: "a", cursor: "c" }, "k").url.search,
    ).toBe("?userName=a&cursor=c");
  });
  it("reads GetXAPI tweets: video_url media and has_more paging", () => {
    const page = parseSearchPage({
      has_more: true,
      next_cursor: "n1",
      tweets: [
        {
          id: "123",
          text: "hi https://t.co/x1",
          createdAt: "Sun Jan 25 13:05:46 +0000 2026",
          likeCount: 5,
          viewCount: 50,
          author: { userName: "bob", name: "Bob", isBlueVerified: true },
          media: [
            {
              type: "video",
              url: "https://pbs.twimg.com/ext_tw_video_thumb/1/pu/img/a.jpg",
              video_url: "https://video.twimg.com/ext_tw_video/1/pu/vid/720x1280/a.mp4?tag=12",
            },
          ],
        },
      ],
    });
    expect(page.nextCursor).toBe("n1");
    expect(page.videos).toHaveLength(1);
    const v = page.videos[0]!;
    expect(v.video.url).toContain("video.twimg.com");
    expect(v.video.poster).toContain("pbs.twimg.com");
    expect(v.author.handle).toBe("bob");
    expect(v.stats.views).toBe(50);
  });
});

describe("GetXAPI retries", () => {
  it("waits as long as a 429 asks, within bounds", () => {
    expect(retryWaitMs(429, '{"error":"Please try again shortly.","retry_after":1}', 400)).toBe(
      1000,
    );
    expect(retryWaitMs(429, '{"retry_after":60}', 400)).toBe(5000);
    expect(retryWaitMs(429, "not json", 800)).toBe(800);
    expect(retryWaitMs(502, "", 400)).toBe(400);
  });
  it("doesn't retry errors that won't change", () => {
    expect(retryWaitMs(400, "", 400)).toBeNull();
    expect(retryWaitMs(401, "", 400)).toBeNull();
    expect(retryWaitMs(402, "", 400)).toBeNull();
  });
});

describe("daily harvest", () => {
  it("searches popular, safe, original native videos", () => {
    const q = harvestQuery("funny")!;
    expect(q).toContain("funny filter:native_video min_faves:300");
    expect(q).toContain("-filter:replies -filter:retweets filter:safe");
    expect(harvestQuery("Christmas Day")).toMatch(/^"Christmas Day" /);
    expect(harvestQuery('  "()" ')).toBeNull();
  });
  it("plans terms first, then accounts, without repeats", () => {
    const plan = harvestPlan(
      ["funny", "Funny", "Elon Musk"],
      ["NASA", "nasa", "bad handle!", "SpaceX"],
      1,
    );
    expect(plan).toEqual(["q:funny", "q:Elon Musk", "u:NASA"]);
  });
});

describe("creator profiles", () => {
  const info = (data: Record<string, unknown>) => ({ status: "success", msg: "success", data });
  it("reads a GetXAPI profile: bio, bigger picture, own link, followers", () => {
    const p = parseUserInfo(
      info({
        userName: "NASA",
        name: "NASA",
        description: "Explore the universe\nand beyond",
        profilePicture: "https://pbs.twimg.com/profile_images/1/a_normal.jpg",
        url: "https://t.co/abc",
        entities: { url: { urls: [{ expanded_url: "https://www.nasa.gov/" }] } },
        followers: 89000000,
        isBlueVerified: true,
      }),
      "nasa",
    )!;
    expect(p.handle).toBe("NASA");
    expect(p.bio).toBe("Explore the universe and beyond");
    expect(p.avatar).toBe("https://pbs.twimg.com/profile_images/1/a_400x400.jpg");
    expect(p.website).toBe("https://www.nasa.gov/");
    expect(p.followers).toBe(89000000);
    expect(p.verified).toBe(true);
  });
  it("drops X links, other accounts and gone accounts", () => {
    expect(parseUserInfo(info({ userName: "a", url: "https://x.com/a" }), "a")!.website).toBeNull();
    expect(parseUserInfo(info({ userName: "someoneelse" }), "a")).toBeNull();
    expect(parseUserInfo(info({ unavailable: true }), "a")).toBeNull();
    expect(parseUserInfo(null, "a")).toBeNull();
  });
  it("finds a creator's main topics", () => {
    const vids = [{ tags: ["animals", "selfie"] }, { tags: ["animals", "sports"] }, { tags: [] }];
    expect(creatorTopics(vids)).toEqual(["animals", "sports"]);
  });
});
