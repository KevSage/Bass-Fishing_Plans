import Foundation
import Capacitor
import PhotosUI
import UniformTypeIdentifiers
import ImageIO

/// Library photo picker that keeps the photo's own GPS location and capture time.
///
/// Why this exists: @capacitor/camera's library flow re-encodes the picked image and
/// only recovers EXIF by looking the asset up in the photo library. That lookup fails
/// without Full Photos access, or when the original is still in iCloud (typical on a
/// new phone), so imported catches lost their location and time.
///
/// PHPicker with `loadFileRepresentation` hands us the original file instead:
/// no Photos permission is required and iCloud originals are downloaded by the system.
@objc(PhotoPickerPlugin)
public class PhotoPickerPlugin: CAPPlugin, CAPBridgedPlugin, PHPickerViewControllerDelegate {
    public let identifier = "PhotoPickerPlugin"
    public let jsName = "PhotoPicker"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "pickPhoto", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "chooseSource", returnType: CAPPluginReturnPromise)
    ]

    private var pendingCall: CAPPluginCall?

    /// Native "Take Photo / Choose from Library" action sheet.
    /// Resolves { source: "camera" | "library" | "cancel" }.
    @objc func chooseSource(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let presenter = self.bridge?.viewController else {
                call.reject("No view controller available")
                return
            }
            let sheet = UIAlertController(title: call.getString("title") ?? "Add Photo",
                                          message: nil,
                                          preferredStyle: .actionSheet)
            sheet.addAction(UIAlertAction(title: "Take Photo", style: .default) { _ in
                call.resolve(["source": "camera"])
            })
            sheet.addAction(UIAlertAction(title: "Choose from Library", style: .default) { _ in
                call.resolve(["source": "library"])
            })
            sheet.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in
                call.resolve(["source": "cancel"])
            })
            if let popover = sheet.popoverPresentationController { // iPad
                popover.sourceView = presenter.view
                popover.sourceRect = CGRect(x: presenter.view.bounds.midX,
                                            y: presenter.view.bounds.maxY, width: 0, height: 0)
                popover.permittedArrowDirections = []
            }
            presenter.present(sheet, animated: true)
        }
    }

    /// Resolves { cancelled: true } or
    /// { webPath, latitude?, longitude?, dateTime? (ISO 8601 with offset) }.
    @objc func pickPhoto(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let presenter = self.bridge?.viewController else {
                call.reject("No view controller available")
                return
            }
            // Initialising without a photo library means no permission prompt is needed.
            var config = PHPickerConfiguration()
            config.filter = .images
            config.selectionLimit = 1
            config.preferredAssetRepresentationMode = .current

            let picker = PHPickerViewController(configuration: config)
            picker.delegate = self
            self.pendingCall = call
            presenter.present(picker, animated: true)
        }
    }

    public func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard let call = pendingCall else { return }
        pendingCall = nil

        guard let provider = results.first?.itemProvider else {
            call.resolve(["cancelled": true])
            return
        }

        let typeIdentifier = provider.registeredTypeIdentifiers.first {
            UTType($0)?.conforms(to: .image) == true
        } ?? UTType.image.identifier

        provider.loadFileRepresentation(forTypeIdentifier: typeIdentifier) { [weak self] url, error in
            guard let self else { return }
            guard let url else {
                call.reject("Could not load the photo: \(error?.localizedDescription ?? "unknown error")")
                return
            }
            // `url` is deleted when this block returns, so process it synchronously.
            do {
                let output = try Self.writeJPEG(from: url)
                var result: [String: Any] = output.metadata
                guard let webPath = self.bridge?.portablePath(fromLocalURL: output.url)?.absoluteString else {
                    call.reject("Could not expose the photo to the app")
                    return
                }
                result["webPath"] = webPath
                call.resolve(result)
            } catch {
                call.reject("Could not process the photo: \(error.localizedDescription)")
            }
        }
    }

    // MARK: - Image processing

    private enum PhotoError: LocalizedError {
        case unreadable, encodeFailed
        var errorDescription: String? {
            switch self {
            case .unreadable: return "Unsupported or unreadable image"
            case .encodeFailed: return "Failed to encode JPEG"
            }
        }
    }

    /// Re-encodes the original (HEIC or JPEG) as an upright JPEG, at most 4096 px,
    /// carrying over all metadata (EXIF, GPS, TIFF). Also returns the parsed
    /// location and capture time so the web layer doesn't depend on EXIF parsing.
    private static func writeJPEG(from sourceURL: URL) throws -> (url: URL, metadata: [String: Any]) {
        guard let source = CGImageSourceCreateWithURL(sourceURL as CFURL, nil) else {
            throw PhotoError.unreadable
        }
        let properties = (CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]) ?? [:]

        let thumbnailOptions: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true, // apply orientation
            kCGImageSourceThumbnailMaxPixelSize: 4096
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbnailOptions as CFDictionary) else {
            throw PhotoError.unreadable
        }

        // Pixels are now upright, so reset the orientation tags.
        var outProperties = properties
        outProperties[kCGImagePropertyOrientation] = 1
        if var tiff = outProperties[kCGImagePropertyTIFFDictionary] as? [CFString: Any] {
            tiff[kCGImagePropertyTIFFOrientation] = 1
            outProperties[kCGImagePropertyTIFFDictionary] = tiff
        }
        outProperties.removeValue(forKey: kCGImagePropertyPixelWidth)
        outProperties.removeValue(forKey: kCGImagePropertyPixelHeight)
        outProperties[kCGImageDestinationLossyCompressionQuality] = 0.9

        let outURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("catch_\(UUID().uuidString).jpg")
        guard let destination = CGImageDestinationCreateWithURL(outURL as CFURL,
                                                                UTType.jpeg.identifier as CFString, 1, nil) else {
            throw PhotoError.encodeFailed
        }
        CGImageDestinationAddImage(destination, image, outProperties as CFDictionary)
        guard CGImageDestinationFinalize(destination) else {
            throw PhotoError.encodeFailed
        }

        return (outURL, parsedMetadata(from: properties))
    }

    private static func parsedMetadata(from properties: [CFString: Any]) -> [String: Any] {
        var result: [String: Any] = [:]

        if let gps = properties[kCGImagePropertyGPSDictionary] as? [CFString: Any],
           let lat = gps[kCGImagePropertyGPSLatitude] as? Double,
           let lng = gps[kCGImagePropertyGPSLongitude] as? Double {
            let latRef = (gps[kCGImagePropertyGPSLatitudeRef] as? String)?.uppercased()
            let lngRef = (gps[kCGImagePropertyGPSLongitudeRef] as? String)?.uppercased()
            result["latitude"] = latRef == "S" ? -lat : lat
            result["longitude"] = lngRef == "W" ? -lng : lng
        }

        if let exif = properties[kCGImagePropertyExifDictionary] as? [CFString: Any],
           let raw = (exif[kCGImagePropertyExifDateTimeOriginal] ?? exif[kCGImagePropertyExifDateTimeDigitized]) as? String {
            let offset = (exif[kCGImagePropertyExifOffsetTimeOriginal] ?? exif[kCGImagePropertyExifOffsetTime]) as? String
            if let iso = isoDate(exifDate: raw, offset: offset) {
                result["dateTime"] = iso
            }
        }
        return result
    }

    /// EXIF "yyyy:MM:dd HH:mm:ss" (+ optional "+HH:MM" offset) → ISO 8601 with offset.
    /// Without an offset, the phone's current time zone is assumed.
    private static func isoDate(exifDate: String, offset: String?) -> String? {
        let parser = DateFormatter()
        parser.locale = Locale(identifier: "en_US_POSIX")
        parser.dateFormat = "yyyy:MM:dd HH:mm:ss"
        if let offset, let zone = timeZone(fromOffset: offset) {
            parser.timeZone = zone
        } else {
            parser.timeZone = .current
        }
        guard let date = parser.date(from: exifDate) else { return nil }
        let formatter = ISO8601DateFormatter()
        formatter.timeZone = parser.timeZone
        return formatter.string(from: date)
    }

    private static func timeZone(fromOffset offset: String) -> TimeZone? {
        let parts = offset.trimmingCharacters(in: .whitespaces).split(separator: ":")
        guard parts.count == 2, let hours = Int(parts[0]), let minutes = Int(parts[1]) else { return nil }
        let sign = parts[0].hasPrefix("-") ? -1 : 1
        return TimeZone(secondsFromGMT: hours * 3600 + sign * minutes * 60)
    }
}
