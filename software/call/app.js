const $=s=>document.querySelector(s)
const icons={
video:'M3 5h12v14H3z M15 10l6-4v12l-6-4',
help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M9 9a3 3 0 1 1 4 3q-1 .5-1 2 M12 17v.1',
plus:'M4 12h16M12 4v16',close:'M5 5l14 14M5 19L19 5',
mic:'M9 5a3 3 0 0 1 6 0v7a3 3 0 0 1-6 0z M5 11a7 7 0 0 0 14 0 M12 18v4',
chat:'M3 4h18v13H9l-6 4z M8 10h8',
share:'M8 16H2V4h20v12h-6 M12 21V9l-4 4 M12 9l4 4',
link:'M9 15l6-6 M10 7l3-3a5 5 0 0 1 7 7l-3 3 M14 17l-3 3a5 5 0 0 1-7-7l3-3',
phone:'M2 14q10-10 20 0l-2 4-5-2v-3H9v3l-5 2z'}
const icon=(k,off=false)=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+icons[k]+(off?' M2 2L22 22':'')+'"/></svg>'
document.querySelectorAll('[data-icon]').forEach(b=>b.insertAdjacentHTML('afterbegin',icon(b.dataset.icon)))
$('#info').onclick=()=>$('dialog').showModal()
const controls=$('#controls'),nick=$('#name'),code=$('#code'),stage=$('#stage'),panel=$('aside')
$('article').append(controls)
let timer
function notice(s){clearTimeout(timer);$('#toast').textContent=s;$('#toast').hidden=false;timer=setTimeout(()=>$('#toast').hidden=true,4200)}
function tile(){
 const box=document.createElement('div')
 box.className='tile'
 box.innerHTML='<video autoplay playsinline hidden></video><span class="avatar"></span><b></b>'
 const [video,avatar,label]=box.children
 return {box,video,render(name,state={},ready=true){
   avatar.textContent=Array.from(name)[0]
   avatar.hidden=!(video.hidden=!(state.cam&&ready))
   label.textContent=name+(!ready?' · 连接中':state.sharing?' · 共享中':state.mic?'':' · 已静音')
 }}
}
const selfView=tile(),peers=new Map(),tracks={}
selfView.video.muted=true
$('#preview').append(selfView.box)
let auth,room,events,config
function send(type,data,to){
 if(!expiry&&events?.readyState===WebSocket.OPEN)events.send(JSON.stringify({type,data,to}))
}
const current=()=>tracks.share||tracks.cam||null
const state=()=>({cam:!!current(),mic:!!tracks.mic,sharing:!!tracks.share})
function paint(){
 selfView.render(auth?nick.value+'（我）':nick.value.trim()||'我',state())
 selfView.video.className=tracks.share?'':'mirror'
 for(const [key,label] of Object.entries({mic:'麦克风',cam:'摄像头',share:'屏幕共享'})){
   const b=$('#'+key),on=!!tracks[key]
   b.title=(on?'关闭':'开启')+label
   b.setAttribute('aria-label',b.title)
   if(key==='share')b.classList.toggle('active',on)
   else {b.innerHTML=icon(key==='cam'?'video':key,!on);b.classList.toggle('off',!on)}
 }
}
nick.oninput=paint
const quality=$('#quality')
const preset=()=>({tiny:[320,180,8,90000],low:[480,270,12,220000],normal:[960,540,24,950000]})[quality.value]
function cameraSettings(){
 const [width,height,fps]=preset()
 return {width:{ideal:width},height:{ideal:height},frameRate:{ideal:fps,max:fps}}
}
async function limit(p){
 const sender=p.video?.sender
 if(!sender?.track||p.pc.signalingState!=='stable')return
 const options=sender.getParameters()
 if(!options.encodings?.length)return
 const [, ,fps,bps]=preset()
 for(const enc of options.encodings){
   enc.maxBitrate=tracks.share?600000:bps
   enc.maxFramerate=tracks.share?6:fps
 }
 try{await sender.setParameters(options)}catch{p.net.textContent='浏览器未应用码率限制'}
}
quality.onchange=async()=>{
 try{await tracks.cam?.applyConstraints(cameraSettings())}catch{notice('设备不支持切换分辨率')}
 await Promise.all([...peers.values()].map(limit))
 notice('已调整自己发出的画面，接收画面需对方调整')
}
async function measure(p){
 const {pc,net}=p
 if(pc.connectionState!=='connected'){
   net.textContent=({failed:'直连失败，请换网络后重进',disconnected:'网络中断'})[pc.connectionState]||'正在连接…'
   return
 }
 const stats=await pc.getStats()
 const lines=[]
 for(const s of stats.values()){
   if(s.type==='candidate-pair'&&s.nominated&&s.state==='succeeded'&&s.currentRoundTripTime!=null)
     lines.push(([s.localCandidateId,s.remoteCandidateId].some(id=>stats.get(id)?.candidateType==='relay')?'中继':'直连')+' · 往返 '+Math.round(s.currentRoundTripTime*1000)+' ms')
   if(s.type!=='inbound-rtp'||s.kind!=='video'||!p.state?.cam)continue
   const old=p.last
   p.last=s
   if(!old||old.id!==s.id)continue
   const sent=s.packetsReceived-old.packetsReceived
   const lost=Math.max(0,s.packetsLost-old.packetsLost)
   if(!sent)lines.push('未收到视频包')
   else{
     const fps=Math.round((s.framesDecoded-old.framesDecoded)*1000/(s.timestamp-old.timestamp))
     if(Number.isFinite(fps))lines.push(fps+' 帧/秒')
     if(Number.isFinite(lost))lines.push('丢包 '+Math.round(100*lost/(sent+lost))+'%')
   }
 }
 if(!p.state?.cam){p.last=null;lines.push('对方未开视频')}
 else if(!p.last)lines.push('等待视频')
 else if(p.view.video.paused)lines.push('点画面播放')
 net.textContent=lines.join(' · ')||'已连接'
}
setInterval(()=>{for(const p of peers.values())measure(p).catch(()=>{})},2500)
function refresh(){
 selfView.video.srcObject=current()?new MediaStream([current()]):null
 for(const p of peers.values())for(const k of ['audio','video']){
   p[k]?.sender.replaceTrack(k==='video'?current():tracks.mic||null).then(()=>k==="video"&&limit(p)).catch(()=>notice('设备切换失败，请重新加入'))
 }
 paint();send('state',state())
}
for(const key of ['mic','cam','share']){
 const b=$('#'+key)
 b.onclick=async()=>{
   b.disabled=true
   try{
    if(tracks[key]){tracks[key].stop();delete tracks[key]}
    else{
      const api=navigator.mediaDevices
      if(!api||(key==='share'&&!api.getDisplayMedia))return notice('请用 Safari、Chrome 或 Edge 打开')
      const stream=await (key==='share'?api.getDisplayMedia({video:true}):api.getUserMedia(key==='mic'?{audio:true}:{video:{...cameraSettings()}}))
      const t=tracks[key]=stream.getTracks()[0]
      t.onended=()=>{if(tracks[key]===t){delete tracks[key];refresh()}}
    }
    refresh()
   }catch(e){notice(e.name==='NotAllowedError'?'未获得授权，可在浏览器中允许访问':'无法打开设备，请检查设备是否可用')}
   finally{b.disabled=false}
 }
}
function connect(user,offer){
 const pc=new RTCPeerConnection(config),view=tile(),stream=new MediaStream()
 const p={pc,view,...user,queue:Promise.resolve(),pending:[]}
 p.net=document.createElement('span')
 p.net.className='net'
 p.net.textContent='正在连接…'
 view.box.append(p.net)
 pc.onsignalingstatechange=()=>{if(pc.signalingState==='stable')limit(p)}
 peers.set(user.id,p)
 stage.append(view.box)
 view.video.srcObject=stream
 p.paint=()=>view.render(user.name,p.state,pc.connectionState==='connected')
 p.paint()
 pc.ontrack=e=>{stream.addTrack(e.track);e.track.onunmute=()=>{view.video.play().catch(()=>{if(view.video.paused)notice('点击通话画面播放声音')})}}
 view.box.onclick=()=>view.video.play().catch(()=>notice('请允许播放声音'))
 pc.onconnectionstatechange=()=>{
   p.paint()
   if(pc.connectionState==='connected')limit(p)
   measure(p).catch(()=>{})
   if(pc.connectionState==='failed'){
     if(offer&&!p.retried&&pc.signalingState==='stable'){
       p.retried=true
       pc.restartIce()
       p.queue=p.queue.then(describe).catch(()=>notice('重新连接失败'))
     }else notice('媒体连接失败，请尝试切换 Wi-Fi 或移动网络')
   }
 }
 const relay=data=>send('signal',data,user.id)
 pc.onicecandidate=e=>{if(e.candidate)relay({candidate:e.candidate})}
 if(offer)for(const kind of ['audio','video']){
   p[kind]=pc.addTransceiver(kind,{direction:'sendrecv'})
   p[kind].sender.replaceTrack(kind==='audio'?tracks.mic||null:current())
 }
 async function describe(){
   await pc.setLocalDescription()
   relay({description:pc.localDescription})
 }
 p.handle=async data=>{
   if(data.candidate){
     if(pc.remoteDescription)await pc.addIceCandidate(data.candidate)
     else p.pending.push(data.candidate)
   }else{
     await pc.setRemoteDescription(data.description)
     if(data.description.type==='offer'){
       for(const t of pc.getTransceivers()){
         const kind=t.receiver.track.kind
         p[kind]=t
         t.direction='sendrecv'
         await t.sender.replaceTrack(kind==='audio'?tracks.mic||null:current())
       }
       await describe()
     }
     for(const c of p.pending.splice(0))await pc.addIceCandidate(c)
   }
 }
 if(offer)p.queue=describe().catch(()=>notice('无法发起通话'))
}
function count(){$('#status').textContent=room.match(/.{4}/g).join(' ')+' · '+(1+peers.size)+' 人'}
let retryTimer,attempts=0,expiry
function reconnect(){
 if(!auth||events)return
 if(!expiry)expiry=setTimeout(()=>{reset();notice('重连超时，请点重新加入');lookup()},45000)
 const delay=Math.min(8000,1000*2**attempts++)
 $('#status').textContent='正在重连…'
 clearTimeout(retryTimer)
 retryTimer=setTimeout(()=>{if(auth&&!events)enter(room,false,null,{reconnect:auth.id,epoch:auth.epoch})},delay)
}
function clearRetry(){
 clearTimeout(retryTimer);clearTimeout(expiry);expiry=null;attempts=0
}
function enter(key,create=false,resume,options={}){
 if(events)return
 if(!/^\d{12}$/.test(key))return notice('请填写 12 位房间号或邀请链接')
 room=key
 nick.value=nick.value.trim()||'访客'+Math.floor(100+Math.random()*900)
 if(!window.RTCPeerConnection)return notice('请用 Safari、Chrome 或 Edge 打开')
 const socket=events=new WebSocket('wss://'+backend+'/ws/'+room)
 const deadline=setTimeout(()=>{if(events===socket)socket.close()},14000)
 socket.onopen=()=>socket.send(JSON.stringify({type:'hello',data:nick.value,token:sessionToken(),create,resume,reconnect:options.reconnect,epoch:options.epoch}))
 socket.onclose=()=>{clearTimeout(deadline);if(events!==socket)return;events=null;if(auth)reconnect();else notice('无法连接房间服务')}
 events.onmessage=e=>{
   if(events!==socket)return
   const d=JSON.parse(e.data),p=peers.get(d.id)
   switch(d.type){
    case 'denied':events.close();events=null;if(auth)reset();notice(d.reason);checkAccess();break
    case 'moved':reset();notice('会议已转到另一台设备');break
    case 'ended':reset();notice('会议已结束');break
    case 'full':events.close();events=null;notice('房间已满，最多 4 人');break
    case 'welcome':
      clearTimeout(deadline)
      const recovered=!!auth
      clearRetry()
      for(const p of peers.values()){p.pc.close();p.view.box.remove()}
      peers.clear()
      nick.value=d.name||nick.value
      $('#handoff').hidden=true
      $('#mini').hidden=false
      auth={id:d.id,epoch:d.epoch,host:d.host};config={iceServers:d.iceServers}
      $('#probe').hidden=!d.host
      if(d.host)notice(d.iceServers.some(s=>s.username)?'已启用中继备用线路':'当前仅支持直连')
      history.replaceState(null,'','#'+room)
      $('#home').hidden=true;$('#call').hidden=false
      document.body.append(controls);stage.append(selfView.box)
      for(const b of [...controls.children].slice(2))b.hidden=false
      $('#share').hidden=!navigator.mediaDevices?.getDisplayMedia
      d.peers.forEach(u=>connect(u,true))
      refresh();count()
      if(recovered)notice('已重新加入会议')
      if(options.call)ringFriend(options.call)
      if(options.incoming)respond(options.incoming,'answer')
      break
    case 'join':connect(d,false);count();notice(d.name+' 加入了房间');break
    case 'left':if(p){p.pc.close();p.view.box.remove();peers.delete(d.id);count();notice(p.name+' 离开了房间')}break
    case 'state':if(p){p.state=d.data;p.paint()}break
    case 'signal':if(p)p.queue=p.queue.then(()=>p.handle(d.data)).catch(()=>notice('连接异常，请重新加入'));break
    case 'chat':{
      const n=document.createElement('b'),m=document.createElement('p')
      n.textContent=d.id===auth.id?'我':d.name;m.textContent=d.data
      $('#messages').append(n,m);m.scrollIntoView()
      if(panel.hidden)$('#talk').classList.add('unread')
    }
   }
 }
}
function reset(){
 history.replaceState(null,'',location.pathname)
 clearRetry()
 if(calling)contactSend({type:'cancel',to:calling})
 calling=null
 $('#book').close()
 closeMini()
 $('#mini').hidden=true
 $('#handoff').hidden=true
 $('#probe').hidden=true
 $('#probeResult').textContent=''
 events?.close();events=null;auth=null
 for(const p of peers.values()){p.pc.close();p.view.box.remove()}
 peers.clear()
 for(const k of Object.keys(tracks)){tracks[k].stop();delete tracks[k]}
 $('#preview').append(selfView.box);$('article').append(controls)
 for(const b of [...controls.children].slice(2))b.hidden=true
 panel.hidden=true;$('#messages').replaceChildren();$('#message').value=''
 $('#talk').classList.remove('unread')
 $('#home').hidden=false;$('#call').hidden=true;$('#status').textContent='视频通话'
 code.value=room;refresh()
 $('#create').hidden=!canHost;$('h1').textContent='见一面吧。';$('section p').textContent='创建房间，把链接发给想见的人。';$('.divider').textContent='或加入已有房间'
}
$('#leave').onclick=()=>{reset();history.replaceState(null,'',location.pathname);setTimeout(lookup,500)}
window.addEventListener('pagehide',()=>{if(events||auth)reset();else{for(const k of Object.keys(tracks)){tracks[k].stop();delete tracks[k]}refresh()}})
$('#invite').onclick=async()=>{
 try{await navigator.clipboard.writeText(location.href);notice(['127.0.0.1','localhost'].includes(location.hostname)?'链接已复制，仅限本机打开':'邀请链接已复制')}
 catch{prompt('复制邀请链接',location.href)}
}
$('#talk').onclick=()=>{panel.hidden=!panel.hidden;$('#talk').classList.remove('unread');if(!panel.hidden){$('#message').focus();$('#messages').scrollTop=$('#messages').scrollHeight}}
$('#close').onclick=$('#talk').onclick
$('#chat').onsubmit=e=>{e.preventDefault();const m=$('#message');if(m.value.trim())send('chat',m.value.trim());m.value=''}
$('#create').type='button'
const newRoom=()=>Array.from(crypto.getRandomValues(new Uint32Array(3)),x=>String(x%10000).padStart(4,'0')).join('')
$('#create').onclick=()=>enter(newRoom(),true)
$('#entry').onsubmit=e=>{e.preventDefault();enter(code.value.split('#').pop().replace(/\s/g,''))}
code.value=location.hash.slice(1)
if(code.value){$('h1').textContent='准备加入';$('section p').textContent='确认昵称和设备后，点击「加入」。';$('#create').hidden=true;$('.divider').textContent='邀请房间'}
paint()

let canHost=false
let backend='call.yuanens.com'
function sessionToken(){
 try{return JSON.parse(localStorage.getItem('xiangqi:token'))||''}catch{return ''}
}
async function checkAccess(action,target){
 if(auth)return
 const token=sessionToken()
 const label=$('#account')
 $('#handoff').hidden=$('#entry').hidden=$('#admin').hidden=true
 $('#login').hidden=false
 canHost=false
 label.textContent='请使用本站正式账号登录后参会。'
 if(!token){stopContacts();return}
 try{
   const load=()=>fetch('https://'+backend+'/access',{signal:AbortSignal.timeout(6000),method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({action,target})})
   const r=await load().catch(()=>{backend='yuanens-yunjian.yuanens.workers.dev';return load()})
   if(r.status===401){stopContacts();return}
   if(!r.ok)throw Error()
   const rights=await r.json()
   if(sessionToken()!==token)return
   showActive(rights.resume)
   startContacts(token)
   canHost=rights.host
   $('#login').hidden=true
   $('#entry').hidden=false
   $('#create').hidden=!canHost||!!location.hash
   $('#admin').hidden=!rights.admin
   label.textContent=rights.admin?'管理员 · 可发起会议':canHost?'已授权 · 可发起会议':'已登录 · 可凭邀请加入会议'
   if(!canHost&&!location.hash){$('section p').textContent='输入主持人分享的房间号或链接。';$('.divider').textContent='加入会议'}
   $('#grants').replaceChildren()
   for(const email of rights.hosts||[]){
     const row=document.createElement('div'),b=document.createElement('button')
     row.className='row'
     b.textContent='撤销'
     b.onclick=()=>{if(confirm('撤销 '+email+' 的发起权限？'))checkAccess('remove',email)}
     row.append(email,b);$('#grants').append(row)
   }
 }catch{label.textContent='核验失败，请刷新页面重试'}
}
$('#grant').onsubmit=e=>{
 e.preventDefault()
 const input=$('#grant input')
 checkAccess('grant',input.value)
 input.value=''
}
window.addEventListener('storage',e=>{if(e.key==='xiangqi:token'){stopContacts();if(auth||events)reset();checkAccess()}})
window.addEventListener('focus',()=>{if(!auth){if(!$('#login').hidden)checkAccess();else lookup()}})

$('#probe').onclick=async()=>{
 const b=$('#probe'),result=$('#probeResult'),meeting=auth
 if(!auth||peers.size){result.textContent='请在自己单独开会时自测。';return}
 if(!config.iceServers.some(s=>s.username)){result.textContent='未获取到中继凭据，请重新创建会议。';return}
 b.disabled=true
 result.textContent='正在测试合成音视频，预计需要 5 至 20 秒…'
 try{
   const ok=await testRelay(config.iceServers)
   if(auth===meeting)result.textContent=ok?'中继测试通过，已收到合成音频并解码视频。':'本机未能通过中继收发音视频，请换网络再试。'
 }catch{if(auth===meeting)result.textContent='本次自测未完成，请使用桌面版 Chrome 重试。'}
 finally{b.disabled=false}
}

const desktop=window.yunjianDesktop
const mini=$('#mini')
const handoff=$('#handoff')
function showActive(active){
 handoff.hidden=!active||!!events
 if(handoff.hidden)return
 $('#handoff b').textContent=active.rejoin?'会议仍在进行':'另一台设备正在开会'
 $('#resume').textContent=active.rejoin?'重新加入':'接续会议'
 $('#roomHint').textContent=active.room.match(/.{4}/g).join(' ')
 $('#resume').onclick=()=>enter(active.room,false,active.rejoin?null:active.id,{epoch:active.epoch})
}
async function lookup(){
 const token=sessionToken()
 if(auth||events||document.hidden||!token||$('#entry').hidden)return
 try{
   const r=await fetch('https://'+backend+'/access',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:'{"action":"lookup"}',signal:AbortSignal.timeout(6000)})
   if(r.status===401){stopContacts();return checkAccess()}
   if(r.ok&&token===sessionToken())showActive((await r.json()).resume)
 }catch{}
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)lookup()})
setInterval(lookup,20000)
function closeMini(){
 desktop?.mini(false)
 if(document.pictureInPictureElement)document.exitPictureInPicture().catch(()=>{})
 document.body.classList.remove('compact')
 mini.textContent='小窗'
}
desktop?.observe(on=>{
 document.body.classList.toggle('compact',on)
 panel.hidden=true
 mini.textContent=on?'还原':'小窗'
})
mini.onclick=async()=>{
 if(desktop)return desktop.mini(!document.body.classList.contains('compact'))
 if(document.pictureInPictureElement)return closeMini()
 const video=[...peers.values()].map(p=>p.view.video).find(v=>!v.hidden&&v.readyState>=2)||selfView.video
 if(video.hidden||video.readyState<2)return notice('请先开启视频或等待对方画面')
 try{
   if(document.pictureInPictureEnabled&&video.requestPictureInPicture){
     await video.requestPictureInPicture()
     mini.textContent='还原'
     video.addEventListener('leavepictureinpicture',()=>mini.textContent='小窗',{once:true})
   }else if(video.webkitSupportsPresentationMode?.('picture-in-picture')){
     video.webkitSetPresentationMode('picture-in-picture')
   }else notice('当前浏览器不支持画中画，可使用桌面版置顶')
 }catch{notice('无法开启画中画，请检查浏览器与系统权限')}
}

let contacts,contactRetry,calling,incoming,bellTimer,rows=[]
const book=$('#book'),bell=$('#incoming')
function contactSend(msg){
 if(contacts?.readyState===WebSocket.OPEN){contacts.send(JSON.stringify(msg));return true}
 notice('好友服务尚未连接，请稍后再试')
 return false
}
function ringFriend(to){
 if(calling)contactSend({type:'cancel',to:calling})
 calling=to
 contactSend({type:'ring',to,room,epoch:auth.epoch})
}
function respond(call,type){contactSend({type,to:call.from,id:call.id})}
function dismiss(){
 clearTimeout(bellTimer);incoming=null;bell.close()
 document.title='云见 · 视频通话'
}
function stopContacts(){
 clearTimeout(contactRetry)
 contacts?.close();contacts=null
 rows=[];book.close();dismiss();$('#friends').hidden=true
}
function startContacts(token){
 if(contacts||!token)return
 clearTimeout(contactRetry)
 const socket=contacts=new WebSocket('wss://'+backend+'/friends')
 socket.onopen=()=>socket.send(JSON.stringify({type:'login',token}))
 socket.onclose=e=>{
   if(contacts!==socket)return
   contacts=null
   $('#feedback').textContent='正在重新连接好友服务…'
   if(e.code===1008){stopContacts();return}
   contactRetry=setTimeout(()=>startContacts(sessionToken()),5000)
 }
 socket.onmessage=e=>{
   if(socket!==contacts)return
   const d=JSON.parse(e.data)
   if(d.type==='contacts'){
     rows=d.rows
     $('#friends').hidden=false
     $('#feedback').textContent=''
     drawFriends()
   }
   if(d.type==='note'){
     if(book.open)$('#feedback').textContent=d.text
     else notice(d.text)
   }
   if(d.type==='dismiss'&&incoming?.id===d.id)dismiss()
   if(d.type==='incoming'){
     if(events||auth||incoming)return
     incoming=d
     $('#caller').textContent=d.from
     document.title='视频来电 · 云见'
     book.close();bell.showModal()
     bellTimer=setTimeout(()=>{dismiss();notice('未接来电 · '+d.from)},30000)
     try{
       const ctx=new AudioContext(),gain=ctx.createGain()
       gain.gain.value=.07;gain.connect(ctx.destination)
       for(const [offset,hz] of [[0,660],[.2,880],[.7,660],[.9,880]]){
         const osc=ctx.createOscillator();osc.frequency.value=hz;osc.connect(gain)
         osc.start(ctx.currentTime+offset);osc.stop(ctx.currentTime+offset+.16)
       }
       setTimeout(()=>ctx.close(),1300)
     }catch{}
   }
 }
}
function drawFriends(){
 const list=$('#roster')
 list.replaceChildren()
 const pending=rows.filter(r=>r.status==='received').length
 $('#friends').textContent=pending?'好友 '+pending:'好友'
 if(!rows.length)list.textContent='还没有好友，输入邮箱发送第一份申请。'
 for(const {email,status} of rows){
   const line=document.createElement('div'),label=document.createElement('span')
   line.className='contact'
   label.textContent=email
   line.append(label)
   function action(text,fn){
     const b=document.createElement('button')
     b.textContent=text;b.onclick=fn;line.append(b)
   }
   if(status==='received')action('同意',()=>contactSend({type:'accept',to:email}))
   if(status==='friend'&&(auth?auth.host:canHost))action('呼叫',()=>{
     book.close()
     if(auth)ringFriend(email)
     else enter(newRoom(),true,null,{call:email})
   })
   action(status==='received'?'拒绝':status==='sent'?'撤回申请':'删除',()=>{
     if(status!=='friend'||confirm('删除好友 '+email+'？'))contactSend({type:'remove',to:email})
   })
   list.append(line)
 }
}
$('#friends').onclick=()=>{drawFriends();book.showModal()}
$('#bookClose').onclick=()=>book.close()
$('#addContact').onsubmit=e=>{
 e.preventDefault()
 const input=$('#addContact input')
 if(contactSend({type:'add',to:input.value.trim()}))input.value=''
}
$('#decline').onclick=()=>{if(incoming)respond(incoming,'decline');dismiss()}
bell.oncancel=()=>$('#decline').click()
$('#answer').onclick=()=>{
 const call=incoming
 dismiss()
 if(call)enter(call.room,false,null,{epoch:call.epoch,incoming:call})
}
window.addEventListener('pagehide',stopContacts)
window.addEventListener('pageshow',e=>{if(e.persisted)checkAccess()})
checkAccess()
