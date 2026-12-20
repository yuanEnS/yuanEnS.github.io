// Test both media streams using synthetic tracks and a relay-only ICE path.
async function testRelay(iceServers){
 const audio=new AudioContext(), oscillator=audio.createOscillator()
 const output=audio.createMediaStreamDestination()
 const canvas=document.createElement('canvas')
 canvas.width=160;canvas.height=90
 const ctx=canvas.getContext('2d')
 const video=canvas.captureStream(6)
 const sender=new RTCPeerConnection({iceServers,iceTransportPolicy:'relay'})
 const receiver=new RTCPeerConnection({iceServers,iceTransportPolicy:'relay'})
 let n=0
 const tick=setInterval(()=>{ctx.fillStyle=n++%2?'#6155eb':'#333452';ctx.fillRect(0,0,160,90)},180)
 try{
   oscillator.connect(output);oscillator.start()
   await audio.resume()
   for(const track of [...video.getTracks(),...output.stream.getTracks()])sender.addTrack(track)
   for(const [a,b] of [[sender,receiver],[receiver,sender]]){
     const queue=[]
     a.onicecandidate=({candidate})=>{
       if(!candidate)return
       if(b.remoteDescription)b.addIceCandidate(candidate).catch(()=>{})
       else queue.push(candidate)
     }
     b.onsignalingstatechange=()=>{
       if(b.remoteDescription)for(const candidate of queue.splice(0))b.addIceCandidate(candidate).catch(()=>{})
     }
   }
   await sender.setLocalDescription(await sender.createOffer())
   await receiver.setRemoteDescription(sender.localDescription)
   await receiver.setLocalDescription(await receiver.createAnswer())
   await sender.setRemoteDescription(receiver.localDescription)
   for(let i=0;i<40;i++){
     await new Promise(resolve=>setTimeout(resolve,500))
     const stats=await receiver.getStats()
     const streams=[...stats.values()].filter(s=>s.type==='inbound-rtp'&&s.bytesReceived>0)
     if(streams.some(s=>s.kind==='audio')&&streams.some(s=>s.kind==='video'&&s.framesDecoded>0))return true
     if(sender.connectionState==='failed'||receiver.connectionState==='failed')break
   }
   return false
 }finally{
   clearInterval(tick);sender.close();receiver.close()
   for(const track of [...video.getTracks(),...output.stream.getTracks()])track.stop()
   await audio.close()
 }
}
