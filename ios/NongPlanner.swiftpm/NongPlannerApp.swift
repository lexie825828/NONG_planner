import SwiftUI
import UIKit
import WebKit
import UserNotifications

@main
struct NongPlannerApp: App {
    @UIApplicationDelegateAdaptor(PlannerDelegate.self) var delegate
    var body: some Scene {
        WindowGroup {
            PlannerView().ignoresSafeArea(.container)
        }
    }
}

final class PlannerDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    static let route = Notification.Name("NongOpenReview")
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .sound])
    }
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        UserDefaults.standard.set(response.notification.request.identifier.hasPrefix("nong.habits") ? "life" : "review", forKey: "route")
        DispatchQueue.main.async { NotificationCenter.default.post(name: Self.route, object: nil) }
        completionHandler()
    }
}
struct PlannerView: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> PlannerController { PlannerController() }
    func updateUIViewController(_ uiViewController: PlannerController, context: Context) {}
    static func dismantleUIViewController(_ uiViewController: PlannerController, coordinator: ()) { uiViewController.detach() }
}

@MainActor
final class PlannerController: UIViewController, WKScriptMessageHandlerWithReply, WKNavigationDelegate, WKUIDelegate, UIDocumentPickerDelegate {
    private let store = PlannerStore()
    private let device = DevicePlanner()
    private let prefs = UserDefaults.standard
    private var browser: WKWebView!
    private var ready = false
    private var exporting: CheckedContinuation<Bool,Never>?
    private var temporary: URL?
    private var page: URL? {
        #if SWIFT_PACKAGE
        let bundle = Bundle.module
        #else
        let bundle = Bundle.main
        #endif
        return bundle.url(forResource: "index", withExtension: "html", subdirectory: "Web")
    }
    override func viewDidLoad() {
        super.viewDidLoad()
        let config = WKWebViewConfiguration()
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "nong")
        browser = WKWebView(frame: .zero, configuration: config)
        browser.navigationDelegate = self
        browser.uiDelegate = self
        browser.scrollView.contentInsetAdjustmentBehavior = .never
        browser.scrollView.keyboardDismissMode = .interactive
        browser.allowsLinkPreview = false
        browser.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(browser)
        NSLayoutConstraint.activate([
            browser.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            browser.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            browser.topAnchor.constraint(equalTo: view.topAnchor),
            browser.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        NotificationCenter.default.addObserver(self, selector: #selector(resume), name: UIApplication.didBecomeActiveNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(route), name: PlannerDelegate.route, object: nil)
        loadPlanner()
    }
    func detach() {
        browser?.configuration.userContentController.removeScriptMessageHandler(forName: "nong", contentWorld: .page)
        NotificationCenter.default.removeObserver(self)
        finishExport(false)
    }
    private func loadPlanner() {
        ready = false
        guard let page = page else {
            let label = UILabel(frame: view.bounds)
            label.text = "未找到计划本资源，请检查 Web 文件夹。"
            label.textAlignment = .center
            view.addSubview(label)
            return
        }
        browser.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard frame.isMainFrame, presentedViewController == nil else { completionHandler(false); return }
        let confirm = UIAlertController(title: "删除记录", message: message, preferredStyle: .alert)
        confirm.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in completionHandler(false) })
        confirm.addAction(UIAlertAction(title: "删除", style: .destructive) { _ in completionHandler(true) })
        present(confirm, animated: true)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { loadPlanner() }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = navigationAction.request.url
        let allowed = navigationAction.targetFrame?.isMainFrame == true && url?.isFileURL == true && url?.standardizedFileURL.path == page?.path
        decisionHandler(allowed ? .allow : .cancel)
    }
    @objc private func resume() {
        guard ready else { return }
        browser.evaluateJavaScript("window.dispatchEvent(new Event('nong-resume'))", completionHandler: nil)
        route()
    }
    @objc private func route() {
        guard ready, let target = prefs.string(forKey: "route") else { return }
        prefs.removeObject(forKey: "route")
        let command = target == "life" ? "document.querySelector('.nav-item[data-page=life]').click()" : "window.dispatchEvent(new Event('nong-open-review'))"
        browser.evaluateJavaScript(command, completionHandler: nil)
    }
    private func report(_ message: String) {
        browser.callAsyncJavaScript("window.dispatchEvent(new CustomEvent('nong-error',{detail:msg}))",
                                    arguments: ["msg": message], in: nil, in: .page, completionHandler: nil)
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, message.webView === browser, let page = page,
              browser.url?.standardizedFileURL.path == page.path, browser.url?.isFileURL == true,
              let raw = message.body as? String else { replyHandler(nil, "无法验证本机页面"); return }
        Task { @MainActor in
            do {
                let request = try Object.parse(Data(raw.utf8))
                let value = try await handle(request.str("action"), request["body"] as? Object ?? [:])
                replyHandler(String(decoding: try value.encoded(), as: UTF8.self), nil)
            } catch {
                let failure: Object = ["error":error.localizedDescription, "nativeStatus":(error as? PlannerError)?.code ?? 500]
                let json = try? failure.encoded()
                replyHandler(json.flatMap { String(data: $0, encoding: .utf8) }, nil)
            }
        }
    }
    private func handle(_ action: String, _ data: Object) async throws -> Object {
        switch action {
        case "startup":
            let status = try await device.status("status", store: store)
            return ["status":status, "snapshot":try store.snapshot(),
                    "theme":prefs.dictionary(forKey:"theme") ?? [:],"zoom":prefs.string(forKey:"zoom") ?? ""]
        case "snapshot": try store.save(data)
        case "api": return try await store.api(data)
        case "connect":
            try await store.pair(data)
            return try await device.status("status", store: store)
        case "resolve": try store.resolve()
        case "calendar", "habits", "reviews", "status": return try await device.status(action, store: store)
        case "planner": device.update(data) { [weak self] text in self?.report(text) }
        case "theme":
            if let theme = data as? [String:String] { prefs.set(theme, forKey: "theme") }
        case "zoom": prefs.set(data.str("zoom"), forKey: "zoom")
        case "feedback":
            if data.str("kind") == "complete" { UINotificationFeedbackGenerator().notificationOccurred(.success) }
            else { UISelectionFeedbackGenerator().selectionChanged() }
        case "export": try await export(data)
        case "ready": ready = true; route()
        default: throw PlannerError("此功能暂不可用")
        }
        return ["ok":true]
    }
    private func export(_ data: Object) async throws {
        let name = data.str("name")
        guard exporting == nil, presentedViewController == nil,
              name == (name as NSString).lastPathComponent, name.hasSuffix(".json") || name.hasSuffix(".ics") else {
            throw PlannerError("请先完成上一次文件保存")
        }
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = folder.appendingPathComponent(name)
        try Data(data.str("text").utf8).write(to: file, options: [.atomic,.completeFileProtection])
        temporary = folder
        let saved = await withCheckedContinuation { (continuation: CheckedContinuation<Bool,Never>) in
            exporting = continuation
            let picker = UIDocumentPickerViewController(forExporting: [file], asCopy: true)
            picker.delegate = self
            picker.modalPresentationStyle = .formSheet
            picker.isModalInPresentation = true
            present(picker, animated: true)
        }
        if !saved { throw PlannerError("已取消保存，原数据未替换") }
    }
    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { finishExport(false) }
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) { finishExport(!urls.isEmpty) }
    private func finishExport(_ saved: Bool) {
        if let folder = temporary { try? FileManager.default.removeItem(at: folder) }
        temporary = nil
        exporting?.resume(returning: saved)
        exporting = nil
    }
}
