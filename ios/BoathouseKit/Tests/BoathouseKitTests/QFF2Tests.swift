import XCTest
import Security
@testable import BoathouseKit
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

private final class SeenStub: URLProtocol, @unchecked Sendable {
    nonisolated(unsafe) static var last: URLRequest?
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        SeenStub.last = request
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data("{}".utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

/// QA package QF-F2: iOS pairing, lock screen, links, parsing.
final class QFF2Tests: XCTestCase {
    private func approval(detail: String? = nil, command: String? = nil, cut: Bool? = nil, folded: Bool? = nil, surface: String = "writes") -> ApprovalBody {
        var a = ApprovalBody(approvalId: "p", toolUseId: "t", surface: surface, title: "Run", summary: "ls", detail: detail, presentation: nil, status: .pending,
                             decidedBy: nil, reason: nil, expiresAt: nil, unattended: nil, strength: nil, nonce: nil, vault: nil, edited: nil, grant: nil, remember: nil, chatScope: nil, actionHash: "h")
        a.command = command; a.detailCut = cut; a.folded = folded
        return a
    }

    // ios-01
    func testPairAndJoinLinksNameTheirTargets() {
        let pair = DeepLink.parse(URL(string: "boathouse://pair?url=https%3A%2F%2Fevil.example%3A8443&code=123456")!)
        XCTAssertEqual(pair?.pairingTargets?.map(\.host), ["evil.example:8443"])
        XCTAssertNil(DeepLink.parse(URL(string: "boathouse://chat/a")!)?.pairingTargets)
        let json = #"[{"name":"Mac","url":"https://mac.ts.net","code":"123456"}]"#
        let n = Data(json.utf8).base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        let join = DeepLink.parse(URL(string: "boathouse://join?v=1&n=\(n)")!)
        XCTAssertEqual(join?.pairingTargets?.first?.name, "Mac")
        XCTAssertEqual(join?.pairingTargets?.first?.host, "mac.ts.net")
    }

    // ios-03
    func testApprovalDetailMarksEveryCut() {
        XCTAssertEqual(ApprovalDetail.shown(approval(detail: "ls -la"))?.cut, false)
        XCTAssertTrue(ApprovalDetail.canApprove(approval(detail: "ls")))
        let serverCut = ApprovalDetail.shown(approval(detail: "rm -rf a", cut: true))
        XCTAssertEqual(serverCut?.cut, true)
        XCTAssertTrue(serverCut!.text.hasSuffix(ApprovalDetail.cutMarker))
        let long = String(repeating: "x", count: ApprovalDetail.phoneLimit + 1)
        let phoneCut = ApprovalDetail.shown(approval(detail: long))
        XCTAssertEqual(phoneCut?.cut, true)
        XCTAssertTrue(phoneCut!.text.hasSuffix(ApprovalDetail.cutMarker))
        XCTAssertFalse(ApprovalDetail.canApprove(approval(detail: long)))
        XCTAssertEqual(ApprovalDetail.shown(approval(command: "git push"))?.text, "git push") // falls back to command
        XCTAssertFalse(ApprovalDetail.canApprove(approval(cut: true))) // cut with nothing to show
        XCTAssertNil(ApprovalDetail.shown(approval()))
    }
    func testApprovalDecodesNewFieldsAndFoldedIsHidden() throws {
        let j = #"{"approvalId":"p","toolUseId":"t","surface":"writes","title":"T","summary":"S","detail":"d","status":"pending","command":"c","detailCut":true,"folded":true}"#
        let a = try JSONDecoder().decode(ApprovalBody.self, from: Data(j.utf8))
        XCTAssertEqual(a.command, "c"); XCTAssertEqual(a.detailCut, true); XCTAssertEqual(a.folded, true)
        XCTAssertTrue(ApprovalSensitivity.isSensitive(a))
        func entry(_ b: ApprovalBody) -> Entry { Entry(seq: 1, entryId: "e", agentId: "a", body: .approval(b)) }
        XCTAssertTrue(Visibility.feed([entry(approval(folded: true))]).isEmpty)
        XCTAssertEqual(Visibility.feed([entry(approval())]).count, 1)
    }

    // ios-05
    func testApplyArchetypeUsesQueryItems() async {
        let cfg = URLSessionConfiguration.ephemeral
        cfg.protocolClasses = [SeenStub.self]
        let api = BoathouseAPI(baseURL: URL(string: "https://mac.ts.net")!, token: "t", session: URLSession(configuration: cfg))
        _ = try? await api.applyArchetype("bot1", "pirate")
        let u = SeenStub.last?.url?.absoluteString ?? ""
        XCTAssertEqual(SeenStub.last?.url?.path, "/api/botid/avatar/bot1", u)
        XCTAssertFalse(u.contains("%3F"), u)
        XCTAssertTrue(u.contains("mode=archetype") && u.contains("archetype=pirate"), u)
    }

    // ios-06
    func testConnectAndCodeLinks() {
        XCTAssertEqual(DeepLink.parse(URL(string: "boathouse://connect/google")!), .connect(pluginId: "google"))
        XCTAssertEqual(DeepLink.parse(URL(string: "boathouse://connect/mcp%3Aacme/")!), .connect(pluginId: "mcp:acme"))
        XCTAssertEqual(DeepLink.parse(href: "connect/github"), .connect(pluginId: "github"))
        XCTAssertEqual(DeepLink.parse(URL(string: "boathouse://code/bot-1/sess_2")!), .code(agentId: "bot-1", sessionId: "sess_2"))
        XCTAssertEqual(DeepLink.parse(URL(string: "boathouse://thread/bot-1/sess_2")!), .code(agentId: "bot-1", sessionId: "sess_2"))
        for bad in ["boathouse://connect", "boathouse://connect/", "boathouse://connect/a/b", "boathouse://code/a", "boathouse://code/a/b/c", "https://connect/google"] {
            XCTAssertNil(DeepLink.parse(URL(string: bad)!), bad)
        }
    }

    // ios-07
    func testLiveActivityPushOnlyWhenFlagged() {
        XCTAssertFalse(LiveActivityPush.enabled(infoValue: nil))
        XCTAssertFalse(LiveActivityPush.enabled(infoValue: ""))
        XCTAssertFalse(LiveActivityPush.enabled(infoValue: "$(BOATHOUSE_LIVE_ACTIVITY_PUSH)"))
        XCTAssertTrue(LiveActivityPush.enabled(infoValue: "YES"))
        XCTAssertTrue(LiveActivityPush.enabled(infoValue: true))
    }

    // ios-09
    func testOneUrlRuleAndEscapes() {
        for h in ["100.064.0.1", "100.+64.0.1", "100.64.0.1.", "100.64.0", "100.64.0.256", "0x64.64.0.1", "100.64.0.0x1", " 100.64.0.1", "１００.64.0.1", "100.63.0.1", "100.128.0.1"] {
            XCTAssertFalse(PairingInput.isTailnetIPv4(h), h)
        }
        XCTAssertTrue(PairingInput.isTailnetIPv4("100.64.0.1")); XCTAssertTrue(PairingInput.isTailnetIPv4("100.127.255.255"))
        let json = #"[{"name":"x","url":"http://100.064.0.1:4000","code":"123456"}]"#
        let n = Data(json.utf8).base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        XCTAssertNil(JoinLink.parse(URL(string: "boathouse://join?v=1&n=\(n)")!))
        XCTAssertFalse(PairingInput.isAllowed(URL(string: "http://localhost.evil.com")!))
        XCTAssertFalse(PairingInput.isAllowed(URL(string: "http://evil.ts.net.attacker.com")!))
        XCTAssertFalse(PairingInput.isAllowed(URL(string: "HTTP://EXAMPLE.COM")!))
        XCTAssertTrue(PairingInput.isAllowed(URL(string: "HTTP://MAC.TS.NET")!))
        XCTAssertEqual(ServerBook.usable([URL(string: "http://example.com")!, URL(string: "https://a.example")!, URL(string: "ftp://x.ts.net")!]), [URL(string: "https://a.example")!])
        XCTAssertNil(BoathouseAPI(baseURL: URL(string: "http://example.com")!, token: "t").terminalSocket("x"))
        XCTAssertNil(BoathouseAPI(baseURL: URL(string: "http://example.com")!, token: "t").browserSocket("x"))
        XCTAssertNotNil(BoathouseAPI(baseURL: URL(string: "https://mac.ts.net")!, token: "t").browserSocket("x"))
        XCTAssertNil(LiveTranscriber.url(base: URL(string: "http://example.com")!, agentId: "a"))
        XCTAssertEqual(BoathouseAPI(baseURL: URL(string: "HTTPS://mac.ts.net")!, token: "t").browserSocket("x")?.url.scheme, "wss") // an upper-case scheme must not downgrade to ws
    }

    // ios-10
    func testStoredReadTellsEmptyFromUnreadable() {
        let ok = StoredRead<Int>.classify(status: errSecSuccess, data: Data("5".utf8)) { Int(String(decoding: $0, as: UTF8.self)) }
        if case .value(5) = ok {} else { XCTFail("value") }
        if case .missing = StoredRead<Int>.classify(status: errSecItemNotFound, data: nil, decode: { _ in 1 }) {} else { XCTFail("missing") }
        if case .unreadable(false, nil) = StoredRead<Int>.classify(status: errSecInteractionNotAllowed, data: nil, decode: { _ in 1 }) {} else { XCTFail("locked") }
        if case .unreadable(true, let raw) = StoredRead<Int>.classify(status: errSecSuccess, data: Data("x".utf8), decode: { _ in nil }) { XCTAssertEqual(raw, Data("x".utf8)) } else { XCTFail("corrupt") }
        if case .unreadable(false, nil) = StoredRead<Int>.classify(status: errSecSuccess, data: nil, decode: { _ in 1 }) {} else { XCTFail("no data") }
    }

    // ios-11
    func testMjpegRejectsNegativeAndOversizeLength() {
        func body(_ len: String) -> Data { Data("--frame\r\nContent-Type: image/jpeg\r\nContent-Length: \(len)\r\n\r\nabcdef\r\n".utf8) }
        XCTAssertEqual(JpegFrames.split(body("-5")), [])
        XCTAssertEqual(JpegFrames.split(body("-1")), [])
        XCTAssertEqual(JpegFrames.split(body("\(JpegFrames.maxFrame + 1)")), [])
        XCTAssertEqual(JpegFrames.split(body("9223372036854775807")), [])
        XCTAssertEqual(JpegFrames.split(body("0")), [Data()])
        XCTAssertEqual(JpegFrames.split(body("3")), [Data("abc".utf8)])
    }

    // ios-13
    func testLockedNotificationBodyIsPlaceholder() {
        XCTAssertEqual(NotificationPrivacy.body("Send $500 to Bob", hideWhileLocked: true, locked: true), NotificationPrivacy.placeholder)
        XCTAssertEqual(NotificationPrivacy.body("Send $500 to Bob", hideWhileLocked: true, locked: false), "Send $500 to Bob")
        XCTAssertEqual(NotificationPrivacy.body("Send $500 to Bob", hideWhileLocked: false, locked: true), "Send $500 to Bob")
    }

    // review round 1
    func testCutCardOffersOnlyDenyOnEveryCard() {
        var cut = approval(detail: "rm -rf a", cut: true); cut.grant = true; cut.chatScope = "Bash: rm*"
        let ui = ApprovalRules.ui(cut, nowMs: 0)
        XCTAssertEqual(ui.buttons, [.deny]); XCTAssertEqual(ui.note, ApprovalDetail.cutNote)
        var whole = approval(detail: "ls"); whole.grant = true
        XCTAssertTrue(ApprovalRules.ui(whole, nowMs: 0).buttons.contains(.approve))
        XCTAssertTrue(ApprovalRules.ui(whole, nowMs: 0).buttons.contains(.alwaysAllow))
        // combining marks: one Character, thousands of scalars
        let zalgo = "a" + String(repeating: "\u{0301}", count: 5000)
        XCTAssertEqual(zalgo.count, 1)
        XCTAssertFalse(ApprovalDetail.canApprove(approval(detail: zalgo)))
        XCTAssertEqual(ApprovalDetail.shown(approval(detail: zalgo))?.text.unicodeScalars.count, ApprovalDetail.phoneLimit + ApprovalDetail.cutMarker.unicodeScalars.count + 1)
    }

    // round 2: the Home pending list and the notification Approve button read PendingApproval
    func testPendingListCutCardIsDenyOnlyAndSensitive() throws {
        func row(_ extra: String) throws -> PendingApproval {
            try JSONDecoder().decode(PendingApproval.self, from: Data(("{\"approvalId\":\"a\",\"botId\":\"b\",\"title\":\"t\",\"summary\":\"s\",\"inline\":true,\"actionHash\":\"h\"" + extra + "}").utf8))
        }
        let whole = try row(",\"detail\":\"ls\",\"command\":\"ls\"")
        XCTAssertTrue(whole.canApprove)
        XCTAssertFalse(ApprovalSensitivity.isSensitive(whole))
        let cut = try row(",\"detail\":\"ls\",\"detailCut\":true")
        XCTAssertEqual(cut.detailCut, true)
        XCTAssertFalse(cut.canApprove)
        XCTAssertTrue(ApprovalSensitivity.isSensitive(cut)) // the notification category opens the app instead of approving
        let long = try row(",\"command\":\"" + String(repeating: "x", count: ApprovalDetail.phoneLimit + 1) + "\"")
        XCTAssertFalse(long.canApprove) // the phone's own limit cuts it too
        XCTAssertTrue(try row("").canApprove) // older server: no text, nothing known to be hidden
    }

    func testPairLinksAreHeldUntilConfirmed() {
        var gate = LinkGate()
        let chat = DeepLink.chat(agentId: "a", entryId: nil)
        XCTAssertEqual(gate.receive(chat), chat); XCTAssertNil(gate.pending)
        let pair = DeepLink.parse(URL(string: "boathouse://pair?url=https%3A%2F%2Fevil.example&code=123456")!)!
        XCTAssertNil(gate.receive(pair)); XCTAssertEqual(gate.pending, pair)
        gate.cancel(); XCTAssertNil(gate.pending); XCTAssertNil(gate.confirm())
        let join = DeepLink.join(nodes: [JoinNode(name: "n", url: URL(string: "https://a.ts.net")!, code: "123456")])
        XCTAssertNil(gate.receive(join))
        XCTAssertEqual(gate.confirm(), join); XCTAssertNil(gate.confirm()) // once
    }

    func testJoinNodeNameCannotBreakTheAlert() {
        let n = JoinNode(name: "Mac\nApprove \u{202E}evil", url: URL(string: "https://a.ts.net")!, code: "123456")
        XCTAssertEqual(DeepLink.join(nodes: [n]).pairingTargets?.first?.name, "MacApprove evil")
    }

    func testEncodedSlashStaysInOneSegmentAndHostCaseFolds() {
        XCTAssertEqual(DeepLink.parse(URL(string: "boathouse://code/a%2Fb")!), nil)
        XCTAssertEqual(DeepLink.parse(URL(string: "boathouse://connect/a%2Fb")!), .connect(pluginId: "a/b"))
        XCTAssertEqual(DeepLink.parse(URL(string: "boathouse://CHAT//a")!), .chat(agentId: "a", entryId: nil))
    }

    func testPlainHttpWorksToATailscaleNumberOrName() {
        for s in ["http://100.99.2.50:4000", "http://mac.ts.net:4000", "100.99.2.50:4000", "mac.ts.net:4000"] {
            XCTAssertEqual(PairingInput.normalizeURL(s)?.scheme, "http", s)
            XCTAssertNil(PairingInput.problem(s), s)
        }
        XCTAssertNotNil(PairingInput.problem("http://192.168.1.5:4000"))
    }
}
