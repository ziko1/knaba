import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Native ERP account authentication; never reuses the employee GPS device bearer.
/// The existing KNABA server remains authoritative for every role and tenant decision.
struct ERPActor: Decodable, Sendable {
    let userId: String
    let companyId: String
    let roles: [String]
    let permissions: [String]
    let siteIds: [String]?
    let customerIds: [String]?
}
struct ERPUser: Decodable, Sendable {
    let id: String
    let name: String?
    let email: String?
}
struct ERPIdentity: Decodable, Sendable {
    let actor: ERPActor
    let user: ERPUser
    let csrfToken: String?
    let mode: String?
}
struct ERPItem: Decodable, Identifiable, Sendable {
    let id: String
    let kind: String
    let version: Int
    let data: [String: ERPField]
    var title: String {
        for key in ["name", "title", "code", "subject", "email", "description", "status", "state"] {
            if let value = data[key]?.string, !value.isEmpty { return value }
        }
        return kind + " · " + String(id.prefix(8))
    }
    var subtitle: String {
        ["status", "state", "activity", "siteId", "employeeId", "customerId"]
            .compactMap { key in data[key]?.string.map { "\(key): \($0)" } }.joined(separator: " · ")
    }
}
struct ERPPage: Decodable, Sendable {
    let items: [ERPItem]
    let has_more: Bool
    let next_cursor: String?
}
struct ERPCommand: Decodable, Identifiable, Sendable {
    let name: String
    let permission: String
    let highRisk: Bool?
    let schema: ERPField?
    var id: String { name }
}
struct ERPCommands: Decodable, Sendable { let items: [ERPCommand] }
struct ERPDashboard: Decodable, Sendable {
    let counts: [String: Int]
    let openDecisions: Int?
    let activeSites: Int?
    let activeShifts: Int?
}
struct ERPField: Codable, Sendable {
    let value: ERPAny
    init(from decoder: Decoder) throws { value = try ERPAny(from: decoder) }
    func encode(to encoder: Encoder) throws { try value.encode(to: encoder) }
    var string: String? { value.string }
    var dictionary: [String: ERPField]? { value.dictionary }
    var list: [ERPField]? { value.list }
    var bool: Bool? { value.bool }
}
indirect enum ERPAny: Codable, Sendable {
    case text(String), number(Double), boolean(Bool), object([String: ERPField]), array([ERPField]), null
    init(from decoder: Decoder) throws {
        let decoder = try decoder.singleValueContainer()
        if decoder.decodeNil() { self = .null }
        else if let value = try? decoder.decode(Bool.self) { self = .boolean(value) }
        else if let value = try? decoder.decode(Double.self) { self = .number(value) }
        else if let value = try? decoder.decode(String.self) { self = .text(value) }
        else if let value = try? decoder.decode([String: ERPField].self) { self = .object(value) }
        else { self = .array(try decoder.decode([ERPField].self)) }
    }
    func encode(to encoder: Encoder) throws {
        var encoder = encoder.singleValueContainer()
        switch self {
        case .text(let x): try encoder.encode(x)
        case .number(let x): try encoder.encode(x)
        case .boolean(let x): try encoder.encode(x)
        case .object(let x): try encoder.encode(x)
        case .array(let x): try encoder.encode(x)
        case .null: try encoder.encodeNil()
        }
    }
    var string: String? {
        switch self { case .text(let x): return x; case .number(let x): return String(x); case .boolean(let x): return x ? "true" : "false"; default: return nil }
    }
    var bool: Bool? { if case .boolean(let b) = self { return b }; return nil }
    var dictionary: [String: ERPField]? { if case .object(let d) = self { return d }; return nil }
    var list: [ERPField]? { if case .array(let a) = self { return a }; return nil }
}

enum ERPFailure: Error, LocalizedError, Equatable {
    case invalidOrigin, invalidPath, expired, invalidResponse, http(Int, String), tooLarge, accessChanged, invalidPayload
    case recoveryPending, recoveryStorage, unknownResult, requestInFlight, sensitivePayload
    var errorDescription: String? {
        switch self {
        case .invalidOrigin: return "Use the KNABA ERP HTTPS server address (without a path)."
        case .invalidPath: return "Unsupported ERP API path."
        case .expired: return "Your session has expired; sign in again."
        case .invalidResponse: return "Invalid response from KNABA server."
        case .tooLarge: return "Server response is too large."
        case .accessChanged: return "Access or server has changed. Sign in again."
        case .invalidPayload: return "Invalid command input."
        case .recoveryPending: return "Resolve the saved command before starting another action."
        case .recoveryStorage: return "The saved command cannot be read or stored safely."
        case .unknownResult: return "The action may have completed. Check or retry the saved request."
        case .requestInFlight: return "A request is already in progress."
        case .sensitivePayload: return "Use secure account settings for credential changes; credentials cannot enter the recovery journal."
        case .http(let status, let code): return "KNABA server: \(code) (\(status))."
        }
    }
}

/// Strict, configurable origin. No arbitrary schemes, credentials, paths or URL-embedded tokens.
enum ERPOrigin {
    static func validate(_ raw: String) -> URL? {
        guard raw.count <= 512,
              let value = URLComponents(string: raw.trimmingCharacters(in: .whitespacesAndNewlines)),
              value.scheme?.lowercased() == "https", let host = value.host, !host.isEmpty,
              value.user == nil, value.password == nil, value.query == nil, value.fragment == nil,
              value.path.isEmpty || value.path == "/", value.port == nil || value.port == 443 else { return nil }
        var clean = URLComponents()
        clean.scheme = "https"; clean.host = host.lowercased()
        return clean.url
    }
}

/// Identity and journal transitions stay actor-isolated. Every network suspension has an epoch fence.
actor ERPConsoleClient {
    private let transport: any ERPHTTPTransport
    private let journal: any ERPRecoveryJournal
    private var origin: URL?
    private var cookie: String?
    private var csrf: String?
    private var generation = 0
    private var scope: String?
    private var pending: ERPPendingCommand?
    private var mutationInFlight: UUID?
    private(set) var identity: ERPIdentity?

    init(transport: any ERPHTTPTransport = ERPBoundedHTTPTransport(),
         journal: any ERPRecoveryJournal = ERPEncryptedRecoveryJournal()) {
        self.transport = transport; self.journal = journal
    }
    func configure(_ raw: String) throws {
        guard let next = ERPOrigin.validate(raw) else { throw ERPFailure.invalidOrigin }
        if next != origin { reset() }
        origin = next
    }
    private func reset() {
        generation += 1; identity = nil; cookie = nil; csrf = nil; scope = nil
        pending = nil; mutationInFlight = nil
        // Unresolved journal entries deliberately survive sign-out and process death.
    }
    private func requireCurrent(_ epoch: Int) throws {
        guard epoch == generation else { throw ERPFailure.accessChanged }
    }
    func forget() { reset(); origin = nil }
    func pendingCommand() -> ERPPendingCommand? { identity == nil ? nil : pending }
    func sessionState() -> (ERPIdentity?, ERPPendingCommand?) { (identity, identity == nil ? nil : pending) }

    private func request(_ path: String, method: String = "GET", body: Data? = nil, authenticated: Bool = true) throws -> URLRequest {
        guard let base = origin else { throw ERPFailure.invalidOrigin }
        guard path.hasPrefix("/api/v1/"), !path.contains(".."), !path.contains("//"), !path.contains("#"),
              let url = URL(string: base.absoluteString + path), url.host == base.host, url.scheme == "https" else { throw ERPFailure.invalidPath }
        var request = URLRequest(url: url)
        request.httpMethod = method; request.cachePolicy = .reloadIgnoringLocalCacheData
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if authenticated {
            guard let cookie else { throw ERPFailure.expired }
            request.setValue("knaba_session=" + cookie, forHTTPHeaderField: "Cookie")
        }
        if method != "GET" {
            request.setValue(base.absoluteString, forHTTPHeaderField: "Origin")
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            if authenticated, let csrf { request.setValue(csrf, forHTTPHeaderField: "X-CSRF-Token") }
            request.httpBody = body ?? Data("{}".utf8)
        }
        return request
    }
    private func send(_ path: String, epoch: Int, method: String = "GET", body: Data? = nil, authenticated: Bool = true) async throws -> (Data, HTTPURLResponse) {
        try requireCurrent(epoch)
        let outgoing = try request(path, method: method, body: body, authenticated: authenticated)
        let (data, response): (Data, HTTPURLResponse)
        do { (data, response) = try await transport.send(outgoing) }
        catch { try requireCurrent(epoch); throw error }
        try requireCurrent(epoch)
        // Retain the cap even with injected transports. Production enforces it while receiving.
        guard data.count <= 2 * 1024 * 1024 else { throw ERPFailure.tooLarge }
        guard (200..<300).contains(response.statusCode) else {
            if response.statusCode == 401 && authenticated { reset() }
            let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
            let code = (json?["code"] as? String) ?? ((json?["error"] as? [String: Any])?["code"] as? String) ?? "HTTP_ERROR"
            throw ERPFailure.http(response.statusCode, String(code.prefix(60)))
        }
        return (data, response)
    }
    private func validToken(_ token: String) -> Bool {
        token.range(of: "^[A-Za-z0-9_-]{30,100}$", options: .regularExpression) != nil
    }
    func login(email: String, password: String, otp: String = "") async throws -> ERPIdentity {
        reset()
        let epoch = generation
        guard !email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, !password.isEmpty,
              email.utf8.count <= 320, password.utf8.count <= 4096,
              otp.isEmpty || otp.range(of: "^[0-9]{6}$", options: .regularExpression) != nil else { throw ERPFailure.invalidPayload }
        var payload: [String: String] = ["email": email.trimmingCharacters(in: .whitespacesAndNewlines), "password": password]
        if !otp.isEmpty { payload["otp"] = otp }
        do {
            let body = try JSONSerialization.data(withJSONObject: payload)
            let (data, response) = try await send("/api/v1/auth/login", epoch: epoch, method: "POST", body: body, authenticated: false)
            try requireCurrent(epoch)
            let decoded = try JSONDecoder().decode(ERPIdentity.self, from: data)
            guard let header = response.value(forHTTPHeaderField: "Set-Cookie"),
                  let match = header.range(of: "(?:^|[,;]\\s*)knaba_session=([A-Za-z0-9_-]{30,100})(?=;|,|$)", options: .regularExpression),
                  let sessionCookie = header[match].split(separator: "=").last.map(String.init),
                  let token = decoded.csrfToken, validToken(token), let origin else { throw ERPFailure.invalidResponse }
            let nextScope = try ERPPendingCommand.scope(origin: origin, actor: decoded.actor)
            let recovered = try journal.read(scope: nextScope)
            if let recovered { try recovered.validate(); guard recovered.scope == nextScope else { throw ERPFailure.recoveryStorage } }
            cookie = sessionCookie; csrf = token; identity = decoded; scope = nextScope; pending = recovered
            return decoded
        } catch {
            if epoch == generation { reset() }
            throw error
        }
    }
    func refresh() async throws -> ERPIdentity {
        let epoch = generation
        do {
            let (data, _) = try await send("/api/v1/me", epoch: epoch)
            try requireCurrent(epoch)
            let result = try JSONDecoder().decode(ERPIdentity.self, from: data)
            guard let origin, let scope,
                  try ERPPendingCommand.scope(origin: origin, actor: result.actor) == scope else { throw ERPFailure.accessChanged }
            if let token = result.csrfToken {
                guard validToken(token) else { throw ERPFailure.invalidResponse }
                csrf = token
            }
            identity = result
            return result
        } catch {
            // Malformed/changed identities fail closed. An older response cannot clear a newer login.
            if epoch == generation, error is DecodingError || error as? ERPFailure == .invalidResponse || error as? ERPFailure == .accessChanged { reset() }
            throw error
        }
    }
    func logout() async {
        let outgoing = cookie == nil ? nil : try? request("/api/v1/auth/logout", method: "POST")
        reset() // Revoke local access before the first suspension, using only captured credentials remotely.
        if let outgoing { _ = try? await transport.send(outgoing) }
    }
    func dashboard() async throws -> ERPDashboard {
        let epoch = generation; let (data, _) = try await send("/api/v1/dashboard", epoch: epoch); try requireCurrent(epoch)
        return try JSONDecoder().decode(ERPDashboard.self, from: data)
    }
    func catalog() async throws -> [ERPCommand] {
        let epoch = generation; let (data, _) = try await send("/api/v1/commands", epoch: epoch); try requireCurrent(epoch)
        return try JSONDecoder().decode(ERPCommands.self, from: data).items
    }
    func entities(_ kind: String, channelId: String? = nil) async throws -> [ERPItem] {
        guard kind.range(of: "^[a-z][a-z0-9_]{0,48}$", options: .regularExpression) != nil else { throw ERPFailure.invalidPath }
        let epoch = generation
        let path: String = channelId == nil ? "/api/v1/entities/\(kind)" : "/api/v1/channels/\(channelId!.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? "")/messages"
        var results: [ERPItem] = [], cursor: String? = nil, seen = Set<String>()
        for _ in 0..<10 {
            var url = path + "?limit=100"
            if let cursor { url += "&cursor=" + (cursor.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? "") }
            let (data, _) = try await send(url, epoch: epoch); try requireCurrent(epoch)
            let page = try JSONDecoder().decode(ERPPage.self, from: data)
            results.append(contentsOf: page.items)
            if !page.has_more { return results }
            guard let next = page.next_cursor, !next.isEmpty, seen.insert(next).inserted else { throw ERPFailure.invalidResponse }
            cursor = next
        }
        throw ERPFailure.tooLarge
    }
    func execute(_ command: ERPCommand, input: Data, expectedVersion: Int? = nil) async throws -> ERPField {
        guard identity != nil, let scope else { throw ERPFailure.expired }
        guard mutationInFlight == nil else { throw ERPFailure.requestInFlight }
        guard pending == nil else { throw ERPFailure.recoveryPending }
        guard ERPPendingCommand.validName(command.name), !command.permission.isEmpty,
              input.count <= 65_536, expectedVersion == nil || expectedVersion! >= 0 else { throw ERPFailure.invalidPayload }
        guard let raw = try JSONSerialization.jsonObject(with: input) as? [String: Any] else { throw ERPFailure.invalidPayload }
        guard command.name != "user.mfa.configure", !ERPPendingCommand.requiresCredentialHandling(raw) else { throw ERPFailure.sensitivePayload }
        let key = UUID().uuidString
        var body: [String: Any] = ["input": raw, "idempotency_key": key]
        if let expectedVersion { body["expected_version"] = expectedVersion }
        let attempt = ERPPendingCommand(scope: scope, name: command.name, idempotencyKey: key,
                                        body: try JSONSerialization.data(withJSONObject: body, options: .sortedKeys))
        try attempt.validate()
        try journal.save(attempt) // If durable storage fails, no network request is made.
        pending = attempt
        return try await perform(attempt, recovering: false, epoch: generation)
    }
    func retryPending() async throws -> ERPField {
        guard identity != nil, let scope else { throw ERPFailure.expired }
        guard mutationInFlight == nil else { throw ERPFailure.requestInFlight }
        guard let pending, pending.scope == scope else { throw ERPFailure.invalidPayload }
        return try await perform(pending, recovering: true, epoch: generation)
    }
    private func perform(_ attempt: ERPPendingCommand, recovering: Bool, epoch: Int) async throws -> ERPField {
        try requireCurrent(epoch)
        guard identity != nil, scope == attempt.scope, pending == attempt else { throw ERPFailure.accessChanged }
        guard mutationInFlight == nil else { throw ERPFailure.requestInFlight }
        let flight = UUID()
        mutationInFlight = flight
        defer { if mutationInFlight == flight { mutationInFlight = nil } }
        do {
            let (result, _) = try await send("/api/v1/commands/\(attempt.name)", epoch: epoch, method: "POST", body: attempt.body)
            try requireCurrent(epoch)
            let decoded = try JSONDecoder().decode(ERPField.self, from: result)
            try journal.remove(scope: attempt.scope, idempotencyKey: attempt.idempotencyKey)
            pending = nil
            return decoded
        } catch {
            guard epoch == generation else { throw ERPFailure.accessChanged }
            // A later rejection cannot prove that an earlier ambiguous attempt did not commit.
            if !recovering, case ERPFailure.http(let status, let code) = error,
               (400..<500).contains(status), status != 408, status != 429,
               code.uppercased() != "IDEMPOTENCY_CONFLICT" {
                do { try journal.remove(scope: attempt.scope, idempotencyKey: attempt.idempotencyKey); pending = nil }
                catch { throw ERPFailure.unknownResult }
                throw error
            }
            throw ERPFailure.unknownResult
        }
    }
    func messages(_ channelId: String) async throws -> [ERPItem] {
        guard UUID(uuidString: channelId) != nil else { throw ERPFailure.invalidPath }
        return try await entities("message", channelId: channelId)
    }
    func sendMessage(channelId: String, text: String, language: String) async throws {
        guard UUID(uuidString: channelId) != nil, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, text.count <= 12000 else { throw ERPFailure.invalidPayload }
        let cmd = ERPCommand(name: "message.send", permission: "chat.write", highRisk: false, schema: nil)
        let value: [String: String] = ["channel_id": channelId, "text": text.trimmingCharacters(in: .whitespacesAndNewlines), "language": language]
        _ = try await execute(cmd, input: JSONSerialization.data(withJSONObject: value))
    }
}
