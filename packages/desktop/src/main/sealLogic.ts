/** The Keychain-backed seal, async only: the sync safeStorage methods are deprecated in Electron 45 and gone in 46. `decryptStringAsync` reads what the old sync `encryptString` wrote. */
export interface SealBackend {
  isAsyncEncryptionAvailable(): Promise<boolean>
  encryptStringAsync(plain: string): Promise<Buffer>
  decryptStringAsync(sealed: Buffer): Promise<{ result: string }>
}
export interface Sealer { available(): Promise<boolean>; seal(plain: string): Promise<Buffer>; open(sealed: Buffer): Promise<string> }

export const makeSealer = (b: SealBackend): Sealer => ({
  available: () => b.isAsyncEncryptionAvailable(),
  seal: (plain) => b.encryptStringAsync(plain),
  open: async (sealed) => (await b.decryptStringAsync(sealed)).result,
})

/** Reads a sealed JSON store. `writable` is false when the seal is unavailable or an existing file could not be opened (Keychain denied, decrypt "temporarily unavailable", wrong key):
 * the caller must then never seal a fresh value over data it could not read, or one failed read wipes the owner's imported passwords. */
export async function openSealedJson<T extends object>(s: Sealer, read: () => Buffer | undefined, empty: () => T): Promise<{ value: T; writable: boolean }> {
  const ok = await s.available().catch(() => false)
  try {
    const bytes = read()
    return { value: bytes ? { ...empty(), ...(JSON.parse(await s.open(bytes)) as Partial<T>) } : empty(), writable: ok }
  } catch { return { value: empty(), writable: false } }
}
