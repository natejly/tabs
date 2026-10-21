import { useMemo } from 'react'
import { useApp } from '../../context'
import { tokenizeMentions } from '../../lib/mentions'

/** Names a `@mention` can resolve to: every Bot and crew (the tokenizer adds @everyone). */
export function useMentionNames(): string[] {
  const { agents, crews } = useApp()
  return useMemo(() => [...agents.map((a) => a.name), ...crews.crews.map((c) => c.name)], [agents, crews.crews])
}

/** Plain text with `@Name` mentions shown as chips. */
export function MentionText({ text }: { text: string }) {
  const names = useMentionNames()
  if (!text.includes('@')) return <>{text}</>
  return <>{tokenizeMentions(text, names).map((s, i) => ('mention' in s ? <span key={i} className="mention">@{s.mention}</span> : s.text))}</>
}
