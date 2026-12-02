// Split from parse.ts so the main thread can throw/catch these without loading mammoth, unpdf and xlsx (those load on first extract).
/** `limit`: the worker ran out of its heap cap; the file is fine, it is just too big to read here. */
export type ErrCode = 'password' | 'timeout' | 'corrupt' | 'limit'
export class ExtractError extends Error {
  constructor(public code: ErrCode, message: string) { super(message) }
}
