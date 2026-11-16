import { showMain } from './workbench'

/** Where a Bot click lands: its one chat (the Main chat) in a pane, or the pane already showing it. */
export const openMain = (botId: string, opts: { beside?: boolean } = {}): void => showMain(botId, opts)
