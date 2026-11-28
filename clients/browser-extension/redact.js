// Plain-JS copy of packages/protocol/src/redact.ts redact() (no KNOWN set). Keep in sync; redact.fixtures.json is checked by both tests. Classic script (works in importScripts, <script src>, and vm): sets globalThis.bhRedact.
const HIDDEN = '[secret hidden]';
const HIDDEN_ID = '[request id hidden]';
const WHOLE = [
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{20,}/g,
  /(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}/g,
  /AKIA[0-9A-Z]{16}/g,
  /gh[pousr]_[A-Za-z0-9]{30,}/g,
  /github_pat_[A-Za-z0-9_]{20,}/g,
  /xox[abprse]-[A-Za-z0-9-]{10,}/g,
  /xapp-[A-Za-z0-9-]{10,}/g,
  /npm_[A-Za-z0-9]{30,}/g,
  /AIza[0-9A-Za-z_-]{35}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /fw_[A-Za-z0-9]{20,}/g,
  /GOCSPX-[A-Za-z0-9_-]{20,}/g,
  /gsk_[A-Za-z0-9]{20,}/g,
  /xai-[A-Za-z0-9]{20,}/g,
  /fc-[A-Za-z0-9]{20,}/g,
];

function redact(text) {
  let out = String(text ?? '');
  for (const re of WHOLE) out = out.replace(re, HIDDEN);
  out = out.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{20,}/g, `$1${HIDDEN}`);
  out = out.replace(/\b([a-z][a-z0-9+.-]{0,19}:\/\/)[^\s/:@]+:[^\s/@]+@/gi, `$1${HIDDEN}@`);
  out = out.replace(/([?&](?:key|k|token|access_token|api_key|apikey|sig|signature|code|client_secret)=)[^&\s"'#]{6,}/gi, `$1${HIDDEN}`);
  out = out.replace(/\b((?:aws_)?secret_access_key["']?\s*[:=]\s*["']?)[A-Za-z0-9/+=]{40}/gi, `$1${HIDDEN}`);
  out = out.replace(/\b((?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|client[_-]?secret)["']?\s*[:=]\s*["']?)(?!\d+(?:\s|$))[^\s"']{8,}/gi, `$1${HIDDEN}`);
  return out
    .replace(/(?<![A-Za-z0-9_.-])\/(?:Users|home)\/(?!Shared(?:[/\s"']|$))[^/\s"']+/g, '~')
    .replace(/(?:x-)?request[-_ ]?id["']?\s*[:=]\s*["']?[^\s"',;]+/gi, HIDDEN_ID)
    .replace(/\breq_[A-Za-z0-9]{8,}/g, HIDDEN_ID);
}
globalThis.bhRedact = redact;
