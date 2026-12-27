import { ACT_ON_OWN_CONFIRMATION_COPY, modeNeedsConfirm, type CodeMode } from '@boathouse/protocol'
import { askConfirm } from '../ui'
import { CODE_SKIP_CONFIRM_COPY } from './composerMode'

/** Both coding Permissions menus: ask before turning Full access on (not when it is already the owner's default, confirmed in Settings). True = go ahead. */
export async function confirmCodeMode(from: CodeMode, to: CodeMode, fullIsDefault = false): Promise<boolean> {
  if (!modeNeedsConfirm(from, to) || (to === 'skip' && fullIsDefault)) return true
  return to === 'skip'
    ? askConfirm({ title: 'Turn on Full access?', body: CODE_SKIP_CONFIRM_COPY, confirmLabel: 'Turn on Full access', danger: true })
    : askConfirm({ title: 'Act on its own?', body: ACT_ON_OWN_CONFIRMATION_COPY, confirmLabel: 'Turn on' })
}
