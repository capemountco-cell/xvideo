import AVFoundation
import Foundation

/// Engagement signals for "For you", batched and sent to the server every few seconds and when the
/// app goes to the background. Safe to call from anywhere.
enum Taste {
    enum Kind: String, Sendable {
        case watch, skip, like, unlike, share, search
        case openX = "open_x"
    }

    struct Event: Sendable {
        let kind: Kind
        let id: String?
        let value: Double?
        let q: String?

        var json: [String: Any] {
            var o: [String: Any] = ["kind": kind.rawValue]
            if let id { o["id"] = id }
            if let value { o["value"] = value }
            if let q { o["q"] = q }
            return o
        }
    }

    /// A quick skip is leaving within this many seconds.
    static let skipSeconds: Double = 2
    /// Seconds a video must really play before it goes in Watched (scrolling past doesn't count).
    static let watchedSeconds: Double = 6

    static func track(_ kind: Kind, _ id: String? = nil, value: Double? = nil, q: String? = nil) {
        let e = Event(kind: kind, id: id, value: value, q: q)
        Task { @MainActor in Queue.shared.add(e) }
    }

    static func flush() {
        Task { @MainActor in Queue.shared.flush() }
    }

    @MainActor
    final class Queue {
        static let shared = Queue()
        private var events: [Event] = []
        private var timer: Task<Void, Never>?

        func add(_ e: Event) {
            events.append(e)
            if events.count >= 20 { flush(); return }
            if timer == nil {
                timer = Task { [weak self] in
                    try? await Task.sleep(for: .seconds(4))
                    self?.flush()
                }
            }
        }

        func flush() {
            timer?.cancel()
            timer = nil
            guard !events.isEmpty else { return }
            let batch = Array(events.prefix(50))
            events.removeFirst(batch.count)
            Task.detached { await APIClient.shared.sendEvents(batch) }
            if !events.isEmpty { flush() }
        }
    }
}

/// Measures one viewing of a video: how much of it played (loops count again) and how long it was on
/// screen. `finish()` records a quick skip or a watch with the share played (2 = watched twice).
@MainActor
final class WatchTracker {
    private let id: String
    private let duration: Double?
    private weak var player: AVPlayer?
    private var observer: Any?
    private let start = Date()
    private var played: Double = 0
    private var last: Double
    private var done = false
    private let onWatched: (() -> Void)?
    private var watchedFired = false
    /// While the feed sits on its last video waiting for the next page, the video loops on its own:
    /// that time says nothing about the viewer's taste, so it isn't counted.
    private var holding = false
    private var held = false

    /// `onWatched` runs once, when the video has really played for `Taste.watchedSeconds`.
    init(video: Video, player: AVPlayer, onWatched: (() -> Void)? = nil) {
        self.onWatched = onWatched
        id = video.id
        duration = video.video.durationMs.map { Double($0) / 1000 }
        self.player = player
        last = player.currentTime().seconds
        observer = player.addPeriodicTimeObserver(
            forInterval: CMTime(seconds: 0.5, preferredTimescale: 600), queue: .main
        ) { [weak self] time in
            MainActor.assumeIsolated { self?.tick(time.seconds) }
        }
    }

    /// On while the feed is waiting for more videos with this one on screen (see `holding`).
    func hold(_ on: Bool) {
        holding = on
        if on { held = true }
    }

    private func tick(_ t: Double) {
        guard t.isFinite else { return }
        let d = t - last
        last = t
        if holding { return }
        if d > 0, d < 2 { played += d }
        if !watchedFired, played >= Taste.watchedSeconds {
            watchedFired = true
            onWatched?()
        }
    }

    func finish() {
        guard !done else { return }
        done = true
        if let observer { player?.removeTimeObserver(observer) }
        observer = nil
        let seconds = Date().timeIntervalSince(start)
        // Flicked past before it could be seen: no signal either way.
        if seconds < 0.4 { return }
        // It sat waiting for the next page for a while: only what played outside that counts, as a
        // watch (leaving a video that was stuck on screen isn't a skip).
        if held {
            let itemDuration = player?.currentItem?.duration.seconds
            guard played >= 0.5, let dur = duration ?? itemDuration, dur.isFinite, dur > 0 else { return }
            Taste.track(.watch, id, value: (min(played, dur) / dur * 100).rounded() / 100)
            return
        }
        if seconds < Taste.skipSeconds {
            Taste.track(.skip, id)
            return
        }
        let itemDuration = player?.currentItem?.duration.seconds
        guard let dur = duration ?? itemDuration, dur.isFinite, dur > 0 else { return }
        Taste.track(.watch, id, value: (played / dur * 100).rounded() / 100)
    }
}
