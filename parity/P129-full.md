# P129 Open VSX themes, environment themes and agent restyle (full pass)
Branch feat/parity-p129 (no earlier PR). Rows settings-misc-13, settings-misc-15, settings-misc-16.

## Rows built
- settings-misc-13: Settings > Appearance > Community themes. Search Open VSX (category Themes; Popular on open; sort by downloads, rating, newest, relevance; Show more), Install / Update / Installed, Source link. One extension installs as a collection of variants (contributes.themes, `include` chains folded, unsafe paths skipped and reported); each variant is a custom theme, selectable and removable; "Installed collections" can be removed whole. Server plugin `themes` makes the only network calls (open-vsx.org, URLs built from validated names). Update keeps variant ids and drops variants the new version removed (falling back to the stock theme if in use).
- settings-misc-15: themes folder `<data root>/themes/<id>.json` (T3 full export, T3 minimal name/appearance/canvas/accent, or a VS Code theme) with optional `<id>.jpg|png|webp` (16 MB, sniffed by bytes) exposed as `--theme-background-image` (painted on body behind translucent surfaces). `tabs theme list|show|set <id|file> [--id --image]|clear`. `set` writes the theme into the owner's custom themes (source env) and picks it, so every connected client switches once through the settings stream. Settings > Appearance > Themes on this computer: Use, Follow, Duplicate.
- settings-misc-16: Bot tool `restyle_app` in the `themes` plugin (off by default per Bot, Plugins page "Restyle the app"): name, appearance, canvas, accent, optional colour roles, CSS, Library background image. Surface host_write, so it always shows an approval card; external CSS refused. Owner edits win: saving in the theme editor drops the env source, and a hand-edited copy is never overwritten by a later `set`.

## Rows left out
None.

## Settings added
No new stored keys. `customThemes[].source` (openvsx or env) validated server-side. Registry rows appearance.community-themes, appearance.environment-themes. Replaced the P64 vars-only `/api/tabscli/theme` routes (never consumed) with `/api/themes/*`.

## What QA should check later
- Real Open VSX search/install (only fakes were exercised): a multi-variant theme, an `include` theme, Update after a version bump.
- `tabs theme set` with a file plus image against a running server; windows switch once, a later manual pick sticks; background image visible with Liquid Glass on.
- Bot restyle card in chat; image from the Library; CSS refusal message.
- Settings freeze/pages tests that already fail on build were not touched.
