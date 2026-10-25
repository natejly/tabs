import Foundation

/// How the phone previews an attachment: from the server `kind` (pdf, docx, xlsx, csv, image, text) or, failing that, the file extension.
public enum AttachmentKind: Equatable, Sendable {
    case image, pdf, sheet, text, doc, other

    public init(kind: String?, name: String) {
        let ext = (name as NSString).pathExtension.lowercased()
        switch (kind ?? ext).lowercased() {
        case "image", "png", "jpg", "jpeg", "gif", "heic", "webp": self = .image
        case "pdf": self = .pdf
        case "xlsx", "csv", "xls": self = .sheet
        case "text", "txt", "md", "json": self = .text
        case "docx", "doc": self = .doc
        default: self = .other
        }
    }

    /// Images and PDFs get a real thumbnail; everything else is a chip.
    public var hasThumbnail: Bool { self == .image || self == .pdf }

    public var symbol: String {
        switch self {
        case .image: "photo"
        case .pdf: "doc.richtext"
        case .sheet: "tablecells"
        case .text: "doc.text"
        case .doc, .other: "doc"
        }
    }

    /// Desktop chip hint: "3 p" for paged files, else a byte size, else nothing.
    public static func detail(size: Int?, pages: Int?) -> String? {
        if let pages, pages > 0 { return "\(pages) p" }
        guard let size, size > 0 else { return nil }
        return ByteCountFormatter.string(fromByteCount: Int64(size), countStyle: .file)
    }
}
