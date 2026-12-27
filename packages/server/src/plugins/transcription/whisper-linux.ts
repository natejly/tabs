// whisper.cpp for Linux without a package manager: the project's own release build, pinned by hash and unpacked into the data folder on the owner's click.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { downloadFile } from '../../download.js'

export interface EngineBuild { url: string; sha256: string }
// b5454 is the release build of v1.9.5 (commit d1be6fde), the version scripts/local-bins.mjs builds for macOS. Hashes are GitHub's asset digests.
const RELEASE = 'https://github.com/ggml-org/whisper.cpp/releases/download/b5454'
const BUILDS: Partial<Record<string, EngineBuild>> = {
  x64: { url: `${RELEASE}/whisper-bin-ubuntu-x64.tar.gz`, sha256: 'a72becf15d7917f990f6313867a52638b82b7f9ef237fb0c980dac56a135781c' },
  arm64: { url: `${RELEASE}/whisper-bin-ubuntu-arm64.tar.gz`, sha256: '6b95ebfc60447df48e70ef00a73bdc3f41679ed2d01ef465827206a2ff325149' },
}
/** The build for this computer; undefined off Linux or on another processor. */
export const linuxBuild = (platform: string = process.platform, arch: string = process.arch): EngineBuild | undefined => (platform === 'linux' ? BUILDS[arch] : undefined)
/** Where the unpacked programs live (their libraries sit beside them: the build's rpath is $ORIGIN). */
export const engineDir = (whisperDir: string): string => path.join(whisperDir, 'engine-b5454')

export async function installEngine(whisperDir: string, build: EngineBuild, o: { fetch?: typeof fetch; onProgress?: (received: number, total: number | null) => void } = {}): Promise<void> {
  const archive = path.join(whisperDir, 'engine.tar.gz'), tmp = path.join(whisperDir, 'engine.tmp')
  fs.mkdirSync(whisperDir, { recursive: true })
  try {
    await downloadFile({ url: build.url, dest: archive, sha256: build.sha256, fetch: o.fetch, onProgress: o.onProgress })
    fs.rmSync(tmp, { recursive: true, force: true })
    fs.mkdirSync(tmp)
    await promisify(execFile)('tar', ['-xzf', archive, '-C', tmp, '--strip-components=1'], { timeout: 120_000 })
    if (!fs.existsSync(path.join(tmp, 'whisper-cli'))) throw new Error('the archive holds no whisper-cli')
    fs.rmSync(engineDir(whisperDir), { recursive: true, force: true })
    fs.renameSync(tmp, engineDir(whisperDir))
  } finally {
    for (const f of [tmp, archive, `${archive}.verified`]) fs.rmSync(f, { recursive: true, force: true })
  }
}
