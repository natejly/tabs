import Foundation

extension BoathouseAPI: OutboxSender {
    public func upload(agentId: String, fileURL: URL, name: String, mime: String) async throws -> AttachmentRef {
        try await uploadAttachment(agentId: agentId, fileURL: fileURL, name: name, mime: mime)
    }
    /// A 2xx is a send, whatever the body says: the message id makes a repeat harmless, and a proxy page or an unreadable
    /// body must not turn a delivered message into a "refused" one the owner then types again under a new id.
    public func send(_ request: SendPromptRequest) async throws {
        do { try await sendPrompt(request) } catch APIError.decoding { return }
    }
}
