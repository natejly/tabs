import Foundation

/// JPEG parts from `multipart/x-mixed-replace; boundary=frame`.
public enum JpegFrames {
    /// The largest frame accepted (a 4K JPEG is a few MB).
    public static let maxFrame = 16 * 1024 * 1024

    /// The newest frame from a `/display/frames` response. URLSession unwraps `multipart/x-mixed-replace` itself and hands
    /// back the bare JPEG part (content-type image/jpeg, no `--frame` headers), so a body with no boundary is the frame.
    public static func latest(_ data: Data, boundary: String = "frame") -> Data? {
        if let last = split(data, boundary: boundary).last { return last }
        return data.starts(with: [0xFF, 0xD8]) ? data : nil
    }

    public static func split(_ data: Data, boundary: String = "frame") -> [Data] {
        let marker = Data("--\(boundary)".utf8)
        let sep = Data("\r\n\r\n".utf8)
        var out: [Data] = []
        var rest = data[data.startIndex...]
        while let hit = rest.range(of: marker) {
            rest = rest[hit.upperBound...]
            guard let headerEnd = rest.range(of: sep) else { break }
            let header = String(decoding: rest[..<headerEnd.lowerBound], as: UTF8.self)
            let len = header.split(whereSeparator: \.isNewline).compactMap { line -> Int? in
                let s = line.split(separator: ":", maxSplits: 1)
                guard s.count == 2, s[0].trimmingCharacters(in: .whitespaces).lowercased() == "content-length" else { return nil }
                return Int(s[1].trimmingCharacters(in: .whitespaces))
            }.first
            let body = headerEnd.upperBound
            // A negative or oversize length is a broken or hostile stream: stop, never slice with it.
            guard let len, len >= 0, len <= maxFrame, rest.distance(from: body, to: rest.endIndex) >= len else { break }
            let end = rest.index(body, offsetBy: len)
            out.append(Data(rest[body..<end]))
            rest = rest[end...]
        }
        return out
    }
}

public enum ScreenPace {
    /// Nil while the app is backgrounded: the stream stays paused. Cellular uses the smaller frames.
    public static func pace(foreground: Bool, cellular: Bool) -> String? {
        guard foreground else { return nil }
        return cellular ? "slow" : "full"
    }
    /// About 5 fps on Wi-Fi, 2 fps on cellular.
    public static func intervalNs(cellular: Bool) -> UInt64 { cellular ? 500_000_000 : 200_000_000 }
}

public enum ScreenScroll {
    /// Finger movement in the view. A short move is a tap. Dragging up scrolls the page down.
    public static func direction(dx: Double, dy: Double) -> String? {
        guard max(abs(dx), abs(dy)) >= 24 else { return nil }
        if abs(dy) >= abs(dx) { return dy < 0 ? "down" : "up" }
        return dx < 0 ? "left" : "right"
    }
    public static func amount(dx: Double, dy: Double) -> Int { min(12, max(1, Int(max(abs(dx), abs(dy)) / 48))) }
}

public enum PasswordType {
    public static let refusal = "A password field is focused. Type it on your Mac."
    public static func blocked(_ message: String) -> Bool { message.localizedCaseInsensitiveContains("password field") }
}

public struct TapPoint: Equatable, Sendable {
    public var x: Int
    public var y: Int
    public init(x: Int, y: Int) { self.x = x; self.y = y }

    /// View coordinates onto the Bot's screen, matching `scaledToFit` (letterbox included). Nil when the tap falls outside the picture.
    public static func map(viewX: Double, viewY: Double, viewW: Double, viewH: Double, screenW: Int, screenH: Int) -> TapPoint? {
        guard viewW > 0, viewH > 0, screenW > 0, screenH > 0 else { return nil }
        let scale = min(viewW / Double(screenW), viewH / Double(screenH))
        let ox = (viewW - Double(screenW) * scale) / 2
        let oy = (viewH - Double(screenH) * scale) / 2
        let x = Int((viewX - ox) / scale)
        let y = Int((viewY - oy) / scale)
        guard x >= 0, y >= 0, x < screenW, y < screenH else { return nil }
        return TapPoint(x: x, y: y)
    }
}

public enum HandoffCopy {
    public static func title(_ reason: String) -> String {
        switch reason {
        case "login": return "Sign-in"
        case "2fa": return "Verification code"
        case "captcha": return "Captcha"
        case "payment": return "Payment"
        default: return "Help"
        }
    }
}

public struct DisplayInfo: Codable, Equatable, Sendable {
    public var state: String
    public var display: String
    public var width: Int
    public var height: Int
    public var control: Bool
    public var imageHint: String?
}

public struct DisplayControlBody: Encodable, Sendable {
    public var on: Bool
    public var note: String?
    public init(on: Bool, note: String? = nil) { self.on = on; self.note = note }
}

public struct DisplayControlResult: Codable, Equatable, Sendable { public var control: Bool }

public struct DisplayInputBody: Encodable, Sendable {
    public var type: String
    public var x: Int?
    public var y: Int?
    public var text: String?
    public var dir: String?
    public var amount: Int?
    public init(type: String, x: Int? = nil, y: Int? = nil, text: String? = nil, dir: String? = nil, amount: Int? = nil) {
        self.type = type; self.x = x; self.y = y; self.text = text; self.dir = dir; self.amount = amount
    }
}
