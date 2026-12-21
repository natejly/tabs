// DNS rebinding guard for the local listeners this server starts: a page on another name that resolves to 127.0.0.1 sends its own Host header, so only the address a client was told to use is answered.

/** True when `host` (a Host header) is exactly 127.0.0.1:<port>. */
export const hostIsLoopback = (host: string | undefined, port: number): boolean => host === `127.0.0.1:${port}`

/** True for a loopback IP literal or `localhost` with any numeric port: a relay forwards a remote port, so the port it was reached on is not the one the client names. A rebound name never matches. */
export const hostIsLoopbackAny = (host: string | undefined): boolean => /^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$/i.test(host ?? '')
