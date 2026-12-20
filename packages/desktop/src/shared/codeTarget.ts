// Which coding session a browser tab hands its picks, markup and screenshots to: pure, so tests load it directly.
export interface TargetItem { id: string; kind: string; ref: string; botId?: string; title: string }
/** The coding session in front if it is this Bot's, else the last one open in this Bot's tabs. A session's diff, task and terminal tabs are not sessions. */
export function codeSessionOf(items: readonly TargetItem[], current: string | null | undefined, botId: string): { id: string; title: string } | null {
  const mine = items.filter((i) => i.kind === 'code' && i.botId === botId && !/^(diff|task|term):/.test(i.ref))
  const it = mine.find((i) => i.id === current) ?? mine[mine.length - 1]
  return it ? { id: it.ref, title: it.title } : null
}
