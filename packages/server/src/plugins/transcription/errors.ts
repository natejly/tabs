/** A plain-sentence failure the routes can show. Never carries the key or an upstream body. */
export class TranscriptionError extends Error {
  /** `auth`: the upstream refused the key (401/403). A stand-in must not hide that. */
  constructor(public status: number, public code: 'no_key' | 'provider' | 'empty', message: string, public auth = false) {
    super(message)
  }
}

/** Map an upstream status (and, for 429, whether it is a quota problem) to a plain sentence. */
export function upstreamError(status: number, quota = false): TranscriptionError {
  const m =
    status === 401 || status === 403 ? "OpenAI didn't accept the key. Check it in Apps." :
    status === 429 ? (quota ? 'OpenAI said the key is out of credit.' : 'OpenAI is rate limiting this key. Try again in a minute.') :
    status >= 500 ? 'OpenAI had a problem. Try again shortly.' :
    `OpenAI couldn't handle that request (error ${status}).`
  return new TranscriptionError(502, 'provider', m, status === 401 || status === 403)
}
export const unreachable = (): TranscriptionError => new TranscriptionError(502, 'provider', "Couldn't reach OpenAI. Check the internet connection.")

/** Whether a 429 body says the account is out of credit. Only the verdict leaves this function. */
export async function isQuota(res: Response): Promise<boolean> {
  try { return /insufficient_quota/.test(await res.text()) } catch { return false }
}
