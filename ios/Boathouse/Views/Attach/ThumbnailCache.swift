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

    /// Server-rendered preview (GET /api/thumb). nil on 404 / undecodable so callers fall back to the type icon.
    func image(thumb type: String, id: String, version: Int?, api: BoathouseAPI?, side: CGFloat) async -> UIImage? {
        let key = "thumb-\(type)-\(id)-\(version ?? 0)"
        if let hit = cache.object(forKey: "\(key)@\(Int(side))" as NSString) { return hit }
        guard let api, let data = try? await api.thumb(type: type, id: id, version: version) else { return nil }
        if let img = UIImage(data: data) { cache.setObject(img, forKey: "\(key)@\(Int(side))" as NSString); return img }
        // SVG: let QuickLook rasterize it from a temp file.
        return await image(key: key, side: side, tempDir: true) {
            let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
            let url = dir.appendingPathComponent("thumb.svg")
            guard (try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)) != nil, (try? data.write(to: url)) != nil else { return nil }
            return url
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
