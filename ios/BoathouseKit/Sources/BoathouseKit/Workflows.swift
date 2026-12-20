import Foundation

// Workflows on the phone (automation-10): the same /api/workflows routes the desktop page uses. Needs you, Resume, Cancel and answers
// (an answer may carry a reason that lands in the run log). Needs the Labs switch "Workflows" on, on the Mac.

public struct WorkflowWaitInfo: Codable, Equatable, Sendable {
    public var kind: String
    public var name: String
    public var text: String?
    public var options: [String]?
    public var channel: String?
    public var pool: String?
}
public struct WorkflowRunInfo: Codable, Equatable, Identifiable, Sendable {
    public var id: String
    public var workflow: String
    public var version: String
    public var status: String
    public var title: String?
    public var subject: String?
    public var startedAt: Double
    public var updatedAt: Double
    public var waiting: WorkflowWaitInfo?
    public var error: String?
    public var server: ServerTag?
    public struct ServerTag: Codable, Equatable, Sendable { public var id: String; public var label: String }

    public var heading: String { title ?? workflow }
    /// An open question for the owner.
    public var isQuestion: Bool { status == "waiting" && waiting?.kind == "ask" }
    public var canResume: Bool { status == "failed" || status == "paused" || status == "stopped" }
    public var canCancel: Bool { !["done", "failed", "cancelled", "stopped", "skipped"].contains(status) }
    /// What the run list says under the title.
    public var line: String {
        if isQuestion { return waiting?.text ?? waiting?.name ?? "Asking you" }
        if status == "failed" { return error.map { "Failed: \($0)" } ?? "Failed" }
        return status.prefix(1).uppercased() + status.dropFirst()
    }
}
public struct WorkflowServerInfo: Codable, Equatable, Identifiable, Sendable { public var id: String; public var label: String; public var online: Bool; public var `self`: Bool? }
struct WorkflowAnswerBody: Encodable { var name: String; var choice: String?; var reason: String? }

public enum Workflows {
    /// Needs you: open questions first, then failed or paused runs, newest first within each.
    public static func needsYou(_ runs: [WorkflowRunInfo]) -> [WorkflowRunInfo] {
        runs.filter { $0.isQuestion || $0.canResume }
            .sorted { ($0.isQuestion ? 0 : 1, -$0.updatedAt) < ($1.isQuestion ? 0 : 1, -$1.updatedAt) }
    }
    /// `?server=` for a run on a linked computer; nothing for this server.
    public static func serverQuery(_ run: WorkflowRunInfo) -> [String: String?] {
        guard let s = run.server?.id, s != "this", s != "all" else { return [:] }
        return ["server": s]
    }
    /// A reason is optional: blank ones are left out.
    public static func reason(_ text: String) -> String? { let t = text.trimmingCharacters(in: .whitespacesAndNewlines); return t.isEmpty ? nil : String(t.prefix(500)) }
}

public extension BoathouseAPI {
    func workflowServers() async throws -> [WorkflowServerInfo] { try await call("GET", "/api/workflows/servers") }
    func workflowRuns(server: String = "this") async throws -> [WorkflowRunInfo] { try await call("GET", "/api/workflows/runs", query: ["server": server]) }
    func workflowAnswer(_ run: WorkflowRunInfo, choice: String?, reason: String?) async throws {
        guard let w = run.waiting else { return }
        let _: WorkflowRunInfo = try await call("POST", "/api/workflows/runs/\(run.id)/answer", query: Workflows.serverQuery(run), body: WorkflowAnswerBody(name: w.name, choice: choice, reason: Workflows.reason(reason ?? "")))
    }
    func workflowResume(_ run: WorkflowRunInfo) async throws { let _: WorkflowRunInfo = try await call("POST", "/api/workflows/runs/\(run.id)/resume", query: Workflows.serverQuery(run)) }
    func workflowCancel(_ run: WorkflowRunInfo) async throws { let _: WorkflowRunInfo = try await call("POST", "/api/workflows/runs/\(run.id)/cancel", query: Workflows.serverQuery(run)) }
}
