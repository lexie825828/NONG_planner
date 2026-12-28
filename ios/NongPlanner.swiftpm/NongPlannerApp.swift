import SwiftUI
import UIKit
import WebKit
import UniformTypeIdentifiers
import UserNotifications

@main
struct NongPlannerApp: App {
    @UIApplicationDelegateAdaptor(PlannerDelegate.self) var delegate
    var body: some Scene {
        WindowGroup {
            PlannerView().frame(maxWidth: .infinity, maxHeight: .infinity)
                .ignoresSafeArea(.container).preferredColorScheme(.light)
        }
    }
}

final class PlannerDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    static let route = Notification.Name("NongOpenReview")
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        if !Self.preview { UNUserNotificationCenter.current().delegate = self }
        return true
    }
    static var preview: Bool {
        #if targetEnvironment(simulator)
        if ProcessInfo.processInfo.environment["NONG_SMOKE"] == "preview" { return true }
        #endif
        return ProcessInfo.processInfo.environment["XCODE_RUNNING_FOR_PREVIEWS"] == "1"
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
    var preview = PlannerDelegate.preview
    func makeUIViewController(context: Context) -> PlannerController {
        let controller = PlannerController()
        controller.preview = preview
        return controller
    }
    func updateUIViewController(_ uiViewController: PlannerController, context: Context) {}
    static func dismantleUIViewController(_ uiViewController: PlannerController, coordinator: ()) { uiViewController.detach() }
}

struct PlannerView_Previews: PreviewProvider {
    static var previews: some View {
        PlannerView(preview: true).frame(maxWidth: .infinity, maxHeight: .infinity)
            .ignoresSafeArea(.container).preferredColorScheme(.light)
    }
}

@MainActor
final class PlannerController: UIViewController, WKScriptMessageHandlerWithReply, WKNavigationDelegate, WKUIDelegate, UIDocumentPickerDelegate {
    var preview = false
    private let store = PlannerStore()
    private let device = DevicePlanner()
    private let prefs = UserDefaults.standard
    private var browser: WKWebView!
    private var ready = false
    private var exporting: CheckedContinuation<Bool,Never>?
    private var restoringInk: CheckedContinuation<Object,Error>?
    private var temporary: URL?
    private let messageLabel = UILabel()
    private let retry = UIButton(type: .system)
    private let notice = UIStackView()
    private var timeout: Task<Void, Never>?
    private var loading: WKNavigation?
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.99, green: 0.98, blue: 0.95, alpha: 1)
        let config = WKWebViewConfiguration()
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "nong")
        browser = WKWebView(frame: .zero, configuration: config)
        browser.navigationDelegate = self
        browser.uiDelegate = self
        browser.scrollView.contentInsetAdjustmentBehavior = .never
        browser.scrollView.keyboardDismissMode = .interactive
        browser.allowsLinkPreview = false
        browser.isOpaque = false
        browser.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(browser)
        messageLabel.numberOfLines = 0
        messageLabel.textColor = .darkGray
        messageLabel.textAlignment = .center
        retry.setTitle("重新打开", for: .normal)
        retry.addTarget(self, action: #selector(loadPlanner), for: .touchUpInside)
        notice.axis = .vertical
        notice.spacing = 16
        notice.addArrangedSubview(messageLabel)
        notice.addArrangedSubview(retry)
        notice.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(notice)
        NSLayoutConstraint.activate([
            notice.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            notice.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            notice.widthAnchor.constraint(equalTo: view.widthAnchor, multiplier: 0.85),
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
        timeout?.cancel()
        browser?.configuration.userContentController.removeScriptMessageHandler(forName: "nong", contentWorld: .page)
        NotificationCenter.default.removeObserver(self)
        finishExport(false)
    }
    @objc private func loadPlanner() {
        timeout?.cancel()
        ready = false
        notice.isHidden = false
        retry.isHidden = true
        messageLabel.text = "Nong Planner\n正在打开计划本…"
        browser.alpha = 0
        loading = browser.loadHTMLString(PlannerPage.html, baseURL: nil)
        timeout = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 20_000_000_000)
            guard !Task.isCancelled, let self = self, !self.ready else { return }
            self.failure("页面启动超时，请重新打开。")
        }
    }
    private func failure(_ text: String) {
        timeout?.cancel()
        ready = false
        browser.alpha = 0
        messageLabel.text = "Nong Planner\n" + text
        notice.isHidden = false
        retry.isHidden = false
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if navigation === loading { failure(error.localizedDescription) }
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if navigation === loading { failure(error.localizedDescription) }
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard frame.isMainFrame, presentedViewController == nil else { completionHandler(false); return }
        let confirm = UIAlertController(title: "删除记录", message: message, preferredStyle: .alert)
        confirm.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in completionHandler(false) })
        confirm.addAction(UIAlertAction(title: "删除", style: .destructive) { _ in completionHandler(true) })
        present(confirm, animated: true)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if ready { loadPlanner() } else { failure("页面进程已停止。") }
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = navigationAction.request.url
        let allowed = navigationAction.targetFrame?.isMainFrame == true &&
            navigationAction.navigationType == .other && url?.absoluteString == "about:blank"
        decisionHandler(allowed ? .allow : .cancel)
    }
    @objc private func resume() {
        guard ready, !preview else { return }
        browser.evaluateJavaScript("window.dispatchEvent(new Event('nong-resume'))", completionHandler: nil)
        route()
    }
    @objc private func route() {
        guard ready, !preview, let target = prefs.string(forKey: "route") else { return }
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
        guard message.frameInfo.isMainFrame, message.webView === browser,
              browser.url?.absoluteString == "about:blank",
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
        if preview {
            switch action {
            case "connect", "resolve", "export", "ink", "voice": throw PlannerError("请在运行模式中使用此功能")
            case "theme", "zoom", "feedback": return ["ok":true]
            case "api":
                switch data.str("path") {
                case "/api/bootstrap": return ["token":"ios-local"]
                case "/api/settings" where data.str("method") == "GET": return ["ai":Object()]
                default: throw PlannerError("请在运行模式中使用此功能")
                }
            default: break
            }
        }
        switch action {
        case "startup":
            if preview {
                return ["status":["preview":true], "snapshot":["state":PlannerStore.empty,"revision":0,"dirty":false] as Object]
            }
            let remote = try store.connection()
            let status: Object = ["remote":remote.str("url"), "conflict":remote.flag("conflict"),
                                  "calendar":false, "notifications":false, "notificationPermission":false]
            return ["status":status, "snapshot":try store.snapshot(),
                    "theme":prefs.dictionary(forKey:"theme") ?? [:],"zoom":prefs.string(forKey:"zoom") ?? ""]
        case "voice":
            guard presentedViewController==nil,ready else {throw PlannerError("请先关闭当前窗口")}
            return await withCheckedContinuation { (reply:CheckedContinuation<Object,Never>) in
                let controller=VoiceDraft { result in reply.resume(returning:result) }
                present(controller,animated:true)
            }
        case "ink":
            guard presentedViewController==nil else {throw PlannerError("请先关闭当前页面")}
            switch data.str("op") {
            case "open":
                let value=try InkBook.open(data)
                guard !value.page.archived else {throw PlannerError("请先恢复手写页")}
                return try await withCheckedThrowingContinuation { (continuation:CheckedContinuation<Object,Error>) in
                    do {
                        let editor=try InkEditor(value,theme:data.str("theme")) { result in continuation.resume(returning:result) }
                        present(editor,animated:true)
                    } catch {continuation.resume(throwing:error)}
                }
            case "export":
                let archive=try InkBook.archive()
                try await export(["name":"Nong-Ink-"+String(Int(Date().timeIntervalSince1970))+".json","text":String(decoding:archive,as:UTF8.self)])
            case "import":
                return try await withCheckedThrowingContinuation { (continuation:CheckedContinuation<Object,Error>) in
                    restoringInk=continuation
                    let picker=UIDocumentPickerViewController(forOpeningContentTypes:[.json],asCopy:true)
                    picker.delegate=self
                    picker.isModalInPresentation=true
                    present(picker,animated:true)
                }
            default: return try InkBook.handle(data)
            }
        case "snapshot": if !preview { try store.save(data) }
        case "api": return try await store.api(data)
        case "connect":
            try await store.pair(data)
            return try await device.status("status", store: store)
        case "resolve": try store.resolve()
        case "calendar", "habits", "reviews", "status":
            if preview { return [:] }
            return try await device.status(action, store: store)
        case "planner":
            if ready && !preview { device.update(data) { [weak self] text in self?.report(text) } }
        case "theme":
            if let theme = data as? [String:String] { prefs.set(theme, forKey: "theme") }
        case "zoom": prefs.set(data.str("zoom"), forKey: "zoom")
        case "feedback":
            if data.str("kind") == "complete" { UINotificationFeedbackGenerator().notificationOccurred(.success) }
            else { UISelectionFeedbackGenerator().selectionChanged() }
        case "export": try await export(data)
        case "startupFailure": failure(data.str("message"))
        case "ready":
            timeout?.cancel()
            ready = true
            browser.alpha = 1
            notice.isHidden = true
            resume()
            #if targetEnvironment(simulator)
            if ProcessInfo.processInfo.environment["NONG_SMOKE"]=="draw" {
                let item=try InkBook.open(["key":"free","title":"Touch test","new":true])
                let editor=try InkEditor(item,theme:"blue"){_ in}
                present(editor,animated:false)
            }
            if let phase = ProcessInfo.processInfo.environment["NONG_SMOKE"], ["first","relaunch","preview"].contains(phase) {
                runUITest(phase)
            }
            #endif
        default: throw PlannerError("此功能暂不可用")
        }
        return ["ok":true]
    }
    #if targetEnvironment(simulator)
    private func runUITest(_ phase: String) {
        let test = """
        const sleep = ms => new Promise(r => setTimeout(r,ms));
        const find = async (selector, text='') => {
          for(let i=0;i<100;i++){
            const el = [...document.querySelectorAll(selector)].find(e=>e.innerText.includes(text) && e.offsetWidth>0 && e.offsetHeight>0);
            if(el) return el;
            await sleep(100);
          }
          throw Error('Missing '+selector);
        };
        await find('.native-ios .overview-grid');
        await sleep(800);
        if (phase==='preview') return 'ok';
        const title='Nong Planner 2024';
        if (phase==='first'){
          (await find('[data-action="add-task"]')).click();
          const input=await find('#modal [name=title]');
          input.value=title;
          input.dispatchEvent(new Event('input',{bubbles:true}));
          (await find('#modal .modal-actions .primary')).click();
          await find('.task-copy b', title);
          (await find('.nav-item[data-page=week]')).click();
          await find('[data-week-task]',title);
        } else {
          await find('.task-copy b', title);
          (await find('.nav-item[data-page=settings]')).click();
          await find('.version-badge','0.9.1');
          await sleep(900);
          (await find('[data-space=save]')).click();
          await find('[data-lastcopy]','最近备份');
          await sleep(500);
          (await find('[data-space=backups]')).click();
          (await find('[data-history]', '手动保留')).click();
          await find('#modal select[name=pick]');
          if(!document.querySelector('#modal select[name=pick]').textContent.includes(title)) throw Error('Backup did not preserve task');
          (await find('#modal [data-close]')).click();
          (await find('[data-space=log]')).click();
          await find('#modal h3','0.9.1');
          (await find('#modal [data-close]')).click();
        }
        if(phase==='first'){
          (await find('.nav-item[data-page=coach]')).click();
          (await find('[data-chat-action=new]')).click();
          const first=await find('[data-chat-draft]');
          first.value='本周安排';
          first.dispatchEvent(new Event('input',{bubbles:true}));
          (await find('[data-chat-action=voice]')).click();
          for(let n=0;n<120&&!document.querySelector('[data-chat-draft]')?.value.includes('读书笔记');n++)await sleep(100);
          const draft=(await find('[data-chat-draft]')).value;
          if(!draft.includes('本周安排')||!draft.includes('读书笔记'))throw Error('Voice draft was lost');
          if(document.querySelector('.chat-window .message.user'))throw Error('Sent without review');
        }
        (await find('.nav-item[data-page=today]')).click();
        (await find('[data-ink=day]')).click();
        await sleep(1800);
        return 'ok';
        """
        browser.callAsyncJavaScript(test, arguments: ["phase":phase], in: nil, in: .page) { result in
            let file = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
                .appendingPathComponent("nong-" + phase + ".txt")
            do {
                let outcome = try result.get() as? String
                if phase != "preview" {
                    guard let editor=self.presentedViewController as? InkEditor else { throw PlannerError("Missing ink editor") }
                    try editor.exerciseInk(phase=="first")
                }
                try (outcome ?? "Nothing returned").write(to: file, atomically: true, encoding: .utf8)
            } catch {
                try? String(describing: error).write(to: file, atomically: true, encoding: .utf8)
            }
        }
    }
    #endif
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
    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        if let result=restoringInk {restoringInk=nil;result.resume(returning:["cancelled":true]);return}
        finishExport(false)
    }
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        if let result=restoringInk {
            restoringInk=nil
            do {
                guard let file=urls.first else {throw PlannerError("请选择手写备份")}
                let count=try InkBook.restore(Data(contentsOf:file))
                result.resume(returning:["count":count])
            } catch {result.resume(throwing:PlannerError("无法读取手写备份，请选择 Nong-Ink 文件。"+error.localizedDescription))}
        } else {finishExport(!urls.isEmpty)}
    }
    private func finishExport(_ saved: Bool) {
        if let folder = temporary { try? FileManager.default.removeItem(at: folder) }
        temporary = nil
        exporting?.resume(returning: saved)
        exporting = nil
    }
}
