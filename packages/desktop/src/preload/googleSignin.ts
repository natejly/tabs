// Session preload for Browser tabs (owner and Bot): registered for https://accounts.google.com/* only (main/web.ts), and it re-checks the host. It gives `window.chrome` the members real Chrome has
// and exposes nothing to the page beyond those stubs. See shared/chromeGlobals.ts.
import { contextBridge } from 'electron'
import { chromeGlobals, isGoogleSignInHost, plainUserAgent } from '../shared/chromeGlobals'

if (isGoogleSignInHost(location.hostname)) {
  contextBridge.executeInMainWorld({ func: chromeGlobals })
  // the app token is whatever stands between "Gecko)" and "Chrome/", so its name is not needed here
  contextBridge.executeInMainWorld({ func: plainUserAgent, args: [navigator.userAgent.replace(/\sElectron\/\S+/g, '').replace(/(Gecko\)).*?(\sChrome\/)/, '$1$2')] })
}
