import { describe, expect, it } from "vitest";
import {
  webSite,
  isoDuration,
  jsonLd,
  seoHandle,
  seoIndexable,
  seoTopic,
  videoTitle,
} from "@/lib/twitpic/seo";
import type { Video } from "@/lib/twitpic/types";

const base: Video = {
  id: "1",
  url: "https://x.com/a/status/1",
  text: "A dog learns to skateboard https://t.co/abc",
  author: { handle: "dog_fan", name: "Dog Fan", avatar: null, verified: false },
  video: {
    url: "https://video.twimg.com/a.mp4",
    poster: null,
    durationMs: 65000,
    width: 720,
    height: 1280,
  },
  stats: { likes: 5000, retweets: 0, replies: 0, quotes: 0, views: 90000, bookmarks: 0 },
  lang: "en",
  sensitive: false,
  createdAt: "2026-12-10T00:00:00.000Z",
  votes: 0,
};

describe("seo", () => {
  it("indexes only safe videos with real reach", () => {
    expect(seoIndexable(base)).toBe(true);
    expect(seoIndexable({ ...base, sensitive: true })).toBe(false);
    expect(seoIndexable({ ...base, adult: true })).toBe(false);
    expect(seoIndexable({ ...base, suggestive: true })).toBe(false);
    expect(seoIndexable({ ...base, tags: ["animals", "bikini"] })).toBe(false);
    expect(seoIndexable({ ...base, stats: { ...base.stats, likes: 999 } })).toBe(false);
  });
  it("titles a video from its caption without the t.co link", () => {
    expect(videoTitle(base)).toBe("A dog learns to skateboard");
    expect(videoTitle({ ...base, text: "" })).toBe("Video by Dog Fan (@dog_fan)");
  });
  it("checks topics and handles", () => {
    expect(seoTopic("animals")?.tag).toBe("animals");
    expect(seoTopic("nude")).toBeNull();
    expect(seoHandle("dog_fan")).toBe("dog_fan");
    expect(seoHandle("../x")).toBeNull();
  });
  it("writes durations and safe JSON-LD", () => {
    expect(isoDuration(65000)).toBe("PT1M5S");
    expect(jsonLd({ a: "</script>" }).children).not.toContain("</script>");
  });
});

describe("site name", () => {
  it("names the site xvideo for Google, not the domain's registrar", () => {
    const w = webSite();
    expect(w["@type"]).toBe("WebSite");
    expect(w.name).toBe("xvideo");
    expect(w.url).toBe("https://xvideo.it.com/");
  });
});
