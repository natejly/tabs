import Foundation

// The device panel from the phone (P65): GET /api/devicepanel/phone/sims lists the open iOS Simulators on the Mac, /phone/sims/:id/frame is one picture,
// /phone/sims/:id/input takes a tap, swipe or Home. All of it needs "Use devices" and "Let a paired phone use devices" on the Mac (both off by default).
public struct DeviceSim: Decodable, Equatable, Identifiable, Sendable {
    public var udid: String
    public var name: String
    public var os: String
    public var id: String { udid }
}
public struct DeviceSims: Decodable, Sendable { public var sims: [DeviceSim]; public var opened: String? }
public struct DeviceFrame: Decodable, Sendable {
    public var data: String
    /// The PNG, or nil when the bytes are not base64.
    public var png: Data? { Data(base64Encoded: data) }
}
/// A tap or swipe as fractions (0 to 1) of the picture, what the server turns into points.
public struct DeviceInput: Encodable, Equatable, Sendable {
    public var t: String
    public var x: Double?
    public var y: Double?
    public var x2: Double?
    public var y2: Double?
    public static func tap(_ x: Double, _ y: Double) -> DeviceInput { .init(t: "tap", x: Self.clamp(x), y: Self.clamp(y)) }
    public static func swipe(from a: (Double, Double), to b: (Double, Double)) -> DeviceInput { .init(t: "swipe", x: clamp(a.0), y: clamp(a.1), x2: clamp(b.0), y2: clamp(b.1)) }
    public static let home = DeviceInput(t: "home")
    static func clamp(_ v: Double) -> Double { min(1, max(0, v)) }
}

public extension BoathouseAPI {
    func deviceSims() async throws -> DeviceSims { try await call("GET", "/api/devicepanel/phone/sims") }
    func deviceFrame(_ udid: String) async throws -> DeviceFrame { try await call("GET", "/api/devicepanel/phone/sims/\(udid.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? udid)/frame", timeout: 15) }
    func deviceInput(_ udid: String, _ input: DeviceInput) async throws {
        let _: Empty = try await call("POST", "/api/devicepanel/phone/sims/\(udid.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? udid)/input", body: input)
    }
}
