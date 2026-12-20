import type { BotFile } from '@boathouse/protocol'
import { useEffect, useMemo, useState } from 'react'
import { api, errText } from '../../../api'
import { isImageName } from '../../../lib/embeds'
import { Button, Dialog, Skeleton } from '../../../ui'
import type { Embeds } from '../../../components/MdEmbed'
import { t } from '../../../../../shared/i18n'

type Row = { id: string; name: string; path: string }

/** The owner's image files, filtered as you type. Picking one hands back its library path. */
export function ImagePicker({ embeds, onPick, onClose }: { embeds?: Embeds; onPick(path: string, name: string): void; onClose(): void }) {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [q, setQ] = useState('')
  useEffect(() => {
    if (!embeds?.agentId) { setRows([]); return }
    api.fileTree(embeds.agentId, embeds.ownerKind).then((t) => setRows(t.files.filter((f: Pick<BotFile, 'kind' | 'name' | 'path' | 'id'>) => f.kind === 'image' || isImageName(f.name)).map((f) => ({ id: f.id, name: f.name, path: f.path ?? f.name }))), (e) => { setErr(errText(e)); setRows([]) })
  }, [embeds?.agentId, embeds?.ownerKind])
  const shown = useMemo(() => (rows ?? []).filter((r) => r.path.toLowerCase().includes(q.trim().toLowerCase())), [rows, q])
  return (
    <Dialog title={t('Image from Library')} size="sm" onClose={onClose} footer={<Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button>}>
      <input className="input ip-pick-q" aria-label={t('Filter images')} placeholder={t('Filter images')} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      {err && <div className="error-text" role="alert">{err}</div>}
      {rows === null ? <Skeleton lines={3} /> : shown.length === 0 ? <p className="hint">{rows.length ? t('No image matches.') : t('No image files in the Library yet. Use Upload image.')}</p> : (
        <ul className="list ip-pick">
          {shown.map((r) => <li key={r.id}><Button variant="ghost" size="sm" className="truncate" onClick={() => onPick(r.path, r.name)}>{r.path}</Button></li>)}
        </ul>
      )}
    </Dialog>
  )
}
