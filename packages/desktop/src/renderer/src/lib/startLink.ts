/** A prompt link that names a project, model or pull request: it fills the new coding session box. Nothing is started, and no link sets a permission mode. */
export interface StartLink { text: string; repo?: string; model?: string; pr?: string }

let pending: StartLink | undefined
export const setStartLink = (l: StartLink): void => { pending = l }
/** Read once, by the box that opens. */
export const takeStartLink = (): StartLink | undefined => { const l = pending; pending = undefined; return l }

/** The project a link names, by id or by its name in Tabs. */
export const linkRepo = <R extends { id: string; label: string }>(repos: readonly R[], name: string): R | undefined =>
  repos.find((r) => r.id === name) ?? repos.find((r) => r.label.toLowerCase() === name.toLowerCase())

/** The box's text with the link's added: what was typed there is never replaced. */
export const linkText = (current: string, l: StartLink): string => [current.trimEnd(), l.text, l.pr && !l.text.includes(l.pr) ? `Pull request: ${l.pr}` : ''].filter(Boolean).join('\n\n')
