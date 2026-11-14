/**
 * Registrable domain ("site") grouping for Chrome import. A curated SUBSET of the Public Suffix List (publicsuffix.org), same algorithm:
 * the longest matching public suffix, plus one label. Without it `a.github.io` and `b.github.io`, or two `co.uk` shops, would count as
 * one site and importing one would hand the Bot the other's logins. It is not the whole list; a host under a suffix that is missing here
 * is grouped as if the last label were the suffix (so a missing multi-tenant host merges its tenants: add the suffix below).
 * To extend it: copy the entry from https://publicsuffix.org/list/public_suffix_list.dat (the ICANN or PRIVATE section) into the set.
 */
const SUFFIXES = new Set<string>([
  // ICANN: country second levels people actually have logins on
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'net.uk', 'sch.uk', 'nhs.uk', 'police.uk',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au', 'id.au', 'asn.au',
  'co.nz', 'org.nz', 'net.nz', 'govt.nz', 'ac.nz', 'school.nz',
  'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'go.jp', 'ad.jp', 'ed.jp', 'gr.jp', 'lg.jp',
  'co.kr', 'or.kr', 'go.kr', 'ac.kr', 'ne.kr', 're.kr', 'pe.kr',
  'co.in', 'net.in', 'org.in', 'gov.in', 'ac.in', 'edu.in', 'res.in', 'firm.in', 'gen.in', 'ind.in',
  'co.za', 'org.za', 'net.za', 'gov.za', 'ac.za', 'web.za',
  'com.br', 'net.br', 'org.br', 'gov.br', 'edu.br', 'art.br', 'blog.br', 'eco.br',
  'com.mx', 'org.mx', 'gob.mx', 'edu.mx', 'net.mx',
  'com.ar', 'net.ar', 'org.ar', 'gob.ar', 'edu.ar', 'com.co', 'net.co', 'org.co', 'edu.co', 'gov.co',
  'com.tr', 'net.tr', 'org.tr', 'gov.tr', 'edu.tr', 'com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn',
  'com.hk', 'org.hk', 'net.hk', 'gov.hk', 'edu.hk', 'idv.hk', 'com.sg', 'org.sg', 'net.sg', 'gov.sg', 'edu.sg',
  'com.tw', 'org.tw', 'net.tw', 'gov.tw', 'edu.tw', 'idv.tw', 'com.ua', 'org.ua', 'net.ua', 'gov.ua', 'edu.ua', 'in.ua', 'kiev.ua',
  'com.pl', 'net.pl', 'org.pl', 'gov.pl', 'edu.pl', 'info.pl', 'biz.pl', 'waw.pl', 'com.pt', 'org.pt', 'gov.pt', 'edu.pt',
  'com.es', 'org.es', 'nom.es', 'gob.es', 'edu.es', 'com.fr', 'asso.fr', 'gouv.fr', 'co.il', 'org.il', 'ac.il', 'gov.il', 'net.il',
  'com.my', 'org.my', 'net.my', 'gov.my', 'edu.my', 'com.ph', 'org.ph', 'net.ph', 'gov.ph', 'edu.ph', 'com.vn', 'org.vn', 'net.vn', 'gov.vn', 'edu.vn',
  'co.id', 'or.id', 'ac.id', 'go.id', 'web.id', 'my.id', 'co.th', 'in.th', 'or.th', 'ac.th', 'go.th', 'com.eg', 'org.eg', 'gov.eg', 'edu.eg',
  'com.sa', 'org.sa', 'gov.sa', 'edu.sa', 'com.ng', 'org.ng', 'gov.ng', 'edu.ng', 'co.ke', 'or.ke', 'go.ke', 'ac.ke', 'com.pe', 'org.pe', 'gob.pe', 'edu.pe',
  'com.ve', 'com.ec', 'com.uy', 'com.py', 'com.bo', 'com.pk', 'org.pk', 'gov.pk', 'edu.pk', 'com.bd', 'org.bd', 'com.lk', 'com.np', 'com.ng', 'co.ug', 'co.tz', 'co.zw', 'com.gh',
  'ru.com', 'eu.com', 'us.com', 'uk.com', 'de.com', 'cn.com', 'za.com', 'br.com', 'gb.net', 'uk.net', 'se.net',
  // PRIVATE: hosting platforms where every subdomain is a different customer
  'github.io', 'githubusercontent.com', 'gitlab.io', 'bitbucket.io', 'codeberg.page', 'pages.dev', 'workers.dev', 'r2.dev',
  'vercel.app', 'now.sh', 'netlify.app', 'web.app', 'firebaseapp.com', 'firebaseio.com', 'run.app', 'appspot.com', 'cloudfunctions.net', 'storage.googleapis.com',
  'herokuapp.com', 'herokussl.com', 'blogspot.com', 'blogspot.co.uk', 'blogspot.ca', 'blogspot.com.au', 'blogspot.de', 'blogspot.fr', 'blogspot.in', 'blogspot.jp', 'blogspot.com.br',
  'wixsite.com', 'editorx.io', 'weebly.com', 'myshopify.com', 'shopifypreview.com', 'mystrikingly.com', 'webflow.io', 'carrd.co', 'neocities.org', 'itch.io',
  'glitch.me', 'repl.co', 'replit.dev', 'replit.app', 'fly.dev', 'onrender.com', 'railway.app', 'up.railway.app', 'surge.sh', 'ngrok.io', 'ngrok-free.app', 'ngrok.app', 'notion.site', 'pythonanywhere.com', 'streamlit.app', 'gradio.live', 'hf.space',
  'azurewebsites.net', 'azurestaticapps.net', 'cloudapp.net', 'cloudapp.azure.com', 'blob.core.windows.net', 'trafficmanager.net', 'azureedge.net', 'azure-api.net',
  'cloudfront.net', 'elasticbeanstalk.com', 'execute-api.amazonaws.com', 'amplifyapp.com', 'awsapprunner.com',
  's3.amazonaws.com', 'elb.amazonaws.com', 'compute.amazonaws.com', 'compute-1.amazonaws.com',
  'digitaloceanspaces.com', 'ondigitalocean.app', 'myfritz.net', 'duckdns.org', 'no-ip.org', 'dyndns.org', 'servebeer.com', 'hopto.org', 'zapto.org',
])
/** AWS and Azure regional endpoints are patterns (`s3.us-west-2.amazonaws.com`, `s3-eu-west-1.amazonaws.com`, `foo.execute-api.eu-west-1.amazonaws.com`, ...). */
const PATTERNS = [/(^|\.)s3([.-][a-z0-9-]+)*\.amazonaws\.com(\.cn)?$/, /(^|\.)execute-api\.[a-z0-9-]+\.amazonaws\.com$/, /(^|\.)elb\.[a-z0-9-]+\.amazonaws\.com$/, /(^|\.)compute(-\d)?\.amazonaws\.com$/, /(^|\.)[a-z0-9-]+\.compute\.amazonaws\.com$/]

const IP_RE = /^(\d{1,3}\.){3}\d{1,3}$/
const norm = (h: string): string => h.replace(/^\./, '').replace(/\.$/, '').toLowerCase()
const isIpOrSingle = (h: string): boolean => IP_RE.test(h) || h.includes(':') || !h.includes('.')

/** The number of labels of the public suffix `h` ends with (the implicit `*` rule: the last label). */
function suffixLabels(l: string[]): number {
  for (let n = l.length; n >= 1; n--) {
    const s = l.slice(-n).join('.')
    if (SUFFIXES.has(s) || (n >= 3 && PATTERNS.some((re) => re.test(s)))) return n
  }
  return 1
}

/** Is this host itself a public suffix (`com`, `co.uk`, `github.io`)? Such a name is never a site: a cookie on it would belong to everyone below. */
export function isPublicSuffix(host: string): boolean {
  const h = norm(host)
  if (isIpOrSingle(h)) return false // IPs and lone labels (`localhost`) have nothing to group
  const l = h.split('.')
  return suffixLabels(l) === l.length
}

/** `.api.github.com` -> `github.com`; `a.b.co.uk` -> `b.co.uk`; `x.github.io` -> `x.github.io`; IPs and single labels as they are. */
export function registrableDomain(hostKey: string): string {
  const h = norm(hostKey)
  if (isIpOrSingle(h)) return h
  const l = h.split('.')
  const n = suffixLabels(l)
  return n >= l.length ? h : l.slice(-(n + 1)).join('.')
}

/** A cookie host belongs to `site` when it is the site or a subdomain of it (a leading dot is ignored). Never a substring: evil-example.com and example.com.evil.net are not example.com. */
export const hostMatches = (host: string, site: string): boolean => {
  const h = host.replace(/^\./, '').toLowerCase()
  return h === site || h.endsWith(`.${site}`)
}
