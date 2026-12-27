# Boathouse capture clients

Send the page you're reading, a selection, a link, or a file to Boathouse. Both clients post to `POST <server>/capture` with a **capture token** (it can only post captures; it can't read chats or approve anything).

## Get a token

In Boathouse: Settings > Server & logs (turn on Dev mode) > Browser & Mac capture > Create token. It's shown once; Rotate revokes the old one.

## Server URL

- Same Mac: `http://localhost:4000`.
- Away from the Mac: your Tailscale HTTPS URL (e.g. `https://your-mac.tailnet.ts.net`) from `tailscale serve`. Use it in the extension options (choose "Custom") or in `BOATHOUSE_URL` for the Mac script.

## Chrome (deprecated)

Bots no longer browse through this extension (see `docs/internal-browser-only.md`); it is kept only until the follow-up removal.

1. Open `chrome://extensions`, turn on Developer mode.
2. Load unpacked > pick `clients/browser-extension`.
3. With Boathouse running on this Mac, click the Boathouse icon and turn on "Let Boathouse use Chrome": it pairs by itself, no token to paste (see `browser-extension/README.md`). For a Tailscale server: open the options, choose the server, paste the token, Save (Chrome asks permission for a custom URL), then Test connection.
4. Use the side panel (toolbar icon; Send page / Send selection, optional note) or right-click > Send page / selection / link to Boathouse.

## Safari

```sh
xcrun safari-web-extension-converter clients/browser-extension --macos-only --app-name "Boathouse"
```

Open the generated Xcode project, sign for local running (your Apple ID team), build and run once. Then Safari > Settings > Extensions: enable "Boathouse" and grant site access. If it's not listed, Safari > Develop > Allow Unsigned Extensions (re-enable after each Safari restart). Open the extension's options and set the token as above.

## macOS Quick Actions

```sh
clients/macos/install.sh
```

It copies `boathouse-capture` to `~/.local/bin`, asks for the URL and token (stored in `~/.boathouse-capture`, mode 600), and creates two Quick Actions in `~/Library/Services/`:

- **Send to Boathouse**: select text anywhere > right-click > Services. A single URL is saved as a link.
- **Send Files to Boathouse**: Finder > right-click files > Quick Actions.

If they're missing, enable them in System Settings > Keyboard > Keyboard Shortcuts > Services. You can also run it directly: `boathouse-capture file.pdf` or `pbpaste | boathouse-capture`.
