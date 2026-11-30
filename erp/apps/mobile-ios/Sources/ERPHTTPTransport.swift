import Foundation

protocol ERPHTTPTransport: Sendable {
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse)
}

/// URLSession.data(for:) buffers the entire body. This delegate cancels at the byte limit instead.
struct ERPBoundedHTTPTransport: ERPHTTPTransport {
    var configuration: URLSessionConfiguration = .ephemeral
    var maximumBytes = 2 * 1024 * 1024
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let loader = ERPResponseLoader(maximumBytes: maximumBytes)
        return try await withTaskCancellationHandler(operation: {
            try await withCheckedThrowingContinuation { continuation in
                loader.start(request, configuration: configuration, continuation: continuation)
            }
        }, onCancel: { loader.cancel() })
    }
}

private final class ERPResponseLoader: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    private let lock = NSLock()
    private let maximumBytes: Int
    private var continuation: CheckedContinuation<(Data, HTTPURLResponse), Error>?
    private var session: URLSession?
    private var task: URLSessionDataTask?
    private var response: HTTPURLResponse?
    private var body = Data()
    private var cancelled = false
    init(maximumBytes: Int) { self.maximumBytes = maximumBytes }

    func start(_ request: URLRequest, configuration: URLSessionConfiguration,
               continuation: CheckedContinuation<(Data, HTTPURLResponse), Error>) {
        lock.lock()
        if cancelled { lock.unlock(); continuation.resume(throwing: CancellationError()); return }
        self.continuation = continuation
        let settings = configuration.copy() as! URLSessionConfiguration
        settings.timeoutIntervalForRequest = 15; settings.timeoutIntervalForResource = 30
        settings.httpCookieStorage = nil; settings.httpShouldSetCookies = false; settings.urlCache = nil
        let session = URLSession(configuration: settings, delegate: self, delegateQueue: nil)
        self.session = session
        let task = session.dataTask(with: request); self.task = task
        lock.unlock()
        task.resume()
    }
    func cancel() {
        lock.lock(); cancelled = true; lock.unlock()
        finish(.failure(CancellationError()))
    }
    private func finish(_ result: Result<(Data, HTTPURLResponse), Error>) {
        lock.lock()
        guard let continuation else { lock.unlock(); return }
        self.continuation = nil
        let session = self.session; self.session = nil; task = nil
        body.removeAll(keepingCapacity: false)
        lock.unlock()
        session?.invalidateAndCancel()
        continuation.resume(with: result)
    }
    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive raw: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard let response = raw as? HTTPURLResponse else {
            completionHandler(.cancel); finish(.failure(ERPFailure.invalidResponse)); return
        }
        guard response.expectedContentLength <= Int64(maximumBytes) else {
            completionHandler(.cancel); finish(.failure(ERPFailure.tooLarge)); return
        }
        lock.lock(); let active = continuation != nil; self.response = response; lock.unlock()
        completionHandler(active ? .allow : .cancel)
    }
    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        lock.lock()
        guard continuation != nil else { lock.unlock(); return }
        guard data.count <= maximumBytes - body.count else {
            lock.unlock(); finish(.failure(ERPFailure.tooLarge)); return
        }
        body.append(data); lock.unlock()
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if let error { finish(.failure(error)); return }
        lock.lock(); let response = self.response, body = self.body; lock.unlock()
        guard let response else { finish(.failure(ERPFailure.invalidResponse)); return }
        finish(.success((body, response)))
    }
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
