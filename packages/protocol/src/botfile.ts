import type { AvatarSpec } from './avatar.js'
import type { AmbitionLevel, CodeEngineId, CodeRunsOn, RoutineTrigger } from './index.js'

/** Largest Bot file, in characters. */
export const BOT_FILE_MAX = 1_000_000

/** An app or tool the file asks for. `here`: this install has it, so the owner can allow it. */
export interface BotFileApp { id: string; name: string; here: boolean }
export interface BotFileRoutine { name: string; prompt?: string; reminder?: string; cron: string; timezone: string; until?: boolean; /** Why it cannot be scheduled here. */ problem?: string }
/** What a Bot file holds, checked against this install. The owner reads all of it before a Bot is made from the file. */
export interface BotFileView {
  name: string
  role?: string
  instructions: string
  avatar?: AvatarSpec
  /** `here: false`: not connected on this install, so the new Bot uses the default model. */
  model?: { id: string; here: boolean }
  ambition?: AmbitionLevel
  codingEngine?: CodeEngineId
  codingModel?: string
  codeRunsOn?: CodeRunsOn
  /** Set when the source Bot checks in on its own. Off on the new Bot unless the owner agrees. */
  heartbeatMinutes?: number
  activeHours?: { start: string; end: string } | null
  digestTime?: string | null
  apps: BotFileApp[]
  skills: { name: string; here: boolean }[]
  routines: BotFileRoutine[]
  /** Hidden characters (zero-width, bidi, control) were taken out of the file's text. */
  cleaned?: boolean
}
/** What a Bot has that its file does not hold. */
export interface BotFileLeftOut { apps: string[]; routines: string[]; /** Names of `BotFileView` fields whose value a file cannot hold; `instructions` = the end of them was cut. */ settings: string[]; photo: boolean; limits: boolean }
export interface BotFileExport {
  filename: string
  text: string
  view: BotFileView
  leftOut: BotFileLeftOut
  /** Something that looked like a password, key or token was replaced in the text. */
  hidden: boolean
}
/** What the Duplicate dialog asks about: everything that would make the copy act on its own. */
export interface BotCopyInfo { routines: { id: string; name: string; trigger: RoutineTrigger; paused: boolean }[]; /** Routines that stay behind. */ skipped: string[]; heartbeatMinutes?: number }
