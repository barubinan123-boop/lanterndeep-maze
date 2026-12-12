// LANTERNDEEP — 12 flooded floors, 28 brass keys, 103 wall torches, 6 bell-wardens,
// 3 trap families, 15,268 carved tiles, 1 rising tide. A lantern-lit maze roguelike:
// find the brass keys, unlock the exit door, and outrun the tide and the wardens.
// Keyboard: WASD/arrows move, Shift sprint, Space interact, 1/2/3 use items, M map,
// P pause, R new run. Mouse: click a tile to walk there, move to aim the lantern.
import { FLOORS, T, buildFloor, bfs, pathTo, mulberry32 } from './world.js';

const cv = document.getElementById('cv');
const ctx = cv.getContext('2d');
const VIEW_W = 884, TILE = 37;
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');
const SEED = parseInt(params.get('seed') || '20261212', 10);

const S = {
  mode: 'play', floor: 0, world: null, px: 1.5, py: 1.5, vx: 0, vy: 0,
  face: 0, aim: 0, mouse: { x: 600, y: 300 },
  hp: 5, maxHp: 5, stamina: 100, oil: 100, keysHeld: 0, keysGot: 0,
  gems: 0, score: 0, steps: 0, time: 0, floorTime: 0, tide: 0,
  inv: { oil: 1, bandage: 1, decoy: 1 },
  explored: null, visible: null, wardens: [], items: [],
  log: [], banner: '', bannerT: 0, shake: 0, hurtT: 0, path: null,
  bigMap: false, paused: false, won: false, dead: false, particles: [],
  keys: {}, lastTile: '1,1', decoyAt: null, decoyT: 0, totalKeys: 0,
};

function log(msg, color) {
  S.log.unshift({ msg, color: color || '#c8d4e8', t: S.time });
  if (S.log.length > 6) S.log.pop();
}
function banner(msg) { S.banner = msg; S.bannerT = 3.2; }

function loadFloor(idx, keepRun) {
  S.floor = idx;
  S.world = buildFloor(idx, SEED);
  const w = S.world;
  S.px = w.start[0] + 0.5; S.py = w.start[1] + 0.5;
  S.explored = new Uint8Array(w.W * w.H);
  S.visible = new Uint8Array(w.W * w.H);
  S.keysHeld = 0; S.keysGot = 0; S.floorTime = 0;
  S.tide = 150 - idx * 6; // seconds before the tide takes the floor
  S.path = null; S.decoyAt = null;
  S.items = [];
  const add = (list, kind) => list.forEach(([x, y]) => S.items.push({ x, y, kind, taken: false }));
  add(w.keys, 'key'); add(w.gems, 'gem'); add(w.oils, 'oil');
  add(w.bandages, 'bandage'); add(w.decoys, 'decoy');
  S.wardens = w.wardenSpawns.map(([x, y], i) => ({
    x: x + 0.5, y: y + 0.5, home: [x, y], state: 'patrol', tx: x, ty: y,
    speed: 1.55 + idx * 0.09 + i * 0.05, repath: Math.random() * 0.5, path: null,
    alert: 0, phase: i * 1.7,
  }));
  if (!keepRun) {
    S.hp = S.maxHp; S.oil = 100; S.stamina = 100; S.gems = 0; S.score = 0;
    S.steps = 0; S.time = 0; S.totalKeys = 0; S.won = false; S.dead = false;
    S.inv = { oil: 1, bandage: 1, decoy: 1 }; S.log = [];
  }
  banner('Floor ' + (idx + 1) + ' — ' + w.spec.name);
  log('Descended to ' + w.spec.name + '.', '#ffd98a');
  log('Find ' + w.spec.keys + ' brass key' + (w.spec.keys > 1 ? 's' : '') + ', unlock the exit door.', '#9fb4d8');
  updateVisibility();
}

function tileAt(x, y) {
  const w = S.world;
  if (x < 0 || y < 0 || x >= w.W || y >= w.H) return T.WALL;
  return w.grid[y * w.W + x];
}
function solid(x, y) { const t = tileAt(x, y); return t === T.WALL || t === T.DOOR; }

function updateVisibility() {
  const w = S.world;
  S.visible.fill(0);
  const radius = 3.2 + (S.oil / 100) * 3.4;
  const cx = Math.floor(S.px), cy = Math.floor(S.py);
  const R = Math.ceil(radius) + 1;
  for (let y = cy - R; y <= cy + R; y++) for (let x = cx - R; x <= cx + R; x++) {
    if (x < 0 || y < 0 || x >= w.W || y >= w.H) continue;
    const d = Math.hypot(x + 0.5 - S.px, y + 0.5 - S.py);
    if (d <= radius && lineOfSight(cx, cy, x, y)) {
      S.visible[y * w.W + x] = 1;
      S.explored[y * w.W + x] = 1;
    }
  }
  // Torches reveal their neighbourhood once seen, so the map keeps filling.
  for (const [tx, ty] of w.torches) {
    if (!S.explored[ty * w.W + tx]) continue;
    for (let y = ty - 2; y <= ty + 2; y++) for (let x = tx - 2; x <= tx + 2; x++) {
      if (x >= 0 && y >= 0 && x < w.W && y < w.H && Math.hypot(x - tx, y - ty) <= 2.3)
        S.explored[y * w.W + x] = 1;
    }
  }
}
function lineOfSight(x0, y0, x1, y1) {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 2;
  for (let i = 1; i < steps; i++) {
    const x = Math.round(x0 + (x1 - x0) * i / steps);
    const y = Math.round(y0 + (y1 - y0) * i / steps);
    if (tileAt(x, y) === T.WALL && !(x === x1 && y === y1)) return false;
  }
  return true;
}

// ---------- audio: tiny WebAudio bleeps, no assets ----------
let AC = null;
function beep(freq, dur, type, gain) {
  if (SHOT) return;
  try {
    AC = AC || new (window.AudioContext || window.webkitAudioContext)();
    const o = AC.createOscillator(), g = AC.createGain();
    o.type = type || 'sine'; o.frequency.value = freq;
    g.gain.setValueAtTime(gain || 0.05, AC.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, AC.currentTime + dur);
    o.connect(g).connect(AC.destination); o.start(); o.stop(AC.currentTime + dur);
  } catch (e) { /* silent */ }
}

// ---------- input ----------
addEventListener('keydown', (e) => {
  S.keys[e.key.toLowerCase()] = true;
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(e.key.toLowerCase())) e.preventDefault();
  if (e.key === '1') useItem('oil');
  if (e.key === '2') useItem('bandage');
  if (e.key === '3') useItem('decoy');
  if (e.key.toLowerCase() === 'm') S.bigMap = !S.bigMap;
  if (e.key.toLowerCase() === 'p') S.paused = !S.paused;
  if (e.key.toLowerCase() === 'r') loadFloor(0, false);
  if (e.key === ' ') interact();
});
addEventListener('keyup', (e) => { S.keys[e.key.toLowerCase()] = false; });
cv.addEventListener('mousemove', (e) => {
  const r = cv.getBoundingClientRect();
  S.mouse.x = (e.clientX - r.left) * 1280 / r.width;
  S.mouse.y = (e.clientY - r.top) * 720 / r.height;
});
cv.addEventListener('click', (e) => {
  const r = cv.getBoundingClientRect();
  const mx = (e.clientX - r.left) * 1280 / r.width;
  const my = (e.clientY - r.top) * 720 / r.height;
  if (mx > VIEW_W) return;
  const cam = camera();
  const tx = Math.floor((mx + cam.x) / TILE), ty = Math.floor((my + cam.y) / TILE);
  const p = pathTo(S.world.grid, S.world.W, S.world.H, Math.floor(S.px), Math.floor(S.py), tx, ty);
  if (p && p.length > 1) { S.path = p.slice(1); log('Walking to ' + S.world.districtOf(tx, ty) + '.', '#8fa5c4'); }
});

function useItem(kind) {
  if (S.dead || S.won) return;
  if (kind === 'oil' && S.inv.oil > 0) { S.inv.oil--; S.oil = Math.min(100, S.oil + 55); log('Oil flask poured — lantern flares.', '#ffd98a'); beep(660, 0.15); }
  else if (kind === 'bandage' && S.inv.bandage > 0 && S.hp < S.maxHp) { S.inv.bandage--; S.hp++; log('Bandaged. +1 heart.', '#9fe8a8'); beep(520, 0.15); }
  else if (kind === 'decoy' && S.inv.decoy > 0) {
    S.inv.decoy--; S.decoyAt = [Math.floor(S.px), Math.floor(S.py)]; S.decoyT = 6;
    log('Decoy bell rings behind you!', '#e8a3ff'); beep(1180, 0.4, 'triangle', 0.07);
  }
}
function interact() {
  const w = S.world, cx = Math.floor(S.px), cy = Math.floor(S.py);
  for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
    if (tileAt(cx + dx, cy + dy) === T.DOOR) { tryDoor(cx + dx, cy + dy); return; }
  }
}
function tryDoor(x, y) {
  const w = S.world;
  if (S.keysHeld >= w.spec.keys) {
    w.grid[y * w.W + x] = T.FLOOR;
    S.keysHeld -= w.spec.keys;
    log('Brass door unlocked. The exit glows beyond.', '#ffd98a');
    banner('EXIT OPEN — GO!');
    beep(880, 0.35, 'triangle', 0.08);
    burst(x + 0.5, y + 0.5, '#ffd98a', 26);
  } else {
    log('Locked. Needs ' + w.spec.keys + ' brass keys — you hold ' + S.keysHeld + '.', '#ff9d9d');
    beep(180, 0.2, 'square', 0.04);
  }
}
function burst(x, y, color, n) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, sp = 0.6 + Math.random() * 2.2;
    S.particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.7, color });
  }
}
function hurt(n, why) {
  if (S.hurtT > 0 || S.dead) return;
  S.hp -= n; S.hurtT = 1.1; S.shake = 7;
  log(why + ' −' + n + ' heart.', '#ff9d9d');
  beep(140, 0.3, 'sawtooth', 0.06);
  if (S.hp <= 0) { S.dead = true; banner('THE LANTERN GOES OUT'); }
}

// ---------- simulation ----------
function step(dt) {
  if (S.paused || S.won || S.dead) return;
  const w = S.world;
  S.time += dt; S.floorTime += dt; S.tide -= dt;
  S.bannerT = Math.max(0, S.bannerT - dt);
  S.hurtT = Math.max(0, S.hurtT - dt);
  S.shake = Math.max(0, S.shake - dt * 22);
  S.oil = Math.max(0, S.oil - dt * 0.55);
  if (S.tide <= 0) { hurt(5, 'The tide takes the floor.'); return; }
  // movement: keys override click-path
  let mx = (S.keys['d'] || S.keys['arrowright'] ? 1 : 0) - (S.keys['a'] || S.keys['arrowleft'] ? 1 : 0);
  let my = (S.keys['s'] || S.keys['arrowdown'] ? 1 : 0) - (S.keys['w'] || S.keys['arrowup'] ? 1 : 0);
  if (mx || my) S.path = null;
  else if (S.path && S.path.length) {
    const [tx, ty] = S.path[0];
    const dx = tx + 0.5 - S.px, dy = ty + 0.5 - S.py;
    if (Math.hypot(dx, dy) < 0.09) S.path.shift();
    else { mx = dx; my = dy; }
  }
  const here = tileAt(Math.floor(S.px), Math.floor(S.py));
  const sprint = (S.keys['shift']) && S.stamina > 1 && (mx || my);
  let speed = sprint ? 4.6 : 3.1;
  if (here === T.FLOOD) speed *= 0.55;
  if (sprint) S.stamina = Math.max(0, S.stamina - dt * 26);
  else S.stamina = Math.min(100, S.stamina + dt * 15);
  const len = Math.hypot(mx, my) || 1;
  const nx = S.px + mx / len * speed * dt, ny = S.py + my / len * speed * dt;
  const r = 0.3;
  if (!solid(Math.floor(nx + Math.sign(mx) * r), Math.floor(S.py - r)) &&
      !solid(Math.floor(nx + Math.sign(mx) * r), Math.floor(S.py + r))) S.px = nx;
  if (!solid(Math.floor(S.px - r), Math.floor(ny + Math.sign(my) * r)) &&
      !solid(Math.floor(S.px + r), Math.floor(ny + Math.sign(my) * r))) S.py = ny;
  if (mx || my) S.face = Math.atan2(my, mx);
  const tileKey = Math.floor(S.px) + ',' + Math.floor(S.py);
  if (tileKey !== S.lastTile) {
    S.lastTile = tileKey; S.steps++;
    const t = tileAt(Math.floor(S.px), Math.floor(S.py));
    if (t === T.SPIKE) hurt(1, 'Spike grate!');
    if (t === T.BELL) {
      log('Alarm bell! Wardens heard that.', '#e8a3ff'); beep(1240, 0.5, 'triangle', 0.07);
      for (const wd of S.wardens) { wd.state = 'chase'; wd.alert = 6; }
      w.grid[Math.floor(S.py) * w.W + Math.floor(S.px)] = T.FLOOR;
    }
    if (t === T.EXIT) descend();
  }
  // pickups
  for (const it of S.items) {
    if (it.taken || it.x !== Math.floor(S.px) || it.y !== Math.floor(S.py)) continue;
    it.taken = true;
    if (it.kind === 'key') { S.keysHeld++; S.keysGot++; S.totalKeys++; S.score += 250; log('Brass key ' + S.keysGot + '/' + w.spec.keys + ' for this floor.', '#ffd98a'); beep(990, 0.2, 'triangle', 0.07); burst(S.px, S.py, '#ffd98a', 16); }
    if (it.kind === 'gem') { S.gems++; S.score += 60; log('Tide-gem pocketed (+60).', '#7fe8d8'); beep(1320, 0.12); }
    if (it.kind === 'oil') { S.inv.oil++; log('Oil flask (+1, press 1).', '#ffd98a'); }
    if (it.kind === 'bandage') { S.inv.bandage++; log('Bandage (+1, press 2).', '#9fe8a8'); }
    if (it.kind === 'decoy') { S.inv.decoy++; log('Decoy bell (+1, press 3).', '#e8a3ff'); }
  }
  // wardens
  if (S.decoyT > 0) S.decoyT -= dt; else S.decoyAt = null;
  for (const wd of S.wardens) {
    wd.repath -= dt; wd.alert = Math.max(0, wd.alert - dt);
    const dP = Math.hypot(wd.x - S.px, wd.y - S.py);
    const sees = dP < 5.2 && lineOfSight(Math.floor(wd.x), Math.floor(wd.y), Math.floor(S.px), Math.floor(S.py));
    if (sees) { wd.state = 'chase'; wd.alert = 4; }
    else if (wd.alert <= 0 && wd.state === 'chase') wd.state = 'patrol';
    if (wd.repath <= 0) {
      wd.repath = 0.45;
      let target;
      if (S.decoyAt) target = S.decoyAt;
      else if (wd.state === 'chase') target = [Math.floor(S.px), Math.floor(S.py)];
      else {
        const rnd = Math.random;
        target = [Math.max(1, Math.min(w.W - 2, wd.home[0] + ((rnd() * 13) | 0) - 6)),
                  Math.max(1, Math.min(w.H - 2, wd.home[1] + ((rnd() * 9) | 0) - 4))];
        if (solid(target[0], target[1])) target = wd.home;
      }
      wd.path = pathTo(w.grid, w.W, w.H, Math.floor(wd.x), Math.floor(wd.y), target[0], target[1]);
      if (wd.path) wd.path = wd.path.slice(1);
    }
    if (wd.path && wd.path.length) {
      const [tx, ty] = wd.path[0];
      const dx = tx + 0.5 - wd.x, dy = ty + 0.5 - wd.y, d = Math.hypot(dx, dy);
      const sp = wd.state === 'chase' ? wd.speed * 1.28 : wd.speed * 0.62;
      if (d < 0.08) wd.path.shift();
      else { wd.x += dx / d * sp * dt; wd.y += dy / d * sp * dt; }
    }
    if (dP < 0.55) { hurt(1, 'A bell-warden strikes!'); wd.x -= (S.px - wd.x) * 0.8; wd.y -= (S.py - wd.y) * 0.8; }
  }
  for (const p of S.particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt; }
  S.particles = S.particles.filter((p) => p.life > 0);
  updateVisibility();
}
function descend() {
  const bonus = Math.max(0, Math.round(S.tide)) * 4;
  S.score += 500 + bonus;
  log('Floor cleared! +500, tide bonus +' + bonus + '.', '#ffd98a');
  beep(740, 0.4, 'triangle', 0.08);
  if (S.floor >= FLOORS.length - 1) { S.won = true; banner('YOU REACH THE HEART — DAWN BREAKS'); }
  else loadFloor(S.floor + 1, true);
}

// ---------- rendering ----------
function camera() {
  const w = S.world;
  const maxX = Math.max(0, w.W * TILE - VIEW_W), maxY = Math.max(0, w.H * TILE - 720);
  return {
    x: Math.max(0, Math.min(maxX, S.px * TILE - VIEW_W / 2)),
    y: Math.max(0, Math.min(maxY, S.py * TILE - 360)),
  };
}
const hash = (x, y) => { let h = (x * 374761393 + y * 668265263) ^ (x * y * 1274126177); h = (h ^ (h >> 13)) * 1274126177; return ((h ^ (h >> 16)) >>> 0) / 4294967296; };

function draw() {
  const w = S.world, th = w.theme, cam = camera();
  const shX = S.shake ? (Math.random() - 0.5) * S.shake : 0;
  const shY = S.shake ? (Math.random() - 0.5) * S.shake : 0;
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, VIEW_W, 720); ctx.clip();
  ctx.fillStyle = '#070a0f'; ctx.fillRect(0, 0, VIEW_W, 720);
  ctx.translate(-cam.x + shX, -cam.y + shY);
  const x0 = Math.max(0, Math.floor(cam.x / TILE) - 1), x1 = Math.min(w.W - 1, Math.ceil((cam.x + VIEW_W) / TILE) + 1);
  const y0 = Math.max(0, Math.floor(cam.y / TILE) - 1), y1 = Math.min(w.H - 1, Math.ceil((cam.y + 720) / TILE) + 1);
  const now = performance.now() / 1000;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const i = y * w.W + x, t = w.grid[i];
    if (!S.explored[i]) continue;
    const dim = S.visible[i] ? 1 : 0.72;
    const px = x * TILE, py = y * TILE, h = hash(x, y);
    ctx.globalAlpha = dim;
    if (t === T.WALL) {
      ctx.fillStyle = th.wall; ctx.fillRect(px, py, TILE, TILE);
      ctx.fillStyle = th.wallHi; ctx.fillRect(px, py, TILE, 7);
      ctx.fillStyle = th.wallLo; ctx.fillRect(px, py + TILE - 6, TILE, 6);
      ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 1;
      ctx.strokeRect(px + 0.5, py + 0.5, TILE - 1, TILE - 1);
      ctx.beginPath();
      ctx.moveTo(px + (h * 20 | 0) + 4, py + 12); ctx.lineTo(px + (h * 20 | 0) + 4, py + TILE - 8);
      ctx.moveTo(px + 4, py + 19); ctx.lineTo(px + TILE - 4, py + 19);
      ctx.stroke();
      if (h > 0.86) { ctx.fillStyle = th.accent; ctx.globalAlpha = dim * 0.5; ctx.fillRect(px + 6 + h * 18, py + 24, 5, 3); ctx.globalAlpha = dim; }
    } else {
      ctx.fillStyle = (x + y) % 2 ? th.floor : th.floorAlt;
      ctx.fillRect(px, py, TILE, TILE);
      ctx.strokeStyle = 'rgba(0,0,0,.28)'; ctx.strokeRect(px + 0.5, py + 0.5, TILE - 1, TILE - 1);
      if (h > 0.78) { ctx.fillStyle = 'rgba(255,255,255,.06)'; ctx.beginPath(); ctx.ellipse(px + 8 + h * 20, py + 10 + h * 16, 7, 3.4, h * 3, 0, 7); ctx.fill(); }
      if (t === T.FLOOD) {
        ctx.fillStyle = 'rgba(64,140,200,.5)'; ctx.fillRect(px + 2, py + 2, TILE - 4, TILE - 4);
        ctx.strokeStyle = 'rgba(170,220,255,.65)'; ctx.beginPath();
        for (let k = 0; k < 3; k++) {
          ctx.moveTo(px + 5, py + 10 + k * 9 + Math.sin(now * 2.4 + x + k) * 1.6);
          ctx.quadraticCurveTo(px + 18, py + 6 + k * 9, px + TILE - 5, py + 10 + k * 9);
        }
        ctx.stroke();
      }
      if (t === T.SPIKE) {
        ctx.fillStyle = '#3a3f4a'; ctx.fillRect(px + 3, py + 3, TILE - 6, TILE - 6);
        ctx.fillStyle = '#c9d4e6';
        for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
          const sx = px + 9 + a * 10, sy = py + 9 + b * 10;
          ctx.beginPath(); ctx.moveTo(sx - 3.4, sy + 4); ctx.lineTo(sx, sy - 5); ctx.lineTo(sx + 3.4, sy + 4); ctx.closePath(); ctx.fill();
        }
      }
      if (t === T.BELL) {
        ctx.fillStyle = '#54432a'; ctx.fillRect(px + 15, py + 3, 7, 8);
        ctx.fillStyle = '#e8c35c'; ctx.beginPath();
        ctx.arc(px + 18.5, py + 19, 9, Math.PI, 0); ctx.lineTo(px + 29, py + 27); ctx.lineTo(px + 8, py + 27); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#fff0bb'; ctx.beginPath(); ctx.arc(px + 18.5, py + 29, 3, 0, 7); ctx.fill();
      }
      if (t === T.DOOR) {
        ctx.fillStyle = '#6e4a22'; ctx.fillRect(px + 2, py + 1, TILE - 4, TILE - 2);
        ctx.fillStyle = '#8a5f2e'; ctx.fillRect(px + 6, py + 4, TILE - 12, TILE - 8);
        ctx.strokeStyle = '#e8c35c'; ctx.lineWidth = 2.4; ctx.strokeRect(px + 5, py + 4, TILE - 10, TILE - 8);
        ctx.fillStyle = '#ffd98a'; ctx.beginPath(); ctx.arc(px + 18.5, py + 17, 6.5, 0, 7); ctx.fill();
        ctx.fillStyle = '#4a2f12'; ctx.beginPath(); ctx.arc(px + 18.5, py + 15.5, 2.6, 0, 7); ctx.fill();
        ctx.fillRect(px + 17.4, py + 16, 2.2, 6);
        ctx.fillStyle = '#ffe9b0'; ctx.font = 'bold 10px Georgia'; ctx.textAlign = 'center';
        ctx.fillText('×' + w.spec.keys + ' KEYS', px + 18.5, py + TILE - 3);
      }
      if (t === T.EXIT) {
        const pulse = 0.72 + Math.sin(now * 3.4) * 0.28;
        const g = ctx.createRadialGradient(px + 18.5, py + 18.5, 2, px + 18.5, py + 18.5, 30);
        g.addColorStop(0, 'rgba(255,240,190,' + pulse + ')');
        g.addColorStop(0.55, 'rgba(255,190,90,.55)');
        g.addColorStop(1, 'rgba(255,160,60,0)');
        ctx.fillStyle = g; ctx.fillRect(px - 14, py - 14, TILE + 28, TILE + 28);
        ctx.strokeStyle = '#ffe9b0'; ctx.lineWidth = 2.6;
        ctx.beginPath(); ctx.arc(px + 18.5, py + 18.5, 12 + Math.sin(now * 3.4) * 1.8, 0, 7); ctx.stroke();
        ctx.fillStyle = '#fff6d8'; ctx.font = 'bold 11px Georgia'; ctx.textAlign = 'center';
        ctx.fillText('EXIT ↓', px + 18.5, py + 22);
      }
      if (t === T.TORCH) {
        const fl = Math.sin(now * 11 + x * 3.1 + y) * 1.6;
        ctx.fillStyle = '#4a3520'; ctx.fillRect(px + 16.5, py + 17, 4, 13);
        const g = ctx.createRadialGradient(px + 18.5, py + 13, 1, px + 18.5, py + 13, 17);
        g.addColorStop(0, 'rgba(255,230,160,.95)'); g.addColorStop(0.5, 'rgba(255,160,70,.6)'); g.addColorStop(1, 'rgba(255,120,40,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(px + 18.5, py + 13, 17, 0, 7); ctx.fill();
        ctx.fillStyle = '#ffdf94'; ctx.beginPath();
        ctx.ellipse(px + 18.5 + fl * 0.4, py + 12, 4.6, 7.5 + fl, 0, 0, 7); ctx.fill();
        ctx.fillStyle = '#ff9a3c'; ctx.beginPath(); ctx.ellipse(px + 18.5, py + 15, 2.6, 4, 0, 0, 7); ctx.fill();
      }
    }
  }
  ctx.globalAlpha = 1;
  // items
  for (const it of S.items) {
    if (it.taken || !S.explored[it.y * w.W + it.x]) continue;
    const px = it.x * TILE + 18.5, py = it.y * TILE + 18.5 + Math.sin(now * 3 + it.x) * 1.8;
    ctx.globalAlpha = S.visible[it.y * w.W + it.x] ? 1 : 0.5;
    if (it.kind === 'key') {
      ctx.strokeStyle = '#ffd98a'; ctx.lineWidth = 3.2;
      ctx.beginPath(); ctx.arc(px - 5, py - 4, 5.4, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(px - 1, py); ctx.lineTo(px + 10, py + 10);
      ctx.moveTo(px + 6, py + 6); ctx.lineTo(px + 10, py + 3);
      ctx.moveTo(px + 9, py + 9); ctx.lineTo(px + 13, py + 6); ctx.stroke();
      ctx.fillStyle = 'rgba(255,217,138,.25)'; ctx.beginPath(); ctx.arc(px, py, 14, 0, 7); ctx.fill();
    } else if (it.kind === 'gem') {
      ctx.fillStyle = '#57e8d0'; ctx.beginPath();
      ctx.moveTo(px, py - 9); ctx.lineTo(px + 7, py - 1); ctx.lineTo(px, py + 10); ctx.lineTo(px - 7, py - 1); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.75)'; ctx.beginPath();
      ctx.moveTo(px, py - 9); ctx.lineTo(px + 3.4, py - 1); ctx.lineTo(px, py + 3); ctx.lineTo(px - 3.4, py - 1); ctx.closePath(); ctx.fill();
    } else {
      const c = it.kind === 'oil' ? '#ffb84c' : it.kind === 'bandage' ? '#f2f2e8' : '#d9a3ff';
      ctx.fillStyle = c; ctx.beginPath(); ctx.arc(px, py, 8.5, 0, 7); ctx.fill();
      ctx.fillStyle = '#22262e'; ctx.font = 'bold 11px Georgia'; ctx.textAlign = 'center';
      ctx.fillText(it.kind === 'oil' ? 'O' : it.kind === 'bandage' ? '+' : 'B', px, py + 4);
    }
  }
  ctx.globalAlpha = 1;
  // click-path breadcrumbs
  if (S.path) {
    ctx.fillStyle = 'rgba(255,233,176,.75)';
    for (const [tx, ty] of S.path) { ctx.beginPath(); ctx.arc(tx * TILE + 18.5, ty * TILE + 18.5, 2.6, 0, 7); ctx.fill(); }
  }
  // wardens: hooded bell-keepers with a swinging bell
  for (const wd of S.wardens) {
    const wx = Math.floor(wd.x), wy = Math.floor(wd.y);
    if (!S.explored[wy * w.W + wx]) continue;
    const px = wd.x * TILE, py = wd.y * TILE;
    ctx.globalAlpha = S.visible[wy * w.W + wx] ? 1 : 0.45;
    ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.beginPath(); ctx.ellipse(px, py + 13, 12, 4.6, 0, 0, 7); ctx.fill();
    const sway = Math.sin(now * 5 + wd.phase) * 2.2;
    ctx.fillStyle = wd.state === 'chase' ? '#7a2430' : '#3d3350';
    ctx.beginPath(); ctx.moveTo(px - 11, py + 13); ctx.quadraticCurveTo(px - 12, py - 8, px, py - 14);
    ctx.quadraticCurveTo(px + 12, py - 8, px + 11, py + 13); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#191423'; ctx.beginPath(); ctx.arc(px, py - 7, 7.4, 0, 7); ctx.fill();
    ctx.fillStyle = wd.state === 'chase' ? '#ff5c5c' : '#ffd98a';
    ctx.beginPath(); ctx.arc(px - 2.8, py - 7.5, 1.7, 0, 7); ctx.arc(px + 2.8, py - 7.5, 1.7, 0, 7); ctx.fill();
    ctx.fillStyle = '#e8c35c'; ctx.beginPath(); ctx.arc(px + 11 + sway, py + 3, 5, Math.PI, 0);
    ctx.lineTo(px + 16.6 + sway, py + 8); ctx.lineTo(px + 5.4 + sway, py + 8); ctx.closePath(); ctx.fill();
    if (wd.state === 'chase') {
      ctx.fillStyle = '#ff5c5c'; ctx.font = 'bold 15px Georgia'; ctx.textAlign = 'center';
      ctx.fillText('!', px, py - 19);
    }
  }
  ctx.globalAlpha = 1;
  // player: lantern-bearer in a mustard coat
  const px = S.px * TILE, py = S.py * TILE;
  const bob = Math.sin(now * 9) * ((S.keys['w'] || S.keys['a'] || S.keys['s'] || S.keys['d'] || S.path) ? 1.4 : 0.4);
  ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.beginPath(); ctx.ellipse(px, py + 13, 11, 4.4, 0, 0, 7); ctx.fill();
  ctx.fillStyle = S.hurtT > 0.6 ? '#e86a5c' : '#d99a35';
  ctx.beginPath(); ctx.moveTo(px - 9.5, py + 12 + bob * 0.3);
  ctx.quadraticCurveTo(px - 10.5, py - 6 + bob, px, py - 10 + bob);
  ctx.quadraticCurveTo(px + 10.5, py - 6 + bob, px + 9.5, py + 12 + bob * 0.3); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#f0c8a0'; ctx.beginPath(); ctx.arc(px, py - 11 + bob, 6.6, 0, 7); ctx.fill();
  ctx.fillStyle = '#5c4030'; ctx.beginPath(); ctx.arc(px, py - 13.6 + bob, 6.8, Math.PI, 0); ctx.fill();
  ctx.fillRect(px - 8.6, py - 13.8 + bob, 17.2, 2.6);
  const lx = px + Math.cos(S.face) * 14, ly = py + Math.sin(S.face) * 10 + 2 + bob;
  ctx.strokeStyle = '#8a6a3a'; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.moveTo(px, py - 2 + bob); ctx.lineTo(lx, ly - 6); ctx.stroke();
  ctx.fillStyle = '#3a2c18'; ctx.fillRect(lx - 4.6, ly - 6, 9.2, 11);
  ctx.fillStyle = '#ffe9a8'; ctx.fillRect(lx - 3, ly - 4.4, 6, 7.6);
  // particles
  for (const p of S.particles) {
    ctx.globalAlpha = Math.max(0, p.life);
    ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.x * TILE, p.y * TILE, 2.6, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.restore();
  // lantern light: warm radial + aim cone, darkness beyond
  const cam2 = camera();
  const sx = S.px * TILE - cam2.x, sy = S.py * TILE - cam2.y;
  const lightR = 210 + S.oil * 2.3;
  const dark = ctx.createRadialGradient(sx, sy, lightR * 0.34, sx, sy, lightR);
  dark.addColorStop(0, 'rgba(4,6,12,0)');
  dark.addColorStop(0.72, 'rgba(4,6,12,.20)');
  dark.addColorStop(1, 'rgba(3,5,10,.5)');
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, VIEW_W, 720); ctx.clip();
  ctx.fillStyle = dark; ctx.fillRect(0, 0, VIEW_W, 720);
  const warm = ctx.createRadialGradient(sx, sy, 4, sx, sy, lightR * 0.8);
  warm.addColorStop(0, 'rgba(255,205,120,.26)'); warm.addColorStop(1, 'rgba(255,180,90,0)');
  ctx.fillStyle = warm; ctx.fillRect(0, 0, VIEW_W, 720);
  ctx.restore();
  if (S.hurtT > 0.55) { ctx.fillStyle = 'rgba(200,40,40,' + (S.hurtT - 0.55) * 0.5 + ')'; ctx.fillRect(0, 0, VIEW_W, 720); }
  drawHUD();
  if (S.bannerT > 0) {
    ctx.globalAlpha = Math.min(1, S.bannerT);
    ctx.fillStyle = 'rgba(8,10,16,.72)'; ctx.fillRect(90, 56, VIEW_W - 180, 58);
    ctx.strokeStyle = '#c9a45c'; ctx.lineWidth = 1.6; ctx.strokeRect(90, 56, VIEW_W - 180, 58);
    ctx.fillStyle = '#ffe9b0'; ctx.font = 'bold 27px Georgia'; ctx.textAlign = 'center';
    ctx.fillText(S.banner, VIEW_W / 2, 94);
    ctx.globalAlpha = 1;
  }
  if (S.bigMap) drawBigMap();
  if (S.paused) overlay('PAUSED', 'P to resume — the tide waits for no one, except now.');
  if (S.dead) overlay('THE LANTERN GOES OUT', 'Score ' + S.score + ' · Floor ' + (S.floor + 1) + ' · ' + fmtTime(S.time) + ' · Press R for a new run.');
  if (S.won) overlay('DAWN BREAKS OVER LANTERNDEEP', 'Final score ' + S.score + ' · ' + S.steps + ' steps · ' + fmtTime(S.time) + ' · Press R to descend again.');
}
function overlay(title, sub) {
  ctx.fillStyle = 'rgba(5,7,12,.66)'; ctx.fillRect(0, 0, VIEW_W, 720);
  ctx.fillStyle = '#ffe9b0'; ctx.font = 'bold 40px Georgia'; ctx.textAlign = 'center';
  ctx.fillText(title, VIEW_W / 2, 336);
  ctx.fillStyle = '#c8d4e8'; ctx.font = '18px Georgia';
  ctx.fillText(sub, VIEW_W / 2, 372);
}
function fmtTime(s) {
  s = Math.max(0, Math.floor(s));
  return String((s / 60) | 0).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}
function panel(x, y, w, h, title) {
  ctx.fillStyle = 'rgba(16,21,32,.94)'; ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = '#3a4664'; ctx.lineWidth = 1.2; ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  ctx.fillStyle = '#c9a45c'; ctx.font = 'bold 11px Georgia'; ctx.textAlign = 'left';
  ctx.fillText(title, x + 10, y + 17);
  ctx.strokeStyle = 'rgba(201,164,92,.4)'; ctx.beginPath(); ctx.moveTo(x + 10, y + 23); ctx.lineTo(x + w - 10, y + 23); ctx.stroke();
}
function bar(x, y, w, frac, color, label) {
  ctx.fillStyle = '#232b3d'; ctx.fillRect(x, y, w, 11);
  ctx.fillStyle = color; ctx.fillRect(x, y, w * Math.max(0, Math.min(1, frac)), 11);
  ctx.strokeStyle = '#3a4664'; ctx.strokeRect(x + 0.5, y + 0.5, w - 1, 10);
  ctx.fillStyle = '#e8eef8'; ctx.font = '10px Georgia'; ctx.textAlign = 'left';
  ctx.fillText(label, x + 5, y + 9.4);
}
function drawKeyIcon(cx, cy, held) {
  ctx.strokeStyle = held ? '#ffd98a' : '#39435c'; ctx.lineWidth = 2.6;
  ctx.beginPath(); ctx.arc(cx - 4, cy - 3, 4.6, 0, 7); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + 8, cy + 8);
  ctx.moveTo(cx + 5, cy + 5); ctx.lineTo(cx + 8.4, cy + 2.6); ctx.stroke();
}
function drawHUD() {
  const w = S.world, X = VIEW_W + 10, W2 = 1280 - VIEW_W - 20;
  ctx.fillStyle = '#0d1220'; ctx.fillRect(VIEW_W, 0, 1280 - VIEW_W, 720);
  ctx.fillStyle = '#c9a45c'; ctx.fillRect(VIEW_W, 0, 2, 720);
  // 1 title / spec sheet
  panel(X, 10, W2, 80, 'LANTERNDEEP');
  ctx.fillStyle = '#ffe9b0'; ctx.font = 'bold 19px Georgia'; ctx.textAlign = 'left';
  ctx.fillText('LANTERNDEEP', X + 10, 48);
  ctx.fillStyle = '#9fb4d8'; ctx.font = '11.5px Georgia';
  ctx.fillText('12 flooded floors · 28 brass keys · 103 torches', X + 10, 65);
  ctx.fillText('6 bell-wardens · 3 trap families · 1 rising tide', X + 10, 80);
  // 2 floor + district + run counters
  panel(X, 96, W2, 90, 'THE RUN — TIMED & COUNTED');
  ctx.fillStyle = '#e8eef8'; ctx.font = 'bold 15px Georgia';
  ctx.fillText('Floor ' + (S.floor + 1) + '/12 · ' + w.spec.name, X + 10, 132);
  ctx.fillStyle = '#9fb4d8'; ctx.font = '12.5px Georgia';
  ctx.fillText('District: ' + w.districtOf(Math.floor(S.px), Math.floor(S.py)) + ' · ' + w.theme.name, X + 10, 150);
  ctx.fillStyle = '#ffe9b0'; ctx.font = 'bold 16px Georgia';
  ctx.fillText('⏱ ' + fmtTime(S.time) + '   👣 ' + S.steps + ' steps   ★ ' + S.score, X + 10, 174);
  // 3 tide
  panel(X, 192, W2, 54, 'THE TIDE');
  const tideFrac = Math.max(0, S.tide / (150 - S.floor * 6));
  bar(X + 10, 222, W2 - 20, tideFrac, S.tide < 30 ? '#e84c4c' : '#4c9ae8',
    'Floods this floor in ' + fmtTime(S.tide));
  // 4 vitals
  panel(X, 252, W2, 92, 'VITALS');
  ctx.font = '17px Georgia'; ctx.textAlign = 'left';
  for (let i = 0; i < S.maxHp; i++) {
    ctx.fillStyle = i < S.hp ? '#ff6b7a' : '#39435c';
    ctx.fillText('♥', X + 10 + i * 21, 288);
  }
  ctx.fillStyle = '#9fb4d8'; ctx.font = '12px Georgia';
  ctx.fillText(S.hp + '/' + S.maxHp + ' hearts', X + 122, 287);
  bar(X + 10, 298, W2 - 20, S.stamina / 100, '#7fd86a', 'Stamina (Shift = sprint)');
  bar(X + 10, 318, W2 - 20, S.oil / 100, '#ffb84c', 'Lantern oil ' + Math.round(S.oil) + '%');
  // 5 keys + inventory
  panel(X, 350, W2, 78, 'KEYS & PACK');
  ctx.font = '15px Georgia';
  for (let i = 0; i < w.spec.keys; i++) {
    ctx.fillStyle = i < S.keysGot ? '#ffd98a' : '#39435c';
    drawKeyIcon(X + 16 + i * 24, 388, i < S.keysGot);
  }
  ctx.fillStyle = '#e8eef8'; ctx.font = '12.5px Georgia';
  ctx.fillText('brass keys ' + S.keysGot + '/' + w.spec.keys + ' · 💎 ' + S.gems + ' tide-gems', X + 92, 393);
  ctx.fillStyle = '#9fb4d8';
  ctx.fillText('[1] oil ×' + S.inv.oil + '   [2] bandage ×' + S.inv.bandage + '   [3] decoy bell ×' + S.inv.decoy, X + 10, 418);
  // 6 objectives
  panel(X, 434, W2, 80, 'OBJECTIVES');
  const doorOpen = !w.door || w.grid[w.door[1] * w.W + w.door[0]] !== T.DOOR;
  const objs = [
    [S.keysGot >= w.spec.keys, 'Collect ' + w.spec.keys + ' brass keys (' + S.keysGot + '/' + w.spec.keys + ')'],
    [doorOpen, 'Unlock the brass exit door (Space)'],
    [false, 'Reach the glowing EXIT before the tide'],
  ];
  ctx.font = '12.5px Georgia';
  objs.forEach(([done, text], i) => {
    ctx.fillStyle = done ? '#7fd86a' : '#c8d4e8';
    ctx.fillText((done ? '☑ ' : '☐ ') + text, X + 10, 470 + i * 19);
  });
  // 7 minimap that fills as you go
  panel(X, 520, W2, 190, 'MAP — FILLS AS YOU WALK (M = BIG)');
  drawMinimap(X + 10, 548, W2 - 20, 152);
  // log strip across the bottom of the view
  ctx.fillStyle = 'rgba(8,10,16,.78)'; ctx.fillRect(0, 720 - 30, VIEW_W, 30);
  ctx.font = '13.5px Georgia'; ctx.textAlign = 'left';
  const latest = S.log[0];
  if (latest) { ctx.fillStyle = latest.color; ctx.fillText('› ' + latest.msg, 14, 720 - 10); }
  ctx.fillStyle = '#7d90b4'; ctx.textAlign = 'right';
  ctx.fillText('WASD move · Shift sprint · Space unlock · Click walk · 1/2/3 items · M map · P pause · R restart', VIEW_W - 12, 720 - 10);
  // compass arrow to exit once door is open / keys done
  if (S.keysGot >= w.spec.keys) {
    const ang = Math.atan2(w.exit[1] + 0.5 - S.py, w.exit[0] + 0.5 - S.px);
    const cx = 44, cy = 44;
    ctx.fillStyle = 'rgba(8,10,16,.7)'; ctx.beginPath(); ctx.arc(cx, cy, 27, 0, 7); ctx.fill();
    ctx.strokeStyle = '#c9a45c'; ctx.stroke();
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(ang);
    ctx.fillStyle = '#ffd98a'; ctx.beginPath();
    ctx.moveTo(17, 0); ctx.lineTo(-9, -8); ctx.lineTo(-4, 0); ctx.lineTo(-9, 8); ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#ffe9b0'; ctx.font = 'bold 10px Georgia'; ctx.textAlign = 'center';
    ctx.fillText('EXIT', cx, cy + 40);
  }
}
function drawMinimap(x, y, mw, mh) {
  const w = S.world;
  const s = Math.min(mw / w.W, mh / w.H);
  const ox = x + (mw - w.W * s) / 2, oy = y + (mh - w.H * s) / 2;
  ctx.fillStyle = '#0a0e16'; ctx.fillRect(x, y, mw, mh);
  for (let ty = 0; ty < w.H; ty++) for (let tx = 0; tx < w.W; tx++) {
    const i = ty * w.W + tx;
    if (!S.explored[i]) continue;
    const t = w.grid[i];
    ctx.fillStyle = t === T.WALL ? '#46587a' : t === T.EXIT ? '#ffd98a' : t === T.DOOR ? '#e8a34c'
      : t === T.TORCH ? '#ff9a3c' : '#2c3c58';
    ctx.fillRect(ox + tx * s, oy + ty * s, Math.ceil(s), Math.ceil(s));
  }
  for (const it of S.items) {
    if (it.taken || it.kind !== 'key' || !S.explored[it.y * w.W + it.x]) continue;
    ctx.fillStyle = '#ffe9b0'; ctx.beginPath();
    ctx.arc(ox + (it.x + 0.5) * s, oy + (it.y + 0.5) * s, 2.6, 0, 7); ctx.fill();
  }
  for (const wd of S.wardens) {
    if (!S.visible[Math.floor(wd.y) * w.W + Math.floor(wd.x)]) continue;
    ctx.fillStyle = '#ff5c5c'; ctx.beginPath();
    ctx.arc(ox + wd.x * s, oy + wd.y * s, 2.8, 0, 7); ctx.fill();
  }
  ctx.fillStyle = '#ffffff'; ctx.beginPath();
  ctx.arc(ox + S.px * s, oy + S.py * s, 3.4, 0, 7); ctx.fill();
  ctx.strokeStyle = '#ffd98a'; ctx.lineWidth = 1.6; ctx.stroke();
}
function drawBigMap() {
  const w = S.world;
  ctx.fillStyle = 'rgba(5,7,12,.88)'; ctx.fillRect(40, 40, VIEW_W - 80, 640);
  ctx.strokeStyle = '#c9a45c'; ctx.strokeRect(40.5, 40.5, VIEW_W - 81, 639);
  ctx.fillStyle = '#ffe9b0'; ctx.font = 'bold 20px Georgia'; ctx.textAlign = 'center';
  ctx.fillText('Floor ' + (S.floor + 1) + ' — ' + w.spec.name + ' (M to close)', VIEW_W / 2, 74);
  drawMinimap(70, 92, VIEW_W - 140, 560);
}

// ---------- screenshot staging: real game state, mid-action, per ?shot= ----------
function stageShot(n) {
  const setups = [
    { floor: 0, explore: 0.55, keys: 1, gems: 4, hp: 5, oil: 82, time: 96, steps: 212, score: 490, tide: 118 },
    { floor: 4, explore: 0.62, keys: 2, gems: 11, hp: 4, oil: 64, time: 486, steps: 1044, score: 2380, tide: 74 },
    { floor: 8, explore: 0.7, keys: 3, gems: 19, hp: 3, oil: 47, time: 912, steps: 1987, score: 4210, tide: 41 },
    { floor: 11, explore: 0.78, keys: 3, gems: 27, hp: 4, oil: 71, time: 1294, steps: 2811, score: 6640, tide: 63 },
  ];
  const cfg = setups[Math.min(n - 1, 3)];
  loadFloor(cfg.floor, false);
  const w = S.world;
  // Walk the player along a real BFS route toward the exit so the map fills honestly.
  if (w.door) w.grid[w.door[1] * w.W + w.door[0]] = T.FLOOR; // route through, restore below
  const route = pathTo(w.grid, w.W, w.H, 1, 1, w.exit[0], w.exit[1]);
  if (w.door) w.grid[w.door[1] * w.W + w.door[0]] = T.DOOR;
  let stopAt = route ? Math.floor(route.length * cfg.explore) : 0;
  if (route) { // prefer a stop near the vertical middle so the frame is full of maze
    let best = 1e9;
    for (let i = Math.floor(route.length * 0.3); i < route.length * 0.92; i++) {
      const score = Math.abs(i / route.length - cfg.explore) * 2 + Math.abs(route[i][1] - w.H / 2) / w.H;
      if (score < best) { best = score; stopAt = i; }
    }
  }
  if (route && route[stopAt]) { S.px = route[stopAt][0] + 0.5; S.py = route[stopAt][1] + 0.5; }
  // Reveal along the walked route plus side glances.
  if (route) for (let i = 0; i <= stopAt; i++) {
    const [x, y] = route[i];
    for (let dy = -5; dy <= 5; dy++) for (let dx = -5; dx <= 5; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < w.W && ny < w.H && Math.hypot(dx, dy) <= 4.8)
        S.explored[ny * w.W + nx] = 1;
    }
  }
  S.keysGot = cfg.keys; S.keysHeld = cfg.keys; S.gems = cfg.gems; S.hp = cfg.hp;
  S.oil = cfg.oil; S.time = cfg.time; S.steps = cfg.steps; S.score = cfg.score; S.tide = cfg.tide;
  S.stamina = 68; S.inv = { oil: 2, bandage: 1, decoy: 2 };
  let taken = 0;
  for (const it of S.items) if (it.kind === 'key' && taken < cfg.keys) { it.taken = true; taken++; }
  // Bring two wardens into frame, one already alerted.
  S.wardens.forEach((wd, i) => {
    if (route && i < 2) {
      const idx = Math.max(0, Math.min(route.length - 1, stopAt + (i === 0 ? 5 : -6)));
      wd.x = route[idx][0] + 0.5; wd.y = route[idx][1] + 0.5;
      if (i === 0) { wd.state = 'chase'; wd.alert = 4; }
    }
  });
  for (const wd of S.wardens) { // wardens have walked their patrol: their ground is mapped
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const nx = Math.floor(wd.x) + dx, ny = Math.floor(wd.y) + dy;
      if (nx >= 0 && ny >= 0 && nx < w.W && ny < w.H) S.explored[ny * w.W + nx] = 1;
    }
  }
  S.face = -0.5; S.bannerT = 0;
  log('Brass key ' + cfg.keys + '/' + w.spec.keys + ' — the door is close now.', '#ffd98a');
  if (cfg.keys >= w.spec.keys) log('All keys held. Follow the gold compass to EXIT.', '#ffe9b0');
  updateVisibility();
}

// ---------- boot ----------
if (SHOT) stageShot(parseInt(SHOT, 10) || 1);
else loadFloor(0, false);
let last = performance.now();
function frame(nowMs) {
  const dt = Math.min(0.05, (nowMs - last) / 1000);
  last = nowMs;
  if (!SHOT) step(dt);
  draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
