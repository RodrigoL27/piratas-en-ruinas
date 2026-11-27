import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { arena, newDuel, command, tick, vistaDuelo } from './sim.mjs'

const rooms = new Map()
const files = Object.fromEntries(Object.entries({
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/client.js': ['client.js', 'text/javascript; charset=utf-8'],
  '/sfx/cannon_fire_1.ogg': ['sfx/cannon_fire_1.ogg', 'audio/ogg'],
  '/sfx/cannon_hit_ship_short.ogg': ['sfx/cannon_hit_ship_short.ogg', 'audio/ogg'],
  '/sfx/cannon_miss_1.ogg': ['sfx/cannon_miss_1.ogg', 'audio/ogg'],
  '/sfx/ship_ram_ship_shortened.ogg': ['sfx/ship_ram_ship_shortened.ogg', 'audio/ogg'],
  '/sfx/cegadora.ogg': ['sfx/cegadora.ogg', 'audio/ogg'],
  '/sfx/reparacion.ogg': ['sfx/reparacion.ogg', 'audio/ogg'],
  '/phaser.js': ['phaser.js', 'text/javascript; charset=utf-8'],
}).map(([url,[file,type]]) => [url,[readFileSync(new URL('./public/'+file, import.meta.url)),type]]))
const json = (res,status,data) => res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(data))
const server = createServer(async (req,res) => {
  try {
    const url = new URL(req.url,'http://localhost')
    if (req.method === 'GET' && Object.hasOwn(files,url.pathname)) {
      const [body,type] = files[url.pathname]
      return res.writeHead(200,{'Content-Type':type,'Cache-Control':url.pathname==='/phaser.js'?'no-cache':'no-store'}).end(body)
    }
    if (req.method === 'GET' && url.pathname === '/arena') return json(res,200,arena)
    if (req.method !== 'POST') return json(res,404,{error:'Ruta desconocida'})
    let raw = ''
    for await (const chunk of req) {
      raw += chunk
      if (raw.length > 2048) return json(res,413,{error:'Solicitud demasiado grande'})
    }
    const data = JSON.parse(raw || '{}')
    const now = Date.now()
    let code = String(data.code ?? '').toUpperCase()
    if (url.pathname === '/create') {
      if (rooms.size >= 100) return json(res,503,{error:'Servidor lleno'})
      do { code = randomBytes(3).toString('hex').toUpperCase() } while (rooms.has(code))
      rooms.set(code,{tokens:[], seen:[], streams:new Map(), duel:newDuel(), created:now})
    }
    const room = rooms.get(code)
    if (!room) return json(res,404,{error:'La sala no existe o caducó'})
    if (url.pathname === '/create' || url.pathname === '/join') {
      if (room.tokens.length === 2) return json(res,409,{error:'La sala ya tiene dos jugadores'})
      const slot = room.tokens.length
      const token = randomBytes(24).toString('hex')
      room.tokens.push(token)
      room.seen[slot] = now
      if (slot === 1) room.duel.status = 'playing'
      return json(res,200,{code,token,slot})
    }
    const slot = room.tokens.indexOf(data.token)
    if (slot === -1) return json(res,403,{error:'Acceso inválido'})
    if (url.pathname === '/stream') {
      room.seen[slot] = now
      room.streams.get(slot)?.end()
      res.writeHead(200, {
        'Content-Type':'application/x-ndjson; charset=utf-8',
        'Cache-Control':'no-cache, no-transform',
        'X-Accel-Buffering':'no',
      })
      room.streams.set(slot,res)
      res.on('close', () => {
        if (room.streams.get(slot) === res) room.streams.delete(slot)
      })
      res.write(JSON.stringify(vistaDuelo(room.duel,slot))+'\n')
      return
    }
    if (url.pathname !== '/state' && url.pathname !== '/input') return json(res,404,{error:'Ruta desconocida'})
    room.seen[slot] = now
    if (url.pathname === '/input') command(room.duel,slot,data)
    return json(res,200,vistaDuelo(room.duel,slot))
  } catch {
    if (!res.headersSent) json(res,400,{error:'Solicitud inválida'})
  }
})
setInterval(() => {
  const now = Date.now()
  for (const [code,room] of rooms) {
    for (const [slot,res] of room.streams) {
      if (!res.destroyed && !res.writableEnded && !res.writableNeedDrain) room.seen[slot] = now
    }
    if (now - Math.max(...room.seen,room.created) > 120000) {
      for (const res of room.streams.values()) res.end()
      rooms.delete(code)
      continue
    }
    if (room.tokens.length === 2 && room.seen.some(last => now-last > 20000)) room.duel.status = 'disconnected'
    else tick(room.duel,0.04)

    if (room.streams.size) {
      for (const [slot,res] of room.streams) {
        if (!res.destroyed && !res.writableEnded && !res.writableNeedDrain) res.write(JSON.stringify(vistaDuelo(room.duel,slot))+'\n')
      }
    }
  }
},40).unref()
server.listen(Number(process.env.PORT || 3000),'0.0.0.0',() => console.log('Piratas en Ruinas · puerto '+server.address().port))
