import AVFoundation
import SwiftData
import SwiftUI
import UIKit

/// "For you": stored videos ranked for this install's taste, loaded in pages as the viewer swipes.
@MainActor
@Observable
final class LiveFeedModel {
    private(set) var videos: [Video] = []
    private(set) var isLoading = false
    private(set) var sourceOffline = false
    private(set) var refreshedAt: Date?
    private(set) var error: String?
    /// Bumped when the list starts over, so the view scrolls back to the top.
    private(set) var generation = 0
    private var busy = false
    /// When a page last came back empty: the server is fetching more then, so ask again after a while.
    private var emptyAt: Date?
    let api: APIClient

    init(api: APIClient = .shared) { self.api = api }

    /// Starts over with a fresh page (first load, pull to refresh, a paid refresh, a filter change).
    func reload(filter: ContentFilter) async {
        await load(filter: filter, reset: true)
    }

    /// The viewer has reached the last video: ask for the next page now, whatever the throttle says.
    func loadMoreAtEnd(filter: ContentFilter) async {
        await load(filter: filter, reset: false)
    }

    /// Videos per page, and how far from the end the next page is asked for: a page takes the server
    /// a few seconds, and a viewer flicking through can pass a video every second or two, so it starts
    /// early enough that the viewer doesn't reach the end and sit waiting.
    static let pageSize = 15
    static let prefetchAhead = 10

    /// Loads the next page once the viewer is `prefetchAhead` videos from the end.
    func loadMoreIfNeeded(current id: String?, filter: ContentFilter) async {
        guard emptyAt.map({ Date().timeIntervalSince($0) > 20 }) ?? true, let id, let i = videos.firstIndex(where: { $0.id == id }),
              i >= videos.count - Self.prefetchAhead else { return }
        await load(filter: filter, reset: false)
    }

    private func load(filter: ContentFilter, reset: Bool) async {
        guard !busy else { return }
        busy = true
        isLoading = videos.isEmpty
        defer { busy = false; isLoading = false }
        do {
            let page = try await api.forYou(limit: Self.pageSize, exclude: reset ? [] : videos.map(\.id), filter: filter)
            sourceOffline = page.error != nil
            refreshedAt = page.refreshedAt
            emptyAt = page.videos.isEmpty ? Date() : nil
            if reset {
                videos = page.videos
                generation += 1
            } else {
                videos = FeedMerge.merge(videos, page.videos).list
            }
            error = nil
        } catch is CancellationError {
        } catch {
            if videos.isEmpty { self.error = error.localizedDescription }
        }
    }
}

struct LiveFeedView: View {
    let isActive: Bool
    /// Off: only the video shows. A tap on the video turns the logo, buttons, caption and bars on or off.
    @Binding var chrome: Bool
    /// On while the viewer sits on the last video and the next page is on its way: the app shows a
    /// bar along the bottom edge, where the next video will come in.
    @Binding var loadingMore: Bool
    /// Switches to the Top tab (the error screen's second button).
    var onBrowseTop: () -> Void = {}
    @Environment(\.bottomBarHeight) private var barHeight
    @State private var model = LiveFeedModel()
    @State private var current: String?
    /// The "Sound on when opening a video" setting: off until the viewer taps for sound, which is remembered.
    @AppStorage(Settings.soundOnOpenKey) private var soundOn = false
    private var muted: Binding<Bool> { Binding(get: { !soundOn }, set: { soundOn = !$0 }) }
    @AppStorage(Settings.sensitiveKey) private var sensitiveLevel = ContentLevel.hide.rawValue
    @AppStorage(Settings.adultKey) private var adultLevel = ContentLevel.hide.rawValue
    @AppStorage(Settings.peopleKey) private var peopleLevel = PeopleFilter.all.rawValue
    @AppStorage(Settings.memesKey) private var memesLevel = ContentLevel.show.rawValue
    @AppStorage(Settings.violenceKey) private var violenceLevel = ContentLevel.show.rawValue
    @AppStorage(Settings.pairingKey) private var pairing = Pairing.straight.rawValue
    @AppStorage(Settings.adsKey) private var adsLevel = ContentLevel.hide.rawValue
    private var filter: ContentFilter { Settings.contentFilter(sensitive: sensitiveLevel, adult: adultLevel, people: peopleLevel,
                                                                   memes: memesLevel, violence: violenceLevel, ads: adsLevel, pairing: pairing) }
    @Environment(\.modelContext) private var context

    var body: some View {
        ZStack(alignment: .top) {
            Color.black.ignoresSafeArea()
            if model.isLoading {
                ProgressView().tint(.white).controlSize(.large).frame(maxHeight: .infinity)
            } else if let error = model.error {
                StatusView(
                    title: "Your feed is taking a while",
                    message: error,
                    icon: "IconOffline",
                    actionTitle: "Try again",
                    secondary: .init(title: "Browse Top instead", run: onBrowseTop)
                ) {
                    Task { await model.reload(filter: filter) }
                }
                .foregroundStyle(.white)
            } else if model.videos.isEmpty {
                StatusView(
                    title: model.sourceOffline ? "The video source is offline" : "Nothing here yet",
                    message: model.sourceOffline
                        ? "Your feed fills in as soon as X is reachable again."
                        : "New videos appear here as they take off.",
                    icon: model.sourceOffline ? "IconOffline" : "TabForYou",
                    actionTitle: "Try again"
                ) { Task { await model.reload(filter: filter) } }
            } else {
                feed
            }
            topBar
                .opacity(chrome ? 1 : 0)
                .allowsHitTesting(chrome)
                .accessibilityHidden(!chrome)
        }
        .preferredColorScheme(.dark)
        .toolbarBackground(.black, for: .tabBar)
        .toolbarBackground(.visible, for: .tabBar)
        .task(id: filter.rawValue) {
            await model.reload(filter: filter)
        }
        .onChange(of: current) { _, id in
            if let v = model.videos.first(where: { $0.id == id }) {
                APIClient.shared.recordView(v.id)
            }
            Task { await model.loadMoreIfNeeded(current: id, filter: filter) }
        }
        .onChange(of: model.generation) { _, _ in current = model.videos.first?.id }
        // On the last video there is nothing to swipe to: keep asking until the next page lands,
        // and say so with the loading bar meanwhile.
        .onChange(of: atEnd, initial: true) { _, end in loadingMore = end && isActive }
        .onChange(of: isActive) { _, active in loadingMore = atEnd && active }
        .task(id: atEnd) {
            guard atEnd else { return }
            while atEnd, !Task.isCancelled {
                await model.loadMoreAtEnd(filter: filter)
                try? await Task.sleep(for: .seconds(4))
            }
        }
        .onDisappear { loadingMore = false }
        // Loading, an error or an empty feed keep the bars, so the viewer can always get elsewhere.
        // Once videos arrive, only the video shows.
        .onChange(of: model.videos.isEmpty, initial: true) { _, empty in chrome = empty }
        .onChange(of: model.error != nil) { _, failed in if failed { chrome = true } }
    }

    /// The viewer is on the last video loaded so far.
    private var atEnd: Bool {
        guard !model.isLoading, model.error == nil, let last = model.videos.last?.id else { return false }
        return (current ?? model.videos.first?.id) == last
    }

    private var feed: some View {
        ScrollViewReader { proxy in
            ScrollView(.vertical) {
                LazyVStack(spacing: 0) {
                    ForEach(Array(model.videos.enumerated()), id: \.element.id) { i, video in
                        let active = isActive && video.id == (current ?? model.videos.first?.id)
                        let currentIndex = model.videos.firstIndex { $0.id == (current ?? model.videos.first?.id) } ?? 0
                        FeedCell(video: video, isActive: active, isNear: abs(i - currentIndex) <= 1, muted: muted,
                                 chrome: chrome, bottomInset: barHeight, waiting: active && atEnd) {
                            withAnimation(.easeInOut(duration: 0.2)) { chrome.toggle() }
                        }
                            .containerRelativeFrame([.horizontal, .vertical])
                            .id(video.id)
                    }
                }
                .scrollTargetLayout()
            }
            .scrollTargetBehavior(.paging)
            .scrollPosition(id: $current)
            .scrollIndicators(.hidden)
            // Full screen, under the hidden bars, so nothing moves when they come and go.
            .ignoresSafeArea()
            .onChange(of: model.generation) { _, _ in
                if let first = model.videos.first?.id { proxy.scrollTo(first, anchor: .top) }
            }
        }
    }

    private var topBar: some View {
        HStack(spacing: 8) {
            BrandMark(height: 20)
                .opacity(0.7)
                .shadow(radius: 4)
            Spacer()
                Button { soundOn.toggle() } label: {
                    Image(systemName: soundOn ? "speaker.wave.2.fill" : "speaker.slash.fill")
                        .font(.system(size: 17))
                        .foregroundStyle(.white)
                        .frame(width: 44, height: 44)
                        .background(.black.opacity(0.45), in: Circle())
                        .overlay(Circle().strokeBorder(.white.opacity(0.18)))
                }
                .accessibilityLabel(soundOn ? "Mute" : "Unmute")
                PaidRefreshButton(range: .live, refreshedAt: model.refreshedAt, dark: true) {
                    await model.reload(filter: filter)
                }
        }
        .padding(.horizontal, 16)
        // A soft shadow behind the header instead of a band, so the video runs to the top edge.
        .background(alignment: .top) {
            LinearGradient(colors: [.black.opacity(0.6), .black.opacity(0)], startPoint: .top, endPoint: .bottom)
                .frame(height: 160)
                .padding(.top, -60)
                .ignoresSafeArea(edges: .top)
                .allowsHitTesting(false)
        }
    }
}

private struct FeedCell: View {
    let video: Video
    @Environment(\.modelContext) private var context
    let isActive: Bool
    let isNear: Bool
    @Binding var muted: Bool
    let chrome: Bool
    /// Room for the search field and tabs while they show.
    let bottomInset: CGFloat
    /// The last video loaded, on screen while the next page is on its way: it loops by itself
    /// meanwhile, and that doesn't count toward the viewer's taste.
    var waiting = false
    let onTap: () -> Void
    @State private var looper: LoopingPlayer?
    /// True once the player has a frame to draw; until then the poster shows.
    @State private var frameReady = false
    @State private var tracker: WatchTracker?
    @State private var paused = false

    /// Vertical videos fill the screen (a sliver off the sides) so a swipe shows picture meeting
    /// picture; only wide ones, which would lose too much, sit in the middle on their glow.
    private var fills: Bool { video.video.aspectRatio <= 0.62 }

    var body: some View {
        ZStack {
            Color.black
            AmbientBackdrop(url: video.video.poster)
            Group {
                ZStack {
                    // The still stays until the video has a frame to show, so a video that is still
                    // starting shows its picture, not just the glow.
                    if !frameReady {
                        Color.clear.overlay {
                            AsyncImage(url: video.video.poster) { image in
                                if fills { image.resizable().scaledToFill() } else { image.resizable().scaledToFit() }
                            } placeholder: { Color.clear }
                        }
                    }
                    if let looper {
                        PlayerLayerView(
                            player: looper.player,
                            gravity: fills ? .resizeAspectFill : .resizeAspect,
                            background: .clear,
                            onReady: { frameReady = true }
                        )
                    }
                }
            }
            .clipped()
            // As a swipe brings this video in it fades up a little; leaving, it dims a little.
            .scrollTransition(.interactive, axis: .vertical) { content, phase in
                content.opacity(1 - min(abs(phase.value), 1) * 0.25)
            }
            .contentShape(Rectangle())
            .onTapGesture(perform: onTap)
            .accessibilityAddTraits(.isButton)
            .accessibilityLabel(chrome ? "Hide controls" : "Show controls")
            if chrome {
                LinearGradient(colors: [.clear, .black.opacity(0.75)], startPoint: .center, endPoint: .bottom)
                    .allowsHitTesting(false)
                if isActive, looper != nil {
                    Button(action: togglePause) {
                        Image(systemName: paused ? "play.fill" : "pause.fill")
                            .font(.system(size: 30))
                            .foregroundStyle(.white)
                            .frame(width: 72, height: 72)
                            .background(.black.opacity(0.35), in: Circle())
                    }
                    .accessibilityLabel(paused ? "Play" : "Pause")
                }
                overlay
            } else if paused && isActive {
                Image(systemName: "play.fill")
                    .font(.system(size: 56))
                    .foregroundStyle(.white.opacity(0.85))
                    .allowsHitTesting(false)
            }
        }
        // A 3-point line between one video and the next, the only gap a swipe shows.
        .overlay(alignment: .top) {
            Color.black.frame(height: 3).allowsHitTesting(false).accessibilityHidden(true)
        }
        .onChange(of: isNear, initial: true) { _, near in
            if near, looper == nil {
                frameReady = false
                looper = LoopingPlayer(url: video.video.url)
            }
            if !near { looper?.pause(); looper = nil; frameReady = false }
        }
        .onDisappear { tracker?.finish(); tracker = nil }
        .onChange(of: waiting, initial: true) { _, w in tracker?.hold(w) }
        .onChange(of: isActive, initial: true) { _, active in syncPlayback(active) }
        .onChange(of: looper == nil) { _, _ in syncPlayback(isActive) }
        .onChange(of: muted, initial: true) { _, m in
            if !m, isActive { AudioSession.useSound() }
            looper?.player.isMuted = m
        }
    }

    private func syncPlayback(_ active: Bool) {
        guard let looper else { return }
        looper.player.isMuted = muted
        if active {
            if !muted { AudioSession.useSound() }
            paused = false
            looper.play()
            if tracker == nil {
                // Watched lists only videos that really played for a while, not every one scrolled past.
                tracker = WatchTracker(video: video, player: looper.player) { [video, context] in
                    Library.recordWatch(video, in: context)
                }
                tracker?.hold(waiting)
            }
        } else {
            tracker?.finish()
            tracker = nil
            looper.pause()
            looper.restart()
        }
    }

    private func togglePause() {
        guard let looper else { return }
        if paused { looper.play() } else { looper.pause() }
        paused.toggle()
    }

    private var overlay: some View {
        HStack(alignment: .bottom, spacing: 12) {
            VStack(alignment: .leading, spacing: 8) {
                AuthorRow(video: video, dark: true)
                if !video.text.isEmpty {
                    Text(video.text).font(.system(size: 15)).lineLimit(3)
                }
            }
            .foregroundStyle(.white)
            .frame(maxWidth: .infinity, alignment: .leading)
            SideActions(video: video)
        }
        .padding(.horizontal, 16)
        // The feed runs under the home indicator, but the bar does not: it sits on the safe area,
        // tucked 14 pt into it. Lift the caption and buttons past all of that, then a clear 24 pt.
        .padding(.bottom, bottomInset + max(homeIndicator - 14, 0) + 24)
        .frame(maxHeight: .infinity, alignment: .bottom)
    }

    /// The window's bottom safe area (the home indicator), which this full-screen page ignores.
    private var homeIndicator: CGFloat {
        UIApplication.shared.connectedScenes
            .compactMap { ($0 as? UIWindowScene)?.keyWindow }
            .first?.safeAreaInsets.bottom ?? 0
    }
}

private struct SideActions: View {
    let video: Video
    @Environment(\.modelContext) private var context
    @Environment(\.openURL) private var openURL
    @Query private var liked: [SavedVideo]
    @AppStorage(Settings.showOnXKey) private var showOnX = false

    init(video: Video) {
        self.video = video
        let id = video.id
        _liked = Query(filter: #Predicate<SavedVideo> { $0.videoID == id })
    }

    var body: some View {
        let isLiked = !liked.isEmpty
        VStack(spacing: 16) {
            Button {
                Library.toggleLike(video, in: context)
            } label: {
                item(isLiked ? "TabHeartFill" : "TabHeart", Format.compact(video.stats.likes), tint: isLiked ? Theme.like : .white, size: 26)
            }
            .accessibilityLabel(isLiked ? "Unlike" : "Like")
            ShareLink(item: Shortlink.url(for: video)) { item("IconShare", "Share") }
                .simultaneousGesture(TapGesture().onEnded { Taste.track(.share, video.id) })
            if showOnX {
                Button {
                    Taste.track(.openX, video.id)
                    openURL(video.url)
                } label: { item("IconOpen", "Open", size: 22) }
                    .accessibilityLabel("Open on X")
            }
        }
        .buttonStyle(.plain)
    }

    private func item(_ icon: String, _ text: String, tint: Color = .white, size: CGFloat = 24) -> some View {
        VStack(spacing: 4) {
            XIcon(icon, size: size)
                .foregroundStyle(tint)
                .frame(width: 48, height: 48)
                .background(.black.opacity(0.45), in: Circle())
                .overlay(Circle().strokeBorder(.white.opacity(0.12)))
            Text(text).font(.system(size: 12, weight: .semibold)).foregroundStyle(.white)
        }
    }
}

/// The video's poster, blurred and darkened, filling the bars around a wide or short video so a
/// swipe never passes through an empty black screen.
struct AmbientBackdrop: View {
    let url: URL?

    var body: some View {
        Color.clear
            .overlay {
                AsyncImage(url: url) { image in
                    image.resizable().scaledToFill()
                } placeholder: {
                    Color.clear
                }
                .scaleEffect(1.25)
                .blur(radius: 40, opaque: true)
                .saturation(1.4)
                .brightness(-0.3)
            }
            .clipped()
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

/// A thin bar along the bottom edge, where the next video comes in: black, filling with white as
/// the next page loads. The wait has no real percentage, so it eases toward full and finishes when
/// the videos arrive (the bar is removed then).
struct LoadMoreBar: View {
    @State private var progress: CGFloat = 0.04

    /// Height of the bar's line.
    static let thickness: CGFloat = 2

    /// Distance from the screen's bottom edge that centres the bar between the tab icons and the
    /// home indicator. The tab row is tucked 14 pt into the home-indicator area and its 26 pt
    /// icons sit 9 pt up inside the 44 pt row; the indicator's top is about 13 pt up the screen.
    static func bottomOffset(homeIndicator: CGFloat) -> CGFloat {
        guard homeIndicator > 0 else { return 0 }
        let iconBottom = max(homeIndicator - 14, 0) + 9
        let indicatorTop: CGFloat = 13
        return max((iconBottom + indicatorTop) / 2 - thickness / 2, 0)
    }

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(.white.opacity(0.18))
                Capsule().fill(.white).frame(width: geo.size.width * progress)
            }
        }
        .frame(height: Self.thickness)
        .onAppear {
            withAnimation(.easeOut(duration: 2.5)) { progress = 0.6 }
            withAnimation(.easeOut(duration: 12).delay(2.5)) { progress = 0.92 }
        }
        .accessibilityElement()
        .accessibilityLabel("Loading more videos")
        .accessibilityAddTraits(.updatesFrequently)
    }
}
