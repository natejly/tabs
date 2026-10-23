/// <reference types="vite/client" />
import type { FC } from 'react'
import type { ReviewProps } from './kit'
import type { Renderers } from './WidgetFrame'

// One folder per plugin: widgets/<plugin>/index.ts exports `renderers` keyed by widget type. No edit here to add a plugin.
type Reviews = Record<string, FC<ReviewProps>>
const mods = import.meta.glob<{ renderers: Renderers; reviews?: Reviews }>('./*/index.{ts,tsx}', { eager: true })
export const renderers: Renderers = Object.assign({}, ...Object.values(mods).map((m) => m.renderers))
/** Editable approval previews a plugin can show inside an approval card, keyed by `review.type`. */
export const reviews: Reviews = Object.assign({}, ...Object.values(mods).map((m) => m.reviews ?? {}))
