import Foundation
import ImageIO

/// A picture sent inline in a user message (`UserMessageBody.images`, desktop renders it as a `data:` URL thumb).
public enum InlineImageDecode {
    /// The bytes of an `ImageInput.dataBase64`. Tolerates a `data:...;base64,` prefix and line breaks, which a strict decode rejects.
    public static func data(_ base64: String) -> Data? {
        var s = Substring(base64)
        if s.hasPrefix("data:"), let comma = s.firstIndex(of: ",") { s = s[s.index(after: comma)...] }
        return Data(base64Encoded: String(s), options: .ignoreUnknownCharacters)
    }

    /// A thumbnail no larger than `maxPixel` on its long side, EXIF orientation applied. nil = not an image ImageIO can read.
    public static func thumbnail(_ base64: String, maxPixel: Double) -> CGImage? {
        guard let d = data(base64), let src = CGImageSourceCreateWithData(d as CFData, nil) else { return nil }
        let opts = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: maxPixel] as CFDictionary
        return CGImageSourceCreateThumbnailAtIndex(src, 0, opts)
    }
}
