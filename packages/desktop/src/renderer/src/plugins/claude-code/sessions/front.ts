import { isSessionItem } from '../../../lib/sessionItem'
import { currentItem, stageGet } from '../../../lib/stage'

/** The coding session whose tab is in front (the current item, shown or not), or null. */
export const frontSessionId = (): string | null => { const it = currentItem(stageGet()); return isSessionItem(it) ? it.ref : null }
