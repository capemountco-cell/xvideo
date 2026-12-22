import SwiftData
import XCTest
@testable import twitpic

final class DecodingTests: XCTestCase {
    /// A response shaped exactly like twitpic-api's feed action (nulls, +00:00 and Z dates, big counts).
    static let feedJSON = """
    {"range":"24h","sort":"trending","total":2,"videos":[
      {"id":"1866000000000000001","url":"https://x.com/alice/status/1866000000000000001","text":"Look at this",
       "author":{"handle":"alice","name":"Alice","avatar":"https://pbs.twimg.com/a_bigger.jpg","verified":true},
       "video":{"url":"https://video.twimg.com/720.mp4","poster":"https://pbs.twimg.com/thumb.jpg","durationMs":15400,"width":720,"height":1280},
       "stats":{"likes":12000,"retweets":800,"replies":90,"quotes":10,"views":9000000000,"bookmarks":50},
       "lang":"en","sensitive":false,"createdAt":"2024-12-10T07:00:30.000Z","votes":4},
      {"id":"2","url":"https://x.com/b/status/2","text":"",
       "author":{"handle":"b","name":"B","avatar":null,"verified":false},
       "video":{"url":"https://video.twimg.com/b.mp4","poster":null,"durationMs":null,"width":null,"height":null},
       "stats":{"likes":1,"retweets":0,"replies":0,"quotes":0,"views":0,"bookmarks":0},
       "lang":null,"sensitive":false,"createdAt":"2024-12-10T07:00:30Z"}],
     "nextOffset":30,"refreshedAt":"2026-12-08T14:04:16.569+00:00","error":null}
    """

    func testDecodesFeedPage() throws {
        let page = try JSON.decoder.decode(FeedPage.self, from: Data(Self.feedJSON.utf8))
        XCTAssertEqual(page.videos.count, 2)
        XCTAssertEqual(page.nextOffset, 30)
        XCTAssertNil(page.error)
        XCTAssertNotNil(page.refreshedAt)
        let v = page.videos[0]
        XCTAssertEqual(v.author.handle, "alice")
        XCTAssertTrue(v.author.verified)
        XCTAssertEqual(v.stats.views, 9_000_000_000)
        XCTAssertEqual(v.video.durationMs, 15400)
        XCTAssertEqual(v.video.aspectRatio, 720.0 / 1280.0, accuracy: 0.0001)
        XCTAssertEqual(v.createdAt.timeIntervalSince1970, 1_733_814_030, accuracy: 0.5)
        XCTAssertEqual(v.votes, 4)
        XCTAssertNil(page.videos[1].votes)
        XCTAssertNil(page.videos[1].video.poster)
        XCTAssertEqual(page.videos[1].video.aspectRatio, 9.0 / 16.0, accuracy: 0.0001)
    }

    func testDecodesForYouPage() throws {
        let json = #"{"videos":[],"personalized":true,"refreshedAt":"2026-12-08T14:04:16.569+00:00","error":null}"#
        let page = try JSON.decoder.decode(ForYouPage.self, from: Data(json.utf8))
        XCTAssertTrue(page.personalized)
        XCTAssertNotNil(page.refreshedAt)
    }

    func testTasteEventJSON() {
        let watch = Taste.Event(kind: .watch, id: "12", value: 1.5, q: nil).json
        XCTAssertEqual(watch["kind"] as? String, "watch")
        XCTAssertEqual(watch["value"] as? Double, 1.5)
        XCTAssertNil(watch["q"])
        XCTAssertEqual(Taste.Event(kind: .openX, id: "1", value: nil, q: nil).json["kind"] as? String, "open_x")
    }

    func testOfflineSourcePage() throws {
        let json = #"{"range":"live","sort":"trending","total":0,"videos":[],"nextOffset":null,"refreshedAt":null,"error":"The live video source is unavailable right now."}"#
        let page = try JSON.decoder.decode(FeedPage.self, from: Data(json.utf8))
        XCTAssertTrue(page.videos.isEmpty)
        XCTAssertNotNil(page.error)
    }

    func testVideoRoundTripsThroughStorageEncoding() throws {
        let page = try JSON.decoder.decode(FeedPage.self, from: Data(Self.feedJSON.utf8))
        let data = try JSON.encoder.encode(page.videos[0])
        let back = try JSON.decoder.decode(Video.self, from: data)
        XCTAssertEqual(back.id, page.videos[0].id)
        XCTAssertEqual(back.createdAt.timeIntervalSince1970, page.videos[0].createdAt.timeIntervalSince1970, accuracy: 1)
    }
}

final class FormatTests: XCTestCase {
    func testCompact() {
        XCTAssertEqual(Format.compact(999), "999")
        XCTAssertEqual(Format.compact(1000), "1K")
        XCTAssertEqual(Format.compact(1250), "1.2K")
        XCTAssertEqual(Format.compact(123_456), "123K")
        XCTAssertEqual(Format.compact(1_250_000), "1.2M")
        XCTAssertEqual(Format.compact(2_000_000_000), "2B")
        XCTAssertEqual(Format.compact(-5), "0")
    }

    func testDuration() {
        XCTAssertEqual(Format.duration(83_000), "1:23")
        XCTAssertEqual(Format.duration(3_723_000), "1:02:03")
        XCTAssertEqual(Format.duration(nil), "")
        XCTAssertEqual(Format.duration(0), "")
    }

    func testTimeAgo() {
        let now = Date(timeIntervalSince1970: 1_733_832_000) // 2024-12-10 12:00 UTC
        XCTAssertEqual(Format.timeAgo(now.addingTimeInterval(-30), now: now), "now")
        XCTAssertEqual(Format.timeAgo(now.addingTimeInterval(-300), now: now), "5m")
        XCTAssertEqual(Format.timeAgo(now.addingTimeInterval(-3 * 3600), now: now), "3h")
        XCTAssertEqual(Format.timeAgo(now.addingTimeInterval(-2 * 86400), now: now), "2d")
        XCTAssertEqual(Format.timeAgo(now.addingTimeInterval(-40 * 86400), now: now), "Oct 31")
    }
}

final class APIClientTests: XCTestCase {
    func testFeedURL() throws {
        let url = APIClient().feedURL(range: .threeDays, sort: .views, offset: 30, limit: 20)
        let items = Dictionary(uniqueKeysWithValues: URLComponents(url: url, resolvingAgainstBaseURL: false)!.queryItems!.map { ($0.name, $0.value ?? "") })
        XCTAssertEqual(items["action"], "feed")
        XCTAssertEqual(items["range"], "3d")
        XCTAssertEqual(items["sort"], "views")
        XCTAssertEqual(items["offset"], "30")
        XCTAssertEqual(items["limit"], "20")
        XCTAssertNil(items["safe"])
        XCTAssertTrue(url.absoluteString.hasPrefix("https://piyllrrzfbdzhdqnwkzd.supabase.co/functions/v1/twitpic-api"))
        XCTAssertNil(items["adult"])
        let all = APIClient().feedURL(range: .live, sort: .trending, filter: ContentFilter(sensitive: .show))
        XCTAssertTrue(all.absoluteString.contains("safe=0"))
        XCTAssertFalse(all.absoluteString.contains("adult="))
        let only = APIClient().feedURL(range: .live, sort: .trending, filter: ContentFilter(sensitive: .only, adult: .show))
        XCTAssertTrue(only.absoluteString.contains("safe=only"))
        XCTAssertTrue(only.absoluteString.contains("adult=show"))
        let adult = APIClient().feedURL(range: .live, sort: .trending, filter: ContentFilter(adult: .only))
        XCTAssertFalse(adult.absoluteString.contains("safe="))
        XCTAssertTrue(adult.absoluteString.contains("adult=only"))
    }

    func testContentSettings() {
        XCTAssertEqual(Settings.contentFilter(sensitive: "", adult: "bogus"), .safe)
        XCTAssertEqual(Settings.contentFilter(sensitive: "only", adult: "show"), ContentFilter(sensitive: .only, adult: .show))
        // Only one row can be on Only: picking it on one turns the other's Only into Show.
        let both = Settings.choose(.only, adultRow: true, current: ContentFilter(sensitive: .only, adult: .hide))
        XCTAssertEqual(both, ContentFilter(sensitive: .show, adult: .only))
        let back = Settings.choose(.only, adultRow: false, current: both)
        XCTAssertEqual(back, ContentFilter(sensitive: .only, adult: .show))
        XCTAssertEqual(Settings.choose(.hide, adultRow: true, current: back), ContentFilter(sensitive: .only, adult: .hide))
        XCTAssertTrue(Settings.contentFooter(ContentFilter(adult: .only)).contains("only 18+"))
        XCTAssertTrue(Settings.contentFooter(ContentFilter(sensitive: .only)).contains("leaving out 18+"))

        let d = UserDefaults(suiteName: "content-migration-test")!
        d.removePersistentDomain(forName: "content-migration-test")
        d.set(true, forKey: Settings.legacyShowSensitiveKey)
        d.set(true, forKey: Settings.legacySensitiveOnlyKey)
        Settings.migrateContentSettings(d)
        XCTAssertEqual(Settings.contentFilter(d), ContentFilter(sensitive: .only, adult: .hide))
        XCTAssertTrue(d.bool(forKey: Settings.ageConfirmedKey))
        XCTAssertNil(d.object(forKey: Settings.legacyShowSensitiveKey))
        // Someone who already chose content settings isn't asked the age question.
        XCTAssertTrue(d.bool(forKey: Settings.ageGateKey))
        d.removePersistentDomain(forName: "content-migration-test")
    }

    func testAgeGate() {
        let d = UserDefaults(suiteName: "age-gate-test")!
        d.removePersistentDomain(forName: "age-gate-test")
        Settings.migrateContentSettings(d)
        XCTAssertFalse(d.bool(forKey: Settings.ageGateKey)) // a new install is asked
        Settings.answerAgeGate(adult: true, d)
        XCTAssertEqual(Settings.contentFilter(d), ContentFilter(sensitive: .show, adult: .show))
        XCTAssertTrue(d.bool(forKey: Settings.ageConfirmedKey))
        XCTAssertTrue(d.bool(forKey: Settings.ageGateKey))
        Settings.answerAgeGate(adult: false, d)
        XCTAssertEqual(Settings.contentFilter(d), .safe)
        XCTAssertFalse(d.bool(forKey: Settings.ageConfirmedKey))
        d.removePersistentDomain(forName: "age-gate-test")
    }

    func testNetworkErrors() {
        XCTAssertEqual(APIClient.error(for: URLError(.notConnectedToInternet)) as? APIError, .offline)
        // A dropped or slow connection isn't "you're offline".
        XCTAssertEqual(APIClient.error(for: URLError(.networkConnectionLost)) as? APIError, .dropped)
        XCTAssertEqual(APIClient.error(for: URLError(.timedOut)) as? APIError, .dropped)
        XCTAssertNil(APIClient.error(for: URLError(.cancelled)) as? APIError)
    }

    func testActionURL() {
        let url = APIClient().actionURL("wallet")
        XCTAssertEqual(URLComponents(url: url, resolvingAgainstBaseURL: false)!.queryItems, [URLQueryItem(name: "action", value: "wallet")])
    }

    func testRangeAndSortLabels() {
        XCTAssertEqual(TimeRange.allCases.map(\.rawValue), ["live", "24h", "3d", "7d"])
        XCTAssertFalse(SortOrder.latest.showsRank)
        XCTAssertTrue(SortOrder.trending.showsRank)
    }
}

final class FeedMergeTests: XCTestCase {
    func video(_ id: String, likes: Int = 1) -> Video {
        Video(
            id: id, url: URL(string: "https://x.com/a/status/\(id)")!, text: "",
            author: .init(handle: "a", name: "A", avatar: nil, verified: false),
            video: .init(url: URL(string: "https://video.twimg.com/\(id).mp4")!, poster: nil, durationMs: nil, width: nil, height: nil),
            stats: .init(likes: likes, retweets: 0, replies: 0, quotes: 0, views: 0, bookmarks: 0),
            lang: nil, sensitive: false, createdAt: Date(timeIntervalSince1970: 0)
        )
    }

    func testMergeKeepsOrderAndAppendsNew() {
        let r = FeedMerge.merge([video("1"), video("2")], [video("3"), video("2", likes: 99), video("3")])
        XCTAssertEqual(r.list.map(\.id), ["1", "2", "3"])
        XCTAssertEqual(r.list[1].stats.likes, 99)
        XCTAssertEqual(r.added, 1)
    }

    @MainActor
    func testLibrarySaveAndHistory() throws {
        let container = try ModelContainer(for: SavedVideo.self, WatchedVideo.self, VotedVideo.self, configurations: ModelConfiguration(isStoredInMemoryOnly: true))
        let ctx = container.mainContext
        let a = video("1"), b = video("2")

        XCTAssertTrue(Library.toggleSave(a, in: ctx))
        XCTAssertTrue(Library.isSaved("1", in: ctx))
        XCTAssertFalse(Library.toggleSave(a, in: ctx))
        XCTAssertFalse(Library.isSaved("1", in: ctx))

        Library.recordWatch(a, in: ctx, now: Date(timeIntervalSince1970: 1))
        Library.recordWatch(b, in: ctx, now: Date(timeIntervalSince1970: 2))
        Library.recordWatch(a, in: ctx, now: Date(timeIntervalSince1970: 3))
        let history = try ctx.fetch(FetchDescriptor<WatchedVideo>(sortBy: [SortDescriptor(\.watchedAt, order: .reverse)]))
        XCTAssertEqual(history.map(\.videoID), ["1", "2"])
        XCTAssertEqual(history.first?.video?.id, "1")

        Library.clearHistory(in: ctx)
        XCTAssertEqual(try ctx.fetchCount(FetchDescriptor<WatchedVideo>()), 0)
    }

    @MainActor
    func testLocalVoteState() throws {
        let container = try ModelContainer(for: SavedVideo.self, WatchedVideo.self, VotedVideo.self, configurations: ModelConfiguration(isStoredInMemoryOnly: true))
        let ctx = container.mainContext
        Library.setVoted("9", true, in: ctx)
        Library.setVoted("9", true, in: ctx)
        XCTAssertEqual(try ctx.fetchCount(FetchDescriptor<VotedVideo>()), 1)
        Library.setVoted("9", false, in: ctx)
        XCTAssertEqual(try ctx.fetchCount(FetchDescriptor<VotedVideo>()), 0)
    }

    func testVoterIDIsStableUUID() {
        let a = APIClient.voterID, b = APIClient.voterID
        XCTAssertEqual(a, b)
        XCTAssertNotNil(UUID(uuidString: a))
    }

    @MainActor
    func testHistoryIsCapped() throws {
        let container = try ModelContainer(for: SavedVideo.self, WatchedVideo.self, VotedVideo.self, configurations: ModelConfiguration(isStoredInMemoryOnly: true))
        let ctx = container.mainContext
        for i in 0..<(Library.historyLimit + 5) {
            Library.recordWatch(video("\(i)"), in: ctx, now: Date(timeIntervalSince1970: TimeInterval(i)))
        }
        XCTAssertEqual(try ctx.fetchCount(FetchDescriptor<WatchedVideo>()), Library.historyLimit)
    }
}

final class PreviewPickerTests: XCTestCase {
    let screen = CGRect(x: 0, y: 0, width: 390, height: 844)

    func testPicksTileNearestCentre() {
        let frames: [String: CGRect] = [
            "top": CGRect(x: 16, y: 120, width: 173, height: 307),
            "middle": CGRect(x: 16, y: 300, width: 173, height: 307),
            "right": CGRect(x: 190, y: 300, width: 173, height: 307),
        ]
        // "right" is nearer the horizontal centre than "middle" (both at the same height).
        XCTAssertEqual(PreviewPicker.pick(frames: frames, viewport: screen), "right")
    }

    func testIgnoresMostlyHiddenTiles() {
        let frames: [String: CGRect] = [
            "cut": CGRect(x: 100, y: 700, width: 173, height: 307), // under half visible
            "seen": CGRect(x: 16, y: 40, width: 173, height: 307),
        ]
        XCTAssertEqual(PreviewPicker.pick(frames: frames, viewport: screen), "seen")
        XCTAssertNil(PreviewPicker.pick(frames: ["cut": frames["cut"]!], viewport: screen))
        XCTAssertNil(PreviewPicker.pick(frames: [:], viewport: screen))
    }

    func testSoundOnOpenDefaultsToOff() {
        let defaults = UserDefaults(suiteName: "twitpic.tests.\(UUID().uuidString)")!
        XCTAssertFalse(Settings.soundOnOpen(defaults))
        defaults.set(true, forKey: Settings.soundOnOpenKey)
        XCTAssertTrue(Settings.soundOnOpen(defaults))
    }
}

final class CoinTests: XCTestCase {
    func testDecodesWallet() throws {
        let json = """
        {"balance":12,"freeSearchesLeft":99,"freeRefreshesLeft":3,"costs":{"search":1,"refresh":2},
         "packs":[{"id":"small","coins":50,"cents":99},{"id":"large","coins":300,"cents":499}],
         "refreshCooldownMin":5,"payments":true}
        """
        let w = try JSON.decoder.decode(Wallet.self, from: Data(json.utf8))
        XCTAssertEqual(w.balance, 12)
        XCTAssertEqual(w.freeSearchesLeft, 99)
        XCTAssertEqual(w.freeRefreshesLeft, 3)
        XCTAssertEqual(w.costs.refresh, 2)
        XCTAssertEqual(w.packs.map(\.price), ["$0.99", "$4.99"])
    }

    func testDecodesSearchResultWithCoins() throws {
        let json = #"{"query":"cats","videos":[],"balance":0,"free":true,"freeSearchesLeft":42}"#
        let r = try JSON.decoder.decode(SearchResult.self, from: Data(json.utf8))
        XCTAssertEqual(r.free, true)
        XCTAssertEqual(r.freeSearchesLeft, 42)
        // Older payloads without coin fields still decode.
        let old = try JSON.decoder.decode(SearchResult.self, from: Data(#"{"query":"x","videos":[]}"#.utf8))
        XCTAssertNil(old.balance)
    }

    func testErrorMapping() {
        let coins = Data(#"{"error":"Not enough coins","code":"coins","balance":1,"cost":2}"#.utf8)
        XCTAssertEqual(APIClient.error(status: 402, data: coins), .notEnoughCoins(balance: 1, cost: 2))
        let cooldown = Data(#"{"error":"This ranking was just updated.","code":"cooldown"}"#.utf8)
        XCTAssertEqual(APIClient.error(status: 409, data: cooldown), .cooldown("This ranking was just updated."))
        XCTAssertEqual(APIClient.error(status: 503, data: Data(#"{"error":"Busy","code":"budget"}"#.utf8)), .server("Busy"))
        XCTAssertEqual(APIClient.error(status: 500, data: Data("oops".utf8)), .status(500))
    }

    func testCheckoutCallback() {
        XCTAssertEqual(CoinStore.sessionID(from: URL(string: "twitpic://coins?session_id=cs_live_abcdefghij123")!), "cs_live_abcdefghij123")
        XCTAssertNil(CoinStore.sessionID(from: URL(string: "twitpic://coins?cancel=1")!))
        XCTAssertNil(CoinStore.sessionID(from: URL(string: "twitpic://coins?session_id=nope")!))
    }

    func testCanSearch() {
        XCTAssertTrue(CoinStore.canSearch(freeLeft: 3, balance: 0, cost: 1))
        XCTAssertTrue(CoinStore.canSearch(freeLeft: 0, balance: 1, cost: 1))
        XCTAssertFalse(CoinStore.canSearch(freeLeft: 0, balance: 0, cost: 1))
        XCTAssertTrue(CoinStore.canSearch(freeLeft: nil, balance: 0, cost: 1)) // unknown: let the server decide
    }

    func testCoinOffers() {
        let o = CoinOffer.offers([
            CoinPack(id: "small", coins: 50, cents: 99), CoinPack(id: "large", coins: 300, cents: 499),
            CoinPack(id: "xl", coins: 800, cents: 1199), CoinPack(id: "max", coins: 2000, cents: 2499),
        ])
        XCTAssertEqual(o.map(\.tag), [nil, "Most popular", nil, "Best value"])
        XCTAssertEqual(o[1].fullCents, 594)
        XCTAssertEqual(o[1].save, 16)
        XCTAssertEqual(o[3].save, 37)
        XCTAssertEqual(CoinOffer.daysLeft(74, perDay: 5), 14)
        XCTAssertNil(CoinOffer.daysLeft(74, perDay: 0))
    }

    func testWalletDecodesUsage() throws {
        let json = #"{"balance":74,"costs":{"search":1,"refresh":2},"packs":[],"refreshCooldownMin":5,"payments":true,"freeSearchesPerDay":100,"usage":{"searches":3,"refreshes":1,"spent":5,"perDay":2.5,"lastTopUp":300}}"#
        let w = try JSONDecoder().decode(Wallet.self, from: Data(json.utf8))
        XCTAssertEqual(w.usage?.perDay, 2.5)
        XCTAssertEqual(w.freeSearchesPerDay, 100)
    }

    func testShortlinkCode() {
        XCTAssertEqual(Shortlink.code(for: "1866392615822012801"), "2dS64DIYqS5")
        XCTAssertNil(Shortlink.code(for: "abc"))
    }
}

@MainActor
final class TopNoticeTests: XCTestCase {
    func testShowAndHide() {
        let notice = TopNotice()
        XCTAssertNil(notice.text)
        notice.show(TopNotice.unavailable)
        XCTAssertEqual(notice.text, "This video was removed or is unavailable")
        let first = notice.serial
        notice.show(TopNotice.unavailable)
        XCTAssertEqual(notice.serial, first + 1, "the same notice again restarts the timer")
        notice.hide()
        XCTAssertNil(notice.text)
    }

    func testPeopleFilter() throws {
        XCTAssertEqual(Settings.contentFilter(sensitive: "", adult: "", people: "female").people, .female)
        XCTAssertEqual(Settings.contentFilter(sensitive: "", adult: "", people: "bogus"), .safe)
        let women = APIClient().feedURL(range: .live, sort: .trending, filter: ContentFilter(people: .female))
        XCTAssertTrue(women.absoluteString.contains("people=female"))
        XCTAssertFalse(APIClient().feedURL(range: .live, sort: .trending).absoluteString.contains("people="))
        // Ads hidden and Straight are the defaults, so they are part of every key and request.
        XCTAssertEqual(ContentFilter(people: .male).rawValue, "hide-hide-male-ahide-pstraight")
        XCTAssertEqual(ContentFilter.safe.rawValue, "hide-hide-ahide-pstraight")
        XCTAssertEqual(ContentFilter(ads: .show, pairing: .all).rawValue, "hide-hide")
        XCTAssertTrue(APIClient().feedURL(range: .live, sort: .trending).absoluteString.contains("ads=hide"))
        XCTAssertEqual(Settings.contentFilter(sensitive: "", adult: "", ads: "show").ads, .show)
        XCTAssertEqual(Settings.contentFilter(sensitive: "", adult: "", pairing: "gay").pairing, .gay)
        XCTAssertEqual(Settings.contentFilter(sensitive: "", adult: "", pairing: "bogus").pairing, .straight)
        XCTAssertTrue(APIClient().feedURL(range: .live, sort: .trending).absoluteString.contains("pair=straight"))

        let json = """
        {"balance":1200,"costs":{"search":1,"refresh":2,"people":1000},"packs":[],"refreshCooldownMin":5,
         "payments":true,"unlocks":["people"]}
        """
        let w = try JSON.decoder.decode(Wallet.self, from: Data(json.utf8))
        XCTAssertEqual(w.costs.people, 1000)
        XCTAssertEqual(w.unlocks, ["people"])
        let old = try JSON.decoder.decode(Wallet.self, from: Data("""
        {"balance":0,"costs":{"search":1,"refresh":2},"packs":[],"refreshCooldownMin":5,"payments":true}
        """.utf8))
        XCTAssertNil(old.costs.people)
        XCTAssertNil(old.unlocks)
        let r = try JSON.decoder.decode(UnlockResult.self, from: Data(#"{"balance":200,"unlocks":["people"]}"#.utf8))
        XCTAssertEqual(r.balance, 200)
    }

    func testSearchSort() throws {
        let page = try JSON.decoder.decode(FeedPage.self, from: Data(DecodingTests.feedJSON.utf8))
        let v: [Video] = page.videos
        XCTAssertEqual(SearchSort.relevant.sorted(v).map { $0.id }, v.map { $0.id }, "relevant keeps the server's order")
        let liked: [Int] = SearchSort.likes.sorted(v).map { $0.stats.likes }
        XCTAssertEqual(liked, liked.sorted(by: >))
        let newest: [Date] = SearchSort.newest.sorted(v).map { $0.createdAt }
        XCTAssertEqual(newest, newest.sorted(by: >))
        XCTAssertEqual(SearchSort.relevant.heading, "Most relevant")
    }
}

final class LoadMoreBarTests: XCTestCase {
    func testSitsCentredBetweenTabIconsAndHomeIndicator() {
        // 34 pt home indicator: icons end 29 pt up, the indicator starts 13 pt up; centre is 21.
        XCTAssertEqual(LoadMoreBar.bottomOffset(homeIndicator: 34), 20)
    }

    func testOnTheEdgeWithoutAHomeIndicator() {
        XCTAssertEqual(LoadMoreBar.bottomOffset(homeIndicator: 0), 0)
    }
}
