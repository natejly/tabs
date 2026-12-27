// BOATHOUSE_* env vars from before the rename still work: read under the TABS_* name (same rule as packages/protocol/src/envcompat.ts, which plain scripts cannot import).
for (const k of Object.keys(process.env)) if (k.startsWith('BOATHOUSE_')) { process.env[`TABS_${k.slice(10)}`] ||= process.env[k]; delete process.env[k] }
