# G1c: Liquid Glass chat header, composer, bubbles and scroll edge

**What changed** (all only while Liquid Glass is on; off is untouched)
- Scroll edge: `.g-edge top/bottom` strips are the first children of `.chat`; the transcript scrolls under them (padding follows the header and `--composer-h`). The solid backing strips are hidden (kept under Reduce Transparency).
- Header: when a chat renders its own header (`.chat-bar`), it is a `.g-bar` floating 3px from the top, actions as `.g-round`, always visible. In the current shell the name pill lives in the top rail (`bare`), so no bar renders there.
- Composer: `ComposerShell` renders `cshell-lead` (round +, mode chip), `cshell-field` (`.g-capsule`: chips, attachments, text), `cshell-trail` (Send/Stop as `.g-round.accent`, Queue / New request pills) and `cshell-meta` (model, effort, context pills, shown only while focused, with text or a menu open). Props unchanged, every control kept.
- Owner bubbles: `--glass-accent` fill, `--glass-on-accent` text, radius 18. Bot replies are unbubbled on the solid panel (their raised surface is removed under glass).
- Jump-to-latest is a `.g-round.lg` above the composer; plan dock loses its blur.
- Docs: Chat paragraph in the Materials section (`scripts/ui-reference.ts`, regenerated `docs/ui/REFERENCE.md`).

**Settings**: none added (uses G1a's `liquidGlass`, `glassOpacity`).

**Files**: `renderer/src/liquid-chat.css`, `components/Chat.tsx`, `Composer.tsx`, `ComposerShell.tsx`, `scripts/ui-reference.ts`, `docs/ui/REFERENCE.md`.

**Screenshots**: `/Users/natejly/Desktop/personal-agent/audit-1219/design/build/G1c/chat-{dark,light,midnight,dark-off}.png`.

**Checks**: desktop typecheck: one error (ModelSelect.tsx:45) from origin/build, not in files touched. design-tokens, uiReference, uiRatchet tests: only failures already on build; the new "glass is gated" test passes.

**QA later**: split view (strips are not limited to the focused chat, so more than 3 blur layers are possible); slash popup and menus over the bottom strip; crew header toggle look; Reduce Transparency; light-theme pill contrast (mode/Queue pills nearly invisible on white); bar look in layouts that render `.chat-bar`; Bot reply look without bubbles; other plugin composers (ComposerShell users) layout; narrow widths.
