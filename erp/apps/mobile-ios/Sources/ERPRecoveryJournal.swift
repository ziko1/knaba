import Foundation
import CoreFoundation
import CryptoKit

/// The exact submitted bytes survive process death. No password, cookie or CSRF is recorded.
struct ERPPendingCommand: Codable, Sendable, Equatable {
    let scope: String
    let name: String
    let idempotencyKey: String
    let body: Data

    static func scope(origin: URL, actor: ERPActor) throws -> String {
        guard !actor.userId.isEmpty, !actor.companyId.isEmpty,
              actor.userId.utf8.count <= 256, actor.companyId.utf8.count <= 256 else { throw ERPFailure.invalidResponse }
        let data = try JSONSerialization.data(withJSONObject: [origin.absoluteString, actor.companyId, actor.userId])
        return SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }
    static func validName(_ name: String) -> Bool {
        name.utf8.count <= 160 && name.range(of: "^[a-z][a-z0-9_]*(?:\\.[a-z][a-z0-9_]*)+$", options: .regularExpression) != nil
    }
    static func requiresCredentialHandling(_ value: Any, depth: Int = 0) -> Bool {
        guard depth <= 64 else { return true }
        if let object = value as? [String: Any] {
            let protected = Set(["password", "currentpassword", "newpassword", "secret", "otp", "totp", "totpsecret",
                                 "token", "devicetoken", "accesstoken", "refreshtoken", "session", "sessioncookie",
                                 "csrftoken", "csrf", "cookie", "authorization", "apikey", "sessiontoken", "idtoken", "authtoken", "bearer", "bearertoken",
                                 "clientsecret", "totpcode", "recoverycodes", "backupcodes"])
            return object.contains { key, value in
                let normalized = key.lowercased().filter { $0.isLetter }
                return protected.contains(normalized) || requiresCredentialHandling(value, depth: depth + 1)
            }
        }
        if let array = value as? [Any] { return array.contains { requiresCredentialHandling($0, depth: depth + 1) } }
        return false
    }
    func validate() throws {
        guard scope.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil,
              Self.validName(name), name != "user.mfa.configure", UUID(uuidString: idempotencyKey) != nil, body.count <= 70_000,
              let value = try JSONSerialization.jsonObject(with: body) as? [String: Any],
              Set(value.keys).isSubset(of: ["input", "idempotency_key", "expected_version"]),
              value["idempotency_key"] as? String == idempotencyKey,
              let input = value["input"] as? [String: Any], !Self.requiresCredentialHandling(input),
              try JSONSerialization.data(withJSONObject: input).count <= 65_536 else { throw ERPFailure.recoveryStorage }
        if let version = value["expected_version"] {
            // JSON booleans bridge to NSNumber too; reject them as versions.
            guard let number = version as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
                  number.doubleValue.isFinite, number.doubleValue >= 0,
                  number.doubleValue.rounded() == number.doubleValue,
                  number.doubleValue <= Double(Int.max) else { throw ERPFailure.recoveryStorage }
        }
    }
    var inputDescription: String {
        guard let value = try? JSONSerialization.jsonObject(with: body) as? [String: Any],
              let input = value["input"], let data = try? JSONSerialization.data(withJSONObject: input, options: [.prettyPrinted, .sortedKeys]),
              let text = String(data: data, encoding: .utf8) else { return "" }
        return text
    }
}

/// Synchronous methods intentionally avoid actor reentrancy between write-ahead storage and submission.
protocol ERPRecoveryJournal: Sendable {
    func read(scope: String) throws -> ERPPendingCommand?
    func save(_ pending: ERPPendingCommand) throws
    func remove(scope: String, idempotencyKey: String) throws
}

/// Separate file and Keychain account from the employee/GPS store. Never evicts unresolved work.
final class ERPEncryptedRecoveryJournal: ERPRecoveryJournal, @unchecked Sendable {
    private struct Envelope: Codable { let version: Int; var records: [String: ERPPendingCommand] }
    private static let lock = NSLock()
    private static let maximumBytes = 2 * 1024 * 1024
    private let file: URL
    private let keyProvider: @Sendable (Bool) throws -> Data
    private var backup: URL { file.appendingPathExtension("backup") }

    init(file: URL? = nil, keyProvider: (@Sendable (Bool) throws -> Data)? = nil) {
        self.file = file ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("KNABADE/erp-console-recovery-v1.aesgcm")
        self.keyProvider = keyProvider ?? { create in
            if let data = try Keychain.read("erp-console-recovery-key-v1") { return data }
            guard create else { throw ERPFailure.recoveryStorage }
            let key = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }
            try Keychain.write(key, account: "erp-console-recovery-key-v1")
            return key
        }
    }
    private func key(create: Bool) throws -> SymmetricKey {
        let bytes = try keyProvider(create)
        guard bytes.count == 32 else { throw ERPFailure.recoveryStorage }
        return SymmetricKey(data: bytes)
    }
    private func boundedRead(_ url: URL) throws -> Data {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        var data = Data()
        while let chunk = try handle.read(upToCount: min(8192, Self.maximumBytes + 1 - data.count)), !chunk.isEmpty {
            data.append(chunk)
            guard data.count <= Self.maximumBytes else { throw ERPFailure.recoveryStorage }
        }
        return data
    }
    private func load() throws -> Envelope {
        let manager = FileManager.default
        let source: URL
        if manager.fileExists(atPath: file.path) { source = file }
        else if manager.fileExists(atPath: backup.path) { source = backup }
        else { return Envelope(version: 1, records: [:]) }
        // Corrupt primary data never silently falls back to an older backup.
        let encrypted = try boundedRead(source)
        let plain = try AES.GCM.open(AES.GCM.SealedBox(combined: encrypted), using: key(create: false))
        let envelope = try JSONDecoder().decode(Envelope.self, from: plain)
        guard envelope.version == 1, envelope.records.count <= 16 else { throw ERPFailure.recoveryStorage }
        for (scope, pending) in envelope.records {
            guard scope == pending.scope else { throw ERPFailure.recoveryStorage }
            try pending.validate()
        }
        return envelope
    }
    private func write(_ envelope: Envelope) throws {
        let plain = try JSONEncoder().encode(envelope)
        guard plain.count <= Self.maximumBytes - 64,
              let encrypted = try AES.GCM.seal(plain, using: key(create: true)).combined else { throw ERPFailure.recoveryStorage }
        let directory = file.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true,
                                               attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
        var directoryURL = directory
        var resources = URLResourceValues(); resources.isExcludedFromBackup = true
        try directoryURL.setResourceValues(resources)
        // Both atomic files contain the NEW snapshot before a request may leave the client.
        // A missing primary can recover the last snapshot; a corrupt primary fails closed.
        for destination in [backup, file] {
            try encrypted.write(to: destination, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        }
    }
    func read(scope: String) throws -> ERPPendingCommand? {
        Self.lock.lock(); defer { Self.lock.unlock() }
        do { return try load().records[scope] } catch { throw ERPFailure.recoveryStorage }
    }
    func save(_ pending: ERPPendingCommand) throws {
        Self.lock.lock(); defer { Self.lock.unlock() }
        do {
            try pending.validate()
            var envelope = try load()
            if let existing = envelope.records[pending.scope] {
                guard existing == pending else { throw ERPFailure.recoveryPending }
                return
            }
            guard envelope.records.count < 16 else { throw ERPFailure.recoveryStorage }
            envelope.records[pending.scope] = pending
            try write(envelope)
        } catch ERPFailure.recoveryPending { throw ERPFailure.recoveryPending }
        catch { throw ERPFailure.recoveryStorage }
    }
    func remove(scope: String, idempotencyKey: String) throws {
        Self.lock.lock(); defer { Self.lock.unlock() }
        do {
            var envelope = try load()
            guard let existing = envelope.records[scope] else { return }
            guard existing.idempotencyKey == idempotencyKey else { throw ERPFailure.recoveryStorage }
            envelope.records.removeValue(forKey: scope)
            try write(envelope)
        } catch { throw ERPFailure.recoveryStorage }
    }
}
