// Derives the tsx and node:test flags from a package's own `test` script, so
// test:scoped cannot drift from `pnpm test`. Kept apart from test-scoped.mjs
// because that file runs git and tests at import time.
export function flagsFromTestScript(script, pkg = '?') {
  if (/["'`&;|]/.test(script)) throw new Error(`${pkg}: test script has quoting or chaining, test-scoped cannot parse it: ${script}`)
  const tokens = script.split(/\s+/).filter(Boolean)
  const tsx = tokens.indexOf('tsx')
  if (tsx < 0) throw new Error(`${pkg}: test script is not a tsx run, test-scoped cannot derive flags: ${script}`)
  const rest = tokens.slice(tsx + 1)
  const t = rest.indexOf('--test')
  if (t < 0) throw new Error(`${pkg}: test script has no --test, test-scoped cannot derive flags: ${script}`)
  // pre: tsx flags (a flag's value stays next to it); post: node:test flags, globs dropped
  return { pre: rest.slice(0, t), post: rest.slice(t + 1).filter((x) => x.startsWith('-')) }
}
