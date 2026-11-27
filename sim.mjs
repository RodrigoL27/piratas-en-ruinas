export const arena = { width: 2800, height: 1700, islands: [
  { x: 1000, y: 565, radio: 132 },
  { x: 1820, y: 1150, radio: 155 },
  { x: 530, y: 440, radio: 25 },
  { x: 1390, y: 1090, radio: 32 },
  { x: 2280, y: 650, radio: 29 },
  { x: 620, y: 1130, radio: 31 },
  { x: 1080, y: 970, radio: 26 },
  { x: 1810, y: 470, radio: 33 },
  { x: 2380, y: 1280, radio: 36 },
] }
const clamp = (n,min,max) => Math.max(min,Math.min(max,n))
const range = 340
const W_RECARGA = 8
const W_MAX = 2
const ORO_MAXIMO = 100
const VIDA_POR_REPARACION = 2
const INTERVALO_REPARACION = 0.5
const ESPERA_REPARACION = 3
const invisible = (barco, time) => barco.invisibleHasta > time

function registrarCombate(barco, time) {
  barco.ultimoCombate = time
  if (invisible(barco,time)) {
    barco.invisibleHasta = 0
    barco.cool.invisibilidad = time + 30
  }
}

export function vistaDuelo(g, slot) {
  const oculto = invisible(g.ships[1-slot],g.time)
  return {
    ...g,
    ships: g.ships.map((ship,id)=>oculto && id!==slot
      ? {hidden:true, x:0, y:0, angle:0}
      : ship),
    shots: oculto ? g.shots.filter(shot=>shot.id===slot) : g.shots,
    rays: oculto ? g.rays.filter(ray=>ray.id===slot) : g.rays,
    hits: oculto ? g.hits.filter(hit=>hit.id===slot) : g.hits,
  }
}
const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y)
const move = (p,angle,len) => ({x:p.x+Math.cos(angle)*len,y:p.y+Math.sin(angle)*len})
const bounded = p => ({x:clamp(p.x,28,arena.width-28),y:clamp(p.y,28,arena.height-28)})
const ready = {q:5,w:W_RECARGA,e:6,r:14,cura:10,armadura:15,rapidez:14,hielo:12}

function entry(a,b,p,r) {
  const dx=b.x-a.x, dy=b.y-a.y, x=a.x-p.x, y=a.y-p.y
  const c=x*x+y*y-r*r, dot=x*dx+y*dy, n=dx*dx+dy*dy
  if (c<=0) return 0
  const disc=dot*dot-n*c
  if (!n || dot>=0 || disc<0) return Infinity
  const t=(-dot-Math.sqrt(disc))/n
  return t<=1 ? t : Infinity
}
const mix=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t})
function coast(a,b,r) {
  let t=Infinity, island
  for (const i of arena.islands) {
    const next=entry(a,b,i,i.radio+r)
    if (next<t) { t=next; island=i }
  }
  return {t,island}
}
function sail(a,b,slide=true) {
  b=bounded(b)
  const {t,island}=coast(a,b,24)
  if (!island) return b
  const p=mix(a,b,Math.max(0,t-0.25/Math.max(1,distance(a,b))))
  if (!slide) return p
  const angle=Math.atan2(p.y-island.y,p.x-island.x)+Math.PI/2
  const along=(b.x-p.x)*Math.cos(angle)+(b.y-p.y)*Math.sin(angle)
  return sail(p,move(p,angle,along),false)
}
function ships() {
  return [[160,160,0],[2640,1540,Math.PI]].map(([x,y,angle])=>({
    x,y,angle,hp:100,speed:0,goal:null,auto:false,cool:{},next:0,
    shield:0,rapid:0,slow:0,blind:0,dash:null,wCargas:W_MAX,wRecarga:0,invisibleHasta:0,ultimoCombate:null,oro:ORO_MAXIMO,ultimaAmenaza:0,proximaReparacion:0,reparando:false,reparacionDisponible:false,
  }))
}
export const newDuel=()=>({ships:ships(),score:[0,0],round:1,status:'waiting',time:0,shots:[],rays:[],hits:[],winner:null})
function shoot(g,id,kind,angle) {
  const [speed,left,damage,radius]=({basic:[420,340,10,4],q:[540,420,16,7],r:[560,440,0,8]})[kind]
  registrarCombate(g.ships[id],g.time)
  const {x,y}=g.ships[id]
  g.shots.push({x,y,id,kind,angle,speed,left,damage,radius})
}
export function command(g,id,input) {
  if (g.status==='finished' && input.action==='rematch') {
    Object.assign(g,newDuel(),{status:'playing'})
    return
  }
  if (g.status!=='playing') return
  const p=g.ships[id], enemy=g.ships[1-id], action=input.action
  const point={x:input.x,y:input.y}
  const aimed=Number.isFinite(point.x)&&Number.isFinite(point.y)&&Math.abs(point.x)<10000&&Math.abs(point.y)<10000
  if ((action==='navigate' || action==='navigateMap') && aimed) {
    if (action==='navigate' && !invisible(enemy,g.time) && distance(point,enemy)<=28 && distance(p,enemy)<=490) {
      p.auto=true
    } else {
      p.goal=bounded(point)
    }
    return
  }
  if (action==='reparar') {
    if (p.reparando) {
      p.reparando=false
      p.proximaReparacion=0
    } else if (puedeReparar(g,p,enemy)) {
      p.reparando=true
      p.proximaReparacion=g.time+INTERVALO_REPARACION
    }
    return
  }
  if (action==='invisibilidad') {
    if ((p.cool.invisibilidad??0)>g.time || g.time-(p.ultimoCombate??-Infinity)<5) return
    p.invisibleHasta=g.time+15
    p.cool.invisibilidad=p.invisibleHasta+30
    p.auto=false
    enemy.auto=false
    return
  }
  if (!Object.hasOwn(ready,action) || (p.cool[action]??0)>g.time) return
  if (['q','w','e','r'].includes(action) && (!aimed || distance(p,point)<1)) return
  const angle=Math.atan2(point.y-p.y,point.x-p.x)
  switch(action) {
    case 'q': case 'r': shoot(g,id,action,angle); break
    case 'w': {
      if (p.wCargas===0 || p.dash) return
      const end=sail(p,move(p,angle,110),false)
      if (distance(p,end)<1) return
      p.dash={start:{x:p.x,y:p.y},end,at:g.time}
      p.goal=null
      p.speed=0
      if (p.wCargas===W_MAX) p.wRecarga=g.time+W_RECARGA
      p.wCargas--
      return
    }
    case 'e': {
      const start={x:p.x,y:p.y}, end=move(start,angle,500)
      const length=500*Math.min(1,coast(start,end,14).t)
      if (length<1) return
      registrarCombate(p,g.time)
      g.rays.push({start,angle,length,id,at:g.time+0.5,previous:0,hit:false})
      break
    }
    case 'cura': if(p.hp===100)return; p.hp=Math.min(100,p.hp+12); break
    case 'armadura': p.shield=g.time+3; break
    case 'rapidez': p.rapid=g.time+4;p.next=Math.min(p.next,g.time+0.65);break
    case 'hielo':
      if(invisible(enemy,g.time) || !p.auto || distance(p,enemy)>range || coast(p,enemy,0).island) return
      registrarCombate(p,g.time)
      registrarCombate(enemy,g.time)
      enemy.slow=g.time+2.5
      break
  }
  p.cool[action]=g.time+ready[action]
}
function hit(g,id,amount,kind) {
  const p=g.ships[id]
  registrarCombate(p,g.time)
  if(kind==='r') p.blind=g.time+2.5
  if(p.shield>g.time) amount=Math.round(amount*0.65)
  p.hp=Math.max(0,p.hp-amount)
  g.hits.push({ id, x:p.x,y:p.y,amount,kind,at:g.time })
  if(p.hp>0) return
  g.score[1-id]++
  g.winner=1-id
  g.status=g.score[1-id]===2?'finished':'round'
  g.resume=g.time+1.7
}
function puedeReparar(g,p,e) {
  return (invisible(e,g.time) || distance(p,e)>range) && p.hp<100 && p.oro>0 &&
    g.time-Math.max(p.ultimaAmenaza,p.ultimoCombate??0)>=ESPERA_REPARACION
}

function reparar(g,p,e) {
  if (!invisible(e,g.time) && distance(p,e)<=range) p.ultimaAmenaza=g.time
  p.reparacionDisponible=puedeReparar(g,p,e)
  if (!p.reparacionDisponible) {
    p.proximaReparacion=0
    p.reparando=false
    return
  }
  if (!p.reparando || g.time<p.proximaReparacion) return
  const vida=Math.min(VIDA_POR_REPARACION,100-p.hp,p.oro)
  p.hp+=vida
  p.oro-=vida
  p.proximaReparacion=g.time+INTERVALO_REPARACION
  p.reparacionDisponible=p.hp<100 && p.oro>0
  p.reparando=p.reparacionDisponible
}

export function tick(g,dt) {
  if(!['playing','round'].includes(g.status)) return
  g.time+=dt
  if(g.status==='round') {
    if(g.time>=g.resume) Object.assign(g,{ships:ships().map(ship=>({...ship,ultimaAmenaza:g.time})),shots:[],rays:[],hits:[],round:g.round+1,status:'playing',winner:null})
    return
  }
  g.hits=g.hits.filter(h=>g.time-h.at<0.55)
  for(const [id,p] of g.ships.entries()) {
    if (p.wCargas<W_MAX && g.time>=p.wRecarga) {
      p.wCargas++
      p.wRecarga=p.wCargas<W_MAX ? p.wRecarga+W_RECARGA : 0
    }
    if (p.dash) {
      const t=clamp((g.time-p.dash.at)/0.14,0,1)
      Object.assign(p,mix(p.dash.start,p.dash.end,1-(1-t)**2))
      if(t===1)p.dash=null
    } else {
      let target=0
      if(p.goal) {
        const d=distance(p,p.goal)
        if(d<=8){p.goal=null;p.speed=0}
        else {
          const angle=Math.atan2(p.goal.y-p.y,p.goal.x-p.x)
          const diff=Math.atan2(Math.sin(angle-p.angle),Math.cos(angle-p.angle))
          p.angle+=clamp(diff,-7*dt,7*dt)
          target=Math.min(210,d*4)*Math.max(0,Math.cos(diff))
        }
      }
      p.speed+=clamp(target-p.speed,-360*dt,240*dt)
      Object.assign(p,sail(p,move(p,p.angle,p.speed*dt*(p.slow>g.time?0.65:1))))
    }
    const e=g.ships[1-id]
    if (p.auto && !invisible(e,g.time) && distance(p,e)<=range && p.next<=g.time && p.blind<=g.time) {
      shoot(g,id,'basic',Math.atan2(e.y-p.y,e.x-p.x))
      p.next=g.time+(p.rapid>g.time?0.65:1)
    }
  }
  g.shots=g.shots.filter(s=>{
    if(g.status!=='playing')return false
    const e=g.ships[1-s.id]
    if(s.kind==='basic') {
      if (invisible(e,g.time)) return false
      s.angle=Math.atan2(e.y-s.y,e.x-s.x)
    }
    const len=Math.min(s.speed*dt,s.left), end=move(s,s.angle,len)
    const land=coast(s,end,s.radius).t, impact=entry(s,end,e,24+s.radius)
    if(impact<=1 && impact<land){hit(g,1-s.id,s.damage,s.kind);return false}
    if(land<=1)return false
    Object.assign(s,end)
    s.left-=len
    return s.left>0
  })
  g.rays=g.rays.filter(r=>{
    if(g.status!=='playing')return false
    if(g.time<r.at)return true
    const length=Math.min(r.length,(g.time-r.at)*500/0.38)
    const target=g.ships[1-r.id]
    if(!r.hit && entry(move(r.start,r.angle,r.previous),move(r.start,r.angle,length),target,38)<=1) {
      r.hit=true
      hit(g,1-r.id,22,'e')
    }
    r.previous=length
    return length<r.length
  })
  if (g.status==='playing') {
    for (const [id,barco] of g.ships.entries()) reparar(g,barco,g.ships[1-id])
  }
}
