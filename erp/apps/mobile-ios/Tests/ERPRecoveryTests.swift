import XCTest
import CryptoKit
@testable import KNABADE

private final class TestERPJournal: ERPRecoveryJournal, @unchecked Sendable {
    private let lock = NSLock()
    private var records: [String: ERPPendingCommand] = [:]
    var failSave = false
    var failRemove = false
    func read(scope: String) throws -> ERPPendingCommand? {
        lock.lock(); defer { lock.unlock() }; return records[scope]
    }
    func save(_ pending: ERPPendingCommand) throws {
        lock.lock(); defer { lock.unlock() }
        if failSave { throw ERPFailure.recoveryStorage }
        if let previous = records[pending.scope], previous != pending { throw ERPFailure.recoveryPending }
        records[pending.scope] = pending
    }
    func remove(scope: String, idempotencyKey: String) throws {
        lock.lock(); defer { lock.unlock() }
        if failRemove { throw ERPFailure.recoveryStorage }
        guard records[scope]?.idempotencyKey == idempotencyKey else { throw ERPFailure.recoveryStorage }
        records.removeValue(forKey: scope)
    }
}

private actor ScriptedERPTransport: ERPHTTPTransport {
    enum Step {
        case reply(Int, Data, [String: String])
        case failure(URLError.Code)
        case hold(String, XCTestExpectation)
    }
    private var steps: [Step]
    private var requests: [URLRequest] = []
    private var held: [String: (URLRequest, CheckedContinuation<(Data, HTTPURLResponse), Error>)] = [:]
    init(_ steps: [Step]) { self.steps = steps }
    func received() -> [URLRequest] { requests }
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        requests.append(request)
        guard !steps.isEmpty else { throw URLError(.badServerResponse) }
        switch steps.removeFirst() {
        case .reply(let status, let data, let headers):
            return (data, HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!)
        case .failure(let code): throw URLError(code)
        case .hold(let name, let expectation):
            return try await withCheckedThrowingContinuation { continuation in
                held[name] = (request, continuation); expectation.fulfill()
            }
        }
    }
    func finish(_ name: String, status: Int = 200, data: Data = Data("{}".utf8)) {
        guard let (request, continuation) = held.removeValue(forKey: name) else { return }
        continuation.resume(returning: (data, HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: nil)!))
    }
}

final class ERPRecoveryTests: XCTestCase {
    private let origin = "https://erp.example.test"
    private var command: ERPCommand { .init(name: "task.start", permission: "task.write", highRisk: false, schema: nil) }
    private var input: Data { Data(#"{"task_id":"task-1","amount":1.125}"#.utf8) }
    private func identity(_ user: String = "u1", _ company: String = "c1") -> Data {
        Data("{\"actor\":{\"userId\":\"\(user)\",\"companyId\":\"\(company)\",\"roles\":[\"OWNER\"],\"permissions\":[\"*\"]},\"user\":{\"id\":\"\(user)\"},\"csrfToken\":\"\(String(repeating: "c", count: 32))\"}".utf8)
    }
    private func login(_ user: String = "u1", _ company: String = "c1") -> ScriptedERPTransport.Step {
        .reply(200, identity(user, company), ["Set-Cookie": "knaba_session=\(String(repeating: "s", count: 32)); HttpOnly; Secure"])
    }
    private func signIn(_ client: ERPConsoleClient, origin: String? = nil) async throws {
        try await client.configure(origin ?? self.origin)
        _ = try await client.login(email: "synthetic@example.test", password: "private-test-password")
    }
    private func failure(_ expected: ERPFailure, _ operation: () async throws -> Void, file: StaticString = #filePath, line: UInt = #line) async {
        do { try await operation(); XCTFail("Expected failure", file: file, line: line) }
        catch { XCTAssertEqual(error as? ERPFailure, expected, file: file, line: line) }
    }

    func testRestartRestoresOriginalBodyKeyAndVersionWithoutAutomaticReplay() async throws {
        let journal = TestERPJournal()
        let transport = ScriptedERPTransport([login(), .failure(.timedOut)])
        let client = ERPConsoleClient(transport: transport, journal: journal)
        try await signIn(client)
        await failure(.unknownResult) { _ = try await client.execute(command, input: input, expectedVersion: 7) }
        let initialPending = await client.pendingCommand()
        let saved = try XCTUnwrap(initialPending)
        XCTAssertEqual(try journal.read(scope: saved.scope), saved)
        XCTAssertFalse(String(decoding: saved.body, as: UTF8.self).contains("private-test-password"))
        let request = (await transport.received())[1]
        XCTAssertEqual(request.httpBody, saved.body)
        let parsed = try XCTUnwrap(JSONSerialization.jsonObject(with: saved.body) as? [String: Any])
        XCTAssertEqual(parsed["expected_version"] as? Int, 7)
        XCTAssertEqual(parsed["idempotency_key"] as? String, saved.idempotencyKey)
        await client.forget()
        let secondTransport = ScriptedERPTransport([login(), .reply(200, Data(#"{"ok":true}"#.utf8), [:])])
        let second = ERPConsoleClient(transport: secondTransport, journal: journal)
        try await signIn(second)
        let restored = await second.pendingCommand(), beforeRetry = await secondTransport.received()
        XCTAssertEqual(restored, saved); XCTAssertEqual(beforeRetry.count, 1)
        _ = try await second.retryPending()
        let afterRetry = await secondTransport.received(), remaining = await second.pendingCommand()
        XCTAssertEqual(afterRetry[1].httpBody, request.httpBody)
        XCTAssertNil(remaining); XCTAssertNil(try journal.read(scope: saved.scope))
    }
    func testDifferentOriginCompanyOrUserCannotRestoreAnotherActorsPendingCommand() async throws {
        let journal = TestERPJournal()
        let first = ERPConsoleClient(transport: ScriptedERPTransport([login(), .failure(.networkConnectionLost)]), journal: journal)
        try await signIn(first)
        await failure(.unknownResult) { _ = try await first.execute(command, input: input) }
        let original = await first.pendingCommand()
        for (url, user, company) in [("https://other.example.test", "u1", "c1"), (origin, "u2", "c1"), (origin, "u1", "c2")] {
            let next = ERPConsoleClient(transport: ScriptedERPTransport([login(user, company)]), journal: journal)
            try await signIn(next, origin: url)
            let pending = await next.pendingCommand(); XCTAssertNil(pending)
        }
        let same = ERPConsoleClient(transport: ScriptedERPTransport([login()]), journal: journal)
        try await signIn(same, origin: "https://ERP.EXAMPLE.TEST/")
        let restored = await same.pendingCommand(); XCTAssertEqual(restored, original)
    }
    func testWriteAheadFailurePreventsMutationAndFirstDefiniteRejectionClearsIt() async throws {
        let journal = TestERPJournal(); journal.failSave = true
        let transport = ScriptedERPTransport([login(), .reply(400, Data(#"{"code":"VALIDATION"}"#.utf8), [:])])
        let client = ERPConsoleClient(transport: transport, journal: journal)
        try await signIn(client)
        await failure(.recoveryStorage) { _ = try await client.execute(command, input: input) }
        let requests = await transport.received(); XCTAssertEqual(requests.count, 1)
        journal.failSave = false
        await failure(.http(400, "VALIDATION")) { _ = try await client.execute(command, input: input) }
        let remaining = await client.pendingCommand(); XCTAssertNil(remaining)
    }
    func testRejectionAfterUnknownResultRetainsOriginalCommandAndBlocksNewMutation() async throws {
        let transport = ScriptedERPTransport([login(), .failure(.timedOut), .reply(403, Data(#"{"code":"DENIED"}"#.utf8), [:])])
        let client = ERPConsoleClient(transport: transport, journal: TestERPJournal())
        try await signIn(client)
        await failure(.unknownResult) { _ = try await client.execute(command, input: input) }
        let before = await client.pendingCommand()
        await failure(.unknownResult) { _ = try await client.retryPending() }
        let after = await client.pendingCommand(); XCTAssertEqual(after, before)
        await failure(.recoveryPending) { _ = try await client.execute(command, input: input) }
        let requests = await transport.received(); XCTAssertEqual(requests.count, 3)
    }
    func testAmbiguousResponsesRetainTheOriginalKey() async throws {
        let responses: [ScriptedERPTransport.Step] = [.reply(500, Data("{}".utf8), [:]),
            .reply(409, Data(#"{"code":"IDEMPOTENCY_CONFLICT"}"#.utf8), [:]), .reply(302, Data("{}".utf8), [:]),
            .reply(200, Data("invalid JSON".utf8), [:]), .reply(200, Data(repeating: 32, count: 2 * 1024 * 1024 + 1), [:])]
        for response in responses {
            let client = ERPConsoleClient(transport: ScriptedERPTransport([login(), response]), journal: TestERPJournal())
            try await signIn(client)
            await failure(.unknownResult) { _ = try await client.execute(command, input: input) }
            let pending = await client.pendingCommand(); XCTAssertNotNil(pending)
        }
    }
    func testChangedIdentityAnd401RetainJournalForSameActorReauthentication() async throws {
        for response in [ScriptedERPTransport.Step.reply(200, identity("different-user"), [:]), .reply(401, Data("{}".utf8), [:])] {
            let journal = TestERPJournal()
            let client = ERPConsoleClient(transport: ScriptedERPTransport([login(), .failure(.timedOut), response]), journal: journal)
            try await signIn(client)
            await failure(.unknownResult) { _ = try await client.execute(command, input: input) }
            let original = await client.pendingCommand()
            do { _ = try await client.refresh(); XCTFail("invalid session accepted") } catch {}
            let identity = await client.identity; XCTAssertNil(identity)
            let second = ERPConsoleClient(transport: ScriptedERPTransport([login()]), journal: journal)
            try await signIn(second)
            let restored = await second.pendingCommand(); XCTAssertEqual(restored, original)
        }
    }
    func testCredentialsNeverEnterRecoveryJournalOrNetwork() async throws {
        let transport = ScriptedERPTransport([login()])
        let client = ERPConsoleClient(transport: transport, journal: TestERPJournal())
        try await signIn(client)
        for payload in [#"{"currentPassword":"secret","otp":"123456"}"#, #"{"settings":[{"api_key":"private"}]}"#] {
            await failure(.sensitivePayload) { _ = try await client.execute(command, input: Data(payload.utf8)) }
        }
        let mfa = ERPCommand(name: "user.mfa.configure", permission: "identity.self", highRisk: true, schema: nil)
        await failure(.sensitivePayload) { _ = try await client.execute(mfa, input: Data("{}".utf8)) }
        let requests = await transport.received(), pending = await client.pendingCommand()
        XCTAssertEqual(requests.count, 1); XCTAssertNil(pending)
    }
    func testSuccessWithFailedJournalCleanupRetainsKeyForExplicitRetry() async throws {
        let journal = TestERPJournal(); journal.failRemove = true
        let transport = ScriptedERPTransport([login(), .reply(200, Data("{}".utf8), [:]), .reply(200, Data("{}".utf8), [:])])
        let client = ERPConsoleClient(transport: transport, journal: journal)
        try await signIn(client)
        await failure(.unknownResult) { _ = try await client.execute(command, input: input) }
        journal.failRemove = false
        _ = try await client.retryPending()
        let requests = await transport.received(); XCTAssertEqual(requests[1].httpBody, requests[2].httpBody)
    }
    func testOldLogoutCannotClearANewerLoginAndRevokesImmediately() async throws {
        let held = expectation(description: "logout suspended")
        let transport = ScriptedERPTransport([login(), .hold("logout", held), login("u2")])
        let client = ERPConsoleClient(transport: transport, journal: TestERPJournal())
        try await signIn(client)
        let task = Task { await client.logout() }
        await fulfillment(of: [held], timeout: 2)
        let signedOut = await client.identity; XCTAssertNil(signedOut)
        try await signIn(client)
        await transport.finish("logout", status: 401)
        await task.value
        let current = await client.identity; XCTAssertEqual(current?.actor.userId, "u2")
    }
    func testLateMeCannotClearNewIdentityAndMalformedCurrentMeFailsClosed() async throws {
        let held = expectation(description: "me suspended")
        let transport = ScriptedERPTransport([login(), .hold("me", held), login("u2"), .reply(200, Data(#"{"actor":{"userId":4,"companyId":"c1","roles":[],"permissions":[]},"user":{"id":"u2"}}"#.utf8), [:])])
        let client = ERPConsoleClient(transport: transport, journal: TestERPJournal())
        try await signIn(client)
        let task = Task { try await client.refresh() }
        await fulfillment(of: [held], timeout: 2)
        try await signIn(client)
        await transport.finish("me", data: identity("u1"))
        await failure(.accessChanged) { _ = try await task.value }
        let current = await client.identity; XCTAssertEqual(current?.actor.userId, "u2")
        do { _ = try await client.refresh(); XCTFail("malformed identity accepted") } catch { XCTAssertTrue(error is DecodingError) }
        let revoked = await client.identity; XCTAssertNil(revoked)
    }
    func testOldCommandResponseCannotClearNewOriginsPendingCommand() async throws {
        let held = expectation(description: "command suspended")
        let journal = TestERPJournal()
        let transport = ScriptedERPTransport([login(), .hold("command", held), login(), .failure(.timedOut)])
        let client = ERPConsoleClient(transport: transport, journal: journal)
        try await signIn(client)
        let task = Task { try await client.execute(command, input: input) }
        await fulfillment(of: [held], timeout: 2)
        let oldPending = await client.pendingCommand()
        let old = try XCTUnwrap(oldPending)
        try await signIn(client, origin: "https://other.example.test")
        await failure(.unknownResult) { _ = try await client.execute(command, input: input) }
        let next = await client.pendingCommand()
        await transport.finish("command")
        await failure(.accessChanged) { _ = try await task.value }
        let current = await client.pendingCommand(); XCTAssertEqual(current, next)
        XCTAssertEqual(try journal.read(scope: old.scope), old)
    }
    func testConcurrentMutationIsRejectedBeforeSecondNetworkRequest() async throws {
        let held = expectation(description: "first command suspended")
        let transport = ScriptedERPTransport([login(), .hold("command", held)])
        let client = ERPConsoleClient(transport: transport, journal: TestERPJournal())
        try await signIn(client)
        let task = Task { try await client.execute(command, input: input) }
        await fulfillment(of: [held], timeout: 2)
        await failure(.requestInFlight) { _ = try await client.retryPending() }
        await failure(.requestInFlight) { _ = try await client.execute(command, input: input) }
        let requests = await transport.received(); XCTAssertEqual(requests.count, 2)
        await transport.finish("command"); _ = try await task.value
    }
    @MainActor func testModelRestoresRecoveryBeforeLoadingOtherScreens() async throws {
        let journal = TestERPJournal()
        let transport = ScriptedERPTransport([login(), .reply(200, Data(#"{"counts":{}}"#.utf8), [:]),
                                              .reply(200, Data(#"{"items":[]}"#.utf8), [:]), .failure(.timedOut)])
        let first = ERPConsoleModel(client: ERPConsoleClient(transport: transport, journal: journal))
        first.origin = origin; first.email = "test@example.test"; first.password = "password"
        await first.signIn()
        first.selectedChannel = UUID().uuidString; first.messageText = "Synthetic message"
        await first.sendMessage()
        let pending = try XCTUnwrap(first.pending)
        let nextTransport = ScriptedERPTransport([login()])
        let next = ERPConsoleModel(client: ERPConsoleClient(transport: nextTransport, journal: journal))
        next.origin = origin; next.email = "test@example.test"; next.password = "password"
        await next.signIn()
        XCTAssertEqual(next.pending, pending); XCTAssertNotNil(next.identity)
        let requests = await nextTransport.received(); XCTAssertEqual(requests.count, 1)
    }
    @MainActor func testModelLateRefreshCannotSignOutNewAccount() async throws {
        let held = expectation(description: "model refresh suspended")
        let overview = ScriptedERPTransport.Step.reply(200, Data(#"{"counts":{}}"#.utf8), [:])
        let catalog = ScriptedERPTransport.Step.reply(200, Data(#"{"items":[]}"#.utf8), [:])
        let transport = ScriptedERPTransport([login(), overview, catalog, .hold("me", held),
                                              .reply(200, Data("{}".utf8), [:]), login("u2"), overview, catalog])
        let model = ERPConsoleModel(client: ERPConsoleClient(transport: transport, journal: TestERPJournal()))
        model.origin = origin; model.email = "test@example.test"; model.password = "password"
        await model.signIn()
        let refresh = Task { await model.reloadSession() }
        await fulfillment(of: [held], timeout: 2)
        await model.signOut()
        model.password = "new-password"; await model.signIn()
        await transport.finish("me", data: identity())
        await refresh.value
        XCTAssertEqual(model.identity?.actor.userId, "u2"); XCTAssertTrue(model.problem.isEmpty)
    }

}

final class ERPEncryptedRecoveryJournalTests: XCTestCase {
    private var directory: URL!
    private var file: URL { directory.appendingPathComponent("recovery.aesgcm") }
    override func setUpWithError() throws {
        directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    }
    override func tearDownWithError() throws { try FileManager.default.removeItem(at: directory) }
    private func store() -> ERPEncryptedRecoveryJournal {
        ERPEncryptedRecoveryJournal(file: file, keyProvider: { _ in Data(repeating: 17, count: 32) })
    }
    private func pending(_ index: Int = 1, key: String = UUID().uuidString) throws -> ERPPendingCommand {
        let actor = ERPActor(userId: "user-\(index)", companyId: "company", roles: [], permissions: [], siteIds: nil, customerIds: nil)
        let scope = try ERPPendingCommand.scope(origin: URL(string: "https://erp.example.test")!, actor: actor)
        let body = try JSONSerialization.data(withJSONObject: ["input": ["text": "private-recovery-body"], "idempotency_key": key, "expected_version": 4])
        return ERPPendingCommand(scope: scope, name: "message.send", idempotencyKey: key, body: body)
    }
    func testActualAESGCMNewInstancePersistenceAndIndependentFile() throws {
        let entry = try pending(); try store().save(entry)
        XCTAssertEqual(try store().read(scope: entry.scope), entry)
        let encrypted = try Data(contentsOf: file)
        XCTAssertNil(encrypted.range(of: Data("private-recovery-body".utf8)))
        XCTAssertEqual(try Data(contentsOf: file.appendingPathExtension("backup")), encrypted)
        XCTAssertFalse(FileManager.default.fileExists(atPath: directory.appendingPathComponent("queue-v1.aesgcm").path))
    }
    func testConflictAndStaleCleanupCannotReplaceOrDeletePendingWork() throws {
        let entry = try pending(); let journal = store(); try journal.save(entry)
        XCTAssertThrowsError(try journal.save(pending()))
        XCTAssertThrowsError(try journal.remove(scope: entry.scope, idempotencyKey: UUID().uuidString))
        XCTAssertEqual(try journal.read(scope: entry.scope), entry)
        try journal.remove(scope: entry.scope, idempotencyKey: entry.idempotencyKey)
        XCTAssertNil(try store().read(scope: entry.scope))
    }
    func testMissingPrimaryRecoversBackupButCorruptPrimaryNeverFallsBack() throws {
        let entry = try pending(); try store().save(entry)
        try FileManager.default.removeItem(at: file)
        XCTAssertEqual(try store().read(scope: entry.scope), entry)
        try Data("corrupt-primary".utf8).write(to: file)
        XCTAssertThrowsError(try store().read(scope: entry.scope))
        XCTAssertThrowsError(try store().save(pending(2)))
        XCTAssertEqual(try Data(contentsOf: file), Data("corrupt-primary".utf8))
    }
    func testScopeLimitDoesNotEvictAndOversizedFileFailsClosed() throws {
        let journal = store()
        for index in 0..<16 { try journal.save(pending(index)) }
        XCTAssertThrowsError(try journal.save(pending(17)))
        let first = try pending(0); XCTAssertNotNil(try journal.read(scope: first.scope))
        try Data(repeating: 1, count: 2 * 1024 * 1024 + 1).write(to: file)
        XCTAssertThrowsError(try journal.read(scope: first.scope))
    }
    func testAuthenticatedCiphertextTamperingAndInvalidEnvelopeAreRejected() throws {
        let entry = try pending(); try store().save(entry)
        var encrypted = try Data(contentsOf: file); encrypted[encrypted.count - 1] ^= 1
        try encrypted.write(to: file)
        XCTAssertThrowsError(try store().read(scope: entry.scope))
        let bad = try AES.GCM.seal(Data(#"{"version":2,"records":{}}"#.utf8), using: SymmetricKey(data: Data(repeating: 17, count: 32))).combined!
        try bad.write(to: file)
        XCTAssertThrowsError(try store().read(scope: entry.scope))
        let secret = ERPPendingCommand(scope: entry.scope, name: entry.name, idempotencyKey: entry.idempotencyKey,
            body: try JSONSerialization.data(withJSONObject: ["input": [:], "idempotency_key": entry.idempotencyKey, "csrfToken": "forbidden-session-token"]))
        XCTAssertThrowsError(try secret.validate())
    }
    func testWrongOrMissingKeyDoesNotOverwriteCiphertext() throws {
        let entry = try pending(); try store().save(entry)
        let before = try Data(contentsOf: file)
        let missing = ERPEncryptedRecoveryJournal(file: file, keyProvider: { _ in throw ERPFailure.recoveryStorage })
        XCTAssertThrowsError(try missing.read(scope: entry.scope))
        let wrong = ERPEncryptedRecoveryJournal(file: file, keyProvider: { _ in Data(repeating: 19, count: 32) })
        XCTAssertThrowsError(try wrong.save(pending(2)))
        XCTAssertEqual(try Data(contentsOf: file), before)
    }
}
