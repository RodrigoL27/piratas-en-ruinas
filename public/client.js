const el = id => document.getElementById(id)
let arena
async function cargarArena(){
  const response=await fetch('/arena')
  if(!response.ok)throw new Error('No se pudo cargar el mapa ('+response.status+'). Intenta otra vez.')
  return response.json()
}
const mini={x:1226,y:24,width:190,height:116}
const advance=(p,a,n)=>({x:p.x+Math.cos(a)*n,y:p.y+Math.sin(a)*n})
let room, state, cameraPoint, session, pending=false
let audio
let ruido
document.addEventListener('pointerdown',()=>{
  if(!globalThis.AudioContext)return
  audio??=new AudioContext()
  if(audio.state==='suspended')void audio.resume().catch(()=>{})
},{passive:true})

// Capas de ruido filtrado para cañón, agua, madera y metales.
const sonidos={
  q:[[140,.52,.36,'lowpass'],[430,.19,.18,'bandpass'],[1800,.045,.22,'bandpass']],
  w:[[560,.31,.17,'bandpass'],[2600,.16,.12,'highpass']],
  e:[[135,.47,.2,'lowpass'],[1700,.3,.09,'bandpass']],
  r:[[380,.27,.12,'bandpass'],[1600,.07,.065,'highpass']],
  impacto:[[190,.26,.24,'lowpass'],[820,.12,.19,'bandpass'],[2400,.045,.12,'highpass']],
  armadura:[[1950,.11,.12,'bandpass'],[430,.17,.08,'bandpass']],
  cura:[[660,.22,.09,'bandpass'],[1200,.07,.06,'bandpass']],
  rapidez:[[1150,.16,.1,'bandpass'],[300,.13,.08,'lowpass']],
  hielo:[[3100,.14,.11,'highpass'],[900,.24,.065,'bandpass']],
  invisibilidad:[[470,.39,.115,'bandpass']],
  reparar:[[820,.14,.115,'bandpass'],[240,.21,.085,'lowpass']],
}

const muestrasNavales={
  q:['cannon_fire_1',.40,1], w:['cannon_miss_1',.30,1.35],
  e:['cannon_fire_1',.29,.72], impacto:['cannon_hit_ship_short',.34,1.15],
  r:['cegadora',.43,1], reparar:['reparacion',.31,1],
}
const grabaciones=new Map()
for(const [archivo] of Object.values(muestrasNavales)){
  if(grabaciones.has(archivo))continue
  const elementos=Array.from({length:3},()=>{
    const a=new Audio('/sfx/'+archivo+'.ogg')
    a.preload='auto'
    return a
  })
  grabaciones.set(archivo,elementos)
}

function sonar(tipo){
  const muestra=muestrasNavales[tipo]
  if(muestra){
    const [archivo,volumen,ritmo]=muestra
    const a=grabaciones.get(archivo).find(s=>s.paused||s.ended)
    if(a){
      a.currentTime=0
      a.volume=volumen
      a.playbackRate=ritmo
      void a.play().catch(()=>{})
    }
    return
  }
  if(audio?.state!=='running'||!sonidos[tipo])return
  if(!ruido){
    ruido=audio.createBuffer(1,audio.sampleRate,audio.sampleRate)
    const muestras=ruido.getChannelData(0)
    for(let i=0;i<muestras.length;i++)muestras[i]=Math.random()*2-1
  }

  const ahora=audio.currentTime
  if(tipo==='q'||tipo==='impacto'){
    const golpe=audio.createOscillator()
    const nivel=audio.createGain()
    golpe.frequency.setValueAtTime(tipo==='q'?84:122,ahora)
    golpe.frequency.exponentialRampToValueAtTime(32,ahora+.18)
    nivel.gain.setValueAtTime(tipo==='q'?.22:.095,ahora)
    nivel.gain.exponentialRampToValueAtTime(.001,ahora+.19)
    golpe.connect(nivel).connect(audio.destination)
    golpe.start(ahora)
    golpe.stop(ahora+.2)
    golpe.onended=()=>{golpe.disconnect();nivel.disconnect()}
  }
  for(const [frecuencia,duracion,volumen,tipoFiltro] of sonidos[tipo]){
    const fuente=audio.createBufferSource()
    const filtro=audio.createBiquadFilter()
    const ganancia=audio.createGain()
    fuente.buffer=ruido
    filtro.type=tipoFiltro
    filtro.frequency.setValueAtTime(frecuencia,ahora)
    filtro.frequency.exponentialRampToValueAtTime(frecuencia*.55,ahora+duracion)
    filtro.Q.value=tipoFiltro==='bandpass'?1.3:.5
    ganancia.gain.setValueAtTime(volumen,ahora)
    ganancia.gain.exponentialRampToValueAtTime(.001,ahora+duracion)
    fuente.connect(filtro).connect(ganancia).connect(audio.destination)
    fuente.start(ahora,Math.random()*.4,duracion)
    fuente.onended=()=>{fuente.disconnect();filtro.disconnect();ganancia.disconnect()}
  }
}

async function api(path,data){
  const response=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
  const result=await response.json().catch(()=>null)
  if(!response.ok||!result)throw new Error(result?.error||'El servidor no respondió correctamente ('+response.status+'). Intenta otra vez.')
  return result
}
async function enter(path,data){
  el('error').textContent=''
  if(pending)return
  pending=true
  el('create').disabled=true
  el('error').textContent='Conectando…'
  try{
    arena??=await cargarArena()
    room=await api(path,data)
    iniciarJuego()
    el('lobby').hidden=true
    el('hud').hidden=false
    receiveStates()
  }catch(e){el('error').textContent=e.message}finally{pending=false;el('create').disabled=false}
}
el('create').onclick=()=>enter('/create',{})
el('join').onsubmit=e=>{e.preventDefault();enter('/join',{code:el('code').value.trim()})}
async function receiveStates(){
  try {
    const response=await fetch('/stream',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify(room),
    })
    if(!response.ok||!response.body)throw new Error('Transmisión no disponible')
    const reader=response.body.pipeThrough(new TextDecoderStream()).getReader()
    let buffer=''
    try {
      while(true){
        const {value,done}=await reader.read()
        if(done)break
        buffer+=value
        let end
        while((end=buffer.indexOf('\n'))!==-1){
          state=JSON.parse(buffer.slice(0,end))
          buffer=buffer.slice(end+1)
        }
      }
    } finally {
      await reader.cancel().catch(()=>{})
      reader.releaseLock()
    }
  } catch {
    // El cliente puede seguir jugando si la ruta de streaming no responde.
  }
  poll()
}
async function poll(){
  try{state=await api('/state',room)}
  catch(e){el('hint').textContent=e.message}
  setTimeout(poll,50)
}
function send(action,p={}){
  if(room)void api('/input',{...room,action,x:p.x,y:p.y}).catch(e=>{el('hint').textContent=e.message})
}
el('again').onclick=()=>send('rematch')
// Completa el HUD si el navegador todavía tiene el HTML anterior.
const buffs=el('buffs')
let tray=el('ability-tray')
if(!tray){
  tray=document.createElement('div')
  tray.id='ability-tray'
  buffs.before(tray)
  tray.append(buffs)
}
for(const id of ['oro','skills']){
  if(el(id))continue
  const row=document.createElement('div')
  row.id=id
  tray.insertBefore(row,buffs)
}

const buttons=[]
for(const [key,label,icon,full,hint] of [
  ['q','Cañonazo','●',5,'Proyectil hacia el cursor'],
  ['w','Impulso','»',8,'Salto hacia el cursor, dos cargas'],
  ['e','Tormenta','ϟ',6,'Rayo con aviso'],
  ['r','Cegadora','◉',14,'Bloquea los básicos del rival'],
  ['armadura','Armadura','⛨',15,'Reduce el daño recibido'],
  ['cura','Cura','⚗',10,'Recupera hasta 12 de vida al instante'],
  ['reparar','Reparar casco','⚒',0,'Gasta oro para reparar lentamente fuera de combate'],
  ['rapidez','Rapidez','⇶',14,'Acelera tus disparos básicos'],
  ['hielo','Hielo','❄',12,'Ralentiza al rival fijado'],
  ['invisibilidad','Invisibilidad','⚑',30,'Te oculta hasta 15 s fuera de combate'],
]){
  const keyboard=key.length===1
  const button=document.createElement(keyboard?'div':'button')
  button.className='ability'
  button.dataset.key=key
  const title=(keyboard?key.toUpperCase()+' · ':'')+label+' · '+hint
  button.title=title
  button.setAttribute('aria-label',title)
  const symbol=document.createElement('span')
  symbol.textContent=icon
  const timer=document.createElement('small')
  const badge=document.createElement('b')
  badge.textContent=keyboard?key.toUpperCase():''
  const caption=document.createElement('em')
  caption.textContent=keyboard?label:''
  button.append(symbol,timer,badge,caption)
  if(!keyboard){
    button.type='button'
    button.onclick=()=>send(key)
  }
  buttons.push({key,button,timer,badge,full,title,keyboard})
  if(key==='reparar'){
    button.className='repair-action'
    symbol.textContent='⚒ Reparar'
    el('oro').after(button)
  }else{
    el(keyboard?'skills':'buffs').append(button)
  }
}
function direccionBorde(posicion, longitud){
  const margen=68
  if(posicion<0||posicion>longitud)return 0
  if(posicion<margen)return (posicion-margen)/margen
  if(posicion>longitud-margen)return (posicion-longitud+margen)/margen
  return 0
}

class Sea extends Phaser.Scene {
  create(){
      const mar = this.add.graphics()
      mar.fillStyle(0x0b6476)
      mar.fillGradientStyle(0x0b6476, 0x0f8191, 0x0a566a, 0x087182)
      mar.fillRect(0, 0, arena.width, arena.height)
  
      mar.lineStyle(2, 0x9ee6e8, 0.18)
      for (let y = 65; y < arena.height - 40; y += 68) {
        for (let x = 55 + (Math.floor(y / 68) % 2) * 35; x < arena.width - 45; x += 97) {
          mar.lineBetween(x, y, x + 16 + (x + y) % 19, y)
        }
      }
  
      mar.lineStyle(24, 0x163d48)
      mar.strokeRect(12, 12, arena.width - 24, arena.height - 24)
      mar.lineStyle(3, 0x82d6cf, 0.65)
      mar.strokeRect(28, 28, arena.width - 28 * 2, arena.height - 28 * 2)
  
      for (const { x, y, radio } of arena.islands) {
        const halo = Math.min(37, radio * 0.45)
        mar.fillStyle(0x57d9ca, 0.23).fillCircle(x, y, radio + halo)
        mar.fillStyle(0x76e2bf, 0.33).fillCircle(x, y, radio + halo / 2)
        mar.fillStyle(0xe8cb86).fillCircle(x, y, radio)
        mar.lineStyle(4, 0xdff7df, 0.65).strokeCircle(x, y, radio + 2)
        mar.fillStyle(0x548a58).fillCircle(x - 5, y - 7, radio * 0.76)
        mar.fillStyle(0x2a634d).fillCircle(x + 12, y + 4, radio * 0.54)
        mar.fillStyle(0x61896f).fillCircle(x - radio * 0.23, y + radio * 0.15, radio * 0.15)
        mar.fillStyle(0x91a888).fillCircle(x - radio * 0.27, y + radio * 0.11, radio * 0.09)
      }
    this.world=this.add.graphics()
    this.wake=this.add.graphics().setDepth(-0.1)
    mar.setDepth(-1)
    this.trails=[[],[]]
    this.lastWake=[0,0]
    this.hitTexts=[]
    this.iconosBarco=[]
    this.mini=this.add.graphics().setScrollFactor(0)
    const cam=this.cameras.main
    cam.setBounds(0,0,arena.width,arena.height)
    this.input.mouse.disableContextMenu()
    const canvas=this.game.canvas
    const captura=el('capture-mouse')
    const cursor=el('game-cursor')
    const estaCapturado=()=>document.pointerLockElement===canvas
    const aim=(p=this.punteroVirtual??this.input.activePointer)=>cam.getWorldPoint(p.x,p.y)
    const clickJuego=p=>{
      if(p.button!==0 && p.button!==2)return
      const {x,y,width,height}=mini
      if(p.x>=x-4 && p.x<=x+width+4 && p.y>=y-4 && p.y<=y+height+4){
        send('navigateMap',{
          x:Phaser.Math.Clamp((p.x-x)/width,0,1)*arena.width,
          y:Phaser.Math.Clamp((p.y-y)/height,0,1)*arena.height,
        })
        return
      }
      if(p.button===2)send('navigate',aim(p))
    }
    this.input.on('pointerdown',p=>{if(!estaCapturado())clickJuego(p)})

    const posicionCursor=()=>{
      const rect=canvas.getBoundingClientRect()
      return {
        x:rect.left+this.punteroVirtual.x*rect.width/cam.width,
        y:rect.top+this.punteroVirtual.y*rect.height/cam.height,
      }
    }
    captura.addEventListener('click',async()=>{
      if(estaCapturado()){document.exitPointerLock();return}
      try{await canvas.requestPointerLock()}
      catch{captura.textContent='Captura no disponible'}
    })
    document.addEventListener('pointerlockchange',()=>{
      const activo=estaCapturado()
      captura.textContent=activo?'Soltar mouse (Esc)':'Capturar mouse'
      captura.setAttribute('aria-pressed',String(activo))
      cursor.hidden=!activo
      this.punteroVirtual=activo?{x:cam.width/2,y:cam.height/2}:null
      this.ratonCamara=this.punteroVirtual
      if(activo){
        const p=posicionCursor()
        cursor.style.left=p.x+'px'
        cursor.style.top=p.y+'px'
      }
    })
    document.addEventListener('mousemove',event=>{
      if(!estaCapturado()||!this.punteroVirtual)return
      const rect=canvas.getBoundingClientRect()
      if(!rect.width||!rect.height)return
      this.punteroVirtual.x=Phaser.Math.Clamp(
        this.punteroVirtual.x+event.movementX*cam.width/rect.width,0,cam.width-1,
      )
      this.punteroVirtual.y=Phaser.Math.Clamp(
        this.punteroVirtual.y+event.movementY*cam.height/rect.height,0,cam.height-1,
      )
      const p=posicionCursor()
      cursor.style.left=p.x+'px'
      cursor.style.top=p.y+'px'
    })
    canvas.addEventListener('mousedown',event=>{
      if(!estaCapturado()||!this.punteroVirtual)return
      event.preventDefault()
      const p=posicionCursor()
      const boton=document.elementFromPoint(p.x,p.y)?.closest('#hud button')
      if(boton&&event.button===0){boton.click();return}
      clickJuego({...this.punteroVirtual,button:event.button})
    })
    this.keys=this.input.keyboard.addKeys('Q,W,E,R,SPACE,SHIFT')
    this.camaraFija=true
    canvas.addEventListener('pointermove',event=>{
      if(event.pointerType!=='mouse'||estaCapturado())return
      const rect=canvas.getBoundingClientRect()
      if(!rect.width||!rect.height)return
      this.ratonCamara={
        x:(event.clientX-rect.left)*cam.width/rect.width,
        y:(event.clientY-rect.top)*cam.height/rect.height,
      }
    })
    canvas.addEventListener('pointerleave',()=>{if(!estaCapturado())this.ratonCamara=null})
    window.addEventListener('blur',()=>{this.ratonCamara=null})
    this.keys.SHIFT.on('down',(_key,event)=>{
      if(event?.repeat)return
      this.camaraFija=!this.camaraFija
      if(this.camaraFija)cameraPoint=null
    })
    for(const k of ['Q','W','E','R'])this.keys[k].on('down',(key,event)=>{if(!event.repeat)send(k.toLowerCase(),aim())})
  }
  update(_time,delta){
    if(!state||!room)return
    const cam=this.cameras.main
    if(this.drawShips && (this.drawRound!==state.round || this.drawTime>state.time)){
      this.renacer=this.time.now
      this.hundimiento=null
    }
    const reset=!this.drawShips||this.drawRound!==state.round||this.drawTime>state.time
    this.drawRound=state.round
    this.drawTime=state.time
    const ease=1-Math.exp(-Math.min(delta,50)/58)
    if(reset){
      this.drawShips=state.ships.map(ship=>({...ship}))
      this.sonidosVistos=new Set()
      for(const {button} of buttons){
        delete button.dataset.previous
        delete button.dataset.cast
      }
    }
    else this.drawShips=this.drawShips.map((draw,id)=>{
      const next=state.ships[id]
      if(next.hidden||draw.hidden)return {...next}
      const angle=next.angle-draw.angle
      return {...next,
        x:draw.x+(next.x-draw.x)*ease,
        y:draw.y+(next.y-draw.y)*ease,
        angle:draw.angle+Math.atan2(Math.sin(angle),Math.cos(angle))*ease,
      }
    })
    const [p,rival]=[this.drawShips[room.slot],this.drawShips[1-room.slot]]
    const dist=Math.hypot(p.x-rival.x,p.y-rival.y)
    const visible=!rival.hidden && dist<=490
    if(session!==state.round || (this.lastTime??0)>state.time){
      this.trails=[[],[]]
      this.lastWake=[0,0]
    }
    this.lastTime=state.time
    if(session!==state.round || !cameraPoint || (this.camaraFija && Math.hypot(cameraPoint.x-p.x,cameraPoint.y-p.y)>750)){
      cameraPoint={x:p.x,y:p.y};session=state.round
    }
    if(this.camaraFija){
      const seguimiento=1-Math.exp(-Math.min(delta,50)/24)
      cameraPoint.x+=(p.x-cameraPoint.x)*seguimiento
      cameraPoint.y+=(p.y-cameraPoint.y)*seguimiento
    }else if(this.punteroVirtual||this.ratonCamara){
      const paso=Math.min(delta,50)*1.45
      const x=direccionBorde((this.punteroVirtual??this.ratonCamara).x,cam.width)
      const y=direccionBorde((this.punteroVirtual??this.ratonCamara).y,cam.height)
      cameraPoint.x=Phaser.Math.Clamp(cameraPoint.x+paso*x,cam.width/2,arena.width-cam.width/2)
      cameraPoint.y=Phaser.Math.Clamp(cameraPoint.y+paso*y,cam.height/2,arena.height-cam.height/2)
    }
    cam.centerOn(cameraPoint.x,cameraPoint.y)
    const g=this.world.clear()
    const now=this.time.now
    if(!this.hundimiento && (state.status==='round'||state.status==='finished')){
      this.hundimiento={id:1-state.winner,at:now}
    }
    const edadHundimiento=now-(this.hundimiento?.at??-Infinity)
    const edadRenacer=now-(this.renacer??-Infinity)
    this.wake.clear()
    for(const [id,boat] of this.drawShips.entries()){
      const trail=this.trails[id]
      const show=id===room.slot||visible
      if(!show){trail.length=0;continue}
      if((boat.speed>25||boat.dash)&&now-this.lastWake[id]>65){
        const origin=advance(boat,boat.angle,-22)
        trail.push({...origin,angle:boat.angle,at:now,dash:Boolean(boat.dash)})
        this.lastWake[id]=now
      }
      while(trail.length&&now-trail[0].at>450)trail.shift()
      for(const foam of trail){
        const t=(now-foam.at)/450
        const size=3+t*11
        for(const side of [-1,1]){
          const step=advance(foam,foam.angle+side*Math.PI/2,size)
          this.wake.fillStyle(foam.dash?0xc1fff8:0x94e2e4,(1-t)*.42)
            .fillCircle(step.x,step.y,2+t*4)
        }
      }
    }
    if(this.keys.SPACE.isDown)g.lineStyle(2,0x8eeef4,.6).strokeCircle(p.x,p.y,340)
    if(p.goal)g.lineStyle(2,0xb3ffdb).strokeCircle(p.goal.x,p.goal.y,10)
    let iconosVisibles=0
    const ship=(s,color)=>{
      const local=([x,y])=>new Phaser.Math.Vector2(
        s.x+x*Math.cos(s.angle)-y*Math.sin(s.angle),
        s.y+x*Math.sin(s.angle)+y*Math.cos(s.angle),
      )
      const alpha=s===p&&p.invisibleHasta>state.time?.42:1
      const polygon=(points,shade,opacity=alpha)=>g.fillStyle(shade,opacity)
        .fillPoints(points.map(local),true)
      const line=(a,b,width,shade,opacity=alpha)=>{
        const from=local(a),to=local(b)
        g.lineStyle(width,shade,opacity).lineBetween(from.x,from.y,to.x,to.y)
      }
      const hull=[[-26,-9],[-21,-14],[6,-13],[17,-9],[29,0],[17,9],[6,13],[-21,14],[-26,9]]
      const sombra=hull.map(local).map(v=>({x:v.x+3,y:v.y+4}))
      g.fillStyle(0x06252e,.34*alpha).fillPoints(sombra,true)
      polygon(hull,0x372017)
      polygon([[-23,-8],[-19,-11],[6,-10],[17,-7],[25,0],[17,7],[6,10],[-19,11],[-23,8]],0xb87949)
      for(const y of [-7,-3,1,5])line([-21,y],[Math.abs(y)>5?14:21,y],1,0x71472e)
      for(const side of [-1,1]){
        const y=side*12
        line([-22,y],[7,y],2,0xe0ad69)
        for(const x of [-16,-8,1])line([x,y-3*side],[x,y+2*side],2,0x263139)
      }
      polygon([[-23,-8],[-17,-9],[-17,9],[-23,8]],s===p?0x336c55:0xa54739)
      polygon([[-15,-5],[6,-8],[12,4],[-8,8]],0x35261b,.48*alpha)
      polygon([[-14,-7],[-8,-11],[1,-8],[8,-4],[10,4],[2,8],[-8,9],[-12,5]],0xb3ad94)
      polygon([[-14,-7],[-8,-11],[1,-8],[8,-4],[3,-1],[-7,-2]],0xf0dfb4)
      line([-11,-7],[-4,7],1,0x8e826c)
      line([0,-6],[6,4],1,0x8e826c)
      line([0,-1],[27,0],1,0x4a2b20)
      line([22,0],[31,0],2,0xe0ad69)
      if(s.hp>0&&s.hp<=30){
        const foco=local([-10,0])
        const opacidad=s===p&&p.invisibleHasta>state.time?.22:1
        for(let i=0;i<7;i++){
          const fase=(now/720+i/7)%1
          const deriva=Math.sin(i*2.4+now/250)*5
          const color=fase>.48?0x26323b:fase>.22?0xff762c:0xffca54
          g.fillStyle(color,(1-fase)*.72*opacidad)
            .fillCircle(foco.x+deriva+fase*12,foco.y-fase*34,3+fase*6)
        }
      }
      g.fillStyle(0x11333b).fillRect(s.x-26,s.y-41,52,8)
      g.fillStyle(color).fillRect(s.x-24,s.y-39,48*s.hp/100,4)
      const restante=fin=>Math.max(0,(fin??0)-state.time)
      const cura=10-restante(s.cool?.cura)
      const hielo=restante(s.slow)>0
      const escudo=restante(s.shield)>0
      const rapidez=restante(s.rapid)>0
      const oculto=s===p&&restante(s.invisibleHasta)>0
      const iconos=[]
      if(cura>=0&&cura<1.15){
        iconos.push(['⚗',0x91ffad,Math.min(1,(1.15-cura)*2),cura*21])
        for(let i=0;i<6;i++){
          const fase=(cura+i/6)%1
          const x=s.x+Math.cos(i*2.4)*23
          const y=s.y+10-fase*51
          g.lineStyle(2,0x91ffad,(1-fase)*.85)
            .lineBetween(x-3,y,x+3,y).lineBetween(x,y-3,x,y+3)
        }
      }
      if(escudo){
        iconos.push(['⛨',0xa8bbff,1,0])
        g.fillStyle(0x6699ff,.09).fillCircle(s.x,s.y,32)
        g.lineStyle(2,0xa8bbff,.64+.22*Math.sin(now/170)).strokeCircle(s.x,s.y,32)
      }
      if(rapidez){
        iconos.push(['⇶',0xffcd77,1,0])
        for(let i=0;i<3;i++){
          const fase=(now/380+i/3)%1
          const x=-21-fase*23
          const y=(i-1)*7
          line([x-7,y],[x,y],2,0xffcd77,1-fase)
        }
      }
      if(hielo){
        iconos.push(['❄',0xaff4ff,1,0])
        polygon(hull,0x91e9ff,.49)
        for(const [x,y] of [[-22,7],[-9,-9],[8,8],[19,-5]]){
          polygon([[x-5,y+3],[x,y-8],[x+4,y+3]],0xcaf8ff,.82)
          line([x,y-7],[x,y+3],1,0x79bacf,.8)
        }
      }
      if(oculto){
        iconos.push(['⚑',0xd7b4ff,.72,0])
        g.lineStyle(2,0xd7b4ff,.16+.09*Math.sin(now/210)).strokeEllipse(s.x,s.y,62,39)
      }
      if(restante(s.blind)>0)g.lineStyle(2,0xcb8cff,.75).strokeCircle(s.x,s.y,36)
      for(const [i,[simbolo,tono,opacidad,elevacion]] of iconos.entries()){
        const indice=iconosVisibles++
        this.iconosBarco[indice]??=this.add.text(0,0,'',{
          fontFamily:'Segoe UI Symbol, sans-serif',fontSize:'20px',stroke:'#10252c',strokeThickness:4,
        }).setOrigin(.5).setDepth(2)
        const icono=this.iconosBarco[indice]
        if(icono.text!==simbolo)icono.setText(simbolo)
        icono.setColor('#'+tono.toString(16)).setAlpha(opacidad)
          .setPosition(s.x+(i-(iconos.length-1)/2)*21,s.y-55-elevacion+Math.sin(now/170+i)*2)
          .setVisible(true)
      }
    }
    const calavera=(barco,edad,duracion,regreso)=>{
      if(edad>=duracion)return
      const fase=edad/duracion
      const brillo=Math.min(1,fase*10,(1-fase)*4)
      const color=regreso?0x7effc5:0xc88bfa
      const y=barco.y-38-44*fase
      const escala=.75+.65*Math.sin(fase*Math.PI)
      for(let i=0;i<2;i++){
        const onda=(fase+i*.21)%1
        g.lineStyle(2,color,brillo*(1-onda)*.8)
          .strokeEllipse(barco.x,barco.y,22+130*onda,12+62*onda)
      }
      for(let i=0;i<12;i++){
        const angulo=i*Math.PI/6+fase*1.4
        const radio=regreso?65*(1-fase):12+62*fase
        const punto=advance(barco,angulo,radio)
        g.fillStyle(color,brillo*.72).fillCircle(punto.x,punto.y,1.5+i%3)
      }
      const x=barco.x
      const d=16*escala
      g.lineStyle(4*escala,0xdac9a5,brillo*.88)
        .lineBetween(x-d,y+8*escala,x+d,y+21*escala)
        .lineBetween(x+d,y+8*escala,x-d,y+21*escala)
      g.fillStyle(color,brillo*.25).fillCircle(x,y,24*escala)
      g.fillStyle(0xffecd0,brillo).fillEllipse(x,y,31*escala,26*escala)
        .fillRoundedRect(x-9*escala,y+5*escala,18*escala,13*escala,2*escala)
      g.fillStyle(0x14212b,brillo).fillCircle(x-6*escala,y,4*escala)
        .fillCircle(x+6*escala,y,4*escala)
        .fillTriangle(x,y+4*escala,x-2*escala,y+9*escala,x+2*escala,y+9*escala)
      for(const lado of [-1,1]){
        g.lineStyle(1,0x685b59,brillo)
          .lineBetween(x+lado*3*escala,y+12*escala,x+lado*3*escala,y+17*escala)
      }
    }
    if(visible){
      if(rival.hp>0){
        if(p.auto)g.lineStyle(2,0xffca6a).strokeCircle(rival.x,rival.y,32)
        ship(rival,0xff6771)
      }else if(this.hundimiento?.id===1-room.slot)calavera(rival,edadHundimiento,1450,false)
    }
    if(p.hp>0)ship(p,0x82f9a5)
    else if(this.hundimiento?.id===room.slot)calavera(p,edadHundimiento,1450,false)
    calavera(p,edadRenacer,1150,true)
    for(let i=iconosVisibles;i<this.iconosBarco.length;i++)this.iconosBarco[i].setVisible(false)
    for(const b of state.shots){
      const heavy=b.kind==='q', blind=b.kind==='r'
      const color=blind?0xbd73ff:heavy?0xff984b:b.id===room.slot?0xffdf8a:0xff697a
      if(heavy||blind){
        for(let i=6;i>=1;i--){
          const tail=advance(b,b.angle,-Math.min(i*(blind?8:6), (blind?440:420)-b.left))
          g.fillStyle(heavy&&i>2?0x483a35:color,(7-i)*.09)
            .fillCircle(tail.x,tail.y,heavy?2+i*1.5:3+i)
        }
        g.lineStyle(2,color,.75).strokeCircle(b.x,b.y,b.radius+3+2*Math.sin(now/45))
      }
      g.fillStyle(color).fillCircle(b.x,b.y,b.radius)
      if(heavy||blind)g.fillStyle(blind?0xf6dcff:0xffecb6).fillCircle(b.x,b.y,b.radius*.48)
    }
    for(const r of state.rays){
      const charging=state.time<r.at
      const n=charging?r.length:r.previous
      const a=charging?r.start:advance(r.start,r.angle,Math.max(0,n-125)), b=advance(r.start,r.angle,n)
      g.lineStyle(charging?28:16,r.id===room.slot?0x81e8ff:0xff7180,charging?.36:.85).lineBetween(a.x,a.y,b.x,b.y)
      if(!charging)g.lineStyle(4,0xf6ffff).lineBetween(a.x,a.y,b.x,b.y)
    }
    let textosVisibles=0
    const sonidosActuales=new Set()
    for(const h of state.hits){
      if(Math.hypot(h.x-p.x,h.y-p.y)>490)continue
      const age=state.time-h.at
      const firma=[h.id,h.at,h.kind,h.amount].join(':')
      sonidosActuales.add(firma)
      if(!this.sonidosVistos?.has(firma)){
        if(h.kind==='r')sonar('r')
        else if(h.amount>0)sonar('impacto')
      }
      const color=h.kind==='r'?0xd29cff:h.kind==='e'?0x95efff:0xffdf98
      if(h.kind==='q'||h.kind==='r'){
        for(let i=0;i<9;i++){
          const spark=advance(h,i*Math.PI*2/9,8+age*(75+i*9))
          g.fillStyle(color,Math.max(0,1-age/.55)).fillCircle(spark.x,spark.y,2+ i%2)
        }
      }
      if(h.amount>0){
        const index=textosVisibles++
        this.hitTexts[index]??=this.add.text(0,0,'',{
          fontSize:'23px',fontStyle:'bold',stroke:'#10252c',strokeThickness:4,
        }).setOrigin(.5)
        const texto=this.hitTexts[index]
        if(texto.text!=='−'+h.amount)texto.setText('−'+h.amount)
        texto.setColor('#'+color.toString(16))
          .setPosition(h.x,h.y-25-age*68).setAlpha(Math.max(0,1-age/.55)).setVisible(true)
      }
      g.fillStyle(color,Math.max(0,.55-age)).fillCircle(h.x,h.y,11+age*25)
      g.lineStyle(3,h.kind==='r'?0xd29cff:0xffdf98,Math.max(0,1-age/.55)).strokeCircle(h.x,h.y,12+age*75)
    }
    this.sonidosVistos=sonidosActuales
    for(let i=textosVisibles;i<this.hitTexts.length;i++)this.hitTexts[i].setVisible(false)
    const m=this.mini.clear()
    m.fillStyle(0x102e39,.95).fillRoundedRect(mini.x-4,mini.y-4,mini.width+8,mini.height+8,6)
    const dot=(s,c,r)=>m.fillStyle(c).fillCircle(mini.x+s.x*mini.width/arena.width,mini.y+s.y*mini.height/arena.height,r)
    for(const i of arena.islands)dot(i,0xd1ca89,Math.max(2,i.radio*.067))
    dot(p,0x82f9a5,4)
    if(visible)dot(rival,0xff697a,4)
    el('score').textContent='Sala '+room.code+'  ·  Ronda '+state.round+'  ·  Tú '+state.score[room.slot]+' – '+state.score[1-room.slot]+' Rival'
    const instructions='Clic derecho: navegar o atacar · Espacio: alcance · '+(this.camaraFija?'Shift: liberar cámara':'Mouse al borde: mover cámara · Shift: seguir barco')
    el('hint').textContent=({waiting:'Comparte el código de la sala con tu amigo',round:state.winner===room.slot?'Ronda ganada':'Ronda perdida',finished:state.winner===room.slot?'Ganaste el duelo':'El rival ganó el duelo',disconnected:'Tu rival perdió la conexión. Recarga para crear otra sala.'})[state.status]??instructions
    el('again').hidden=state.status!=='finished'
    const oro=el('oro')
    const textoOro=p.reparando?'◆ '+p.oro+' oro · Reparando casco':'◆ '+(p.oro??0)+' oro'
    if(oro.textContent!==textoOro)oro.textContent=textoOro
    oro.classList.toggle('repairing',Boolean(p.reparando))
    for(const {key,button,timer,badge,full,title,keyboard} of buttons){
      if(key==='reparar'){
        const activo=Boolean(p.reparando)
        const listo=Boolean(p.reparacionDisponible)
        button.disabled=state.status!=='playing'||(!listo&&!activo)
        button.classList.toggle('active',activo)
        button.classList.toggle('spent',button.disabled)
        button.title=activo?'Detener reparación':listo?title:'Requiere daño, oro y 3 s fuera de combate'
        button.setAttribute('aria-pressed',String(activo))
        button.firstElementChild.textContent=activo?'■ Detener':'⚒ Reparar'
        if(p.hp>Number(button.dataset.hp)&&(activo||button.dataset.repairing==='true')&&state.status==='playing'&&button.dataset.round===String(state.round))sonar(key)
        button.dataset.hp=String(p.hp)
        button.dataset.round=String(state.round)
        button.dataset.repairing=String(activo)
        continue
      }
      const hiddenFor=key==='invisibilidad'?Math.max(0,p.invisibleHasta-state.time):0
      const combat=key==='invisibilidad'?Math.max(0,5-(state.time-(p.ultimoCombate??-Infinity))):0
      const w=key==='w'
      const cargas=Number.isInteger(p.wCargas)?p.wCargas:null
      const remaining=w?Math.max(0,(p.wRecarga??0)-state.time):
        Math.max(0,(p.cool[key]??0)-state.time-hiddenFor)
      const blocked=state.status!=='playing'||(w?!cargas:remaining>0||hiddenFor>0||combat>0)
      if(!keyboard)button.disabled=blocked
      button.classList.toggle('spent',blocked)
      button.classList.toggle('active',hiddenFor>0)
      button.title=combat>0?title+' · En combate':title
      button.style.setProperty('--fill',100*(1-Math.min(1,remaining/full))+'%')
      timer.textContent=String(Math.ceil(hiddenFor||remaining||combat)||'')
      if(w)badge.textContent='W · '+(cargas??'–')+'/2'
      const lanzamiento=w?cargas:(p.cool[key]??0)
      const anterior=button.dataset.cast?Number(button.dataset.cast):NaN
      if(state.status==='playing' && (w?lanzamiento!==null&&lanzamiento<anterior:lanzamiento>anterior)){
        sonar(key)
        button.animate([{filter:'brightness(1.8)'},{filter:'brightness(1)'}],{duration:270})
      }
      button.dataset.cast=lanzamiento??''
      const fingerprint=w?String(cargas):String(remaining>0)
      if(button.dataset.previous!==undefined&&button.dataset.previous!==fingerprint){
        button.animate([{transform:'scale(1.14)',filter:'brightness(1.65)'},{transform:'scale(1)',filter:'brightness(1)'}],{duration:280})
      }
      button.dataset.previous=fingerprint
    }
  }
}
function iniciarJuego(){
  new Phaser.Game({type:Phaser.AUTO,parent:'game',backgroundColor:'#071c28',scale:{mode:Phaser.Scale.FIT,autoCenter:Phaser.Scale.CENTER_BOTH,width:1440,height:810},scene:Sea})

}
