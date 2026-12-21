import type { ModelCapsInfo, ModelOverride } from '@boathouse/protocol'
import { t } from '../../../shared/i18n'

/** Where a value came from, in words (Dev mode tooltips and Model details). */
export const FROM_LABEL = { override: 'your value', provider: "from the provider's list", 'built-in': 'built in', learned: 'learned this session', default: 'default', none: 'unknown', unknown: 'unknown' } as const

const windowText = (n: number): string => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(2)}M` : n >= 1000 ? `${n % 1024 === 0 ? n / 1024 : Math.round(n / 1000)}K` : String(n)) // 131072 and 128000 both read 128K

export interface CapChip { key: 'images' | 'tools' | 'window'; text: string; /** 'unknown' only for images nobody could tell. */ state: 'yes' | 'no' | 'unknown'; tip: string }

/** The picker's per-model chips: Images (yes, no, unknown), Tools, window. `devMode` adds where each value came from to the tooltip. Unknown images is never shown as "no". */
export function capChips(c: ModelCapsInfo, devMode = false): CapChip[] {
  const src = (k: keyof ModelCapsInfo['from']): string => (devMode ? ` (${FROM_LABEL[c.from[k]]})` : '')
  const images: CapChip = !c.visionKnown
    ? { key: 'images', state: 'unknown', text: t('Images: unknown'), tip: t('Nobody has said whether this model reads images. Dev mode: set it in Model details.') + src('vision') }
    : c.vision
      ? { key: 'images', state: 'yes', text: t('Images'), tip: t('Reads images') + src('vision') }
      : { key: 'images', state: 'no', text: t('No images'), tip: t('Cannot read images') + src('vision') }
  const tools: CapChip = c.tools
    ? { key: 'tools', state: 'yes', text: t('Tools'), tip: t('Can call tools') + src('tools') }
    : { key: 'tools', state: 'no', text: t('No tools'), tip: t('Cannot call tools') + src('tools') }
  return [images, tools, { key: 'window', state: 'yes', text: windowText(c.contextWindow), tip: t('Context window: {v0} tokens', { v0: c.contextWindow.toLocaleString() }) + src('contextWindow') }]
}

/** Does the composer show the effort control? Only what the capability data says; no provider name. */
export const effortSupported = (c: Pick<ModelCapsInfo, 'reasoning'> | null | undefined): boolean => !!c?.reasoning

/** Model details' tri-state: '' = Detected (no override), else the owner's yes or no. */
export type Tri = '' | 'yes' | 'no'
export const tri = (v: boolean | undefined): Tri => (v === undefined ? '' : v ? 'yes' : 'no')
export const triBool = (v: Tri): boolean | undefined => (v === '' ? undefined : v === 'yes')
export const OVERRIDE_TRIS = ['vision', 'tools', 'documents', 'parallelTools', 'imageResults', 'structuredOutput', 'reasoning'] as const
export type TriKey = (typeof OVERRIDE_TRIS)[number]

/** The override object Model details saves: a "Detected" field is left out, so it follows the detected value again. */
export function buildOverride(f: { contextWindow?: number; priceIn?: number; priceOut?: number } & Partial<Record<TriKey, Tri>>): ModelOverride {
  const out: ModelOverride = {}
  if (f.contextWindow) out.contextWindow = Math.round(f.contextWindow)
  for (const k of OVERRIDE_TRIS) { const v = triBool(f[k] ?? ''); if (v !== undefined) out[k] = v }
  if (f.priceIn !== undefined) out.priceIn = f.priceIn
  if (f.priceOut !== undefined) out.priceOut = f.priceOut
  return out
}
