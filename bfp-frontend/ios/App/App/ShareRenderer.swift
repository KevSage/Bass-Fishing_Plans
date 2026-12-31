import Foundation
import AVFoundation
import CoreImage
import ImageIO

/// Share video (Dec 31 2026, ChatGPT social v2 boards): makes a new MP4 for sharing from a saved clip.
/// The saved clip is never changed.
///
/// The web view works out the whole recipe (output size, where the picture sits, the overlay
/// pictures and when they show) and draws the overlays at output size. The preview uses the same
/// recipe, so what the angler sees is what gets made. Here we only composite:
///   background (an enlarged, blurred, darkened copy of the same frame, "Fit" only)
///   → the upright picture in its rectangle → each overlay at its opacity for that moment
///   → an optional closing card after the last source frame.
///
/// Privacy: the output is built from the picture and (optionally) the original sound only. No
/// metadata track, location, capture date or device details are copied, and export metadata is empty.
public final class ShareRenderer: @unchecked Sendable {
    public struct Layer {
        public let image: CIImage
        public let start: Double, end: Double, fadeIn: Double, fadeOut: Double

        /// Opacity at time t (0 outside the window).
        func alpha(at t: Double) -> Double {
            guard t >= start, t < end else { return 0 }
            var a = 1.0
            if fadeIn > 0 { a = min(a, (t - start) / fadeIn) }
            if fadeOut > 0 { a = min(a, (end - t) / fadeOut) }
            return max(0, min(1, a))
        }
    }

    public struct Recipe {
        public let width: Int, height: Int
        /// The upright picture's rectangle in output pixels, top-left origin. May extend past the frame (Fill).
        public let fg: CGRect
        public let blurBackground: Bool
        public let audio: Bool
        /// Seconds of closing card appended after the last source frame (0 = none).
        public let closing: Double
        public let layers: [Layer]
        /// Drawn alone during the closing seconds.
        public let closingLayer: CIImage?
    }

    public struct Output {
        public let url: URL, bytes: Int, duration: Double, width: Int, height: Int, audio: Bool
    }

    public enum ShareError: LocalizedError {
        case noVideo, diskFull, cancelled, failed(String), invalid(String)
        public var errorDescription: String? {
            switch self {
            case .noVideo: return "This clip has no video."
            case .diskFull: return "More space needed."
            case .cancelled: return "Cancelled."
            case .failed(let m): return "The video couldn't be made (\(m))."
            case .invalid(let m): return "The finished video didn't check out (\(m))."
            }
        }
    }

    private var session: AVAssetExportSession?
    private var cancelled = false
    private let lock = NSLock()

    public init() {}

    public func cancel() {
        lock.lock(); cancelled = true; lock.unlock()
        session?.cancelExport()
    }

    private var isCancelled: Bool { lock.lock(); defer { lock.unlock() }; return cancelled }

    /// Decodes an overlay PNG into a Core Image image at output size.
    public static func overlay(png: Data) -> CIImage? {
        guard let src = CGImageSourceCreateWithData(png as CFData, nil),
              let cg = CGImageSourceCreateImageAtIndex(src, 0, nil) else { return nil }
        return CIImage(cgImage: cg)
    }

    public func render(source: URL, recipe: Recipe, to out: URL, progress: ((Double) -> Void)? = nil) async throws -> Output {
        let asset = AVURLAsset(url: source, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        guard let vSrc = try await asset.loadTracks(withMediaType: .video).first else { throw ShareError.noVideo }
        let (srcRange, transform, fps) = try await vSrc.load(.timeRange, .preferredTransform, .nominalFrameRate)
        let aSrc = recipe.audio ? try await asset.loadTracks(withMediaType: .audio).first : nil

        // Only the picture (and sound when asked) go into the new movie: no metadata tracks
        let comp = AVMutableComposition()
        guard let vTrack = comp.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid) else {
            throw ShareError.failed("video track")
        }
        let span = CMTimeRange(start: .zero, duration: srcRange.duration)
        try vTrack.insertTimeRange(CMTimeRange(start: srcRange.start, duration: srcRange.duration), of: vSrc, at: .zero)
        let dur = srcRange.duration
        let closing = CMTime(seconds: recipe.closing, preferredTimescale: 600)
        if recipe.closing > 0 {
            // Export drops empty time at the end, so the closing seconds hold the last tenth of a second
            // stretched (never shown: the compositor draws only the card there)
            let tail = CMTime(seconds: min(0.1, dur.seconds / 2), preferredTimescale: 600)
            try vTrack.insertTimeRange(CMTimeRange(start: CMTimeSubtract(CMTimeRangeGetEnd(srcRange), tail), duration: tail), of: vSrc, at: dur)
            vTrack.scaleTimeRange(CMTimeRange(start: dur, duration: tail), toDuration: closing)
        }

        var audioMix: AVMutableAudioMix?
        var hasAudio = false
        if let aSrc, let aTrack = comp.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid) {
            let aRange = try await aSrc.load(.timeRange)
            let take = CMTimeRangeGetIntersection(aRange, otherRange: srcRange)
            if take.duration.seconds > 0 {
                try aTrack.insertTimeRange(take, of: aSrc, at: CMTimeSubtract(take.start, srcRange.start))
                hasAudio = true
                if recipe.closing > 0 {
                    // Fade the original sound to silence before the closing card
                    let fade = CMTime(seconds: min(0.4, dur.seconds / 4), preferredTimescale: 600)
                    let p = AVMutableAudioMixInputParameters(track: aTrack)
                    p.setVolumeRamp(fromStartVolume: 1, toEndVolume: 0, timeRange: CMTimeRange(start: CMTimeSubtract(dur, fade), duration: fade))
                    let mix = AVMutableAudioMix(); mix.inputParameters = [p]
                    audioMix = mix
                }
            } else {
                comp.removeTrack(aTrack)
            }
        }

        let video = AVMutableVideoComposition()
        video.customVideoCompositorClass = ShareCompositor.self
        video.renderSize = CGSize(width: recipe.width, height: recipe.height)
        let rate = fps > 0 ? min(Double(fps), 60) : 30
        video.frameDuration = CMTime(value: 1, timescale: CMTimeScale(rate.rounded()))
        // The social copy is SDR Rec. 709 (saved clips are already 8-bit SDR from the trimmer)
        video.colorPrimaries = AVVideoColorPrimaries_ITU_R_709_2
        video.colorTransferFunction = AVVideoTransferFunction_ITU_R_709_2
        video.colorYCbCrMatrix = AVVideoYCbCrMatrix_ITU_R_709_2
        var instructions = [ShareInstruction(range: span, track: vTrack.trackID, recipe: recipe, transform: transform)]
        if recipe.closing > 0 {
            instructions.append(ShareInstruction(range: CMTimeRange(start: dur, duration: closing), track: nil, recipe: recipe, transform: transform))
        }
        video.instructions = instructions

        try? FileManager.default.removeItem(at: out)
        guard let session = AVAssetExportSession(asset: comp, presetName: AVAssetExportPresetHighestQuality) else {
            throw ShareError.failed("export")
        }
        session.outputURL = out
        session.outputFileType = .mp4
        session.videoComposition = video
        session.audioMix = audioMix
        session.shouldOptimizeForNetworkUse = true
        session.metadata = []
        session.metadataItemFilter = AVMetadataItemFilter.forSharing()
        session.timeRange = CMTimeRange(start: .zero, duration: CMTimeAdd(dur, recipe.closing > 0 ? closing : .zero))
        self.session = session
        if isCancelled { throw ShareError.cancelled }

        let poll = DispatchSource.makeTimerSource(queue: .global(qos: .utility))
        poll.schedule(deadline: .now(), repeating: .milliseconds(200))
        poll.setEventHandler { progress?(Double(session.progress)) }
        poll.resume()
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            session.exportAsynchronously { done.resume() }
        }
        poll.cancel()

        switch session.status {
        case .completed: break
        case .cancelled:
            try? FileManager.default.removeItem(at: out)
            throw ShareError.cancelled
        default:
            try? FileManager.default.removeItem(at: out)
            if Self.isDiskFull(session.error) { throw ShareError.diskFull }
            throw ShareError.failed(session.error?.localizedDescription ?? "export")
        }
        progress?(1)

        // Check the finished file before anyone gets it
        let made = AVURLAsset(url: out)
        let madeDur = try await made.load(.duration).seconds
        let expected = dur.seconds + recipe.closing
        let vOut = try await made.loadTracks(withMediaType: .video)
        let aOut = try await made.loadTracks(withMediaType: .audio)
        let extra = try await made.loadTracks(withMediaType: .metadata)
        func fail(_ m: String) throws -> Never { try? FileManager.default.removeItem(at: out); throw ShareError.invalid(m) }
        if vOut.isEmpty { try fail("no picture") }
        if abs(madeDur - expected) > 0.35 { try fail(String(format: "length %.2f s, expected %.2f s", madeDur, expected)) }
        if hasAudio != !aOut.isEmpty { try fail("sound") }
        if !extra.isEmpty { try fail("extra data") }
        let bytes = ((try? FileManager.default.attributesOfItem(atPath: out.path))?[.size] as? Int) ?? 0
        return Output(url: out, bytes: bytes, duration: madeDur, width: recipe.width, height: recipe.height, audio: hasAudio)
    }

    static func isDiskFull(_ error: Error?) -> Bool {
        guard let ns = error as NSError? else { return false }
        if ns.domain == AVFoundationErrorDomain && ns.code == AVError.Code.diskFull.rawValue { return true }
        if ns.domain == NSCocoaErrorDomain && ns.code == NSFileWriteOutOfSpaceError { return true }
        if let under = ns.userInfo[NSUnderlyingErrorKey] as? NSError { return isDiskFull(under) }
        return false
    }
}

// MARK: - Compositor

final class ShareInstruction: NSObject, AVVideoCompositionInstructionProtocol {
    let timeRange: CMTimeRange
    let enablePostProcessing = false
    let containsTweening = true
    let requiredSourceTrackIDs: [NSValue]?
    let passthroughTrackID = kCMPersistentTrackID_Invalid
    let track: CMPersistentTrackID?
    let recipe: ShareRenderer.Recipe
    let orientation: CGImagePropertyOrientation

    init(range: CMTimeRange, track: CMPersistentTrackID?, recipe: ShareRenderer.Recipe, transform: CGAffineTransform) {
        self.timeRange = range
        self.track = track
        self.requiredSourceTrackIDs = track.map { [NSNumber(value: $0)] }
        self.recipe = recipe
        self.orientation = Self.orientation(transform)
    }

    /// The camera's rotation as an image orientation (portrait phone video is stored sideways).
    static func orientation(_ t: CGAffineTransform) -> CGImagePropertyOrientation {
        if t.a == 0 && t.b == 1 && t.c == -1 && t.d == 0 { return .right }
        if t.a == 0 && t.b == -1 && t.c == 1 && t.d == 0 { return .left }
        if t.a == -1 && t.b == 0 && t.c == 0 && t.d == -1 { return .down }
        return .up
    }
}

final class ShareCompositor: NSObject, AVVideoCompositing {
    private let queue = DispatchQueue(label: "share.compositor")
    private let context = CIContext(options: [
        .workingColorSpace: CGColorSpace(name: CGColorSpace.linearSRGB)!,
        .outputColorSpace: CGColorSpace(name: CGColorSpace.itur_709)!,
        .cacheIntermediates: false,
    ])
    private let outSpace = CGColorSpace(name: CGColorSpace.itur_709)!

    var sourcePixelBufferAttributes: [String: Any]? {
        [kCVPixelBufferPixelFormatTypeKey as String: [kCVPixelFormatType_32BGRA], kCVPixelBufferIOSurfacePropertiesKey as String: [:]]
    }
    var requiredPixelBufferAttributesForRenderContext: [String: Any] {
        [kCVPixelBufferPixelFormatTypeKey as String: [kCVPixelFormatType_32BGRA], kCVPixelBufferIOSurfacePropertiesKey as String: [:]]
    }

    func renderContextChanged(_ newRenderContext: AVVideoCompositionRenderContext) {}

    func startRequest(_ request: AVAsynchronousVideoCompositionRequest) {
        queue.async {
            guard let ins = request.videoCompositionInstruction as? ShareInstruction,
                  let out = request.renderContext.newPixelBuffer() else {
                request.finish(with: NSError(domain: "ShareCompositor", code: 1)); return
            }
            let r = ins.recipe
            let W = CGFloat(r.width), H = CGFloat(r.height)
            let frame = CGRect(x: 0, y: 0, width: W, height: H)
            let t = request.compositionTime.seconds
            var image = CIImage(color: CIColor(red: 0.031, green: 0.059, blue: 0.094)).cropped(to: frame)

            if let id = ins.track, let buf = request.sourceFrame(byTrackID: id) {
                var src = CIImage(cvPixelBuffer: buf).oriented(ins.orientation)
                src = src.transformed(by: CGAffineTransform(translationX: -src.extent.minX, y: -src.extent.minY))
                let sw = src.extent.width, sh = src.extent.height
                if sw > 0, sh > 0 {
                    if r.blurBackground {
                        // Same frame, enlarged to cover, blurred at quarter size, darkened
                        let k = max(W / sw, H / sh) / 4
                        let small = src.transformed(by: CGAffineTransform(scaleX: k, y: k))
                        let bw = small.extent.width, bh = small.extent.height
                        let blurred = small.clampedToExtent()
                            .applyingGaussianBlur(sigma: Double(W / 4) * 0.035)
                            .cropped(to: small.extent)
                            .applyingFilter("CIColorControls", parameters: [kCIInputBrightnessKey: -0.18, kCIInputSaturationKey: 0.9])
                            .transformed(by: CGAffineTransform(scaleX: 4, y: 4))
                            .transformed(by: CGAffineTransform(translationX: (W - bw * 4) / 2, y: (H - bh * 4) / 2))
                        image = blurred.composited(over: image)
                    }
                    // The picture in its rectangle (recipe uses top-left origin; Core Image uses bottom-left)
                    let fg = src
                        .transformed(by: CGAffineTransform(scaleX: r.fg.width / sw, y: r.fg.height / sh))
                        .transformed(by: CGAffineTransform(translationX: r.fg.minX, y: H - r.fg.minY - r.fg.height))
                    image = fg.composited(over: image)
                }
                for layer in r.layers {
                    let a = layer.alpha(at: t)
                    if a <= 0 { continue }
                    let over = layer.image.composited(over: image)
                    image = a >= 1 ? over : image.applyingFilter("CIDissolveTransition", parameters: [
                        kCIInputTargetImageKey: over, kCIInputTimeKey: a,
                    ])
                }
            } else if let card = r.closingLayer {
                // Closing card: fades in over 0.25 s from the last frame's ink
                let into = t - (ins.timeRange.start.seconds)
                let a = min(1, max(0, into / 0.25))
                let over = card.composited(over: image)
                image = a >= 1 ? over : image.applyingFilter("CIDissolveTransition", parameters: [
                    kCIInputTargetImageKey: over, kCIInputTimeKey: a,
                ])
            }

            self.context.render(image.cropped(to: frame), to: out, bounds: frame, colorSpace: self.outSpace)
            request.finish(withComposedVideoFrame: out)
        }
    }

    func cancelAllPendingVideoCompositionRequests() {
        queue.sync {}
    }
}
