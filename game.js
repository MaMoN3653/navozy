// ============ КОНФИГ ============
const SUPABASE_URL = 'https://frfojxaqpbssldoschcm.supabase.co';
const SUPABASE_KEY = 'sb_publishable_oBKHMe3fHe_tndIOs7jUZQ_uIL9_0SZ';

const WORLD = { w: 3000, h: 3000 };
const TANK = {
  size: 46,
  speed: 3.2,
  turnSpeed: 0.045,
  maxHp: 100,
  reload: 900,
  bulletSpeed: 12,
  bulletDmg: 25,
  bulletLife: 120,
  respawn: 3000
};

// ============ SUPABASE ============
const { createClient } = supabase;
const db = createClient(SUPABASE_URL, SUPABASE_KEY);

// ============ СОСТОЯНИЕ ============
const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
let W, H;
function resize() {
  W = canvas.width = window.innerWidth;
  H = canvas.height = window.innerHeight;
}
window.addEventListener('resize', resize);
resize();

let me = null;
let players = new Map();
let bullets = [];
let remoteBullets = new Map();
let obstacles = [];
let keys = {};
let mouse = { x: W/2, y: H/2 };
let lastShot = 0;
let myKills = 0, myDeaths = 0;
let isDead = false;
let respawnAt = 0;

// ============ ИНИЦИАЛИЗАЦИЯ МИРА ============
function genObstacles() {
  obstacles = [];
  const count = 22;
  for (let i = 0; i < count; i++) {
    const x = Math.random() * (WORLD.w - 200) + 100;
    const y = Math.random() * (WORLD.h - 200) + 100;
    if (Math.abs(x - WORLD.w/2) < 250 && Math.abs(y - WORLD.h/2) < 250) continue;
    obstacles.push({
      x, y,
      w: 60 + Math.random() * 120,
      h: 60 + Math.random() * 120,
      color: `hsl(${30 + Math.random()*20}, 35%, ${22 + Math.random()*12}%)`
    });
  }
}
genObstacles();

// ============ ВВОД ============
document.addEventListener('keydown', e => {
  keys[e.key.toLowerCase()] = true;
  if (e.key.toLowerCase() === 'r' && isDead) respawn();
});
document.addEventListener('keyup', e => keys[e.key.toLowerCase()] = false);

canvas.addEventListener('mousemove', e => {
  mouse.x = e.clientX;
  mouse.y = e.clientY;
});
canvas.addEventListener('mousedown', e => {
  if (e.button === 0) tryShoot();
});
canvas.addEventListener('contextmenu', e => e.preventDefault());

// ===== ТАЧ-УПРАВЛЕНИЕ =====
const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
let joyVec = { x: 0, y: 0 };
let joyActive = false;

const joystick = document.getElementById('joystick');
const knob = document.getElementById('joystickKnob');
const fireBtn = document.getElementById('fireBtn');
const touchControls = document.getElementById('touchControls');

// Джойстик
function joyStart(e) {
  e.preventDefault();
  joyActive = true;
}
function joyMove(e) {
  if (!joyActive) return;
  e.preventDefault();
  const rect = joystick.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const touch = e.touches ? e.touches[0] : e;
  let dx = touch.clientX - cx;
  let dy = touch.clientY - cy;
  const maxR = rect.width / 2 - 20;
  const len = Math.hypot(dx, dy);
  if (len > maxR) {
    dx = dx / len * maxR;
    dy = dy / len * maxR;
  }
  knob.style.transform = `translate(${dx}px, ${dy}px)`;
  joyVec.x = dx / maxR;
  joyVec.y = dy / maxR;
}
function joyEnd(e) {
  e.preventDefault();
  joyActive = false;
  knob.style.transform = 'translate(0,0)';
  joyVec.x = 0;
  joyVec.y = 0;
}

joystick.addEventListener('touchstart', joyStart, { passive: false });
joystick.addEventListener('touchmove', joyMove, { passive: false });
joystick.addEventListener('touchend', joyEnd, { passive: false });
joystick.addEventListener('touchcancel', joyEnd, { passive: false });

// Кнопка огня
fireBtn.addEventListener('touchstart', e => {
  e.preventDefault();
  tryShoot();
}, { passive: false });

// Прицеливание тапом/свайпом по экрану
canvas.addEventListener('touchstart', e => {
  if (!me) return;
  const t = e.touches[0];
  mouse.x = t.clientX;
  mouse.y = t.clientY;
  e.preventDefault();
}, { passive: false });

canvas.addEventListener('touchmove', e => {
  if (!me) return;
  const t = e.touches[0];
  mouse.x = t.clientX;
  mouse.y = t.clientY;
  e.preventDefault();
}, { passive: false });

// ============ МЕНЮ ============
const menu = document.getElementById('menu');
const statusEl = document.getElementById('status');
const playBtn = document.getElementById('playBtn');

(async () => {
  try {
    const { error } = await db.from('players').select('id').limit(1);
    if (error && error.code !== 'PGRST116') throw error;
    statusEl.textContent = '✅ Соединение установлено';
    statusEl.classList.add('connected');
    playBtn.disabled = false;
  } catch (err) {
    statusEl.textContent = '❌ Ошибка БД: ' + err.message;
    statusEl.classList.add('error');
    console.error(err);
  }
})();

playBtn.addEventListener('click', startGame);

async function startGame() {
  const nick = document.getElementById('nickname').value.trim() || 'Игрок';
  const id = 'p_' + Math.random().toString(36).slice(2, 10);

  me = {
    id,
    name: nick,
    x: WORLD.w/2 + (Math.random()-0.5)*300,
    y: WORLD.h/2 + (Math.random()-0.5)*300,
    angle: Math.random() * Math.PI * 2,
    turret: 0,
    hp: TANK.maxHp,
    alive: true
  };

  menu.classList.add('hidden');
  document.getElementById('hud').classList.remove('hidden');
  if (isTouch) touchControls.classList.remove('hidden');

  await db.from('players').upsert({
    id: me.id,
    name: me.name,
    x: me.x, y: me.y,
    angle: me.angle,
    turret: me.turret,
    hp: me.hp,
    alive: true,
    updated_at: Date.now()
  });

  subscribeRealtime();
  setInterval(heartbeat, 50);
  requestAnimationFrame(loop);
}

// ============ HEARTBEAT ============
async function heartbeat() {
  if (!me) return;
  await db.from('players').upsert({
    id: me.id,
    name: me.name,
    x: me.x, y: me.y,
    angle: me.angle,
    turret: me.turret,
    hp: me.hp,
    alive: me.alive,
    updated_at: Date.now()
  });
}

// ============ REALTIME ============
function subscribeRealtime() {
  db.channel('players-ch')
    .on('postgres_changes',
      { event: '*', schema: 'public', table: 'players' },
      payload => {
        const p = payload.new;
        if (!p || p.id === me.id) return;
        if (p.updated_at && Date.now() - p.updated_at > 5000) return;
        players.set(p.id, p);
      })
    .subscribe();

  db.channel('bullets-ch')
    .on('postgres_changes',
      { event: 'INSERT', schema: 'public', table: 'bullets' },
      payload => {
        const b = payload.new;
        if (!b || b.owner === me.id) return;
        remoteBullets.set(b.id, b);
      })
    .subscribe();
}

// ============ СТРЕЛЬБА ============
async function tryShoot() {
  if (!me || !me.alive || isDead) return;
  const now = Date.now();
  if (now - lastShot < TANK.reload) return;
  lastShot = now;

  const dx = mouse.x - W/2;
  const dy = mouse.y - H/2;
  const worldMouseX = me.x + dx;
  const worldMouseY = me.y + dy;
  const angle = Math.atan2(worldMouseY - me.y, worldMouseX - me.x);
  me.turret = angle;

  const bx = me.x + Math.cos(angle) * TANK.size;
  const by = me.y + Math.sin(angle) * TANK.size;

  const bullet = {
    id: 'b_' + Math.random().toString(36).slice(2, 10),
    owner: me.id,
    x: bx, y: by,
    vx: Math.cos(angle) * TANK.bulletSpeed,
    vy: Math.sin(angle) * TANK.bulletSpeed,
    life: TANK.bulletLife,
    created_at: Date.now()
  };
  bullets.push(bullet);

  await db.from('bullets').insert(bullet);
}

// ============ ЛОГИКА ============
function update() {
  if (!me) return;

  if (isDead && Date.now() > respawnAt) {
    respawn();
  }

  if (!me.alive) return;

  const dx = mouse.x - W/2;
  const dy = mouse.y - H/2;
  me.turret = Math.atan2(dy, dx);

  let move = 0, turn = 0;
  if (keys['w'] || keys['arrowup']) move = 1;
  if (keys['s'] || keys['arrowdown']) move = -1;
  if (keys['a'] || keys['arrowleft']) turn = -1;
  if (keys['d'] || keys['arrowright']) turn = 1;

  // Тач-джойстик
  if (joyActive) {
    move = -joyVec.y;
    turn = joyVec.x;
  }

  me.angle += turn * TANK.turnSpeed * (move !== 0 ? 1 : 1.3);

  const nx = me.x + Math.cos(me.angle) * TANK.speed * move;
  const ny = me.y + Math.sin(me.angle) * TANK.speed * move;

  if (!collides(nx, ny, TANK.size)) {
    me.x = clamp(nx, TANK.size, WORLD.w - TANK.size);
    me.y = clamp(ny, TANK.size, WORLD.h - TANK.size);
  }

  for (let i = bullets.length - 1; i >= 0; i--) {
    const b = bullets[i];
    b.x += b.vx;
    b.y += b.vy;
    b.life--;
    if (b.life <= 0 || b.x < 0 || b.y < 0 || b.x > WORLD.w || b.y > WORLD.h) {
      bullets.splice(i, 1);
      continue;
    }
    if (hitsObstacle(b.x, b.y, 4)) {
      bullets.splice(i, 1);
      continue;
    }
    for (const [id, p] of players) {
      if (!p.alive) continue;
      if (dist(b.x, b.y, p.x, p.y) < TANK.size) {
        damagePlayer(id, TANK.bulletDmg, me.id);
        bullets.splice(i, 1);
        break;
      }
    }
  }

  for (const [id, b] of remoteBullets) {
    if (Date.now() - b.created_at > 3000) {
      remoteBullets.delete(id);
      continue;
    }
    b.x += b.vx;
    b.y += b.vy;
    if (dist(b.x, b.y, me.x, me.y) < TANK.size && me.alive) {
      remoteBullets.delete(id);
      damagePlayer(me.id, TANK.bulletDmg, b.owner);
    }
  }

  for (const [id, p] of players) {
    if (p.updated_at && Date.now() - p.updated_at > 8000) {
      players.delete(id);
    }
  }
}

async function damagePlayer(targetId, dmg, attackerId) {
  if (targetId === me.id) {
    me.hp = Math.max(0, me.hp - dmg);
    if (me.hp <= 0 && me.alive) {
      me.alive = false;
      isDead = true;
      myDeaths++;
      respawnAt = Date.now() + TANK.respawn;
      document.getElementById('deaths').textContent = myDeaths;
      document.getElementById('deadScreen').classList.remove('hidden');
      await db.from('players').update({ hp: 0, alive: false }).eq('id', me.id);
    }
    return;
  }
  const { data } = await db.from('players').select('hp, alive').eq('id', targetId).single();
  if (!data || !data.alive) return;
  const newHp = Math.max(0, data.hp - dmg);
  await db.from('players').update({
    hp: newHp,
    alive: newHp > 0
  }).eq('id', targetId);

  if (newHp <= 0 && attackerId === me.id) {
    myKills++;
    document.getElementById('kills').textContent = myKills;
  }
}

async function respawn() {
  if (!me) return;
  isDead = false;
  me.alive = true;
  me.hp = TANK.maxHp;
  me.x = WORLD.w/2 + (Math.random()-0.5)*400;
  me.y = WORLD.h/2 + (Math.random()-0.5)*400;
  me.angle = Math.random() * Math.PI * 2;
  document.getElementById('deadScreen').classList.add('hidden');
  await db.from('players').update({
    hp: me.hp, alive: true, x: me.x, y: me.y, angle: me.angle
  }).eq('id', me.id);
}

document.getElementById('respawnBtn').addEventListener('click', respawn);

// ============ КОЛЛИЗИИ ============
function collides(x, y, size) {
  const r = size * 0.7;
  for (const o of obstacles) {
    if (x + r > o.x && x - r < o.x + o.w &&
        y + r > o.y && y - r < o.y + o.h) return true;
  }
  return false;
}
function hitsObstacle(x, y, r) {
  for (const o of obstacles) {
    if (x + r > o.x && x - r < o.x + o.w &&
        y + r > o.y && y - r < o.y + o.h) return true;
  }
  return false;
}
function dist(x1, y1, x2, y2) {
  return Math.hypot(x2 - x1, y2 - y1);
}
function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

// ============ РЕНДЕР ============
let camX = 0, camY = 0;

function draw() {
  ctx.fillStyle = '#1a2a1a';
  ctx.fillRect(0, 0, W, H);

  if (!me) return;

  camX = me.x - W/2;
  camY = me.y - H/2;

  ctx.strokeStyle = 'rgba(255,255,255,0.04)';
  ctx.lineWidth = 1;
  const gs = 100;
  const startX = Math.floor(camX / gs) * gs;
  const startY = Math.floor(camY / gs) * gs;
  for (let x = startX; x < camX + W; x += gs) {
    ctx.beginPath();
    ctx.moveTo(x - camX, 0);
    ctx.lineTo(x - camX, H);
    ctx.stroke();
  }
  for (let y = startY; y < camY + H; y += gs) {
    ctx.beginPath();
    ctx.moveTo(0, y - camY);
    ctx.lineTo(W, y - camY);
    ctx.stroke();
  }

  ctx.strokeStyle = '#ff4444';
  ctx.lineWidth = 4;
  ctx.strokeRect(-camX, -camY, WORLD.w, WORLD.h);

  for (const o of obstacles) {
    ctx.fillStyle = o.color;
    ctx.fillRect(o.x - camX, o.y - camY, o.w, o.h);
    ctx.strokeStyle = 'rgba(0,0,0,0.4)';
    ctx.lineWidth = 2;
    ctx.strokeRect(o.x - camX, o.y - camY, o.w, o.h);
  }

  for (const [id, p] of players) {
    if (!p.alive) continue;
    drawTank(p.x - camX, p.y - camY, p.angle, p.turret || 0, p.hp, p.name, '#3b82f6', false);
  }

  if (me && me.alive) {
    drawTank(me.x - camX, me.y - camY, me.angle, me.turret, me.hp, me.name, '#4ade80', true);
  }

  for (const b of bullets) {
    ctx.fillStyle = '#ffb347';
    ctx.beginPath();
    ctx.arc(b.x - camX, b.y - camY, 4, 0, Math.PI*2);
    ctx.fill();
  }
  for (const [id, b] of remoteBullets) {
    ctx.fillStyle = '#ff6b35';
    ctx.beginPath();
    ctx.arc(b.x - camX, b.y - camY, 4, 0, Math.PI*2);
    ctx.fill();
  }

  ctx.strokeStyle = 'rgba(255,255,255,0.5)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(mouse.x, mouse.y, 10, 0, Math.PI*2);
  ctx.moveTo(mouse.x - 15, mouse.y);
  ctx.lineTo(mouse.x + 15, mouse.y);
  ctx.moveTo(mouse.x, mouse.y - 15);
  ctx.lineTo(mouse.x, mouse.y + 15);
  ctx.stroke();

  if (me) {
    const hpPct = (me.hp / TANK.maxHp) * 100;
    document.getElementById('hpFill').style.width = hpPct + '%';
    document.getElementById('hpFill').style.background =
      hpPct > 60 ? 'linear-gradient(90deg,#4ade80,#22c55e)' :
      hpPct > 30 ? 'linear-gradient(90deg,#fbbf24,#f59e0b)' :
                    'linear-gradient(90deg,#ef4444,#dc2626)';
    document.getElementById('hpText').textContent = Math.ceil(me.hp);
    document.getElementById('online').textContent = players.size + 1;
  }

  if (isDead) {
    const left = Math.max(0, Math.ceil((respawnAt - Date.now()) / 1000));
    document.getElementById('respawnTimer').textContent = left;
  }
}

function drawTank(x, y, angle, turret, hp, name, color, isMe) {
  ctx.save();
  ctx.translate(x, y);

  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(0, 6, TANK.size * 0.9, TANK.size * 0.5, 0, 0, Math.PI*2);
  ctx.fill();

  ctx.rotate(angle);
  ctx.fillStyle = color;
  ctx.fillRect(-TANK.size*0.7, -TANK.size*0.55, TANK.size*1.4, TANK.size*1.1);
  ctx.strokeStyle = 'rgba(0,0,0,0.5)';
  ctx.lineWidth = 3;
  ctx.strokeRect(-TANK.size*0.7, -TANK.size*0.55, TANK.size*1.4, TANK.size*1.1);

  ctx.fillStyle = '#222';
  ctx.fillRect(-TANK.size*0.7, -TANK.size*0.7, TANK.size*1.4, TANK.size*0.18);
  ctx.fillRect(-TANK.size*0.7, TANK.size*0.52, TANK.size*1.4, TANK.size*0.18);

  ctx.rotate(turret - angle);
  ctx.fillStyle = '#2a2a2a';
  ctx.beginPath();
  ctx.arc(0, 0, TANK.size*0.45, 0, Math.PI*2);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(0, 0, TANK.size*0.35, 0, Math.PI*2);
  ctx.fill();

  ctx.fillStyle = '#1a1a1a';
  ctx.fillRect(0, -4, TANK.size*1.1, 8);

  ctx.restore();

  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = isMe ? '#4ade80' : '#3b82f6';
  ctx.font = 'bold 12px Arial';
  ctx.textAlign = 'center';
  ctx.fillText(name, 0, -TANK.size - 16);

  const barW = 50, barH = 5;
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillRect(-barW/2, -TANK.size - 8, barW, barH);
  ctx.fillStyle = hp > 50 ? '#4ade80' : hp > 25 ? '#fbbf24' : '#ef4444';
  ctx.fillRect(-barW/2, -TANK.size - 8, barW * (hp/100), barH);
  ctx.restore();
}

// ============ ЦИКЛ ============
function loop() {
  update();
  draw();
  requestAnimationFrame(loop);
}