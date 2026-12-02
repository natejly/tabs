/** Input xterm sends by itself in answer to a query in the output (cursor position, device attributes, status, window size, OSC colours, DCS): never typed by a person. */
// eslint-disable-next-line no-control-regex
const REPORT = /^(?:\x1b\[[?>]?[\d;]*[cRnt]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1bP[^\x1b]*\x1b\\)+$/
export const isTermReport = (d: string): boolean => REPORT.test(d)
