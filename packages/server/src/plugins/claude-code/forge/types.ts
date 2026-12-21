import type { CodeForge } from '@boathouse/protocol'
import type { PrLookup, PrView } from '../gh.js'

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
  /** Open change requests of the repo, newest first (the composer's `#` list). Absent = this provider's CLI has no list command. */
  list?(cwd?: string, remote?: Remote): Promise<{ number: number; title: string }[]>
  /** Read-only lookup of a change request by URL, number or branch. A missing one is a fact; anything else is "could not be checked". */
  view(ref: string, cwd?: string, remote?: Remote): Promise<PrLookup>
  /** Watching and `code_pr`: a fuller read than `view`. Absent = this provider cannot be watched (Bitbucket has no CLI). */
  read?(ref: string, cwd?: string, remote?: Remote): Promise<ForgeReadResult>
  /** Add a comment to a change request. Absent = the provider's CLI has no such command. */
  comment?(ref: string, body: string, cwd?: string, remote?: Remote): Promise<void>
  /** CI: the tail of the failing jobs' logs, and a re-run of the failed ones. Absent = the provider's CLI has no CI log command. */
  ci?: { logs(ref: string, lines: number, cwd?: string, remote?: Remote): Promise<string>; rerun(ref: string, cwd?: string, remote?: Remote): Promise<string> }
  /** Merge, approve or reject, and edit title or body, where the provider's CLI has the command. The tool checks the head has not moved before merge and approve. */
  act?: {
    merge?(ref: string, o: { method?: 'squash' | 'merge' | 'rebase'; auto?: boolean; deleteBranch?: boolean }, cwd?: string, remote?: Remote): Promise<void>
    review?(ref: string, verdict: 'approve' | 'request_changes', cwd?: string, remote?: Remote): Promise<void>
    update?(ref: string, o: { title?: string; body?: string }, cwd?: string, remote?: Remote): Promise<void>
  }
  /** Diff, review threads and line comments through the CLI's generic API passthrough (fixed endpoint templates only; unverified on every host but GitHub). Absent = not offered. */
  review?: {
    diff(ref: string, cwd?: string, remote?: Remote): Promise<string>
    /** One block per thread: `<id> · <path>:<line> · open|resolved`, then its comments. */
    threads(ref: string, cwd?: string, remote?: Remote): Promise<string>
    reply(ref: string, thread: string, body: string, cwd?: string, remote?: Remote): Promise<void>
    /** on:false reopens. */
    resolve(ref: string, thread: string, on: boolean, cwd?: string, remote?: Remote): Promise<void>
    /** A comment on a line of the new side of the diff; starts a new thread. */
    lineComment(ref: string, c: { path: string; line: number; body: string }, cwd?: string, remote?: Remote): Promise<void>
  }
  /** Open the change request from the server (token hosts: the worker never holds the token, so it only pushes). Returns the change request's URL. Absent = the worker opens it with `create`. */
  open?(o: { base: string; head: string; title: string; body: string; draft: boolean }, cwd?: string, remote?: Remote): Promise<string>
  /** Merge a stack of change requests the host stacks natively: the selected one and every open layer below it (GitCafe). Absent = no native stack merge. */
  stack?: { merge(ref: string, o: { method?: 'squash' | 'merge' | 'rebase' }, cwd?: string, remote?: Remote): Promise<string>; restack?(ref: string, cwd?: string, remote?: Remote): Promise<string> }
  /** The last change-request URL the worker wrote is its claim, which the server then checks. */
  claim: RegExp
  /** Absent: Boathouse opens nothing here. */
  create?: CreateShape
  /** The sentence the worker is given for opening it. */
  contract(base: string, branch: string): string
  /** Policy rule for one command of this forge's CLI, or undefined to leave it to the generic rules. */
  rule(args: string[]): RuleResult | undefined
}

/** What the PR watch and `code_pr read` need from a forge that has no gh: the same facts prwatch.ts diffs. */
export interface ForgeRead { view: PrView; title?: string; conflict: boolean; comments: number; reviews: number; decision?: string; /** Text lines for the tool (body, notes), already short. */ lines: string[] }
export type ForgeReadResult = { ok: true; read: ForgeRead } | { ok: false; why: string }

export class ForgeRefused extends Error {}
