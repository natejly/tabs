import type { ComponentType } from 'react'
import type { Step } from '../steps'

/** What a closed row says on its right: done, a few words, or `hidden` when there is nothing to offer on this computer. */
export interface SectionStatus { done: boolean; text?: string; hidden?: boolean }

/** One row of the setup page. It opens in place, one at a time. A plugin adds its own through the same shape. */
export interface SetupSection {
  id: Step | (string & {})
  /** Rows are listed low to high. */
  order: number
  /** Read when drawn, so the interface language applies. */
  title: () => string
  desc: () => string
  /** The button on the closed row. */
  action: () => string
  /** Waits until one agent is ready (T3 opens Projects and Phone then). */
  needsAgent?: boolean
  /** A hook: each row calls it from its own component. */
  useStatus: () => SectionStatus
  Body: ComponentType<{ onDone(): void; /** Close setup so another page can be seen (an app whose sign-in lives on its own page). */ onLeave?(): void }>
  /** Run once when the owner leaves through Start, after the page closed and the Bot's chat is shown (Your Bot sends the first message typed in its row). */
  onStart?: () => void | Promise<void>
  /** Run instead of onStart when the owner leaves with no agent ready: hand back what was typed, send nothing. */
  onStartUnready?: () => void
}
