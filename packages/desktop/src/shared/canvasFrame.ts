// The scripts appended to every served canvas page (main/index.ts, the srcdoc preview, the embed host). One source for the main process and the renderer; test/mdexport.test.ts still compares both import paths.
// HEIGHT_SCRIPT also carries "point mode" (point-and-ask): inert until the host sends canvas-point-mode, then hover outlines and a click reports the element via postMessage only (the frame stays sandboxed).
const POINT_SCRIPT = String.raw`<script>
(()=>{
const P=(m)=>parent.postMessage(m,'*');
const NOUN={nav:'nav',header:'header',footer:'footer',main:'main',section:'section',article:'article',aside:'sidebar',form:'form',table:'table',ul:'list',ol:'list',li:'item',button:'button',a:'link',img:'image',svg:'graphic',p:'text',input:'field',textarea:'field',select:'field',label:'label',figure:'figure',h1:'heading',h2:'heading',h3:'heading',h4:'heading',h5:'heading',h6:'heading'};
const HEAD='h1,h2,h3,h4,h5,h6,legend,caption,[role=heading]';
let on=false,col='#F4C64E',hov=null,pin=null,raf=0;
const box=document.createElement('div'),tg=document.createElement('div'),st=document.createElement('style');
box.style.cssText='position:fixed;z-index:2147483647;pointer-events:none;box-sizing:border-box;display:none;border-radius:4px';
tg.style.cssText='position:fixed;z-index:2147483647;pointer-events:none;display:none;height:22px;padding:0 9px;border-radius:7px 7px 0 0;font:600 12px/22px system-ui,sans-serif;color:#0B0B10;white-space:nowrap;max-width:70vw;overflow:hidden;text-overflow:ellipsis';
st.textContent='html,html *{cursor:crosshair!important}';
const kind=(e)=>{const t=e.tagName.toLowerCase();if(/card|panel|tile/i.test(String(e.getAttribute('class')||'')))return'card';return NOUN[t]||(t==='div'||t==='span'?'block':t)};
const txt=(e)=>String(e.innerText||e.textContent||'').replace(/\s+/g,' ').trim();
const name=(e,t)=>(String(e.getAttribute('aria-label')||'')||(e.matches(HEAD)?e.textContent:(e.querySelector(HEAD)||{}).textContent)||t).replace(/\s+/g,' ').trim().slice(0,40);
const sel=(e)=>{const a=[];for(let n=e;n&&n!==document.body&&n.nodeType===1&&a.length<12;n=n.parentElement){const t=n.tagName.toLowerCase();if(n.id&&/^[A-Za-z][\w-]{0,60}$/.test(n.id)&&document.querySelectorAll('#'+n.id).length===1){a.unshift('#'+n.id);break}let i=1,x=0;for(let s=n.parentElement&&n.parentElement.firstElementChild;s;s=s.nextElementSibling)if(s.tagName===n.tagName){x++;if(s===n)i=x}a.unshift(x>1?t+':nth-of-type('+i+')':t)}return a.join(' > ').slice(0,300)};
const rc=(e)=>{const r=e.getBoundingClientRect();return{x:Math.round(r.left),y:Math.round(r.top),w:Math.round(r.width),h:Math.round(r.height)}};
const info=(e)=>{const t=txt(e);return{t:'canvas-point',sel:sel(e),tag:e.tagName.toLowerCase(),kind:kind(e),name:name(e,t),role:String(e.getAttribute('role')||'').slice(0,40),aria:String(e.getAttribute('aria-label')||'').slice(0,100),text:t.slice(0,200),rect:rc(e)}};
const draw=(e)=>{if(!e){box.style.display=tg.style.display='none';return}const r=e.getBoundingClientRect(),t=txt(e),n=name(e,t);box.style.cssText+=';display:block;left:'+r.left+'px;top:'+r.top+'px;width:'+r.width+'px;height:'+r.height+'px;border:2px solid '+col;tg.textContent=kind(e)+(n?' · '+n:'');tg.style.cssText+=';display:block;left:'+r.left+'px;top:'+Math.max(0,r.top-22)+'px;background:'+col};
const target=(e)=>{const t=e.target;return t&&t.nodeType===1&&t!==document.documentElement&&t!==document.body?t:null};
const outline=()=>{const a=[];for(const e of document.querySelectorAll('header,nav,main,section,article,aside,footer,form,table,h1,h2,h3,[role=banner],[role=navigation],[role=main],[role=region]')){if(a.length>=40)break;const r=e.getBoundingClientRect();if(!r.width||!r.height)continue;const n=name(e,txt(e));a.push({sel:sel(e),label:kind(e)+(n?' · '+n:'')})}return a};
const set=(v)=>{on=v;if(v){document.head.append(st);document.documentElement.append(box,tg);P({t:'canvas-outline',items:outline()})}else{st.remove();box.remove();tg.remove();hov=pin=null}};
addEventListener('mousemove',(e)=>{if(!on)return;const t=target(e);if(t!==hov){hov=t;draw(t)}},true);
document.addEventListener('mouseleave',()=>{if(on){hov=null;draw(null)}});
for(const k of['mousedown','mouseup','pointerdown','pointerup','click','auxclick','dblclick','contextmenu'])addEventListener(k,(e)=>{if(!on)return;e.preventDefault();e.stopPropagation();e.stopImmediatePropagation();if(k==='click'){const t=target(e);if(t){pin=t;hov=null;draw(null);P(info(t))}}},true);
addEventListener('keydown',(e)=>{if(on&&e.key==='Escape')P({t:'canvas-point-exit'})},true);
const follow=()=>{raf||(raf=requestAnimationFrame(()=>{raf=0;if(!on)return;if(hov)draw(hov);if(pin&&pin.isConnected)P({t:'canvas-point-rect',rect:rc(pin)})}))};
addEventListener('scroll',follow,true);addEventListener('resize',follow);
addEventListener('message',(e)=>{const d=e.data;if(e.source!==parent||!d)return;if(d.t==='canvas-point-mode'){if(typeof d.color==='string'&&/^#[0-9a-fA-F]{6}$/.test(d.color))col=d.color;set(!!d.on)}else if(on&&d.t==='canvas-point-clear')pin=null;else if(on&&d.t==='canvas-point-select'&&typeof d.sel==='string'&&d.sel.length<=300){let el=null;try{el=document.querySelector(d.sel)}catch(x){}if(el){el.scrollIntoView({block:'center'});pin=el;requestAnimationFrame(()=>P(info(el)))}}});
P({t:'canvas-point-ready'});
})()
</script>`
export const HEIGHT_SCRIPT =
  "<script>(()=>{const d=document.documentElement,s=()=>parent.postMessage({t:'canvas-height',h:Math.ceil(d.getBoundingClientRect().height)},'*');let to=-1,until=0,raf=0;const g=()=>{if(to>=0&&Date.now()<until){scrollTo(0,to);if(Math.abs(scrollY-to)<2)to=-1}};new ResizeObserver(()=>{s();g()}).observe(d);addEventListener('scroll',()=>{raf||(raf=requestAnimationFrame(()=>{raf=0;parent.postMessage({t:'canvas-scroll',y:Math.round(scrollY)},'*')}))});for(const k of['wheel','touchstart','keydown','pointerdown'])addEventListener(k,()=>{to=-1},{passive:true});addEventListener('message',(e)=>{if(e.source===parent&&e.data?.t==='canvas-scroll-to'&&typeof e.data.y==='number'){to=e.data.y;until=Date.now()+2000;g()}});addEventListener('message',(e)=>{const m=e.data;if(e.source===parent&&m?.t==='canvas-theme'&&m.vars){const r=document.documentElement;r.style.colorScheme=m.scheme==='dark'?'dark':'light';for(const k in m.vars)if(/^--bh-[a-z-]+$/.test(k)&&typeof m.vars[k]==='string')r.style.setProperty(k,m.vars[k])}});s()})()</script>" + POINT_SCRIPT
