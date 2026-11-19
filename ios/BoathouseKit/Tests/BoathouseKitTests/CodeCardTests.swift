import XCTest
@testable import BoathouseKit

final class CodeCardTests: XCTestCase {
    private func j(_ s: String) -> JSONValue { try! JSONDecoder().decode(JSONValue.self, from: Data(s.utf8)) }

    // MARK: - the coding task card (mirrors packages/desktop plugins/claude-code/cardModel.ts)

    private func code(_ extra: String) -> WidgetCardModel {
        WidgetCards.model(type: "claude-code.session", data: j(#"{"sessionId":"s1","title":"Add greeting","repo":"api","branch":"cc/greet","files":[],"filesCount":0,"costUsd":0.4,"turns":3,"startedAt":1,"# + extra + "}"), state: "done", fallback: "")!
    }

    func testCodeCardOneVocabularyAcrossPhases() {
        XCTAssertEqual(CodeCard.vocab.values.sorted(), ["Done", "Failed", "Finished without changes", "Needs you", "Ready for review", "Running", "Stopped"])
        XCTAssertEqual(code(#""phase":"running","state":"running","live":true,"step":"Editing a.ts""#).chip, "Running")
        XCTAssertEqual(code(#""phase":"needs_you","state":"waiting""#).chip, "Needs you")
        XCTAssertEqual(code(#""phase":"ready""#).chip, "Ready for review")
        XCTAssertEqual(code(#""phase":"no_changes""#).chip, "Finished without changes")
        XCTAssertEqual(code(#""phase":"failed","state":"failed""#).chip, "Failed")
        XCTAssertEqual(code(#""phase":"stopped","state":"stopped""#).chip, "Stopped")
        XCTAssertEqual(code(#""phase":"done""#).chip, "Done")
    }

    func testCodeCardRunningStopsAndNeedsYouApprovesOrDenies() {
        let run = code(#""phase":"running","state":"running","live":true,"step":"Editing a.ts""#)
        XCTAssertEqual(run.lines, ["api · cc/greet", "Editing a.ts"])
        XCTAssertEqual(run.actions.map(\.action), ["stop"])
        let ap = code(#""phase":"needs_you","state":"waiting","live":true,"waiting":{"kind":"approval","approvalId":"a1","title":"Run npm test?","detail":"npm test\nsecond\nthird"}"#)
        XCTAssertEqual(ap.actions.map(\.action), ["approve", "deny"])
        XCTAssertEqual(ap.actions.filter(\.primary).map(\.label), ["Approve"])
        XCTAssertTrue(ap.lines.contains("Run npm test?"))
        XCTAssertTrue(ap.lines.contains("npm test\nsecond\nthird")) // a short plain command is shown whole: that is what Approve answers
        let q = code(#""phase":"needs_you","state":"waiting","waiting":{"kind":"question","entryId":"e1","title":"Which branch?"}"#)
        XCTAssertEqual(q.actions, []) // the question card is its own widget; the phone says where to answer
        XCTAssertTrue(q.lines.contains("Answer it on your Mac."))
    }

    func testCodeCardOffersApproveOnlyWhenTheWholeCommandIsShownPlainAscii() {
        func approval(_ detail: String, cut: Bool = false) -> WidgetCardModel {
            let esc = detail.unicodeScalars.map { c -> String in
                switch c.value {
                case 0x5C: return "\\\\"
                case 0x22: return "\\\""
                case 0x0A: return "\\n"
                case 0..<0x20: return String(format: "\\u%04x", c.value)
                default: return String(c)
                }
            }.joined()
            return code(#""phase":"needs_you","state":"waiting","live":true,"waiting":{"kind":"approval","approvalId":"a1","title":"Run?","detail":"\#(esc)"\#(cut ? #","detailCut":true"# : "")}"#)
        }
        XCTAssertEqual(approval("npm test").actions.map(\.action), ["approve", "deny"])
        let bad = [String(repeating: "x", count: 300), "a\nb\nc\nd\ne", "git clone https://\u{0456}github.com/x", "echo e\u{0301}", "echo \u{FE0F}", "echo\u{034F}x", "echo\u{180E}x", "echo \u{2800}", "echo\u{0085}x", "echo\u{0007}x", "echo \u{202E}x"]
        for d in bad {
            let m = approval(d)
            XCTAssertEqual(m.actions.map(\.action), ["deny"], d)
            XCTAssertTrue(m.lines.contains { $0.contains("Open the session on your Mac") }, d)
        }
        XCTAssertEqual(approval("echo ok", cut: true).actions.map(\.action), ["deny"]) // cut by the server
    }

    func testSessionStartAskKeepsApproveHoweverLongItsWording() {
        let long = String(repeating: "x", count: 300)
        func ask(_ tool: String) -> WidgetCardModel {
            code(#""phase":"needs_you","state":"waiting","live":true,"waiting":{"kind":"approval","approvalId":"a1","title":"Start?","toolName":"\#(tool)","detail":"\#(long)"}"#)
        }
        XCTAssertEqual(ask("mcp__cursor__start_session").actions.map(\.action), ["approve", "deny"])
        XCTAssertEqual(ask("Bash").actions.map(\.action), ["deny"])
    }

    func testCodeCardRuleRunsOnTheRawCommandNotTheDerivedStepsLines() {
        let ok = code(#""phase":"needs_you","state":"waiting","waiting":{"kind":"approval","approvalId":"a1","title":"Run?","command":"echo a && echo b","detail":"In /repo\necho a && echo b\n\nSteps:\n1. echo a\n2. echo b"}"#)
        XCTAssertEqual(ok.actions.map(\.action), ["approve", "deny"])
        XCTAssertTrue(ok.lines.contains("echo a && echo b"))
        XCTAssertFalse(ok.lines.joined().contains("Steps:"))
        let many = code(#""phase":"needs_you","state":"waiting","waiting":{"kind":"approval","approvalId":"a1","title":"Run?","command":"echo hi\n\nSteps:\n1. x\n2. y","detail":"In /repo\necho hi"}"#)
        XCTAssertEqual(many.actions.map(\.action), ["deny"])
    }

    func testCodeCardReadyShowsMeasuredFactsApartFromTheWorkersSummaryAndOpensThePR() {
        let m = code(#""phase":"ready","commitsAhead":3,"filesChanged":5,"insertions":120,"deletions":14,"pushed":true,"dirty":false,"message":"**Added** `greet()`.","pr":{"url":"https://github.com/o/r/pull/7","number":7,"state":"open","draft":false,"checks":"passed","verifiedAt":1}"#)
        XCTAssertEqual(m.lines, ["api · cc/greet", "Measured: 3 commits · 5 files · +120 −14 · pushed", "PR #7 · open · checks passed", "Worker's summary: Added greet()."])
        XCTAssertEqual(m.actions.count, 1)
        XCTAssertEqual(m.actions[0].label, "Open PR")
        XCTAssertTrue(m.actions[0].primary)
        XCTAssertEqual(m.actions[0].url?.host, "github.com") // a tap opens the URL; nothing is posted
    }

    func testCodeCardReadyWithoutAPRSaysWhy() {
        let m = code(#""phase":"ready","commitsAhead":1,"reviewOn":"local","prNote":"No remote: work is on branch cc/greet only.""#)
        XCTAssertTrue(m.lines.contains("No remote: work is on branch cc/greet only."))
        XCTAssertEqual(m.actions, [])
        XCTAssertTrue(code(#""phase":"ready","reviewOn":"branch""#).lines.contains("Pushed to cc/greet. No pull request was opened."))
        XCTAssertTrue(code(#""phase":"ready","reviewOn":"local""#).lines.contains("No remote: work is on branch cc/greet only."))
    }

    func testCodeCardFailedStoppedDoneNoChanges() {
        let f = code(#""phase":"failed","state":"failed","error":"exit 1""#)
        XCTAssertEqual(f.lines.last, "exit 1")
        XCTAssertEqual(f.actions.map(\.action), ["resume"])
        XCTAssertEqual(code(#""phase":"stopped","state":"stopped""#).actions.map(\.action), ["resume"])
        XCTAssertEqual(code(#""phase":"done","pr":{"url":"https://github.com/o/r/pull/7","number":7,"state":"merged"},"message":"hidden""#).lines, ["api · cc/greet", "PR #7 merged"])
        XCTAssertEqual(code(#""phase":"done","discarded":true"#).lines.last, "Discarded")
        let nc = code(#""phase":"no_changes","message":"Nothing to change.""#)
        XCTAssertEqual(nc.lines, ["api · cc/greet", "Worker's summary: Nothing to change."])
        XCTAssertEqual(nc.actions, [])
    }

    func testCodeCardOldCardsDerivePhaseAndLongSummariesAreCut() {
        XCTAssertEqual(CodeCard.phase(j(#"{"state":"waiting"}"#)), "needs_you")
        XCTAssertEqual(CodeCard.phase(j(#"{"state":"idle","commitsAhead":2}"#)), "ready")
        XCTAssertEqual(CodeCard.phase(j(#"{"state":"idle","commitsAhead":0,"dirty":false}"#)), "no_changes")
        XCTAssertEqual(CodeCard.phase(j(#"{"state":"idle","pr":{"state":"merged"}}"#)), "done")
        let long = CodeCard.excerpt(String(repeating: "word ", count: 300))!
        XCTAssertTrue(long.count <= 601 && long.hasSuffix("…"))
        XCTAssertNil(CodeCard.excerpt("  "))
        XCTAssertNil(CodeCard.facts(j("{}")))
    }
}
