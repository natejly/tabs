# Passkeys, Google sign-in and DRM spike (design row 0.3)

> **2026-12-26: Tabs keeps new passkeys itself.** This works without Apple signing, on every platform. A site in one of the owner's Browser tabs asks, Tabs makes the key, seals it with the system keychain (`main/passkeys.ts`, `main/passkeysLogic.ts`) and signs with it after Touch ID or a PIN. The page side is `shared/passkeyPage.ts`, run by `preload/passkeys.ts`.
>
> - Bot tabs, tabs handed to a Bot, Private tabs and frames of another site never get a signature or a prompt.
> - Passkeys already in iCloud, Chrome or on a phone still cannot be used here (the reasons below stand). The prompt offers "Open in Chrome" and "Use a security key" instead.
> - Keys stay on this computer. Nothing syncs or backs them up, so the prompt tells the owner to keep another way to sign in.

Written 2026-11-17 for `docs/browser-mode-design.md` row 0.3. This is a written spike. Nothing in the app changed.

**Confidence labels.** *Checked* means I ran it in a dev Electron 45.3.4 (the build the repo pins in `packages/desktop/package.json`). *Sourced* means read in vendor docs or release notes and not run. *Unverified* means inferred or not found.

## Summary for the decision

- Passkeys are real on Electron 45, but they need a **properly signed app with a provisioning profile**. Our current signing (the self-signed "Grain Local Signing" identity, no Team ID) cannot get them. This is a Developer ID plus Apple Developer account job, not a code job.
- Touch ID passkeys and iCloud passkeys are **two separate switches** with **different entitlement needs**. Touch ID is the cheaper one, and it still needs a Team ID.
- Google sign-in in an embedded browser was blocked, and this spike recommended sending it to Chrome. **Reversed as of 2026-11-19:** a sandboxed preload stub that fills `window.chrome` (app/csi/loadTimes) gets past the check (the UA is not what Google checks), so sign-in works in the tab. Chrome import stays as the fallback for Google's rejected page.
- DRM (Netflix, Spotify web) does not work in stock Electron and I confirmed it still fails on 45. The only path is the castLabs fork, which is a separate decision for later.

**Recommendation.** Keep passkeys out of the escape-hatch list only if we commit to real signing. Until then, ship nothing for passkeys and let "Open in Chrome" cover them (it already covers Google sign-in and DRM). Do not call `configureWebAuthn` in unsigned or locally signed builds. Revisit passkeys when a Developer ID identity exists for releases.

## (a) `app.configureWebAuthn` on Electron 45

### Does it exist, and what is the shape

| Claim | Confidence |
|---|---|
| `typeof app.configureWebAuthn === 'function'` on Electron 45.3.4 (Chromium 156.0.8078.100), macOS arm64 | **Checked** |
| Calling `configureWebAuthn({ platformPasskeys: true })` and `configureWebAuthn({ touchID: { keychainAccessGroup: 'X' } })` after `app.whenReady()` does not throw in an unsigned dev Electron | **Checked** |
| `configureWebAuthn({ touchID: {} })` throws `'touchID.keychainAccessGroup' must be a non-empty string` | **Checked** |
| `isUserVerifyingPlatformAuthenticatorAvailable()` returned `true` on a localhost page after those calls | **Checked**. It only reports that the authenticator is configured. I did not call `credentials.create()` (no real accounts, and it would fail without entitlements), so whether it works unsigned is **unverified**. |
| Options: `touchID: { keychainAccessGroup: string, promptReason?: string }` and `platformPasskeys?: boolean` (default `false`). macOS only. `null`/`undefined` leaves a previous setting unchanged. Until called, the platform-authenticator check resolves `false` | **Sourced**: [Electron app API docs](https://www.electronjs.org/docs/latest/api/app) |
| `promptReason` supports a `$1` placeholder for the relying-party id. The default prompt is "verify your identity on $1" | **Sourced**: same docs, and [Electron PR #51592](https://releases.electronjs.org/pr/51592) |
| A `select-webauthn-authenticator` session event lets the app choose between Touch ID and platform passkeys when both are on. Payload not documented in the pages I could read | **Sourced**: [Electron 45 blog](https://www.electronjs.org/blog/electron-45-0). Shape **unverified**. |

### Which Electron version added it (the design doc's claim, corrected)

The design doc says "landed in 42 and 45". The sources are more nuanced and slightly inconsistent:

- Touch ID: the Electron 41.5.0 changelog entry (via a project's upgrade notes) says it added `app.configureWebAuthn({ touchID: { keychainAccessGroup } })`. Clerk's docs say 42 or later. The `promptReason` fix was backported to 41.6.0 and 42.1.0 ([PR #51592](https://releases.electronjs.org/pr/51592)). So it is backported to 41.x, not only 42. **Sourced**.
- Platform passkeys (iCloud Keychain and other providers such as 1Password) via `ASAuthorizationController`: the 45.0.0-alpha.2 notes and the Electron 45 blog. **Sourced**.
- The current docs page lists the method as `>=45.0.0` in its history. That looks like the entry for the `platformPasskeys` addition, not the method's first appearance. **Unverified**.

We are on 45.3.4, which has both modes, so the version question does not block us.

### Touch ID vs passkeys, in plain words

| | `touchID` | `platformPasskeys` |
|---|---|---|
| Where the key lives | Secure Enclave, in our app's keychain group | The system passkey provider (iCloud Keychain, 1Password, others) |
| Syncs to other devices | No (device-bound) | Yes |
| Shared with Safari and other apps for the same site | No | Yes (shared across session partitions and apps tied to the domain) |
| Existing passkeys the owner made in Safari or Chrome | Not visible | Visible, if the domain trusts our app (see below) |
| Known limits | Needs a Secure Enclave Mac | No cross-origin iframe requests. No `prf` or `largeBlob` extensions |

All **Sourced** from the Electron docs page.

The catch for platform passkeys: Apple only lets an app use a site's passkeys if the **site lists the app** in its `apple-app-site-association` file under `webcredentials`. Boathouse is not going to be listed by arbitrary sites. This means "use my existing Google or GitHub passkey inside the Boathouse browser" will likely not work for the owner's sites, and Boathouse would not see them. That is my inference from the Electron docs requirement ("the domain must serve a valid `apple-app-site-association` file") and from how Apple's associated domains work. **Unverified for third-party sites; this is the biggest open question and needs a signed build to settle.**

## (b) Entitlements and signing

### What the packaged app needs

From the Electron docs page (**Sourced**):

| Mode | Entitlements | Also required |
|---|---|---|
| Touch ID | `keychain-access-groups` containing the same string passed as `keychainAccessGroup` | Signed with a real identity (not ad-hoc or unsigned) |
| Platform passkeys | `com.apple.developer.associated-domains` (`webcredentials:<domain>`) and `com.apple.application-identifier` | An **embedded provisioning profile** at `Contents/embedded.provisionprofile`, a signed build, and a domain serving a valid `apple-app-site-association` |

The docs say listing the entitlements is not enough on its own. For development builds, the docs describe adding `?mode=developer` to the associated-domains value and turning on developer mode with `swcutil`. I did not run this.

Other projects report two traps (**Sourced**, secondary):

- Removing `keychain-access-groups` from a Developer ID build made the Touch ID call fail silently, with the error only logged.
- Calling `configureWebAuthn` before app ready caused a native crash. Call it inside `whenReady()` (my run did, no crash).

A keychain access group is normally `<TeamID>.<bundle id>` style, so it needs a Team ID. Provisioning profiles and associated domains are Apple Developer account features. **Sourced** (Apple platform behavior, not read on a specific Apple page in this spike). The restricted entitlements generally need a provisioning profile to be honored under hardened runtime. **Unverified for our exact set.**

### What the repo does today (read from the code)

- `packages/desktop/electron-builder.config.mjs`: `appId: com.natejly.boathouse`, hardened runtime **off** when `BOATHOUSE_LOCAL_SIGN` is set (the self-signed identity has no Team ID, so library validation would kill the helpers), on for real identities. The comment says it is unsigned by default and signs with `CSC_LINK` or a keychain identity otherwise. Notarization is on only when Apple credentials are in the environment.
- `packages/desktop/build/entitlements.mac.plist` (used for the app and every helper): only `allow-jit`, `audio-input` and `apple-events`. The file says to keep it minimal. No `keychain-access-groups`, no associated domains, no `application-identifier`. No `embedded.provisionprofile` is configured anywhere I looked (not in `electron-builder.config.mjs`).
- `scripts/package.mjs` at the repo root: signs with `CSC_*` if given, else the local "Grain Local Signing" identity, else ad-hoc. That identity is self-signed, so it has **no Team ID**.

So today the app is not able to use either mode in a packaged build. Touch ID needs a Team ID in the group string and the entitlement. Passkeys also need a provisioning profile, which is only issued for a real Apple Developer Team.

### Dev builds

A dev Electron is also unsigned. The Electron docs describe a developer-mode route for associated domains. For Touch ID in dev I expect a signed dev helper is needed. **Unverified**. I did not sign anything and did not touch any keychain identity.

### Things to settle before building

1. Is there an Apple Developer Program account and a Developer ID Application identity for releases? Passkeys depend on this answer.
2. Add `keychain-access-groups` and the associated-domains entitlements to the inherit file only for the **main app** target, not every helper. Today `entitlementsInherit` points at the same plist as `entitlements`, so a restricted entitlement would be applied to the Computer Use helper and every other helper unless `build/sign.mjs` narrows it. `sign.mjs` already narrows the Computer Use helper, which is a model to follow. **Unverified** (I read the config, not `sign.mjs`).
3. Provisioning profile: electron-builder's `mac.provisioningProfile` option places it at `Contents/embedded.provisionprofile`. **Sourced from my memory of electron-builder's config, not checked here.**

## (c) Google sign-in in an embedded browser

| Claim | Confidence |
|---|---|
| Google blocks OAuth requests from embedded webviews with `disallowed_useragent`, citing RFC 8252 ("native apps must not use embedded user-agents"). It allows the system browser and platform in-app browser components such as Custom Tabs and SFSafariViewController | **Sourced**: [Google Developers blog](https://developers.googleblog.com/en/upcoming-security-changes-to-googles-oauth-20-authorization-endpoint-in-embedded-webviews/). It does not mention Electron or user agents specifically. |
| Real `accounts.google.com` in the built-in browser shows "Couldn't sign you in. This browser or app may not be secure." (Electron 33). The page's brands list has no "Google Chrome" and `window.chrome` is `{}` | **Checked** on 2026-11-17 by another session: `rea-reports/browser-compat.md` |
| After the UA fix in #927 (plain Chrome 142 UA), sign-in is still not usable. The brands cannot be set from page JS, and a header rewrite changed no site result | **Checked**: same report, "After fixes" table. I did not re-run Google on 45 (no real accounts allowed in this spike). Treat Electron 45 as **unverified but unchanged**. |
| The consumer sign-in page, not only OAuth, is the part that fails | **Checked** (same report) |

### The fallback

**Superseded 2026-11-19:** the plan below (no spoofing, send Google sign-in to Chrome) is reversed. The `window.chrome` stub gets past the check; the UA was never the issue. Chrome import remains the fallback when Google shows its rejected page. Original plan, kept for the record:

- On an owner tab, detect a sign-in host (the same list `homeSites()` skips: `accounts.google.com`, `login.microsoftonline.com`, `appleid.apple.com`, `*.okta.com`, `*.auth0.com`) and show a banner: "This site blocks sign-in here. Open in Chrome."
- **Open in Chrome** hands the URL to the system browser. The owner signs in there. Sessions do **not** carry back, because the built-in browser has its own cookie jar (`persist:boathouse-web`). So "sign in with Google" on a third-party site still fails inside our browser when it needs the Google account chooser. That is a known gap.
- A cookie-import route exists in the repo (cookie import hardening, merged), but copying Google session cookies is not a fix for the policy and carries its own risk. Not recommended for this.
- Never offer Open in Chrome on a Bot tab (design doc section 4 rule).

## (d) DRM (Widevine)

| Claim | Confidence |
|---|---|
| Stock Electron 45.3.4 has no Widevine. `navigator.requestMediaKeySystemAccess('com.widevine.alpha', …)` rejects with `NotSupportedError: Unsupported keySystem or supportedConfigurations.` | **Checked** here. It also matches the Electron 33 baseline (Widevine and FairPlay throw `NotSupportedError`, Clearkey works) in `rea-reports/browser-compat.md` |
| What the owner sees: there is no browser-level DRM error page. The site's own player shows its message ("can't play", "browser not supported", or a blank player). The failure is a rejected promise in the page | **Sourced and Checked** (rejection checked here). The exact message depends on the site. **Unverified** for any real streaming site, since none were opened. |
| The escape hatch is Open in Chrome on owner tabs, suggested on a DRM failure | Design doc section 4 |
| The castLabs "Electron for Content Security" fork bundles Widevine. Production playback needs VMP signing via castLabs' free EVS service (`castlabs-evs`). On macOS VMP signing happens **before** code signing | **Sourced**: [castLabs EVS wiki](https://github.com/castlabs/electron-releases/wiki/EVS) |
| Even with the fork, some services refuse the build, and the CDM can fail after fork upgrades (open issue reports). Persistent license support was removed in ECS v42 | **Sourced**: castLabs wiki, GitHub issues, one search summary. Not checked. |
| A mirror of the EVS wiki said EVS was temporarily disabled at Widevine's request | **Unverified**. The current page I fetched did not say so. |

**Recommendation for DRM.** Do not adopt castLabs now. It ties us to a fork that lags Electron, adds a signing step before our own, and does not guarantee Netflix works. Keep Open in Chrome as the escape hatch and add a DRM-failure detector only if we want the auto-suggestion (a failed `requestMediaKeySystemAccess` is a cheap, reliable signal). Revisit after a month of use, as the design doc already says.

## What I ran

A throwaway script under the unpacked Electron 45.3.4 darwin-arm64 binary from the local Electron cache, with no signing, no real sites, no real accounts and no changes to the repo. It created a hidden window on a `localhost` page, called `app.configureWebAuthn` three ways, then read `isUserVerifyingPlatformAuthenticatorAvailable()` and `requestMediaKeySystemAccess('com.widevine.alpha')`. The results are in the tables above. The script was not committed.

Not run: `credentials.create()` or `.get()` (needs entitlements and a real relying party), any Google or streaming site, any signed or packaged build.

## Next steps

1. **Owner decision:** do we have, or will we get, an Apple Developer account and a Developer ID identity for releases? If no, passkeys stay on "Open in Chrome" and this spike is done.
2. If yes: a small PR that, for **signed release builds only**, adds the entitlements (main app only), the provisioning profile, `configureWebAuthn({ touchID, platformPasskeys })` inside `whenReady()`, and a try/catch that logs when it fails. Test on a real signed build with a **test** relying party (for example a local test site or `webauthn.io` with a throwaway key, never the owner's accounts). Settle the question of whether third-party sites can see system passkeys at all.
3. Add a DRM-failure and sign-in-host banner to owner tabs that offers Open in Chrome (design rows 1.x), independent of the above.
4. Update the design doc's findings table: passkeys are "Sourced and API checked on 45.3.4; needs real signing, not yet usable".

## Recommendation table

| What to build | Size | Needs the owner |
|---|---|---|
| Sign-in-host and DRM-failure banner on owner tabs offering Open in Chrome (never on Bot tabs) | S | Nothing |
| Touch ID passkeys: `keychain-access-groups` entitlement (main app only), `configureWebAuthn({ touchID })` in `whenReady()`, signed release builds only | M | Apple Developer account (Team ID) and a Developer ID Application certificate |
| iCloud and platform passkeys: associated-domains entitlement, `application-identifier`, provisioning profile, `platformPasskeys: true`, `select-webauthn-authenticator` handling | L | Same as above, plus provisioning profile from the account. Third-party sites will probably not list our app, so value is uncertain. Test on a signed build first |
| Notarized release pipeline (prerequisite for the two rows above) | M | Apple Developer account fee, certificate, notarization credentials in CI secrets |
| Google sign-in | S (banner only, covered by row 1) | Nothing. No supported in-app path, so keep Open in Chrome |
| Widevine through castLabs Electron fork plus EVS VMP signing | L | Free castLabs EVS account, plus a decision to track a lagging fork. Not recommended now |
