/// <reference types="vite/client" />
import { Fragment, type ReactNode } from 'react'
import type { SettingsPage } from '../lib/nav'
import { MoreBlocks, type PageProps, type SettingsBlock } from './common'

// plugins/<id>/settings.tsx exports `settingsPages`: sections and rows that join a core page. No edit here to add a plugin's.
const BLOCKS: SettingsBlock[] = Object.values(import.meta.glob<{ settingsPages: Record<string, SettingsBlock> }>('../plugins/*/settings.tsx', { eager: true })).flatMap((m) => Object.values(m.settingsPages))

/** Where a block without an `order` goes: after the page's own sections. */
const LAST = 100

/** One section of a page: the page's own, or a plugin's. */
export type PageSection = { order: number; /** Folded under the page's "More". */ more?: boolean; node: ReactNode }

const at = (b: SettingsBlock) => b.order ?? LAST
/** Sort by place; equal places keep the order they came in. */
const placed = <T extends { order: number }>(list: T[]): T[] => [...list].sort((a, b) => a.order - b.order)

/** The rows plugins add to a section the page draws itself, so one section can hold what several plugins own. */
export function GroupRows({ page, group, ...props }: { page: SettingsPage; group: string } & PageProps) {
  const rows = placed(BLOCKS.filter((b) => b.page === page && b.group === group).map((b) => ({ order: at(b), Page: b.Page })))
  return <>{rows.map(({ Page }, i) => <Page key={i} {...props} />)}</>
}

/** The sections plugins add to `page`, for a page that lays itself out. */
export const pageBlocks = (page: SettingsPage, props: PageProps): PageSection[] =>
  BLOCKS.filter((b) => b.page === page && !b.group).map((b) => ({ order: at(b), more: b.more, node: <b.Page {...props} /> }))

/** A page: its own sections and the plugins' in one order, the rarely changed ones under one "More". */
export function PageSections({ page, own = [], moreOpen = false, ...props }: { page: SettingsPage; own?: PageSection[]; /** Open "More" from the start: something in it needs a look. */ moreOpen?: boolean } & PageProps) {
  const all = placed([...own, ...pageBlocks(page, props)])
  const show = (list: PageSection[]) => list.map((s) => <Fragment key={all.indexOf(s)}>{s.node}</Fragment>)
  const more = all.filter((s) => s.more)
  return <>{show(all.filter((s) => !s.more))}{more.length > 0 && <MoreBlocks key={String(moreOpen)} defaultOpen={moreOpen}>{show(more)}</MoreBlocks>}</>
}
