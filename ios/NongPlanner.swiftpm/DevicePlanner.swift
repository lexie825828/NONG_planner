import Foundation
import EventKit
import UserNotifications

@MainActor
final class DevicePlanner {
    private lazy var events = EKEventStore()
    private lazy var center = UNUserNotificationCenter.current()
    private let prefs = UserDefaults.standard
    private var scheduled: Task<Void, Never>?
    private let dateParser: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(identifier: "Asia/Shanghai")
        f.dateFormat = "yyyy-MM-dd HH:mm"
        return f
    }()
    private var calendarAllowed: Bool { EKEventStore.authorizationStatus(for: .event) == .fullAccess }

    func status(_ action: String, store: PlannerStore) async throws -> Object {
        if action == "calendar" {
            let enable = !prefs.bool(forKey: "calendar") || !calendarAllowed
            if enable && !calendarAllowed {
                guard try await events.requestFullAccessToEvents() else {
                    throw PlannerError("请在系统设置中允许日历完整访问，才能同步和更新已创建的日程")
                }
            }
            prefs.set(enable, forKey: "calendar")
        }
        if action == "habits" || action == "reviews" {
            let current = await center.notificationSettings()
            let enable = action == "reviews" || !prefs.bool(forKey: "habits") || current.authorizationStatus == .denied
            if enable {
                guard try await center.requestAuthorization(options: [.alert, .sound]) else {
                    throw PlannerError("请到系统设置中允许 Nong Planner 发送通知")
                }
            }
            if action == "habits" { prefs.set(enable, forKey: "habits") }
        }
        let setting = await center.notificationSettings()
        let allowed = [.authorized,.provisional,.ephemeral].contains(setting.authorizationStatus)
        let remote = try store.connection()
        return ["remote":remote.str("url"),"conflict":remote.flag("conflict"),
                "calendar":calendarAllowed && prefs.bool(forKey: "calendar"),
                "notifications":allowed && prefs.bool(forKey: "habits"),"notificationPermission":allowed]
    }
    func update(_ data: Object, report: @escaping (String) -> Void) {
        scheduled?.cancel()
        let previous = scheduled
        scheduled = Task { [weak self] in
            await previous?.value
            try? await Task.sleep(nanoseconds: 200_000_000)
            guard !Task.isCancelled, let self = self else { return }
            if let tasks = data["tasks"] as? [Object], self.prefs.bool(forKey: "calendar"), self.calendarAllowed {
                do { try self.writeCalendar(tasks) }
                catch { report("日历同步未完成，请检查默认日历和权限。") }
            }
            if let alerts = data["alerts"] as? [Object] {
                do { try await self.writeNotifications(alerts) }
                catch { if !Task.isCancelled { report("系统提醒未全部保存，请检查通知权限。") } }
            }
        }
    }

    private func writeCalendar(_ tasks: [Object]) throws {
        // Track only our own events by identifier and a private marker.
        var links = prefs.dictionary(forKey: "eventLinks") as? [String:String] ?? [:]
        defer { prefs.set(links, forKey: "eventLinks") }
        var active = Set<String>()
        func marker(_ id: String) -> URL? {
            var components = URLComponents()
            components.scheme = "nongplanner"
            components.host = "task"
            components.queryItems = [URLQueryItem(name: "id", value: id)]
            return components.url
        }
        func owned(_ id: String) -> EKEvent? {
            guard let ref = links[id], let event = events.event(withIdentifier: ref),
                  let expected = marker(id), event.url == expected else { return nil }
            return event
        }
        for task in tasks where !task.flag("deleted") && !task.flag("canceled") {
            let id = task.str("id"), day = task.str("date"), time = task.str("time")
            guard !id.isEmpty, day.count == 10, time.count == 5,
                  let start = dateParser.date(from: day + " " + time), active.insert(id).inserted else { continue }
            let event = owned(id) ?? EKEvent(eventStore: events)
            if event.eventIdentifier == nil {
                guard let calendar = events.defaultCalendarForNewEvents else { throw PlannerError("没有可写入的默认日历") }
                event.calendar = calendar
            }
            let minutes = Int(task.str("duration")) ?? (task["duration"] as? Int ?? 60)
            let end = start.addingTimeInterval(Double(min(1440,max(5,minutes))) * 60)
            let title = (task.flag("done") ? "✓ " : "") + task.str("title")
            let needsAlarm = !task.flag("done")
            if event.eventIdentifier != nil && event.title == title && event.startDate == start && event.endDate == end &&
                event.hasAlarms == needsAlarm && (event.notes ?? "") == task.str("note") { continue }
            event.title = title
            event.startDate = start
            event.endDate = end
            event.timeZone = dateParser.timeZone
            event.isAllDay = false
            event.notes = task.str("note")
            event.url = marker(id)
            event.alarms = needsAlarm ? [EKAlarm(relativeOffset: -900)] : []
            try events.save(event, span: .thisEvent)
            if let key = event.eventIdentifier { links[id] = key }
        }
        for id in Array(links.keys) where !active.contains(id) {
            if let event = owned(id) { try events.remove(event, span: .thisEvent) }
            links.removeValue(forKey: id)
        }
    }
    private func writeNotifications(_ rows: [Object]) async throws {
        let pending = await center.pendingNotificationRequests()
        try Task.checkCancellation()
        let keep = Set(rows.map { "nong." + $0.str("id") })
        let expired = pending.map { $0.identifier }.filter { $0.hasPrefix("nong.") && !keep.contains($0) }
        if !expired.isEmpty { center.removePendingNotificationRequests(withIdentifiers: expired) }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Asia/Shanghai")!
        for row in rows.prefix(60) {
            try Task.checkCancellation()
            guard let seconds = (row["when"] as? NSNumber)?.doubleValue, seconds > Date().timeIntervalSince1970 else { continue }
            let date = Date(timeIntervalSince1970: seconds)
            let components = calendar.dateComponents([.year,.month,.day,.hour,.minute,.timeZone], from: date)
            let trigger = UNCalendarNotificationTrigger(dateMatching: components, repeats: false)
            let content = UNMutableNotificationContent()
            content.title = row.str("title")
            content.body = row.str("body")
            content.sound = .default
            let identifier = "nong." + row.str("id")
            try await center.add(UNNotificationRequest(identifier: identifier, content: content, trigger: trigger))
        }
    }
}
