import type { StageItem } from './stage'

/** The one place that says "this item is a coding session tab" (its `ref` is the session id, `term:` refs included). A session-id question, not a scope: the menu state, the palette and the session chords all ask it here. */
export const isSessionItem = (item: StageItem | undefined): item is StageItem => item?.kind === 'code'
