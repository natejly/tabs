/** The right-click menu of a Browser tab page (owner or Bot), as plain descriptors. Pure: no electron imports, so tests load it directly. */
export interface MenuParams {
  linkURL?: string; srcURL?: string; mediaType?: string; selectionText?: string
  isEditable?: boolean; misspelledWord?: string; dictionarySuggestions?: string[]
  editFlags?: { canUndo?: boolean; canRedo?: boolean; canCut?: boolean; canCopy?: boolean; canPaste?: boolean; canSelectAll?: boolean }
}
export interface MenuItem { id: string; label?: string; enabled?: boolean; separator?: true }
/** Ids the installer maps to actions: open-link, copy-link, open-image, copy-image, copy-image-url, copy, search, spell:<n>, undo, redo, cut, paste, paste-plain, select-all, back, forward, reload, print, inspect. */
export const SEP: MenuItem = { id: 'sep', separator: true }

const isWeb = (u: string | undefined): u is string => !!u && /^https?:\/\//i.test(u)

/** Chrome's order, only the groups that apply: link, image, selection, editable, page; Inspect always last. A Bot's tab has no "open in new tab" or search (the owner's tabs only). */
export function webMenuItems(p: MenuParams, o: { bot: boolean; canGoBack: boolean; canGoForward: boolean }): MenuItem[] {
  const f = p.editFlags ?? {}
  const sel = (p.selectionText ?? '').trim()
  const groups: MenuItem[][] = []
  if (p.linkURL) groups.push([...(!o.bot && isWeb(p.linkURL) ? [{ id: 'open-link', label: 'Open link in new tab' }] : []), { id: 'copy-link', label: 'Copy link address' }])
  if (p.mediaType === 'image' && p.srcURL) groups.push([...(!o.bot && isWeb(p.srcURL) ? [{ id: 'open-image', label: 'Open image in new tab' }] : []), { id: 'copy-image', label: 'Copy image' }, { id: 'copy-image-url', label: 'Copy image address' }])
  if (sel) groups.push([...(p.isEditable ? [] : [{ id: 'copy', label: 'Copy' }]), ...(!o.bot ? [{ id: 'search', label: `Search the web for “${sel.length > 30 ? sel.slice(0, 30) + '…' : sel}”` }] : [])])
  if (p.isEditable) {
    const spell: MenuItem[] = p.misspelledWord ? ((p.dictionarySuggestions ?? []).slice(0, 5).map((s, i) => ({ id: `spell:${i}`, label: s })) as MenuItem[]) : []
    if (p.misspelledWord && !spell.length) spell.push({ id: 'no-spell', label: 'No spelling suggestions', enabled: false })
    if (spell.length) groups.push(spell)
    groups.push([
      { id: 'undo', label: 'Undo', enabled: !!f.canUndo }, { id: 'redo', label: 'Redo', enabled: !!f.canRedo }, SEP,
      { id: 'cut', label: 'Cut', enabled: !!f.canCut }, { id: 'copy', label: 'Copy', enabled: !!f.canCopy }, { id: 'paste', label: 'Paste', enabled: !!f.canPaste },
      { id: 'paste-plain', label: 'Paste and match style', enabled: !!f.canPaste }, { id: 'select-all', label: 'Select all', enabled: f.canSelectAll !== false },
    ])
  }
  if (!groups.length) groups.push([{ id: 'back', label: 'Back', enabled: o.canGoBack }, { id: 'forward', label: 'Forward', enabled: o.canGoForward }, { id: 'reload', label: 'Reload' }, SEP, { id: 'print', label: 'Print…' }])
  groups.push([{ id: 'inspect', label: 'Inspect' }])
  return groups.flatMap((g, i) => (i ? [SEP, ...g] : g))
}

/** ⌥⌘I (mac) or Ctrl+Shift+I toggles the page's DevTools. */
export const isDevToolsKey = (i: { type: string; code: string; meta: boolean; control: boolean; alt: boolean; shift: boolean }, mac: boolean): boolean =>
  i.type === 'keyDown' && i.code === 'KeyI' && (mac ? i.meta && i.alt && !i.control : i.control && i.shift && !i.alt)
