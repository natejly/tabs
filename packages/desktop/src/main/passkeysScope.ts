import { basename } from 'node:path'
import { WEB_PARTITION } from '../shared/webUrl'

/** Platform passkeys are global in Electron (shared by every session), so the scoping lives here: only the owner's Browser tab session may use WebAuthn. */
const OWNER_DIR = WEB_PARTITION.replace(/^persist:/, '')
/** Allow-list on the on-disk partition name: Bot (`persist:bot-*`), Preview and in-memory partitions (no storagePath) all fall to deny. */
export const webauthnAllowed = (storagePath?: string | null): boolean => !!storagePath && basename(storagePath) === OWNER_DIR

/** Policy header that makes `navigator.credentials` publickey calls fail in every frame of the document, whatever the page's own policy says. */
export const DENY_WEBAUTHN = { 'Permissions-Policy': ['publickey-credentials-get=(), publickey-credentials-create=()'] }
