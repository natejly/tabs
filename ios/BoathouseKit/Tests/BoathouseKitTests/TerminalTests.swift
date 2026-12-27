import XCTest
@testable import BoathouseKit

final class TerminalTests: XCTestCase {
    func testDecodesServerList() throws {
        let json = #"[{"id":"t1","agentId":"a","cli":"Claude Code","title":"repo","startedAt":1729830000000,"live":true,"interactive":true},{"id":"t2","agentId":"a","cli":"Cursor","title":"r","startedAt":1,"live":true,"interactive":false}]"#
        let list = try JSONDecoder().decode([CodingTerminal].self, from: Data(json.utf8))
        XCTAssertEqual(list.map(\.label), ["Claude Code · repo", "Cursor · r"])
        XCTAssertEqual(list.map(\.canType), [true, false])
    }

    func testCursorFollowsPagesAndResets() {
        var c = TermCursor()
        XCTAssertEqual(c.apply(TermPage(text: "ab", next: 2, reset: true)).reset, true)
        XCTAssertEqual(c.after, 2)
        let out = c.apply(TermPage(text: "c", next: 3, reset: false))
        XCTAssertEqual(out.text, "c"); XCTAssertFalse(out.reset); XCTAssertEqual(c.after, 3)
        XCTAssertTrue(TermCursor.more(TermPage(text: String(repeating: "x", count: 32 * 1024), next: 0, reset: false)))
        XCTAssertFalse(TermCursor.more(TermPage(text: "x", next: 0, reset: false)))
    }

    func testAccessoryKeysSendTerminalBytes() {
        XCTAssertEqual(TermKey.esc.bytes, "\u{1b}")
        XCTAssertEqual(TermKey.tab.bytes, "\t")
        XCTAssertEqual(TermKey.shiftTab.bytes, "\u{1b}[Z")
        XCTAssertEqual(TermKey.ctrlC.bytes, "\u{03}")
        XCTAssertEqual([TermKey.up, .down, .right, .left].map(\.bytes), ["\u{1b}[A", "\u{1b}[B", "\u{1b}[C", "\u{1b}[D"])
        XCTAssertEqual(Set(TermKey.allCases.map(\.accessibility)).count, TermKey.allCases.count)
    }

    func testSizeClampsToServerLimits() {
        XCTAssertEqual(TermSize(cols: 1, rows: 900), TermSize(cols: 2, rows: 200))
        XCTAssertEqual(TermSize(cols: 44, rows: 38).cols, 44)
    }

    func testRequestsUseOwnerBearerAndEncodedPaths() throws {
        let api = BoathouseAPI(baseURL: URL(string: "http://100.64.0.1:7777")!, token: "tok")
        let r = try api.request("POST", "/api/coding/terminals/\(BoathouseAPI.seg("cc/7f3a"))/input")
        XCTAssertEqual(r.url?.absoluteString, "http://100.64.0.1:7777/api/coding/terminals/cc7f3a/input")
        XCTAssertEqual(r.value(forHTTPHeaderField: "Authorization"), "Bearer tok")
    }

    @MainActor func testRestartKeepsOneConnection() async throws {
        let src = CountingSource()
        let s = TermStream()
        var drawn = ""
        for _ in 0..<5 { s.start(id: "t", source: src, intervalNs: 5_000_000, draw: { _, t in drawn += t }) }
        for _ in 0..<250 where drawn.isEmpty { try await Task.sleep(nanoseconds: 20_000_000) } // a busy machine is late
        try await Task.sleep(nanoseconds: 100_000_000) // a few more polls, so a second connection would show
        s.stop()
        XCTAssertEqual(src.maxConcurrent, 1)
        XCTAssertEqual(s.generation, 5)
        XCTAssertEqual(drawn, "hello")
        XCTAssertFalse(s.running)
    }

    @MainActor func testWriterKeepsOrderAndBatches() async throws {
        let src = PreviewTerminalSource()
        let w = TermWriter { try await src.terminalInput("p", $0) }
        for ch in ["h", "i", "\u{1b}[Z", "\r"] { w.write(ch) }
        for _ in 0..<250 where src.inputs.joined() != "hi\u{1b}[Z\r" { try await Task.sleep(nanoseconds: 20_000_000) }
        XCTAssertEqual(src.inputs.joined(), "hi\u{1b}[Z\r")
        XCTAssertLessThanOrEqual(src.inputs.count, 4)
    }

    func testPreviewEchoes() async throws {
        let src = PreviewTerminalSource()
        let first = try await src.terminalPage("p", after: 0)
        try await src.terminalInput("p", "hi")
        let next = try await src.terminalPage("p", after: first.next)
        XCTAssertEqual(next.text, "hi")
    }
}

private final class CountingSource: TerminalSource, @unchecked Sendable {
    private let lock = NSLock()
    private var active = 0
    var maxConcurrent = 0
    private var sent = false
    func terminals(agentId: String) async throws -> [CodingTerminal] { [] }
    func terminalPage(_ id: String, after: Int) async throws -> TermPage {
        lock.lock(); active += 1; maxConcurrent = max(maxConcurrent, active); lock.unlock()
        try? await Task.sleep(nanoseconds: 2_000_000)
        lock.lock(); active -= 1; let first = !sent && after == 0; if first { sent = true }; lock.unlock()
        return TermPage(text: first ? "hello" : "", next: 5, reset: false)
    }
    func terminalInput(_ id: String, _ data: String) async throws {}
    func terminalResize(_ id: String, _ size: TermSize) async throws {}
}

final class TermFrameTests: XCTestCase {
    func testDecodesServerFrames() {
        XCTAssertEqual(TermFrame.decode(#"{"t":"hello","pty":true}"#), .hello(pty: true))
        XCTAssertEqual(TermFrame.decode(#"{"t":"hello","pty":false}"#), .hello(pty: false))
        XCTAssertEqual(TermFrame.decode(#"{"t":"out","d":"a\r\nb"}"#), .out("a\r\nb"))
        XCTAssertEqual(TermFrame.decode(#"{"t":"exit"}"#), .exit)
        XCTAssertNil(TermFrame.decode(#"{"t":"out"}"#))
        XCTAssertNil(TermFrame.decode("nope"))
    }

    func testEncodesClientFramesAndSocketURL() throws {
        XCTAssertEqual(TermFrame.input("a\"\r"), #"{"d":"a\"\r","t":"in"}"#)
        XCTAssertEqual(TermFrame.resize(TermSize(cols: 80, rows: 24)), #"{"cols":80,"rows":24,"t":"resize"}"#)
        XCTAssertEqual(TermFrame.fixEol("a\nb\r\nc"), "a\r\nb\r\nc")
        let api = BoathouseAPI(baseURL: URL(string: "https://mac.ts.net/")!, token: "tok")
        let ep = try XCTUnwrap(api.terminalSocket("t/1"))
        XCTAssertEqual(ep.url.absoluteString, "wss://mac.ts.net/api/coding/terminals/t1/ws")
        XCTAssertEqual(ep.token, "tok")
    }
}
