/** What a page's passkey request carries to main, and what main answers. Binary values travel as base64url text. */
export interface PasskeyCreateReq {
  rpId?: string; rpName: string; userId: string; userName: string; displayName: string; challenge: string; algs: number[]; exclude: string[]
  attachment?: string; uv: string; credProps: boolean
}
export interface PasskeyGetReq { rpId?: string; challenge: string; allow: string[]; uv: string }
/** `native`: Tabs has nothing to say here, the browser's own handling runs (a security key). */
export type PasskeyAnswer =
  | { t: 'native' }
  | { t: 'error'; name: 'NotAllowedError' | 'InvalidStateError' | 'SecurityError'; message: string }
  | { t: 'created'; id: string; clientData: string; authData: string; attestation: string; publicKey: string; alg: number; credProps: boolean }
  | { t: 'signed'; id: string; clientData: string; authData: string; signature: string; userHandle: string }
export interface PasskeyBridge {
  create(reqId: string, r: PasskeyCreateReq): Promise<PasskeyAnswer>
  get(reqId: string, r: PasskeyGetReq): Promise<PasskeyAnswer>
  /** The page gave up (its AbortSignal fired): the prompt goes away. */
  cancel(reqId: string): void
}

/**
 * Runs in the page's own world (executeInMainWorld), so it must not use anything outside itself. It hands a page's `navigator.credentials` passkey calls to Tabs and builds the
 * objects a page expects back. Nothing here is trusted: main takes the site from the frame that asked, never from the page, and every key stays in main.
 */
export function passkeyPage(bridge: PasskeyBridge): void {
  const CC = window.CredentialsContainer, PKC = window.PublicKeyCredential
  if (!CC || !PKC || !window.isSecureContext) return
  const nativeCreate = CC.prototype.create, nativeGet = CC.prototype.get
  const enc = (v: BufferSource): string => {
    const u = ArrayBuffer.isView(v) ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : new Uint8Array(v)
    let s = ''
    for (const b of u) s += String.fromCharCode(b)
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  }
  const dec = (s: string): ArrayBuffer => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)).buffer
  const own = (o: object, props: Record<string, unknown>) => { for (const k of Object.keys(props)) Object.defineProperty(o, k, { value: props[k], enumerable: true, configurable: true }) }
  let n = 0
  const ask = (call: (id: string) => Promise<PasskeyAnswer>, signal?: AbortSignal | null): Promise<PasskeyAnswer> => new Promise((resolve, reject) => {
    const id = `${Date.now().toString(36)}-${++n}`
    const abort = () => { bridge.cancel(id); reject(signal!.reason) }
    signal?.addEventListener('abort', abort, { once: true })
    call(id).then(resolve, () => resolve({ t: 'native' })).finally(() => signal?.removeEventListener('abort', abort))
  })
  const credential = (r: Extract<PasskeyAnswer, { t: 'created' | 'signed' }>): PublicKeyCredential => {
    const ext = r.t === 'created' && r.credProps ? { credProps: { rk: true } } : {}
    const response = Object.create((r.t === 'created' ? AuthenticatorAttestationResponse : AuthenticatorAssertionResponse).prototype)
    own(response, { clientDataJSON: dec(r.clientData) })
    if (r.t === 'created') {
      own(response, { attestationObject: dec(r.attestation), getAuthenticatorData: () => dec(r.authData), getPublicKey: () => dec(r.publicKey), getPublicKeyAlgorithm: () => r.alg, getTransports: () => ['internal'] })
    } else own(response, { authenticatorData: dec(r.authData), signature: dec(r.signature), userHandle: dec(r.userHandle) })
    const json = r.t === 'created'
      ? { clientDataJSON: r.clientData, attestationObject: r.attestation, authenticatorData: r.authData, publicKey: r.publicKey, publicKeyAlgorithm: r.alg, transports: ['internal'] }
      : { clientDataJSON: r.clientData, authenticatorData: r.authData, signature: r.signature, userHandle: r.userHandle }
    const c = Object.create(PKC.prototype)
    own(c, {
      id: r.id, rawId: dec(r.id), type: 'public-key', authenticatorAttachment: 'platform', response, getClientExtensionResults: () => ({ ...ext }),
      toJSON: () => ({ id: r.id, rawId: r.id, type: 'public-key', authenticatorAttachment: 'platform', response: json, clientExtensionResults: { ...ext } }),
    })
    return c
  }
  const settle = (r: PasskeyAnswer, native: () => Promise<Credential | null>): Promise<Credential | null> | Credential => {
    if (r.t === 'native') return native()
    if (r.t === 'error') throw new DOMException(r.message, r.name)
    return credential(r)
  }
  const create = async function create(this: CredentialsContainer, o?: CredentialCreationOptions): Promise<Credential | null> {
    const native = () => nativeCreate.call(this, o)
    const p = o?.publicKey
    if (!p || o.signal?.aborted || (o as { mediation?: string }).mediation === 'conditional') return native()
    let req: PasskeyCreateReq
    try {
      const sel = p.authenticatorSelection
      req = {
        ...(p.rp.id !== undefined ? { rpId: String(p.rp.id) } : {}), rpName: String(p.rp.name), userId: enc(p.user.id), userName: String(p.user.name), displayName: String(p.user.displayName ?? ''), challenge: enc(p.challenge),
        algs: [...p.pubKeyCredParams].filter((x) => x.type === 'public-key').map((x) => Number(x.alg)), exclude: [...(p.excludeCredentials ?? [])].map((x) => enc(x.id)),
        ...(sel?.authenticatorAttachment ? { attachment: String(sel.authenticatorAttachment) } : {}), uv: String(sel?.userVerification ?? 'preferred'), credProps: p.extensions?.credProps === true,
      }
    } catch { return native() } // not a request we can read: the browser words the error
    return settle(await ask((id) => bridge.create(id, req), o.signal), native)
  }
  const get = async function get(this: CredentialsContainer, o?: CredentialRequestOptions): Promise<Credential | null> {
    const native = () => nativeGet.call(this, o)
    const p = o?.publicKey
    if (!p || o.signal?.aborted || o.mediation === 'conditional') return native()
    let req: PasskeyGetReq
    try {
      req = { ...(p.rpId !== undefined ? { rpId: String(p.rpId) } : {}), challenge: enc(p.challenge), allow: [...(p.allowCredentials ?? [])].map((x) => enc(x.id)), uv: String(p.userVerification ?? 'preferred') }
    } catch { return native() }
    return settle(await ask((id) => bridge.get(id, req), o.signal), native)
  }
  const put = (o: object, k: string, value: unknown) => Object.defineProperty(o, k, { value, writable: true, enumerable: true, configurable: true })
  put(CC.prototype, 'create', create)
  put(CC.prototype, 'get', get)
  // A site asks these before it offers a passkey. Autofill-style requests are not offered, so a site that checks shows its passkey button instead.
  put(PKC, 'isUserVerifyingPlatformAuthenticatorAvailable', async () => true)
  put(PKC, 'isConditionalMediationAvailable', async () => false)
  const caps = (PKC as unknown as { getClientCapabilities?: () => Promise<Record<string, boolean>> }).getClientCapabilities
  if (caps) put(PKC, 'getClientCapabilities', async () => ({ ...(await caps.call(PKC)), conditionalGet: false, conditionalCreate: false, passkeyPlatformAuthenticator: true, userVerifyingPlatformAuthenticator: true }))
}
