import type { Catalog } from './i18n'
import pt_br from './locales/pt-BR.json' with { type: 'json' }

/** Brazilian Portuguese: every message in i18n/en.json (locales/pt-BR.json). Text that reads the same (paths, code, product names) holds the English text; a key a release has not translated yet may be absent and shows English. */
export const PT_BR: Catalog = pt_br as Catalog
