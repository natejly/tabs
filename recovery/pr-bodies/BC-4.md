# BC-4: read any app through accessibility, act by element, image :4

Stacked on BC-3 (`feat/bc-3-input-windows`): merge BC-3 first, then this. Branch `feat/bc-4-a11y`. Spec: `audit-1219/qa/fix-BC-4.md`.

## Round 2
The native login, payment and send guard no longer passes when no look is registered (turn start, first look, new window): it asks the box, and a box that cannot answer is `send`. `box-a11y at` and `focus` report `truncated`; a capped walk with no node is `send` (password guard: unknown). `at` checks the active window first.

## What changed and why

The Bot could only read Chromium (the page map). Every other window was pixels. Now every native window in the box with an accessibility tree is read through AT-SPI, merged after the page map into one numbered list, and the Bot can act on an element by number (press, focus, set text, select) instead of guessing coordinates. Login, payment, send and password are decided from the tree, so the safety rules cover native apps too.

- **Image :4** (`docker/box-display`): `at-spi2-core dbus dbus-x11 python3-gi gir1.2-atspi-2.0`; `box-a11y-bus` starts one private session and accessibility bus per user (`box` for the Bot's apps, `chrome` for the screen and Chromium), in a mode-700 directory inside that user's home, unix sockets only; `box-a11y` reads and acts (JSON out, text for `set_text` on stdin only, password nodes give no value and refuse `set_text`); the Chromium broker gains exactly one flag, `--force-renderer-accessibility`. No shared bus or group, no sudo, no port, no `EXPOSE`, base digest and hardening unchanged.
- **`plugins/computer/a11y.ts`**: strict parser (drops bad nodes, caps again, redacts), merged look with `Look #k`, stale check (`Element [n] is now X, not Y. Take a new look.`), both buses queried in parallel as `chrome` and `box`.
- **`tool.ts`**: new actions `press_element`, `focus_element`, `set_text`, `select_element`, optional `label`; `click_element` and `type_element` try the accessibility verb first and fall back to a centre click. Description says to prefer element actions to coordinates.
- **`password.ts`**: facts from a tree node feed the existing classifier; the stricter of the page and the tree wins; a native window that has a tree but cannot answer fails closed to `send`; an unlabelled pressable control is `send`; the password guard also asks the tree, so BC-2's refusal covers native apps.
- **Browser policy**: `chrome://password-manager/*` is blocked.
- **BC-3 carry-overs**: middle `mouse_down`/`mouse_up` is a paste (password guard first); held keys and window ids are forgotten at turn end, Bot delete and box reset or stop (held keys are released at turn end); `key_up Shift_L` releases `shift`; xdotool command words are not key names.

Finding ids: BC4-1 to BC4-7, BC4-8 (unverified, owner QA), BC4-m1 to BC4-m4.

## Tests

- New `a11y.test.ts` (20) and `a11y-tool.test.ts` (13), plus changes to `image-bc3.test.ts`, `input-actions.test.ts` (the fake answers the helper) and the tag strings in `apple-container`, `isolation.docker`, `chromeimport` tests.
- Each fix has a test that fails without it; commands and results are in `audit-1219/handoff/BC-4.md`.
- Server typecheck clean. `pnpm test:scoped --no-e2e`: only the 3 slots tests that already fail on build remain.

## What the owner will notice

- `pnpm box:build` builds `boathouse-box-display:4`; press Update in Settings > Computer on each Bot. Until then a Bot's look says there is no accessibility tree on its computer and everything else works as before.
- Screenshots of a native window now come with a numbered element list under the page map.
- Native login, payment and send controls ask like web ones do; a password field in a native app refuses typed text.

## Not verified here (owner QA)

No Docker daemon, no AT-SPI and no `gi` module on this Mac, so these could not run: the image build; `box-a11y` and `box-a11y-bus` themselves (syntax-checked only); whether `--force-renderer-accessibility` alone gives Chromium nodes (if not, the page map stays the web source and nothing breaks); real role names, VTE text, lxterminal, pcmanfm and GTK dialogs under Xvfb; that `at-spi-bus-launcher` honours the per-user runtime directory. The gated `a11y.docker.test.ts` was not written for that reason. Manual lines: `pnpm box:build` then Update; a real model creates a folder in pcmanfm by element only; `chrome://password-manager` is blocked; BC-3 real-box checks (xclip, mousepad, gtk-launch, xdotool shapes) still pass; `isolation.docker.test.ts` with `BOATHOUSE_DOCKER_TESTS=1` still passes and the `box` user cannot see Chromium's nodes.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
