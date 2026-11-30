import XCTest
@testable import KNABADE

/// Real URLSession delegate delivery with a synthetic URLProtocol; never contacts a server.
private final class ERPResponseProtocol: URLProtocol, @unchecked Sendable {
    private static let lock = NSLock()
    private static var headers: [String: String] = [:]
    private static var chunks: [Data] = []
    private static var suspended = false
    private static var started: XCTestExpectation?
    static func configure(headers: [String: String] = [:], chunks: [Data], suspended: Bool = false, started: XCTestExpectation? = nil) {
        lock.lock(); defer { lock.unlock() }
        self.headers = headers; self.chunks = chunks; self.suspended = suspended; self.started = started
    }
    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "synthetic.example.test" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        Self.lock.lock()
        let headers = Self.headers, chunks = Self.chunks, suspended = Self.suspended, started = Self.started
        Self.lock.unlock()
        started?.fulfill()
        if suspended { return }
        let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        for chunk in chunks { client?.urlProtocol(self, didLoad: chunk) }
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

final class ERPHTTPTransportTests: XCTestCase {
    private func transport() -> ERPBoundedHTTPTransport {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [ERPResponseProtocol.self]
        return ERPBoundedHTTPTransport(configuration: configuration, maximumBytes: 8)
    }
    private var request: URLRequest { URLRequest(url: URL(string: "https://synthetic.example.test/response")!) }
    func testExactResponseLimitAcceptsChunkedData() async throws {
        ERPResponseProtocol.configure(chunks: [Data("1234".utf8), Data("5678".utf8)])
        let (body, _) = try await transport().send(request)
        XCTAssertEqual(body, Data("12345678".utf8))
    }
    func testUndeclaredLengthStopsAtIncrementalLimit() async {
        ERPResponseProtocol.configure(chunks: [Data("12345".utf8), Data("6789".utf8)])
        do { _ = try await transport().send(request); XCTFail("oversize body accepted") }
        catch { XCTAssertEqual(error as? ERPFailure, .tooLarge) }
    }
    func testDeclaredLengthIsRejectedBeforeBody() async {
        ERPResponseProtocol.configure(headers: ["Content-Length": "9"], chunks: [])
        do { _ = try await transport().send(request); XCTFail("oversize declaration accepted") }
        catch { XCTAssertEqual(error as? ERPFailure, .tooLarge) }
    }
    func testCancellationCompletesSuspendedRequestOnce() async {
        let started = expectation(description: "synthetic URLSession started")
        ERPResponseProtocol.configure(chunks: [], suspended: true, started: started)
        let transport = transport(), request = request
        let task = Task { try await transport.send(request) }
        await fulfillment(of: [started], timeout: 2)
        task.cancel()
        do { _ = try await task.value; XCTFail("cancelled request succeeded") }
        catch { XCTAssertTrue(error is CancellationError) }
    }
}
