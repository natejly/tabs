/** Approval ids a toast already shows. The Stage's needs-you toast and the Waiting toast both fire for a pending ask; whoever shows it first claims it so the owner sees one. */
export const toastedAsks = new Set<string>()
