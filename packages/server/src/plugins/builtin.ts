import ambition from './ambition/index.js'
import handoff from './handoff/index.js'
import insight from './insight/index.js'
import activity from './activity/index.js'
import keepawake from './keepawake/index.js'
import sshenv from './sshenv/index.js'
import providerupdates from './providerupdates/index.js'
import steerack from './steerack/index.js'
import steerplan from './steerplan/index.js'
import agents from './agents/index.js'
import backup from './backup/index.js'
import librarybackup from './librarybackup/index.js'
import health from './health/index.js'
import usage from './usage/index.js'
import tabscli from './tabscli/index.js'
import themes from './themes/index.js'
import proactive from './proactive/index.js'
import ctxtree from './ctxtree/index.js'
import canvas from './canvas/index.js'
import capture from './capture/index.js'
import boathouseBrowser from './boathouse-browser/index.js'
import chromeimport from './chromeimport/index.js'
import claudeCode from './claude-code/index.js'
import codexCli from './codex-cli/index.js'
import cursorCli from './cursor-cli/index.js'
import grokCli from './grok-cli/index.js'
import cursorEngine from './cursor-engine/index.js'
import acpEngine from './acp-engine/index.js'
import claudePlan from './claude-plan/index.js'
import code from './code/index.js'
import computer from './computer/index.js'
import core from './core/index.js'
import ctxpanel from './ctxpanel/index.js'
import devices from './devices/index.js'
import docs from './docs/index.js'
import genui from './genui/index.js'
import favicon from './favicon/index.js'
import bookmarks from './bookmarks/index.js'
import files from './files/index.js'
import chatgpt from './chatgpt/index.js'
import google from './google/index.js'
import imessage from './imessage/index.js'
import mac from './mac/index.js'
import mcp from './mcp/index.js'
import codeMcp from './code-mcp/index.js'
import meetings from './meetings/index.js'
import memory from './memory/index.js'
import optmem from './optmem/index.js'
import ownerprofile from './ownerprofile/index.js'
import retrieval from './retrieval/index.js'
import packages from './packages/index.js'
import briefings from './briefings/index.js'
import notify from './notify/index.js'
import onboarding from './onboarding/index.js'
import local from './local/index.js'
import providers from './providers/index.js'
import crew from './crew/index.js'
import routines from './routines/index.js'
import secrets from './secrets/index.js'
import sourcecontrol from './sourcecontrol/index.js'
import vault from './vault/index.js'
import selfimprove from './selfimprove/index.js'
import recovery from './recovery/index.js'
import python from './python/index.js'
import botthreads from './botthreads/index.js'
import chatprefs from './chatprefs/index.js'
import missions from './missions/index.js'
import workflows from './workflows/index.js'
import transcription from './transcription/index.js'
import voice from './voice/index.js'
import recommended from './recommended/index.js'
import integrations from './integrations/index.js'
import web from './web/index.js'
import botcomputer from './botcomputer/index.js'
import watches from './watches/index.js'
import devicepanel from './devicepanel/index.js'
import pulls from './pulls/index.js'
import issues from './issues/index.js'
import homewidgets from './homewidgets/index.js'
import liveactivity from './liveactivity/index.js'
import type { SlotId } from '@boathouse/protocol'
import type { Ctx } from '../ctx.js'
import { pickRuntime } from './local/runtime.js'
import { runtimeRows } from './local/index.js'
import type { PluginManifest } from './types.js'
import { setProviderCompleter } from '../providers/cliclient.js'
import { createLocalComplete } from './local/complete.js'

setProviderCompleter('local', (o) => createLocalComplete({ ...o, key: (m) => o.key(m) || 'local' })) // wiring, so inline completion works whether or not the local plugin is on

/** Registration recipe: create `plugins/<id>/index.ts` with a default-exported PluginManifest, then add it to this list. */
export const BUILTIN: PluginManifest[] = [core, memory, optmem, retrieval, computer, mac, web, routines, agents, docs, canvas, genui, files, favicon, bookmarks, code, google, chatgpt, imessage, notify, mcp, codeMcp, packages, transcription, voice, providers, local, vault, onboarding, secrets, devices, meetings, activity, keepawake, steerack, steerplan, crew, ctxpanel, chromeimport, claudeCode, codexCli, cursorCli, grokCli, acpEngine, cursorEngine, briefings, capture, boathouseBrowser, backup, librarybackup, health, proactive, ownerprofile, ctxtree, ambition, handoff, insight, selfimprove, recovery, claudePlan, recommended, integrations, python, botthreads, chatprefs, missions, workflows, usage, tabscli, themes, providerupdates, botcomputer, watches, devicepanel, pulls, issues, homewidgets, liveactivity, sshenv, sourcecontrol]

/** Pre-v3 Bots had every built-in capability; migrating them to this list changes nothing for them. */
export const LEGACY_PLUGINS = ['core', 'memory', 'computer', 'mac', 'web', 'routines', 'agents', 'docs', 'canvas']

/** Which provider each slot uses until the owner picks another (`Settings.capabilities`, Bot override). */
export const SLOT_DEFAULTS: Record<SlotId, string | 'auto'> = {
  sandbox: 'docker', browser: 'host', memory: 'optmem', search: 'model', transcriber: 'openai', notify: 'ntfy',
  'credential-store': 'file', retrieval: 'openai', 'local-runtime': 'openai-compat', 'local-exec': 'auto', 'browser-logins': 'auto', 'secure-approval': 'auto', 'audio-capture': 'auto',
}

/** No OpenAI keys exist any more, so these slots run local. */
const openaiElseLocal = (_ctx: Ctx): string => 'local'
export const SLOT_DYNAMIC: Partial<Record<SlotId, (ctx: Ctx) => string>> = {
  transcriber: openaiElseLocal,
  retrieval: openaiElseLocal,
  'local-runtime': (ctx) => pickRuntime(runtimeRows(ctx)) ?? 'openai-compat',
}
