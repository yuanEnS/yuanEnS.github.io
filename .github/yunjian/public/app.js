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
 if(!auth)return
 fetch('/send?room='+room,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...auth,type,data,to})})
 .then(r=>{if(!r.ok)throw Error()}).catch(()=>notice('发送失败，请检查网络并重新加入'))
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
function refresh(){
 selfView.video.srcObject=current()?new MediaStream([current()]):null
 for(const p of peers.values())for(const k of ['audio','video']){
   p[k]?.sender.replaceTrack(k==='video'?current():tracks.mic||null).catch(()=>notice('设备切换失败，请重新加入'))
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
      if(!api||(key==='share'&&!api.getDisplayMedia))return notice('当前浏览器不支持，请使用 HTTPS 或 localhost 下的桌面 Chrome')
      const stream=await (key==='share'?api.getDisplayMedia({video:true}):api.getUserMedia(key==='mic'?{audio:true}:{video:{width:{ideal:960},height:{ideal:540}}}))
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
 peers.set(user.id,p)
 stage.append(view.box)
 view.video.srcObject=stream
 p.paint=()=>view.render(user.name,p.state,pc.connectionState==='connected')
 p.paint()
 pc.ontrack=e=>{stream.addTrack(e.track);e.track.onunmute=()=>{view.video.play().catch(()=>{if(view.video.paused)notice('点击通话画面播放声音')})}}
 view.box.onclick=()=>view.video.play()
 pc.onconnectionstatechange=()=>{
   p.paint()
   if(pc.connectionState==='failed')notice('媒体连接失败，请更换网络或配置 TURN 服务')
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
function enter(key){
 if(events)return
 if(!/^\d{12}$/.test(key))return notice('请填写 12 位房间号或邀请链接')
 room=key
 nick.value=nick.value.trim()||'访客'+Math.floor(100+Math.random()*900)
 events=new EventSource('/events?room='+room+'&name='+encodeURIComponent(nick.value))
 events.onerror=()=>{events.close();events=null;if(auth){reset();notice('连接中断，请重新加入')}else notice('无法连接房间服务')}
 events.onmessage=e=>{
   const d=JSON.parse(e.data),p=peers.get(d.id)
   switch(d.type){
    case 'full':events.close();events=null;notice('房间已满，最多 4 人');break
    case 'welcome':
      auth={id:d.id,secret:d.secret};config={iceServers:d.iceServers}
      history.replaceState(null,'','#'+room)
      $('#home').hidden=true;$('#call').hidden=false
      document.body.append(controls);stage.append(selfView.box)
      for(const b of [...controls.children].slice(2))b.hidden=false
      d.peers.forEach(u=>connect(u,true))
      refresh();count();break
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
}
$('#leave').onclick=()=>{reset();history.replaceState(null,'',location.pathname)}
window.addEventListener('pagehide',()=>{if(events)reset();else Object.values(tracks).forEach(t=>t.stop())})
$('#invite').onclick=async()=>{
 try{await navigator.clipboard.writeText(location.href);notice(['127.0.0.1','localhost'].includes(location.hostname)?'链接已复制，仅限本机打开':'邀请链接已复制')}
 catch{prompt('复制邀请链接',location.href)}
}
$('#talk').onclick=()=>{panel.hidden=!panel.hidden;$('#talk').classList.remove('unread');if(!panel.hidden){$('#message').focus();$('#messages').scrollTop=$('#messages').scrollHeight}}
$('#close').onclick=$('#talk').onclick
$('#chat').onsubmit=e=>{e.preventDefault();const m=$('#message');if(m.value.trim())send('chat',m.value.trim());m.value=''}
$('#create').type='button'
$('#create').onclick=()=>enter(Array.from(crypto.getRandomValues(new Uint32Array(3)),x=>String(x%10000).padStart(4,'0')).join(''))
$('#entry').onsubmit=e=>{e.preventDefault();enter(code.value.split('#').pop().replace(/\s/g,''))}
code.value=location.hash.slice(1)
if(code.value){$('h1').textContent='准备加入';$('section p').textContent='确认昵称和设备后，点击「加入」。';$('#create').hidden=true;$('.divider').textContent='邀请房间'}
paint()
