import Foundation
import Capacitor
import CoreLocation
import UIKit

/// Location for Finder fishing sessions, including while the phone is locked.
///
/// Why native: a WKWebView's JavaScript is suspended when the app is in the
/// background, so the Geolocation plugin's watch stops the moment the angler
/// locks the phone. CoreLocation keeps delivering fixes to native code in the
/// background (UIBackgroundModes: location) under the normal "While Using the
/// App" permission, as long as updates were started while the app was open;
/// iOS shows the blue location indicator meanwhile.
///
/// Fixes are buffered here (and saved to disk, in case the app is killed) and the
/// JS session service drains them when it runs again. While the app is open each
/// fix is also pushed live as a "fix" event for the instruments.
///
/// Sitting still: a fix is recorded only after moving `distanceFilter` metres, so an
/// anchored boat used to go silent and look like lost GPS. While the app is open CoreLocation
/// now reports every position; the ones that haven't moved become a "still" event (the GPS is
/// good, you're where you were) at most every 4 s, and are never recorded. In the background
/// CoreLocation filters by distance itself, as before, to spare the battery.
///
/// Fix: { ts (ms), lat, lng, acc (m), speed (m/s or -1), course (deg or -1), alt (m) }
@objc(SessionLocationPlugin)
public class SessionLocationPlugin: CAPPlugin, CAPBridgedPlugin, CLLocationManagerDelegate {
    public let identifier = "SessionLocationPlugin"
    public let jsName = "SessionLocation"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "drain", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setKeepAwake", returnType: CAPPluginReturnPromise)
    ]

    private let maxBuffer = 20_000
    private var manager: CLLocationManager?
    private var running = false
    private var buffer: [[String: Any]] = []
    private var pendingStart: CAPPluginCall?
    private var unsavedCount = 0
    private var filterM: Double = 3
    private var lastSent: CLLocation?      // the last position recorded
    private var lastStill = Date.distantPast
    private let queue = DispatchQueue(label: "clarity.session.location")

    private lazy var bufferURL: URL = {
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir.appendingPathComponent("session_fixes.json")
    }()

    override public func load() {
        let nc = NotificationCenter.default
        nc.addObserver(self, selector: #selector(wentToBackground), name: UIApplication.didEnterBackgroundNotification, object: nil)
        nc.addObserver(self, selector: #selector(cameBack), name: UIApplication.willEnterForegroundNotification, object: nil)
        // Fixes saved before the app was killed are returned by the next drain().
        if let data = try? Data(contentsOf: bufferURL),
           let saved = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] {
            buffer = saved
        }
    }

    // MARK: - JS API

    /// start({ distanceFilter?: number }) -> { started: true, precise: bool }
    @objc func start(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let m = self.manager ?? CLLocationManager()
            self.manager = m
            m.delegate = self
            m.desiredAccuracy = kCLLocationAccuracyBest
            self.filterM = call.getDouble("distanceFilter") ?? 3
            self.lastSent = nil
            m.distanceFilter = UIApplication.shared.applicationState == .background ? self.filterM : kCLDistanceFilterNone
            m.activityType = .otherNavigation
            m.pausesLocationUpdatesAutomatically = false

            switch m.authorizationStatus {
            case .notDetermined:
                self.pendingStart = call
                m.requestWhenInUseAuthorization()   // continues in locationManagerDidChangeAuthorization
            case .denied, .restricted:
                call.reject("Location permission denied", "DENIED")
            default:
                self.begin(m)
                call.resolve(["started": true, "precise": m.accuracyAuthorization == .fullAccuracy])
            }
        }
    }

    /// stop() -> { fixes: [...] }  (whatever was still buffered)
    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.manager?.stopUpdatingLocation()
            self.manager?.allowsBackgroundLocationUpdates = false
            self.running = false
            UIApplication.shared.isIdleTimerDisabled = false
            call.resolve(["fixes": self.takeBuffer()])
        }
    }

    /// drain() -> { fixes: [...], running: bool }
    @objc func drain(_ call: CAPPluginCall) {
        call.resolve(["fixes": takeBuffer(), "running": running])
    }

    /// status() -> { authorization, precise, running, buffered }
    @objc func status(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let m = self.manager ?? CLLocationManager()
            let auth: String
            switch m.authorizationStatus {
            case .notDetermined: auth = "prompt"
            case .denied, .restricted: auth = "denied"
            case .authorizedAlways: auth = "always"
            default: auth = "whenInUse"
            }
            let buffered = self.queue.sync { self.buffer.count }
            call.resolve(["authorization": auth, "precise": m.accuracyAuthorization == .fullAccuracy,
                          "running": self.running, "buffered": buffered])
        }
    }

    /// setKeepAwake({ enabled: bool }): keeps the screen on while instruments are watched.
    @objc func setKeepAwake(_ call: CAPPluginCall) {
        let enabled = call.getBool("enabled") ?? false
        DispatchQueue.main.async {
            UIApplication.shared.isIdleTimerDisabled = enabled
            call.resolve()
        }
    }

    // MARK: - CoreLocation

    private func begin(_ m: CLLocationManager) {
        m.allowsBackgroundLocationUpdates = true
        m.showsBackgroundLocationIndicator = true
        m.startUpdatingLocation()
        running = true
    }

    @objc private func wentToBackground() { manager?.distanceFilter = filterM }
    @objc private func cameBack() { manager?.distanceFilter = kCLDistanceFilterNone }

    /// Worth recording: the first position, a move of `filterM`, or a much better fix of the same place.
    private func isNews(_ loc: CLLocation) -> Bool {
        guard let last = lastSent else { return true }
        if loc.distance(from: last) >= filterM { return true }
        return last.horizontalAccuracy > 10 && loc.horizontalAccuracy < last.horizontalAccuracy * 0.6
    }

    public func locationManagerDidChangeAuthorization(_ m: CLLocationManager) {
        guard let call = pendingStart else { return }
        switch m.authorizationStatus {
        case .notDetermined:
            return
        case .denied, .restricted:
            pendingStart = nil
            call.reject("Location permission denied", "DENIED")
        default:
            pendingStart = nil
            begin(m)
            call.resolve(["started": true, "precise": m.accuracyAuthorization == .fullAccuracy])
        }
    }

    public func locationManager(_ m: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        let valid = locations.filter { $0.horizontalAccuracy >= 0 }   // negative: invalid fix
        let moved = valid.filter { loc in
            guard isNews(loc) else { return false }
            lastSent = loc
            return true
        }
        if moved.isEmpty, let loc = valid.last, Date().timeIntervalSince(lastStill) >= 4,
           UIApplication.shared.applicationState == .active {
            lastStill = Date()
            notifyListeners("still", data: ["ts": Int64(loc.timestamp.timeIntervalSince1970 * 1000), "acc": loc.horizontalAccuracy])
        }
        let fixes: [[String: Any]] = moved.map { loc in
            return [
                "ts": Int64(loc.timestamp.timeIntervalSince1970 * 1000),
                "lat": loc.coordinate.latitude,
                "lng": loc.coordinate.longitude,
                "acc": loc.horizontalAccuracy,
                "speed": loc.speed,
                "course": loc.course,
                "alt": loc.altitude
            ]
        }
        guard !fixes.isEmpty else { return }
        queue.sync {
            buffer.append(contentsOf: fixes)
            if buffer.count > maxBuffer { buffer.removeFirst(buffer.count - maxBuffer) }
            unsavedCount += fixes.count
            if unsavedCount >= 20 { saveLocked() }
        }
        if UIApplication.shared.applicationState == .active, let last = fixes.last {
            notifyListeners("fix", data: last)
        }
    }

    public func locationManager(_ m: CLLocationManager, didFailWithError error: Error) {
        notifyListeners("error", data: ["message": error.localizedDescription])
    }

    // MARK: - Buffer

    private func takeBuffer() -> [[String: Any]] {
        return queue.sync {
            let out = buffer
            buffer.removeAll()
            saveLocked()
            return out
        }
    }

    /// Call on `queue`.
    private func saveLocked() {
        unsavedCount = 0
        if let data = try? JSONSerialization.data(withJSONObject: buffer) {
            try? data.write(to: bufferURL, options: .atomic)
        }
    }
}
