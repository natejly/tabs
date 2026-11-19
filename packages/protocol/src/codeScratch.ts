/** Coding sessions without a project (docs/coding-orchestration.md row 12). A scratch session works in its own fresh git folder under <dataRoot>/code-scratch/<id>/: no remote, so no push or PR. */
export const SCRATCH_REPO = 'scratch'
/** The branch a scratch folder starts on. */
export const SCRATCH_BRANCH = 'scratch'
/** Why a scratch session ships nowhere, in the words the tab, the Bot's brief and the git buttons all use. */
export const SCRATCH_WHY = 'This is a scratch folder with no project and no remote. Turn it into a project to push or open a pull request'

/** POST /api/claude-code/scratch (owner only): start a scratch session. The owner pressing Enter is the approval, so no start card. */
export interface CodeScratchStartReq { prompt: string; engine?: string; model?: string; title?: string }
export interface CodeScratchStartRes { id: string; agentId: string; title: string }
/** POST /api/claude-code/sessions/:id/scratch/project (owner only): move the scratch folder to `path` (an empty or new folder) and make it an approved project. */
export interface CodeScratchProjectReq { path: string; label?: string }
export interface CodeScratchProjectRes { repoId: string; label: string; path: string; sessionId: string; /** E.g. the folder is synced by iCloud Drive. */ warning?: string }
/** POST /api/claude-code/sessions/:id/scratch/delete: 409 with `needsConfirm` until `confirm: true`. */
export interface CodeScratchDeleteReq { confirm?: boolean }
/** GET /api/claude-code/scratch: what scratch folders use now, against the cap. */
export interface CodeScratchUsage { usedBytes: number; capBytes: number; folders: { id: string; title: string; state: string; bytes: number; settled: boolean }[] }
