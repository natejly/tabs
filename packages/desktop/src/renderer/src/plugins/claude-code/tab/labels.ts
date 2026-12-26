import type { CodeEngineOption } from '@boathouse/protocol'
import { modelDisplay } from '../../../lib/modelDisplay'

/** One friendly name per Claude family, whether the session holds the alias ("sonnet") or a full id ("claude-sonnet-4-5"), so the chip reads the same wherever the session started. */
export const friendlyModel = (id: string): string | undefined => { const m = /(fable|mythos|opus|sonnet|haiku)/i.exec(id); return m ? m[1]![0]!.toUpperCase() + m[1]!.slice(1).toLowerCase() : undefined }

/** An unlisted non-Claude id in words: "gpt-5.1-codex-max" -> "GPT-5.1 Codex Max", a bare "codex" -> "Codex". */
export const prettyModel = (id: string): string => id.replace(/^gpt-/i, 'GPT-').split(/[-_\s]+/).map((w, i) => (i === 0 && /^GPT$/i.test(w) ? 'GPT' : /^\d/.test(w) || /^GPT-/.test(w) ? w : `${w[0]!.toUpperCase()}${w.slice(1)}`)).join(' ').replace(/^GPT (\d)/, 'GPT-$1')

/** What the chip says for a model id: the Claude family name, else its listed label, else the id in words (an id the list does not know is not an error). */
export const modelLabel = (id: string | undefined, models: CodeEngineOption['models']): string => (id ? modelDisplay(id, models.find((m) => m.id === id)?.label) : '')

/** The pending approval row's one line: the first line of the payload (a path, a command), cut from the left when long. The card pinned under the transcript shows the rest. */
export const pendingSummary = (command: string): string => { const l = (command.split('\n')[0] ?? '').trim(); return l.length > 64 ? `…${l.slice(-63)}` : l }

/** The header already names the engine: the chip adds the model only when it says something else ("Codex" beside "Codex" is noise). */
export const modelShown = (model: string, engine: string): string => (model.trim().toLowerCase() === engine.trim().toLowerCase() ? '' : model)
