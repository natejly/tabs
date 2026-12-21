import { isAppPop, parsePopHash, popAgent, popKey, type AppPop } from './popout'
import { setWindowScope } from './workspace'

/** The chat, session or tab this window was opened for (`#/pop/chat|code|web/...`), else null. Imported first by main.tsx: the window's storage prefix must be set before anything reads saved state. */
const parsed = typeof location === 'undefined' ? null : parsePopHash(location.hash)
export const POP_APP: AppPop | null = parsed && isAppPop(parsed) ? parsed : null
if (POP_APP) setWindowScope(`pop:${popKey(POP_APP)}|`, popAgent(POP_APP))
