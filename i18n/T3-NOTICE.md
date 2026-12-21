# T3 Code translation notice

Translations in `t3seed/*.json` are copied from T3 Code's web app catalogs (`apps/web/src/i18n/translations/<locale>.json`, keyed by hash, with `en.json` giving each hash's English source). A Tabs key is seeded only where T3's English source text is exactly the Tabs English text and both are plain strings (no placeholders).

- Project: T3 Code, T3 Tools Inc.
- Commit: 338f08bc9efa54238c9198f1d43aeb2794aa3940 (2026-12-19), read from /Users/natejly/Desktop/personal-agent/refs/t3code
- License: MIT, file `LICENSE` at the repository root (Copyright (c) 2026 T3 Tools Inc.)
- Languages seeded: de, fr, ja, ko, pl, pt-BR, ru, sv, zh (as `zh-Hans`). 837 keys each.

Reusing them requires this notice in Tabs's third-party notices (`THIRD_PARTY_NOTICES.md`, section "T3 Code (T3 Tools Inc.)" already exists; add "interface translations in `packages/desktop/src/shared/locales/*.json` are seeded from T3 Code's catalogs" and keep the license text below).

## License text

MIT License

Copyright (c) 2026 T3 Tools Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
