/** Software rendering (no graphics card): the moving extras cost frames there, so <html data-lowfx> switches them off. Fills, reveals and tooltips stay. */

/** `override` is BOATHOUSE_LOWFX ('1' on, '0' off); otherwise `renderer` decides, null meaning there is no GL context at all. */
export const lowFx = (override: string | undefined, renderer: () => string | null): boolean => {
  if (override === '1' || override === '0') return override === '1'
  const r = renderer()
  return r === null || /swiftshader|llvmpipe|softpipe/i.test(r)
}

function glRenderer(): string | null {
  const gl = document.createElement('canvas').getContext('webgl')
  if (!gl) return null
  const ext = gl.getExtension('WEBGL_debug_renderer_info')
  const name = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER))
  gl.getExtension('WEBGL_lose_context')?.loseContext() // asked once; the context is not needed again
  return name
}

export function applyLowFx(): void {
  document.documentElement.toggleAttribute('data-lowfx', lowFx(window.desktop?.environment.lowFx, glRenderer))
}
