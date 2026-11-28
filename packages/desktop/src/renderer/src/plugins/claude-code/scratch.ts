import type { CodeScratchProjectRes, CodeScratchStartReq, CodeScratchStartRes, CodeScratchUsage } from '@boathouse/protocol'
import { req } from '../../api'

/** Coding sessions without a project (docs/coding-orchestration.md row 12). The New tab composer's project select adds `scratchProject()` to its options; picking it starts through `startScratch`. */
export const SCRATCH_VALUE = '__scratch__'
export interface ProjectOption { value: string; label: string; hint?: string }
/** The one extra option for a project select. A fresh git folder, no remote, nothing pushed. */
export const scratchProject = (): ProjectOption => ({ value: SCRATCH_VALUE, label: 'Scratch', hint: 'A new folder, no project' })
export const isScratch = (value: string | null | undefined): boolean => value === SCRATCH_VALUE

const B = '/api/claude-code'
const sid = (id: string) => `${B}/sessions/${encodeURIComponent(id)}/scratch`
export const scratchApi = {
  start: (b: CodeScratchStartReq) => req<CodeScratchStartRes>('POST', `${B}/scratch`, b),
  usage: () => req<CodeScratchUsage>('GET', `${B}/scratch`),
  toProject: (id: string, path: string, label?: string) => req<CodeScratchProjectRes>('POST', `${sid(id)}/project`, { path, ...(label ? { label } : {}) }),
  /** Without `confirm` the server answers 409 `needsConfirm` and deletes nothing. */
  remove: (id: string, confirm = false) => req<{ ok: true }>('POST', `${sid(id)}/delete`, { confirm }),
}
export const startScratch = scratchApi.start
