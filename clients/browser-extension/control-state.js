// Shared by the service worker (importScripts) and the options page: on by default once all-sites access is granted; an explicit stored false/true wins.
const effectiveControlEnabled = (stored, hasAllSites) => stored ?? hasAllSites;
