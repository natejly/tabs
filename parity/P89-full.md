# P89 Floating preview over chat (browser-preview-32), full pass

Built (row browser-preview-32):
- Float button on owner Browser tabs (WebToolbar) and Bot tabs (BrowserTab toolbar) floats the tab over the chat as a mini player: default 320 px wide, min 240x150, draggable by its header, resizable from all edges and corners, kept inside the chat area and above the composer (measured, follows the composer as it grows), position and size remembered (localStorage boathouse.floatPreview).
- Dock back (header button, double-click the header, or choosing the tab in the strip) returns it to the Stage; Close closes the tab.
- Setting "Auto-show floating preview" (autoFloatPreview, default off; Browser settings page, registry id general.auto-float-preview): a page a Bot opens floats, and hiding the Stage floats its front page tab.
- Implementation: lib/floatGeometry.ts (pure, unit tested), lib/floatPreview.ts (store), components/FloatingPreview.tsx + floatpreview.css; Stage.tsx's Item portals the tab's view into the float body, so a Bot's webview follows its slot there.

Left out: none.

Settings added: autoFloatPreview = false.

QA should check: floating an owner tab reloads the page (the webview is re-parented); floating a Bot tab keeps the live page; drag/resize clamps; composer growth pushes the player up; Liquid Glass look; toolbar hidden in the float (dock to get it back); Auto-show with a Bot opening a page and with hiding the Stage (Mod+I); closing the tab while floating; switching Bots (float shows only over its own Bot).
