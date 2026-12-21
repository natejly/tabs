import type { Catalog } from './i18n'
import ko from './locales/ko.json' with { type: 'json' }

/** Korean: every message in i18n/en.json (locales/ko.json). Text that reads the same (paths, code, product names) holds the English text; a key a release has not translated yet may be absent and shows English. */
export const KO: Catalog = ko as Catalog
