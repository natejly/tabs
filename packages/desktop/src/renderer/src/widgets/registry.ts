/// <reference types="vite/client" />
import type { FC } from 'react'
import type { ReviewProps } from './kit'
import type { Renderers } from './WidgetFrame'

// One folder per plugin: plugins/<plugin>/widgets.ts(x) exports `renderers` keyed by widget type. No edit here to add a plugin.
// The widgets/<plugin>/index.ts(x) glob keeps the old shim paths loading.
type Reviews = Record<string, FC<ReviewProps>>
type Mod = { renderers: Renderers; reviews?: Reviews }
const loaders = { ...import.meta.glob<Mod>('./*/index.{ts,tsx}'), ...import.meta.glob<Mod>('../plugins/*/widgets.{ts,tsx}') }
export const renderers: Renderers = {}
/** Editable approval previews a plugin can show inside an approval card, keyed by `review.type`. */
export const reviews: Reviews = {}
let pending: Promise<void> | undefined
let ready = false
/** Widget modules load the first time a card or a dev gallery needs them. */
export function loadWidgets(): Promise<void> {
  pending ??= Promise.all(Object.values(loaders).map((load) => load())).then((mods) => {
    Object.assign(renderers, ...mods.map((m) => m.renderers))
    Object.assign(reviews, ...mods.map((m) => m.reviews ?? {}))
    ready = true
  })
  return pending
}
export const widgetsReady = (): boolean => ready
