import Foundation
import Capacitor
import PhotosUI
import UniformTypeIdentifiers
import AVFoundation
import Network
import ImageIO

/// Catch Highlights on iOS: pick a video already on the phone, make timeline frames, trim and
/// compress a clip (ClipExporter), and upload it straight to storage. Video bytes stay native;
/// the web view only gets file paths (and capacitor file URLs to play them).
///
/// Files: picked sources live in Caches/highlight-src (removed after export or cancel); saved
/// clips and posters live in Application Support/highlights until their upload is confirmed,
/// so an upload interrupted by no signal can resume after the app restarts.
@objc(VideoHighlightPlugin)
public class VideoHighlightPlugin: CAPPlugin, CAPBridgedPlugin, PHPickerViewControllerDelegate,
    UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    public let identifier = "VideoHighlightPlugin"
    public let jsName = "VideoHighlight"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "pickVideo", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "captureMedia", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pickPhotos", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "thumbnails", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "exportClip", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancelExport", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "upload", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "network", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "downloadClip", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "renderShare", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancelShare", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "shareFile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearShare", returnType: CAPPluginReturnPromise),
    ]

    private var pendingPick: CAPPluginCall?
    private var pendingCapture: CAPPluginCall?
    private var pendingPhotos: CAPPluginCall?
    private var exporters: [String: ClipExporter] = [:]
    private var sharer: ShareRenderer?
    private let monitor = NWPathMonitor()
    private var path: NWPath?

    override public func load() {
        monitor.pathUpdateHandler = { [weak self] p in self?.path = p }
        monitor.start(queue: DispatchQueue(label: "highlight.network"))
    }

    // MARK: - Folders

    private static func folder(_ base: FileManager.SearchPathDirectory, _ name: String) -> URL {
        let url = FileManager.default.urls(for: base, in: .userDomainMask)[0].appendingPathComponent(name, isDirectory: true)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }
    private static var sources: URL { folder(.cachesDirectory, "highlight-src") }
    private static var clips: URL { folder(.applicationSupportDirectory, "highlights") }
    /// Share copies (Share video): removed when the share flow ends or the next one starts.
    private static var shares: URL { folder(.cachesDirectory, "highlight-share") }

    /// Only files in our own folders can be read, uploaded or removed.
    private static func ownFile(_ path: String?) -> URL? {
        guard let path, !path.isEmpty else { return nil }
        let url = URL(fileURLWithPath: path).standardizedFileURL
        let ok = [sources, clips, shares].contains { url.path.hasPrefix($0.standardizedFileURL.path + "/") }
        return ok && FileManager.default.fileExists(atPath: url.path) ? url : nil
    }

    private func web(_ url: URL) -> String? {
        bridge?.portablePath(fromLocalURL: url)?.absoluteString
    }

    // MARK: - Pick

    /// Resolves { cancelled: true } or { path, webPath, duration, width, height, capturedAt? }.
    @objc func pickVideo(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let presenter = self.bridge?.viewController else { call.reject("No view controller available"); return }
            var config = PHPickerConfiguration()      // no photo-library permission needed
            config.filter = .videos
            config.selectionLimit = 1
            config.preferredAssetRepresentationMode = .current
            let picker = PHPickerViewController(configuration: config)
            picker.delegate = self
            self.pendingPick = call
            presenter.present(picker, animated: true)
        }
    }

    // MARK: - Camera (the Camera tab)

    /// { video } → { cancelled: true } | { kind: "photo", path, webPath } | { kind: "video", ...pickVideo's fields }.
    /// The system camera, with Photo and Video modes when `video` is true (Kevin, Jan 1 2027: the Camera
    /// tab could only take photos). A recorded movie is described like a picked one; capturedAt is now.
    @objc func captureMedia(_ call: CAPPluginCall) {
        let video = call.getBool("video") ?? false
        DispatchQueue.main.async {
            guard let presenter = self.bridge?.viewController else { call.reject("No view controller available"); return }
            guard UIImagePickerController.isSourceTypeAvailable(.camera) else { call.reject("No camera on this device"); return }
            let picker = UIImagePickerController()
            picker.sourceType = .camera
            var types = [UTType.image.identifier]
            if video, (UIImagePickerController.availableMediaTypes(for: .camera) ?? []).contains(UTType.movie.identifier) {
                types.append(UTType.movie.identifier)
            }
            picker.mediaTypes = types
            picker.videoQuality = .typeHigh
            picker.videoMaximumDuration = 600
            picker.delegate = self
            self.pendingCapture = call
            presenter.present(picker, animated: true)
        }
    }

    public func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
        picker.dismiss(animated: true)
        pendingCapture?.resolve(["cancelled": true])
        pendingCapture = nil
    }

    public func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
        picker.dismiss(animated: true)
        guard let call = pendingCapture else { return }
        pendingCapture = nil
        if let movie = info[.mediaURL] as? URL {
            clearSources()
            let ext = movie.pathExtension.isEmpty ? "mov" : movie.pathExtension
            let dest = Self.sources.appendingPathComponent("src_\(UUID().uuidString).\(ext)")
            do {
                try FileManager.default.moveItem(at: movie, to: dest)
            } catch {
                call.reject(Self.diskMessage(error))
                return
            }
            describeVideo(dest, call, extra: ["kind": "video"], fallbackDate: Date())
            return
        }
        guard let image = info[.originalImage] as? UIImage, let data = image.jpegData(compressionQuality: 0.9) else {
            call.reject("The photo couldn't be read.")
            return
        }
        let dest = Self.sources.appendingPathComponent("shot_\(UUID().uuidString).jpg")
        do {
            try data.write(to: dest)
        } catch {
            call.reject(Self.diskMessage(error))
            return
        }
        var result: [String: Any] = ["kind": "photo", "path": dest.path]
        result["webPath"] = web(dest)
        call.resolve(result)
    }

    /// One edit at a time: earlier picks and timeline frames aren't needed any more.
    private func clearSources() {
        if let old = try? FileManager.default.contentsOfDirectory(at: Self.sources, includingPropertiesForKeys: nil) {
            old.forEach { try? FileManager.default.removeItem(at: $0) }
        }
    }

    // MARK: - Extra photos

    /// { limit } → { photos: [{ path, webPath, width, height, bytes }] } (empty when cancelled).
    /// Each photo is a new JPEG, at most 2048 px on its long side, written without the original's
    /// metadata (no GPS, no camera details): the catch keeps its own time and place.
    @objc func pickPhotos(_ call: CAPPluginCall) {
        let limit = min(max(call.getInt("limit") ?? 1, 1), 6)
        DispatchQueue.main.async {
            guard let presenter = self.bridge?.viewController else { call.reject("No view controller available"); return }
            var config = PHPickerConfiguration()      // no photo-library permission needed
            config.filter = .images
            config.selectionLimit = limit
            config.selection = .ordered
            let picker = PHPickerViewController(configuration: config)
            picker.delegate = self
            self.pendingPhotos = call
            presenter.present(picker, animated: true)
        }
    }

    private func finishPhotos(_ call: CAPPluginCall, _ results: [PHPickerResult]) {
        if results.isEmpty { call.resolve(["photos": []]); return }
        let group = DispatchGroup()
        var out = [[String: Any]?](repeating: nil, count: results.count)
        for (i, r) in results.enumerated() {
            let provider = r.itemProvider
            let type = provider.registeredTypeIdentifiers.first { UTType($0)?.conforms(to: .image) == true } ?? UTType.image.identifier
            group.enter()
            provider.loadFileRepresentation(forTypeIdentifier: type) { url, _ in
                defer { group.leave() }
                guard let url, let made = Self.smallJPEG(from: url) else { return }
                var item: [String: Any] = ["path": made.url.path, "width": made.width, "height": made.height, "bytes": made.bytes]
                item["webPath"] = self.web(made.url)
                out[i] = item
            }
        }
        group.notify(queue: .main) {
            let photos = out.compactMap { $0 }
            if photos.isEmpty && !results.isEmpty { call.reject("Those photos couldn't be opened."); return }
            call.resolve(["photos": photos])
        }
    }

    static func smallJPEG(from src: URL) -> (url: URL, width: Int, height: Int, bytes: Int)? {
        guard let source = CGImageSourceCreateWithURL(src as CFURL, nil) else { return nil }
        let opts: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,      // upright, like the Photos app shows it
            kCGImageSourceThumbnailMaxPixelSize: 2048,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, opts as CFDictionary) else { return nil }
        let dest = clips.appendingPathComponent("photo_\(UUID().uuidString).jpg")
        guard let out = CGImageDestinationCreateWithURL(dest as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(out, image, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
        guard CGImageDestinationFinalize(out) else { return nil }
        let bytes = ((try? FileManager.default.attributesOfItem(atPath: dest.path))?[.size] as? Int) ?? 0
        return (dest, image.width, image.height, bytes)
    }

    public func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        if let call = pendingPhotos {
            pendingPhotos = nil
            finishPhotos(call, results)
            return
        }
        guard let call = pendingPick else { return }
        pendingPick = nil
        guard let provider = results.first?.itemProvider else { call.resolve(["cancelled": true]); return }
        let type = provider.registeredTypeIdentifiers.first { UTType($0)?.conforms(to: .movie) == true } ?? UTType.movie.identifier
        // iCloud originals are downloaded by the system here
        provider.loadFileRepresentation(forTypeIdentifier: type) { [weak self] url, error in
            guard let self else { return }
            guard let url else {
                call.reject("The video couldn't be loaded: \(error?.localizedDescription ?? "unknown error")")
                return
            }
            self.clearSources()
            let ext = url.pathExtension.isEmpty ? "mov" : url.pathExtension
            let dest = Self.sources.appendingPathComponent("src_\(UUID().uuidString).\(ext)")
            do {
                try FileManager.default.copyItem(at: url, to: dest)   // `url` is gone when this block returns
            } catch {
                call.reject(Self.diskMessage(error))
                return
            }
            self.describeVideo(dest, call)
        }
    }

    /// Resolve `call` with { path, webPath, duration, width, height, capturedAt?, latitude?, longitude? }
    /// for a video in our sources folder (removed again if it can't be read).
    private func describeVideo(_ dest: URL, _ call: CAPPluginCall, extra: [String: Any] = [:], fallbackDate: Date? = nil) {
        Task {
            do {
                let asset = AVURLAsset(url: dest)
                let duration = try await asset.load(.duration).seconds
                guard let track = try await asset.loadTracks(withMediaType: .video).first else {
                    try? FileManager.default.removeItem(at: dest)
                    call.reject("This file has no video.")
                    return
                }
                let (natural, transform) = try await track.load(.naturalSize, .preferredTransform)
                let size = ClipExporter.displaySize(natural: natural, transform: transform)
                var result: [String: Any] = [
                    "path": dest.path, "duration": duration,
                    "width": Int(size.width), "height": Int(size.height),
                ]
                extra.forEach { result[$0.key] = $0.value }
                result["webPath"] = self.web(dest)
                if let item = try? await asset.load(.creationDate),
                   let date = try? await item.load(.dateValue) {
                    result["capturedAt"] = ISO8601DateFormatter().string(from: date)
                } else if let fallbackDate {
                    result["capturedAt"] = ISO8601DateFormatter().string(from: fallbackDate)
                }
                // Where it was filmed (QuickTime ISO 6709, e.g. "+33.7454-083.9423+250.000/"), so a
                // catch logged from a video gets its place and that hour's weather like a photo does.
                if let loc = await Self.location(of: asset) {
                    result["latitude"] = loc.lat
                    result["longitude"] = loc.lng
                }
                call.resolve(result)
            } catch {
                try? FileManager.default.removeItem(at: dest)
                call.reject("This video can't be read (\(error.localizedDescription)).")
            }
        }
    }

    /// The recording location stored in the movie, if any.
    static func location(of asset: AVURLAsset) async -> (lat: Double, lng: Double)? {
        var items: [AVMetadataItem] = []
        if let common = try? await asset.load(.commonMetadata) { items += common }
        if let all = try? await asset.load(.metadata) { items += all }
        for item in items {
            let isLocation = item.identifier == .quickTimeMetadataLocationISO6709
                || item.identifier == .commonIdentifierLocation
                || item.commonKey == .commonKeyLocation
            guard isLocation, let text = try? await item.load(.stringValue) else { continue }
            if let loc = parseISO6709(text) { return loc }
        }
        return nil
    }

    /// "+33.7454-083.9423+250.000/" -> (33.7454, -83.9423)
    static func parseISO6709(_ s: String) -> (lat: Double, lng: Double)? {
        let pattern = "^([+-]\\d+(?:\\.\\d+)?)([+-]\\d+(?:\\.\\d+)?)"
        guard let re = try? NSRegularExpression(pattern: pattern),
              let m = re.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)),
              let r1 = Range(m.range(at: 1), in: s), let r2 = Range(m.range(at: 2), in: s),
              let lat = Double(s[r1]), let lng = Double(s[r2]),
              abs(lat) <= 90, abs(lng) <= 180, !(lat == 0 && lng == 0) else { return nil }
        return (lat, lng)
    }

    // MARK: - Timeline frames

    /// { path, count, height } → { webPaths: [...] }
    @objc func thumbnails(_ call: CAPPluginCall) {
        guard let src = Self.ownFile(call.getString("path")) else { call.reject("Video not found"); return }
        let count = min(max(call.getInt("count") ?? 10, 1), 24)
        let height = Double(call.getInt("height") ?? 64)
        DispatchQueue.global(qos: .userInitiated).async {
            do {
                let urls = try ClipExporter.thumbnails(source: src, count: count, height: height, dir: Self.sources)
                call.resolve(["webPaths": urls.compactMap { self.web($0) }])
            } catch {
                call.reject("Couldn't make timeline frames: \(error.localizedDescription)")
            }
        }
    }

    // MARK: - Export

    /// { id, path, start, end, audio, cover } → { path, webPath, posterPath, posterWebPath, bytes, duration, width, height }.
    /// Emits "exportProgress" { id, progress }.
    @objc func exportClip(_ call: CAPPluginCall) {
        guard let src = Self.ownFile(call.getString("path")) else { call.reject("Video not found"); return }
        guard let id = call.getString("id"), id.range(of: "^med_[A-Za-z0-9]{12,40}$", options: .regularExpression) != nil else {
            call.reject("Bad clip id"); return
        }
        let start = call.getDouble("start") ?? 0, end = call.getDouble("end") ?? 15
        let audio = call.getBool("audio") ?? true
        let cover = call.getDouble("cover") ?? start
        let out = Self.clips.appendingPathComponent("\(id).mp4")
        let poster = Self.clips.appendingPathComponent("\(id).jpg")
        let exporter = ClipExporter()
        exporters[id] = exporter
        Task {
            defer { self.exporters[id] = nil }
            do {
                let r = try await exporter.export(source: src, start: start, end: end, audio: audio, to: out) { p in
                    self.notifyListeners("exportProgress", data: ["id": id, "progress": p])
                }
                try? ClipExporter.poster(source: src, at: min(max(cover, start), end), to: poster)
                var result: [String: Any] = [
                    "path": r.url.path, "bytes": r.bytes, "duration": r.duration, "width": r.width, "height": r.height,
                ]
                result["webPath"] = self.web(r.url)
                if FileManager.default.fileExists(atPath: poster.path) {
                    result["posterPath"] = poster.path
                    result["posterWebPath"] = self.web(poster)
                }
                call.resolve(result)
            } catch {
                try? FileManager.default.removeItem(at: out)
                call.reject(Self.diskMessage(error))
            }
        }
    }

    @objc func cancelExport(_ call: CAPPluginCall) {
        if let id = call.getString("id") { exporters[id]?.cancel() }
        call.resolve()
    }

    // MARK: - Upload

    /// { id, path, url, contentType } → { status }. PUT straight to storage (presigned URL).
    /// Emits "uploadProgress" { id, progress }. Asks iOS for extra time if the app is backgrounded.
    @objc func upload(_ call: CAPPluginCall) {
        guard let file = Self.ownFile(call.getString("path")) else { call.reject("File not found"); return }
        guard let urlString = call.getString("url"), let url = URL(string: urlString), url.scheme == "https" else {
            call.reject("Bad upload address"); return
        }
        let id = call.getString("id") ?? ""
        var request = URLRequest(url: url)
        request.httpMethod = "PUT"
        request.setValue(call.getString("contentType") ?? "application/octet-stream", forHTTPHeaderField: "Content-Type")
        request.timeoutInterval = 120
        // beginBackgroundTask is safe from any thread
        var bgTask: UIBackgroundTaskIdentifier = .invalid
        bgTask = UIApplication.shared.beginBackgroundTask(withName: "highlight-upload") {
            UIApplication.shared.endBackgroundTask(bgTask); bgTask = .invalid
        }
        let task = URLSession.shared.uploadTask(with: request, fromFile: file) { _, response, error in
            DispatchQueue.main.async { if bgTask != .invalid { UIApplication.shared.endBackgroundTask(bgTask) } }
            if let error { call.reject("Upload failed: \(error.localizedDescription)"); return }
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            if (200..<300).contains(status) { call.resolve(["status": status]) }
            else { call.reject("Upload failed (HTTP \(status))") }
        }
        let observation = task.progress.observe(\.fractionCompleted) { [weak self] p, _ in
            self?.notifyListeners("uploadProgress", data: ["id": id, "progress": p.fractionCompleted])
        }
        objc_setAssociatedObject(task, "obs", observation, .OBJC_ASSOCIATION_RETAIN)
        task.resume()
    }

    // MARK: - Housekeeping

    /// { paths: [...] } removes our own files; missing ones are ignored.
    @objc func remove(_ call: CAPPluginCall) {
        for p in call.getArray("paths", String.self) ?? [] {
            if let u = Self.ownFile(p) { try? FileManager.default.removeItem(at: u) }
        }
        call.resolve()
    }

    /// { expensive, constrained }: cellular/hotspot, and Low Data Mode. Autoplay only when both are false.
    @objc func network(_ call: CAPPluginCall) {
        let p = path ?? monitor.currentPath
        call.resolve(["expensive": p.isExpensive, "constrained": p.isConstrained, "online": p.status == .satisfied])
    }

    // MARK: - Share video

    /// { url } → { path, webPath }. Fetches an uploaded clip (private, short-lived address) so a
    /// share copy can be made from it. Lives in Caches/highlight-src until clearShare.
    @objc func downloadClip(_ call: CAPPluginCall) {
        guard let s = call.getString("url"), let url = URL(string: s), url.scheme == "https" else {
            call.reject("Bad clip address"); return
        }
        var request = URLRequest(url: url)
        request.timeoutInterval = 60
        URLSession.shared.downloadTask(with: request) { tmp, response, error in
            if let error {
                let ns = error as NSError
                call.reject(ns.domain == NSURLErrorDomain && ns.code == NSURLErrorNotConnectedToInternet
                            ? "No connection" : "Couldn't get the clip: \(error.localizedDescription)", "offline"); return
            }
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            guard let tmp, (200..<300).contains(status) else { call.reject("Couldn't get the clip (HTTP \(status))", status == 403 ? "expired" : nil); return }
            let dest = Self.sources.appendingPathComponent("dl_\(UUID().uuidString).mp4")
            do {
                try FileManager.default.moveItem(at: tmp, to: dest)
                call.resolve(["path": dest.path, "webPath": self.web(dest) ?? ""])
            } catch {
                call.reject(Self.diskMessage(error), Self.isOutOfSpace(error) ? "disk_full" : nil)
            }
        }.resume()
    }

    /// Makes the share copy. { path, width, height, fg: {x,y,w,h}, blur, audio, closing,
    /// layers: [{ png (base64), start, end, fadeIn, fadeOut }], closingPng? }
    /// → { path, webPath, bytes, duration, width, height, audio }. Emits "shareProgress" { progress }.
    /// Rejects with code "disk_full", "cancelled" or "failed".
    @objc func renderShare(_ call: CAPPluginCall) {
        guard let src = Self.ownFile(call.getString("path")) else { call.reject("Clip not found", "failed"); return }
        let w = call.getInt("width") ?? 0, h = call.getInt("height") ?? 0
        guard w >= 2, h >= 2, w <= 3840, h <= 3840, let fg = call.getObject("fg") else { call.reject("Bad size", "failed"); return }
        func num(_ o: JSObject, _ k: String) -> CGFloat { CGFloat((o[k] as? Double) ?? Double((o[k] as? Int) ?? 0)) }
        var layers: [ShareRenderer.Layer] = []
        for o in call.getArray("layers", JSObject.self) ?? [] {
            guard let b64 = o["png"] as? String, let data = Data(base64Encoded: b64), let img = ShareRenderer.overlay(png: data) else { continue }
            layers.append(.init(image: img, start: Double(num(o, "start")), end: Double(num(o, "end")),
                                fadeIn: Double(num(o, "fadeIn")), fadeOut: Double(num(o, "fadeOut"))))
        }
        let closing = max(0, min(call.getDouble("closing") ?? 0, 3))
        let closingImg = call.getString("closingPng").flatMap { Data(base64Encoded: $0) }.flatMap { ShareRenderer.overlay(png: $0) }
        let recipe = ShareRenderer.Recipe(
            width: w, height: h,
            fg: CGRect(x: num(fg, "x"), y: num(fg, "y"), width: num(fg, "w"), height: num(fg, "h")),
            blurBackground: call.getBool("blur") ?? false, audio: call.getBool("audio") ?? false,
            closing: closingImg == nil ? 0 : closing, layers: layers, closingLayer: closingImg)
        // One share at a time; a new one clears the last copy
        sharer?.cancel()
        try? FileManager.default.removeItem(at: Self.shares)
        let dir = Self.shares.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let out = dir.appendingPathComponent("Clarity catch.mp4")
        let renderer = ShareRenderer()
        sharer = renderer
        Task {
            defer { if self.sharer === renderer { self.sharer = nil } }
            do {
                let r = try await renderer.render(source: src, recipe: recipe, to: out) { p in
                    self.notifyListeners("shareProgress", data: ["progress": p])
                }
                call.resolve(["path": r.url.path, "webPath": self.web(r.url) ?? "", "bytes": r.bytes, "duration": r.duration,
                              "width": r.width, "height": r.height, "audio": r.audio])
            } catch ShareRenderer.ShareError.cancelled {
                try? FileManager.default.removeItem(at: dir)
                call.reject("Cancelled", "cancelled")
            } catch ShareRenderer.ShareError.diskFull {
                try? FileManager.default.removeItem(at: dir)
                call.reject("More space needed", "disk_full")
            } catch {
                try? FileManager.default.removeItem(at: dir)
                call.reject(error.localizedDescription, Self.isOutOfSpace(error) ? "disk_full" : "failed")
            }
        }
    }

    @objc func cancelShare(_ call: CAPPluginCall) {
        sharer?.cancel()
        call.resolve()
    }

    /// { path } → { completed, activity }. The iOS share sheet for a finished share copy.
    /// Closing the sheet doesn't mean it was posted anywhere.
    @objc func shareFile(_ call: CAPPluginCall) {
        guard let file = Self.ownFile(call.getString("path")),
              file.path.hasPrefix(Self.shares.standardizedFileURL.path + "/") else { call.reject("Share copy not found"); return }
        DispatchQueue.main.async {
            guard let vc = self.bridge?.viewController else { call.reject("No screen"); return }
            let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
            sheet.completionWithItemsHandler = { activity, completed, _, error in
                if let error { call.reject(error.localizedDescription); return }
                call.resolve(["completed": completed, "activity": activity?.rawValue ?? ""])
            }
            if let pop = sheet.popoverPresentationController {
                pop.sourceView = vc.view
                pop.sourceRect = CGRect(x: vc.view.bounds.midX, y: vc.view.bounds.maxY - 80, width: 1, height: 1)
            }
            vc.present(sheet, animated: true)
        }
    }

    /// Removes share copies and clips fetched for sharing.
    @objc func clearShare(_ call: CAPPluginCall) {
        sharer?.cancel()
        try? FileManager.default.removeItem(at: Self.shares)
        if let names = try? FileManager.default.contentsOfDirectory(atPath: Self.sources.path) {
            for n in names where n.hasPrefix("dl_") { try? FileManager.default.removeItem(at: Self.sources.appendingPathComponent(n)) }
        }
        call.resolve()
    }

    private static func isOutOfSpace(_ error: Error) -> Bool {
        let ns = error as NSError
        return ns.domain == NSCocoaErrorDomain && ns.code == NSFileWriteOutOfSpaceError
    }

    private static func diskMessage(_ error: Error) -> String {
        let ns = error as NSError
        if ns.domain == NSCocoaErrorDomain && ns.code == NSFileWriteOutOfSpaceError {
            return "Your phone is out of space. Free some up and try again."
        }
        return error.localizedDescription
    }
}
