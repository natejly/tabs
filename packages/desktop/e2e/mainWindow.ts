/** The Quick panel (`index.html#/quick`) opens as a second window about 1 boot in 4; the main window is the one that isn't it. */
export const isMainUrl = (url: string) => !url.includes('#/quick')
