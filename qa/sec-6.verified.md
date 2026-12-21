# sec-6 verified (c097eee6)
- sec-6-01 confirmed high: remote.ts:117 regex is prefix-only (no $ / no metachar check); run() with noSandbox spawns shell:true unsandboxed (procs.ts:96). Needs host-accept on + code-scoped token.
- sec-6-02 refuted: code-scope token only reaches '/api/botcomputer/host/' (index.ts:51, scopeAllows auth.ts:77); host-accept is outside it. A via/owner-grant device is unscoped and already has owner-class power. Residual nit: ownerDirect would be tidier.
- sec-6-03 confirmed low: no bwrap -> plain shell:true as host user; status reports isolation 'policy'; opt-in toggle. Copy/second-setting suggestion stands.
- sec-6-04 confirmed medium->low: code itself marks it a ponytail heuristic; regex misses socket/openssl/socat/scripts.
- sec-6-05 plausible low: summary slices 300, stored 4000 (exec.ts actionItem); other card surfaces not checked.
- sec-6-06 confirmed low (partly): box-provision missing returns code 3, accepted (docker.ts:431), iso=false, so no fail-closed; caps: only NET_RAW/SYS_ADMIN dropped plus no-new-privileges.
- sec-6-07 plausible nit: docker.ts:405 -v host:dest string.
