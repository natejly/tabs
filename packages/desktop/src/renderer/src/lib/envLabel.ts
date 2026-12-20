/** Which build this is, for the Dev and Nightly marker: a dev-server run is "Dev", a prerelease tagged nightly is "Nightly", a release is null. */
export function envLabel(version: string, devServer: boolean): 'Dev' | 'Nightly' | null {
  if (devServer) return 'Dev'
  return /nightly/i.test(version) ? 'Nightly' : null
}
