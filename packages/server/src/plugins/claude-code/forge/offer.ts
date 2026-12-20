import type { CodeForge } from '@boathouse/protocol'

/** Providers the owner switched off in Settings ("offer when adding or publishing", T3 git-review-59). Set from the saved config by store.ts. */
let off = new Set<CodeForge>()
export const setForgesOff = (k: readonly CodeForge[] | undefined): void => { off = new Set(k ?? []) }
export const forgeOff = (k: CodeForge): boolean => off.has(k)
