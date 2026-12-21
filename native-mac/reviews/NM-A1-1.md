# NM-A1 review 1 (PR #1781)

Verdict: pass. Reviewed a sample of the after/before pairs, not every variant: chat-main glass-light (after and before), chat-main solid-dark, composer glass-dark, settings-appearance solid-dark. I also read manifest.jsonl style probes and the diff file list. The remaining variants were not opened, so I did not confirm them.

## Rows
- NM-001: SF glyph shapes in every shot read, no Inter. Probe: bodyFont `system-ui, sans-serif`, fontFacesLoaded [], fontFaceRules 0. Mono renders as Menlo. Met.
- NM-003: light panels are neutral (#fff, #f5f5f5, separator #0000001a); the beige and blue tints are gone. Dark uses #1e1e1e-family surfaces. Labels are alphas (#000000d8, #0000007f). --hairline 0.5px is defined. I could not confirm 0.5pt hairlines at the displayed zoom. Met.
- NM-004: Approve, owner bubbles, send button and Settings segmented control are #007AFF-based in glass and solid, light and dark. Atlas row selection reads as selectedContent blue. Met.
- NM-006: composer focused in glass-dark shows a ~3px translucent accent band hugging the control radius. No indigo --info ring remains. Met.
- NM-008: buttons and fields radius 6, cards about 10, flat cards and tab strips, panel concentric with the window corner (--window-r 21). Met.
- NM-009: tokens --ctl-h-* exist (medium 24). Applying them to controls is deferred to NM-029..033 by design.

## Blocking
None.

## Minor
- Probe `linkColor` is rgba(0,0,0,.847), which is not --link (#0068da). The probe likely hit a non-link anchor. Add a link-bearing fixture so the "a colour equals --link" assertion is demonstrated.
- Chrome buttons still measure 32px, weight 500 (button probe). The size and weight changes are owned by NM-002/029; do not close NM-009 as visible until those land.
- Body is still 15px (NM-002, out of scope). Text looks large next to Finder until then.
- Settings nav selected row in solid-dark is a neutral grey wash, not --sel-bg. That is NM-005 territory.
- Settings > Appearance > Community themes shows an empty bordered square left of the "Most downloaded" select (settings-appearance__solid-dark.png). Check whether it predates the PR.
- PR notes the label colours lag `themeSource`. Only the accent is applied live; the rest is the CSS HIG table. Acceptable and documented.
- Diff: pinned tests were rewritten on purpose (radius, ring, approve button, presets) and removed selectors are replaced rather than dropped. I found no hard-coded hex in the sampled styles.css/primitives/stage.css additions. I did not read the full diff.
