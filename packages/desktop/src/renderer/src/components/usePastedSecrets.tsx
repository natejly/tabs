import { useRef, useState, type ClipboardEvent, type ReactNode } from 'react'
import { api, errText } from '../api'
import { detectSecrets, offerPastedKey, typedKeys, uniqueName } from '../lib/secretPaste'
import { askConfirm } from '../ui'
import { PastedSecretChips, type PendingSecret } from './PastedSecretChips'
import { t } from '../../../shared/i18n'

/** Pasted API keys held out of a composer's text as chips until secured (saved to the vault, reference inserted), pasted as is, or removed. Shared by the Bot and coding composers. */
export function usePastedSecrets({ enabled, addToText, onError }: { enabled: boolean; addToText: (t: string) => void; onError: (m: string) => void }): {
  pending: boolean; chips: ReactNode
  /** Call from onPaste with ⌘/Ctrl+Shift+V state; true when the paste was taken. */
  paste: (e: ClipboardEvent, inline: boolean) => boolean
  /** Before sending: true when the text holds a typed key and the owner is being asked; `resume` re-runs the send once they agree. */
  vet: (text: string, resume: () => void) => boolean
} {
  const [secrets, setSecrets] = useState<PendingSecret[]>([])
  const nextId = useRef(0)
  const asIs = useRef(new Set<string>()) // keys the owner chose to send as text
  const patch = (id: number, p: Partial<PendingSecret>) => setSecrets((l) => l.map((s) => (s.id === id ? { ...s, ...p } : s)))
  const drop = (id: number) => setSecrets((l) => l.filter((x) => x.id !== id))
  const secure = async (ids: number[]) => {
    const taken = new Set((await api.vault().catch(() => [])).map((r) => r.name))
    for (const id of ids) {
      const s = secrets.find((x) => x.id === id); if (!s) continue
      const name = uniqueName(s.name, taken); taken.add(name)
      patch(id, { busy: true })
      try {
        await api.saveSecret({ name, kind: 'api_key', value: s.value, tools: [], sites: [], note: 'Pasted into the composer', useWithoutAsking: false, touchid: false })
        addToText(`{{vault:${name}}}`); drop(id)
      } catch (e) { patch(id, { busy: false }); onError(errText(e)) }
    }
  }
  const raw = async (id: number) => {
    const s = secrets.find((x) => x.id === id)
    if (!s || !await askConfirm({ title: t('Paste the key as text?'), body: 'The key goes to the model and stays in the chat history. Securing it keeps the value out of both.', confirmLabel: t('Paste as is'), danger: true })) return
    asIs.current.add(s.value); addToText(s.value); drop(id)
  }
  const paste = (e: ClipboardEvent, inline: boolean) => {
    if (!enabled || inline) return false
    const found = detectSecrets(e.clipboardData.getData('text/plain'))
    if (!found.length) return false
    e.preventDefault()
    if (found.length === 1 && offerPastedKey(found[0]!.value)) return true // an open secret request takes a lone key
    setSecrets((l) => [...l, ...found.map((f) => ({ id: ++nextId.current, ...f }))])
    return true
  }
  const okText = useRef('')
  const vet = (text: string, resume: () => void) => {
    if (!enabled || okText.current === text || !typedKeys(text).some((k) => !asIs.current.has(k))) return false
    void askConfirm({ title: t('Send what looks like an API key?'), body: 'The message contains a key. It goes to the model and stays in the chat history. Cancel to remove it, or paste it again to secure it in the vault.', confirmLabel: t('Send anyway'), danger: true }).then((ok) => { if (ok) { okText.current = text; resume() } })
    return true
  }
  return {
    pending: secrets.length > 0, paste, vet,
    chips: <PastedSecretChips items={secrets} onName={(id, name) => patch(id, { name })} onSecure={(id) => void secure([id])} onSecureAll={() => void secure(secrets.map((s) => s.id))} onRaw={(id) => void raw(id)} onRemove={drop} />,
  }
}
