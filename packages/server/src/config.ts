import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'

export interface Config {
  dataRoot: string
  port: number
  boxImage: string
  /** Where "import from Claude" looks (K4). */
  claudeSkillsDir: string
  /** Most desktops (running boxes) at once; unset means sized from the machine's memory. */
  maxBoxes?: number
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, dataRoot?: string): Config {
  const root = dataRoot ?? env.GROKBOT_DATA_ROOT ?? path.join(os.homedir(), '.grokbot-clone')
  fs.mkdirSync(root, { recursive: true, mode: 0o700 })
  fs.chmodSync(root, 0o700)
  return { dataRoot: root, port: Number(env.PORT ?? 4000), boxImage: env.GROKBOT_BOX_IMAGE ?? 'node:20-bookworm', claudeSkillsDir: env.GROKBOT_CLAUDE_SKILLS ?? path.join(os.homedir(), '.claude', 'skills'), maxBoxes: /^\d+$/.test(env.GROKBOT_MAX_BOXES ?? '') && Number(env.GROKBOT_MAX_BOXES) >= 1 ? Number(env.GROKBOT_MAX_BOXES) : undefined }
}

/** .env files checked in order: cwd, repo root, repo's parent folder, then the data root (so a packaged install can be configured there). */
export const envPaths = (): string[] => {
  const here = import.meta.dirname // packages/server/src
  return [path.resolve('.env'), path.resolve(here, '../../../.env'), path.resolve(here, '../../../../.env'), path.join(process.env.GROKBOT_DATA_ROOT ?? path.join(os.homedir(), '.grokbot-clone'), '.env')]
}

/** Load .env files in order. Never overrides vars already set. */
export function loadEnvFiles(): void {
  for (const f of envPaths()) {
    try {
      if (fs.existsSync(f)) process.loadEnvFile(f)
    } catch {
      /* unreadable .env: ignore */
    }
  }
}

export const apiKey = (env: NodeJS.ProcessEnv = process.env): string | undefined =>
  env.ANTHROPIC_API_KEY || env.CLAUDE_KEY || undefined

/** Owner token: created on first start, 0600. */
export function ensureToken(dataRoot: string): string {
  const f = path.join(dataRoot, 'server.json')
  try {
    const t = JSON.parse(fs.readFileSync(f, 'utf8')).token
    if (typeof t === 'string' && t.length >= 32) return t
  } catch {
    /* create below */
  }
  const token = crypto.randomBytes(32).toString('hex')
  fs.writeFileSync(f, JSON.stringify({ token }), { mode: 0o600 })
  fs.chmodSync(f, 0o600)
  return token
}
