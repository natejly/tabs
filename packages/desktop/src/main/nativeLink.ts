const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
/** The link that opens one session in the Claude or Codex desktop app. Built here from a checked id, so the page never hands over a link of its own. */
export function nativeLink(engine: unknown, id: unknown): string | undefined {
  if (typeof id !== 'string' || !ID.test(id)) return undefined
  return engine === 'claude-code' ? `claude://resume?session=${id}` : engine === 'codex' ? `codex://threads/${id}` : undefined
}
