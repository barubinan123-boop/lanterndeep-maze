// LANTERNDEEP world generation: seeded mazes, named districts, keys, traps, wardens.
// Every floor is carved by a recursive backtracker over a cell lattice, then braided
// (a few walls knocked through) so the bell-wardens have more than one way to reach you.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const FLOORS = [
  { name: 'The Drowned Vestibule', cells: [15, 11], keys: 1, wardens: 1, torches: 6,  theme: 0 },
  { name: 'Salt Chapel',           cells: [17, 11], keys: 1, wardens: 1, torches: 6,  theme: 0 },
  { name: 'The Rope Gallery',      cells: [17, 13], keys: 2, wardens: 2, torches: 7,  theme: 1 },
  { name: 'Eel Market',            cells: [19, 13], keys: 2, wardens: 2, torches: 7,  theme: 1 },
  { name: 'The Amber Cistern',     cells: [19, 13], keys: 2, wardens: 3, torches: 8,  theme: 2 },
  { name: 'Widow’s Stair',         cells: [21, 13], keys: 2, wardens: 3, torches: 8,  theme: 2 },
  { name: 'The Bell Foundry',      cells: [21, 15], keys: 3, wardens: 3, torches: 9,  theme: 3 },
  { name: 'Moth Library',          cells: [23, 15], keys: 3, wardens: 4, torches: 9,  theme: 3 },
  { name: 'The Violet Sluice',     cells: [23, 15], keys: 3, wardens: 4, torches: 10, theme: 4 },
  { name: 'Choir of Pipes',        cells: [25, 15], keys: 3, wardens: 5, torches: 10, theme: 4 },
  { name: 'The Ninth Lock',        cells: [25, 17], keys: 3, wardens: 5, torches: 11, theme: 5 },
  { name: 'Lanterndeep Heart',     cells: [27, 17], keys: 3, wardens: 6, torches: 12, theme: 5 },
];

export const THEMES = [
  { wall: '#1b3542', wallHi: '#3a6b7a', wallLo: '#16303a', floor: '#2b4049', floorAlt: '#334b55', accent: '#57c8b4', glow: '#ffd98a', name: 'teal slate' },
  { wall: '#2c3829', wallHi: '#5a6e52', wallLo: '#232d22', floor: '#37422f', floorAlt: '#404e38', accent: '#a8c86a', glow: '#ffe9a3', name: 'moss brick' },
  { wall: '#46301f', wallHi: '#7d5940', wallLo: '#38261c', floor: '#48362a', floorAlt: '#543f31', accent: '#e8a34c', glow: '#ffc46b', name: 'amber stone' },
  { wall: '#372a40', wallHi: '#67537a', wallLo: '#2c2233', floor: '#3d3349', floorAlt: '#483d57', accent: '#c39be0', glow: '#ffd98a', name: 'violet ashlar' },
  { wall: '#26334c', wallHi: '#4a5d87', wallLo: '#1e2739', floor: '#33415c', floorAlt: '#3c4c6c', accent: '#7fb2e8', glow: '#ffe2a8', name: 'indigo block' },
  { wall: '#472227', wallHi: '#83444a', wallLo: '#381d20', floor: '#4a2e33', floorAlt: '#57373d', accent: '#e87f7f', glow: '#ffcf87', name: 'oxblood marble' },
];

const DISTRICTS = [
  'North Arcade', 'The Sump', 'Candle Row', 'The Grate', 'Pilgrim’s Corner',
  'The Long Drip', 'Hook Alley', 'The Still Pool', 'Ropewalk', 'The Niche of Coins',
  'Salt Steps', 'The Listening Wall',
];

export const T = { WALL: 0, FLOOR: 1, DOOR: 2, EXIT: 3, SPIKE: 4, FLOOD: 5, BELL: 6, TORCH: 7 };

export function buildFloor(floorIndex, seed) {
  const spec = FLOORS[floorIndex];
  const rnd = mulberry32(seed * 7919 + floorIndex * 104729 + 17);
  const [cw, ch] = spec.cells;
  const W = cw * 2 + 1, H = ch * 2 + 1;
  const grid = new Uint8Array(W * H); // all WALL
  const at = (x, y) => y * W + x;
  // Recursive backtracker over cells.
  const seen = new Uint8Array(cw * ch);
  const stack = [[0, 0]];
  seen[0] = 1;
  grid[at(1, 1)] = T.FLOOR;
  while (stack.length) {
    const [cx, cy] = stack[stack.length - 1];
    const opts = [];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx, ny = cy + dy;
      if (nx >= 0 && ny >= 0 && nx < cw && ny < ch && !seen[ny * cw + nx]) opts.push([nx, ny, dx, dy]);
    }
    if (!opts.length) { stack.pop(); continue; }
    const [nx, ny, dx, dy] = opts[(rnd() * opts.length) | 0];
    seen[ny * cw + nx] = 1;
    grid[at(cx * 2 + 1 + dx, cy * 2 + 1 + dy)] = T.FLOOR;
    grid[at(nx * 2 + 1, ny * 2 + 1)] = T.FLOOR;
    stack.push([nx, ny]);
  }
  // Braid: knock through ~7% of interior walls that separate two floors (loops for chases).
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    if (grid[at(x, y)] !== T.WALL) continue;
    const horiz = grid[at(x - 1, y)] === T.FLOOR && grid[at(x + 1, y)] === T.FLOOR;
    const vert = grid[at(x, y - 1)] === T.FLOOR && grid[at(x, y + 1)] === T.FLOOR;
    if ((horiz || vert) && rnd() < 0.07) grid[at(x, y)] = T.FLOOR;
  }
  const floors = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (grid[at(x, y)] === T.FLOOR) floors.push([x, y]);
  const dist = bfs(grid, W, H, 1, 1);
  const far = floors.filter(([x, y]) => dist[at(x, y)] > 10)
    .sort((a, b) => dist[at(b[0], b[1])] - dist[at(a[0], a[1])]);
  const used = new Set(['1,1']);
  const pick = (list) => {
    for (const [x, y] of list) {
      const k = x + ',' + y;
      if (!used.has(k)) { used.add(k); return [x, y]; }
    }
    return [1, 1];
  };
  const spread = (list, n, minGap) => {
    const out = [];
    const shuffled = list.slice();
    for (let i = shuffled.length - 1; i > 0; i--) { const j = (rnd() * (i + 1)) | 0; [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]; }
    for (const [x, y] of shuffled) {
      if (out.length >= n) break;
      if (used.has(x + ',' + y)) continue;
      if (out.some(([ox, oy]) => Math.abs(ox - x) + Math.abs(oy - y) < minGap)) continue;
      used.add(x + ',' + y); out.push([x, y]);
    }
    return out;
  };
  // Exit at the far end, behind a locked brass door one step before it.
  const exit = pick(far);
  grid[at(exit[0], exit[1])] = T.EXIT;
  let door = null;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const x = exit[0] + dx, y = exit[1] + dy;
    if (grid[at(x, y)] === T.FLOOR && !(x === 1 && y === 1)) { door = [x, y]; break; }
  }
  if (door) { grid[at(door[0], door[1])] = T.DOOR; used.add(door[0] + ',' + door[1]); }
  const midFar = floors.filter(([x, y]) => dist[at(x, y)] >= 8);
  const keys = spread(midFar, spec.keys, 7);
  const gems = spread(midFar, 6 + floorIndex, 4);
  const oils = spread(midFar, 3, 6);
  const bandages = spread(midFar, 2, 8);
  const decoys = spread(midFar, 2, 8);
  const wardenSpawns = spread(far.slice(0, 60), spec.wardens, 9);
  // Torches hug walls; traps sit on open floor away from the start.
  const torchSpots = floors.filter(([x, y]) =>
    dist[at(x, y)] > 4 && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => grid[at(x + dx, y + dy)] === T.WALL));
  const torches = spread(torchSpots, spec.torches, 5);
  for (const [x, y] of torches) grid[at(x, y)] = T.TORCH;
  const trapSpots = floors.filter(([x, y]) => dist[at(x, y)] > 7 && grid[at(x, y)] === T.FLOOR);
  const spikes = spread(trapSpots, 3 + floorIndex, 5);
  for (const [x, y] of spikes) grid[at(x, y)] = T.SPIKE;
  const floods = spread(trapSpots.filter(([x, y]) => grid[at(x, y)] === T.FLOOR), 4 + floorIndex, 4);
  for (const [x, y] of floods) grid[at(x, y)] = T.FLOOD;
  const bells = spread(trapSpots.filter(([x, y]) => grid[at(x, y)] === T.FLOOR), 2 + (floorIndex >> 2), 9);
  for (const [x, y] of bells) grid[at(x, y)] = T.BELL;
  // Districts: 3x3 named zones so the HUD can say where you are.
  const districtOf = (x, y) => {
    const zx = Math.min(2, (x / W * 3) | 0), zy = Math.min(2, (y / H * 3) | 0);
    return DISTRICTS[(zy * 3 + zx + floorIndex) % DISTRICTS.length];
  };
  return {
    spec, W, H, grid, exit, door, keys, gems, oils, bandages, decoys,
    torches, wardenSpawns, districtOf, start: [1, 1], theme: THEMES[spec.theme],
    tileCount: W * H,
  };
}

export function bfs(grid, W, H, sx, sy, passable) {
  const dist = new Int32Array(W * H).fill(-1);
  const q = [sy * W + sx];
  dist[sy * W + sx] = 0;
  const ok = passable || ((t) => t !== T.WALL);
  for (let i = 0; i < q.length; i++) {
    const cur = q[i], x = cur % W, y = (cur / W) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const ni = ny * W + nx;
      if (dist[ni] !== -1 || !ok(grid[ni])) continue;
      dist[ni] = dist[cur] + 1;
      q.push(ni);
    }
  }
  return dist;
}

export function pathTo(grid, W, H, sx, sy, tx, ty) {
  const prev = new Int32Array(W * H).fill(-2);
  const q = [sy * W + sx];
  prev[sy * W + sx] = -1;
  for (let i = 0; i < q.length; i++) {
    const cur = q[i], x = cur % W, y = (cur / W) | 0;
    if (x === tx && y === ty) break;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const ni = ny * W + nx;
      if (prev[ni] !== -2 || grid[ni] === T.WALL || grid[ni] === T.DOOR) continue;
      prev[ni] = cur;
      q.push(ni);
    }
  }
  const ti = ty * W + tx;
  if (prev[ti] === -2) return null;
  const path = [];
  for (let cur = ti; cur !== -1; cur = prev[cur]) path.push([cur % W, (cur / W) | 0]);
  return path.reverse();
}
