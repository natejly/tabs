import activity from './activity/index.js'
import agents from './agents/index.js'
import canvas from './canvas/index.js'
import code from './code/index.js'
import computer from './computer/index.js'
import core from './core/index.js'
import ctxpanel from './ctxpanel/index.js'
import docs from './docs/index.js'
import files from './files/index.js'
import google from './google/index.js'
import imessage from './imessage/index.js'
import mac from './mac/index.js'
import mcp from './mcp/index.js'
import meetings from './meetings/index.js'
import memory from './memory/index.js'
import packages from './packages/index.js'
import notify from './notify/index.js'
import onboarding from './onboarding/index.js'
import providers from './providers/index.js'
import sections from './sections/index.js'
import routines from './routines/index.js'
import vault from './vault/index.js'
import voice from './voice/index.js'
import web from './web/index.js'
import type { PluginManifest } from './types.js'

/** Registration recipe: create `plugins/<id>/index.ts` with a default-exported PluginManifest, then add it to this list. */
export const BUILTIN: PluginManifest[] = [core, memory, computer, mac, web, routines, agents, docs, canvas, files, code, google, imessage, notify, mcp, packages, voice, providers, vault, onboarding, meetings, activity, sections, ctxpanel]

/** Pre-v3 Bots had every built-in capability; migrating them to this list changes nothing for them. */
export const LEGACY_PLUGINS = ['core', 'memory', 'computer', 'mac', 'web', 'routines', 'agents', 'docs', 'canvas']
