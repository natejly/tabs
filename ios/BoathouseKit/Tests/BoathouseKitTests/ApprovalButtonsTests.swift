import XCTest
@testable import BoathouseKit

final class ApprovalButtonsTests: XCTestCase {
    private func approval(_ status: ApprovalStatus = .pending, strength: String? = nil, unattended: Bool? = nil, expiresAt: Double? = nil,
                          surface: String = "host_shell", vault: ApprovalBody.Vault? = nil, grant: Bool? = true, remember: String? = nil, chatScope: String? = nil, hash: String? = "abc") -> ApprovalBody {
        ApprovalBody(approvalId: "p", toolUseId: "t", surface: surface, title: "Run", summary: "ls", detail: nil, presentation: nil, status: status,
                     decidedBy: nil, reason: nil, expiresAt: expiresAt, unattended: unattended, strength: strength, nonce: nil, vault: vault, edited: nil, grant: grant, remember: remember, chatScope: chatScope, actionHash: hash)
    }

    func testPendingNormal() {
        XCTAssertEqual(ApprovalRules.ui(approval(), nowMs: 0).buttons, [.approve, .deny, .alwaysAllow])
        XCTAssertEqual(ApprovalRules.ui(approval(strength: "normal"), nowMs: 0).buttons, [.approve, .deny, .alwaysAllow])
    }
    func testAlwaysChatOnlyWithScope() {
        XCTAssertEqual(ApprovalRules.ui(approval(chatScope: "Bash: git status*"), nowMs: 0).buttons, [.approve, .deny, .alwaysAllow, .alwaysChat])
        XCTAssertEqual(ApprovalRules.ui(approval(), nowMs: 0).buttons, [.approve, .deny, .alwaysAllow])
        XCTAssertEqual(ApprovalRules.ui(approval(strength: "touchid", chatScope: "x"), nowMs: 0).buttons, [])
        // a limited phone's "always" is taken as allow-once, so it is not offered one
        XCTAssertEqual(ApprovalRules.ui(approval(chatScope: "Bash: git status*"), nowMs: 0, limited: true).buttons, [.approve, .deny])
    }
    func testUnattendedHasNoRuleButton() {
        XCTAssertEqual(ApprovalRules.ui(approval(unattended: true, expiresAt: 1000), nowMs: 0).buttons, [.approve, .deny, .alwaysAllow])
    }
    func testTouchIdHasNoButtonsAndANote() {
        let ui = ApprovalRules.ui(approval(strength: "touchid"), nowMs: 0)
        XCTAssertEqual(ui.buttons, [])
        XCTAssertEqual(ui.note, "Needs your Mac")
    }
    func testExpired() {
        XCTAssertEqual(ApprovalRules.ui(approval(.expired), nowMs: 0).buttons, [])
        // a pending unattended card past its deadline reads as expired
        let late = ApprovalRules.ui(approval(unattended: true, expiresAt: 500), nowMs: 600)
        XCTAssertEqual(late.status, .expired)
        XCTAssertEqual(late.buttons, [])
    }
    func testMissingHashDisablesApprove() {
        let ui = ApprovalRules.ui(approval(hash: nil), nowMs: 0)
        XCTAssertEqual(ui.buttons, [])
        XCTAssertNotNil(ui.note)
    }
    func testAttendedPastExpiryIsExpired() {
        let ui = ApprovalRules.ui(approval(expiresAt: 500), nowMs: 600)
        XCTAssertEqual(ui.status, .expired)
        XCTAssertEqual(ApprovalRules.ui(approval(expiresAt: 500), nowMs: 100).status, .pending)
    }
    func testDecidedHasNoButtons() {
        for s: ApprovalStatus in [.approved, .denied, .autoApproved, .autoBlocked, .skipped, .other] {
            XCTAssertEqual(ApprovalRules.ui(approval(s), nowMs: 0).buttons, [], "\(s)")
        }
    }
    func testNoAlwaysForOutboundOrVault() {
        XCTAssertEqual(ApprovalRules.ui(approval(grant: nil), nowMs: 0).buttons, [.approve, .deny])
        XCTAssertEqual(ApprovalRules.ui(approval(remember: "Always allow example.com"), nowMs: 0).buttons, [.approve, .deny])
        let v = ApprovalBody.Vault(secret: "s", request: nil)
        XCTAssertEqual(ApprovalRules.ui(approval(vault: v), nowMs: 0).buttons, [.approve, .deny])
        let req = ApprovalBody.Vault(secret: "s", request: .init(kind: "k", note: nil, tools: nil, sites: nil))
        XCTAssertEqual(ApprovalRules.ui(approval(vault: req), nowMs: 0).buttons, [])
    }
    func testCountdownAndBadge() {
        XCTAssertEqual(ApprovalRules.countdown(ms: 65_000), "1:05")
        XCTAssertEqual(ApprovalRules.countdown(ms: -5), "0:00")
        XCTAssertEqual(ApprovalRules.badge(approval(.approved), status: .approved), "Approved by you")
    }
}

final class ApprovalIntentTests: XCTestCase {
    private func decode(_ extra: String) throws -> ApprovalBody {
        let j = #"{"approvalId":"a","surface":"host_shell","title":"Run","summary":"ls","status":"auto_approved","reason":"read-only"\#(extra)}"#
        return try JSONDecoder().decode(ApprovalBody.self, from: Data(j.utf8))
    }
    func testIntentOptional() throws {
        XCTAssertNil(try decode("").intent)
        XCTAssertEqual(try decode(#","intent":"List files""#).intent, "List files")
    }
    func testAutoLineIncludesIntent() throws {
        let a = try decode(#","intent":"List files""#)
        XCTAssertEqual(ApprovalRules.resolvedLine(a, status: .autoApproved), "Auto-approved: List files — read-only")
    }
    func testApprovedLineStatesTheDecision() throws {
        let j = #"{"approvalId":"a","surface":"writes","title":"Send an email?","summary":"Email x@y.com","status":"approved"}"#
        let a = try JSONDecoder().decode(ApprovalBody.self, from: Data(j.utf8))
        let l = ApprovalRules.resolvedLine(a, status: .approved)
        XCTAssertEqual(l, "✓ Approved: Email x@y.com")
        XCTAssertFalse(l.contains("Emailed"))
    }
}

final class LockScreenAnswerTests: XCTestCase {
    private func row(inline: Bool = true, title: String = "Run ls", hash: String? = "h", expiresAt: Double? = nil, command: String? = "ls -la", cut: Bool? = nil, surface: String? = "box_shell") -> PendingApproval {
        PendingApproval(approvalId: "p", botId: "b", title: title, summary: "", inline: inline, actionHash: hash, expiresAt: expiresAt, command: command, detailCut: cut, surface: surface)
    }
    private func card(_ p: PendingApproval) -> ApprovalBody { ApprovalBody(p) }

    func testApproveFollowsTheServersInlineRule() {
        XCTAssertEqual(LockScreenAnswer.decide(.allowOnce, for: row(), nowMs: 0), .send)
        XCTAssertEqual(LockScreenAnswer.decide(.allowOnce, for: row(surface: nil), nowMs: 0), .send) // an older server sends no surface
        XCTAssertEqual(LockScreenAnswer.decide(.allowOnce, for: row(inline: false), nowMs: 0), .needsApp)
    }
    func testSensitiveCutOrUnhashedNeedsTheApp() {
        XCTAssertEqual(LockScreenAnswer.decide(.allowOnce, for: row(title: "Send the invoice"), nowMs: 0), .needsApp)
        XCTAssertEqual(LockScreenAnswer.decide(.allowOnce, for: row(surface: "host_shell"), nowMs: 0), .needsApp)
        XCTAssertEqual(LockScreenAnswer.decide(.allowOnce, for: row(cut: true), nowMs: 0), .needsApp)
        XCTAssertEqual(LockScreenAnswer.decide(.allowOnce, for: row(command: String(repeating: "x", count: ApprovalDetail.phoneLimit + 1)), nowMs: 0), .needsApp)
        XCTAssertEqual(LockScreenAnswer.decide(.allowOnce, for: row(hash: nil), nowMs: 0), .needsApp)
    }
    func testWiderGrantsNeverRunFromTheLockScreen() {
        XCTAssertEqual(LockScreenAnswer.decide(.always, for: row(), nowMs: 0), .needsApp)
        XCTAssertEqual(LockScreenAnswer.decide(.alwaysChat, for: row(), nowMs: 0), .needsApp)
    }
    func testDenyWorksOnAnyListedCard() {
        XCTAssertEqual(LockScreenAnswer.decide(.deny, for: row(inline: false, title: "Send it", cut: true), nowMs: 0), .send)
        XCTAssertEqual(LockScreenAnswer.decide(.deny, for: row(hash: nil), nowMs: 0), .needsApp)
    }
    func testUnlistedOrExpiredIsGone() {
        XCTAssertEqual(LockScreenAnswer.decide(.allowOnce, for: nil, nowMs: 0), .gone)
        XCTAssertEqual(LockScreenAnswer.decide(.deny, for: nil, nowMs: 0), .gone)
        XCTAssertEqual(LockScreenAnswer.decide(.allowOnce, for: row(expiresAt: 500), nowMs: 600), .gone)
        XCTAssertEqual(LockScreenAnswer.decide(.allowOnce, for: row(expiresAt: 500), nowMs: 400), .send)
    }
    func testNoticeOffersApproveOnlyWithTheCommandInIt() {
        let ok = LockScreenAnswer.notice(card(row()), pending: row(), detailsHidden: false, nowMs: 0)
        XCTAssertTrue(ok.approveHere)
        XCTAssertEqual(ok.body, "Run ls\nls -la")
        for (p, hidden) in [(row(), true), (row(inline: false), false), (row(cut: true), false), (nil, false)] as [(PendingApproval?, Bool)] {
            let n = LockScreenAnswer.notice(card(p ?? row()), pending: p, detailsHidden: hidden, nowMs: 0)
            XCTAssertFalse(n.approveHere)
            XCTAssertEqual(n.body, "Run ls")
        }
        // The card itself says sensitive though the row does not.
        var strict = card(row()); strict.surface = "outbound"
        XCTAssertFalse(LockScreenAnswer.notice(strict, pending: row(), detailsHidden: false, nowMs: 0).approveHere)
    }
    func testARowAsACardKeepsTheCut() {
        let long = row(command: String(repeating: "x", count: ApprovalDetail.phoneLimit + 1))
        XCTAssertFalse(ApprovalDetail.canApprove(card(long)))
        XCTAssertEqual(card(row()).actionHash, "h")
        XCTAssertEqual(ApprovalDetail.shown(card(row()))?.text, "ls -la")
        XCTAssertEqual(ApprovalRules.ui(card(row()), nowMs: 0).buttons, [.approve, .deny])
    }
    func testRowDecodesTheSurface() throws {
        let p = try JSONDecoder().decode(PendingApproval.self, from: Data(#"{"approvalId":"a","botId":"b","title":"t","summary":"s","inline":true,"surface":"writes"}"#.utf8))
        XCTAssertEqual(p.surface, "writes")
    }
}

final class ApprovalSensitivityTests: XCTestCase {
    func testFloorsAndWords() {
        XCTAssertTrue(ApprovalSensitivity.isSensitive(surface: "host_shell", title: "Run", summary: "ls"))
        XCTAssertTrue(ApprovalSensitivity.isSensitive(surface: "outbound", title: "x", summary: "y"))
        XCTAssertTrue(ApprovalSensitivity.isSensitive(surface: "web", title: "Send the invoice?", summary: ""))
        XCTAssertTrue(ApprovalSensitivity.isSensitive(surface: "web", title: "Fetch", summary: "delete old rows"))
        XCTAssertFalse(ApprovalSensitivity.isSensitive(surface: "web", title: "Fetch page", summary: "Read example.com, resend nothing".replacingOccurrences(of: "resend", with: "see")))
    }
}
