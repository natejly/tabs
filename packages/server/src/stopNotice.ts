/** One notice per chat for the owner messages a Stop left unsent (not one line per message). */
export function stopNotices(unsent: { sid: string }[]): { sid: string; text: string }[] {
  const n = new Map<string, number>()
  for (const u of unsent) n.set(u.sid, (n.get(u.sid) ?? 0) + 1)
  return [...n].map(([sid, c]) => ({ sid, text: c === 1 ? 'Stopped before the Bot got to your message. It was not sent; send it again if you still want it.' : `Stopped before the Bot got to your ${c} messages. They were not sent; send them again if you still want them.` }))
}
