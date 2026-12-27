import type { BrowserAsk } from '@boathouse/protocol'
import { req } from '../../api'
import type { BrowserState } from '../../lib/browserTab'

/** The handoff waiting on this page. A screencast page (cloud) has no tab id of its own here, so it takes the Bot's one ask. */
export const askFor = (state: BrowserState | undefined, tab: string | undefined): BrowserAsk | undefined => state?.asks?.find((a) => (tab ? a.tab === tab : !state.desktop))

export const answerAsk = (agentId: string, ask: string, action: 'done' | 'skip' | 'login'): Promise<unknown> => req('POST', `/api/boathouse-browser/${encodeURIComponent(agentId)}/ask`, { ask, action })
