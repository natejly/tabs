import type { Forge } from './types.js'

const WHY = 'Bitbucket has no official command-line tool for pull requests, and Boathouse never stores tokens. Push the branch yourself and open the pull request on bitbucket.org'

/**
 * Bitbucket Cloud has no official CLI (T3 Code reaches it with a stored API token, which Boathouse will not hold). So a Bitbucket repo ends on the branch: nothing is pushed or opened here, the reason is plain, and a claimed link is reported as unchecked.
 */
export const bitbucket: Forge = {
  kind: 'bitbucket', label: 'Bitbucket', cli: 'git', noun: 'pull request',
  problem: async () => WHY,
  view: async () => ({ ok: false, missing: false, why: 'Bitbucket pull requests cannot be checked from here (no official command-line tool)' }),
  claim: /https:\/\/bitbucket\.org\/[\w.-]+\/[\w.-]+\/pull-requests\/\d+/g,
  contract: () => WHY,
  rule: () => undefined,
}
