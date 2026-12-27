// A Bot's setup as a file: what is written, and the strict reader for a file somebody else may have made.
import { AMBITION_LEVELS, BADGE_CHOICES, BLADE_PATTERNS, BOT_FILE_MAX, cleanAvatar, CODE_ENGINES, CODE_RUNS_ON, CORE_PLUGIN, ROLE_MAX, type Agent, type AmbitionLevel, type BotFileLeftOut } from '@boathouse/protocol'
import { HIDDEN_ID, redact, redactDeep, redactSecrets } from '@boathouse/protocol/redact'
import { z } from 'zod'
import { proactivityOf } from '../../agents.js'
import type { Ctx } from '../../ctx.js'
import { normModel } from '../../providers/models.js'
import { SKILL_NAME } from '../../skills.js'
import { HttpError } from '../../util.js'
import { isHidden } from '../registry.js'
import type { PluginManifest } from '../types.js'
import type { Stored } from '../routines/triggers.js'

const VERSION = 1

/** Letters (and their marks) of the scripts that spell with a joiner: Persian and Urdu, Hindi, Bengali, Sinhala and the like. */
const JOINING = `[[[\\p{L}\\p{M}]&&[${['Arab', 'Syrc', 'Nkoo', 'Deva', 'Beng', 'Guru', 'Gujr', 'Orya', 'Taml', 'Telu', 'Knda', 'Mlym', 'Sinh'].map((x) => `\\p{scx=${x}}`).join('')}]]--\\p{Default_Ignorable_Code_Point}]`
/** The unseen characters that change what is seen. One at a time: a run of them is not spelling. */
const SPELLING = [
  '(?<=[\\p{Extended_Pictographic}\\p{Emoji_Modifier}]\\ufe0f?)\\u200d(?=\\p{Extended_Pictographic})', '(?<=\\p{Extended_Pictographic})\\ufe0f', '(?<=[0-9#*])\\ufe0f\\u20e3', // emoji and keycaps
  `(?<=${JOINING})[\\u200c\\u200d](?=${JOINING})`,
  '(?<=\\p{Unified_Ideograph})[\\ufe00-\\ufe02\\u{e0100}-\\u{e011f}]', // the form of a character in a Japanese name; the rest of that block is what hidden text is spelled with
].join('|')
/** Every character that draws nothing (Unicode's own list, so new ones count too), controls, line separators, annotation marks and the blank Braille cell, unless it is spelling. */
const HIDDEN = new RegExp(`(?!${SPELLING})[\\p{Default_Ignorable_Code_Point}\\u0000-\\u0008\\u000b-\\u001f\\u007f-\\u009f\\u2028\\u2029\\u2800\\ufff9-\\ufffb]`, 'gv')
/** Text the owner cannot see must not reach the Bot's prompt: hidden, bidi and control characters out (what an emoji or a word is spelled with stays), CRLF to LF. */
export const visible = (s: string): string => s.replace(/\r\n?/g, '\n').replace(HIDDEN, '')

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim()
const line = (max: number) => z.string().transform(oneLine).pipe(z.string().min(1).max(max))
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
const NAME_MAX = 100, INSTRUCTIONS_MAX = 20_000, ROUTINES_MAX = 100
export const botName = line(NAME_MAX)
/** The drawn look only: a photo never travels in a file. */
const drawn = (a: unknown) => { const c = cleanAvatar(a); if (c) delete c.photo; return c ?? undefined }

const routine = z.object({
  name: line(NAME_MAX), prompt: z.string().trim().min(1).max(20_000).optional(), reminder: line(500).optional(),
  cron: line(100), timezone: line(100).optional(), until: z.boolean().optional(),
}).strict().refine((r) => !!r.prompt !== !!r.reminder, 'needs either a prompt or a reminder')

/** Strict at every level: an unknown key (`skipPermissions`, `allowTools`, a webhook, a command) refuses the file instead of being dropped unseen. */
const schema = z.object({
  tabsBot: z.literal(VERSION),
  bot: z.object({
    name: botName,
    role: line(ROLE_MAX).optional(),
    instructions: z.string().max(INSTRUCTIONS_MAX),
    color: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
    blade: z.enum(BLADE_PATTERNS).optional(),
    badge: z.enum(BADGE_CHOICES).optional(),
    avatar: z.unknown().transform(drawn).optional(),
    model: line(200).optional(),
    ambition: z.enum(AMBITION_LEVELS as [AmbitionLevel, ...AmbitionLevel[]]).optional(),
    codingEngine: z.enum(CODE_ENGINES).optional(),
    codingModel: z.string().regex(/^[A-Za-z0-9][\w.:/[\]-]{0,99}$/).optional(), // the same shape as a routine's: it ends up on a command line
    codeRunsOn: z.enum(CODE_RUNS_ON).optional(),
    heartbeatMinutes: z.number().int().min(30).max(1440).optional(),
    activeHours: z.object({ start: hhmm, end: hhmm }).strict().nullable().optional(),
    digestTime: hhmm.nullable().optional(),
  }).strict(),
  apps: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/)).max(200).default([]),
  skills: z.array(z.string().max(64).regex(SKILL_NAME)).max(1000).default([]),
  routines: z.array(routine).max(ROUTINES_MAX).default([]),
}).strict()
export type BotFile = z.infer<typeof schema>

const WRONG = 'This is not a Bot file. Pick a file that Tabs exported from a Bot.'
/** Reads an untrusted file. Throws HttpError(400) with a sentence for the owner. */
export function readBotFile(text: string): { file: BotFile; cleaned: boolean } {
  if (text.length > BOT_FILE_MAX) throw new HttpError(400, 'This file is too big to be a Bot file.')
  let raw: unknown
  try { raw = JSON.parse(text.replace(/^\ufeff/, '')) } catch { throw new HttpError(400, WRONG) }
  const v = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>).tabsBot : undefined
  if (typeof v !== 'number') throw new HttpError(400, WRONG)
  if (v > VERSION) throw new HttpError(400, 'This file was made by a newer version of Tabs. Update Tabs, then import it again.')
  const seen = redactDeep(raw, visible)
  const r = schema.safeParse(seen)
  if (!r.success) { // kept short: the app shows a long message as "Something went wrong"
    const i = r.error.issues[0]!
    const at = i.path.join('.')
    const what = i.code === 'unrecognized_keys' ? `A Bot file cannot set ${i.keys.slice(0, 5).map((k) => visible(k).slice(0, 40)).join(', ')}` : `${at}: ${i.message}`
    throw new HttpError(400, `This Bot file cannot be used. ${what.slice(0, 120)}`)
  }
  return { file: r.data, cleaned: JSON.stringify(seen) !== JSON.stringify(redactDeep(raw, (s) => s.replace(/\r\n?/g, '\n'))) }
}

/** An app or tool with its own switch per Bot that gives the Bot something to call. Core tools and the hidden plumbing are the same for every Bot, so a file has no say in them. */
export const isChoice = (m: PluginManifest | undefined): m is PluginManifest => !!m && m.id !== CORE_PLUGIN && !m.partOfCore && !m.alwaysOn && (!isHidden(m) || !!m.listed) && m.tools.length + (m.serverTools?.length ?? 0) > 0

/** A routine a file can hold: a schedule and words. A coding target, a gate command, a webhook, an app event or another plugin's record belongs to this install. */
const portable = (ctx: Ctx, r: Stored): boolean => r.trigger.kind === 'cron' && r.state !== 'done' && !r.code && !r.gate && !r.feed && !r.isolated && !r.internal && !ctx.plugins.ownsRoutine(r.id)

/** Cut to what the reader takes. Only after the scrub: a key cut in half is not recognised. */
const cut = (s: string, max: number): string => s.slice(0, max).replace(/[\ud800-\udbff]$/, '')
const title = (s: string, or: string): string => cut(oneLine(s), NAME_MAX).trim() || or

/**
 * The Bot's setup, with every saved secret, secret-looking value and home path replaced. The app takes values the strict reader above does not (a Bot's own tool can give
 * a routine any name): those are shortened or named in `leftOut`, so an export never fails on one.
 */
export function writeBotFile(ctx: Ctx, a: Agent): { text: string; leftOut: BotFileLeftOut; hidden: boolean } {
  let hidden = false
  const scrub = (raw: string): string => {
    const s = visible(raw)
    const vaulted = ctx.vault?.scrubAll?.(s) ?? s
    const out = redact(vaulted)
    if (vaulted !== s || redactSecrets(vaulted) !== vaulted || out.includes(HIDDEN_ID) !== vaulted.includes(HIDDEN_ID)) hidden = true // a home path turned into ~ is not worth a warning
    return out
  }
  const p = proactivityOf(a)
  const routines = ctx.scheduler.list(a.id).filter((r) => !r.internal && r.state !== 'done')
  const apps = (a.plugins ?? []).map((id) => ctx.plugins.get(id)).filter(isChoice)
  const tz = ctx.settings.timezone()
  const { photo, ...look } = a.avatar ?? {}
  const settings: string[] = []
  const said = redactDeep({
    name: a.name, ...(a.role ? { role: a.role } : {}), instructions: a.instructions,
    ...(/^#[0-9a-f]{6}$/i.test(a.color) ? { color: a.color } : {}), ...(a.blade ? { blade: a.blade } : {}), ...(a.badge ? { badge: a.badge } : {}),
    ...(Object.keys(look).length ? { avatar: look } : {}),
    ...(a.model ? { model: normModel(a.model) } : {}), ...(a.ambition ? { ambition: a.ambition } : {}),
    ...(a.codingEngine ? { codingEngine: a.codingEngine } : {}), ...(a.codingModel ? { codingModel: a.codingModel } : {}), ...(a.codeRunsOn ? { codeRunsOn: a.codeRunsOn } : {}),
    ...(p.heartbeat.enabled ? { heartbeatMinutes: p.heartbeat.everyMinutes } : {}), activeHours: p.activeHours, digestTime: p.digestTime,
  }, scrub)
  if (said.instructions.length > INSTRUCTIONS_MAX) settings.push('instructions')
  const reads = schema.shape.bot.shape as Record<string, z.ZodTypeAny>
  const bot = Object.fromEntries(Object.entries({ ...said, name: title(said.name, 'Bot'), instructions: cut(said.instructions, INSTRUCTIONS_MAX) }).filter(([k, v]) => {
    if (v === undefined || (k === 'role' && !oneLine(v as string))) return false
    return reads[k]!.safeParse(v).success || (settings.push(k), false)
  }))
  const kept: { name: string; out: z.input<typeof routine> }[] = [], left: string[] = []
  for (const r of routines) {
    const out = redactDeep({
      name: r.name, ...(r.reminder ? { reminder: r.reminder } : { prompt: r.prompt }), cron: r.cron,
      ...(r.timezone !== tz ? { timezone: r.timezone } : {}), ...(r.until ? { until: true } : {}), // the reader's own timezone unless this one was chosen
    }, scrub)
    out.name = title(out.name, 'Routine')
    if (kept.length < ROUTINES_MAX && portable(ctx, r) && routine.safeParse(out).success) kept.push({ name: r.name, out })
    else left.push(r.name)
  }
  const write = () => `${JSON.stringify({
    tabsBot: VERSION, bot,
    apps: apps.filter((m) => ctx.plugins.isBuiltin(m.id)).map((m) => m.id),
    skills: (a.skills ?? []).filter((s) => ctx.skills.has(s)),
    routines: kept.map((k) => k.out),
  }, null, 2)}\n`
  let text = write()
  for (; text.length > BOT_FILE_MAX && kept.length; text = write()) left.push(kept.pop()!.name)
  return {
    text, hidden,
    leftOut: {
      apps: apps.filter((m) => !ctx.plugins.isBuiltin(m.id)).map((m) => m.name),
      routines: left, settings,
      photo: !!photo,
      limits: Object.values(a.approvalModes ?? {}).some((m) => m !== 'always-allow'),
    },
  }
}
