/** The find bar's query, shared by every Browser tab in this window (Chrome's find pasteboard): a tab opens its bar with the last search. */
let q = ''
export const lastFind = (): string => q
export const setLastFind = (v: string): void => { q = v }
