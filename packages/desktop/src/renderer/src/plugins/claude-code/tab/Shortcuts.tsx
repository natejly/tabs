import { useRef, type RefObject } from 'react'
import { Button, Popover, Tip } from '../../../ui'
import { CARD_KEYS, CODE_KEYS, type CodeKey } from './keys'

/** The tab's "Keyboard shortcuts" popover. `have` lists the keys whose view or action exists in this build (Files appears once its view is registered). */
/** `anchor` (narrow header): the button lives in the overflow menu, so the dialog hangs off that instead and no button renders here. */
export function ShortcutsHelp({ open, setOpen, mac, have, anchor }: { open: boolean; setOpen(v: boolean): void; mac: boolean; have: (id: CodeKey) => boolean; anchor?: RefObject<HTMLElement> }) {
  const own = useRef<HTMLButtonElement>(null)
  const btn = anchor ?? own
  return (
    <>
      {!anchor && <Tip label="Keyboard shortcuts"><Button ref={own} size="sm" variant={open ? 'secondary' : 'ghost'} icon="key" aria-label="Keyboard shortcuts" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)} /></Tip>}
      {open && (
        <Popover anchor={btn} onClose={() => { setOpen(false); setTimeout(() => btn.current?.focus(), 0) }} side="bottom" align="end" role="dialog" label="Keyboard shortcuts" className="ct-keys">
          <h4 className="ct-keys-h">Keyboard shortcuts</h4>
          <dl className="ct-keys-l" data-testid="ct-keys">
            {CODE_KEYS.filter((k) => have(k.id)).map((k) => <div key={k.id}><dt>{k.label}</dt><dd><kbd>{k.keys(mac)}</kbd></dd></div>)}
            {CARD_KEYS(mac).map((k) => <div key={k.keys}><dt>{k.label}</dt><dd><kbd>{k.keys}</kbd></dd></div>)}
            <div><dt>Next or previous item on the Stage</dt><dd><kbd>{mac ? '⌘[' : 'Ctrl+['}</kbd> <kbd>{mac ? '⌘]' : 'Ctrl+]'}</kbd></dd></div>
          </dl>
        </Popover>
      )}
    </>
  )
}
