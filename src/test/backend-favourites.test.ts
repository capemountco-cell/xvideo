import { describe, expect, it } from "vitest";
import {
  colorSignature,
  dedupeVideos,
  fillWithFavourites,
  sameEvent,
  segmentOf,
  strictRepeatsOf,
  type Video,
} from "../../backend/twitpic-api/parse.ts";

// A poster hash: whole picture, two crops (left out), then the colour signature.
const flat = (r: number, g: number, b: number, n = 64) =>
  Array.from({ length: n }, () => [r, g, b, 255]).flat();
const skin = `|${colorSignature([...flat(210, 160, 140, 48), ...flat(60, 40, 40, 16)], 8, 8)}`;
const poster = (hex: string) => `${hex}::${skin}`;

let n = 0;
const vid = (
  handle: string,
  o: {
    ms?: number;
    hash?: string;
    media?: string;
    people?: Video["people"];
    suggestive?: boolean;
    adult?: boolean;
    hoursAgo?: number;
  } = {},
): Video => {
  const id = String(++n);
  return {
    id,
    url: `https://x.com/${handle}/status/${id}`,
    text: `clip ${id}`,
    author: { handle, name: handle, avatar: null, verified: false },
    video: {
      url: `https://video.twimg.com/amplify_video/${o.media ?? "9" + id}/vid/a.mp4`,
      poster: null,
      durationMs: o.ms ?? 10_000 + n,
      width: 720,
      height: 1280,
    },
    stats: { likes: 100, retweets: 0, replies: 0, quotes: 0, views: 0, bookmarks: 0 },
    lang: "en",
    sensitive: false,
    votes: 0,
    createdAt: new Date(Date.UTC(2026, 11, 19, 12) - (o.hoursAgo ?? 1) * 3600_000).toISOString(),
    ...(o.hash ? { posterHash: o.hash } : {}),
    ...(o.people ? { people: o.people } : {}),
    ...(o.suggestive ? { suggestive: true } : {}),
    ...(o.adult ? { adult: true, suggestive: true } : {}),
  };
};

describe("telling re-uploads from look-alikes", () => {
  it("doesn't take two creators' clips of a standard length for one file", () => {
    // In the real data, 9 accounts posted clips of exactly 15.166 s, all 720×1280.
    const a = vid("creator_a", { ms: 15_166, hash: poster("0f0f0f0f0f0f0f0f") });
    const b = vid("creator_b", { ms: 15_166, hash: poster("f0f0f0f0f0f0f0f0"), hoursAgo: 30 });
    expect(dedupeVideos([a, b])).toHaveLength(2);
    // The same account posting the same length again is a re-post.
    expect(dedupeVideos([a, vid("creator_a", { ms: 15_166 })])).toHaveLength(1);
    // Posters that look alike too: a re-upload by another account.
    const c = vid("creator_c", { ms: 15_166, hash: poster("0f0f0f0f0f0f0f0e") });
    expect(dedupeVideos([a, c])).toHaveLength(1);
    // A long clip of the very same length is the same file whoever posts it.
    expect(dedupeVideos([vid("x", { ms: 174_098 }), vid("y", { ms: 174_098 })])).toHaveLength(1);
  });

  it("doesn't treat two creators' suggestive clips as one moment filmed twice", () => {
    const one = {
      posterHash: poster("0123456789abcdef"),
      createdAt: new Date().toISOString(),
      people: "female" as const,
    };
    expect(sameEvent(one, { ...one, posterHash: poster("fedcba9876543210") })).toBe(true);
    expect(
      sameEvent(
        { ...one, suggestive: true },
        { ...one, posterHash: poster("fedcba9876543210"), suggestive: true },
      ),
    ).toBe(false);
  });

  it("drops only plain repeats of what was seen, not videos that merely resemble it", () => {
    const watched = vid("creator_a", {
      ms: 15_166,
      hash: poster("0f0f0f0f0f0f0f0f"),
      media: "500",
    });
    const sameUpload = vid("reposter", { media: "500" });
    const sameFile = vid("creator_a", { ms: 15_166 });
    const reencoded = vid("reposter2", { hash: poster("0f0f0f0f0f0f0f0e") });
    const otherCreator = vid("creator_b", { ms: 15_166, hash: poster("f0f0f0f0f0f0f0f0") });
    // Similar picture, but 8 bits apart: another video (the old rules called it the same).
    const lookAlike = vid("creator_c", { hash: poster("0f0f0f0f0f0f00ff") });
    const kept = strictRepeatsOf(
      [sameUpload, sameFile, reencoded, otherCreator, lookAlike],
      [watched],
    );
    expect(kept.map((v) => v.author.handle)).toEqual(["creator_b", "creator_c"]);
  });
});

describe("staying with favourites", () => {
  const fav = (h: string) => vid(h, { people: "female", suggestive: true });
  const general = (h: string, people: Video["people"] = "none") => vid(h, { people });
  const isFavourite = (v: Video) => segmentOf(v) === "suggestive|female";

  it("brings back favourites seen a while ago instead of filling the page with other things", () => {
    const page = [
      fav("a"),
      fav("b"),
      ...["n1", "n2", "n3", "n4", "n5", "n6", "n7", "n8"].map((h) => general(h)),
    ];
    const rewatch = ["c", "d", "e", "f", "g", "h", "i", "j"].map(fav);
    const out = fillWithFavourites(page, rewatch, isFavourite, 10);
    expect(out).toHaveLength(10);
    expect(out.filter(isFavourite)).toHaveLength(8);
    // Two discovery slots, spread through the page rather than at the end.
    expect(out.slice(0, 5).some((v) => !isFavourite(v))).toBe(true);
    expect(new Set(out.map((v) => v.author.handle)).size).toBe(10);
  });

  it("never uses a discovery slot on a kind the viewer keeps skipping", () => {
    const page = [general("m1", "male"), general("m2", "male"), general("f1", "female"), fav("a")];
    const out = fillWithFavourites(
      page,
      ["b", "c", "d"].map(fav),
      isFavourite,
      6,
      2,
      (v) => v.people !== "male",
    );
    expect(out.slice(0, 5).filter((v) => v.people === "male")).toHaveLength(0);
    expect(out.filter(isFavourite)).toHaveLength(4);
  });

  it("leaves a page alone when it is all favourites, and fills in when none can come back", () => {
    const all = ["a", "b", "c"].map(fav);
    expect(fillWithFavourites(all, [fav("z")], isFavourite, 3)).toEqual(all);
    const page = ["n1", "n2", "n3"].map((h) => general(h));
    expect(fillWithFavourites(page, [], isFavourite, 3)).toHaveLength(3);
  });
});

describe("accounts removed after a copyright notice", () => {
  it("matches whatever the case", async () => {
    const { isRemovedHandle } = await import("../../backend/twitpic-api/parse.ts");
    expect(isRemovedHandle("_Ren_agade_")).toBe(true);
    expect(isRemovedHandle("_ren_agade_")).toBe(true);
    expect(isRemovedHandle("Ren_agade")).toBe(false);
    expect(isRemovedHandle(null)).toBe(false);
  });
});
