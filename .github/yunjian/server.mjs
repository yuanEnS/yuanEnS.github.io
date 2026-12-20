import http from 'node:http'
import https from 'node:https'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'

const rooms = new Map()
const files = {'/':['index.html','text/html'], '/style.css':['style.css','text/css'], '/app.js':['app.js','text/javascript']}
const env = process.env
const iceServers = JSON.parse(env.ICE_SERVERS || '[{"urls":"stun:stun.l.google.com:19302"}]')
function send(user,data){
  user.res.write('data: '+JSON.stringify(data)+'\n\n')
}
function broadcast(room,data,except){
  for(const u of room.values()) if(u!==except) send(u,data)
}
async function handle(req,res){
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'")
  function fail(code){res.writeHead(code);res.end()}
  try {
    const {pathname,searchParams:q}=new URL(req.url,'http://localhost')
    if(Object.hasOwn(files,pathname)){
      const [file,type]=files[pathname]
      res.setHeader('Content-Type',type+'; charset=utf-8')
      return res.end(readFileSync(new URL('public/'+file,import.meta.url)))
    }
    const key=q.get('room')
    if(!/^\d{12}$/.test(key))return fail(400)
    const room=rooms.get(key)||new Map()
    if(pathname==='/events' && req.method==='GET'){
      res.writeHead(200,{'Content-Type':'text/event-stream','X-Accel-Buffering':'no'})
      if(room.size>=4)return res.end('data: {"type":"full"}\n\n')
      const user={id:randomUUID(),secret:randomUUID(),name:q.get('name')?.trim().slice(0,20)||'访客',res}
      send(user,{type:'welcome',id:user.id,secret:user.secret,iceServers,peers:Array.from(room.values(),({id,name,state})=>({id,name,state}))})
      broadcast(room,{type:'join',id:user.id,name:user.name})
      rooms.set(key,room)
      room.set(user.id,user)
      const ping=setInterval(()=>res.write(': ping\n\n'),15000)
      res.on('close',()=>{
        clearInterval(ping)
        room.delete(user.id)
        broadcast(room,{type:'left',id:user.id})
        if(!room.size)rooms.delete(key)
      })
      return
    }
    if(pathname!=='/send'||req.method!=='POST'||req.headers['content-type']!=='application/json')return fail(404)
    let raw=''
    req.setEncoding('utf8')
    for await(const part of req){raw+=part;if(raw.length>65536)return fail(413)}
    const {id,secret,type,to,data}=JSON.parse(raw)
    const u=room.get(id)
    if(!u||u.secret!==secret)return fail(403)
    if(type==='signal'&&room.has(to))send(room.get(to),{type,id,data})
    if(type==='chat'&&typeof data==='string')broadcast(room,{type,id,name:u.name,data:data.slice(0,500)})
    if(type==='state'){
      u.state={mic:!!data.mic,cam:!!data.cam,sharing:!!data.sharing}
      broadcast(room,{type,id,data:u.state},u)
    }
    res.end()
  }catch{fail(400)}
}
const tls=env.KEY&&env.CERT
const server=tls?https.createServer({key:readFileSync(env.KEY),cert:readFileSync(env.CERT)},handle):http.createServer(handle)
server.listen(Number(env.PORT||8787),env.HOST||'127.0.0.1',()=>console.log((tls?'https':'http')+'://localhost:'+server.address().port))
export default server
