# Boathouse guide

What Boathouse can do, so you can ask the Bot about it.

## Vault

Vault keeps secrets (API keys, passwords, cards) that a Bot can use without ever seeing them.

- Open Apps, then Vault. Add a secret: a name, a kind, the value, which tools may use it (for example `vault_http` or `box_shell`) and which sites it may be sent to. Turn Vault on for each Bot under "Used by".
- The Bot writes `{{vault:name}}` where the secret goes, in a `vault_http` header or body or in a `box_shell` command. The server swaps in the real value at the last moment. The value never appears in the chat, the transcript, logs or tool results.
- By default each use asks you first. "Use without asking" skips the prompt (never for cards, and never when the Bot just read untrusted content).
- Touch ID: revealing a secret, any card, and any secret marked "Require Touch ID" needs Touch ID on your Mac. There is no "Always allow" for these, and a remote client cannot approve them. Off a Mac, a confirm dialog stands in.
- The Bot can ask to save a secret with `vault_request`: you type the value into a masked card and the Bot never sees it.
- The Bot can list what exists (`vault_list`: names, hints and notes, never values) but cannot read any value.
- Sites are hostnames like `api.github.com` or `*.example.com` (no `https://`, paths or ports). Scrubbing also covers URL-encoded, base64 and JSON-escaped copies of the value.
- Limits: 200 secrets, 4 KB each. Values are encrypted on disk with the same key file as Google tokens, so back up `secrets.key` with your data folder.
