import BoathouseKit
import SwiftUI

/// Thumbnail (image, PDF) or file chip (icon, middle-truncated name, size or pages). Mirrors the desktop `doc-chip`.
struct AttachmentPreview: View {
    @Environment(AppState.self) private var state
    let name: String
    var kind: String?
    var size: Int?
    var pages: Int?
    let cacheKey: String
    var side: CGFloat = 96
    /// Local picks hand over their file; sent attachments fetch through the API.
    var fileURL: URL?
    var remote: AttachmentRef?
    @State private var thumb: UIImage?

    private var k: AttachmentKind { AttachmentKind(kind: kind, name: name) }

    var body: some View {
        Group {
            if let thumb {
                // QuickLook already aspect-fits the page or photo, so fit (never crop a PDF's top-left text).
                Image(uiImage: thumb).resizable().scaledToFit().frame(width: thumb.size.width * side / max(thumb.size.width, thumb.size.height), height: thumb.size.height * side / max(thumb.size.width, thumb.size.height)).clipShape(RoundedRectangle(cornerRadius: Theme.radiusLg))
                    .overlay(RoundedRectangle(cornerRadius: Theme.radiusLg).strokeBorder(Theme.borderStrong, lineWidth: 1))
            } else { chip }
        }
        .accessibilityLabel("Attachment \(name)")
        .task(id: cacheKey) {
            guard k.hasThumbnail else { return }
            if let a = remote { thumb = await ThumbnailCache.shared.image(for: a, api: state.api, side: side) }
            else if let u = fileURL { thumb = await ThumbnailCache.shared.image(key: cacheKey, side: side) { u } }
        }
    }

    private var chip: some View {
        HStack(spacing: 8) {
            Image(systemName: k.symbol).foregroundStyle(Theme.text2)
            Text(name).lineLimit(1).truncationMode(.middle).foregroundStyle(Theme.text)
            if let d = AttachmentKind.detail(size: size, pages: pages) { Text(d).foregroundStyle(Theme.text3).monospacedDigit() }
        }
        .font(.footnote).padding(.horizontal, 8).padding(.vertical, 8).card(Theme.surface2, radius: Theme.radiusLg)
    }
}
