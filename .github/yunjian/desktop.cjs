const {app,BrowserWindow,session,dialog,desktopCapturer,ipcMain,screen,Menu,shell}=require('electron')
const path=require('node:path')
const home='https://yuanens.com/software/call/'
const account='https://yuanens.com/account/'
const allowed=url=>url.startsWith(home)||url.startsWith(account)
const prefs={sandbox:true,contextIsolation:true,nodeIntegration:false}
let win,login,original
function mini(on){
 if(on===!!original)return
 if(on){
   if(win.isFullScreen()){win.setFullScreen(false);return}
   if(win.isMaximized())win.unmaximize()
   original=win.getBounds()
   const {x,y,width}=screen.getDisplayMatching(original).workArea
   win.setMinimumSize(320,262)
   win.setBounds({x:x+width-416,y:y+32,width:396,height:332})
   win.setAlwaysOnTop(true,'floating')
 }else{
   win.setAlwaysOnTop(false)
   win.setMinimumSize(450,580)
   win.setBounds(original)
   original=null
 }
 win.webContents.send('compact',on)
}
function openLogin(){
 if(login&&!login.isDestroyed()){login.focus();return}
 login=new BrowserWindow({parent:win,width:650,height:740,title:'登录云见',webPreferences:prefs})
 login.webContents.setWindowOpenHandler(()=>({action:'deny'}))
 login.webContents.on('will-navigate',(e,url)=>{if(!url.startsWith(account))e.preventDefault()})
 login.loadURL(account)
}
if(!app.requestSingleInstanceLock())app.quit()
else{
 app.on('second-instance',()=>{win?.restore();win?.focus()})
 app.on('window-all-closed',()=>app.quit())
 app.whenReady().then(async()=>{
   win=new BrowserWindow({width:1150,height:800,minWidth:450,minHeight:580,title:'云见',webPreferences:{...prefs,preload:path.join(__dirname,'preload.cjs'),backgroundThrottling:false}})
   Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform==='darwin'?[{role:'appMenu'}]:[]),{label:'编辑',submenu:[{role:'undo'},{role:'redo'},{role:'cut'},{role:'copy'},{role:'paste'},{role:'selectAll'}]},
    {label:'窗口',submenu:[{role:'minimize'},{role:'reload'},{role:'close'}]}
   ]))
   win.webContents.setWindowOpenHandler(({url})=>{if(url.startsWith(account))openLogin();return {action:'deny'}})
   win.webContents.on('will-navigate',(e,url)=>{
     if(!url.startsWith(home)){e.preventDefault();if(url.startsWith(account))openLogin();else if(url==='https://yuanens.com/software/')shell.openExternal(url)}
   })
   win.webContents.on('did-finish-load',()=>{if(original)mini(false)})
   ipcMain.on('mini',(e,on)=>{if(e.sender===win.webContents&&e.senderFrame.url.startsWith(home))mini(on===true)})
   session.defaultSession.setPermissionRequestHandler((wc,p,cb)=>cb(wc===win.webContents&&allowed(wc.getURL())&&['media','display-capture','clipboard-sanitized-write','fullscreen'].includes(p)))
   session.defaultSession.setDisplayMediaRequestHandler(async(req,done)=>{
     try{
       if(!req.userGesture||!req.frame.url.startsWith(home))return done({})
       const screens=await desktopCapturer.getSources({types:['screen']})
       const {response}=await dialog.showMessageBox(win,{message:'选择要共享的整个屏幕',buttons:['取消',...screens.map(s=>s.name)],cancelId:0})
       done(response?{video:screens[response-1]}:{})
     }catch{done({})}
   },{useSystemPicker:true})
   await win.loadURL(home+'?desktop=2')
 }).catch(e=>{dialog.showErrorBox('启动失败',String(e));app.quit()})
}
