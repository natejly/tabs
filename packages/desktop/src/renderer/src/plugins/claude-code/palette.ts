import { emit } from '../../lib/bus'
import { currentSessionId, copyPr } from './sessions/actions'
import type { PaletteAction } from '../../lib/pluginActions'

/** ⌘K commands on the open coding session (the tab in front): link a pull request, copy its link or number. */
export function paletteActions(): PaletteAction[] {
  const need = (env: { toast(m: string): void }, f: (id: string) => void) => { const id = currentSessionId(); if (id) f(id); else env.toast('Open a coding session first') }
  return [
    { id: 'code-link-pr', label: 'Link pull request to thread', run: (env) => need(env, (id) => emit('code:link-pr', { id })) },
    { id: 'code-copy-pr', label: 'Copy pull request link', run: (env) => need(env, (id) => void copyPr(id, 'url')) },
    { id: 'code-copy-pr-number', label: 'Copy pull request number', run: (env) => need(env, (id) => void copyPr(id, 'number')) },
  ]
}
