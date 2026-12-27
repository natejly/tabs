import type { AppRow } from '@boathouse/protocol'

/** The apps the wizard offers: whatever reports a connect descriptor, plus accounts that are already connected (so the list shows their state). Never required. Coding agents have their own section above it. */
export const connectableApps = (rows: readonly AppRow[]): AppRow[] =>
  rows.filter((r) => !r.partOfCore && !r.alwaysOn && (r.connect !== undefined || (r.kind === 'account' && r.state === 'ready')))
