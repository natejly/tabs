import Foundation

// Delegating work from the phone: where things run (machines), coding sessions, missions, reconnect timing.
// Shapes mirror packages/protocol (InstanceInfo, CodeMachine, CodeSession, Mission); decoding is lenient so a newer server never breaks the app.

/// The name shown for a server or machine: the first non-blank one.
public func nameOr(_ names: String?...) -> String {
    for n in names { if let t = n?.trimmingCharacters(in: .whitespacesAndNewlines), !t.isEmpty { return t } }
    return ""
}

/// GET /api/instance: what the server is called ("sliger-ubuntu"), so the phone never says "your Mac".
public struct InstanceInfo: Codable, Equatable, Sendable {
    public var name: String
    public var hostname: String
    public var platform: String?
    public var timezone: String?
    public var codeRunsOn: String?
    public var displayName: String { nameOr(name, hostname) }
}

/// "Run work on": Auto follows Settings (cloud unless a task needs the local computer).
public enum RunOnChoice: String, CaseIterable, Identifiable, Sendable {
    case auto, cloud, local
    public var id: String { rawValue }
    /// A Bot's stored `runOn` (nil = follows Settings = Auto).
    public init(stored: String?) { self = stored.flatMap(RunOnChoice.init(rawValue:)) ?? .auto }
    public func label(server: String) -> String {
        switch self {
        case .auto: return "Auto"
        case .cloud: return server.isEmpty ? "Cloud" : "Cloud (\(server))"
        case .local: return "Local (where you use Tabs)"
        }
    }
    /// Body value for PATCH /api/agents/:id (`runOn: null` = Auto).
    public var agentValue: JSONValue { self == .auto ? .null : .string(rawValue) }
    /// Value for PUT /api/settings.
    public var settingValue: JSONValue { .string(rawValue) }
}

/// One row of the "Run on" picker (GET /api/claude-code/machines).
public struct CodeMachine: Codable, Equatable, Identifiable, Sendable {
    public var id: String
    public var label: String
    public var platform: String?
    public var online: Bool
    public var server: Bool?
    public var canRun: Bool
    public var reason: String?
    /// Offline or unable to run: shown but disabled.
    public var selectable: Bool { online && canRun }
    public var subtitle: String { selectable ? "Online" : (reason ?? (online ? "Can't run sessions" : "Offline")) }
}
public struct CodeMachinesRes: Codable, Equatable, Sendable {
    public var machines: [CodeMachine]
    public var defaultId: String?
    /// The machine a new session starts on: the default if it can run, else the first that can.
    public var initialChoice: String? {
        if let d = defaultId, machines.contains(where: { $0.id == d && $0.selectable }) { return d }
        return machines.first(where: \.selectable)?.id
    }
}

/// GET /api/claude-code/browse: one folder of a machine (directories only).
public struct CodeBrowseRes: Codable, Equatable, Sendable {
    public struct Dir: Codable, Equatable, Sendable, Identifiable { public var name: String; public var repo: Bool; public var id: String { name } }
    public var path: String
    public var parent: String?
    public var home: String
    public var dirs: [Dir]
    public var repo: Bool
}

/// An approved folder (GET /api/claude-code/config -> repos).
public struct CodeRepoRow: Codable, Equatable, Identifiable, Sendable {
    public var id: String
    public var path: String
    public var label: String
    public var machineId: String?
}
public struct CodeConfigLite: Codable, Equatable, Sendable { public var repos: [CodeRepoRow] }
public struct CodeAddRepoRes: Codable, Equatable, Sendable { public var repoId: String }

public struct CodeEngineRow: Codable, Equatable, Identifiable, Sendable {
    public var id: String
    public var label: String
    public var ready: Bool
    public var hint: String?
}
public struct CodeEnginesRes: Codable, Equatable, Sendable { public var engines: [CodeEngineRow] }

public struct CodeStartReq: Codable, Equatable, Sendable {
    public var repoId: String
    public var machineId: String?
    public var engine: String
    public var prompt: String
    public var botId: String?
    public init(repoId: String, machineId: String?, engine: String, prompt: String, botId: String? = nil) {
        self.repoId = repoId; self.machineId = machineId; self.engine = engine; self.prompt = prompt; self.botId = botId
    }
}
public struct CodeStartRes: Codable, Equatable, Sendable { public var id: String; public var agentId: String; public var title: String }

/// A coding session in the list (the fields the phone shows).
public struct CodeSessionRow: Codable, Equatable, Identifiable, Sendable {
    public var id: String
    public var agentId: String
    public var title: String
    public var state: String
    public var live: Bool
    public var repoId: String?
    public var machineId: String?
    public var machineLabel: String?
    public var step: String?
    public var engine: String?
    public var createdAt: Double?
    public var branch: String?
    public var model: String?
    /// Set on a session another linked Tabs server owns: this server relays to it (`id` = that server's id).
    public var peer: CodePeerRef?
    /// Something to stop or answer: it has a process or is queued.
    public var isActive: Bool { live || state == "queued" || state == "running" || state == "waiting" }
    public var stateLabel: String {
        switch state {
        case "queued": return "Queued"
        case "running": return "Working"
        case "waiting": return "Needs you"
        case "idle": return "Ready"
        case "stopped": return "Stopped"
        case "failed": return "Failed"
        default: return state.capitalized
        }
    }
    public var canSend: Bool { live }
}
public struct CodePeerRef: Codable, Equatable, Sendable { public var id: String; public var label: String?; public var online: Bool? }
public struct CodeSendBody: Codable, Equatable, Sendable { public var text: String; public init(text: String) { self.text = text } }

/// A crew mission (GET /api/missions). Owner only on the server.
public struct MissionRow: Codable, Equatable, Identifiable, Sendable {
    public struct Step: Codable, Equatable, Identifiable, Sendable { public var id: String; public var title: String; public var status: String }
    public struct Need: Codable, Equatable, Sendable { public var kind: String?; public var text: String }
    public struct Budget: Codable, Equatable, Sendable { public var totalUsd: Double; public var dailyUsd: Double }
    public var id: String
    public var crewId: String
    public var title: String
    public var goal: String
    public var status: String
    public var need: Need?
    public var plan: [Step]?
    public var budget: Budget?
    public var spentUsd: Double?
    public var statusLabel: String {
        switch status {
        case "planning": return "Planning"
        case "review_plan": return "Plan ready"
        case "running": return "Running"
        case "needs_you": return "Needs you"
        case "paused": return "Paused"
        case "done": return "Done"
        case "stopped": return "Stopped"
        default: return status.capitalized
        }
    }
    public var isOpen: Bool { status != "done" && status != "stopped" }
    public var canPause: Bool { status == "running" || status == "planning" }
    public var canResume: Bool { status == "paused" }
    public var progress: String? {
        guard let p = plan, !p.isEmpty else { return nil }
        return "\(p.filter { $0.status == "done" || $0.status == "skipped" }.count) of \(p.count) steps"
    }
}
public struct MissionCreate: Codable, Equatable, Sendable {
    public var crewId: String; public var goal: String; public var doneWhen: String
    public init(crewId: String, goal: String, doneWhen: String) { self.crewId = crewId; self.goal = goal; self.doneWhen = doneWhen }
}

/// Plain message for a route that refused this phone's token (403), or nil when the error is something else.
public enum OwnerOnly {
    public static func message(_ e: Error, doing what: String = "do that") -> String? {
        guard case APIError.server(403, _) = e else { return nil }
        return "This phone has limited access, so it can't \(what). Pair it again with an owner code (run `pnpm pair --owner` on the server) to get full control."
    }
    public static func text(_ e: Error, doing what: String = "do that") -> String { message(e, doing: what) ?? Visibility.errorText(e.localizedDescription) }
}

/// Wait before reconnect attempt `attempt` (0-based): exponential from `base`, capped, with up to `jitter` (fraction) of random extra so phones do not retry in step.
public enum Backoff {
    public static func delay(attempt: Int, base: Double = 1, cap: Double = 30, jitter: Double = 0.3, random: () -> Double = { Double.random(in: 0..<1) }) -> TimeInterval {
        let exp = min(cap, base * pow(2, Double(max(0, min(attempt, 30)))))
        return exp * (1 + jitter * min(1, max(0, random())))
    }
}

/// Who a machine id is, by name: the code picker's list first, then paired devices, then the server itself.
public enum MachineNames {
    public static func name(for id: String?, machines: [CodeMachine], devices: [Device], instance: InstanceInfo?) -> String {
        guard let id else { return instance?.displayName ?? "" }
        if let m = machines.first(where: { $0.id == id }) { return m.label }
        if let d = devices.first(where: { $0.id == id }) { return d.label }
        if id == "local" { return instance?.displayName ?? "" }
        return ""
    }
}

public extension BoathouseAPI {
    func instance() async throws -> InstanceInfo { try await call("GET", "/api/instance") }
    func codeMachines() async throws -> CodeMachinesRes { try await call("GET", "/api/claude-code/machines") }
    func codeBrowse(machineId: String?, path: String?) async throws -> CodeBrowseRes {
        try await call("GET", "/api/claude-code/browse", query: ["machineId": machineId, "path": path])
    }
    func codeRepos() async throws -> [CodeRepoRow] { (try await call("GET", "/api/claude-code/config", as: CodeConfigLite.self)).repos }
    func codeAddRepo(path: String, machineId: String?) async throws -> String {
        struct B: Encodable { var path: String; var machineId: String? }
        return (try await call("POST", "/api/claude-code/repos", body: B(path: path, machineId: machineId), as: CodeAddRepoRes.self)).repoId
    }
    func codeEngines(machineId: String?) async throws -> [CodeEngineRow] {
        (try await call("GET", "/api/claude-code/start-engines", query: ["machineId": machineId], as: CodeEnginesRes.self)).engines
    }
    func codeStart(_ r: CodeStartReq) async throws -> CodeStartRes { try await call("POST", "/api/claude-code/sessions", body: r) }
    func codeSessions() async throws -> [CodeSessionRow] { try await call("GET", "/api/claude-code/sessions") }
    func codeSend(_ id: String, text: String) async throws { let _: JSONValue = try await call("POST", "/api/claude-code/sessions/\(id)/send", body: CodeSendBody(text: text)) }
    func codeStop(_ id: String) async throws { let _: JSONValue = try await call("POST", "/api/claude-code/sessions/\(id)/stop") }
    func codeInterrupt(_ id: String) async throws { let _: JSONValue = try await call("POST", "/api/claude-code/sessions/\(id)/interrupt") }

    func missions() async throws -> [MissionRow] { try await call("GET", "/api/missions") }
    func createMission(_ m: MissionCreate) async throws -> MissionRow { try await call("POST", "/api/missions", body: m) }
    /// action: start | pause | resume | stop
    func missionAction(_ id: String, _ action: String) async throws {
        let body: [String: Bool]? = action == "stop" ? ["confirm": true] : nil
        let _: JSONValue = try await call("POST", "/api/missions/\(id)/\(action)", body: body ?? [String: Bool]())
    }

    /// PUT /api/devices/:id/name (owner only): rename a computer; blank goes back to its own name.
    func renameDevice(_ id: String, name: String?) async throws {
        let e = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
        let _: JSONValue = try await call("PUT", "/api/devices/\(e)/name", body: ["name": name.map(JSONValue.string) ?? .null])
    }
    /// PATCH /api/agents/:id {runOn} (owner only): `null` = Auto.
    func setRunOn(_ id: String, _ choice: RunOnChoice) async throws -> Agent {
        try await call("PATCH", "/api/agents/\(id)", body: ["runOn": choice.agentValue])
    }
}

/// A stable folder name for one backend's cache and unsent messages (FNV-1a of its address; `hashValue` changes every launch).
public enum BackendKey {
    public static func id(_ url: URL) -> String {
        var h: UInt64 = 0xcbf29ce484222325
        for b in url.absoluteString.lowercased().utf8 { h = (h ^ UInt64(b)) &* 0x100000001b3 }
        return String(h, radix: 16)
    }
}
