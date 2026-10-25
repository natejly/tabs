import BoathouseKit
import QuickLookThumbnailing
import UIKit

/// Shared thumbnail cache keyed by id + side. QuickLook renders images and PDF first pages from a file URL.
@MainActor
final class ThumbnailCache {
    static let shared = ThumbnailCache()
    private let cache = NSCache<NSString, UIImage>()

    /// `make` supplies the file only on a miss, so remote bytes are fetched once.
    func image(key: String, side: CGFloat, tempDir: Bool = false, make: () async -> URL?) async -> UIImage? {
        let k = "\(key)@\(Int(side))" as NSString
        if let hit = cache.object(forKey: k) { return hit }
        guard let url = await make() else { return nil }
        defer { if tempDir { try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) } }
        let req = QLThumbnailGenerator.Request(fileAt: url, size: CGSize(width: side, height: side), scale: UIScreen.main.scale, representationTypes: .thumbnail)
        guard let rep = try? await QLThumbnailGenerator.shared.generateBestRepresentation(for: req) else { return nil }
        cache.setObject(rep.uiImage, forKey: k)
        return rep.uiImage
    }

    /// Same fetch path as ViewerSheet: attachment row -> blob -> temp file.
    func image(for a: AttachmentRef, api: BoathouseAPI?, side: CGFloat) async -> UIImage? {
        await image(key: a.id, side: side, tempDir: true) {
            guard let api, let f = try? await api.attachment(a.id) else { return nil }
            return await Self.tempFile(api, f)
        }
    }

    /// Stored file (Files / Library rows): file row -> blob -> temp file. Text files have no blob, so nil.
    func image(forFile id: String, api: BoathouseAPI?, side: CGFloat) async -> UIImage? {
        await image(key: "file-" + id, side: side, tempDir: true) {
            guard let api, let f = try? await api.file(id) else { return nil }
            return await Self.tempFile(api, f)
        }
    }

    private static func tempFile(_ api: BoathouseAPI, _ f: StoredFile) async -> URL? {
        guard let blob = f.blobId, let data = try? await api.blob(blob, name: f.name) else { return nil }
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let url = dir.appendingPathComponent(f.name.replacingOccurrences(of: "/", with: "_"))
        guard (try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)) != nil, (try? data.write(to: url)) != nil else { return nil }
        return url
    }
}
