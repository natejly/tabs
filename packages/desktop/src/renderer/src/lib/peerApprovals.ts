// An approval of a session another Tabs server owns is answered on that server, through this one (`/api/claude-code/peers/<id>/relay/...`). The session tab says which approvals those are.
const owner = new Map<string, string>()
export const registerPeerApproval = (approvalId: string, peerId: string): void => { owner.set(approvalId, peerId); if (owner.size > 200) owner.delete(owner.keys().next().value as string) }
/** The route for `/api/approvals/<id>/<tail>`: relayed when the approval belongs to a linked server's session. */
export const approvalPath = (approvalId: string, tail: 'resolve' | 'rule'): string => {
  const peer = owner.get(approvalId)
  const p = `/api/approvals/${encodeURIComponent(approvalId)}/${tail}`
  return peer ? `/api/claude-code/peers/${encodeURIComponent(peer)}/relay${p}` : p
}
