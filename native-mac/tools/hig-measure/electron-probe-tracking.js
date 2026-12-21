const { app, BrowserWindow } = require('electron'); const fs=require('fs'), path=require('path')
app.setPath('userData', path.join(__dirname,'ud2'))
app.whenReady().then(async()=>{ try{
 const w = new BrowserWindow({show:false,width:900,height:300}); await w.loadURL('about:blank')
 const r = await w.webContents.executeJavaScript(`(() => { const s=${JSON.stringify("The quick brown fox jumps over the lazy dog 0123456789")}; const out={}; for (const sz of [10,11,12,13,15,17,22,26]) { const sp=document.createElement('span'); sp.style.cssText='font:'+sz+'px system-ui;white-space:pre;position:absolute'; sp.textContent=s; document.body.appendChild(sp); out[sz]=sp.getBoundingClientRect().width; sp.style.fontKerning='normal'; } const c=document.createElement('canvas').getContext('2d'); out.canvas={}; for (const sz of [13,17]) { c.font=sz+'px system-ui'; out.canvas[sz]=c.measureText(s).width } 
  const sp=document.createElement('span'); sp.style.cssText='font:13px system-ui;white-space:pre;position:absolute;font-variation-settings:"opsz" 13'; sp.textContent=s; document.body.appendChild(sp); out.opsz13=sp.getBoundingClientRect().width; return JSON.stringify(out) })()`)
 fs.writeFileSync(path.join(__dirname,'m2.json'), r) }catch(e){fs.writeFileSync(path.join(__dirname,'m2.json'),String(e))} app.quit() })
