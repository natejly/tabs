// Session preload for Browser tabs (owner and Bot): on Google's sign-in host only, gives `window.chrome` the members real Chrome has. It exposes nothing to the page
// beyond those stubs, and never loads on any other host. See shared/chromeGlobals.ts.
import { webFrame } from 'electron'
import { chromeGlobals, isGoogleSignInHost } from '../shared/chromeGlobals'

if (isGoogleSignInHost(location.hostname)) void webFrame.executeJavaScript(`(${chromeGlobals.toString()})()`)
