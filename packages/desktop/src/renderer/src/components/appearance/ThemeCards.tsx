import { FRAME, THEME_FAMILIES, modePatch, pickThemePatch, resolveTheme, themeById, themeFromCustom, themeMode, type CustomTheme, type Settings, type ThemeDef, type ThemeMode } from '@boathouse/protocol'
import { useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { t } from '../../../../shared/i18n'
import { Button } from '../../ui'
import { Icon } from '../icons'
import './appearance.css'

/** One card: a light and a dark half of a family, or one theme of the owner's. */
export interface ThemeCard { key: string; name: string; light?: ThemeDef; dark?: ThemeDef; note?: string; custom?: CustomTheme }

export const builtInCards = (): ThemeCard[] => THEME_FAMILIES.map((f) => ({ key: f.id, name: f.label, light: f.light ? themeById(f.light) : undefined, dark: f.dark ? themeById(f.dark) : undefined }))
export const ownCards = (themes: readonly CustomTheme[]): ThemeCard[] => themes.map((c) => {
  const def = themeFromCustom(c)
  const note = c.source?.kind === 'openvsx' ? c.source.ext : c.source?.kind === 'env' ? t('Published by this computer') : undefined
  return { key: c.id, name: c.label, [def.base]: def, note, custom: c }
})

type Pair = Pick<Settings, 'theme' | 'themeLight' | 'themeDark'>
/** The theme each mode uses now. A pinned theme that is not the stored half still counts for its own mode. */
export function inUse(s: Pair): { light: string; dark: string } {
  const pinned = s.theme === 'system' ? undefined : themeById(s.theme)
  const of = (base: 'light' | 'dark'): string => (pinned?.base === base ? pinned.id : resolveTheme({ ...s, theme: 'system' }, base === 'dark'))
  return { light: of('light'), dark: of('dark') }
}
/** Both halves of a card at once. */
export function pickBothPatch(s: Pair, light: string, dark: string): Partial<Pair> {
  const a = pickThemePatch(s, light)
  return { ...a, ...pickThemePatch({ ...s, ...a }, dark) }
}

/** The app in miniature (icon rail, tab, chat, message box), painted from the theme's own colours. */
function Wire({ def }: { def: ThemeDef }) {
  const c = def.t
  const vars = { '--w-frame': FRAME[def.id] ?? FRAME[def.base], '--w-bg': c.bg, '--w-surface': c.surface2, '--w-line': c.borderStrong, '--w-text': c.text, '--w-dim': c.text3, '--w-accent': c.accent } as CSSProperties
  return (
    <span className="wire" style={vars} aria-hidden>
      <span className="wire-rail"><i /><i /><i /></span>
      <span className="wire-tab" />
      <span className="wire-chat">
        <span className="wire-mine" />
        <span className="wire-line" />
        <span className="wire-line short" />
        <span className="wire-box"><i /></span>
      </span>
    </span>
  )
}

/** Arrow keys over a grid of buttons: left and right step, up and down take the nearest button in the next row. */
function gridKey(e: KeyboardEvent<HTMLElement>): void {
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-pick]')]
  const i = all.indexOf(e.target as HTMLElement)
  if (i < 0) return
  let to: HTMLElement | undefined
  if (e.key === 'ArrowRight') to = all[i + 1]
  else if (e.key === 'ArrowLeft') to = all[i - 1]
  else if (e.key === 'Home') to = all[0]
  else if (e.key === 'End') to = all[all.length - 1]
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const dir = e.key === 'ArrowDown' ? 1 : -1
    const from = all[i]!.getBoundingClientRect()
    const mid = (r: DOMRect): number => r.left + r.width / 2
    const past = all.map((el) => ({ el, r: el.getBoundingClientRect() })).filter((x) => (x.r.top - from.top) * dir > 4)
    const row = Math.min(...past.map((x) => Math.abs(x.r.top - from.top)))
    to = past.filter((x) => Math.abs(x.r.top - from.top) <= row + 4).sort((a, b) => Math.abs(mid(a.r) - mid(from)) - Math.abs(mid(b.r) - mid(from)))[0]?.el
  } else return
  e.preventDefault()
  e.stopPropagation()
  to?.focus()
}

/**
 * Theme cards. A light or dark picture sets that theme for that mode; the name of a paired card sets both. One tab stop, arrows move.
 * `onPreview` follows the pointer and the focus (null: back to the saved look).
 */
export function ThemeCards({ cards, settings, label, compact, onPick, onPickBoth, onPreview, actions }: {
  cards: ThemeCard[]
  settings: Pair
  label: string
  compact?: boolean
  onPick: (def: ThemeDef) => void
  onPickBoth: (light: ThemeDef, dark: ThemeDef) => void
  onPreview?: (id: string | null) => void
  actions?: (card: ThemeCard) => ReactNode
}) {
  const used = inUse(settings)
  const [at, setAt] = useState<string | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const previewed = useRef<string | null>(null)
  const preview = (id: string | null): void => { if (onPreview && previewed.current !== id) { previewed.current = id; onPreview(id) } }
  const keys = cards.flatMap((c) => (['light', 'dark'] as const).flatMap((b) => (c[b] ? [c[b]!.id] : [])))
  // The tab stop: where the keyboard was, else the theme showing now, else the first.
  const painted = themeMode(settings.theme) === 'light' ? used.light : used.dark
  const stop = [at, painted, used.light, used.dark].find((k) => k && keys.includes(k)) ?? keys[0]
  const pick = (def: ThemeDef) => (
    <Button
      key={def.id}
      variant="ghost"
      className="theme-half"
      data-pick={def.id}
      data-base={def.base}
      tabIndex={stop === def.id ? 0 : -1}
      aria-pressed={used[def.base] === def.id}
      aria-label={def.base === 'light' ? t('Use {v0} for light mode', { v0: def.label }) : t('Use {v0} for dark mode', { v0: def.label })}
      onClick={() => onPick(def)}
      onFocus={() => { setAt(def.id); preview(def.id) }}
      // A move, not an enter: a list that scrolls under a still pointer must not take the preview from the keyboard.
      onPointerMove={() => preview(def.id)}
    >
      <Wire def={def} />
      <span className="theme-mode">
        {used[def.base] === def.id && <Icon name="check" size={10} />}
        {def.base === 'light' ? t('Light') : t('Dark')}
      </span>
    </Button>
  )
  return (
    <div
      ref={root}
      className={compact ? 'theme-cards compact' : 'theme-cards'}
      role="group"
      aria-label={label}
      onKeyDown={gridKey}
      onPointerLeave={() => preview(null)}
      onBlur={(e) => { if (!root.current?.contains(e.relatedTarget)) preview(null) }}
    >
      {cards.map((c) => {
        const both = c.light && c.dark ? { light: c.light, dark: c.dark } : null
        const on = [c.light && used.light === c.light.id, c.dark && used.dark === c.dark.id].some(Boolean)
        return (
          <div key={c.key} className={on ? 'theme-card on' : 'theme-card'} data-theme-card={c.key}>
            <div className="theme-halves">
              {c.light && pick(c.light)}
              {c.dark && pick(c.dark)}
            </div>
            <div className="theme-foot">
              {both
                ? <Button variant="ghost" className="theme-name" tabIndex={-1} aria-label={t('Use {v0} for light and dark', { v0: c.name })} onClick={() => onPickBoth(both.light, both.dark)}>{c.name}</Button>
                : <span className="theme-name">{c.name}</span>}
              {c.note && !compact && <span className="theme-note">{c.note}</span>}
              {actions && <span className="theme-actions">{actions(c)}</span>}
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** System, Light or Dark, each shown with the themes it would use. */
export function ModeSwitch({ settings, compact, onChange }: { settings: Pair; compact?: boolean; onChange: (patch: { theme: string }) => void }) {
  const mode = themeMode(settings.theme)
  const used = inUse(settings)
  const modes: { id: ThemeMode; label: string }[] = [{ id: 'system', label: t('System') }, { id: 'light', label: t('Light') }, { id: 'dark', label: t('Dark') }]
  const choose = (m: ThemeMode): void => onChange(modePatch({ ...settings, themeLight: used.light, themeDark: used.dark }, m))
  const key = (e: KeyboardEvent<HTMLDivElement>): void => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (!step) return
    e.preventDefault()
    e.stopPropagation()
    const next = (modes.findIndex((m) => m.id === mode) + step + modes.length) % modes.length
    choose(modes[next]!.id)
    e.currentTarget.querySelectorAll<HTMLElement>('[role=radio]')[next]?.focus()
  }
  return (
    <div className={compact ? 'mode-tiles compact' : 'mode-tiles'} role="radiogroup" aria-label={t('Mode')} onKeyDown={key}>
      {modes.map((m) => (
        <Button key={m.id} variant="ghost" role="radio" className="mode-tile" aria-checked={mode === m.id} tabIndex={mode === m.id ? 0 : -1} onClick={() => choose(m.id)}>
          <span className={m.id === 'system' ? 'mode-wire split' : 'mode-wire'} aria-hidden>
            {m.id !== 'dark' && <Wire def={themeById(used.light)} />}
            {m.id !== 'light' && <Wire def={themeById(used.dark)} />}
          </span>
          <span>{m.label}</span>
        </Button>
      ))}
    </div>
  )
}
