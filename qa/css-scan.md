# CSS lost-in-merge scan (fcaede318..c097eee62)

Method: parsed every .css under packages/desktop/src/renderer at fcaede318 and at c097eee62 (240 first-parent merges between), compared (a) class names present in any rule, (b) every (selector, property) pair, then checked the missing ones against TSX/TS at c097eee62 and against the other stylesheets.

Result: no findings. No class that is still rendered has lost all of its styling, and no rule that moved lost declarations.

Removed class names (4), all unrendered at head: .set-divider, .web-offer, .web-offer-copy, .web-offer-act. No TSX or TS references them. Dead rules were removed with their markup.

Removed selectors whose class is still rendered, each checked and covered:
- .wtb-back svg {transform: rotate(180deg)}: base used the chevron icon; head uses arrowLeft (WebToolbar.tsx:125). Rotation is correctly gone.
- .top-rail .bs-tab/.bs-list/.bs-group/.bs-x/.bs-scroll rules (toprail.css): tab chrome now lives in browserstrip.css (.bs-tab, .bs-group, .bs-x, hover/active, container queries at lines 55-62) and toprail.css. The no-drag on .top-rail .bs-tab/.bs-list was replaced by the .bs-hit overlay (toprail.css:10) plus [role=tab] no-drag (toprail.css:7). Behaviour changed by design; nothing left unstyled.
- .glass utility removed from glass.css (857a3dc7e): class is not used by any TSX at head.
- .set-nav-wrap > .splitter, .settings/.set-nav/.set-hit/.settings-body/.set-search input: the Settings page was rewritten (styles.css:1434-1534); the classes rendered by Settings.tsx and SettingsSearch.tsx all have rules. .set-hit keeps an animation plus reduced-motion outline (styles.css:1456-1459). No splitter is rendered any more.
- .web-find (flex strip to floating bar) and .wtb-file border: rewritten in stage.css:122-128 and addressbar.css:70.
- .cshell.cshell textarea: kept in composer-shell.css:5 with extra declarations.

Not detectable by this scan: value changes to a property that still exists, and cascade-order effects between files (not a loss of rules).
