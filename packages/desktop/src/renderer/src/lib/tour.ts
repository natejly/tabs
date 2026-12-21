/** Hand-off to the Apps page: which app to open on arrival (read once), and whether to start its connect flow. */
let pending: { id: string; connect: boolean; account?: string } | null = null
export const openAppNext = (id: string, connect = false, account?: string): void => { pending = { id, connect, ...(account ? { account } : {}) } }
export const takeOpenApp = (): { id: string; connect: boolean; account?: string } | null => { const p = pending; pending = null; return p }

/** Hand-off to Settings > Integrations: the catalog id whose card opens on arrival (read once). */
let integrationNext: string | null = null
export const openIntegrationNext = (id: string): void => { integrationNext = id }
export const takeIntegration = (): string | null => { const v = integrationNext; integrationNext = null; return v }

/** Hand-off to Settings > Activity: open with the Automated filter on (read once). */
let automatedNext = false
export const openAutomatedNext = (): void => { automatedNext = true }
export const takeAutomated = (): boolean => { const v = automatedNext; automatedNext = false; return v }
