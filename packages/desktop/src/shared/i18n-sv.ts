import type { Catalog } from './i18n'
import sv from './locales/sv.json' with { type: 'json' }

/** Swedish: every message in i18n/en.json (locales/sv.json). Text that reads the same (paths, code, product names) holds the English text; a key a release has not translated yet may be absent and shows English. */
export const SV: Catalog = sv as Catalog
