import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lowFx } from '../renderer/src/lib/lowFx'

const of = (name: string | null, override?: string) => lowFx(override, () => name)

test('software renderers and no GL context switch the low-effects mode on', () => {
  for (const r of ['Google SwiftShader', 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)', 'llvmpipe (LLVM 17.0.6, 256 bits)', 'ANGLE (Mesa, softpipe, OpenGL 4.5)']) assert.equal(of(r), true, r)
  assert.equal(of(null), true)
})

test('a graphics card does not', () => {
  for (const r of ['ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 (KBL GT2), OpenGL 4.6)', 'Apple M3', 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)']) assert.equal(of(r), false, r)
})

test('BOATHOUSE_LOWFX wins over the renderer, which is then never asked', () => {
  const never = () => { throw new Error('asked') }
  assert.equal(lowFx('1', never), true)
  assert.equal(lowFx('0', never), false)
  assert.equal(of('llvmpipe', ''), true)
})
