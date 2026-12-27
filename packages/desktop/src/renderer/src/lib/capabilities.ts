import { SETTINGS_PATHS } from '@boathouse/protocol'
import { macHost } from '../../../shared/platformWords'
import { SLOT_IDS, type CapabilitySlot, type Platform, type SlotId } from '@boathouse/protocol'

type Provider = CapabilitySlot['providers'][number]
type Pill = { label: 'Ready' | 'Needs setup' | 'Error' | 'Not installed' | 'Not on this platform'; tone: 'ok' | 'warn' | 'bad' | '' }

const PLATFORM: Record<Platform, string> = { darwin: 'Mac app', win32: 'Windows app', linux: 'Linux app', web: 'web', telegram: 'Telegram', ios: 'iPhone app' }

export function providerPill(p: Provider): Pill {
  if (!p.available) return { label: 'Not on this platform', tone: '' }
  if (p.state === 'error') return { label: 'Error', tone: 'bad' }
  if (p.state === 'needs_connection') return { label: 'Needs setup', tone: 'warn' }
  if (p.state === 'needs_review') return { label: 'Needs setup', tone: 'warn' }
  return { label: 'Ready', tone: 'ok' }
}

/** An unavailable provider names where it does run: "Mac keys (Mac app)". */
export const optionLabel = (p: Provider): string => (p.available || !p.platforms?.length ? p.label : `${p.label} (${p.platforms.map((x) => PLATFORM[x]).join(', ')})`)

/** Not choosable now; a disabled current selection still renders selected. */
export const optionDisabled = (p: Provider): boolean => !p.available || p.state === 'error' || p.state === 'needs_connection'

/** The Settings row where a slot's provider is picked (its page comes from the registry, so it cannot go stale). */
const SLOT_ROW: Partial<Record<SlotId, string>> = { browser: 'services.browser', transcriber: 'voice.transcribe-with', 'credential-store': 'services.secrets', 'local-runtime': 'models.local-backend' }
/** Bot computers have a choice of runtime on a Mac only; elsewhere the Setup checklist has what there is to fix. */
export const slotRow = (slot: SlotId): string => (slot === 'sandbox' ? (macHost() ? 'computer.runtime' : 'health.checklist') : SLOT_ROW[slot] ?? 'apps.engines')

export const labelOf = (s: CapabilitySlot, id: string | undefined): string | undefined => (id ? (s.providers.find((p) => p.id === id)?.label ?? id) : undefined)

export const autoLabel = (s: CapabilitySlot): string => `Auto (${labelOf(s, s.resolved) ?? s.reason?.split(':')[0] ?? 'none'})`

export const defaultLabel = (s: CapabilitySlot): string => `Use default (${labelOf(s, s.global === 'auto' ? s.resolved : s.global) ?? s.reason?.split(':')[0] ?? 'none'})`

export function confirmText(slot: SlotId, from: string, to: string): string | undefined {
  if (from === to) return undefined
  if (slot === 'memory') return `Switch memory to ${to}? Existing memories stay in ${from} and come back if you switch back. Nothing is copied. Export first from ${SETTINGS_PATHS.memoryFiles} if you want to move them.`
  if (slot === 'credential-store') return `Switch secret storage? Existing secrets stay sealed with the key in ${from}. Re-enter API keys and reconnect accounts after switching.`
  if (slot === 'retrieval') return `Switch search to ${to}? Your files and memory are re-indexed with it (keyword search works meanwhile) and ${from}'s index is dropped.`
  return undefined
}

/** Slots with at least one provider: server-side first, then native, each in SLOT_IDS order. */
export function visibleSlots(slots: CapabilitySlot[]): CapabilitySlot[] {
  const rank = (s: CapabilitySlot) => (s.side === 'server' ? 0 : 1) * 100 + SLOT_IDS.indexOf(s.id)
  return slots.filter((s) => s.providers.length).sort((a, b) => rank(a) - rank(b))
}
