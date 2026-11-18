import { ghProblem, viewPr } from '../gh.js'
import { createLine } from './cli.js'
import type { Forge } from './types.js'

/** GitHub: gh.ts unchanged underneath (its allowlist, strings and checks mapping), so behaviour is identical to before forges existed. The policy rule stays in policy.ts's ghRule. */
export const github: Forge = {
  kind: 'github', label: 'GitHub', cli: 'gh', noun: 'pull request',
  problem: () => ghProblem(),
  view: (ref, cwd) => viewPr(ref, cwd),
  claim: /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g,
  create: { cmd: ['gh', 'pr', 'create'], flags: { '--base': 'base', '--head': 'head', '--title': 'text', '--body': 'text', '--draft': 'bool' } },
  contract: (base, branch) => `\`${createLine(['gh', 'pr', 'create'], [['--base', base], ['--head', branch], ['--title', "'<short title>'"], ['--body', "'<summary>'"]])}\``,
  rule: () => undefined,
}
