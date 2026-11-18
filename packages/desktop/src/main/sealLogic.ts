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
