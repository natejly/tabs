const { app, BrowserWindow, systemPreferences: sp, nativeTheme: nt } = require('electron')
const fs = require('fs'), path = require('path')
app.setPath('userData', path.join(__dirname, 'ud'))
const out = {}
const names = ['control-background','control','control-text','disabled-control-text','find-highlight','grid','header-text','highlight','keyboard-focus-indicator','label','link','placeholder-text','quaternary-label','scrubber-textured-background','secondary-label','selected-content-background','selected-control','selected-control-text','selected-menu-item-text','selected-text-background','selected-text','separator','shadow','tertiary-label','text-background','text','under-page-background','unemphasized-selected-content-background','unemphasized-selected-text-background','unemphasized-selected-text','window-background','window-frame-text']
app.whenReady().then(async () => { try {
  out.versions = process.versions; out.sys = process.getSystemVersion()
  out.accent = sp.getAccentColor()
  out.defaults = {}
  for (const [k,t] of [['AppleAccentColor','integer'],['AppleAccentColor','string'],['AppleAquaColorVariant','integer'],['AppleHighlightColor','string'],['AppleShowScrollBars','string'],['AppleInterfaceStyle','string'],['AppleInterfaceStyleSwitchesAutomatically','boolean'],['AppleReduceDesktopTinting','boolean'],['AppleActionOnDoubleClick','string'],['NSTableViewDefaultSizeMode','integer'],['AppleMiniaturizeOnDoubleClick','boolean'],['AppleLiquidGlassStyle','string'],['AppleLiquidGlassTintLevel','float']]) { try { out.defaults[k+':'+t] = sp.getUserDefault(k,t) } catch(e){ out.defaults[k+':'+t] = 'ERR '+e.message } }
  out.nt = { dark: nt.shouldUseDarkColors, hc: nt.shouldUseHighContrastColors, inv: nt.shouldUseInvertedColorScheme, rt: nt.prefersReducedTransparency, dwc: nt.shouldDifferentiateWithoutColor, src: nt.themeSource, sysUI: nt.shouldUseDarkColorsForSystemIntegratedUI }
  out.colors = {}; for (const n of names) { try { out.colors[n] = sp.getColor(n) } catch(e){ out.colors[n] = 'ERR' } }
  out.sysColors = {}; for (const n of ['blue','brown','gray','green','orange','pink','purple','red','yellow','indigo','teal']) { try { out.sysColors[n] = sp.getSystemColor(n) } catch(e){ out.sysColors[n]='ERR '+e.message } }
  try { out.appearance = sp.getEffectiveAppearance() } catch(e){}
  const html = `<!doctype html><meta charset=utf-8><body style="margin:20px;font:13px system-ui;background:Canvas;color:CanvasText">
<div id=t>text</div>
<input id=i value="focus me" style="font:13px system-ui"> <button id=b>Button</button> <a id=a href="#">link</a>
<select id=s><option>One</option><option>Two</option></select> <input type=checkbox checked> <input type=radio checked> <input type=range>
<textarea id=ta>area</textarea> <progress value=.5></progress>
<div id=c style="width:100px;height:40px;overflow:scroll"><div style="height:200px;width:300px">x</div></div>
<p id=f1 style="font:13px -apple-system">apple-system 13</p><p id=f2 style="font:13px system-ui">system-ui 13</p><p id=f3 style="font:13px ui-monospace">mono</p><p id=f4 style="font:13px BlinkMacSystemFont">bms</p><p id=f5 style="font:13px 'SF Pro Text'">SF Pro Text</p><p id=f6 style="font:13px 'SF Pro Display'">SF Pro Display</p><p id=f7 style="font:13px 'SF Mono'">SF Mono</p><p id=f8 style="font:13px ui-rounded">rounded</p><p id=f9 style="font:26px system-ui">sys 26</p>
<p id=f10 style="font:13px ui-serif">ui-serif</p><p id=f11 style="font: -apple-system-body">apple-system-body</p><p id=f12 style="font:menu">menu</p><p id=f13 style="font:caption">caption</p><p id=f14 style="font:status-bar">status-bar</p><p id=f15 style="font:small-caption">smallcap</p><p id=f16 style="font:message-box">msgbox</p><p id=f17 style="font:icon">icon</p>
<style>#i:focus-visible,#b:focus-visible,#a:focus-visible,#s:focus-visible{outline:auto}</style></body>`
  const w = new BrowserWindow({ show:false, width:900, height:420 }); w.webContents.on('render-process-gone',(e,d)=>fs.appendFileSync(path.join(__dirname,'gone.txt'),JSON.stringify(d))); w.webContents.on('did-fail-load',(e,c,d,u)=>fs.appendFileSync(path.join(__dirname,'gone.txt'),'fail '+c+d+u))
  await w.loadURL('about:blank'); await w.webContents.executeJavaScript('document.open();document.write('+JSON.stringify(html)+');document.close();1')
  const probe = `(() => { const r = {}; const cs = (sel,p)=>getComputedStyle(document.querySelector(sel==='body'?'body':'#'+sel))[p];
  const col = (c)=>{ const d=document.createElement('div'); d.style.color=c; document.body.appendChild(d); const v=getComputedStyle(d).color; d.remove(); return v };
  r.colors = {}; for (const c of ['AccentColor','AccentColorText','Canvas','CanvasText','LinkText','VisitedText','ActiveText','ButtonFace','ButtonText','ButtonBorder','Field','FieldText','Highlight','HighlightText','SelectedItem','SelectedItemText','Mark','MarkText','GrayText','-webkit-focus-ring-color','-apple-system-control-accent','-apple-system-label','-apple-system-secondary-label','-apple-system-tertiary-label','-apple-system-quaternary-label','-apple-system-separator','-apple-system-control-background','-apple-system-selected-content-background','-apple-system-selected-text-background','-apple-system-unemphasized-selected-content-background','-apple-system-text-background','-apple-system-window-background','-apple-system-header-text','-apple-system-link','-apple-system-placeholder-text','-apple-system-find-highlight','-apple-system-grid','-apple-system-control','-apple-system-control-text','-apple-system-blue','-apple-system-red','-apple-system-green','-apple-system-orange','-apple-system-gray','-apple-system-fill','-apple-system-secondary-fill','-apple-system-under-page-background','-apple-system-selected-control','-apple-system-selected-menu-item-text','-apple-system-keyboard-focus-indicator','-apple-system-quaternary-fill','-apple-system-tertiary-fill']) r.colors[c] = col(c);
  r.cs = {}; for (const [k,p] of [['body','fontFamily'],['i','fontFamily'],['i','borderRadius'],['i','borderTopWidth'],['i','paddingTop'],['i','height'],['b','height'],['b','borderRadius'],['b','backgroundColor'],['b','fontSize'],['b','fontFamily'],['s','height'],['s','borderRadius'],['ta','fontFamily'],['f1','fontFamily'],['f2','fontFamily'],['f3','fontFamily'],['f9','fontFamily'],['f11','font'],['f12','font'],['f13','font'],['f14','font'],['f15','font'],['f16','font'],['f17','font']]) r.cs[k+'.'+p] = cs(k,p);
  r.scroll = { clientW: document.querySelector('#c').clientWidth, offsetW: document.querySelector('#c').offsetWidth, sbWidth: document.querySelector('#c').offsetWidth-document.querySelector('#c').clientWidth };
  r.mq = {}; for (const q of ['(prefers-color-scheme: dark)','(prefers-reduced-motion: reduce)','(prefers-contrast: more)','(prefers-reduced-transparency: reduce)','(forced-colors: active)','(inverted-colors: inverted)','(dynamic-range: high)','(color-gamut: p3)','(-webkit-min-device-pixel-ratio: 2)','(hover: hover)','(pointer: fine)']) r.mq[q] = matchMedia(q).matches;
  r.dpr = devicePixelRatio; r.ua = navigator.userAgent; r.supports = { accentcolor: CSS.supports('color','AccentColor'), colorMix: CSS.supports('color','color-mix(in srgb, red, blue)'), lightdark: CSS.supports('color','light-dark(red, blue)'), colorScheme: CSS.supports('color-scheme','light dark'), accentColorProp: CSS.supports('accent-color','auto'), fieldSizing: CSS.supports('field-sizing','content'), cursorGrab: CSS.supports('cursor','grab'), cursorZoomIn: CSS.supports('cursor','zoom-in'), appearanceAuto: CSS.supports('appearance','auto'), backdropFilter: CSS.supports('backdrop-filter','blur(5px)'), cornerShape: CSS.supports('corner-shape','squircle'), 'scrollbar-width': CSS.supports('scrollbar-width','thin'), 'interpolate-size': CSS.supports('interpolate-size','allow-keywords') };
  return JSON.stringify(r) })()`.replace(/\(\(\) => \{/, '(() => { try {').replace('return JSON.stringify(r) })()', 'return JSON.stringify(r) } catch(e) { return JSON.stringify({err:String(e.stack)}) } })()')
  out.page = JSON.parse(await w.webContents.executeJavaScript(probe))
  // platform fonts via CDP
  const dbg = w.webContents.debugger; dbg.attach('1.3'); await dbg.sendCommand('DOM.enable'); await dbg.sendCommand('CSS.enable')
  const doc = await dbg.sendCommand('DOM.getDocument'); out.fonts = {}
  for (const id of ['t','i','b','s','ta','f1','f2','f3','f4','f5','f6','f7','f8','f9','f10','f11','f12','f13','f14','f15','f16','f17']) { try { const q = await dbg.sendCommand('DOM.querySelector',{nodeId:doc.root.nodeId, selector:'#'+id}); const f = await dbg.sendCommand('CSS.getPlatformFontsForNode',{nodeId:q.nodeId}); out.fonts[id] = f.fonts.map(x=>x.familyName+' ['+x.postScriptName+']') } catch(e){ out.fonts[id] = 'ERR '+e.message } }
  
  out.win = {}
  for (const style of ['default','hidden','hiddenInset']) {
    const ww = new BrowserWindow({ show:false, width:600, height:400, titleBarStyle: style })
    out.win[style] = { bounds: ww.getBounds(), content: ww.getContentBounds(), btn: ww.getWindowButtonPosition() }
    ww.destroy()
  }
  { const ww = new BrowserWindow({ show:false, width:600, height:400, titleBarStyle:'hiddenInset', trafficLightPosition:{x:20,y:20} }); out.win.tlp = ww.getWindowButtonPosition(); ww.destroy() }
  await w.webContents.executeJavaScript("document.getElementById('i').focus(); 1")
  await w.webContents.executeJavaScript("1")
  await new Promise(r=>setTimeout(r,300))
  // focus-visible requires keyboard; send a Tab key event
  w.webContents.focus(); w.webContents.sendInputEvent({type:'keyDown',keyCode:'Tab'}); w.webContents.sendInputEvent({type:'keyUp',keyCode:'Tab'})
  await new Promise(r=>setTimeout(r,300))
  const img = await w.webContents.capturePage(); fs.writeFileSync(path.join(__dirname,'page.png'), img.toPNG())
  out.active = await w.webContents.executeJavaScript('document.activeElement && document.activeElement.id')
  fs.writeFileSync(path.join(__dirname,'out.json'), JSON.stringify(out,null,1)); app.quit() } catch(e){ require('fs').writeFileSync(require('path').join(__dirname,'err.txt'), String(e.stack)); app.quit() }
})
