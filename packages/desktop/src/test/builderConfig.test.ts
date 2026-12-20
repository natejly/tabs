import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

const KEYS = ['BOATHOUSE_LOCAL_SIGN', 'CSC_NAME', 'CSC_LINK', 'APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID', 'APPLE_API_KEY', 'APPLE_API_KEY_ID', 'APPLE_API_ISSUER']
let n = 0
/** The mac block electron-builder would see under `env` (the config reads process.env at import time). */
async function mac(env: Record<string, string>): Promise<{ hardenedRuntime: boolean; notarize: boolean; entitlements: string; entitlementsInherit: string }> {
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]))
  for (const k of KEYS) delete process.env[k]
  Object.assign(process.env, env)
  try { return (await import(`${pathToFileURL(resolve(import.meta.dirname, '../../electron-builder.config.mjs')).href}?n=${n++}`)).default.mac }
  finally { for (const k of KEYS) saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]) }
}
const local = { BOATHOUSE_LOCAL_SIGN: '1', CSC_NAME: 'Grain Local Signing' }

test('hardened runtime is off only for the self-signed local identity package.mjs picks', async () => {
  assert.equal((await mac(local)).hardenedRuntime, false)
  assert.equal((await mac({})).hardenedRuntime, true)
})

test('a stray BOATHOUSE_LOCAL_SIGN never drops it for a real identity or a notarized build', async () => {
  for (const env of <Record<string, string>[]>[
    { BOATHOUSE_LOCAL_SIGN: '1' },
    { BOATHOUSE_LOCAL_SIGN: '0', CSC_NAME: 'Grain Local Signing' },
    { BOATHOUSE_LOCAL_SIGN: '1', CSC_NAME: 'Developer ID Application: X (TEAM123)' },
    { ...local, CSC_LINK: '/tmp/cert.p12' },
    { ...local, APPLE_API_KEY: 'k.p8', APPLE_API_KEY_ID: 'id', APPLE_API_ISSUER: 'iss' },
    { ...local, APPLE_ID: 'a', APPLE_APP_SPECIFIC_PASSWORD: 'p', APPLE_TEAM_ID: 't' },
  ]) {
    const m = await mac(env)
    assert.equal(m.hardenedRuntime, true, JSON.stringify(env))
  }
  assert.equal((await mac({ CSC_LINK: '/tmp/cert.p12', APPLE_API_KEY: 'k.p8', APPLE_API_KEY_ID: 'id', APPLE_API_ISSUER: 'iss' })).notarize, true)
})

test('entitlements do not depend on the environment and never widen library validation or DYLD', async () => {
  const { readFileSync } = await import('node:fs')
  for (const env of <Record<string, string>[]>[{}, local, { CSC_LINK: '/tmp/cert.p12' }]) {
    const m = await mac(env)
    assert.equal(m.entitlements, 'build/entitlements.mac.plist')
    assert.equal(m.entitlementsInherit, 'build/entitlements.mac.plist')
  }
  for (const f of ['entitlements.mac.plist', 'entitlements.computeruse.plist']) {
    const plist = readFileSync(resolve(import.meta.dirname, '../../build', f), 'utf8').replace(/<!--[\s\S]*?-->/g, '')
    for (const bad of ['disable-library-validation', 'allow-dyld-environment-variables', 'allow-unsigned-executable-memory', 'get-task-allow', 'disable-executable-page-protection']) assert.ok(!plist.includes(bad), `${f}: ${bad}`)
  }
})

test('sign hook: ad-hoc only when package.mjs chose an unsigned build, else fails closed', async () => {
  const hook = (await import(pathToFileURL(resolve(import.meta.dirname, '../../build/sign.mjs')).href)).default
  const keys = ['CSC_NAME', 'CSC_LINK', 'CSC_IDENTITY_AUTO_DISCOVERY']
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]))
  try {
    const run = (env: Record<string, string>) => { for (const k of keys) delete process.env[k]; Object.assign(process.env, env); return hook({ app: '/nonexistent.app' }) }
    await assert.rejects(run({}), /fail closed/)
    await assert.rejects(run({ CSC_NAME: 'Typo', CSC_IDENTITY_AUTO_DISCOVERY: 'false' }), /fail closed/)
    await assert.rejects(run({ CSC_LINK: '/x.p12', CSC_IDENTITY_AUTO_DISCOVERY: 'false' }), /fail closed/)
    // the unsigned-build path reaches codesign (which fails on the missing bundle), not the fail-closed throw
    await assert.rejects(run({ CSC_IDENTITY_AUTO_DISCOVERY: 'false' }), (e: Error) => !/fail closed/.test(e.message))
  } finally { for (const k of keys) saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]) }
})
