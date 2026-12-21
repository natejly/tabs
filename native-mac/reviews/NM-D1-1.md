# NM-D1 review 1 (PR #1785): verdict PASS

## Acceptance
- NM-017: unit-test-only acceptance. windowLifecycle.test.ts added; warnBeforeQuit default false across protocol, server, desktop, Settings; registry name kept with `was`. Met.
- NM-019: first-frame-dark/cold-start.json shows themeSource light from 321 ms on a dark Mac; first-frame.png is white with no dark flash. Spike result is in the PR (nmd1-spikes.json). Full-screen close, zoom guard and fullscreen restore are covered by unit tests (device-untested, stated). Item 6 is a stated reason-2 deviation (L-12). Met.
- NM-020: after/chrome-metrics__*.png: light centres at 19 pt, pitch 23, x 12/35/58, toggle shares y 19, vars published (--traffic-x/-cy/-w). y 12 not 13 is justified by the measured 19 pt row line. Met.
- NM-021: popout shots (all four variants) show the unified chrome, lights at x12/y19, no second title row, no white in dark. G-15 baseline 0 and a test pins it. Met.

## Regressions
None seen in popout or chat-main after shots (glass and solid, light and dark): no clipping, no lost styles, contrast unchanged.

## Diff
Helper pages moved to light-dark() system colours (no hard-coded white window). Tests changed on purpose (frame.test lights y 12, tokens). No removed selectors found with live classes.

## Minor
- before/chrome-metrics__glass-light.png is a blank white image, so the before/after pair is not comparable (JSON is).
- Manifest popout `bg` reads #000000 and vibrancyArg null (probe artefact for vibrancy windows, not visible in shots).
- Real title-bar double click, full-screen close and Dock reopen remain device-untested.
