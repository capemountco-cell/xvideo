import Foundation

enum APIError: LocalizedError, Equatable {
    case server(String)
    case status(Int)
    case offline
    /// The connection broke or timed out before the server answered (the device is still online).
    case dropped
    /// The action costs more coins than this device has.
    case notEnoughCoins(balance: Int, cost: Int)
    /// The ranking was refreshed moments ago; nothing was charged.
    case cooldown(String)
    /// The Stripe checkout hasn't been paid (yet).
    case unpaid

    var errorDescription: String? {
        switch self {
        case .server(let message): message
        case .notEnoughCoins: "You need more coins for that."
        case .cooldown(let message): message
        case .unpaid: "The payment hasn't gone through yet."
        case .status(let code): "The server answered with an error (\(code)). Try again in a moment."
        case .offline: "You're offline. Check your connection and try again."
        case .dropped: "The server didn't answer in time. Try again in a moment."
        }
    }
}

/// Talks to the public twitpic-api Supabase Edge Function. The GetXAPI key lives there, never in the app.
struct APIClient: Sendable {
    static let defaultBase = URL(string: "https://piyllrrzfbdzhdqnwkzd.supabase.co/functions/v1/twitpic-api")!
    static let shared = APIClient()

    var base: URL = APIClient.defaultBase
    var session: URLSession = .shared

    func feedURL(range: TimeRange, sort: SortOrder, offset: Int = 0, limit: Int = 30, filter: ContentFilter = .safe) -> URL {
        var c = URLComponents(url: base, resolvingAgainstBaseURL: false)!
        var items = [
            URLQueryItem(name: "action", value: "feed"),
            URLQueryItem(name: "range", value: range.rawValue),
            URLQueryItem(name: "sort", value: sort.rawValue),
            URLQueryItem(name: "limit", value: String(limit)),
            URLQueryItem(name: "offset", value: String(offset)),
        ]
        items += filter.queryItems
        c.queryItems = items
        return c.url!
    }

    func feed(range: TimeRange, sort: SortOrder, offset: Int = 0, limit: Int = 30, filter: ContentFilter = .safe) async throws -> FeedPage {
        try await get(feedURL(range: range, sort: sort, offset: offset, limit: limit, filter: filter))
    }

    // MARK: Coins (the wallet is keyed by this install's random id)

    func actionURL(_ action: String) -> URL {
        var c = URLComponents(url: base, resolvingAgainstBaseURL: false)!
        c.queryItems = [URLQueryItem(name: "action", value: action)]
        return c.url!
    }

    /// What's trending on X right now (worldwide), refreshed hourly by the server.
    func topics() async throws -> [String] {
        struct Topics: Decodable { let topics: [String] }
        let t: Topics = try await get(actionURL("topics"))
        return t.topics
    }

    /// Autocomplete for the search field: past xvideo searches, then Google's. Free.
    func suggestions(for query: String) async throws -> [String] {
        struct Suggestions: Decodable { let suggestions: [String] }
        var c = URLComponents(url: actionURL("suggest"), resolvingAgainstBaseURL: false)!
        c.queryItems = (c.queryItems ?? []) + [URLQueryItem(name: "q", value: String(query.prefix(100)))]
        let s: Suggestions = try await get(c.url!)
        return s.suggestions
    }

    func wallet() async throws -> Wallet {
        try await get(actionURL("wallet"))
    }

    /// Free while today's shared pool lasts, then 1 coin.
    func search(_ query: String, filter: ContentFilter = .safe) async throws -> SearchResult {
        try await post("search", ["q": String(query.prefix(100)), "safe": filter.searchValue, "adult": filter.adult.rawValue])
    }

    /// Pulls a fresh ranking for `range` (costs coins).
    func refresh(range: TimeRange, filter: ContentFilter = .safe) async throws -> RefreshResult {
        try await post("refresh", ["range": range.rawValue, "safe": filter.searchValue, "adult": filter.adult.rawValue])
    }

    /// Buys a one-time feature ("people": the Women / Men filter) with coins. Buying it again is free.
    func unlock(_ feature: String) async throws -> UnlockResult {
        try await post("unlock", ["feature": feature])
    }

    /// Starts a Stripe Checkout for a coin pack; the page returns to twitpic://coins.
    func checkout(pack: String) async throws -> CheckoutStart {
        try await post("checkout", ["pack": pack, "platform": "ios"])
    }

    /// Counts a view for the admin center (one per install per video per day). Fire and forget.
    func recordView(_ id: String) {
        struct OK: Decodable {}
        Task { _ = try? await post("view", ["id": id]) as OK }
    }

    // MARK: For you

    /// This install's "For you" page: stored videos it hasn't watched, ranked by what it engages with.
    func forYou(limit: Int = 20, exclude: [String] = [], filter: ContentFilter = .safe) async throws -> ForYouPage {
        var c = URLComponents(url: base, resolvingAgainstBaseURL: false)!
        var items = [
            URLQueryItem(name: "action", value: "foryou"),
            URLQueryItem(name: "limit", value: String(limit)),
        ]
        if !exclude.isEmpty { items.append(URLQueryItem(name: "exclude", value: exclude.suffix(300).joined(separator: ","))) }
        items += filter.queryItems
        c.queryItems = items
        return try await get(c.url!)
    }

    /// Sends engagement events. Never throws.
    func sendEvents(_ events: [Taste.Event]) async {
        struct OK: Decodable {}
        _ = try? await post("events", ["events": events.map(\.json)]) as OK
    }

    /// Forgets what this install watched, liked and searched for "For you".
    func resetTaste() async throws {
        struct OK: Decodable {}
        _ = try await post("taste_reset", [:]) as OK
    }

    /// Credits a paid Checkout session to this device (safe to repeat).
    func claim(sessionID: String) async throws -> ClaimResult {
        try await post("claim", ["sessionId": sessionID])
    }

    /// Records (or removes) this install's thumbs-up. Returns the video's vote count.
    @discardableResult
    func vote(id: String, voter: String, on: Bool) async throws -> Int {
        var c = URLComponents(url: base, resolvingAgainstBaseURL: false)!
        c.queryItems = [URLQueryItem(name: "action", value: "vote")]
        var request = URLRequest(url: c.url!)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: ["id": id, "voter": voter, "on": on])
        let (data, response) = try await session.data(for: request)
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        struct VoteBody: Decodable { let votes: Int?; let error: String? }
        let body = try? JSONDecoder().decode(VoteBody.self, from: data)
        guard (200..<300).contains(code), let votes = body?.votes else {
            throw APIError.server(body?.error ?? "Couldn't record your vote.")
        }
        return votes
    }

    /// Random per-install id used for votes (not tied to a person).
    static var voterID: String {
        let key = "twitpic.voterID"
        if let id = UserDefaults.standard.string(forKey: key), UUID(uuidString: id) != nil { return id }
        let id = UUID().uuidString.lowercased()
        UserDefaults.standard.set(id, forKey: key)
        return id
    }

    private struct ErrorBody: Decodable {
        let error: String?
        let code: String?
        let balance: Int?
        let cost: Int?
    }

    /// Turns a non-2xx answer into an APIError (public for tests).
    static func error(status: Int, data: Data) -> APIError {
        guard let body = try? JSONDecoder().decode(ErrorBody.self, from: data), let message = body.error else {
            return .status(status)
        }
        switch body.code {
        case "coins": return .notEnoughCoins(balance: body.balance ?? 0, cost: body.cost ?? 1)
        case "cooldown": return .cooldown(message)
        case "unpaid": return .unpaid
        default: return .server(message)
        }
    }

    /// "Offline" only when the device has no connection. A dropped or timed-out connection is the
    /// server's (or the network's) fault, not the user's.
    static func error(for error: URLError) -> Error {
        switch error.code {
        case .notConnectedToInternet, .dataNotAllowed, .internationalRoamingOff: APIError.offline
        case .networkConnectionLost, .timedOut, .cannotConnectToHost, .cannotFindHost,
             .dnsLookupFailed, .secureConnectionFailed: APIError.dropped
        default: error
        }
    }

    /// GETs are retried once when a reused connection drops (iOS reports that as "connection lost").
    /// POSTs aren't: a search or refresh spends coins.
    private static func fetch(_ request: URLRequest, session: URLSession) async throws -> (Data, URLResponse) {
        do {
            return try await session.data(for: request)
        } catch let error as URLError where error.code == .networkConnectionLost && request.httpMethod ?? "GET" == "GET" {
            return try await session.data(for: request)
        }
    }

    func get<T: Decodable>(_ url: URL) async throws -> T {
        var request = URLRequest(url: url)
        request.timeoutInterval = 30
        return try await send(request)
    }

    func post<T: Decodable>(_ action: String, _ body: [String: Any]) async throws -> T {
        var request = URLRequest(url: actionURL(action))
        request.httpMethod = "POST"
        // A search can take a while: the server retries X's search provider when it is busy.
        request.timeoutInterval = 120
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: body)
        return try await send(request)
    }

    private func send<T: Decodable>(_ request: URLRequest) async throws -> T {
        var request = request
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(Self.voterID, forHTTPHeaderField: "X-Twitpic-Device")
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await Self.fetch(request, session: session)
        } catch let error as URLError {
            throw Self.error(for: error)
        }
        let code = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(code) else { throw Self.error(status: code, data: data) }
        return try JSON.decoder.decode(T.self, from: data)
    }
}
