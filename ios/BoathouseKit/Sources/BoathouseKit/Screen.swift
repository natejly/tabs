import Foundation

/// JPEG parts from `multipart/x-mixed-replace; boundary=frame`.
public enum JpegFrames {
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
            guard let len, rest.distance(from: body, to: rest.endIndex) >= len else { break }
            let end = rest.index(body, offsetBy: len)
            out.append(Data(rest[body..<end]))
            rest = rest[end...]
        }
        return out
    }
}

public enum ScreenPace {
    /// Slow when the phone is backgrounded. The panel in front uses the faster stream.
    public static func pace(foreground: Bool) -> String { foreground ? "full" : "slow" }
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
    public init(type: String, x: Int? = nil, y: Int? = nil, text: String? = nil) {
        self.type = type; self.x = x; self.y = y; self.text = text
    }
}
