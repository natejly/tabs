import Foundation

/// One way to reach a server. `kind` stays a String so an address kind this build does not know ("relay") still decodes.
public struct MeshAddress: Codable, Equatable, Sendable {
    public var kind: String
    public var url: String
    public init(kind: String, url: String) { self.kind = kind; self.url = url }
}

public struct MeshComputer: Codable, Equatable, Sendable, Identifiable {
    public var id: String
    public var name: String
    public var platform: String?
    public var online: Bool
    public var home: Bool
    public init(id: String, name: String, platform: String? = nil, online: Bool = false, home: Bool = false) {
        self.id = id; self.name = name; self.platform = platform; self.online = online; self.home = home
    }
    enum CodingKeys: String, CodingKey { case id, name, platform, online, home }
    public init(from d: Decoder) throws {
        let c = try d.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = (try? c.decode(String.self, forKey: .name)) ?? ""
        platform = try? c.decodeIfPresent(String.self, forKey: .platform)
        online = (try? c.decodeIfPresent(Bool.self, forKey: .online)) ?? false
        home = (try? c.decodeIfPresent(Bool.self, forKey: .home)) ?? false
    }
}

/// A server in the owner's mesh (GET /api/mesh). Decodes leniently: missing optional fields default instead of failing.
public struct MeshServer: Codable, Equatable, Sendable, Identifiable {
    public var id: String
    public var name: String
    public var platform: String?
    public var main: Bool
    public var isSelf: Bool
    public var online: Bool
    public var lastSeen: Double?
    public var port: Int?
    public var tailnetIp: String?
    public var magicDns: String?
    public var addresses: [MeshAddress]
    public var computers: [MeshComputer]
    public init(id: String, name: String, platform: String? = nil, main: Bool = false, isSelf: Bool = false, online: Bool = false, lastSeen: Double? = nil, port: Int? = nil, tailnetIp: String? = nil, magicDns: String? = nil, addresses: [MeshAddress] = [], computers: [MeshComputer] = []) {
        self.id = id; self.name = name; self.platform = platform; self.main = main; self.isSelf = isSelf; self.online = online
        self.lastSeen = lastSeen; self.port = port; self.tailnetIp = tailnetIp; self.magicDns = magicDns
        self.addresses = addresses; self.computers = computers
    }
    enum CodingKeys: String, CodingKey { case id, name, platform, main, isSelf = "self", online, lastSeen, port, tailnetIp, magicDns, addresses, computers }
    public init(from d: Decoder) throws {
        let c = try d.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = (try? c.decode(String.self, forKey: .name)) ?? id
        platform = try? c.decodeIfPresent(String.self, forKey: .platform)
        main = (try? c.decodeIfPresent(Bool.self, forKey: .main)) ?? false
        isSelf = (try? c.decodeIfPresent(Bool.self, forKey: .isSelf)) ?? false
        online = (try? c.decodeIfPresent(Bool.self, forKey: .online)) ?? false
        lastSeen = try? c.decodeIfPresent(Double.self, forKey: .lastSeen)
        port = try? c.decodeIfPresent(Int.self, forKey: .port)
        tailnetIp = try? c.decodeIfPresent(String.self, forKey: .tailnetIp)
        magicDns = try? c.decodeIfPresent(String.self, forKey: .magicDns)
        addresses = (try? c.decodeIfPresent([MeshAddress].self, forKey: .addresses)) ?? []
        computers = (try? c.decodeIfPresent([MeshComputer].self, forKey: .computers)) ?? []
    }
}

/// GET /api/mesh.
public struct MeshView: Codable, Equatable, Sendable {
    public var serverId: String
    public var servers: [MeshServer]
    public init(serverId: String, servers: [MeshServer]) { self.serverId = serverId; self.servers = servers }
}

/// One entry of POST /api/mesh/join: the server plus, for a peer, the token minted for this phone (or why none was).
public struct MeshJoinResult: Codable, Equatable, Sendable {
    public var server: MeshServer
    public var deviceId: String?
    public var deviceToken: String?
    /// ms since the epoch.
    public var expiresAt: Double?
    public var error: String?
    public init(server: MeshServer, deviceId: String? = nil, deviceToken: String? = nil, expiresAt: Double? = nil, error: String? = nil) {
        self.server = server; self.deviceId = deviceId; self.deviceToken = deviceToken; self.expiresAt = expiresAt; self.error = error
    }
    enum CodingKeys: String, CodingKey { case deviceId, deviceToken, expiresAt, error }
    public init(from d: Decoder) throws {
        server = try MeshServer(from: d)
        let c = try d.container(keyedBy: CodingKeys.self)
        deviceId = try? c.decodeIfPresent(String.self, forKey: .deviceId)
        deviceToken = try? c.decodeIfPresent(String.self, forKey: .deviceToken)
        expiresAt = try? c.decodeIfPresent(Double.self, forKey: .expiresAt)
        error = try? c.decodeIfPresent(String.self, forKey: .error)
    }
    public func encode(to e: Encoder) throws {
        try server.encode(to: e)
        var c = e.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(deviceId, forKey: .deviceId)
        try c.encodeIfPresent(deviceToken, forKey: .deviceToken)
        try c.encodeIfPresent(expiresAt, forKey: .expiresAt)
        try c.encodeIfPresent(error, forKey: .error)
    }
}

/// POST /api/mesh/join.
public struct MeshJoinResponse: Codable, Equatable, Sendable {
    public var serverId: String
    public var servers: [MeshJoinResult]
    public init(serverId: String, servers: [MeshJoinResult]) { self.serverId = serverId; self.servers = servers }
}

extension BoathouseAPI {
    /// GET /api/mesh: the linked servers and their addresses. 404 on a server without the mesh.
    public func mesh() async throws -> MeshView { try await call("GET", "/api/mesh", timeout: 10) }
    /// POST /api/mesh/join (no body): a token for every peer, minted by this server. 400/404/409 mean "no mesh here"; the caller ignores them.
    public func meshJoin() async throws -> MeshJoinResponse { try await call("POST", "/api/mesh/join", timeout: 20) }
}

/// Pure planning for the mesh: which addresses to try and in what order.
public enum MeshPlan {
    private static let order = ["magicdns", "tailnet", "serve"]

    /// A server's addresses in try order (magicdns, tailnet, serve), only the ones the URL policy allows, without repeats.
    public static func addresses(for s: MeshServer) -> [URL] {
        var out: [URL] = []
        for kind in order {
            for a in s.addresses where a.kind == kind {
                guard let u = URL(string: a.url), PairingInput.isAllowed(u), !out.contains(u) else { continue }
                out.append(u)
            }
        }
        return out
    }

    /// The addresses to fall back to when `current` does not answer: the alternates without it, order kept.
    public static func fallbackOrder(current: URL, alternates: [URL]) -> [URL] {
        var seen = Set<URL>()
        return alternates.filter { $0 != current && seen.insert($0).inserted }
    }
}
