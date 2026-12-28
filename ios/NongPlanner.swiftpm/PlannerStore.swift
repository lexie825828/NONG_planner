import Foundation
import Security

typealias Object = [String: Any]
struct PlannerError: LocalizedError {
    var message: String
    var code: Int
    init(_ text: String, _ status: Int = 400) { message = text; code = status }
    var errorDescription: String? { message }
}
extension Dictionary where Key == String, Value == Any {
    func str(_ key: String) -> String { self[key] as? String ?? "" }
    func flag(_ key: String) -> Bool { self[key] as? Bool ?? false }
    func encoded() throws -> Data { try JSONSerialization.data(withJSONObject: self) }
    static func parse(_ data: Data) throws -> Object {
        guard let obj = try JSONSerialization.jsonObject(with: data) as? Object else {
            throw PlannerError("收到无法识别的响应")
        }
        return obj
    }
}

// Keep each credential and its destination together, including during a switch.
enum Vault {
    static func query(_ name: String) -> Object {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: (Bundle.main.bundleIdentifier ?? "NongPlanner") + ".connections",
         kSecAttrAccount as String: name]
    }
    static func read(_ name: String) throws -> Object {
        var q = query(name)
        var result: CFTypeRef?
        q[kSecReturnData as String] = true
        let status = SecItemCopyMatching(q as CFDictionary, &result)
        if status == errSecItemNotFound { return [:] }
        guard status == errSecSuccess, let data = result as? Data else { throw PlannerError("无法读取钥匙串，请解锁设备后再试") }
        return try Object.parse(data)
    }
    static func write(_ name: String, _ value: Object) throws {
        let q = query(name)
        let fields: Object = [kSecValueData as String: try value.encoded(),
                              kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]
        var status = SecItemUpdate(q as CFDictionary, fields as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(q.merging(fields) { _, new in new } as CFDictionary, nil)
        }
        if status != errSecSuccess { throw PlannerError("无法保存连接到钥匙串") }
    }
}
final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
}

@MainActor
final class PlannerStore {
    static let empty = Dictionary(uniqueKeysWithValues:
        ["tasks","projects","habits","checkins","reviews","goals","notes","messages","sessions",
         "diaries","memories","weekTodos","plannerSettings"].map { ($0, [Object]()) })
    private let network = URLSession(configuration: .ephemeral, delegate: NoRedirect(), delegateQueue: nil)
    private var snapshotURL: URL {
        get throws {
            try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                        appropriateFor: nil, create: true).appendingPathComponent("planner.json")
        }
    }
    func snapshot() throws -> Object {
        let url = try snapshotURL
        guard FileManager.default.fileExists(atPath: url.path) else {
            return ["state": Self.empty, "revision": 0, "dirty": false]
        }
        let value = try Object.parse(Data(contentsOf: url))
        try validate(value)
        return value
    }
    func save(_ value: Object) throws {
        try validate(value)
        try value.encoded().write(to: snapshotURL, options: [.atomic, .completeFileProtection])
    }
    private func validate(_ value: Object) throws {
        guard let state = value["state"] as? Object, value["revision"] is NSNumber,
              Self.empty.keys.allSatisfy({ state[$0] is [Object] }) else {
            throw PlannerError("计划数据格式不完整，已停止替换")
        }
    }
    private func base(_ address: String, lan: Bool = false) throws -> String {
        guard let u = URLComponents(string: address), let host = u.host?.lowercased(), !host.isEmpty,
              u.user == nil, u.password == nil, u.query == nil, u.fragment == nil,
              u.port.map({ (1...65535).contains($0) }) ?? true else { throw PlannerError("请检查服务地址") }
        let ip = host.split(separator: ".").compactMap { UInt8($0) }
        let local = host.hasSuffix(".local") || (ip.count == 4 && ip.map({String($0)}).joined(separator: ".") == host &&
            (ip[0] == 10 || (ip[0] == 192 && ip[1] == 168) || (ip[0] == 172 && (16...31).contains(ip[1]))))
        guard u.scheme == "https" || (lan && local && u.scheme == "http") else {
            throw PlannerError(lan ? "请使用 HTTPS 或家庭局域网地址" : "模型 API 请填写 HTTPS 地址")
        }
        var result = address
        while result.hasSuffix("/") { result.removeLast() }
        return result
    }
    func connection() throws -> Object { try Vault.read("server") }
    func pair(_ fields: Object) async throws {
        let address = fields.str("address")
        if address.isEmpty { try Vault.write("server", [:]); return }
        let url = try base(address, lan: true), key = fields.str("secret")
        guard !key.isEmpty else { throw PlannerError("请填写电脑配对密钥") }
        let remote = try await http(url + "/api/state", "GET", nil, key)
        try validate(remote)
        try Vault.write("server", ["url": url, "key": key, "conflict": true])
    }
    func resolve() throws {
        var remote = try connection()
        remote["conflict"] = false
        try Vault.write("server", remote)
    }
    private func dav(_ config: Object, _ d: Object) async throws -> Object {
        let path = d.str("name"), verb = d.str("method")
        guard path.range(of:"^nong-(v8|[a-f0-9]{64})[.]json$",options:.regularExpression) != nil,
              ["GET","PUT"].contains(verb),
              let url = URL(string: try base(config.str("address")) + "/" + path) else { throw PlannerError("请检查云盘 HTTPS 地址") }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
        request.httpMethod = verb
        let auth = Data((config.str("user")+":"+config.str("secret")).utf8).base64EncodedString()
        request.setValue("Basic "+auth,forHTTPHeaderField:"Authorization")
        if verb=="GET" && path=="nong-v8.json" && !d.str("etag").isEmpty {
            request.setValue(d.str("etag"),forHTTPHeaderField:"If-None-Match")
        }
        if verb == "PUT" {
            let tag = d.str("etag")
            guard !tag.isEmpty else { throw PlannerError("云盘缺少版本号") }
            request.setValue(tag,forHTTPHeaderField:tag == "*" ? "If-None-Match" : "If-Match")
            request.setValue("application/octet-stream",forHTTPHeaderField:"Content-Type")
            request.httpBody = Data(d.str("text").utf8)
        }
        let (bytes,response) = try await network.data(for:request)
        guard let res = response as? HTTPURLResponse, bytes.count <= 24000000 else { throw PlannerError("云文件无法读取") }
        if [401,403].contains(res.statusCode) { throw PlannerError("云盘授权失败，请检查应用密码") }
        return ["status":res.statusCode,"text":verb == "GET" && res.statusCode == 200 ? String(decoding:bytes,as:UTF8.self) : "",
                "etag":res.value(forHTTPHeaderField:"ETag") ?? ""]
    }
    private func deviceRequest(_ d: Object) async throws -> Object {
        switch d.str("op") {
        case "put","get":
            let key = d.str("key")
            guard key.range(of:"^(vault|journal|blob-[a-f0-9]{64}|backup-[a-f0-9-]{36})$",options:.regularExpression) != nil else { throw PlannerError("文件名错误") }
            let url = try snapshotURL.deletingLastPathComponent().appendingPathComponent(key+".json")
            if d.str("op") == "get" {
                guard FileManager.default.fileExists(atPath:url.path) else { return ["value":NSNull()] }
                return try Object.parse(Data(contentsOf:url))
            }
            if d["value"] is NSNull {
                if FileManager.default.fileExists(atPath:url.path) { try FileManager.default.removeItem(at:url) }
            } else {
                try (["value":d["value"] ?? NSNull()] as Object).encoded().write(to:url,options:[.atomic,.completeFileProtection])
            }
        case "link":
            let res = try await dav(d,["method":"GET","name":"nong-v8.json"])
            guard [200,404].contains(res["status"] as? Int ?? 0) else { throw PlannerError("无法连接 WebDAV") }
            try Vault.write("webdav",d)
        case "unlink": try Vault.write("webdav",[:])
        case "dav": return try await dav(Vault.read("webdav"),d)
        case "release":
            let r = try await http("https://api.github.com/repos/lexie825828/NONG_planner/releases/latest","GET",nil,"")
            return ["tag_name":r.str("tag_name"),"body":String(r.str("body").prefix(2000))]
        case "redeem":
            let url = try base(d.str("address"),lan:true)
            let r = try await http(url+"/api/redeem","POST",["name":"iPad","nonce":d.str("nonce"),"pin":d.str("pin")],"")
            try await pair(["address":url,"secret":r.str("token")])
        default: throw PlannerError("未知本机操作")
        }
        return ["ok":true]
    }

    func api(_ args: Object) async throws -> Object {
        let path = args.str("path"), method = args.str("method"), data = args["data"] as? Object
        if path == "/api/device", let payload = data { return try await deviceRequest(payload) }
        if path == "/api/bootstrap" { return ["token": "ios-local"] }
        guard ["GET /api/state","PUT /api/state","GET /api/settings","PUT /api/settings","POST /api/coach"]
            .contains(method + " " + path) else { throw PlannerError("未知请求") }
        let remote = try connection()
        if !remote.str("url").isEmpty {
            if remote.flag("conflict") && method != "GET" { throw PlannerError("请先在设置中选择保留的数据版本", 409) }
            var result = try await http(remote.str("url") + path, method, data, remote.str("key"))
            if path == "/api/settings", method == "GET" {
                result["calendarUrl"] = remote.str("url") + result.str("calendarPath")
            }
            if path == "/api/state", method == "GET" { try validate(result) }
            return result
        }
        if path == "/api/state", method == "GET" { return try snapshot() }
        let ai = try Vault.read("ai")
        if path == "/api/settings" {
            if method == "GET" {
                return ["ai": ["url": ai.str("url"),"model": ai.str("model"),"hasKey": !ai.str("key").isEmpty] as Object,
                        "calendarPath": "/calendar.ics"]
            }
            guard let fields = data else { throw PlannerError("请填写模型设置") }
            let address = fields.str("url").trimmingCharacters(in: .whitespacesAndNewlines)
            let url = address.isEmpty ? "" : (try base(address))
            var key = fields.str("key").trimmingCharacters(in: .whitespacesAndNewlines)
            if fields.flag("clearKey") { key = "" }
            else if key.isEmpty && !ai.str("key").isEmpty {
                guard url == ai.str("url") else { throw PlannerError("更换服务地址时，请重新填写或清除旧密钥") }
                key = ai.str("key")
            }
            try Vault.write("ai", ["url":url,"model":fields.str("model").trimmingCharacters(in: .whitespacesAndNewlines),"key":key])
            return ["ok": true]
        }
        guard path == "/api/coach", let data = data, let messages = data["modelMessages"] as? [Object],
              !ai.str("model").isEmpty, !ai.str("url").isEmpty else { throw PlannerError("请先在设置中连接模型服务") }
        let url = try base(ai.str("url"))
        let session = data.str("sessionId").replacingOccurrences(of: "[^a-zA-Z0-9_.:-]", with: "_", options: .regularExpression)
        let result = try await http(url + "/chat/completions", "POST",
                                    ["model": ai.str("model"), "messages": messages], ai.str("key"),
                                    session: session.isEmpty ? "nong-default" : String(session.prefix(128)))
        guard let choices = result["choices"] as? [Object], let message = choices.first?["message"] as? Object,
              let content = message["content"] as? String else { throw PlannerError("模型返回格式无效，请检查 Chat Completions 兼容性") }
        return ["rawContent": content]
    }
    private func http(_ endpoint: String, _ method: String, _ body: Object?, _ key: String, session: String? = nil) async throws -> Object {
        guard let url = URL(string: endpoint), key.rangeOfCharacter(from: .newlines) == nil else { throw PlannerError("连接信息格式不正确") }
        var request = URLRequest(url: url, timeoutInterval: 90)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("NongPlanner/0.9.1", forHTTPHeaderField: "User-Agent")
        if let session = session { request.setValue(session, forHTTPHeaderField: "x-opencode-session") }
        if !key.isEmpty { request.setValue("Bearer " + key, forHTTPHeaderField: "Authorization") }
        if let body = body {
            request.httpBody = try body.encoded()
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        let (bytes, response) = try await network.data(for: request)
        guard let r = response as? HTTPURLResponse else { throw PlannerError("服务无响应") }
        if !(200...299).contains(r.statusCode) {
            let reason = (try? Object.parse(bytes))?.str("error") ?? ""
            let fallback = r.statusCode == 401 ? "密钥无效" : "服务请求失败，请检查地址和模型设置"
            throw PlannerError((reason.isEmpty ? fallback : String(reason.prefix(180))) + " (HTTP \(r.statusCode))", r.statusCode)
        }
        return try Object.parse(bytes)
    }
}
