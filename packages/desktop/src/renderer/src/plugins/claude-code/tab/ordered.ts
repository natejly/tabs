/** Runs async jobs one at a time in call order; a failed job does not stop the next. Each call still resolves with its own result. */
export function ordered(): <T>(job: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve()
  return (job) => { const r = tail.then(job); tail = r.catch(() => undefined); return r }
}
