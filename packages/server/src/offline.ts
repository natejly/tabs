/** A server started with TABS_FAKE_PROVIDER=1 (e2e, chaos, audit rigs) keeps to its own data root: no container runtime, no claude, no network. Unset in production, so nothing changes there. */
export const offline = (): boolean => process.env.TABS_FAKE_PROVIDER === '1'
