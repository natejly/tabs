import { ACT_ON_OWN_CONFIRMATION_COPY, modeNeedsConfirm, type CodeMode } from '@boathouse/protocol'
import { askConfirm } from '../ui'
import { CODE_SKIP_CONFIRM_COPY } from './composerMode'

/** Both coding mode chips: ask before moving to Skip (every time) or up to Act on its own. True = go ahead. */
export async function confirmCodeMode(from: CodeMode, to: CodeMode): Promise<boolean> {
  if (!modeNeedsConfirm(from, to)) return true
  return to === 'skip'
    ? askConfirm({ title: 'Skip permissions?', body: CODE_SKIP_CONFIRM_COPY, confirmLabel: 'Skip permissions', danger: true })
    : askConfirm({ title: 'Act on its own?', body: ACT_ON_OWN_CONFIRMATION_COPY, confirmLabel: 'Turn on' })
}
