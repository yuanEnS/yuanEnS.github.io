const {contextBridge,ipcRenderer}=require('electron')
if(location.origin==='https://yuanens.com'&&location.pathname==='/software/call/'){
 contextBridge.exposeInMainWorld('yunjianDesktop',{
   mini:on=>ipcRenderer.send('mini',!!on),
   observe:cb=>ipcRenderer.on('compact',(_,on)=>cb(on))
 })
}
