const el = (id) => document.getElementById(id)
const arena = await fetch('/arena').then(response => response.json())
const mini = { x: 1226, y: 24, width: 190, height: 116 }

let room
let state
let openingRoom = false

async function api(path, data) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'Error de conexión')
  return result
}

async function poll() {
  try {
    state = await api('/state', room)
  } catch (error) {
    el('hint').textContent = error.message
  }
  setTimeout(poll, 80)
}

async function receiveStates() {
  try {
    const response = await fetch('/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(room),
    })

    if (!response.ok || !response.body) throw new Error('Sin conexión continua')

    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    let buffer = ''

    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += value

        let end = buffer.indexOf('\n')
        while (end !== -1) {
          const line = buffer.slice(0, end)
          buffer = buffer.slice(end + 1)
          if (line.trim()) state = JSON.parse(line)
          end = buffer.indexOf('\n')
        }
      }
    } finally {
      await reader.cancel().catch(() => {})
      reader.releaseLock()
    }
  } catch {
    // Respaldo para cuando no se puede mantener abierta la conexión.
  }

  void poll()
}

async function enter(path, data) {
  if (openingRoom) return
  openingRoom = true
  el('error').textContent = ''

  try {
    room = await api(path, data)
    el('lobby').hidden = true
    el('hud').hidden = false
    void receiveStates()
  } catch (error) {
    el('error').textContent = error.message
  } finally {
    openingRoom = false
  }
}

function send(action, point = {}) {
  if (!room) return
  void api('/input', {
    ...room,
    action,
    x: point.x,
    y: point.y,
  }).catch(error => {
    el('hint').textContent = error.message
  })
}

el('create').onclick = () => enter('/create', {})
el('join').onsubmit = (event) => {
  event.preventDefault()
  void enter('/join', { code: el('code').value.trim() })
}
el('again').onclick = () => send('rematch')

const buttons = new Map()
const mejoras = [
  ['armadura', 'Armadura', '⛨', 15],
  ['cura', 'Cura', '⚗', 10],
  ['rapidez', 'Rapidez', 'ϟ', 14],
  ['hielo', 'Hielo', '❄', 12],
  ['invisibilidad', 'Invisibilidad', '⚑', 30],
]

for (const [key, label, icon, duration] of mejoras) {
  const button = document.createElement('button')
  const symbol = document.createElement('span')
  const timer = document.createElement('small')

  button.type = 'button'
  button.dataset.mejora = key
  button.title = label
  button.setAttribute('aria-label', label)
  symbol.textContent = icon
  symbol.setAttribute('aria-hidden', 'true')
  button.append(symbol, timer)
  button.onclick = () => send(key)

  buttons.set(key, { button, timer, label, duration })
  el('buffs').append(button)
}

function updateButtons(player) {
  for (const [key, { button, timer, label, duration }] of buttons) {
    const time = state.time
    const stealth = key === 'invisibilidad'
    const active = stealth ? Math.max(0, (player.invisibleHasta ?? 0) - time) : 0
    const cooldown = Math.max(0, (player.cool[key] ?? 0) - time - active)
    const combat = stealth
      ? Math.max(0, 5 - (time - (player.ultimoCombate ?? -Infinity)))
      : 0

    button.disabled = state.status !== 'playing' || cooldown > 0 || active > 0 || combat > 0
    button.title = combat > 0 ? `${label} · En combate (${Math.ceil(combat)} s)` : label
    button.classList.toggle('active', active > 0)
    button.style.setProperty('--fill', `${100 * (1 - Math.min(1, cooldown / duration))}%`)

    const seconds = Math.ceil(active || cooldown || combat)
    const text = seconds > 0 ? String(seconds) : ''
    if (timer.textContent !== text) timer.textContent = text

    const cooling = String(cooldown > 0)
    if (button.dataset.cooling !== undefined && button.dataset.cooling !== cooling) {
      button.animate(
        [{ filter: 'brightness(1.65)' }, { filter: 'brightness(1)' }],
        { duration: 280 },
      )
    }
    button.dataset.cooling = cooling
  }
}

function advance(point, angle, length) {
  return {
    x: point.x + Math.cos(angle) * length,
    y: point.y + Math.sin(angle) * length,
  }
}

class Sea extends Phaser.Scene {
  create() {
    const map = this.add.graphics().setDepth(-1)
    map.fillStyle(0x0b6476)
    map.fillGradientStyle(0x0b6476, 0x0f8191, 0x0a566a, 0x087182)
    map.fillRect(0, 0, arena.width, arena.height)
    map.lineStyle(2, 0x9ee6e8, 0.18)

    for (let y = 65; y < arena.height - 40; y += 68) {
      const offset = (Math.floor(y / 68) % 2) * 35
      for (let x = 55 + offset; x < arena.width - 45; x += 97) {
        map.lineBetween(x, y, x + 16 + (x + y) % 19, y)
      }
    }

    map.lineStyle(3, 0x82d6cf, 0.65)
    map.strokeRect(28, 28, arena.width - 56, arena.height - 56)

    for (const { x, y, radio } of arena.islands) {
      const halo = Math.min(37, radio * 0.45)
      map.fillStyle(0x57d9ca, 0.23).fillCircle(x, y, radio + halo)
      map.fillStyle(0xe8cb86).fillCircle(x, y, radio)
      map.fillStyle(0x548a58).fillCircle(x - 5, y - 7, radio * 0.76)
      map.fillStyle(0x2a634d).fillCircle(x + 12, y + 4, radio * 0.54)
    }

    this.world = this.add.graphics()
    this.minimap = this.add.graphics().setScrollFactor(0).setDepth(5)
    this.hitTexts = []
    this.trails = [[], []]
    this.lastWake = [0, 0]

    const camera = this.cameras.main
    camera.setBounds(0, 0, arena.width, arena.height)
    this.input.mouse.disableContextMenu()

    const aim = (pointer = this.input.activePointer) =>
      camera.getWorldPoint(pointer.x, pointer.y)

    this.input.on('pointerdown', (pointer) => {
      if (pointer.button !== 0 && pointer.button !== 2) return

      const { x, y, width, height } = mini
      if (
        pointer.x >= x - 4 && pointer.x <= x + width + 4 &&
        pointer.y >= y - 4 && pointer.y <= y + height + 4
      ) {
        send('navigateMap', {
          x: Phaser.Math.Clamp((pointer.x - x) / width, 0, 1) * arena.width,
          y: Phaser.Math.Clamp((pointer.y - y) / height, 0, 1) * arena.height,
        })
        return
      }

      if (pointer.button === 2) send('navigate', aim(pointer))
    })

    this.keys = this.input.keyboard.addKeys('Q,W,E,R,SPACE')
    for (const key of ['Q', 'W', 'E', 'R']) {
      this.keys[key].on('down', (_key, event) => {
        if (!event?.repeat) send(key.toLowerCase(), aim())
      })
    }
  }

  smoothShips(delta) {
    const reset = !this.drawShips || this.drawRound !== state.round ||
      state.time < this.drawTime
    this.drawRound = state.round
    this.drawTime = state.time

    if (reset) {
      this.cameraPoint = null
      this.trails = [[], []]
      this.lastWake = [0, 0]
    }

    const ease = 1 - Math.exp(-Math.min(delta, 50) / 58)
    this.drawShips = state.ships.map((ship, id) => {
      const previous = this.drawShips?.[id]
      if (reset || !previous || previous.hidden || ship.hidden) return { ...ship }

      const angle = ship.angle - previous.angle
      return {
        ...ship,
        x: previous.x + (ship.x - previous.x) * ease,
        y: previous.y + (ship.y - previous.y) * ease,
        angle: previous.angle + Math.atan2(Math.sin(angle), Math.cos(angle)) * ease,
      }
    })
  }

  drawWake(ship, id, visible) {
    const trail = this.trails[id]
    if (!visible) {
      trail.length = 0
      return
    }

    const now = this.time.now
    if ((ship.speed > 25 || ship.dash) && now - this.lastWake[id] > 65) {
      trail.push({
        ...advance(ship, ship.angle, -22),
        angle: ship.angle,
        at: now,
      })
      this.lastWake[id] = now
    }

    while (trail.length && now - trail[0].at > 450) trail.shift()

    for (const foam of trail) {
      const t = (now - foam.at) / 450
      for (const side of [-1, 1]) {
        const p = advance(foam, foam.angle + side * Math.PI / 2, 3 + t * 11)
        this.world.fillStyle(0x94e2e4, (1 - t) * 0.42).fillCircle(p.x, p.y, 2 + t * 4)
      }
    }
  }

  drawShip(ship, own) {
    const g = this.world
    const { x, y, angle } = ship
    const local = ([dx, dy]) => new Phaser.Math.Vector2(
      x + dx * Math.cos(angle) - dy * Math.sin(angle),
      y + dx * Math.sin(angle) + dy * Math.cos(angle),
    )
    const fading = own && (ship.invisibleHasta ?? 0) > state.time
    const opacity = fading ? 0.42 : 1

    g.fillStyle(own ? 0xe9b872 : 0xce6b53, opacity)
      .fillPoints([[-25, -12], [9, -12], [25, 0], [9, 12], [-25, 12]].map(local), true)
    g.fillStyle(own ? 0x70452c : 0x723528, opacity)
      .fillPoints([[-14, -6], [2, -6], [2, 6], [-14, 6]].map(local), true)

    g.fillStyle(0x11333b).fillRect(x - 26, y - 41, 52, 8)
    g.fillStyle(own ? 0x82f9a5 : 0xff6771).fillRect(x - 24, y - 39, 48 * ship.hp / 100, 4)

    if (ship.slow > state.time || ship.shield > state.time || ship.blind > state.time) {
      g.lineStyle(2, ship.blind > state.time ? 0xcb8cff : 0x8deaff)
        .strokeCircle(x, y, 32)
    }
  }

  drawCombat(player) {
    const g = this.world

    for (const shot of state.shots) {
      const color = shot.kind === 'r' ? 0xc282ff : shot.kind === 'q' ? 0xff8d48 :
        shot.id === room.slot ? 0xffdf8a : 0xff697a
      g.fillStyle(color).fillCircle(shot.x, shot.y, shot.radius)
    }

    for (const ray of state.rays) {
      const warning = state.time < ray.at
      const length = warning ? ray.length : ray.previous
      const start = warning ? ray.start : advance(ray.start, ray.angle, Math.max(0, length - 125))
      const end = advance(ray.start, ray.angle, length)
      const color = ray.id === room.slot ? 0x81e8ff : 0xff7180

      g.lineStyle(warning ? 28 : 16, color, warning ? 0.36 : 0.85)
        .lineBetween(start.x, start.y, end.x, end.y)
      if (!warning) g.lineStyle(4, 0xf6ffff).lineBetween(start.x, start.y, end.x, end.y)
    }

    let count = 0
    for (const hit of state.hits) {
      if (Math.hypot(hit.x - player.x, hit.y - player.y) > 490) continue
      const age = Math.max(0, state.time - hit.at)
      const alpha = Math.max(0, 1 - age / 0.55)
      const color = hit.kind === 'r' ? 0xd29cff : hit.kind === 'e' ? 0x95efff : 0xffdf98

      g.fillStyle(color, alpha * 0.55).fillCircle(hit.x, hit.y, 11 + age * 25)
      g.lineStyle(3, color, alpha).strokeCircle(hit.x, hit.y, 12 + age * 75)

      if (hit.amount > 0) {
        const index = count++
        this.hitTexts[index] ??= this.add.text(0, 0, '', {
          fontSize: '23px', fontStyle: 'bold', stroke: '#10252c', strokeThickness: 4,
        }).setOrigin(0.5).setDepth(3)

        const text = this.hitTexts[index]
        if (text.text !== '−' + hit.amount) text.setText('−' + hit.amount)
        text.setColor('#' + color.toString(16).padStart(6, '0'))
          .setPosition(hit.x, hit.y - 25 - age * 68).setAlpha(alpha).setVisible(true)
      }
    }

    for (let i = count; i < this.hitTexts.length; i++) this.hitTexts[i].setVisible(false)
  }

  update(_time, delta) {
    if (!state || !room) return

    this.smoothShips(delta)
    const player = this.drawShips[room.slot]
    const rival = this.drawShips[1 - room.slot]
    const visible = !rival.hidden && Math.hypot(player.x - rival.x, player.y - rival.y) <= 490

    this.cameraPoint ??= { x: player.x, y: player.y }
    this.cameraPoint.x += (player.x - this.cameraPoint.x) * 0.18
    this.cameraPoint.y += (player.y - this.cameraPoint.y) * 0.18
    this.cameras.main.centerOn(this.cameraPoint.x, this.cameraPoint.y)

    const g = this.world.clear()
    this.drawWake(player, room.slot, true)
    this.drawWake(rival, 1 - room.slot, visible)
    if (this.keys.SPACE.isDown) g.lineStyle(2, 0x8eeef4, 0.6).strokeCircle(player.x, player.y, 340)
    if (player.goal) g.lineStyle(2, 0xb3ffdb).strokeCircle(player.goal.x, player.goal.y, 10)
    if (visible) {
      if (player.auto) g.lineStyle(2, 0xffca6a).strokeCircle(rival.x, rival.y, 32)
      this.drawShip(rival, false)
    }
    this.drawShip(player, true)
    this.drawCombat(player)

    const m = this.minimap.clear()
    m.fillStyle(0x102e39, 0.95).fillRoundedRect(mini.x - 4, mini.y - 4, mini.width + 8, mini.height + 8, 6)
    const dot = (point, color, radius) => m.fillStyle(color).fillCircle(
      mini.x + point.x * mini.width / arena.width,
      mini.y + point.y * mini.height / arena.height,
      radius,
    )
    for (const island of arena.islands) dot(island, 0xd1ca89, Math.max(2, island.radio * 0.067))
    dot(player, 0x82f9a5, 4)
    if (visible) dot(rival, 0xff697a, 4)

    const score = `Sala ${room.code} · Ronda ${state.round} · Tú ${state.score[room.slot]} – ${state.score[1 - room.slot]} Rival`
    const cooldown = (key) => Math.max(0, Math.ceil((player.cool[key] ?? 0) - state.time))
    const keys = ['q', 'w', 'e', 'r'].map(key => `${key.toUpperCase()} ${cooldown(key) || '✓'}`).join(' · ')
    const hint = {
      waiting: 'Comparte el código de la sala con tu amigo',
      round: state.winner === room.slot ? 'Ronda ganada' : 'Ronda perdida',
      finished: state.winner === room.slot ? 'Ganaste el duelo' : 'El rival ganó el duelo',
      disconnected: 'Tu rival perdió la conexión. Recarga para crear otra sala.',
    }[state.status] ?? `Clic derecho: navegar o atacar · Minimapa: navegar · Espacio: alcance · ${keys}`

    if (el('score').textContent !== score) el('score').textContent = score
    if (el('hint').textContent !== hint) el('hint').textContent = hint
    el('again').hidden = state.status !== 'finished'
    updateButtons(player)
  }
}

new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  backgroundColor: '#071c28',
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
    width: 1440,
    height: 810,
  },
  scene: Sea,
})