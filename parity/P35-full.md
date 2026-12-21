# P35 link status bubble, infobar and toast, rest (feat/parity-p35-rest)

Rows built in this pass: chrome-visual-103 and 104 (shared InfoBar: 56 px tall, 20 px icon, 12 px gaps, message, detail, actions, close X; the Connect Google offer and the sign-in offer now use it), chrome-visual-107 (bubble widens after 1.6 s on the same link; width is one third of the page until then), chrome-visual-108 and chrome-behavior (web tab messages such as "Link copied" show in Chrome's inverse pill under the toolbar; undo toasts still go to the app toast).
Already done by #1573: chrome-behavior-083, chrome-visual-105, 106, 107 (delays, dodge, glass).
Left out: none.
Settings: none.
QA later: infobar look and stacking, Not now now reads Close (e2e feat-signin-offer.spec.ts edited, not run), toast pill position and timing, long-URL widening, light/dark/glass.
