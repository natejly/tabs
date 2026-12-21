# P51 rest: site info bubble, security label and permissions UI

Branch feat/parity-p51-rest (first pass: #1576).

## Rows built in this pass
- chrome-behavior-096: crossed-out icon per permission the owner blocked for the page's site, beside the address (`BlockedPerms` in SiteInfo.tsx); its menu: Always allow, Keep blocking, Ask again. Refreshes on navigation and on any change in the bubble or prompt.
- chrome-behavior-075: permission-blocked icons (same component); the zoom chip already shipped in P34 (#507d12e34).
- chrome-behavior-095 (rest): the permission prompt is now a card anchored under the lock icon (not the bar under the toolbar); a click elsewhere does not answer it, Esc still dismisses, 500 ms click guard kept.
- chrome-visual-081: zoom chip (P34) and blocked-permission icons now sit beside the address.

## Left out
- chrome-visual-081 / chrome-behavior-075 (bookmark star): reason 4, P94 (feat/parity-p94) owns the bookmark store and star and has not merged (no merged PR for that head). Share and install icons: no feature behind them in Tabs to point at.

## Settings
None.

## QA later
- Camera/location request on an https page: the card appears under the lock; Allow, Allow this time, Block, Esc work; clicking the page does not answer.
- Block a permission: crossed-out icon appears beside the address; its menu allows it; Settings > Browser matches.
- While typing in the address (lock hidden) the card hides and returns on blur. Liquid Glass on/off.
- Typecheck: only the baseline ModelSelect error.
