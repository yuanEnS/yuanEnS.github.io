const {app,BrowserWindow,session,dialog,desktopCapturer}=require('electron')
let win
if(!app.requestSingleInstanceLock())app.quit()
else {
 app.on('second-instance',()=>{win?.restore();win?.focus()})
 app.on('window-all-closed',()=>app.quit())
 app.whenReady().then(async()=>{
   process.env.HOST='127.0.0.1'
   process.env.PORT='0'
   delete process.env.KEY
   delete process.env.CERT
   const {default:server}=await import('./server.mjs')
   if(!server.listening)await require('node:events').once(server,'listening')
   const origin='http://127.0.0.1:'+server.address().port
   win=new BrowserWindow({width:1150,height:800,minWidth:450,minHeight:580,title:'云见',webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}})
   win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
   win.webContents.on('will-navigate',(e,url)=>{if(new URL(url).origin!==origin)e.preventDefault()})
   session.defaultSession.setDisplayMediaRequestHandler(async(req,done)=>{
     try{
       if(!req.userGesture||!req.frame.url.startsWith(origin+'/'))return done({})
       const screens=await desktopCapturer.getSources({types:['screen']})
       const {response}=await dialog.showMessageBox(win,{message:'选择要共享的整个屏幕',buttons:['取消',...screens.map(s=>s.name)],cancelId:0})
       done(response?{video:screens[response-1]}:{})
     }catch{done({})}
   },{useSystemPicker:true})
   await win.loadURL(origin)
 }).catch(e=>{dialog.showErrorBox('启动失败',String(e));app.quit()})
}
