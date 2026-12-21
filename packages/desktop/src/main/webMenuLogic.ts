import { t } from '../shared/i18n'
/** The right-click menu of a Browser tab page (owner or Bot), as plain descriptors. Pure: no electron imports, so tests load it directly. */
export interface MenuParams {
  linkURL?: string; srcURL?: string; mediaType?: string; selectionText?: string
  isEditable?: boolean; mediaFlags?: { isLooping?: boolean; isControlsVisible?: boolean; canToggleControls?: boolean; canShowPictureInPicture?: boolean }; misspelledWord?: string; dictionarySuggestions?: string[]
  editFlags?: { canUndo?: boolean; canRedo?: boolean; canCut?: boolean; canCopy?: boolean; canPaste?: boolean; canSelectAll?: boolean }
}
/** `role` is an Electron menu role (a system submenu: Services, Share, Substitutions, Speech); `share` is the text or address a Share role offers. */
export interface MenuItem { id: string; label?: string; enabled?: boolean; checked?: boolean; separator?: true; submenu?: MenuItem[]; role?: string; share?: string }
/** Ids the installer maps to actions: open-link, copy-link, open-image, copy-image, copy-image-url, copy, search, spell:<n>, undo, redo, cut, paste, paste-plain, select-all, back, forward, reload, print, inspect, save-link, save-image, save-media, copy-media-url, open-media, loop, controls, pip, go-url, save-page, add-dict, open-link-window, open-link-private, open-link-as:<profile>, copy-email, copy-highlight, lens, translate, translate-sel, view-source, spell-toggle, lang:<code>, dir:<ltr|rtl|auto>, emoji. */
export const SEP: MenuItem = { id: 'sep', separator: true }

/** A selection that is one web address (Chrome's "Go to <url>"): http(s) only, no spaces. */
export const selectionUrl = (sel: string): string | undefined => (/^https?:\/\/[^\s/$.?#][^\s]*$/i.test(sel) ? sel : undefined)
const clip = (s: string): string => (s.length > 30 ? s.slice(0, 30) + '…' : s)

/** Chrome's "Copy link to highlight": the page URL with a #:~:text= fragment for the selection (long selections as start,end). */
export function highlightUrl(page: string, sel: string): string | undefined {
  const t = sel.replace(/\s+/g, ' ').trim()
  if (!t || !/^https?:/i.test(page)) return undefined
  const enc = (x: string) => encodeURIComponent(x).replace(/-/g, '%2D')
  const w = t.split(' '), frag = t.length > 300 && w.length > 6 ? `${enc(w.slice(0, 3).join(' '))},${enc(w.slice(-3).join(' '))}` : enc(t)
  return `${page.split('#')[0]}#:~:text=${frag}`
}
/** macOS system items for a selection (NSTextView menu, HIG 6.3): Look Up through the dictionary panel, Services and Share as system submenus. */
export const lookUp = (sel: string): MenuItem => ({ id: 'lookup', label: `Look Up “${clip(sel)}”` })
export const SERVICES: MenuItem = { id: 'services', role: 'services', label: 'Services' }
export const shareOf = (text: string): MenuItem => ({ id: 'share', role: 'shareMenu', label: 'Share', share: text })
/** decodeURIComponent that never throws: text with a bad escape (a page chooses it) stays as it is. */
export const safeDecode = (s: string): string => { try { return decodeURIComponent(s) } catch { return s } }
/** The address of a mailto: link, or undefined. */
export const mailOf = (u: string): string | undefined => (/^mailto:/i.test(u) ? safeDecode(u.slice(7).split('?')[0]!) : undefined)

const isWeb = (u: string | undefined): u is string => !!u && /^https?:\/\//i.test(u)

/** Chrome's order, only the groups that apply: link, image, selection, editable, page; Inspect always last. A Bot's tab has no "open in new tab" or search (the owner's tabs only). */
export function webMenuItems(p: MenuParams, o: { bot: boolean; canGoBack: boolean; canGoForward: boolean; /** Chrome's "Open link in incognito window" and "Open link as <profile>": `incognito` offers the Private window, `profiles` the other profiles (never offered from a Private tab). */ incognito?: boolean; profiles?: { id: string; name: string }[]; spell?: { enabled: boolean; active: string[]; available: string[] }; emoji?: boolean; /** macOS: Look Up, Services and Share on a selection. */ mac?: boolean }): MenuItem[] {
  const f = p.editFlags ?? {}
  const sel = (p.selectionText ?? '').trim()
  const groups: MenuItem[][] = []
  if (p.linkURL) groups.push([...(!o.bot && isWeb(p.linkURL) ? [{ id: 'open-link', label: t('Open link in new tab') }] : []), ...(!o.bot && isWeb(p.linkURL) ? [{ id: 'open-link-window', label: t('Open link in new window') }, ...(o.incognito ? [{ id: 'open-link-private', label: t('Open link in incognito window') }] : []), ...(o.incognito ? (o.profiles ?? []).map((q) => ({ id: `open-link-as:${q.id}`, label: t('Open link as {name}', { name: q.name }) })) : []), { id: 'save-link', label: t('Save link as…') }] : []), { id: 'copy-link', label: t('Copy link address') }, ...(!o.bot && o.mac && isWeb(p.linkURL) ? [shareOf(p.linkURL)] : []), ...(mailOf(p.linkURL) ? [{ id: 'copy-email', label: t('Copy email address') }] : [])])
  if (p.mediaType === 'image' && p.srcURL) groups.push([...(!o.bot && isWeb(p.srcURL) ? [{ id: 'open-image', label: t('Open image in new tab') }] : []), ...(!o.bot && isWeb(p.srcURL) ? [{ id: 'save-image', label: t('Save image as…') }] : []), { id: 'copy-image', label: t('Copy image') }, { id: 'copy-image-url', label: t('Copy image address') }, ...(!o.bot && isWeb(p.srcURL) ? [{ id: 'lens', label: t('Search image with Google Lens') }] : [])])
  if ((p.mediaType === 'video' || p.mediaType === 'audio') && isWeb(p.srcURL)) {
    const v = p.mediaType === 'video', m = p.mediaFlags ?? {}
    groups.push([
      { id: 'loop', label: t('Loop'), checked: !!m.isLooping },
      ...(v && m.canToggleControls ? [{ id: 'controls', label: t('Show controls'), checked: !!m.isControlsVisible }] : []),
      ...(v && m.canShowPictureInPicture ? [{ id: 'pip', label: t('Picture in picture') }] : []),
      ...(!o.bot ? [{ id: 'save-media', label: v ? t('Save video as…') : t('Save audio as…') }] : []), { id: 'copy-media-url', label: v ? t('Copy video address') : t('Copy audio address') },
      ...(!o.bot ? [{ id: 'open-media', label: v ? t('Open video in new tab') : t('Open audio in new tab') }] : []),
    ])
  }
  if (sel) {
    const go = selectionUrl(sel)
    const g: MenuItem[] = [...(p.isEditable ? [] : [{ id: 'copy', label: t('Copy') }]), ...(!o.bot ? [{ id: 'search', label: t('Search the web for “{text}”', { text: clip(sel) }) }, ...(go ? [{ id: 'go-url', label: t('Go to {text}', { text: clip(go) }) }] : []), { id: 'translate-sel', label: t('Translate selection') }, ...(o.mac ? [lookUp(sel), SERVICES, shareOf(sel)] : [])] : []), ...(p.isEditable ? [] : [...(!o.bot ? [{ id: 'copy-highlight', label: t('Copy link to highlight') }] : []), { id: 'print', label: t('Print…') }])]
    if (g.length) groups.push(g)
  }
  if (p.isEditable) {
    const spell: MenuItem[] = p.misspelledWord ? ((p.dictionarySuggestions ?? []).slice(0, 5).map((s, i) => ({ id: `spell:${i}`, label: s })) as MenuItem[]) : []
    if (p.misspelledWord && !spell.length) spell.push({ id: 'no-spell', label: t('No spelling suggestions'), enabled: false })
    if (p.misspelledWord) spell.push({ id: 'add-dict', label: t('Add to dictionary') })
    if (spell.length) groups.push(spell)
    groups.push([
      { id: 'undo', label: t('Undo'), enabled: !!f.canUndo }, { id: 'redo', label: t('Redo'), enabled: !!f.canRedo }, SEP,
      { id: 'cut', label: t('Cut'), enabled: !!f.canCut }, { id: 'copy', label: t('Copy'), enabled: !!f.canCopy }, { id: 'paste', label: t('Paste'), enabled: !!f.canPaste },
      { id: 'paste-plain', label: t('Paste and match style'), enabled: !!f.canPaste }, { id: 'select-all', label: t('Select all'), enabled: f.canSelectAll !== false },
    ])
    if (!o.bot) {
      const sp = o.spell
      const langs = (sp?.available ?? []).map((c): MenuItem => ({ id: `lang:${c}`, label: c, checked: sp!.active.includes(c) }))
      groups.push([
        ...(sp ? [{ id: 'spell-toggle', label: t('Check spelling while typing'), checked: sp.enabled }, ...(langs.length ? [{ id: 'spell-langs', label: t('Spelling languages'), submenu: langs }] : [])] : []),
        { id: 'dir', label: t('Writing direction'), submenu: [{ id: 'dir:auto', label: t('Default') }, { id: 'dir:ltr', label: t('Left to right') }, { id: 'dir:rtl', label: t('Right to left') }] },
        ...(o.emoji ? [{ id: 'emoji', label: t('Emoji') }] : []),
      ])
    }
  }
  if (!groups.length) groups.push([{ id: 'back', label: t('Back'), enabled: o.canGoBack }, { id: 'forward', label: t('Forward'), enabled: o.canGoForward }, { id: 'reload', label: t('Reload') }, SEP, ...(!o.bot ? [{ id: 'save-page', label: t('Save page as…') }] : []), { id: 'print', label: t('Print…') }, ...(!o.bot ? [{ id: 'translate', label: t('Translate page') }, SEP, { id: 'view-source', label: t('View page source') }] : [])])
  groups.push([{ id: 'inspect', label: t('Inspect') }])
  return groups.flatMap((g, i) => (i ? [SEP, ...g] : g))
}

/** ⌥⌘I (mac) or Ctrl+Shift+I toggles the page's DevTools. */
export const isDevToolsKey = (i: { type: string; code: string; meta: boolean; control: boolean; alt: boolean; shift: boolean }, mac: boolean): boolean =>
  i.type === 'keyDown' && i.code === 'KeyI' && (mac ? i.meta && i.alt && !i.control : i.control && i.shift && !i.alt)

/** ⌘P (Ctrl+P): print the page. */
export const isPrintKey = (i: { type: string; code: string; meta: boolean; control: boolean; alt: boolean; shift: boolean }, mac: boolean): boolean =>
  i.type === 'keyDown' && i.code === 'KeyP' && !i.alt && !i.shift && (mac ? i.meta && !i.control : i.control && !i.meta)

export type DevKey = 'toggle' | 'console' | 'source' | 'inspect'
/** What the app menu and the three-dot menu can ask of one owner tab, beyond the keys: Save Page As and Save as PDF. */
export type WebDev = DevKey | 'save-page' | 'save-pdf'
export const WEB_DEV: readonly WebDev[] = ['toggle', 'console', 'source', 'inspect', 'save-page', 'save-pdf']
/** A page title as a file name. */
export const fileNameOf = (title: string, ext: string): string => `${(title.trim() || 'page').replace(/[\\/:*?"<>|]/g, '_').slice(0, 120)}.${ext}`
/** Chrome's developer chords: F12 / ⌥⌘I (Ctrl+Shift+I) toggle DevTools, ⌥⌘J (Ctrl+Shift+J) the console, ⌥⌘U (Ctrl+U) view source, ⌥⌘C (mac) the element picker. */
export const devKeyAction = (i: { type: string; code: string; key?: string; meta: boolean; control: boolean; alt: boolean; shift: boolean }, mac: boolean): DevKey | null => {
  if (i.type !== 'keyDown') return null
  if (i.code === 'F12' && !i.meta && !i.control && !i.alt && !i.shift) return 'toggle'
  if (isDevToolsKey(i, mac)) return 'toggle'
  if (i.code === 'KeyJ' && (mac ? i.meta && i.alt && !i.control : i.control && i.shift && !i.alt)) return 'console'
  if (i.code === 'KeyC' && mac && i.meta && i.alt && !i.control && !i.shift) return 'inspect' // Chrome's element picker; Ctrl+Shift+C stays the coding chord
  if (i.code === 'KeyU' && (mac ? i.meta && i.alt && !i.control : i.control && !i.shift && !i.alt)) return 'source'
  return null
}

const LABELS: Record<string, string> = { 'paste-plain': 'Paste and Match Style', 'select-all': 'Select All', 'add-dict': 'Learn Spelling', 'copy-link': 'Copy Link', 'copy-email': 'Copy Email Address', 'copy-image': 'Copy Image', 'copy-image-url': 'Copy Image Address', 'save-image': 'Save Image As…' }
/**
 * The menu of the app's own windows (composer, Settings fields, chat text), shaped like NSTextView's (Messages, Notes; HIG 6.3), in Title Case: spelling suggestions and Learn Spelling,
 * Look Up, Cut, Copy, Paste, Paste and Match Style, Select All, Spelling, Substitutions, Speech, Services, Share. Links and images keep their own group. Nothing on blank space.
 */
/** Transformations > Make Upper Case, Make Lower Case, Capitalize, for a selection in an editable field (inserted with webContents.insertText, which undoes as one step: NM-C spike). */
export const transformText = (kind: 'upper' | 'lower' | 'capitalize', s: string): string => (kind === 'upper' ? s.toUpperCase() : kind === 'lower' ? s.toLowerCase() : s.toLowerCase().replace(/(^|[^\p{L}\p{N}'’])(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase()))
/** Chromium reports at most this much selected text to a context menu, so a longer one gets no Transformations. */
const SELECTION_MAX = 1000

export function appTextItems(p: MenuParams, o: { spellEnabled: boolean }): MenuItem[] {
  const sel = (p.selectionText ?? '').trim(), f = p.editFlags ?? {}
  const rest = webMenuItems({ ...p, selectionText: '', isEditable: false }, { bot: true, canGoBack: false, canGoForward: false }).filter((i) => !['inspect', 'print', 'save-page', 'back', 'forward', 'reload', 'view-source', 'translate'].includes(i.id) && i.id !== 'sep').map((i) => ({ ...i, ...(LABELS[i.id] ? { label: LABELS[i.id] } : {}) }))
  const groups: MenuItem[][] = []
  if (rest.length && (p.linkURL || p.mediaType === 'image')) groups.push(rest)
  if (p.isEditable) {
    const spell: MenuItem[] = p.misspelledWord ? [...(p.dictionarySuggestions ?? []).slice(0, 5).map((s, i) => ({ id: `spell:${i}`, label: s })), { id: 'add-dict', label: 'Learn Spelling' }] : []
    if (spell.length) groups.push(spell)
  }
  if (sel) groups.push([lookUp(sel)])
  if (p.isEditable) {
    groups.push([{ id: 'cut', label: 'Cut', enabled: !!f.canCut }, { id: 'copy', label: 'Copy', enabled: !!f.canCopy }, { id: 'paste', label: 'Paste', enabled: !!f.canPaste }, { id: 'paste-plain', label: 'Paste and Match Style', enabled: !!f.canPaste }, { id: 'select-all', label: 'Select All', enabled: f.canSelectAll !== false }])
    groups.push([
      { id: 'spelling', label: 'Spelling', submenu: [{ id: 'spell-toggle', label: 'Check Spelling While Typing', checked: o.spellEnabled }] },
      { id: 'substitutions', label: 'Substitutions', submenu: ['showSubstitutions', 'sep', 'toggleSmartQuotes', 'toggleSmartDashes', 'toggleTextReplacement'].map((r): MenuItem => (r === 'sep' ? SEP : { id: r, role: r })) },
      ...(sel && sel.length < SELECTION_MAX ? [{ id: 'transformations', label: 'Transformations', submenu: [{ id: 'tx:upper', label: 'Make Upper Case' }, { id: 'tx:lower', label: 'Make Lower Case' }, { id: 'tx:capitalize', label: 'Capitalize' }] }] : []),
      { id: 'speech', label: 'Speech', submenu: ['startSpeaking', 'stopSpeaking'].map((r): MenuItem => ({ id: r, role: r })) },
    ])
  } else if (sel) groups.push([{ id: 'copy', label: 'Copy' }])
  if (p.isEditable || sel) groups.push([SERVICES, ...(sel ? [shareOf(sel)] : [])])
  return groups.flatMap((g, i) => (i ? [SEP, ...g] : g))
}
