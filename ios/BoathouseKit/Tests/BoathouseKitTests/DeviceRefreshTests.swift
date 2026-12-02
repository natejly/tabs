import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import XCTest
@testable import BoathouseKit

/// Canned-response URLProtocol; one status/body per test (tests in this file run serially).
private final class Stub: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var status = 200
    nonisolated(unsafe) static var body = "{}"
    nonisolated(unsafe) static var last: URLRequest?
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        Stub.last = request
        let r = HTTPURLResponse(url: request.url!, statusCode: Stub.status, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: r, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(Stub.body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

private func api() -> BoathouseAPI {
    let c = URLSessionConfiguration.ephemeral
    c.protocolClasses = [Stub.self]
    return BoathouseAPI(baseURL: URL(string: "http://h.tail1.ts.net")!, token: "fake-token", session: URLSession(configuration: c))
}

final class DeviceRefreshTests: XCTestCase {
    func testDecodingWithAndWithoutExpiresAt() throws {
        let d = JSONDecoder()
        XCTAssertEqual(try d.decode(PairCompleteResponse.self, from: Data(#"{"deviceId":"d","deviceToken":"t","expiresAt":1700000000000}"#.utf8)).expiresAt, 1700000000000)
        XCTAssertNil(try d.decode(PairCompleteResponse.self, from: Data(#"{"deviceId":"d","deviceToken":"t"}"#.utf8)).expiresAt)
        XCTAssertNil(try d.decode(DeviceMe.self, from: Data(#"{"deviceId":"d","label":"x"}"#.utf8)).expiresAt)
        XCTAssertEqual(try d.decode(DeviceMe.self, from: Data(#"{"deviceId":"d","expiresAt":5}"#.utf8)).expiresAt, 5)
    }

    func testRefreshRequestAndResponse() async throws {
        Stub.status = 200; Stub.body = #"{"deviceId":"d","deviceToken":"new-fake","expiresAt":9}"#
        let r = try await api().refreshDevice()
        XCTAssertEqual(r?.deviceToken, "new-fake")
        XCTAssertEqual(Stub.last?.httpMethod, "POST")
        XCTAssertEqual(Stub.last?.url?.path, "/api/devices/me/refresh")
        XCTAssertEqual(Stub.last?.value(forHTTPHeaderField: "Authorization"), "Bearer fake-token")
    }

    func testRevokeDeviceRequest() async throws {
        Stub.status = 200; Stub.body = "{}"
        try await api().revokeDevice("d-b")
        XCTAssertEqual(Stub.last?.httpMethod, "DELETE")
        XCTAssertEqual(Stub.last?.url?.path, "/api/devices/d-b")
        XCTAssertEqual(Stub.last?.value(forHTTPHeaderField: "Authorization"), "Bearer fake-token")
    }

    func testDevicesDecodes() async throws {
        Stub.status = 200
        Stub.body = #"[{"id":"d","label":"Phone","platform":"ios","kind":"phone","online":false,"lastSeen":5,"canRunAgents":false,"revocable":true,"expiresAt":9},{"id":"home","label":"Mac","platform":"darwin","kind":"home","online":true,"lastSeen":6,"canRunAgents":true,"revocable":false}]"#
        let l = try await api().devices()
        XCTAssertEqual(l.map(\.id), ["d", "home"])
        XCTAssertEqual(Stub.last?.url?.path, "/api/devices")
        XCTAssertEqual(l[0].expiresAt, 9)
        XCTAssertNil(l[1].expiresAt)
    }

    func testRefresh404MeansNotSupported() async throws {
        Stub.status = 404; Stub.body = "{}"
        let r = try await api().refreshDevice()
        XCTAssertNil(r)
    }

    func testRefresh401Throws() async {
        Stub.status = 401; Stub.body = "{}"
        do { _ = try await api().refreshDevice(); XCTFail("expected 401") } catch { XCTAssertEqual(error as? APIError, .unauthorized) }
    }

    /// 401 keeps the queue intact and stops the replay (no per-item spin, nothing dropped or marked refused); a later replay with a valid token sends it.
    func testOutboxPausesOn401ThenResumes() async {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("bh-test-\(UUID().uuidString)")
        let box = Outbox(directory: dir)
        await box.add(agentId: "a", text: "one"); await box.add(agentId: "a", text: "two")
        let s = Sender401()
        let sent = await box.replay(using: s)
        XCTAssertEqual(sent, [])
        XCTAssertEqual(s.calls, 1)  // stopped at the first 401
        let kept = await box.items()
        XCTAssertEqual(kept.map(\.text), ["one", "two"])
        XCTAssertTrue(kept.allSatisfy { $0.lastError == nil })
        s.dead = false
        let resumed = await box.replay(using: s)
        XCTAssertEqual(resumed.count, 2)
    }
}

private final class Sender401: OutboxSender, @unchecked Sendable {
    var dead = true
    var calls = 0
    func upload(agentId: String, fileURL: URL, name: String, mime: String) async throws -> AttachmentRef { AttachmentRef(id: "x", name: name) }
    func send(_ request: SendPromptRequest) async throws { calls += 1; if dead { throw APIError.unauthorized } }
}
