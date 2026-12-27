import Foundation

/// POST /api/attachments: the multipart body the server's `readUpload` (server uploads/multipart.ts) takes. Same fields as the
/// desktop's FormData: `agentId`, then one `file` part. The reply is an `AttachmentRef`; its `id` goes in sendPrompt's `attachments`.
/// Pure Foundation, so it is unit-tested without a network.
public enum AttachmentUpload {
    public static let path = "/api/attachments"

    public static func contentType(boundary: String) -> String { "multipart/form-data; boundary=\(boundary)" }

    /// The server reads `filename="..."` up to the next quote and the part headers up to a blank line, so those characters must go.
    /// Path separators too: a picked file's name is a name, never a path. An empty result keeps the extension-less fallback name.
    public static func safeName(_ name: String) -> String {
        // Scalars, not Characters: "\r\n" is one Character and would not match a lone "\r".
        let bad: Set<Unicode.Scalar> = ["\"", "\r", "\n", "/", "\\"]
        var out = String.UnicodeScalarView()
        for u in name.unicodeScalars { out.append(bad.contains(u) ? "_" : u) }
        let s = String(out).trimmingCharacters(in: .whitespaces)
        return s.isEmpty ? "file" : s
    }

    /// Everything before the file's bytes: the `agentId` field and the `file` part's headers.
    public static func head(boundary: String, agentId: String, name: String, mime: String) -> Data {
        var s = "--\(boundary)\r\nContent-Disposition: form-data; name=\"agentId\"\r\n\r\n\(agentId)\r\n"
        s += "--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(safeName(name))\"\r\nContent-Type: \(mime.isEmpty ? "application/octet-stream" : mime)\r\n\r\n"
        return Data(s.utf8)
    }

    public static func tail(boundary: String) -> Data { Data("\r\n--\(boundary)--\r\n".utf8) }

    /// Writes the whole body to `out`, copying `fileURL` in 1 MB chunks so a large document never sits in memory.
    public static func writeBody(to out: URL, boundary: String, agentId: String, fileURL: URL, name: String, mime: String) throws {
        guard !agentId.isEmpty else { throw APIError.transport("No chat to attach to.") }
        FileManager.default.createFile(atPath: out.path, contents: nil)
        let w = try FileHandle(forWritingTo: out)
        defer { try? w.close() }
        try w.write(contentsOf: head(boundary: boundary, agentId: agentId, name: name, mime: mime))
        let r = try FileHandle(forReadingFrom: fileURL)
        defer { try? r.close() }
        while let chunk = try r.read(upToCount: 1 << 20), !chunk.isEmpty { try w.write(contentsOf: chunk) }
        try w.write(contentsOf: tail(boundary: boundary))
    }

    /// The upload's reply. A 200 without an `id` is not an attachment (a proxy page, an older route): say so rather than send nothing.
    public static func parse(_ data: Data) throws -> AttachmentRef {
        let ref: AttachmentRef
        do { ref = try JSONDecoder().decode(AttachmentRef.self, from: data) } catch { throw APIError.decoding("Upload reply: \(error)") }
        guard !ref.id.isEmpty else { throw APIError.decoding("Upload reply has no attachment id") }
        return ref
    }
}
