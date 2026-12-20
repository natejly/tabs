import { emit } from './bus'

// ⌘K > "Open workflows": Settings > Labs shows the Workflows page. The flag is kept for a Labs page that is not mounted yet.
let want = false
export const requestWorkflows = (): void => { want = true; emit('open-workflows') }
export const takeWorkflows = (): boolean => { const w = want; want = false; return w }
