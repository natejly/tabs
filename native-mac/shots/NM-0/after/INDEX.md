# Tabs native-Mac screenshots (after)

12 images in this folder, named `<surface>__<variant>.png`. Variants: glass-light, glass-dark = Liquid Glass on; solid-light, solid-dark = Liquid Glass off. Captured by tools/capture.mjs. Isolation check: talks to own port 49001: true; any :4000: false.

Every shot is a real window capture of the app's own test window (screencapture -l <CGWindowID>), 3200x2000 px for the 1600x1000 window (Retina), so traffic lights and native vibrancy show. The window was never focused (BOATHOUSE_NO_FOCUS): the traffic lights are the inactive grey and no focused shot exists.

| file | what it shows | variant | method | caveat |
|---|---|---|---|---|
| chat-main__glass-dark.png | Sidebar and Atlas chat: long markdown reply, tool card, attachment chip, error card, pending approval, owner bubbles | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| chat-main__glass-light.png | Sidebar and Atlas chat: long markdown reply, tool card, attachment chip, error card, pending approval, owner bubbles | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| chat-main__solid-dark.png | Sidebar and Atlas chat: long markdown reply, tool card, attachment chip, error card, pending approval, owner bubbles | solid-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| chat-main__solid-light.png | Sidebar and Atlas chat: long markdown reply, tool card, attachment chip, error card, pending approval, owner bubbles | solid-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| coding-session__glass-dark.png | Coding session (fake codex, throwaway git repo): timeline | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| coding-session__glass-light.png | Coding session (fake codex, throwaway git repo): timeline | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| coding-session__solid-dark.png | Coding session (fake codex, throwaway git repo): timeline | solid-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| coding-session__solid-light.png | Coding session (fake codex, throwaway git repo): timeline | solid-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| coding-sessions-list__glass-dark.png | Sessions list (Start coding session panel) | glass-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| coding-sessions-list__glass-light.png | Sessions list (Start coding session panel) | glass-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| coding-sessions-list__solid-dark.png | Sessions list (Start coding session panel) | solid-dark | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |
| coding-sessions-list__solid-light.png | Sessions list (Start coding session panel) | solid-light | native window capture (screencapture -x -o -l) | window 1600x1000, unfocused |

## Not captured

none
