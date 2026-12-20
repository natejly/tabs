/** "github.com/owner/name" from any remote form (ssh, https, with .git), lowercased: equal for checkouts of one repository. */
export const normalizeRemote = (u: string): string => u.trim().replace(/^[a-z+]+:\/\//i, '').replace(/^[^@/]+@/, '').replace(/^([^/:]+):(?!\d+\/)/, '$1/').replace(/:\d+\//, '/').replace(/\.git$/, '').replace(/\/+$/, '').toLowerCase()
