/// <reference types="vite/client" />
import type { Renderers } from './WidgetFrame'

// One folder per plugin: widgets/<plugin>/index.ts exports `renderers` keyed by widget type. No edit here to add a plugin.
const mods = import.meta.glob<{ renderers: Renderers }>('./*/index.{ts,tsx}', { eager: true })
export const renderers: Renderers = Object.assign({}, ...Object.values(mods).map((m) => m.renderers))
