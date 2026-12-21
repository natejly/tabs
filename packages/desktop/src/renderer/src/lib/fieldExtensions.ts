// Field extensions: a generic hook that lets a plugin add behaviour to a text field (a CodeMirror editor or a plain textarea) without the field's host knowing the plugin.
// No React component and no CodeMirror runtime import lives here (`import type` only), so the contribution types stay cheap to load; the loaders a plugin supplies are dynamic `import()`s.
import type { Extension } from '@codemirror/state'
import type { FormEvent, KeyboardEvent, ReactNode, RefObject } from 'react'
import { useEffect, useMemo, useReducer, useRef, useSyncExternalStore } from 'react'
import { desktopPlugins, type PluginSnapshot } from './pluginHost'

/** What a host tells the engine about one field. The two getters read current state on demand, so a controller never re-subscribes. */
export interface FieldInfo {
  /** Which host: `composer`, `coding-composer`, `markdown`, `code`, ... */
  surface: string
  kind: 'cm' | 'textarea' | 'terminal'
  /** The file the field edits, when it edits one. */
  path?: string
  /** A secret field (a password). No contribution ever sees it. */
  secret?: boolean
  agentId?: string
  /** A popup (slash, mention) is open over the field. */
  pickerOpen?: () => boolean
  /** Dictation is writing into the field. */
  dictating?: () => boolean
}

export interface AttachContext {
  /** The element that mirrors the field's text underneath it (a highlight layer). */
  underlay?: HTMLElement | null
  /** The element the field is positioned in. */
  stage?: HTMLElement | null
}

/** One plugin's behaviour on one plain textarea. */
export interface TextareaController {
  attach(el: HTMLTextAreaElement, ctx?: AttachContext): void
  /** True when the key press was handled (the host then skips its own handling). */
  onKeyDown(e: KeyboardEvent<Element>): boolean
  onInput(e: FormEvent<HTMLTextAreaElement>): void
  /** Drawn next to the field, inside its wrapper. */
  overlay(): ReactNode
  detach?(): void
}

export interface FieldsContribution {
  id: string
  /** Synchronous and cheap: imports nothing heavy. */
  applies(info: FieldInfo): boolean
  cm?: { load(): Promise<(info: FieldInfo) => Extension> }
  textarea?: { load(): Promise<(info: FieldInfo) => TextareaController> }
}

export type FieldEntry = FieldsContribution & { pluginId: string }

export interface FieldExtensions {
  cm: Extension[]
  textarea: TextareaController[]
  /** A plain textarea contribution applies: the host wraps its field so the overlay can sit next to it. */
  wrap: boolean
}

interface Factories {
  cm?: (info: FieldInfo) => Extension
  textarea?: (info: FieldInfo) => TextareaController
}

const NONE: readonly FieldEntry[] = Object.freeze([])
const EMPTY: FieldExtensions = Object.freeze({ cm: Object.freeze([]) as unknown as Extension[], textarea: Object.freeze([]) as unknown as TextareaController[], wrap: false })

const keyOf = (c: FieldEntry) => `${c.pluginId}\u0000${c.id}`

/** Resolves each contribution's loaders once and keeps the result. A loader that fails yields nothing (the field stays as it is). */
export function createFieldLoader() {
  const cache = new Map<string, { p: Promise<Factories>; v?: Factories }>()
  return {
    peek(c: FieldEntry): Factories | undefined { return cache.get(keyOf(c))?.v },
    load(c: FieldEntry): Promise<Factories> {
      const hit = cache.get(keyOf(c))
      if (hit) return hit.p
      const entry: { p: Promise<Factories>; v?: Factories } = {
        p: Promise.all([c.cm?.load().catch(() => undefined), c.textarea?.load().catch(() => undefined)]).then(([cm, textarea]) => {
          entry.v = { cm, textarea }
          return entry.v
        }),
      }
      cache.set(keyOf(c), entry)
      return entry.p
    },
  }
}
export type FieldLoader = ReturnType<typeof createFieldLoader>
export const defaultFieldLoader = createFieldLoader()

/** The contributions that apply to this field. A secret field gets none, and `applies` is never called for it. A throwing `applies` counts as false. */
export function matchFields(fields: readonly FieldEntry[], info: FieldInfo): readonly FieldEntry[] {
  if (info.secret || !fields.length) return NONE
  const hit = fields.filter((c) => { try { return c.applies(info) } catch { return false } })
  return hit.length ? hit : NONE
}

/** A FieldInfo whose values follow the latest render of the host, whichever render built the controller. */
function liveInfo(latest: RefObject<FieldInfo>): FieldInfo {
  return {
    get surface() { return latest.current!.surface },
    get kind() { return latest.current!.kind },
    get path() { return latest.current!.path },
    get secret() { return latest.current!.secret },
    get agentId() { return latest.current!.agentId },
    pickerOpen: () => latest.current!.pickerOpen?.() ?? false,
    dictating: () => latest.current!.dictating?.() ?? false,
  }
}

/** Builds the extensions and controllers once every matching contribution has loaded; until then the field is as it was, apart from the wrapper a textarea contribution needs. */
export function buildFields(matching: readonly FieldEntry[], loader: FieldLoader, info: FieldInfo): FieldExtensions {
  if (!matching.length) return EMPTY
  const wrap = info.kind === 'textarea' && matching.some((c) => c.textarea)
  const all = matching.map((c) => loader.peek(c))
  if (all.some((f) => !f)) return wrap ? { cm: EMPTY.cm, textarea: EMPTY.textarea, wrap } : EMPTY
  const cm: Extension[] = [], textarea: TextareaController[] = []
  for (const f of all as Factories[]) {
    try {
      if (info.kind === 'cm' && f.cm) cm.push(f.cm(info))
      if (info.kind === 'textarea' && f.textarea) textarea.push(f.textarea(info))
    } catch { /* a plugin that fails to build leaves the field as it is */ }
  }
  return { cm: cm.length ? cm : EMPTY.cm, textarea: textarea.length ? textarea : EMPTY.textarea, wrap }
}

/** Contributions from enabled plugins for this field. With none, the same frozen empty result every render. */
export function useFieldExtensions(info: FieldInfo, loader: FieldLoader = defaultFieldLoader): FieldExtensions {
  const fields = useSyncExternalStore(desktopPlugins.subscribe, () => desktopPlugins.snapshot().fields, () => desktopPlugins.snapshot().fields)
  const latest = useRef(info)
  latest.current = info
  const live = useRef<FieldInfo>(undefined as unknown as FieldInfo)
  if (!live.current) live.current = liveInfo(latest)
  const [, bump] = useReducer((n: number) => n + 1, 0)
  const matching = useMemo(() => matchFields(fields, info), [fields, info.secret, info.surface, info.kind, info.path, info.agentId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const pending = matching.filter((c) => !loader.peek(c))
    if (!pending.length) return
    let on = true
    void Promise.all(pending.map((c) => loader.load(c))).then(() => { if (on) bump() })
    return () => { on = false }
  }, [matching, loader])
  const ready = matching.every((c) => loader.peek(c))
  return useMemo(() => buildFields(matching, loader, live.current), [matching, ready, loader]) // eslint-disable-line react-hooks/exhaustive-deps
}

/** Runs the controllers' key handlers in order; true when one handled the key. */
export function fieldKeyDown(ctl: readonly TextareaController[], e: KeyboardEvent<Element>): boolean {
  for (const c of ctl) if (c.onKeyDown(e)) return true
  return false
}
export function fieldInput(ctl: readonly TextareaController[], e: FormEvent<HTMLTextAreaElement>): void {
  for (const c of ctl) c.onInput(e)
}

/** Attaches the controllers to a mounted textarea and detaches them when they change or the field goes away. */
export function useAttachControllers(ctl: readonly TextareaController[], el: RefObject<HTMLTextAreaElement | null>, ctx?: () => AttachContext | undefined) {
  useEffect(() => {
    const node = el.current
    if (!node || !ctl.length) return
    for (const c of ctl) c.attach(node, ctx?.())
    return () => { for (const c of ctl) c.detach?.() }
  }, [ctl]) // eslint-disable-line react-hooks/exhaustive-deps
}

export type { PluginSnapshot }
