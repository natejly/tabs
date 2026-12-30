import type { CodeSession } from '@tabs/protocol'

type S = Pick<CodeSession, 'engine' | 'sdkSessionId' | 'profile' | 'cwd' | 'state' | 'live' | 'machineLabel' | 'peer'>
export type NativeEngine = 'claude-code' | 'codex'
export const NATIVE_APPS: Record<NativeEngine, string> = { 'claude-code': 'Claude', codex: 'Codex' }
export const nativeEngine = (s: Pick<CodeSession, 'engine'>): NativeEngine | undefined => { const e = s.engine ?? 'claude-code'; return e === 'claude-code' || e === 'codex' ? e : undefined }

/** Whether the maker's own desktop app can open this session, and why not. Undefined: an engine without such an app. `here`: its folder is on this computer. */
export function nativeOpen(s: S, here: boolean): { engine: NativeEngine; app: string; why?: string } | undefined {
  const engine = nativeEngine(s)
  if (!engine) return undefined
  const app = NATIVE_APPS[engine]
  const why = !s.sdkSessionId ? 'Send a message first. There is no conversation yet.'
    : !here ? `Its files are on ${s.machineLabel ?? s.peer?.label ?? 'another computer'}. Open it in ${app} there.`
      : s.profile ? `It uses the account "${s.profile.name}", which keeps its sessions in a folder that ${app} does not read.`
        : undefined
  return { engine, app, ...(why ? { why } : {}) }
}

const sh = (v: string): string => `'${v.replace(/'/g, `'\\''`)}'`
/** The command that continues it in the engine's own CLI, on the computer that has it. A named account has its own folder, which the plain command does not read. */
export function resumeCommand(s: S): string | undefined {
  const engine = nativeEngine(s)
  if (!engine || !s.sdkSessionId || s.profile) return undefined
  return `cd ${sh(s.cwd)} && ${engine === 'codex' ? 'codex resume' : 'claude --resume'} ${s.sdkSessionId}`
}
