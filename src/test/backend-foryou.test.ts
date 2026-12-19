import { describe, expect, it } from "vitest";
import {
  eventDelta,
  keywords,
  matchScore,
  notRepeatsOf,
  parseLookAnswer,
  parseEvents,
  queryFeatures,
  kindAffinity,
  rankForYou,
  relatedCount,
  segmentAffinity,
  segmentOf,
  segmentWhere,
  engagementOf,
  tasteScale,
  spacedOutAuthors,
  spreadStories,
  tasteDeltas,
  videoFeatures,
  type Video,
  STORY_GAP,
} from "../../backend/twitpic-api/parse.ts";

const NOW = Date.parse("2026-12-08T12:00:00Z");
const vid = (id: string, handle: string, text: string, likes = 1000, hoursAgo = 5): Video => ({
  id,
  url: `https://x.com/${handle}/status/${id}`,
  text,
  author: { handle, name: handle, avatar: null, verified: false },
  video: {
    url: `https://video.twimg.com/${id}.mp4`,
    poster: null,
    durationMs: 10000,
    width: 720,
    height: 1280,
  },
  stats: { likes, retweets: 0, replies: 0, quotes: 0, views: 0, bookmarks: 0 },
  lang: "en",
  sensitive: false,
  votes: 0,
  createdAt: new Date(NOW - hoursAgo * 3600_000).toISOString(),
});

describe("events", () => {
  it("keeps valid events only", () => {
    const e = parseEvents([
      { kind: "like", id: "123" },
      { kind: "like" },
      { kind: "nope", id: "1" },
      { kind: "search", q: "  goals  " },
      { kind: "search" },
      { kind: "watch", id: "5", value: 99 },
    ]);
    expect(e.map((x) => x.kind)).toEqual(["like", "search", "watch"]);
    expect(e[1]!.q).toBe("goals");
    expect(e[2]!.value).toBe(20);
  });

  it("weighs signals", () => {
    const d = (kind: "watch" | "skip" | "like" | "share", value: number | null = null) =>
      eventDelta({ kind, id: "1", value, q: null });
    expect(d("share")).toBeGreaterThan(d("like"));
    expect(d("watch", 2)).toBeGreaterThan(d("watch", 1));
    expect(d("watch", 0.2)).toBe(0);
    expect(d("skip")).toBeLessThan(0);
  });
});

describe("features", () => {
  it("extracts author, hashtags and keywords", () => {
    const f = videoFeatures({
      text: "Insane goal from Messi! #football #messi https://t.co/x",
      author: { handle: "ESPN" },
    });
    expect(f).toContain("a:espn");
    expect(f).toContain("h:football");
    expect(f).toContain("k:insane");
    expect(f).toContain("k:messi");
    expect(f).not.toContain("k:from");
    expect(keywords("the video that https://t.co/abc")).toEqual([]);
    expect(queryFeatures("@NBA dunks")).toEqual(["a:nba", "k:dunks"]);
  });

  it("sums deltas per feature", () => {
    const m = tasteDeltas(
      [
        { kind: "like", id: "1", value: null, q: null },
        { kind: "like", id: "1", value: null, q: null },
      ],
      () => ["a:x", "h:y"],
    );
    expect(m.get("a:x")).toBe(6);
    expect(m.get("h:y")).toBeCloseTo(3.6);
  });
});

describe("rankForYou", () => {
  it("ranks by popularity without a taste", () => {
    const out = rankForYou([vid("1", "a", "x", 10), vid("2", "b", "y", 100000)], new Map(), {
      nowMs: NOW,
      limit: 2,
    });
    expect(out.map((v) => v.id)).toEqual(["2", "1"]);
  });

  it("lifts matching videos and repeats an author on a page only when nothing else is left", () => {
    const vids = [
      vid("1", "cats", "cat #cats", 500),
      vid("2", "cats", "cat #cats", 400),
      vid("3", "kitty", "cat #cats", 300),
      vid("4", "news", "politics", 50000),
    ];
    const taste = new Map([
      ["a:cats", 20],
      ["h:cats", 10],
    ]);
    const out = rankForYou(vids, taste, { nowMs: NOW, limit: 4, explore: 0, random: () => 1 });
    expect(out[0]!.author.handle).toBe("cats");
    expect(out.slice(0, 3).filter((v) => v.author.handle === "cats")).toHaveLength(1);
    expect(out.map((v) => v.id)).toContain("3");
    // The feed never ends early: the author's second video fills the last slot.
    expect(out[3]!.author.handle).toBe("cats");
    expect(matchScore(["a:cats"], taste)).toBeGreaterThan(2.5);
    expect(matchScore(["a:cats"], new Map([["a:cats", -50]]))).toBe(0.25);
  });

  it("keeps unrelated videos out while related ones remain, and disliked ones until the very end", () => {
    const vids = [
      vid("1", "cats", "kitten", 500),
      vid("2", "kitty", "kitten", 400),
      vid("3", "news", "politics", 90000),
      vid("4", "spam", "boring", 90000),
    ];
    const taste = new Map([
      ["k:kitten", 30],
      ["a:spam", -20],
    ]);
    const top2 = rankForYou(vids, taste, { nowMs: NOW, limit: 2, random: () => 1 });
    expect(top2.map((v) => v.id).sort()).toEqual(["1", "2"]);
    const all = rankForYou(vids, taste, { nowMs: NOW, limit: 4, random: () => 1 });
    expect(all.map((v) => v.id)).toHaveLength(4);
    expect(all[3]!.id).toBe("4");
  });

  it("puts blocked authors last, only when nothing else is left", () => {
    const out = rankForYou([vid("1", "a", "x"), vid("2", "b", "y")], new Map(), {
      nowMs: NOW,
      limit: 2,
      blocked: new Set(["a"]),
    });
    expect(out.map((v) => v.id)).toEqual(["2", "1"]);
  });

  it("gives exploration slots to unmatched popular videos", () => {
    const vids = [
      vid("1", "cats", "cat", 500),
      vid("2", "cats2", "cat", 400),
      vid("3", "news", "x", 50000),
    ];
    const taste = new Map([
      ["a:cats", 20],
      ["a:cats2", 20],
    ]);
    const out = rankForYou(vids, taste, { nowMs: NOW, limit: 3, explore: 1, random: () => 0 });
    expect(out[0]!.id).toBe("3");
  });
});

describe("kind of video as taste", () => {
  it("adds the kind and who it shows", () => {
    const f = videoFeatures({
      text: "x",
      author: { handle: "a" },
      sensitive: true,
      adult: true,
      people: "female",
    });
    expect(f).toContain("c:adult");
    expect(
      videoFeatures({ text: "x", author: { handle: "a" }, sensitive: false, suggestive: true }),
    ).toEqual(expect.arrayContaining(["c:general", "c:suggestive"]));
    expect(f).toContain("p:female");
    expect(videoFeatures({ text: "x", author: { handle: "a" }, sensitive: false })).toContain(
      "c:general",
    );
  });

  it("learns the kind from likes, and skips barely count against it", () => {
    const like = tasteDeltas([{ kind: "like", id: "1", value: null, q: null }], () => ["c:adult"]);
    const skip = tasteDeltas([{ kind: "skip", id: "1", value: null, q: null }], () => ["c:adult"]);
    expect(like.get("c:adult")).toBeCloseTo(1.5);
    expect(skip.get("c:adult")).toBeCloseTo(-0.06);
  });

  it("fills the page with the liked kind, from many different accounts", () => {
    const adult = (id: string, h: string) => ({
      ...vid(id, h, "random caption " + id, 100),
      sensitive: true,
      adult: true,
    });
    const general = (id: string, h: string) => ({
      ...vid(id, h, "news " + id, 90000),
      sensitive: false,
    });
    const vids = [adult("1", "a"), adult("2", "b"), general("3", "c"), adult("4", "d")];
    const taste = new Map([
      ["c:adult", 40],
      ["c:general", -10],
    ]);
    const out = rankForYou(vids, taste, { nowMs: NOW, limit: 4, random: () => 1 });
    expect(
      out
        .slice(0, 3)
        .map((v) => v.id)
        .sort(),
    ).toEqual(["1", "2", "4"]);
    // The disliked kind only fills what's left, so the feed doesn't end.
    expect(out[3]!.id).toBe("3");
    expect(relatedCount(vids, taste)).toBe(3);
  });
});

describe("visual tags", () => {
  it("keeps only known tags from the look answer", () => {
    const a = parseLookAnswer(
      '{"people":"female","tags":["Bedroom","full body","made-up","bedroom","lingerie"]}',
    );
    expect(a.people).toBe("female");
    expect(a.tags).toEqual(["bedroom", "full-body", "lingerie"]);
    expect(parseLookAnswer("I can't help with that").people).toBeNull();
  });

  it("makes tags taste features that likes teach", () => {
    const f = videoFeatures({ text: "x", author: { handle: "a" }, tags: ["bedroom", "lingerie"] });
    expect(f).toEqual(expect.arrayContaining(["v:bedroom", "v:lingerie"]));
    const m = tasteDeltas([{ kind: "like", id: "1", value: null, q: null }], () => ["v:bedroom"]);
    expect(m.get("v:bedroom")).toBeCloseTo(1.2);
  });
});

describe("spacing and repeats", () => {
  const min = 60_000;
  it("allows 3 per 30 minutes, 8 minutes apart", () => {
    const at = (m: number) => NOW - m * min;
    expect([...spacedOutAuthors([{ handle: "A", atMs: at(5) }], NOW)]).toEqual(["a"]);
    expect(spacedOutAuthors([{ handle: "a", atMs: at(12) }], NOW).size).toBe(0);
    const three = [at(25), at(18), at(10)].map((atMs) => ({ handle: "a", atMs }));
    expect(spacedOutAuthors(three, NOW).has("a")).toBe(true);
    expect(spacedOutAuthors(three.slice(0, 2), NOW).has("a")).toBe(false);
    expect(spacedOutAuthors([{ handle: "a", atMs: at(40) }], NOW).size).toBe(0);
  });

  it("drops re-posts of seen videos", () => {
    const seen = vid("1", "a", "x");
    seen.video.url = "https://video.twimg.com/ext_tw_video/777/pu/vid/a.mp4";
    const repost = vid("2", "b", "y");
    repost.video.url = "https://video.twimg.com/ext_tw_video/777/pu/vid/b.mp4";
    const fresh = vid("3", "c", "z");
    fresh.video.durationMs = 23456;
    expect(notRepeatsOf([repost, fresh], [seen]).map((v) => v.id)).toEqual(["3"]);
  });
});

describe("story spacing", () => {
  // Filler posts about other things, so the story's words are rare among the candidates.
  const filler = Array.from({ length: 30 }, (_, i) =>
    vid(`f${i}`, `f${i}`, `random clip number ${i} about topic${i}`),
  );
  const ids = (vs: Video[]) => vs.map((v) => v.id);

  it("keeps fan re-cuts of the same moment apart", () => {
    const a = vid("a", "fan1", 'gehlee: "potpot gising" jeo: "HEY, HEY" #JEOLEE');
    const b = vid("b", "fan2", "jeo: i'll sleep muna gehlee ah! gehlee: *ginising*");
    const c = vid("c", "fan3", "JEO HUMIGA SA TABI NI GEHLEE #JEOLEE");
    const out = spreadStories([a, b, c, ...filler], [], 9);
    const pos = (id: string) => ids(out).indexOf(id);
    expect(pos("a")).toBe(0);
    expect(pos("b")).toBeGreaterThanOrEqual(STORY_GAP);
    expect(pos("c") - pos("b")).toBeGreaterThanOrEqual(STORY_GAP);
    expect(out).toHaveLength(9);
  });

  it("counts the videos the viewer already has", () => {
    const before = [vid("x", "fan9", "gehlee and jeo #JEOLEE")];
    const a = vid("a", "fan1", "#JEOLEE moment");
    const out = spreadStories([a, ...filler], before, 4);
    // The viewer's last video counts as just before slot 0.
    expect(ids(out).indexOf("a")).toBeGreaterThanOrEqual(STORY_GAP);
  });

  it("leaves unrelated videos in their ranked order", () => {
    expect(ids(spreadStories(filler, [], 5))).toEqual(ids(filler.slice(0, 5)));
  });
});

import { coinUsage, DEFAULT_LIMITS } from "../../backend/twitpic-api/parse";

describe("coin usage", () => {
  const now = Date.parse("2026-12-08T12:00:00Z");
  const at = (h: number) => new Date(now - h * 3_600_000).toISOString();
  it("counts paid searches and refreshes, net of refunds", () => {
    const u = coinUsage(
      [
        { delta: -1, reason: "search: cats", created_at: at(1) },
        { delta: -1, reason: "search: f1", created_at: at(30) },
        { delta: 1, reason: "refund: search failed", created_at: at(30) },
        { delta: -2, reason: "refresh: 24h", created_at: at(50) },
        { delta: 300, reason: "purchase: large", created_at: at(60) },
        { delta: -1, reason: "search: old", created_at: at(24 * 9) },
      ],
      now,
      300,
    );
    expect(u).toEqual({ searches: 1, refreshes: 1, spent: 3, perDay: 1.0, lastTopUp: 300 });
  });
  it("is zero for a new device", () => {
    expect(coinUsage([], now)).toEqual({
      searches: 0,
      refreshes: 0,
      spent: 0,
      perDay: 0,
      lastTopUp: 0,
    });
  });
  it("offers four packs by default", () => {
    expect(DEFAULT_LIMITS.packs.map((p) => p.coins)).toEqual([50, 300, 800, 2000]);
  });
});

describe("kind affinity", () => {
  it("boosts the kind a viewer engages with by rate, even when taste weights are maxed out", () => {
    const k = kindAffinity({
      adult: { shown: 117, engaged: 63 },
      general: { shown: 1700, engaged: 120 },
    });
    expect(k.adult).toBeGreaterThan(3);
    expect(k.general).toBeLessThan(1);
    expect(kindAffinity({ adult: { shown: 5, engaged: 5 } }).adult).toBe(1);
  });

  it("ranks the preferred kind first when both kinds match the taste", () => {
    const adult = (id: string, h: string) => ({
      ...vid(id, h, "caption " + id, 100),
      sensitive: true,
      adult: true,
    });
    const general = (id: string, h: string) => ({
      ...vid(id, h, "news " + id, 90000),
      sensitive: false,
    });
    const vids = [general("1", "a"), general("2", "b"), adult("3", "c"), adult("4", "d")];
    const taste = new Map([
      ["c:adult", 50],
      ["c:general", 50],
    ]);
    const out = rankForYou(vids, taste, {
      nowMs: NOW,
      limit: 4,
      random: () => 1,
      kindBoost: { adult: 3.5, general: 0.4 },
    });
    expect(
      out
        .slice(0, 2)
        .map((v) => v.id)
        .sort(),
    ).toEqual(["3", "4"]);
    // The other kind still fills the page when nothing else is left, instead of repeats.
    expect(out).toHaveLength(4);
  });
});

describe("segments (kind × who is shown)", () => {
  // A real viewer's 30 days: [shown, likes, full watches, half watches] per segment.
  const history: Record<string, [number, number, number, number]> = {
    "general|mixed": [904, 4, 18, 132],
    "general|none": [802, 23, 25, 139],
    "adult|female": [582, 156, 50, 269],
    "general|female": [523, 43, 27, 154],
    "general|male": [489, 0, 5, 54],
    "suggestive|female": [260, 100, 40, 127],
    "adult|mixed": [148, 39, 12, 70],
    "sensitive|female": [103, 26, 17, 39],
  };
  const stats = new Map(
    Object.entries(history).map(([seg, [shown, likes, full, half]]) => [
      seg,
      { shown, engaged: likes + full * 0.4 + half * 0.15 },
    ]),
  );
  const boost = segmentAffinity(stats);

  it("puts what the viewer likes far ahead of what they skip", () => {
    const b = (s: string) => boost.get(s) ?? 1;
    expect(b("suggestive|female")).toBeGreaterThan(5);
    expect(b("adult|female")).toBeGreaterThan(2);
    expect(b("general|male")).toBeLessThan(0.1);
    expect(b("suggestive|female") / b("general|male")).toBeGreaterThan(100);
    // Never seen in that kind: it takes how the viewer treats those people overall.
    expect(boost.has("suggestive|male")).toBe(false);
    expect(boost.get("*|male")).toBeLessThan(0.1);
    expect(boost.get("*|female")).toBeGreaterThan(1);
  });

  it("stays neutral with too little history", () => {
    expect(segmentAffinity(new Map([["general|male", { shown: 10, engaged: 0 }]])).size).toBe(0);
  });

  it("fills the page with the favourite segment and leaves out the skipped one", () => {
    const woman = (id: string) => ({
      ...vid(id, "w" + id, "selfie " + id, 300),
      sensitive: false,
      suggestive: true,
      people: "female" as const,
    });
    const man = (id: string) => ({
      ...vid(id, "m" + id, "dance " + id, 90000),
      sensitive: false,
      people: "male" as const,
    });
    const scenery = (id: string) => ({
      ...vid(id, "n" + id, "view " + id, 5000),
      sensitive: false,
      people: "none" as const,
    });
    const vids = [
      ...Array.from({ length: 30 }, (_, i) => man(`m${i}`)),
      ...Array.from({ length: 30 }, (_, i) => woman(`w${i}`)),
      ...Array.from({ length: 30 }, (_, i) => scenery(`n${i}`)),
    ];
    // A saturated long-time taste: both "general" and "female" weigh in the tens.
    const taste = new Map([
      ["p:female", 49],
      ["c:suggestive", 43],
      ["c:general", 32],
      ["p:none", 14],
      ["p:male", -13],
    ]);
    const out = rankForYou(vids, taste, {
      nowMs: NOW,
      limit: 20,
      maxPerAuthor: 1,
      random: () => 1,
      segmentBoost: boost,
    });
    expect(out).toHaveLength(20);
    expect(out.every((v) => v.people === "female")).toBe(true);
  });

  it("explores segments that aren't disliked, never the skipped one", () => {
    const woman = (id: string) => ({
      ...vid(id, "w" + id, "selfie " + id, 300),
      sensitive: false,
      suggestive: true,
      people: "female" as const,
    });
    const man = (id: string) => ({
      ...vid(id, "m" + id, "x " + id, 90000),
      sensitive: true,
      suggestive: true,
      people: "male" as const,
    });
    const scenery = (id: string) => ({
      ...vid(id, "n" + id, "y " + id, 5000),
      people: "none" as const,
    });
    const vids = [
      ...Array.from({ length: 40 }, (_, i) => man(`m${i}`)),
      ...Array.from({ length: 40 }, (_, i) => woman(`w${i}`)),
      ...Array.from({ length: 40 }, (_, i) => scenery(`n${i}`)),
    ];
    const taste = new Map([
      ["p:female", 49],
      ["c:suggestive", 43],
      ["c:general", 32],
      ["p:none", 14],
    ]);
    let i = 0;
    const out = rankForYou(vids, taste, {
      nowMs: NOW,
      limit: 40,
      random: () => (i++ % 10 === 0 ? 0 : 1),
      explore: 0.05,
      segmentBoost: boost,
    });
    const men = out.filter((v) => v.people === "male").length;
    const others = out.filter((v) => v.people === "none").length;
    expect(men).toBe(0);
    expect(others).toBeGreaterThan(0);
    expect(others).toBeLessThan(8);
  });

  it("names segments and loads them", () => {
    expect(segmentOf({ adult: true, suggestive: true, sensitive: true, people: "female" })).toBe(
      "adult|female",
    );
    expect(segmentOf({ sensitive: false })).toBe("general|?");
    expect(segmentWhere("suggestive|female")).toBe(
      "adult=not.is.true&adult_score=gte.0.08&people=eq.female",
    );
    expect(segmentWhere("general|?")).toBeNull();
    expect(engagementOf(true, undefined)).toBe(1);
    expect(engagementOf(false, 1)).toBe(0.4);
    expect(engagementOf(false, 0.2)).toBe(0);
  });

  it("reads a long-time taste on a wider scale, so it doesn't saturate", () => {
    expect(tasteScale(new Map([["p:female", 3]]))).toBe(6);
    const big = new Map([["p:female", 60]]);
    expect(tasteScale(big)).toBe(20);
    expect(matchScore(["p:female"], big, tasteScale(big))).toBeGreaterThan(
      matchScore(["p:female"], new Map([["p:female", 20]]), tasteScale(big)),
    );
  });
});
