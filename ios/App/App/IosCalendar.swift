import Capacitor
import EventKit
import Foundation
import UIKit

/// Writes the Space's Plans into a calendar on this iPhone through EventKit (#55).
///
/// eimir. Pro only: the server decides what to write (`calendar-sync/device/work`)
/// and records the outcome; this plugin only performs the writes. Events are
/// addressed by their EventKit identifier. The event's last-modified time is the
/// version: when it differs from the one eimir. wrote, someone changed the event
/// in the Calendar app, and it is reported instead of overwritten or removed.
/// Full access is required because write-only access cannot read events back.
@objc(CalendarDevicePlugin)
final class IosCalendarPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "CalendarDevice"
    let jsName = "CalendarDevice"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestAccess", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "calendars", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "apply", returnType: CAPPluginReturnPromise),
    ]
    private let store = EKEventStore()
    private let queue = DispatchQueue(label: "de.eimir.calendar-device")

    private func access() -> String {
        let status = EKEventStore.authorizationStatus(for: .event)
        if #available(iOS 17.0, *) {
            switch status {
            case .fullAccess: return "full"
            case .writeOnly: return "writeOnly"
            case .denied: return "denied"
            case .restricted: return "restricted"
            default: return "notDetermined"
            }
        }
        switch status {
        case .authorized: return "full"
        case .denied: return "denied"
        case .restricted: return "restricted"
        default: return "notDetermined"
        }
    }

    @objc func status(_ call: CAPPluginCall) {
        call.resolve(["access": access(), "device": UIDevice.current.model])
    }

    @objc func requestAccess(_ call: CAPPluginCall) {
        let done: (Bool, Error?) -> Void = { [weak self] _, _ in
            guard let self else { return }
            call.resolve(["access": self.access()])
        }
        if #available(iOS 17.0, *) {
            store.requestFullAccessToEvents(completion: done)
        } else {
            store.requestAccess(to: .event, completion: done)
        }
    }

    @objc func calendars(_ call: CAPPluginCall) {
        guard access() == "full" else {
            call.reject("Calendar access is not granted", "ACCESS_DENIED")
            return
        }
        queue.async {
            self.store.refreshSourcesIfNecessary()
            let fallback = self.store.defaultCalendarForNewEvents?.calendarIdentifier
            let items: [[String: Any]] = self.store.calendars(for: .event).map { calendar in
                [
                    "id": calendar.calendarIdentifier,
                    "title": calendar.title,
                    "source": calendar.source?.title ?? "",
                    "color": Self.hex(calendar.cgColor),
                    "writable": calendar.allowsContentModifications,
                    "isDefault": calendar.calendarIdentifier == fallback,
                ]
            }
            call.resolve(["calendars": items])
        }
    }

    @objc func apply(_ call: CAPPluginCall) {
        guard access() == "full" else {
            call.reject("Calendar access is not granted", "ACCESS_DENIED")
            return
        }
        guard let calendarId = call.getString("calendarId"),
              let operations = call.getArray("operations") as? [[String: Any]],
              operations.count <= 200
        else {
            call.reject("Invalid calendar work", "INVALID_REQUEST")
            return
        }
        queue.async {
            var results: [[String: Any]] = []
            guard let calendar = self.store.calendar(withIdentifier: calendarId),
                  calendar.allowsContentModifications
            else {
                if let first = operations.first {
                    results.append(Self.result(first, outcome: "CALENDAR_GONE"))
                }
                call.resolve(["results": results])
                return
            }
            for operation in operations {
                if let result = self.perform(operation, in: calendar) {
                    results.append(result)
                }
            }
            call.resolve(["results": results])
        }
    }

    /// One operation; `nil` leaves it pending for the next app start.
    private func perform(_ operation: [String: Any], in calendar: EKCalendar) -> [String: Any]? {
        let action = operation["action"] as? String
        let ref = operation["eventRef"] as? String
        let expected = operation["expectedVersion"] as? String
        let overwrite = operation["overwrite"] as? Bool ?? false
        let existing = ref.flatMap { store.event(withIdentifier: $0) }
        let changed = existing.map { Self.version($0) != expected } ?? false

        if action == "DELETE" {
            guard let event = existing else { return Self.result(operation, outcome: "MISSING") }
            if changed { return Self.result(operation, outcome: "CHANGED") }
            do {
                try store.remove(event, span: .thisEvent, commit: true)
            } catch {
                return nil
            }
            return Self.result(operation, outcome: "DELETED")
        }
        guard action == "UPSERT", let fields = operation["event"] as? [String: Any] else {
            return nil
        }
        if ref != nil && existing == nil && !overwrite {
            return Self.result(operation, outcome: "MISSING")
        }
        if changed && !overwrite { return Self.result(operation, outcome: "CHANGED") }
        let event = existing ?? EKEvent(eventStore: store)
        if existing == nil { event.calendar = calendar }
        guard Self.fill(event, with: fields) else { return nil }
        do {
            try store.save(event, span: .thisEvent, commit: true)
        } catch {
            return nil
        }
        guard let identifier = event.eventIdentifier,
              let saved = store.event(withIdentifier: identifier)
        else { return nil }
        var result = Self.result(operation, outcome: "SYNCED")
        result["eventRef"] = identifier
        result["version"] = Self.version(saved)
        return result
    }

    private static func fill(_ event: EKEvent, with fields: [String: Any]) -> Bool {
        event.title = fields["title"] as? String ?? "eimir."
        event.notes = fields["notes"] as? String
        event.location = fields["location"] as? String
        event.url = (fields["url"] as? String).flatMap(URL.init(string:))
        if fields["allDay"] as? Bool == true {
            guard let first = (fields["startDate"] as? String).flatMap(day),
                  let after = (fields["endDate"] as? String).flatMap(day),
                  let last = Calendar.current.date(byAdding: .day, value: -1, to: after)
            else { return false }
            event.isAllDay = true
            event.startDate = first
            // EventKit stores the last day of an all-day event; eimir. sends the day after.
            event.endDate = max(first, last)
            return true
        }
        guard let start = (fields["start"] as? String).flatMap(instant),
              let end = (fields["end"] as? String).flatMap(instant)
        else { return false }
        event.isAllDay = false
        event.startDate = start
        event.endDate = max(start, end)
        return true
    }

    private static func result(_ operation: [String: Any], outcome: String) -> [String: Any] {
        [
            "planId": operation["planId"] ?? "",
            "planVersion": operation["planVersion"] ?? 0,
            "action": operation["action"] ?? "",
            "outcome": outcome,
        ]
    }

    private static func version(_ event: EKEvent) -> String {
        let stamp = event.lastModifiedDate ?? event.creationDate ?? Date(timeIntervalSince1970: 0)
        return String(format: "%.3f", stamp.timeIntervalSince1970)
    }

    private static func day(_ value: String) -> Date? {
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = .current
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.date(from: value)
    }

    private static func instant(_ value: String) -> Date? {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let date = formatter.date(from: value) { return date }
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.date(from: value)
    }

    private static func hex(_ color: CGColor?) -> String {
        guard let color,
              let rgb = color.converted(
                  to: CGColorSpace(name: CGColorSpace.sRGB)!, intent: .defaultIntent, options: nil
              ),
              let parts = rgb.components, parts.count >= 3
        else { return "" }
        let channel = { (value: CGFloat) in Int((min(max(value, 0), 1) * 255).rounded()) }
        return String(format: "#%02X%02X%02X", channel(parts[0]), channel(parts[1]), channel(parts[2]))
    }
}
