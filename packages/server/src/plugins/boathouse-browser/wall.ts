/**
 * What stands between the Bot and a page: a bot check that covers the page, one inside a form, or a sign-in. Nothing here answers a check.
 * Most sites load reCAPTCHA, hCaptcha or Turnstile invisibly and pass it on their own, so only a check that is on screen and still unanswered counts:
 * reporting the others sent the owner a hand-off for pages that were working.
 */
export type Wall = 'captcha' | 'check' | 'login' | null

/** Runs in the page. `captcha`: the check is the page. `check`: a visible, unanswered check inside a page that can otherwise be read and used. */
export const WALL_JS = `(()=>{const D=document,text=((D.body&&D.body.innerText)||'').trim(),head=text.slice(0,3000);
const seen=(e)=>{const r=e.getBoundingClientRect();if(r.width<60||r.height<30||r.right<0||r.bottom+scrollY<0)return false;for(let n=e;n&&n.nodeType===1;n=n.parentElement){const s=getComputedStyle(n);if(s.display==='none'||s.visibility==='hidden'||+s.opacity<.1)return false}return true};
const done=(name)=>[...D.querySelectorAll('[name="'+name+'"]')].some((e)=>(e.value||'').length>20);
const any=(q)=>[...D.querySelectorAll(q)].some(seen);
if(/^\\/sorry\\//.test(location.pathname)&&/(^|\\.)google\\./.test(location.hostname))return 'captcha';
if(D.querySelector('#cf-challenge-running,#challenge-form,#challenge-stage'))return 'captcha';
if(/^(just a moment|attention required|un momento|einen moment|un instant)/i.test(D.title)&&D.querySelector('script[src*="/cdn-cgi/challenge-platform/"],[class*="cf-"],[id*="challenge"]'))return 'captcha';
if(text.length<700&&/verify (that )?you are (a )?human|are you a robot|checking your browser before|unusual traffic from your|press (and|&) hold to confirm/i.test(head))return 'captcha';
if(any('iframe[src*="/recaptcha/"][src*="/bframe"],iframe[src*="hcaptcha.com"][src*="frame=challenge"]'))return 'captcha';
const box=(any('iframe[src*="/recaptcha/"][src*="/anchor"]:not([src*="size=invisible"])')&&!done('g-recaptcha-response'))
||(any('iframe[src*="hcaptcha.com"]:not([src*="size=invisible"])')&&!done('h-captcha-response'))
||(any('.cf-turnstile,iframe[src*="challenges.cloudflare.com"]')&&!done('cf-turnstile-response'));
if(location.hostname==='accounts.google.com'||[...D.querySelectorAll('input[type=password]')].some((e)=>seen(e)||e.getClientRects().length>0))return 'login';
if(box)return text.length<400?'captcha':'check';
return null})()`

/** How long a check may take to pass by itself before it is reported (Cloudflare's usual one takes two to five seconds and asks nothing). */
export const SETTLE_MS = 6000
const STEP_MS = 500

/** The wall once the page has had a moment: a check that clears on its own is no wall. */
export async function settledWall(look: () => Promise<Wall>, o: { signal?: AbortSignal; ms?: number; sleep?: (ms: number) => Promise<unknown> } = {}): Promise<Wall> {
  const nap = o.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)))
  let w = await look()
  for (let t = 0; (w === 'captcha' || w === 'check') && t < (o.ms ?? SETTLE_MS) && !o.signal?.aborted; t += STEP_MS) { await nap(STEP_MS); w = await look() }
  return w
}
