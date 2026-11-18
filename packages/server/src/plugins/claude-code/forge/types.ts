import type { CodeForge } from '@boathouse/protocol'
import type { PrLookup } from '../gh.js'

export type { PrLookup, PrView } from '../gh.js'

/** Where origin points, reduced to what routing needs. The raw URL (which can carry a token) is never kept. */
export interface Remote { host: string; path: string }
/** Same shape as policy.ts's rule result. */
export interface RuleResult { r: 'allow' | 'gray' | 'ask'; why: string; out?: boolean }

/** How a flag after `<cmd>` is checked: base/head must equal the task's, text is free, bool takes no value, tf takes true|false, on takes `true`. */
export type FlagKind = 'base' | 'head' | 'text' | 'bool' | 'tf' | 'on'
/** The one create command the owner's start approval may pre-authorise on a forge (the same job `gh pr create` does for GitHub). */
export interface CreateShape { cmd: string[]; flags: Record<string, FlagKind> }

export interface Forge {
  kind: CodeForge
  label: string
  /** The program, as named in plain words (`checked with gh`). */
  cli: string
  /** 'pull request' or 'merge request', for plain words. */
  noun: string
  /** Why a change request cannot be opened from here, or undefined when the CLI is installed and signed in for this remote. */
  problem(remote?: Remote): Promise<string | undefined>
  /** Read-only lookup of a change request by URL, number or branch. A missing one is a fact; anything else is "could not be checked". */
  view(ref: string, cwd?: string, remote?: Remote): Promise<PrLookup>
  /** The last change-request URL the worker wrote is its claim, which the server then checks. */
  claim: RegExp
  /** Absent: Boathouse opens nothing here. */
  create?: CreateShape
  /** The sentence the worker is given for opening it. */
  contract(base: string, branch: string): string
  /** Policy rule for one command of this forge's CLI, or undefined to leave it to the generic rules. */
  rule(args: string[]): RuleResult | undefined
}

export class ForgeRefused extends Error {}
