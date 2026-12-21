// The CodeMirror 6 extension: one engine per editor, ghost text as widgets, the key table, a live region.
// Loaded lazily by index.ts (`() => import('./cm')`); the factory runs once per field, so each EditorView has its own engine and streamId.
import { Prec, type EditorState, type Extension } from '@codemirror/state'
import { EditorView, ViewPlugin, keymap } from '@codemirror/view'
import { t } from '../../../../shared/i18n'
import { api, req } from '../../api'
import type { FieldInfo } from '../../lib/fieldExtensions'
import { keyClaim } from '../../lib/fieldKeyClaim'
import { complete } from './client'
import { createEngine, ghostKeyDecision, realClock, type Clock, type Engine, type Ghost, type Host } from './engine'
import { createSettingsReader } from './settings'
import { firstWord } from './words'
import { accepted, blockWidgets, ghostField, programmatic, setGhost } from './ghostState'
import { clipGhost, type ClipEl } from './ghostClip'
import './ghost.css'

export { accepted, ghostField, setGhost }
let LIVE = 0
const clipKey = {}
const settingsReader = createSettingsReader(() => api.settings(), realClock)

export interface CmDeps { clock?: Clock; send?: Parameters<typeof createEngine>[0]['send']; settings?: Parameters<typeof createEngine>[0]['settings'] }

/** The extension for one field. `deps` is for tests. */
export function inlineCompleteExtension(info: FieldInfo, deps: CmDeps = {}): Extension {
  const clock = deps.clock ?? realClock
  const surface = info.surface === 'markdown' ? 'editor' : info.surface === 'coding-composer' ? 'coding-composer' : info.surface === 'composer' ? 'composer' : 'editor'
  const streamId = `cm-${Math.random().toString(36).slice(2, 10)}`
  const liveId = `ig-live-${++LIVE}`
  const slot: { engine: Engine | null; view: EditorView | null; live: HTMLElement | null } = { engine: null, view: null, live: null }
  const settings = deps.settings ?? (() => settingsReader.get(surface))
  const send = deps.send ?? ((r, signal) => complete(req, r, signal))

  const atLineEnd = (s: EditorState) => { const h = s.selection.main.head; return s.doc.lineAt(h).to === h }
  const decide = (view: EditorView, e: KeyboardEvent) => {
    const s = settings()
    return ghostKeyDecision(view.state.field(ghostField), e, {
      pickerOpen: info.pickerOpen?.() ?? false,
      composing: view.composing || view.compositionStarted,
      acceptKey: s.acceptKey,
      atLineEnd: atLineEnd(view.state),
    })
  }

  const insert = (view: EditorView, g: Ghost, text: string) => {
    const rest = g.text.slice(text.length)
    const to = g.pos + text.length
    view.dispatch({
      changes: { from: g.pos, insert: text },
      selection: { anchor: to },
      effects: setGhost.of(rest ? { pos: to, text: rest } : null),
      annotations: accepted.of(true),
      userEvent: 'input.complete', // one history event: Cmd+Z removes the whole accepted text
      scrollIntoView: true,
    })
    slot.engine?.accepted(rest ? { pos: to, text: rest } : null)
  }

  const plugin = ViewPlugin.define((view) => {
    slot.view = view
    const live = document.createElement('div')
    live.id = liveId
    live.className = 'ig-live'
    live.setAttribute('role', 'status')
    live.setAttribute('aria-live', 'polite')
    view.dom.appendChild(live)
    slot.live = live
    let queued = false
    const host: Host = {
      text: () => view.state.doc.toString(),
      caret: () => view.state.selection.main.head,
      selectionEmpty: () => view.state.selection.main.empty,
      composing: () => view.composing || view.compositionStarted,
      pickerOpen: () => info.pickerOpen?.() ?? false,
      dictating: () => info.dictating?.() ?? false,
      show: (g) => {
        // An update listener may not dispatch; the field already cleared itself in the transaction, so this only restores a trim or adds a new ghost.
        if (queued) return
        queued = true
        queueMicrotask(() => { queued = false; if (slot.view) slot.view.dispatch({ effects: setGhost.of(slot.engine?.ghost() ?? g) }) })
      },
      announce: (g) => {
        const key = settings().acceptKey === 'arrow' ? t('Right arrow') : t('Tab')
        live.textContent = t('Suggestion: {text}. Press {key} to accept, Escape to dismiss.', { text: g.text.slice(0, 80), key })
      },
    }
    slot.engine = createEngine({ host, clock, send, settings, cfg: { surface, streamId, path: info.path, language: info.path?.endsWith('.md') || info.surface === 'markdown' ? 'markdown' : undefined, secret: () => !!info.secret } })
    void settingsReader.refresh()
    return {
      update(u) {
        // Fit the drawn ghost into the editor's visible box (the composer's scroller is height-capped); the measure runs after layout, once per update.
        if (u.state.field(ghostField) || u.startState.field(ghostField)) {
          u.view.requestMeasure({
            key: clipKey,
            read: (v) => {
              const els = Array.from(v.dom.querySelectorAll('.ig-ghost:not(.ig-ghost-block), .ig-ghost-block > div')) as unknown as ClipEl[]
              if (els.length) clipGhost(els, Math.min(v.scrollDOM.getBoundingClientRect().bottom, window.innerHeight))
              return null
            },
            write: () => {},
          })
        }
        if (!(u.docChanged || u.selectionSet)) return
        if (u.transactions.some((tr) => tr.annotation(accepted))) return
        if (programmatic(u.transactions)) slot.engine?.external()
        else slot.engine?.changed()
      },
      destroy() { slot.engine?.dispose(); slot.engine = null; live.remove(); slot.view = null },
    }
  })

  return [
    ghostField,
    blockWidgets,
    plugin,
    EditorView.contentAttributes.of({ writingsuggestions: 'false', autocorrect: 'off', 'aria-describedby': liveId }),
    keyClaim.of((e) => !!slot.view && decide(slot.view, e as KeyboardEvent) !== 'pass'),
    Prec.highest(keymap.of([{
      any(view, e) {
        const d = decide(view, e)
        if (d === 'pass') return false
        const g = view.state.field(ghostField)
        if (d === 'trigger') { slot.engine?.trigger(); return true }
        if (d === 'dismiss') { slot.engine?.dismiss(); view.dispatch({ effects: setGhost.of(null) }); return true }
        if (!g) return false
        insert(view, g, d === 'word' ? firstWord(g.text) : g.text)
        return true
      },
    }])),
  ]
}

/** The factory the plugin's `cm.load()` resolves to. */
export default (info: FieldInfo): Extension => inlineCompleteExtension(info)
