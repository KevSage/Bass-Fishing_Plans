import Foundation
import AVFoundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

/// Catch Highlights: trims and compresses a clip on the phone (no Capacitor or UIKit here,
/// so it can be tested on a Mac).
///
/// - Cuts [start, end] (at most `maxSeconds`) from the source; the original is untouched.
/// - Fits the upright picture inside 1920×1080 (portrait stays portrait), never upscales.
/// - H.264 High at ~5 Mbps for 1080p (scaled down for smaller frames), AAC 128 kbps or no audio.
/// - moov at the front (`shouldOptimizeForNetworkUse`) so playback starts before the whole file
///   arrives and the server can read the duration from the first bytes.
/// - Reads and writes sample by sample: the video never sits in memory or crosses the web view.
public final class ClipExporter: @unchecked Sendable {
    public struct Output {
        public let url: URL
        public let bytes: Int
        public let duration: Double
        public let width: Int
        public let height: Int
    }

    public enum ExportError: LocalizedError {
        case noVideo, badRange, cannotRead(String), cannotWrite(String), failed(String), cancelled
        public var errorDescription: String? {
            switch self {
            case .noVideo: return "This file has no video."
            case .badRange: return "Choose a part of the video to keep."
            case .cannotRead(let m): return "The video couldn't be read (\(m))."
            case .cannotWrite(let m): return "The clip couldn't be saved (\(m))."
            case .failed(let m): return "The clip couldn't be saved (\(m))."
            case .cancelled: return "Cancelled."
            }
        }
    }

    public static let maxSeconds = 30.0
    public static let maxLong = 1920.0
    public static let maxShort = 1080.0
    public static let bitrate1080 = 5_000_000.0

    /// Upright display size of a track (after its orientation transform).
    public static func displaySize(natural: CGSize, transform: CGAffineTransform) -> CGSize {
        let r = CGRect(origin: .zero, size: natural).applying(transform)
        return CGSize(width: abs(r.width), height: abs(r.height))
    }

    /// Output size: the upright size scaled to fit 1920×1080 (either orientation), even numbers, no upscaling.
    public static func outputSize(display: CGSize) -> CGSize {
        let long = max(display.width, display.height), short = min(display.width, display.height)
        guard long > 0, short > 0 else { return .zero }
        let scale = min(1.0, maxLong / long, maxShort / short)
        func even(_ v: Double) -> Double { max(2, (v * scale / 2).rounded() * 2) }
        return CGSize(width: even(display.width), height: even(display.height))
    }

    public static func bitrate(for size: CGSize) -> Int {
        let share = (size.width * size.height) / (1920.0 * 1080.0)
        return Int(max(1_500_000, min(bitrate1080, bitrate1080 * share)))
    }

    private let lock = NSLock()
    private var reader: AVAssetReader?
    private var writer: AVAssetWriter?
    private var cancelled = false

    public init() {}

    public func cancel() {
        lock.lock(); cancelled = true; lock.unlock()
        reader?.cancelReading()
        writer?.cancelWriting()
    }

    /// Exports the clip. `progress` gets 0…1 (any queue).
    public func export(source: URL, start: Double, end: Double, audio: Bool, to out: URL,
                       progress: ((Double) -> Void)? = nil) async throws -> Output {
        let asset = AVURLAsset(url: source, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        let total = try await asset.load(.duration).seconds
        let s = max(0, min(start, total)), e = min(end, total, s + Self.maxSeconds)
        guard e - s >= 0.5 else { throw ExportError.badRange }
        let range = CMTimeRange(start: CMTime(seconds: s, preferredTimescale: 600),
                                end: CMTime(seconds: e, preferredTimescale: 600))

        guard let vTrack = try await asset.loadTracks(withMediaType: .video).first else { throw ExportError.noVideo }
        let (natural, transform, fps) = try await vTrack.load(.naturalSize, .preferredTransform, .nominalFrameRate)
        let display = Self.displaySize(natural: natural, transform: transform)
        let size = Self.outputSize(display: display)
        guard size.width > 0 else { throw ExportError.noVideo }
        let aTrack = audio ? try await asset.loadTracks(withMediaType: .audio).first : nil

        // Upright frames at the output size: the composition applies the orientation and scale
        let comp = AVMutableVideoComposition()
        comp.renderSize = size
        let rate = fps > 0 ? min(Double(fps), 60) : 30
        comp.frameDuration = CMTime(value: 1, timescale: CMTimeScale(rate.rounded()))
        let instruction = AVMutableVideoCompositionInstruction()
        instruction.timeRange = CMTimeRange(start: .zero, duration: try await asset.load(.duration))
        let layer = AVMutableVideoCompositionLayerInstruction(assetTrack: vTrack)
        let scale = size.width / display.width
        // Move the transformed picture to the origin, then scale it to the output size
        let r = CGRect(origin: .zero, size: natural).applying(transform)
        let t = transform.concatenating(CGAffineTransform(translationX: -r.minX, y: -r.minY))
            .concatenating(CGAffineTransform(scaleX: scale, y: scale))
        layer.setTransform(t, at: .zero)
        instruction.layerInstructions = [layer]
        comp.instructions = [instruction]

        try? FileManager.default.removeItem(at: out)
        let reader: AVAssetReader, writer: AVAssetWriter
        do { reader = try AVAssetReader(asset: asset) } catch { throw ExportError.cannotRead(error.localizedDescription) }
        do { writer = try AVAssetWriter(outputURL: out, fileType: .mp4) } catch { throw ExportError.cannotWrite(error.localizedDescription) }
        reader.timeRange = range
        writer.shouldOptimizeForNetworkUse = true
        self.reader = reader
        self.writer = writer

        let vOut = AVAssetReaderVideoCompositionOutput(videoTracks: [vTrack], videoSettings: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
        ])
        vOut.videoComposition = comp
        vOut.alwaysCopiesSampleData = false
        guard reader.canAdd(vOut) else { throw ExportError.cannotRead("video") }
        reader.add(vOut)

        let vIn = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264,
            AVVideoWidthKey: Int(size.width),
            AVVideoHeightKey: Int(size.height),
            AVVideoCompressionPropertiesKey: [
                AVVideoAverageBitRateKey: Self.bitrate(for: size),
                AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
                AVVideoMaxKeyFrameIntervalDurationKey: 2,
                AVVideoExpectedSourceFrameRateKey: Int(rate.rounded()),
            ],
        ])
        vIn.expectsMediaDataInRealTime = false
        guard writer.canAdd(vIn) else { throw ExportError.cannotWrite("video") }
        writer.add(vIn)

        var aOut: AVAssetReaderTrackOutput?
        var aIn: AVAssetWriterInput?
        if let aTrack {
            let o = AVAssetReaderTrackOutput(track: aTrack, outputSettings: [
                AVFormatIDKey: kAudioFormatLinearPCM,
                AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false,
                AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false,
            ])
            let i = AVAssetWriterInput(mediaType: .audio, outputSettings: [
                AVFormatIDKey: kAudioFormatMPEG4AAC,
                AVNumberOfChannelsKey: 2,
                AVSampleRateKey: 44_100,
                AVEncoderBitRateKey: 128_000,
            ])
            i.expectsMediaDataInRealTime = false
            if reader.canAdd(o) && writer.canAdd(i) {
                reader.add(o); writer.add(i)
                aOut = o; aIn = i
            }
        }

        guard reader.startReading() else { throw ExportError.cannotRead(reader.error?.localizedDescription ?? "start") }
        guard writer.startWriting() else { throw ExportError.cannotWrite(writer.error?.localizedDescription ?? "start") }
        writer.startSession(atSourceTime: range.start)

        let span = range.duration.seconds
        func pump(_ output: AVAssetReaderOutput, _ input: AVAssetWriterInput, label: String, reports: Bool) async {
            await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
                let q = DispatchQueue(label: "clip.\(label)")
                input.requestMediaDataWhenReady(on: q) {
                    while input.isReadyForMoreMediaData {
                        if self.isCancelled { input.markAsFinished(); done.resume(); return }
                        guard let buf = output.copyNextSampleBuffer() else {
                            input.markAsFinished(); done.resume(); return
                        }
                        if reports, span > 0 {
                            let t = CMSampleBufferGetPresentationTimeStamp(buf).seconds - range.start.seconds
                            progress?(min(1, max(0, t / span)))
                        }
                        if !input.append(buf) { input.markAsFinished(); done.resume(); return }
                    }
                }
            }
        }
        async let v: Void = pump(vOut, vIn, label: "v", reports: true)
        if let aOut, let aIn {
            async let a: Void = pump(aOut, aIn, label: "a", reports: false)
            _ = await (v, a)
        } else {
            _ = await v
        }

        if isCancelled {
            writer.cancelWriting()
            try? FileManager.default.removeItem(at: out)
            throw ExportError.cancelled
        }
        if reader.status == .failed {
            writer.cancelWriting()
            throw ExportError.cannotRead(reader.error?.localizedDescription ?? "read")
        }
        await writer.finishWriting()
        guard writer.status == .completed else {
            throw ExportError.failed(writer.error?.localizedDescription ?? "write")
        }
        progress?(1)
        let bytes = (try? FileManager.default.attributesOfItem(atPath: out.path)[.size] as? Int) ?? 0
        let written = try await AVURLAsset(url: out).load(.duration).seconds
        return Output(url: out, bytes: bytes, duration: written, width: Int(size.width), height: Int(size.height))
    }

    private var isCancelled: Bool {
        lock.lock(); defer { lock.unlock() }
        return cancelled
    }

    // MARK: - Stills

    /// Upright JPEG of one frame, longest side at most `maxSide`.
    public static func poster(source: URL, at seconds: Double, maxSide: Double = 1080, to out: URL) throws {
        let gen = AVAssetImageGenerator(asset: AVURLAsset(url: source))
        gen.appliesPreferredTrackTransform = true
        gen.maximumSize = CGSize(width: maxSide, height: maxSide)
        gen.requestedTimeToleranceBefore = CMTime(seconds: 0.1, preferredTimescale: 600)
        gen.requestedTimeToleranceAfter = CMTime(seconds: 0.1, preferredTimescale: 600)
        let image = try gen.copyCGImage(at: CMTime(seconds: max(0, seconds), preferredTimescale: 600), actualTime: nil)
        try writeJPEG(image, to: out, quality: 0.8)
    }

    /// Small frames across the whole video for the trim timeline.
    public static func thumbnails(source: URL, count: Int, height: Double, dir: URL) throws -> [URL] {
        let asset = AVURLAsset(url: source)
        let total = asset.duration.seconds
        guard total > 0, count > 0 else { return [] }
        let gen = AVAssetImageGenerator(asset: asset)
        gen.appliesPreferredTrackTransform = true
        gen.maximumSize = CGSize(width: height * 2, height: height)
        gen.requestedTimeToleranceBefore = CMTime(seconds: 0.5, preferredTimescale: 600)
        gen.requestedTimeToleranceAfter = CMTime(seconds: 0.5, preferredTimescale: 600)
        var urls: [URL] = []
        for i in 0..<count {
            let t = total * (Double(i) + 0.5) / Double(count)
            guard let img = try? gen.copyCGImage(at: CMTime(seconds: t, preferredTimescale: 600), actualTime: nil) else { continue }
            let u = dir.appendingPathComponent("thumb_\(UUID().uuidString).jpg")
            try writeJPEG(img, to: u, quality: 0.6)
            urls.append(u)
        }
        return urls
    }

    static func writeJPEG(_ image: CGImage, to url: URL, quality: Double) throws {
        guard let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else {
            throw ExportError.cannotWrite("image")
        }
        CGImageDestinationAddImage(dest, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
        guard CGImageDestinationFinalize(dest) else { throw ExportError.cannotWrite("image") }
    }
}
