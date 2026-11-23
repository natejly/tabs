import type { CodeEngineOption } from '@boathouse/protocol'

/** One friendly name per Claude family, whether the session holds the alias ("sonnet") or a full id ("claude-sonnet-4-5"), so the chip reads the same wherever the session started. */
export const friendlyModel = (id: string): string | undefined => { const m = /(opus|sonnet|haiku)/i.exec(id); return m ? m[1]![0]!.toUpperCase() + m[1]!.slice(1).toLowerCase() : undefined }

/** What the chip says for a model id: the Claude family name, else its listed label, else the raw id in plain text (an id the list does not know is not an error). */
export const modelLabel = (id: string | undefined, models: CodeEngineOption['models']): string => (id ? friendlyModel(id) ?? models.find((m) => m.id === id)?.label ?? id : '')

/** The pending approval row's one line: the first line of the payload (a path, a command), cut from the left when long. The card pinned under the transcript shows the rest. */
export const pendingSummary = (command: string): string => { const l = (command.split('\n')[0] ?? '').trim(); return l.length > 64 ? `…${l.slice(-63)}` : l }
