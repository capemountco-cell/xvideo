import { describe, expect, it } from "vitest";
import { STARS, pickStarAccount, starBySlug, starSlug } from "../../backend/twitpic-api/parse.ts";

describe("performer pages", () => {
  it("makes one address per performer", () => {
    expect(starSlug("Lana Rhoades")).toBe("lana-rhoades");
    expect(new Set(STARS.map((s) => s.slug)).size).toBe(STARS.length);
    expect(starBySlug("riley-reid")?.name).toBe("Riley Reid");
    expect(starBySlug("nobody")).toBeNull();
  });

  const star = { slug: "riley-reid", name: "Riley Reid" };

  it("picks the performer's own account, not fan or copy accounts", () => {
    const users = [
      { screen_name: "RileyReidFans", name: "Riley Reid Fan Page", followers_count: 900_000 },
      { screen_name: "rileyreid_clips", name: "Riley Reid clips", followers_count: 300_000 },
      { screen_name: "RileyReidx3", name: "Riley Reid", followers_count: 2_000_000 },
      { screen_name: "riley", name: "Riley", followers_count: 5_000_000 },
    ];
    expect(pickStarAccount(users, star)?.handle).toBe("RileyReidx3");
  });

  it("prefers a verified account, and needs a real following", () => {
    expect(
      pickStarAccount(
        [
          { userName: "RileyReid", name: "Riley Reid", followers: 50_000 },
          { userName: "RileyReidx3", name: "Riley Reid", followers: 40_000, isBlueVerified: true },
        ],
        star,
      )?.handle,
    ).toBe("RileyReidx3");
    expect(
      pickStarAccount(
        [{ screen_name: "RileyReid", name: "Riley Reid", followers_count: 900 }],
        star,
      ),
    ).toBeNull();
  });

  it("rejects accounts whose bio says they're someone else's", () => {
    expect(
      pickStarAccount(
        [
          {
            screen_name: "TheRileyReid",
            name: "Riley Reid",
            description: "Parody account, not affiliated",
            followers_count: 80_000,
          },
        ],
        star,
      ),
    ).toBeNull();
  });
});
