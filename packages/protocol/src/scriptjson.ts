/**
 * JSON for the inside of an HTML <script> (inline code or type=application/json). JSON.stringify leaves `</script>`, `<!--` and the line separators U+2028/2029 alone, so a value that holds
 * page text could close the tag and run its own script. Every JSON embedded in a script goes through here: `<`, `>` and `&` become \uXXXX (the same string once parsed).
 */
export const jsonForScript = (v: unknown): string =>
  (JSON.stringify(v) ?? 'null').replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
