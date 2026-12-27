import XCTest
@testable import BoathouseKit
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Canned-response URLProtocol for the upload route (tests in this file run serially).
private final class UploadStub: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var status = 200
    nonisolated(unsafe) static var body = "{}"
    nonisolated(unsafe) static var last: URLRequest?
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        UploadStub.last = request
        let r = HTTPURLResponse(url: request.url!, statusCode: UploadStub.status, httpVersion: nil, headerFields: nil)!
        client?.urlProtocol(self, didReceive: r, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(UploadStub.body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

/// POST /api/attachments as the server's multipart reader (server uploads/multipart.ts) and the desktop's FormData expect it.
final class AttachmentUploadTests: XCTestCase {
    private func tempFile(_ bytes: Data) throws -> URL {
        let u = FileManager.default.temporaryDirectory.appendingPathComponent("bh-up-\(UUID().uuidString)")
        try bytes.write(to: u)
        return u
    }

    func testBodyIsAgentIdFieldThenOneFilePart() throws {
        let src = try tempFile(Data("hello world".utf8))
        let out = FileManager.default.temporaryDirectory.appendingPathComponent("bh-body-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: src); try? FileManager.default.removeItem(at: out) }
        try AttachmentUpload.writeBody(to: out, boundary: "B", agentId: "bot-1", fileURL: src, name: "notes.txt", mime: "text/plain")
        let want = "--B\r\nContent-Disposition: form-data; name=\"agentId\"\r\n\r\nbot-1\r\n"
            + "--B\r\nContent-Disposition: form-data; name=\"file\"; filename=\"notes.txt\"\r\nContent-Type: text/plain\r\n\r\n"
            + "hello world\r\n--B--\r\n"
        XCTAssertEqual(String(decoding: try Data(contentsOf: out), as: UTF8.self), want)
    }

    func testBinaryBytesAreCopiedVerbatim() throws {
        let bytes = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0xFF])
        let src = try tempFile(bytes)
        let out = FileManager.default.temporaryDirectory.appendingPathComponent("bh-body-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: src); try? FileManager.default.removeItem(at: out) }
        try AttachmentUpload.writeBody(to: out, boundary: "B", agentId: "a", fileURL: src, name: "p.png", mime: "image/png")
        let body = try Data(contentsOf: out)
        let head = AttachmentUpload.head(boundary: "B", agentId: "a", name: "p.png", mime: "image/png")
        XCTAssertEqual(body.prefix(head.count), head)
        XCTAssertEqual(body.dropFirst(head.count).prefix(bytes.count), bytes)
        XCTAssertEqual(body.suffix(8), Data("\r\n--B--\r\n".utf8).suffix(8))
    }

    func testDeleteCrewSendsFilesAsAQuery() async throws {
        UploadStub.status = 200; UploadStub.body = "{}"
        let cfg = URLSessionConfiguration.ephemeral; cfg.protocolClasses = [UploadStub.self]
        let api = BoathouseAPI(baseURL: URL(string: "http://127.0.0.1:1")!, token: "t", session: URLSession(configuration: cfg))
        try await api.deleteCrew("c1", files: true)
        XCTAssertEqual(UploadStub.last?.url?.absoluteString, "http://127.0.0.1:1/api/crews/c1?files=delete") // in the path it was sent as %3F and the server answered "No such crew"
        try await api.deleteCrew("c1")
        XCTAssertEqual(UploadStub.last?.url?.absoluteString, "http://127.0.0.1:1/api/crews/c1")
    }

    func testNameCannotBreakTheHeader() {
        XCTAssertEqual(AttachmentUpload.safeName("a\"b\r\nc.pdf"), "a_b__c.pdf")
        XCTAssertEqual(AttachmentUpload.safeName("../etc/x.txt"), ".._etc_x.txt")
        XCTAssertEqual(AttachmentUpload.safeName("  "), "file")
        XCTAssertEqual(AttachmentUpload.safeName("Résumé 2026.docx"), "Résumé 2026.docx")
    }

    func testEmptyMimeFallsBackAndEmptyAgentIsRefused() throws {
        let h = String(decoding: AttachmentUpload.head(boundary: "B", agentId: "a", name: "x", mime: ""), as: UTF8.self)
        XCTAssertTrue(h.contains("Content-Type: application/octet-stream\r\n"))
        let src = try tempFile(Data("x".utf8))
        defer { try? FileManager.default.removeItem(at: src) }
        let out = FileManager.default.temporaryDirectory.appendingPathComponent("bh-body-\(UUID().uuidString)")
        XCTAssertThrowsError(try AttachmentUpload.writeBody(to: out, boundary: "B", agentId: "", fileURL: src, name: "x", mime: "text/plain"))
    }

    /// Replies captured from a live server (POST /api/attachments, text and image), plus the fields newer servers add.
    func testParsesServerReplies() throws {
        let t = try AttachmentUpload.parse(Data(#"{"id":"a0cc7a43","name":"notes.txt","kind":"text","size":11}"#.utf8))
        XCTAssertEqual(t, AttachmentRef(id: "a0cc7a43", name: "notes.txt", kind: "text", size: 11))
        let p = try AttachmentUpload.parse(Data(#"{"id":"p1","name":"deck.pdf","kind":"pdf","size":9000,"pages":3,"web":{"title":"T","url":"https://x"}}"#.utf8))
        XCTAssertEqual(p.pages, 3)
        XCTAssertEqual(p.kind, "pdf")
    }

    func testRejectsRepliesThatAreNotAnAttachment() {
        XCTAssertThrowsError(try AttachmentUpload.parse(Data("<html>proxy</html>".utf8)))
        XCTAssertThrowsError(try AttachmentUpload.parse(Data(#"{"ok":true}"#.utf8)))
        XCTAssertThrowsError(try AttachmentUpload.parse(Data(#"{"id":"","name":"x"}"#.utf8)))
    }

    #if !canImport(FoundationNetworking) // URLProtocol stubbing of upload(fromFile:) is Apple-only
    private func api() -> BoathouseAPI {
        let c = URLSessionConfiguration.ephemeral
        c.protocolClasses = [UploadStub.self]
        return BoathouseAPI(baseURL: URL(string: "http://h.tail1.ts.net")!, token: "fake-token", session: URLSession(configuration: c))
    }

    func testUploadRequestShapeAndReply() async throws {
        UploadStub.status = 200; UploadStub.body = #"{"id":"att-1","name":"notes.txt","kind":"text","size":11}"#
        let src = try tempFile(Data("hello world".utf8))
        defer { try? FileManager.default.removeItem(at: src) }
        let ref = try await api().uploadAttachment(agentId: "bot-1", fileURL: src, name: "notes.txt", mime: "text/plain")
        XCTAssertEqual(ref.id, "att-1")
        let r = try XCTUnwrap(UploadStub.last)
        XCTAssertEqual(r.httpMethod, "POST")
        XCTAssertEqual(r.url?.path, "/api/attachments")
        XCTAssertEqual(r.value(forHTTPHeaderField: "Authorization"), "Bearer fake-token")
        XCTAssertEqual(r.value(forHTTPHeaderField: "X-Boathouse-Client"), "ios")
        XCTAssertTrue(r.value(forHTTPHeaderField: "Content-Type")?.hasPrefix("multipart/form-data; boundary=boathouse-") == true)
    }

    func testUploadSurfacesTheServersMessage() async throws {
        UploadStub.status = 400; UploadStub.body = #"{"error":"That file type isn't supported."}"#
        let src = try tempFile(Data("x".utf8))
        defer { try? FileManager.default.removeItem(at: src) }
        do { _ = try await api().uploadAttachment(agentId: "a", fileURL: src, name: "x.zip"); XCTFail("expected 400") }
        catch { XCTAssertEqual(error as? APIError, .server(status: 400, message: "That file type isn't supported.")) }
    }
    #endif
}
