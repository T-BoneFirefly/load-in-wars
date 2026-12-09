// Load-In Wars — shared game core (deterministic arena + physics).
// Runs in the browser; also loadable in Node for testing.
(function (root) {
  'use strict';

  const W = 2200, H = 900, PIT = H - 30, FLOOR = 760;
  const G = 0.2, R = 7;
  const MAX_FUEL = 150, JUMP_COST = 15, TAPES_PER_TURN = 3, TAPE_LEN = 380;
  const CASE_W = 40, CASE_H = 26, BUILD_RANGE = 160;
  // Terrain material types (all solid; type only changes how it's drawn)
  const T = { CONCRETE: 1, STEEL: 2, CASE: 3, DECK: 4, LED: 5, SEAT: 6, SPEAKER: 7,
              DIRT: 8, CAR: 9, TIRE: 10, MAT: 11, BEAM: 12, BOARD: 13 };
  // Arenas. 'loadin' is the original concert load-in; the others unlock through Crew Credits.
  const MAPS = {
    loadin:      { name: 'Load-In' },
    monster_jam: { name: 'Monster Jam', unlock: 'Monster Jam' },
    gymnastics:  { name: 'Gymnastics', unlock: 'Gymnastics' }
  };

  const TEAM_COLORS = ['#e74c3c', '#3498db', '#2ecc71', '#f1c40f', '#9b59b6', '#e67e22', '#1abc9c', '#ff6fb5'];
  const TEAM_NAMES = ['Red', 'Blue', 'Green', 'Gold', 'Purple', 'Orange', 'Teal', 'Pink'];

  const WEAPONS = {
    tshirt:   { name: 'T-Shirt Cannon', icon: '👕', ammo: -1, r: 28, dmg: 40, windMul: 1, kind: 'proj', desc: 'Standard shot. Wind affects it.' },
    pyro:     { name: 'Pyro Mortar',    icon: '🎆', ammo: 2,  r: 18, dmg: 20, windMul: 1, kind: 'proj', sparks: true, desc: 'Bursts into 5 sparks on impact.' },
    zamboni:  { name: 'Zamboni',        icon: '🚜', ammo: 1,  r: 24, dmg: 20, kind: 'crawl', desc: 'Drives along the ground in the direction you aim, plowing crew out of its way. Blows up when it hits a wall.' },
    gaff:     { name: 'Gaff Tape',      icon: '🩹', ammo: 2,  r: 30, dmg: 10, windMul: 0.6, kind: 'proj', sticky: true, desc: 'Sticky roll. Anyone near the hit is taped down and cannot move on their next turn.' },
    truss:    { name: 'Truss Drop',     icon: '🏗️', ammo: 1,  r: 42, dmg: 50, windMul: 0, kind: 'drop', desc: 'Click a spot on the map. A truss falls from the rigging.' },
    feedback: { name: 'Feedback Blast', icon: '🔊', ammo: 2,  r: 70, dmg: 25, kind: 'self', desc: 'Shockwave around you. Big knockback, no terrain damage.' }
  };
  const SPARK = { r: 14, dmg: 15 };
  const SPARKS = [[-3, -4], [-1.5, -5], [0, -5.5], [1.5, -5], [3, -4]];
  // Integer sample points on the worm's body circle (radius 7).
  const BODY = [[7, 0], [6, 3], [5, 5], [3, 6], [0, 7], [-3, 6], [-5, 5], [-6, 3], [-7, 0], [-6, -3], [-5, -5], [-3, -6], [0, -7], [3, -6], [5, -5], [6, -3]];

  function rng(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------- Terrain primitives ----------
  function solid(m, x, y) {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || x >= W || y < 0 || y >= H) return false;
    return m[y * W + x] !== 0;
  }
  function addRect(m, x, y, w, h, type) {
    const x0 = Math.max(0, Math.round(x)), y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(W, Math.round(x + w)), y1 = Math.min(PIT, Math.round(y + h));
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) m[yy * W + xx] = type;
  }
  function clearRect(m, x, y, w, h) {
    const x0 = Math.max(0, Math.round(x)), y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(W, Math.round(x + w)), y1 = Math.min(H, Math.round(y + h));
    for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) m[yy * W + xx] = 0;
  }
  function cutCircle(m, cx, cy, r) {
    const r2 = r * r;
    for (let y = Math.max(0, cy - r); y <= Math.min(H - 1, cy + r); y++) {
      for (let x = Math.max(0, cx - r); x <= Math.min(W - 1, cx + r); x++) {
        const dx = x - cx, dy = y - cy;
        if (dx * dx + dy * dy <= r2) m[y * W + x] = 0;
      }
    }
  }
  function markDirty(st, x0, y0, x1, y1) {
    const r = st.dirtyR;
    st.dirtyR = r ? [Math.min(r[0], x0), Math.min(r[1], y0), Math.max(r[2], x1), Math.max(r[3], y1)] : [x0, y0, x1, y1];
  }
  function applyOp(m, op) {
    if (op.c) cutCircle(m, op.c[0], op.c[1], op.c[2]);
    else if (op.a) addRect(m, op.a[0], op.a[1], op.a[2], op.a[3], T.CASE);
  }

  // ---------- Arena generation ----------
  // House (seating bowl) on one side, a pit in front of the stage, the stage with
  // flown truss / PA / video wall, and backstage with a ramp and loading dock.
  function genArena(seed) {
    const rnd = rng(seed >>> 0), ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
    const m = new Uint8Array(W * H);
    const L = {};

    // Arena floor (thick concrete down to the pit)
    addRect(m, 0, FLOOR, W, PIT - FLOOR, T.CONCRETE);

    // Seating bowl (house side, stepped tiers — need to jump to climb)
    const tiers = ri(8, 11), tierW = 34, rise = 30;
    L.bowlW = tiers * tierW;
    for (let i = 0; i < tiers; i++) {
      const top = FLOOR - (tiers - i) * rise;
      addRect(m, i * tierW, top, tierW, FLOOR - top, T.CONCRETE);
      addRect(m, i * tierW, top, tierW, 5, T.SEAT);
    }
    // Vomitory tunnel through the bowl
    const vomY = FLOOR - ri(60, 120);
    clearRect(m, tierW * 2, vomY - 34, L.bowlW - tierW * 2 + 2, 34);

    // Stage
    const backW = 380;
    L.stageW = ri(560, 700);
    L.stageX = W - backW - L.stageW + ri(0, 60);
    const deckH = ri(100, 128);
    L.deckY = FLOOR - deckH;
    addRect(m, L.stageX, L.deckY, L.stageW, 16, T.DECK);
    for (let x = L.stageX; x <= L.stageX + L.stageW - 8; x += 70) addRect(m, x, L.deckY + 16, 8, deckH - 16, T.STEEL);
    addRect(m, L.stageX + L.stageW - 8, L.deckY + 16, 8, deckH - 16, T.STEEL);
    // Drum riser
    L.riserW = ri(130, 190);
    L.riserX = L.stageX + Math.floor(L.stageW * 0.45) + ri(0, 60);
    addRect(m, L.riserX, L.deckY - 26, L.riserW, 26, T.DECK);
    // Backstage ramp down to the floor (walkable)
    const rampL = Math.floor(deckH * 2.2), rampX = L.stageX + L.stageW;
    for (let i = 0; i < rampL; i++) {
      const h = Math.round(deckH * (1 - i / rampL));
      if (h > 0) addRect(m, rampX + i, FLOOR - h, 1, h, T.DECK);
    }
    // Flown top truss (with overhang toward the house)
    L.trussY = L.deckY - ri(300, 340);
    L.trussX = L.stageX - 110; L.trussW = L.stageW + 130;
    addRect(m, L.trussX, L.trussY, L.trussW, 14, T.STEEL);
    // Line array hanging off the downstage end of the truss
    L.laX = L.stageX - 95;
    addRect(m, L.laX + 15, L.trussY + 14, 3, 18, T.STEEL);
    for (let k = 0; k < 7; k++) addRect(m, L.laX + Math.round(k * k * 0.35), L.trussY + 32 + k * 16, 34, 14, T.SPEAKER);
    // Video wall hung upstage (clear underneath so crew can walk under)
    L.wallX = L.stageX + L.stageW - 70;
    addRect(m, L.wallX, L.trussY + 14, 14, (L.deckY - 64) - (L.trussY + 14), T.LED);

    // The Pit (opening in the floor in front of the stage) + barricade
    L.pitW = ri(84, 120);
    L.pitX = L.stageX - 14 - L.pitW;
    clearRect(m, L.pitX, FLOOR, L.pitW, H - FLOOR);
    addRect(m, L.pitX - 10, FLOOR - 36, 8, 36, T.STEEL);

    // FOH mix riser out in the house
    const houseL = L.bowlW + 60, houseR = L.pitX - 220;
    L.fohX = ri(houseL + 120, Math.max(houseL + 121, houseR - 160));
    addRect(m, L.fohX, FLOOR - 34, 150, 34, T.DECK);
    addRect(m, L.fohX + 40, FLOOR - 48, 70, 14, T.SPEAKER);

    // Flown lighting trusses over the house
    L.flown = [];
    const nFlown = ri(2, 3);
    for (let i = 0; i < nFlown; i++) {
      const span = (houseR + 120 - houseL) / nFlown;
      const fx = Math.round(houseL + i * span + rnd() * Math.max(10, span - 240)), fy = FLOOR - ri(300, 420);
      addRect(m, fx, fy, 220, 10, T.STEEL);
      L.flown.push([fx, fy, 220]);
    }

    // Road cases on the house floor and stacked backstage
    for (let i = 0; i < ri(2, 3); i++) {
      const x = ri(houseL, houseR);
      if (x + CASE_W > L.fohX - 10 && x < L.fohX + 160) continue;
      addRect(m, x, FLOOR - CASE_H, CASE_W, CASE_H, T.CASE);
    }
    const backL = rampX + rampL + 10, dockX = W - 110;
    for (let x = backL; x + CASE_W < dockX - 10; x += CASE_W + ri(6, 40)) {
      const n = ri(0, 3);
      for (let k = 0; k < n; k++) addRect(m, x, FLOOR - CASE_H * (k + 1), CASE_W, CASE_H, T.CASE);
    }
    // Loading dock
    addRect(m, dockX, FLOOR - 56, W - dockX, 56, T.CONCRETE);
    L.dockX = dockX;

    clearRect(m, 0, PIT, W, H - PIT);

    // Mirror half the time (stage on the left)
    L.mirror = rnd() < 0.5;
    if (L.mirror) {
      for (let y = 0; y < H; y++) {
        const o = y * W;
        for (let x = 0; x < W / 2; x++) { const t = m[o + x]; m[o + x] = m[o + W - 1 - x]; m[o + W - 1 - x] = t; }
      }
      const fx = (x, w) => W - x - w;
      L.stageX = fx(L.stageX, L.stageW); L.riserX = fx(L.riserX, L.riserW);
      L.trussX = fx(L.trussX, L.trussW); L.laX = fx(L.laX, 34); L.wallX = fx(L.wallX, 14);
      L.pitX = fx(L.pitX, L.pitW); L.fohX = fx(L.fohX, 150); L.dockX = W - L.dockX;
      L.flown = L.flown.map(f => [fx(f[0], f[2]), f[1], f[2]]);
    }
    L.house = L.mirror ? [L.pitX + L.pitW, W] : [0, L.pitX];
    return { m, layout: L };
  }

  // ---------- Extra arenas (Monster Jam, Gymnastics) ----------
  // Both are built left-to-right, then mirrored half the time like the original arena.
  function fillCircle(m, cx, cy, r, type) {
    for (let y = Math.max(0, cy - r); y <= Math.min(PIT - 1, cy + r); y++)
      for (let x = Math.max(0, cx - r); x <= Math.min(W - 1, cx + r); x++)
        if ((x - cx) * (x - cx) + (y - cy) * (y - cy) <= r * r) m[y * W + x] = type;
  }
  // Seating at both ends: stepped tiers (jump to climb), like the original bowl.
  function addStands(m, L, ri, lo, hi) {
    const tierW = 34, rise = 30, nl = ri(lo, hi), nr = ri(lo, hi);
    for (let i = 0; i < nl; i++) {
      const top = FLOOR - (nl - i) * rise;
      addRect(m, i * tierW, top, tierW, FLOOR - top, T.CONCRETE); addRect(m, i * tierW, top, tierW, 5, T.SEAT);
    }
    for (let i = 0; i < nr; i++) {
      const top = FLOOR - (nr - i) * rise, x = W - (i + 1) * tierW;
      addRect(m, x, top, tierW, FLOOR - top, T.CONCRETE); addRect(m, x, top, tierW, 5, T.SEAT);
    }
    L.standL = nl * tierW; L.standR = W - nr * tierW;
  }
  // Centerhung board: steel frame on two cables, with an LED screen face. Reachable by tape from the floor.
  function addBoard(m, L) {
    const bw = 240, bh = 116, bx = (W - bw) / 2, by = 300;
    addRect(m, bx + 28, 0, 3, by, T.STEEL); addRect(m, bx + bw - 31, 0, 3, by, T.STEEL);
    addRect(m, bx, by, bw, bh, T.STEEL);
    addRect(m, bx + 6, by + 8, bw - 12, bh - 16, T.BOARD);
    L.board = { x: bx, y: by, w: bw, h: bh, sx: bx + 6, sy: by + 8, sw: bw - 12, sh: bh - 16 };
  }
  function mirrorArena(m, L) {
    for (let y = 0; y < H; y++) {
      const o = y * W;
      for (let x = 0; x < W / 2; x++) { const t = m[o + x]; m[o + x] = m[o + W - 1 - x]; m[o + W - 1 - x] = t; }
    }
    L.pitX = W - L.pitX - L.pitW;
    const sl = L.standL; L.standL = W - L.standR; L.standR = W - sl;
    L.labels = L.labels.map(l => [W - l[0], l[1], l[2]]);
    const b = L.board; b.x = W - b.x - b.w; b.sx = W - b.sx - b.sw;
  }
  function genMonsterJam(seed) {
    const rnd = rng((seed ^ 0x4d4a4d4a) >>> 0), ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
    const m = new Uint8Array(W * H), L = { map: 'monster_jam', labels: [] };
    addRect(m, 0, FLOOR, W, PIT - FLOOR, T.DIRT);
    addStands(m, L, ri, 5, 7);
    // Mud pit in one of the outer thirds
    L.pitW = ri(90, 120);
    L.pitX = ri(L.standL + 380, L.standL + 560);
    const surf = new Int16Array(W).fill(FLOOR);
    const blocked = x => x > L.pitX - 60 && x < L.pitX + L.pitW + 60;
    // Dirt jumps (smooth humps; walkable slopes)
    let cx = L.standL + 70;
    while (cx < L.standR - 220) {
      const wj = ri(150, 240), hj = ri(50, 125);
      let clear = true;
      for (let x = cx; x < cx + wj; x += 4) if (blocked(x) || Math.abs(x - W / 2) < 50) { clear = false; break; }
      if (clear) {
        for (let i = 0; i < wj; i++) {
          const h = Math.round(hj * Math.pow(Math.sin(Math.PI * i / wj), 0.9));
          if (h > 0) { addRect(m, cx + i, FLOOR - h, 1, h, T.DIRT); surf[cx + i] = FLOOR - h; }
        }
        cx += wj + ri(70, 170);
      } else cx += 40;
    }
    const flat = (x, w) => { for (let k = x - 6; k < x + w + 6; k++) if (k < L.standL + 10 || k >= L.standR - 10 || surf[k] !== FLOOR || blocked(k)) return false; return true; };
    // Parked monster truck (tires + body = big cover)
    for (let tries = 0; tries < 60; tries++) {
      const tx = ri(L.standL + 20, L.standR - 140);
      if (!flat(tx, 120)) continue;
      fillCircle(m, tx + 22, FLOOR - 21, 21, T.TIRE); fillCircle(m, tx + 98, FLOOR - 21, 21, T.TIRE);
      addRect(m, tx + 4, FLOOR - 64, 112, 24, T.CAR); addRect(m, tx + 58, FLOOR - 84, 42, 20, T.CAR);
      for (let k = tx - 6; k < tx + 126; k++) surf[k] = FLOOR - 1;
      L.truck = [tx, FLOOR - 84];
      break;
    }
    // Junk car stacks
    let stacks = ri(2, 3);
    for (let tries = 0; tries < 120 && stacks > 0; tries++) {
      const x = ri(L.standL + 20, L.standR - 90);
      if (!flat(x, 70)) continue;
      const n = ri(1, 3);
      for (let k = 0; k < n; k++) addRect(m, x + ((k % 2) ? 4 : 0), FLOOR - 20 * (k + 1), 64, 20, T.CAR);
      for (let k = x - 6; k < x + 76; k++) surf[k] = FLOOR - 1;
      stacks--;
    }
    clearRect(m, L.pitX, FLOOR - 1, L.pitW, H - FLOOR + 1);
    addBoard(m, L);
    clearRect(m, 0, PIT, W, H - PIT);
    L.mirror = rnd() < 0.5;
    if (L.mirror) mirrorArena(m, L);
    return { m, layout: L };
  }
  function genGymnastics(seed) {
    const rnd = rng((seed ^ 0x67796d21) >>> 0), ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
    const m = new Uint8Array(W * H), L = { map: 'gymnastics', labels: [] };
    addRect(m, 0, FLOOR, W, PIT - FLOOR, T.CONCRETE);
    addStands(m, L, ri, 4, 6);
    const parts = [
      { k: 'floor', w: ri(300, 380) }, { k: 'bars', w: 150 }, { k: 'beam', w: ri(200, 240) },
      { k: 'vault', w: ri(320, 370) }, { k: 'pommel', w: 130 }, { k: 'podium', w: 170 }, { k: 'foam', w: ri(110, 140) }
    ];
    for (let i = parts.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = parts[i]; parts[i] = parts[j]; parts[j] = t; }
    const used = parts.reduce((a, p) => a + p.w, 0), room = (L.standR - L.standL - 80) - used;
    let x = L.standL + 40 + Math.floor(rnd() * Math.max(1, room / 8));
    let left = room - (x - L.standL - 40);
    parts.forEach((p, i) => {
      const w = p.w;
      if (p.k === 'floor') {                       // spring floor
        addRect(m, x, FLOOR - 8, w, 8, T.MAT); L.labels.push([x + w / 2, 0, 'FLOOR']);
      } else if (p.k === 'bars') {                 // uneven bars: low + high bar on posts
        addRect(m, x + 6, FLOOR - 150, 4, 150, T.STEEL); addRect(m, x + 68, FLOOR - 150, 4, 150, T.STEEL);
        addRect(m, x + 6, FLOOR - 152, 66, 4, T.STEEL);
        addRect(m, x + 80, FLOOR - 235, 4, 235, T.STEEL); addRect(m, x + 142, FLOOR - 235, 4, 235, T.STEEL);
        addRect(m, x + 80, FLOOR - 237, 66, 4, T.STEEL);
        L.labels.push([x + w / 2, 0, 'BARS']);
      } else if (p.k === 'beam') {                 // balance beam
        addRect(m, x + 20, FLOOR - 95, w - 40, 8, T.BEAM);
        addRect(m, x + 40, FLOOR - 87, 6, 87, T.STEEL); addRect(m, x + w - 46, FLOOR - 87, 6, 87, T.STEEL);
        addRect(m, x + 28, FLOOR - 4, 30, 4, T.STEEL); addRect(m, x + w - 58, FLOOR - 4, 30, 4, T.STEEL);
        L.labels.push([x + w / 2, 0, 'BEAM']);
      } else if (p.k === 'vault') {                // runway, springboard, table
        addRect(m, x, FLOOR - 3, w - 70, 3, T.MAT);
        for (let i = 0; i < 30; i++) addRect(m, x + w - 100 + i, FLOOR - 3 - Math.round(i / 3), 1, 3 + Math.round(i / 3), T.DECK);
        addRect(m, x + w - 38, FLOOR - 80, 10, 80, T.STEEL);
        addRect(m, x + w - 58, FLOOR - 94, 50, 14, T.MAT);
        L.labels.push([x + w / 2, 0, 'VAULT']);
      } else if (p.k === 'pommel') {               // pommel horse
        addRect(m, x + 25, FLOOR - 62, 80, 22, T.MAT);
        addRect(m, x + 35, FLOOR - 40, 6, 40, T.STEEL); addRect(m, x + 89, FLOOR - 40, 6, 40, T.STEEL);
        addRect(m, x + 48, FLOOR - 70, 4, 8, T.STEEL); addRect(m, x + 78, FLOOR - 70, 4, 8, T.STEEL);
        L.labels.push([x + w / 2, 0, 'POMMEL']);
      } else if (p.k === 'podium') {               // 2 - 1 - 3
        addRect(m, x, FLOOR - 40, 55, 40, T.DECK); addRect(m, x + 57, FLOOR - 62, 56, 62, T.DECK);
        addRect(m, x + 115, FLOOR - 28, 55, 28, T.DECK);
        L.labels.push([x + w / 2, 0, 'PODIUM']);
      } else if (p.k === 'foam') {                 // foam pit (the knockout pit) with padded lips
        L.pitX = x + 8; L.pitW = w - 16;
        clearRect(m, L.pitX, FLOOR, L.pitW, H - FLOOR);
        addRect(m, x, FLOOR - 14, 8, 14, T.MAT); addRect(m, x + w - 8, FLOOR - 14, 8, 14, T.MAT);
      }
      const gap = i < parts.length - 1 ? Math.floor(rnd() * Math.max(1, left / (parts.length - 1 - i)) * 1.6) : 0;
      const g = Math.min(Math.max(0, left), gap);
      left -= g; x += w + 20 + g;
    });
    addBoard(m, L);
    clearRect(m, 0, PIT, W, H - PIT);
    L.mirror = rnd() < 0.5;
    if (L.mirror) mirrorArena(m, L);
    return { m, layout: L };
  }
  function genMap(seed, map) {
    if (map === 'monster_jam') return genMonsterJam(seed);
    if (map === 'gymnastics') return genGymnastics(seed);
    const g = genArena(seed); g.layout.map = 'loadin'; return g;
  }

  // ---------- Worms ----------
  function bodyHits(m, x, y) {
    const xr = Math.round(x), yr = Math.round(y);
    for (let k = 0; k < BODY.length; k++) if (solid(m, xr + BODY[k][0], yr + BODY[k][1])) return true;
    return false;
  }
  function grounded(m, w) { return bodyHits(m, w.x, w.y + 1.5); }

  function initWorms(seed, m, roster) {
    const rnd = rng((seed ^ 0x5bd1e995) >>> 0);
    const spots = [];
    for (let x = 24; x < W - 24; x += 6) {
      for (let y = 40; y < PIT - 2; y++) {
        const t = m[y * W + x];
        if (t && !m[(y - 1) * W + x] && t !== T.STEEL && t !== T.LED && t !== T.SPEAKER && t !== T.BOARD) {
          const wy = y - R - 1;
          if (!bodyHits(m, x, wy) && !bodyHits(m, x, wy - 12)) spots.push([x, wy]);
        }
      }
    }
    for (let i = spots.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = spots[i]; spots[i] = spots[j]; spots[j] = t; }
    const chosen = [];
    for (const minD of [260, 160, 80, 0]) {
      for (const s of spots) {
        if (chosen.length >= roster.length) break;
        if (chosen.every(c => Math.hypot(c[0] - s[0], c[1] - s[1]) >= minD)) chosen.push(s);
      }
    }
    return roster.map((p, i) => {
      const s = chosen[i] || [W / 2, 40];
      return { id: p.id, name: p.name, team: p.team, x: s[0], y: s[1], vx: 0, vy: 0, hp: p.hp, maxHp: p.hp,
               alive: true, air: false, face: s[0] < W / 2 ? 1 : -1, taped: false, rope: null };
    });
  }

  function newState(seed, roster, map) {
    const g = genMap(seed, map);
    return { seed, m: g.m, layout: g.layout, worms: initWorms(seed, g.m, roster), proj: [], fx: [], ops: [], wind: 0, dirty: true, dirtyR: null };
  }

  function windFor(seed, idx) {
    const r = rng(((seed >>> 0) + idx * 7919) >>> 0)();
    return Math.round((r - 0.5) * 80) / 1000; // -0.04 .. 0.04
  }

  function damage(st, w, amt) {
    if (!w.alive || amt <= 0) return;
    w.hp = Math.max(0, w.hp - amt);
    st.fx.push({ k: 'num', x: w.x, y: w.y - 18, txt: '-' + amt, t: 0 });
    if (w.hp <= 0) { w.alive = false; w.rope = null; st.fx.push({ k: 'boom', x: w.x, y: w.y, r: 14, t: 0 }); }
  }
  function killPit(st, w) {
    w.alive = false; w.hp = 0; w.pit = true; w.rope = null;
    st.fx.push({ k: 'splash', x: w.x, y: PIT, t: 0 });
  }

  function walkStep(st, w, dir) {
    if (!w.alive || w.air) return false;
    w.face = dir;
    const nx = w.x + dir;
    if (nx < 2 || nx > W - 2) return false;
    for (let up = 0; up <= 5; up++) {
      if (!bodyHits(st.m, nx, w.y - up)) {
        w.x = nx; w.y -= up;
        for (let d = 0; d < 6 && !grounded(st.m, w); d++) w.y += 1;
        if (!grounded(st.m, w)) { w.air = true; w.vx = 0; w.vy = 0; }
        return true;
      }
    }
    return false;
  }

  function tickWorms(st) {
    let moving = false;
    for (const w of st.worms) {
      if (!w.alive || w.rope) continue;
      if (!w.air) {
        if (grounded(st.m, w)) continue;
        w.air = true; w.vx = 0; w.vy = 0;
      }
      moving = true;
      w.vy = Math.min(12, w.vy + G);
      w.vx = Math.max(-10, Math.min(10, w.vx));
      const steps = Math.ceil(Math.max(Math.abs(w.vx), Math.abs(w.vy))) || 1;
      const sx = w.vx / steps, sy = w.vy / steps;
      for (let i = 0; i < steps; i++) {
        if (sx !== 0) { if (bodyHits(st.m, w.x + sx, w.y)) w.vx = 0; else w.x += sx; }
        if (bodyHits(st.m, w.x, w.y + sy)) {
          if (sy > 0) {
            const impact = w.vy;
            w.air = false; w.vx = 0; w.vy = 0;
            if (impact > 7) damage(st, w, Math.round((impact - 7) * 4));
          } else w.vy = 0;
          break;
        }
        w.y += sy;
      }
      if (w.y > PIT) killPit(st, w);
    }
    return moving;
  }

  // ---------- Tape Measure (swing) ----------
  function tapeCast(st, w, angle) {
    const a = angle * Math.PI / 180, ca = Math.cos(a), sa = -Math.sin(a);
    for (let d = R + 2; d <= TAPE_LEN; d += 2) {
      const x = w.x + ca * d, y = w.y + sa * d;
      if (solid(st.m, x, y)) return { x: Math.round(x), y: Math.round(y), d };
    }
    return null;
  }
  function ropeStep(st, w, code) {
    const r = w.rope;
    if (code & 16) r.len = Math.max(18, r.len - 2.5);
    if (code & 32) r.len = Math.min(TAPE_LEN, r.len + 2.5);
    w.vy += G;
    const d = (code & 2 ? 1 : 0) - (code & 1 ? 1 : 0);
    if (d) { w.vx += d * 0.1; w.face = d; }
    const sp = Math.sqrt(w.vx * w.vx + w.vy * w.vy);
    if (sp > 9) { w.vx *= 9 / sp; w.vy *= 9 / sp; }
    const n = Math.ceil(Math.max(Math.abs(w.vx), Math.abs(w.vy))) || 1;
    for (let i = 0; i < n; i++) {
      let nx = w.x + w.vx / n, ny = w.y + w.vy / n;
      const dx = nx - r.ax, dy = ny - r.ay, dist = Math.sqrt(dx * dx + dy * dy);
      if (dist > r.len) { nx = r.ax + dx / dist * r.len; ny = r.ay + dy / dist * r.len; }
      if (bodyHits(st.m, nx, ny)) { w.vx *= -0.3; w.vy *= -0.3; break; }
      w.x = nx; w.y = ny;
    }
    const dx = w.x - r.ax, dy = w.y - r.ay, dist = Math.sqrt(dx * dx + dy * dy) || 1;
    if (dist >= r.len - 0.5) {
      const ux = dx / dist, uy = dy / dist, rv = w.vx * ux + w.vy * uy;
      if (rv > 0) { w.vx -= rv * ux; w.vy -= rv * uy; }
    }
    if (w.y > PIT) killPit(st, w);
  }

  // ---------- Turn controls (shared by live play and replay) ----------
  // Input code bits: 1 left, 2 right, 4 jump, 8 backflip, 16 reel in, 32 reel out,
  //                  64 aim faces left, 128 aim faces right (aiming turns the worm; saved so replays match)
  function startCtl(w) {
    const c = { fuel: MAX_FUEL, tapes: TAPES_PER_TURN, built: false, taped: !!(w && w.taped) };
    if (c.taped) { c.fuel = 0; c.tapes = 0; }
    if (w) w.taped = false;
    return c;
  }
  function aimFace(w, code) {
    if (!w || !w.alive || w.rope) return;
    if (code & 64) w.face = -1; else if (code & 128) w.face = 1;
  }
  function controlTick(st, w, code, ctl) {
    tickWorms(st);
    if (!w || !w.alive) return;
    if (w.rope) { ropeStep(st, w, code); return; }
    if (!w.air && !ctl.taped) {
      if (code & 12) {
        if (ctl.fuel >= JUMP_COST) {
          ctl.fuel -= JUMP_COST; w.air = true;
          if (code & 8) { w.vx = -w.face * 1.2; w.vy = -5.6; } else { w.vx = w.face * 2.5; w.vy = -4.5; }
        }
      } else {
        const d = (code & 2 ? 1 : 0) - (code & 1 ? 1 : 0);
        if (d && ctl.fuel > 0 && walkStep(st, w, d)) ctl.fuel--;
      }
    }
    aimFace(w, code);   // after moving, same as the aiming overlay used to do each frame
  }
  // Events: ['b',x,y] road case, ['t',angle] shoot tape, ['x'] release tape
  function applyEvent(st, w, ev, ctl) {
    if (!w || !w.alive) return false;
    if (ev[0] === 'b') {
      if (ctl.built || w.rope || w.air || !validCase(st, w, ev[1], ev[2])) return false;
      placeCase(st, ev[1], ev[2]); ctl.built = true; return true;
    }
    if (ev[0] === 't') {
      if (w.rope || ctl.tapes <= 0 || ctl.taped) return false;
      ctl.tapes--;
      const hit = tapeCast(st, w, ev[1]);
      if (hit) {
        w.rope = { ax: hit.x, ay: hit.y, len: hit.d };
        if (!w.air) { w.vx = 0; w.vy = 0; }
        w.air = true;
      } else {
        const a = ev[1] * Math.PI / 180;
        st.fx.push({ k: 'miss', x: w.x, y: w.y, x2: w.x + Math.cos(a) * TAPE_LEN, y2: w.y - Math.sin(a) * TAPE_LEN, t: 0 });
      }
      return true;
    }
    if (ev[0] === 'x') {
      if (!w.rope) return false;
      w.rope = null; w.air = true; return true;
    }
    return false;
  }

  // ---------- Weapons ----------
  function explode(st, x, y, r, dmg, cut, excludeId, knockMul) {
    if (cut) {
      const cx = Math.round(x), cy = Math.round(y);
      cutCircle(st.m, cx, cy, r);
      st.ops.push({ c: [cx, cy, r] });
      markDirty(st, cx - r, cy - r, cx + r + 1, cy + r + 1);
    }
    st.fx.push({ k: 'boom', x, y, r, t: 0 });
    const reach = r + R + 6;
    for (const w of st.worms) {
      if (!w.alive || w.id === excludeId) continue;
      const dx = w.x - x, dy = w.y - y, d = Math.sqrt(dx * dx + dy * dy);
      if (d >= reach) continue;
      const f = 1 - d / reach;
      damage(st, w, Math.round(dmg * (0.35 + 0.65 * f)));
      const k = (2 + 6 * f) * knockMul, len = d || 1;
      w.vx += (dx / len) * k; w.vy += (dy / len) * k - 2 * f; w.air = true;
    }
  }

  function fireWeapon(st, me, f) {
    const wp = WEAPONS[f.w];
    if (!wp) return;
    if (wp.kind === 'proj') {
      const a = f.a * Math.PI / 180, sp = 3 + f.p * 0.13, ca = Math.cos(a), sa = Math.sin(a);
      st.proj.push({ x: me.x + ca * (R + 3), y: me.y - sa * (R + 3), vx: ca * sp, vy: -sa * sp, w: f.w, owner: me.id, age: 0, windMul: wp.windMul });
    } else if (wp.kind === 'crawl') {
      const dir = Math.cos(f.a * Math.PI / 180) >= 0 ? 1 : -1;
      me.face = dir;
      st.proj.push({ x: me.x + dir * (R + 13), y: me.y, vx: 0, vy: 0, dir, w: 'zamboni', owner: me.id, age: 0, hit: [] });
    } else if (wp.kind === 'drop') {
      st.proj.push({ x: f.tx, y: -30, vx: 0, vy: 3, w: 'truss', owner: -1, age: 20, windMul: 0 });
    } else if (wp.kind === 'self') {
      explode(st, me.x, me.y, wp.r, wp.dmg, false, me.id, 1.8);
    }
  }

  function hitsWorm(st, p) {
    for (const w of st.worms) {
      if (!w.alive) continue;
      if (p.owner === w.id && p.age < 10) continue;
      if (p.w === 'spark' && p.age < 5) continue;
      const dx = w.x - p.x, dy = w.y - p.y;
      if (dx * dx + dy * dy < (R + 2) * (R + 2)) return true;
    }
    return false;
  }

  function detonate(st, p) {
    if (p.w === 'gaff') {
      const wp = WEAPONS.gaff;
      explode(st, p.x, p.y, 10, wp.dmg, false, null, 0.3);
      for (const w of st.worms) {
        if (!w.alive) continue;
        const dx = w.x - p.x, dy = w.y - p.y;
        if (dx * dx + dy * dy <= wp.r * wp.r) { w.taped = true; st.fx.push({ k: 'tape', x: w.x, y: w.y, t: 0 }); }
      }
      return;
    }
    const wp = p.w === 'spark' ? SPARK : WEAPONS[p.w];
    explode(st, p.x, p.y, wp.r, wp.dmg, true, null, 1);
    if (wp.sparks) for (const s of SPARKS) st.proj.push({ x: p.x, y: p.y - 3, vx: s[0], vy: s[1], w: 'spark', owner: -1, age: 0, windMul: 0.5 });
  }

  // Zamboni: drives along surfaces, climbs small steps, falls off ledges.
  function zamFront(st, x, y, dir) {
    for (let dy = -6; dy <= 5; dy += 2) if (solid(st.m, x + dir * 11, y + dy)) return true;
    return solid(st.m, x, y - 7);
  }
  function zamGround(st, x, y) { return solid(st.m, x - 8, y + 8) || solid(st.m, x, y + 8) || solid(st.m, x + 8, y + 8); }
  function crawl(st, p) {
    p.age++;
    if (p.age > 420) { explode(st, p.x, p.y, 24, 20, true, null, 1); return false; }
    if (!zamGround(st, p.x, p.y)) {
      p.vy = Math.min(10, p.vy + G);
      const n = Math.ceil(p.vy) || 1;
      for (let i = 0; i < n; i++) {
        if (zamGround(st, p.x, p.y)) { p.vy = 0; break; }
        p.y += p.vy / n;
      }
      if (p.y > PIT) { st.fx.push({ k: 'splash', x: p.x, y: PIT, t: 0 }); return false; }
    } else {
      p.vy = 0;
      const nx = p.x + p.dir * 2;
      let moved = false;
      for (let up = 0; up <= 6; up++) {
        if (!zamFront(st, nx, p.y - up, p.dir)) { p.x = nx; p.y -= up; moved = true; break; }
      }
      if (!moved) { explode(st, p.x + p.dir * 6, p.y, 24, 20, true, null, 1); return false; }
      for (let d = 0; d < 6 && !zamGround(st, p.x, p.y); d++) p.y++;
    }
    for (const w of st.worms) {
      if (!w.alive || p.hit.indexOf(w.id) >= 0) continue;
      if (w.id === p.owner && p.age < 30) continue;
      if (Math.abs(w.x - p.x) < 11 + R && Math.abs(w.y - p.y) < 7 + R) {
        p.hit.push(w.id);
        damage(st, w, 20);
        w.rope = null; w.vx = p.dir * 5; w.vy = -3.5; w.air = true;
      }
    }
    if (p.x < -30 || p.x > W + 30) return false;
    return true;
  }

  function tickProj(st) {
    const list = st.proj, keep = [];
    st.proj = [];
    for (const p of list) {
      if (p.w === 'zamboni') { if (crawl(st, p)) keep.push(p); continue; }
      p.age++;
      p.vx += st.wind * p.windMul; p.vy += G;
      const steps = Math.ceil(Math.max(Math.abs(p.vx), Math.abs(p.vy))) || 1;
      let alive = true;
      for (let i = 0; i < steps; i++) {
        p.x += p.vx / steps; p.y += p.vy / steps;
        if (p.x < -300 || p.x > W + 300) { alive = false; break; }
        if (p.y > PIT + 6) { st.fx.push({ k: 'splash', x: p.x, y: PIT, t: 0 }); alive = false; break; }
        if (p.y < 0) continue;
        if (solid(st.m, p.x, p.y) || hitsWorm(st, p)) { detonate(st, p); alive = false; break; }
      }
      if (alive) keep.push(p);
    }
    st.proj = keep.concat(st.proj); // + anything spawned (sparks)
    return st.proj.length > 0;
  }

  function tickFx(st) {
    for (const f of st.fx) f.t++;
    st.fx = st.fx.filter(f => f.t < 40);
  }

  function settledAll(st) {
    return st.proj.length === 0 && !st.worms.some(w => w.alive && (w.air || w.rope));
  }

  // Replays a whole turn: phase 0 = recorded per-tick inputs/events, phase 1 = the shot.
  class TurnRunner {
    constructor(st, activeId, acts, fire) {
      this.st = st; this.me = st.worms.find(w => w.id === activeId) || null;
      this.ctl = startCtl(this.me);
      this.acts = acts || []; this.ai = 0; this.left = null;
      this.fire = fire || null; this.fired = !this.fire;
      this.phase = 0; this.ticks = 0; this.calm = 0; this.done = false;
    }
    step() {
      if (this.done) return true;
      const st = this.st, me = this.me, acts = this.acts;
      if (++this.ticks > 40000) { this.done = true; return true; }
      if (this.phase === 0) {
        while (this.ai < acts.length && typeof acts[this.ai][0] === 'string') { applyEvent(st, me, acts[this.ai], this.ctl); this.ai++; this.left = null; }
        if (this.ai >= acts.length) { this.phase = 1; }
        else {
          const tok = acts[this.ai];
          if (this.left === null) this.left = tok[0];
          const code = tok[1], mv = code & 63;   // movement bits (aim-facing bits only turn the worm)
          const idle = settledAll(st) && (!me || !me.alive || mv === 0 || this.ctl.taped || this.ctl.fuel <= 0 && !(mv & 12));
          if (idle && !(mv & 12)) { aimFace(me, code); this.left = 0; }   // nothing would move: fast-forward
          else { controlTick(st, me, code, this.ctl); tickFx(st); this.left--; }
          if (this.left <= 0) { this.ai++; this.left = null; }
          return false;
        }
      }
      const moving = tickWorms(st), flying = tickProj(st);
      tickFx(st);
      if (moving || flying || (me && me.rope)) { this.calm = 0; return false; }
      if (!this.fired) { this.fired = true; if (me && me.alive) fireWeapon(st, me, this.fire); return false; }
      if (++this.calm > 25) this.done = true;
      return this.done;
    }
  }

  function caseRect(x, y) { return [Math.round(x - CASE_W / 2), Math.round(y - CASE_H / 2), CASE_W, CASE_H]; }
  function placeCase(st, x, y) {
    const r = caseRect(x, y);
    addRect(st.m, r[0], r[1], r[2], r[3], T.CASE);
    st.ops.push({ a: r });
    markDirty(st, r[0], r[1], r[0] + r[2], r[1] + r[3]);
  }
  function validCase(st, me, x, y) {
    const r = caseRect(x, y);
    const dx = x - me.x, dy = y - me.y;
    if (dx * dx + dy * dy > BUILD_RANGE * BUILD_RANGE) return false;
    if (r[0] < 0 || r[0] + r[2] > W || r[1] < 0 || r[1] + r[3] > PIT) return false;
    for (const w of st.worms) {
      if (!w.alive) continue;
      if (w.x + R + 2 > r[0] && w.x - R - 2 < r[0] + r[2] && w.y + R + 2 > r[1] && w.y - R - 2 < r[1] + r[3]) return false;
    }
    return true;
  }

  function ammoLeft(turns, pid, w) {
    const wp = WEAPONS[w];
    if (wp.ammo < 0) return Infinity;
    const used = turns.filter(t => t.player_id === pid && t.data && t.data.fire && t.data.fire.w === w).length;
    return Math.max(0, wp.ammo - used);
  }

  const api = {
    W, H, PIT, FLOOR, R, G, T, MAX_FUEL, JUMP_COST, TAPES_PER_TURN, TAPE_LEN, CASE_W, CASE_H, BUILD_RANGE,
    TEAM_COLORS, TEAM_NAMES, WEAPONS, MAPS,
    rng, genArena, genMap, applyOp, newState, windFor, walkStep, tickWorms, tickProj, tickFx,
    startCtl, controlTick, applyEvent, tapeCast, settledAll,
    TurnRunner, placeCase, validCase, caseRect, ammoLeft, grounded, bodyHits
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LoadIn = api;
})(typeof window !== 'undefined' ? window : globalThis);
