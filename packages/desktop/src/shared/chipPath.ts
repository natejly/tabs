/** A path as a tool row shows it (absolute, or relative to the session's folder) to an absolute one; undefined when a relative path has no folder to resolve against or climbs out of it. */
export function absoluteIn(cwd: string | undefined, file: string): string | undefined {
  if (!file || file.includes('\0')) return undefined
  if (file.startsWith('/')) return file
  if (!cwd || file.split('/').includes('..')) return undefined
  return `${cwd.replace(/\/+$/, '')}/${file.replace(/^\.\//, '')}`
}

