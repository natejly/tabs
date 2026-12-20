import XCTest
@testable import BoathouseKit

final class WorkflowsTests: XCTestCase {
    private func run(_ id: String, _ status: String, at: Double, waiting: WorkflowWaitInfo? = nil, server: String? = nil) -> WorkflowRunInfo {
        WorkflowRunInfo(id: id, workflow: "w", version: "1", status: status, title: nil, subject: nil, startedAt: 1, updatedAt: at, waiting: waiting, error: nil, server: server.map { .init(id: $0, label: $0) })
    }
    func testNeedsYouListsQuestionsThenFailedRuns() {
        let q = run("q", "waiting", at: 1, waiting: .init(kind: "ask", name: "a", text: "Ship?", options: ["y"], channel: nil, pool: nil))
        let sleeping = run("s", "waiting", at: 9, waiting: .init(kind: "sleep", name: "z", text: nil, options: nil, channel: nil, pool: nil))
        let failed = run("f", "failed", at: 5), done = run("d", "done", at: 7)
        XCTAssertEqual(Workflows.needsYou([failed, done, sleeping, q]).map(\.id), ["q", "f"])
        XCTAssertTrue(q.isQuestion); XCTAssertTrue(failed.canResume); XCTAssertFalse(done.canCancel); XCTAssertTrue(sleeping.canCancel)
    }
    func testServerQueryAndReason() {
        XCTAssertTrue(Workflows.serverQuery(run("a", "failed", at: 1)).isEmpty)
        XCTAssertTrue(Workflows.serverQuery(run("a", "failed", at: 1, server: "this")).isEmpty)
        XCTAssertEqual(Workflows.serverQuery(run("a", "failed", at: 1, server: "p1"))["server"] ?? nil, "p1")
        XCTAssertNil(Workflows.reason("   "))
        XCTAssertEqual(Workflows.reason("  checked  "), "checked")
        XCTAssertEqual(Workflows.reason(String(repeating: "x", count: 900))?.count, 500)
    }
    func testDecodesARunFromTheServer() throws {
        let json = #"{"id":"r1","workflow":"ship","version":"2","status":"waiting","tags":[],"startedAt":1,"updatedAt":2,"waiting":{"kind":"ask","name":"ok?","text":"Go?","options":["yes","no"]},"server":{"id":"p1","label":"Studio"}}"#
        let r = try JSONDecoder().decode(WorkflowRunInfo.self, from: Data(json.utf8))
        XCTAssertEqual(r.line, "Go?"); XCTAssertEqual(r.server?.label, "Studio")
    }
}
