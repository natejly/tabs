export class GitRefused extends Error {}
/** Allowlisted git wrapper (see spec). Not implemented yet. */
export async function git(_cwd: string, _args: string[], _o: { timeout?: number } = {}): Promise<string> {
  throw new Error('not implemented')
}
