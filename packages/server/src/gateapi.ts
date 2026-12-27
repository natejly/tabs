/**
 * The only kernel gate module plugins may import (contract.test.ts (a) bans approvals/feel/toolpipeline/automode; a pinned list of these names is test-checked).
 * Named re-exports of PURE helpers only: each returns a value or reads state, and none can approve, settle or mutate anything.
 * (`classify` and `breaksOwnerRule` call the reviewer model but only return a verdict; they settle nothing.) Anything that can act on a call lives on `ctx.gate` instead, behind the 'gate' capability.
 */
export { looksVerified, routineIntent, remindAt, isNarration, forceOrReset, dangerHit, mergeHit, repoDeleteHit, skipFloor, skipSource, CANCEL_ALL, cancelAllTyped, type SkipFloor } from './feel.js'
export { alwaysHuman, EXPIRED_REASON, ownerTexts, deterministicIntent, type Review } from './approvals.js'
export { breaksOwnerRule, classify } from './automode.js'
export { auditView, targetOf } from './toolpipeline.js'
