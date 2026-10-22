import BoathouseKit
import UIKit

enum ImageProcessing {
    static let maxImages = 10
    static let maxSide: CGFloat = 2000
    static let maxBytes = 4_000_000

    /// Downscale to `maxSide` on the long edge and JPEG-encode under 4 MB (server caps: 5 MB decoded, 8000 px).
    static func jpeg(from image: UIImage) -> Data? {
        let size = image.size
        let scale = min(1, maxSide / max(size.width, size.height))
        let target = CGSize(width: max(1, (size.width * scale).rounded()), height: max(1, (size.height * scale).rounded()))
        let fmt = UIGraphicsImageRendererFormat.default()
        fmt.scale = 1
        fmt.opaque = true
        let scaled = UIGraphicsImageRenderer(size: target, format: fmt).image { _ in image.draw(in: CGRect(origin: .zero, size: target)) }
        var q: CGFloat = 0.85
        while q >= 0.3 {
            if let d = scaled.jpegData(compressionQuality: q), d.count <= maxBytes { return d }
            q -= 0.15
        }
        return scaled.jpegData(compressionQuality: 0.2)
    }

    static func imageInput(from image: UIImage) -> ImageInput? {
        jpeg(from: image).map { ImageInput(mediaType: "image/jpeg", dataBase64: $0.base64EncodedString()) }
    }
}
