import type { Catalog } from './i18n'
import zh_hans from './locales/zh-Hans.json' with { type: 'json' }

/** Simplified Chinese: every message in i18n/en.json (locales/zh-Hans.json). Text that reads the same (paths, code, product names) holds the English text; a key a release has not translated yet may be absent and shows English. */
export const ZH_HANS: Catalog = zh_hans as Catalog
