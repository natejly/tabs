/** The HTTP sign-in a Bot tab's page asked for, by webContents id. A Bot never answers it (the default is cancel); the relay's status shows it so the Bot can ask the owner. Cleared on the next navigation. */
export const botAuth = new Map<number, { host: string; isProxy: boolean; realm?: string }>()
