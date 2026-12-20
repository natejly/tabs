/** The right-click menu of a Browser tab page (owner or Bot), as plain descriptors. Pure: no electron imports, so tests load it directly. */
export interface MenuParams {
  linkURL?: string; srcURL?: string; mediaType?: string; selectionText?: string
  isEditable?: boolean; mediaFlags?: { isLooping?: boolean; isControlsVisible?: boolean; canToggleControls?: boolean; canShowPictureInPicture?: boolean }; misspelledWord?: string; dictionarySuggestions?: string[]
  editFlags?: { canUndo?: boolean; canRedo?: boolean; canCut?: boolean; canCopy?: boolean; canPaste?: boolean; canSelectAll?: boolean }
}
export interface MenuItem { id: string; label?: string; enabled?: boolean; checked?: boolean; separator?: true; submenu?: MenuItem[] }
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
const mailOf = (u: string): string | undefined => (/^mailto:/i.test(u) ? decodeURIComponent(u.slice(7).split('?')[0]!) : undefined)

const isWeb = (u: string | undefined): u is string => !!u && /^https?:\/\//i.test(u)

/** Chrome's order, only the groups that apply: link, image, selection, editable, page; Inspect always last. A Bot's tab has no "open in new tab" or search (the owner's tabs only). */
export function webMenuItems(p: MenuParams, o: { bot: boolean; canGoBack: boolean; canGoForward: boolean; /** Chrome's "Open link in incognito window" and "Open link as <profile>": `incognito` offers the Private window, `profiles` the other profiles (never offered from a Private tab). */ incognito?: boolean; profiles?: { id: string; name: string }[]; spell?: { enabled: boolean; active: string[]; available: string[] }; emoji?: boolean }): MenuItem[] {
  const f = p.editFlags ?? {}
  const sel = (p.selectionText ?? '').trim()
  const groups: MenuItem[][] = []
  if (p.linkURL) groups.push([...(!o.bot && isWeb(p.linkURL) ? [{ id: 'open-link', label: 'Open link in new tab' }] : []), ...(!o.bot && isWeb(p.linkURL) ? [{ id: 'open-link-window', label: 'Open link in new window' }, ...(o.incognito ? [{ id: 'open-link-private', label: 'Open link in incognito window' }] : []), ...(o.incognito ? (o.profiles ?? []).map((q) => ({ id: `open-link-as:${q.id}`, label: `Open link as ${q.name}` })) : []), { id: 'save-link', label: 'Save link as…' }] : []), { id: 'copy-link', label: 'Copy link address' }, ...(mailOf(p.linkURL) ? [{ id: 'copy-email', label: 'Copy email address' }] : [])])
  if (p.mediaType === 'image' && p.srcURL) groups.push([...(!o.bot && isWeb(p.srcURL) ? [{ id: 'open-image', label: 'Open image in new tab' }] : []), ...(!o.bot && isWeb(p.srcURL) ? [{ id: 'save-image', label: 'Save image as…' }] : []), { id: 'copy-image', label: 'Copy image' }, { id: 'copy-image-url', label: 'Copy image address' }, ...(!o.bot && isWeb(p.srcURL) ? [{ id: 'lens', label: 'Search image with Google Lens' }] : [])])
  if ((p.mediaType === 'video' || p.mediaType === 'audio') && isWeb(p.srcURL)) {
    const v = p.mediaType === 'video', m = p.mediaFlags ?? {}, n = v ? 'video' : 'audio'
    groups.push([
      { id: 'loop', label: 'Loop', checked: !!m.isLooping },
      ...(v && m.canToggleControls ? [{ id: 'controls', label: 'Show controls', checked: !!m.isControlsVisible }] : []),
      ...(v && m.canShowPictureInPicture ? [{ id: 'pip', label: 'Picture in picture' }] : []),
      ...(!o.bot ? [{ id: 'save-media', label: `Save ${n} as…` }] : []), { id: 'copy-media-url', label: `Copy ${n} address` },
      ...(!o.bot ? [{ id: 'open-media', label: `Open ${n} in new tab` }] : []),
    ])
  }
  if (sel) {
    const go = selectionUrl(sel)
    const g: MenuItem[] = [...(p.isEditable ? [] : [{ id: 'copy', label: 'Copy' }]), ...(!o.bot ? [{ id: 'search', label: `Search the web for “${clip(sel)}”` }, ...(go ? [{ id: 'go-url', label: `Go to ${clip(go)}` }] : []), { id: 'translate-sel', label: 'Translate selection' }] : []), ...(p.isEditable ? [] : [...(!o.bot ? [{ id: 'copy-highlight', label: 'Copy link to highlight' }] : []), { id: 'print', label: 'Print…' }])]
    if (g.length) groups.push(g)
  }
  if (p.isEditable) {
    const spell: MenuItem[] = p.misspelledWord ? ((p.dictionarySuggestions ?? []).slice(0, 5).map((s, i) => ({ id: `spell:${i}`, label: s })) as MenuItem[]) : []
    if (p.misspelledWord && !spell.length) spell.push({ id: 'no-spell', label: 'No spelling suggestions', enabled: false })
    if (p.misspelledWord) spell.push({ id: 'add-dict', label: 'Add to dictionary' })
    if (spell.length) groups.push(spell)
    groups.push([
      { id: 'undo', label: 'Undo', enabled: !!f.canUndo }, { id: 'redo', label: 'Redo', enabled: !!f.canRedo }, SEP,
      { id: 'cut', label: 'Cut', enabled: !!f.canCut }, { id: 'copy', label: 'Copy', enabled: !!f.canCopy }, { id: 'paste', label: 'Paste', enabled: !!f.canPaste },
      { id: 'paste-plain', label: 'Paste and match style', enabled: !!f.canPaste }, { id: 'select-all', label: 'Select all', enabled: f.canSelectAll !== false },
    ])
    if (!o.bot) {
      const sp = o.spell
      const langs = (sp?.available ?? []).map((c): MenuItem => ({ id: `lang:${c}`, label: c, checked: sp!.active.includes(c) }))
      groups.push([
        ...(sp ? [{ id: 'spell-toggle', label: 'Check spelling while typing', checked: sp.enabled }, ...(langs.length ? [{ id: 'spell-langs', label: 'Spelling languages', submenu: langs }] : [])] : []),
        { id: 'dir', label: 'Writing direction', submenu: [{ id: 'dir:auto', label: 'Default' }, { id: 'dir:ltr', label: 'Left to right' }, { id: 'dir:rtl', label: 'Right to left' }] },
        ...(o.emoji ? [{ id: 'emoji', label: 'Emoji' }] : []),
      ])
    }
  }
  if (!groups.length) groups.push([{ id: 'back', label: 'Back', enabled: o.canGoBack }, { id: 'forward', label: 'Forward', enabled: o.canGoForward }, { id: 'reload', label: 'Reload' }, SEP, ...(!o.bot ? [{ id: 'save-page', label: 'Save page as…' }] : []), { id: 'print', label: 'Print…' }, ...(!o.bot ? [{ id: 'translate', label: 'Translate page' }, SEP, { id: 'view-source', label: 'View page source' }] : [])])
  groups.push([{ id: 'inspect', label: 'Inspect' }])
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
