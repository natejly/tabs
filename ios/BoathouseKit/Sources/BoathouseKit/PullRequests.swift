import Foundation

// Pull requests and Bot browser tabs on the phone (P05c). Read-only: the list and one pull request come from the server's /api/pulls reads
// (a paired phone needs "Let a paired phone review code" on), the browser picture from /api/boathouse-browser/phone (needs "Let a paired phone watch Bot browsers").
// "Work on PR" starts a coding session on the PR's branch through the ordinary start route.

public struct PrRow: Codable, Equatable, Identifiable, Sendable {
    public var url: String
    public var number: Int
    public var title: String
    public var repo: String
    public var author: String
    public var draft: Bool
    public var state: String
    public var updatedAt: String
    public var checks: String
    public var decision: String
    public var additions: Int
    public var deletions: Int
    public var host: String?
    public var id: String { url }
    public var stateLabel: String { draft && state == "open" ? "Draft" : state.prefix(1).uppercased() + state.dropFirst() }
    /// `PR #12 owner/repo`, what the coding card prints too.
    public var short: String { "\(repo) #\(number)" }
}
public struct PrLists: Codable, Equatable, Sendable {
    public var me: String
    public var review: [PrRow]
    public var authored: [PrRow]
    public var others: [PrRow]
    public var all: [PrRow] { review + authored + others }
}
public struct PrTimelineItem: Decodable, Equatable, Identifiable, Sendable {
    public var at: String
    public var who: String
    public var kind: String
    public var text: String
    public var id: String { "\(at)\(who)\(kind)\(text.prefix(24))" }
}
public struct PrCheckRun: Decodable, Equatable, Identifiable, Sendable { public var name: String; public var state: String; public var url: String; public var id: String { name } }
public struct PrDetail: Decodable, Equatable, Sendable {
    public var url: String
    public var number: Int
    public var title: String
    public var repo: String
    public var author: String
    public var state: String
    public var draft: Bool
    public var body: String
    public var base: String
    public var head: String
    public var sha: String
    public var checks: String
    public var mergeState: String
    public var checkRuns: [PrCheckRun]
    public var timeline: [PrTimelineItem]
}
public struct PrDiffRes: Decodable, Sendable { public var files: [CodeDiffFile] }

/// What the "Work on PR" start sends: the checkout address goes in `pr`, the server makes the worktree on the PR's branch.
public struct PrStartReq: Encodable, Equatable, Sendable {
    public var repoId: String
    public var machineId: String?
    public var engine: String
    public var prompt: String
    public var pr: String
    public var workspace = "new"
    public init(repoId: String, machineId: String?, engine: String, prompt: String, pr: String) { self.repoId = repoId; self.machineId = machineId; self.engine = engine; self.prompt = prompt; self.pr = pr }
}

public enum PullRequests {
    /// The prompt "Work on PR" opens the session with.
    public static func workPrompt(_ pr: PrRow) -> String { "Work on pull request \(pr.short) \"\(pr.title)\". Read the diff first, then say what you would change." }
    /// Folders offered for "Work on PR": the approved repos whose label or path ends with the repo name.
    public static func repos(for pr: PrRow, in all: [CodeRepoRow]) -> [CodeRepoRow] {
        let name = pr.repo.split(separator: "/").last.map(String.init)?.lowercased() ?? ""
        return all.filter { $0.label.lowercased() == name || $0.path.lowercased().hasSuffix("/" + name) }
    }
}

/// One running Bot browser the phone may watch.
public struct BotBrowser: Decodable, Equatable, Identifiable, Sendable {
    public var agentId: String
    public var name: String
    public var url: String
    public var title: String
    public var tabs: Int
    public var id: String { agentId }
}
public struct BotBrowsers: Decodable, Sendable { public var browsers: [BotBrowser] }
public struct BrowserFrame: Decodable, Equatable, Sendable {
    public var data: String
    public var w: Int
    public var h: Int
    public var url: String
    public var title: String
    /// The picture, or nil when the bytes are not base64.
    public var jpeg: Data? { Data(base64Encoded: data) }
}

public extension BoathouseAPI {
    func prLists(state: String = "open") async throws -> PrLists { try await call("GET", "/api/pulls", query: ["state": state]) }
    func prDetail(url: String) async throws -> PrDetail { try await call("GET", "/api/pulls/view", query: ["url": url]) }
    func prDiff(url: String) async throws -> [CodeDiffFile] { (try await call("GET", "/api/pulls/diff", query: ["url": url], as: PrDiffRes.self)).files }
    func prStart(_ r: PrStartReq) async throws -> CodeStartRes { try await call("POST", "/api/claude-code/sessions", body: r) }
    func botBrowsers() async throws -> [BotBrowser] { (try await call("GET", "/api/boathouse-browser/phone/tabs", as: BotBrowsers.self)).browsers }
    func botBrowserFrame(_ agentId: String) async throws -> BrowserFrame {
        try await call("GET", "/api/boathouse-browser/phone/\(agentId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? agentId)/frame", timeout: 15)
    }
}
