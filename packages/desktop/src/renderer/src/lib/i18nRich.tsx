import { Fragment, type ReactNode } from 'react'
import { t, type Vars } from '../../../shared/i18n'

/** Translated text with inline markup: rich('Open <b>Settings</b> now', { b: (c) => <strong>{c}</strong> }). The whole sentence is one message, so a translator can reorder the tags. Tags do not nest. */
export function rich(src: string, tags: Record<string, (children: ReactNode) => ReactNode>, vars?: Vars): ReactNode {
  const parts = t(src, vars).split(/(<([a-z][a-z0-9]*)>[\s\S]*?<\/\2>)/)
  const out: ReactNode[] = []
  for (let i = 0; i < parts.length; i += 3) {
    if (parts[i]) out.push(<Fragment key={i}>{parts[i]}</Fragment>)
    const tag = parts[i + 2]
    if (tag !== undefined) {
      const inner = parts[i + 1]!.slice(tag.length + 2, -(tag.length + 3))
      out.push(<Fragment key={i + 1}>{tags[tag] ? tags[tag]!(inner) : inner}</Fragment>)
    }
  }
  return out
}
