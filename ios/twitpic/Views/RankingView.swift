import SwiftData
import SwiftUI

@MainActor
@Observable
final class RankingModel {
    var range: TimeRange = .day
    var sort: SortOrder = .trending
    private(set) var videos: [Video] = []
    private(set) var refreshedAt: Date?
    private(set) var sourceOffline = false
    private(set) var error: String?
    private(set) var isLoading = false
    private(set) var isLoadingMore = false
    private(set) var nextOffset: Int?
    private var loadedKey = ""

    let api: APIClient
    init(api: APIClient = .shared) { self.api = api }

    var key: String { "\(range.rawValue)|\(sort.rawValue)" }

    func load(filter: ContentFilter, force: Bool = false) async {
        let key = self.key + "|\(filter.rawValue)"
        if !force, key == loadedKey, !videos.isEmpty { return }
        if key != loadedKey { videos = []; nextOffset = nil }
        isLoading = videos.isEmpty
        defer { isLoading = false }
        do {
            let page = try await api.feed(range: range, sort: sort, offset: 0, limit: 30, filter: filter)
            guard key == self.key + "|\(filter.rawValue)" else { return } // the user switched tabs meanwhile
            videos = page.videos
            nextOffset = page.nextOffset
            loadMoreFailures = 0
            refreshedAt = page.refreshedAt
            sourceOffline = page.error != nil
            error = nil
            loadedKey = key
        } catch is CancellationError {
        } catch let e as URLError where e.code == .cancelled {
        } catch {
            if videos.isEmpty { self.error = error.localizedDescription }
        }
    }

    /// Failed next-page requests in a row; each one re-arms the spinner's request after a pause.
    private(set) var loadMoreFailures = 0

    func loadMore(filter: ContentFilter) async {
        guard let offset = nextOffset, !isLoadingMore else { return }
        isLoadingMore = true
        defer { isLoadingMore = false }
        do {
            let page = try await api.feed(range: range, sort: sort, offset: offset, limit: 30, filter: filter)
            guard offset == nextOffset else { return } // a reload replaced the list meanwhile
            videos = FeedMerge.merge(videos, page.videos).list
            nextOffset = page.nextOffset
            loadMoreFailures = 0
        } catch is CancellationError {
        } catch let e as URLError where e.code == .cancelled {
        } catch {
            loadMoreFailures += 1
        }
    }
}

struct PlayerTarget: Identifiable {
    let videos: [Video]
    let index: Int
    var id: String { videos[index].id }
}

struct RankingView: View {
    @State private var model = RankingModel()
    @State private var player: PlayerTarget?
    /// True while this tab is hidden behind another one.
    @Environment(\.previewsPaused) private var tabHidden
    @Environment(\.bottomBarHeight) private var barHeight
    @State private var showSettings = false
    @AppStorage(Settings.sensitiveKey) private var sensitiveLevel = ContentLevel.hide.rawValue
    @AppStorage(Settings.adultKey) private var adultLevel = ContentLevel.hide.rawValue
    @AppStorage(Settings.peopleKey) private var peopleLevel = PeopleFilter.all.rawValue
    @AppStorage(Settings.memesKey) private var memesLevel = ContentLevel.show.rawValue
    @AppStorage(Settings.violenceKey) private var violenceLevel = ContentLevel.show.rawValue
    @AppStorage(Settings.pairingKey) private var pairing = Pairing.straight.rawValue
    @AppStorage(Settings.adsKey) private var adsLevel = ContentLevel.hide.rawValue
    @AppStorage(Settings.tallOnlyKey) private var tallOnly = false
    @Query private var liked: [SavedVideo]
    /// Videos already liked when this list loaded: Likes has them, so Top leaves them out. One liked
    /// while browsing stays put (with its filled heart) until the list loads again.
    @State private var likedBefore: Set<String> = []
    /// Next pages in a row that added nothing to what is shown.
    @State private var blankPages = 0
    private static let maxBlankPages = 3

    /// The next page, counting it as blank when none of its videos shows.
    private func loadMore() async {
        let before = shown.count
        await model.loadMore(filter: filter)
        blankPages = shown.count > before ? 0 : blankPages + 1
    }
    private var filter: ContentFilter { Settings.contentFilter(sensitive: sensitiveLevel, adult: adultLevel, people: peopleLevel,
                                                                   memes: memesLevel, violence: violenceLevel, ads: adsLevel, pairing: pairing) }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    header
                    content.padding(16)
                }
            }
            .contentMargins(.bottom, barHeight)
            .refreshable {
                likedBefore = Set(liked.map(\.videoID))
                await model.load(filter: filter, force: true)
            }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { BrandMark(height: 22) }
                ToolbarItem(placement: .topBarTrailing) {
                    HStack(spacing: 8) {
                        Button { showSettings = true } label: {
                            XIcon("IconSliders", size: 20)
                                .foregroundStyle(.primary)
                                .frame(width: 44, height: 44)
                                .background(Theme.surface, in: Circle())
                                .overlay(Circle().strokeBorder(Theme.line))
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Settings")
                        PaidRefreshButton(range: model.range, refreshedAt: model.refreshedAt, pill: true) {
                            await model.load(filter: filter, force: true)
                        }
                    }
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .roomyHeader()
            .sheet(isPresented: $showSettings) { SettingsView() }
            .environment(\.previewsPaused, tabHidden || player != nil)
            .fullScreenCover(item: $player) { target in
                PlayerScreen(videos: target.videos, startIndex: target.index)
            }
            // A list that starts over (another sort, range or filter) gets the automatic pages back.
            .onChange(of: model.key + filter.rawValue + "\(tallOnly)") { _, _ in blankPages = 0 }
            .task(id: model.key + filter.rawValue) {
                likedBefore = Set(liked.map(\.videoID))
                await model.load(filter: filter)
            }
            .task {
                // Rankings refresh daily on the server (or when someone pays); pick that up while the screen is up.
                while !Task.isCancelled {
                    try? await Task.sleep(for: .seconds(120))
                    if Task.isCancelled { break }
                    // Reloading puts the list back to its first page, so it waits while the viewer is
                    // further down; pulling to refresh still reloads.
                    guard model.videos.count <= 30 else { continue }
                    await model.load(filter: filter, force: true)
                }
            }
        }
    }

    /// The time range and the sort menu on one line (the paid refresh lives in the toolbar).
    private var header: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 8) {
                PillSegmented(options: TimeRange.allCases, selection: $model.range, label: \.label)
                    .accessibilityLabel("Time range")
                Spacer(minLength: 0)
                Menu {
                    Picker("Sort by", selection: $model.sort) {
                        ForEach(SortOrder.menuCases) { Text($0.label).tag($0) }
                    }
                    Toggle(isOn: $tallOnly) { Label("Portrait Only", systemImage: "rectangle.portrait") }
                } label: {
                    HStack(spacing: 6) {
                        if tallOnly {
                            Image(systemName: "rectangle.portrait.fill").font(.system(size: 13))
                        } else {
                            XIcon("IconSort", size: 16)
                        }
                        Text(model.sort.label)
                        Image(systemName: "chevron.down").font(.system(size: 11, weight: .bold)).foregroundStyle(Theme.muted)
                    }
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(.primary)
                    .padding(.horizontal, 11)
                    .frame(minHeight: 42)
                    .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Theme.line))
                    .contentShape(Rectangle())
                }
                .fixedSize()
                .accessibilityLabel("Sort by \(model.sort.label)\(tallOnly ? ", tall videos only" : "")")
            }
        }
        .padding(.horizontal, 16)
        .padding(.top, 8)
    }

    /// The ranking as shown: without videos liked before it loaded, and with "Portrait Only" on, just
    /// the portrait videos.
    private var shown: [Video] {
        model.videos.filter { !likedBefore.contains($0.id) && (!tallOnly || $0.video.aspectRatio < 0.9) }
    }

    @ViewBuilder private var content: some View {
        if model.isLoading {
            SkeletonGrid()
        } else if let error = model.error {
            StatusView(title: "Couldn't load the ranking", message: error, actionTitle: "Try again") {
                Task { await model.load(filter: filter, force: true) }
            }
        } else if model.videos.isEmpty {
            StatusView(
                title: model.sourceOffline ? "The live source is offline" : "No videos yet",
                message: model.sourceOffline
                    ? "xvideo couldn't reach X just now. The ranking fills in automatically as soon as it's back."
                    : "Nothing has crossed the like threshold in this window yet. Try a longer range.",
                systemImage: model.sourceOffline ? "antenna.radiowaves.left.and.right.slash" : "film.stack",
                actionTitle: "Check again"
            ) {
                Task { await model.load(filter: filter, force: true) }
            }
        } else {
            let list = shown
            if list.isEmpty && tallOnly {
                StatusView(
                    title: "No tall videos here yet",
                    message: "None of the videos loaded so far are vertical. Try another time range, or turn off Portrait Only.",
                    systemImage: "rectangle.portrait",
                    actionTitle: "Show all videos"
                ) { tallOnly = false }
            }
            VideoGrid(videos: list, showRank: model.sort.showsRank) { index in
                player = PlayerTarget(videos: list, index: index)
            }
            if let next = model.nextOffset {
                if blankPages >= Self.maxBlankPages {
                    // Pages keep coming back with nothing to show (Portrait Only hides them all): stop
                    // asking on our own, or the whole ranking downloads in the background.
                    Button("Load more") {
                        blankPages = 0
                        Task { await loadMore() }
                    }
                    .buttonStyle(.bordered)
                    .frame(maxWidth: .infinity, minHeight: 60)
                } else {
                    // Keyed by the next page and the failures so far: the spinner stays on screen while
                    // pages arrive, and a plain .task would ask only once (the list stopped at 60).
                    // Nothing loads while the tab is hidden behind another one.
                    ProgressView()
                        .frame(maxWidth: .infinity, minHeight: 60)
                        .task(id: "\(next)-\(model.loadMoreFailures)-\(tabHidden)") {
                            guard !tabHidden else { return }
                            if model.loadMoreFailures > 0 {
                                try? await Task.sleep(for: .seconds(min(2 * model.loadMoreFailures, 20)))
                                if Task.isCancelled { return }
                            }
                            await loadMore()
                        }
                }
            }
        }
    }
}

/// The "xvideo" wordmark (bold italic, white), at the leading edge of the top bar.
struct BrandMark: View {
    var height: CGFloat = 24
    var body: some View {
        Image("Wordmark")
            .resizable()
            .scaledToFit()
            .frame(height: height)
            .accessibilityLabel("xvideo")
            .accessibilityAddTraits(.isHeader)
    }
}
