import { useState } from 'react'
import { Button, Tabs, Checkbox, Combobox, ContextMenu, Dialog, Menu, MenuTrigger, Popover, PopoverTrigger, RadioGroup, SegmentedControl, Select, Switch, Tooltip } from '../ui/index'
import type { MenuEntry } from '../ui/index'
import { askConfirm, ConfirmHost } from '../ui'
import { useRef } from 'react'
import { showError, showToast, ToastLayer } from '../lib/toast'

const MODELS = ['Balanced', 'Fast', 'Deep']
const ZONES = ['Berlin', 'Lisbon', 'London', 'Madrid', 'New York', 'Oslo', 'Paris', 'Rome', 'Tokyo', 'Vienna']

/** `#primitives` dev gallery: every shared primitive mounted for the e2e spec and the screenshots. Reached only by hash. */
const LONG_NOTE = "Moved 12 files to Trash. Restore them from Trash within 30 days; after that they are deleted for good and can't be recovered."
const LONG_ERR = "Couldn't reach the model provider after 3 retries: 529 overloaded_error (request req_011CV8). Check your connection, or pick another model in Settings > Models."
export function PrimitivesGallery() {
  const [seg, setSeg] = useState('chat')
  const [model, setModel] = useState('Balanced')
  const [zone, setZone] = useState('Lisbon')
  const [all, setAll] = useState(false)
  const [sw, setSw] = useState(true)
  const [radio, setRadio] = useState('auto')
  const [dlg, setDlg] = useState<null | 'sm' | 'md' | 'lg'>(null)
  const [bare, setBare] = useState(false)
  const [tab, setTab] = useState('one')
  const [grp, setGrp] = useState('b1')
  const [menu, setMenu] = useState(false)
  const [pt, setPt] = useState<{ x: number; y: number } | null>(null)
  const [pop, setPop] = useState(false)
  const [last, setLast] = useState('')
  const menuBtn = useRef<HTMLButtonElement>(null)
  const popBtn = useRef<HTMLButtonElement>(null)
  const items: MenuEntry[] = [
    { label: 'Rename', icon: 'edit', shortcut: '⌘R', onSelect: () => setLast('Rename') },
    { label: 'Duplicate', icon: 'copy', onSelect: () => setLast('Duplicate') },
    { label: 'Move to', icon: 'folder', sub: [{ label: 'Pebble', onSelect: () => setLast('Pebble') }, { label: 'Kite', onSelect: () => setLast('Kite') }] },
    { label: 'Pinned', icon: 'pin', checked: true, keepOpen: true, onSelect: () => setLast('Pinned') },
    { label: 'Export', disabled: true, onSelect: () => {} },
    'sep',
    { label: 'Delete', icon: 'trash', danger: true, onSelect: () => setLast('Delete') },
  ]
  return (
    <div id="prim" style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 24, height: '100vh', overflowY: 'auto', background: 'var(--bg)', color: 'var(--text)' }}>
      <section data-testid="p-glass" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', padding: 16, background: 'var(--glass-rail-bg)', borderRadius: 12 }}>
        {/* Liquid Glass primitives (ui/glass.css): inert until html.glass is on; the markup is the same either way */}
        <div className="g-capsule" style={{ display: 'flex', alignItems: 'center', width: 200 }}><input placeholder="Search" aria-label="Glass capsule" /></div>
        <button type="button" className="g-round" aria-label="Glass round">+</button>
        <button type="button" className="g-round lg" aria-label="Glass round large">+</button>
        <button type="button" className="g-round accent" aria-label="Glass round accent">+</button>
        <div className="g-bar" style={{ width: 220 }}>Glass bar</div>
        <div className="g-panel" style={{ padding: 12 }}>Glass panel</div>
        <div className="g-surface" style={{ padding: 12 }}>Glass surface</div>
      </section>
      <section data-testid="p-buttons" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <Button variant="primary" icon="check">Approve</Button>
        <Button>Export</Button>
        <Button variant="ghost">Not now</Button>
        <Button variant="danger">Delete</Button>
        <Button variant="primary" size="sm">Approve</Button>
        <Button size="sm">Export</Button>
        <Button loading>Saving</Button>
        <Button disabled>Disabled</Button>
        <Button variant="ghost" icon="edit" aria-label="Rename" tip="Rename" shortcut="⌘R" data-testid="p-icon-btn" />
        <Button variant="ghost" size="sm" icon="x" aria-label="Close" />
      </section>
      <section style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <Button ref={menuBtn} data-testid="p-menu-btn" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>Open menu</Button>
        {menu && <Menu anchor={menuBtn} items={items} label="Actions" onClose={() => setMenu(false)} />}
        <MenuTrigger label="More" items={items}>{(p) => <Button {...p} variant="ghost" icon="plus" aria-label="More" data-testid="p-menutrigger" />}</MenuTrigger>
        <div data-testid="p-ctx-area" onContextMenu={(e) => { e.preventDefault(); setPt({ x: e.clientX, y: e.clientY }) }} style={{ width: 240, height: 56, border: '1px dashed var(--border-strong)', borderRadius: 12, display: 'grid', placeItems: 'center' }}>Right-click here</div>
        {pt && <ContextMenu x={pt.x} y={pt.y} items={items} onClose={() => setPt(null)} />}
        <span data-testid="p-last">{last}</span>
        <Button ref={popBtn} data-testid="p-pop-btn" onClick={() => setPop((v) => !v)}>Popover</Button>
        <PopoverTrigger label="History" content={(close) => <Button size="sm" onClick={close}>Close history</Button>}>{(p) => <Button {...p} data-testid="p-poptrigger" variant="ghost">History</Button>}</PopoverTrigger>
        {pop && <Popover anchor={popBtn} onClose={() => setPop(false)} label="Filters"><div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}><Checkbox checked={all} onChange={setAll} label="Show archived" /><Button size="sm" onClick={() => setPop(false)}>Done</Button></div></Popover>}
      </section>
      <section style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
        <SegmentedControl label="View" value={seg} onChange={setSeg} options={[{ value: 'chat', label: 'Chat', icon: 'chat' }, { value: 'plan', label: 'Plan', icon: 'tasks' }, { value: 'files', label: 'Files', icon: 'file' }, { value: 'lib', label: 'Library', icon: 'library', disabled: true }]} />
        <div style={{ width: 120 }}><SegmentedControl label="View narrow" icons="auto" value={seg} onChange={setSeg} options={[{ value: 'chat', label: 'Chat', icon: 'chat' }, { value: 'plan', label: 'Plan', icon: 'tasks' }, { value: 'files', label: 'Files', icon: 'file' }]} /></div>
        <span data-testid="p-seg">{seg}</span>
        <div style={{ width: 200 }}><Select label="Model" value={model} options={MODELS} onChange={setModel} /></div>
        <div style={{ width: 200 }}><Combobox label="Timezone" value={zone} options={ZONES} onChange={setZone} /></div>
        <div style={{ width: 200 }}><Combobox label="Stored" value="gpt-4o-old" options={ZONES} onChange={setZone} /></div>
        <span data-testid="p-pick">{model}|{zone}</span>
      </section>
      <section style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
        <Tabs label="Gallery tabs" value={tab} onChange={setTab} panelId="p-panel" tabs={[{ value: 'one', label: 'One' }, { value: 'two', label: 'Two' }, { value: 'three', label: 'Three', disabled: true }, { value: 'four', label: 'Four' }]} />
        <span id="p-panel" role="tabpanel" data-testid="p-tab">{tab}</span>
        <div style={{ width: 200 }}><Select label="Grouped" value={grp} onChange={setGrp} options={[{ value: 'b1', label: 'Pebble', group: 'Bots' }, { value: 'b2', label: 'Kite', group: 'Bots' }, { value: 'c1', label: 'Rowers', group: 'Crews' }]} /></div>
      </section>
      <section style={{ display: 'flex', gap: 24, alignItems: 'center' }}>
        <Checkbox checked={all} indeterminate={!all && sw} onChange={setAll} label="Select all" />
        <Switch checked={sw} onChange={setSw} label="Notifications" showLabel />
        <RadioGroup label="Sync" value={radio} onChange={setRadio} options={[{ value: 'auto', label: 'Automatic' }, { value: 'manual', label: 'Manual' }]} />
      </section>
      <section style={{ display: 'flex', gap: 8 }}>
        {(['sm', 'md', 'lg'] as const).map((s) => <Button key={s} data-testid={`p-dlg-${s}`} onClick={() => setDlg(s)}>Dialog {s}</Button>)}
        <Button data-testid="p-confirm-danger" onClick={() => void askConfirm({ title: 'Delete this chat?', body: 'This cannot be undone.', confirmLabel: 'Delete', danger: true }).then((ok) => setLast(ok ? 'confirmed' : 'cancelled'))}>Confirm danger</Button>
        <Button data-testid="p-confirm" onClick={() => void askConfirm({ title: 'Send this reply?', confirmLabel: 'Send' }).then((ok) => setLast(ok ? 'confirmed' : 'cancelled'))}>Confirm</Button>
        <Button data-testid="p-dlg-bare" onClick={() => setBare(true)}>Dialog bare</Button>
        <Button data-testid="p-toast" onClick={() => showToast('Chat archived', { undo: { label: 'Undo', run: () => setLast('Undo') } })}>Toast</Button>
        <Button data-testid="p-toast-err" onClick={() => showError('Could not send')}>Error toast</Button>
        <Button data-testid="p-toast-long" onClick={() => showToast(LONG_NOTE)}>Long toast</Button>
        <Button data-testid="p-toast-long-err" onClick={() => showError(LONG_ERR)}>Long error</Button>
        <textarea data-testid="p-ta" aria-label="Scratch" rows={1} />
        <Tooltip label="Hover or focus me" shortcut="⌘K"><Button data-testid="p-tip-btn" variant="ghost" icon="info" aria-label="Info" /></Tooltip>
      </section>
      {dlg && (
        <Dialog title="Delete this chat?" size={dlg} onClose={() => setDlg(null)} footer={<><Button variant="ghost" onClick={() => setDlg(null)}>Cancel</Button><Button variant="danger" onClick={() => setDlg(null)}>Delete</Button></>}>
          The chat and its files are removed from this Mac. This cannot be undone.
          <Select label="Inside dialog" value={model} options={MODELS} onChange={setModel} />
        </Dialog>
      )}
      {bare && <Dialog bare label="Command palette" className="palette" scrimClassName="palette-backdrop" onClose={() => setBare(false)}><input aria-label="Search" placeholder="Open anything" /></Dialog>}
      <ConfirmHost />
      <ToastLayer />
    </div>
  )
}
