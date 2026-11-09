import { collectAppViews, type AppMod, type AppView } from './viewsLib'

const found = collectAppViews(import.meta.glob<AppMod>('../../plugins/*/app.tsx', { eager: true }))

/** Per-app detail views, keyed by plugin id: plugins/<id>/app.tsx exports `appView`. AppDetail renders one first on the page (status before the lists) when present. No edit here to add one. */
export const appViews: Record<string, AppView> = found.views

/** Views that also render when the app is not ready (e.g. no account signed in yet, so the owner can add one): `showWhenNotReady` in app.tsx. */
export const viewsWhenNotReady = found.whenNotReady
