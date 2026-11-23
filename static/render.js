// Load-In Wars — shared renderer with camera (player client + TV observer).
(function (root) {
  'use strict';
  const L = root.LoadIn, { W, H, PIT, FLOOR, R, TEAM_COLORS, T } = L;

  function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

  function fitZoom(VW, VH) { return Math.min(VW / W, VH / H); }
  function clampCam(c, VW, VH) {
    const hw = VW / 2 / c.z, hh = VH / 2 / c.z;
    c.x = W > 2 * hw ? Math.max(hw, Math.min(W - hw, c.x)) : W / 2;
    c.y = H > 2 * hh ? Math.max(hh, Math.min(H - hh, c.y)) : H / 2;
  }
  function toWorld(c, VW, VH, sx, sy) { return { x: (sx - VW / 2) / c.z + c.x, y: (sy - VH / 2) / c.z + c.y }; }
  function toScreen(c, VW, VH, x, y) { return { x: (x - c.x) * c.z + VW / 2, y: (y - c.y) * c.z + VH / 2 }; }

  function create() {
    const terrCv = canvas(W, H), tctx = terrCv.getContext('2d'), timg = tctx.createImageData(W, H);
    let bgCv = canvas(W, H), lay = null;

    // ---------- background (decor only, no collision) ----------
    function buildBg(st) {
      lay = st.layout;
      const b = bgCv.getContext('2d'), rnd = L.rng((st.seed ^ 0x1234567) >>> 0);
      const g = b.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#03040a'); g.addColorStop(0.65, '#110b22'); g.addColorStop(1, '#1b0e2b');
      b.fillStyle = g; b.fillRect(0, 0, W, H);
      // roof girders
      b.strokeStyle = 'rgba(255,255,255,0.06)'; b.lineWidth = 2;
      for (let x = 0; x < W; x += 110) { b.beginPath(); b.moveTo(x, 0); b.lineTo(x + 55, 50); b.lineTo(x + 110, 0); b.stroke(); }
      b.beginPath(); b.moveTo(0, 50); b.lineTo(W, 50); b.stroke();
      // upper bowl crowd on the house side
      const [h0, h1] = lay.house, far = lay.mirror ? h1 : h0, near = lay.mirror ? h0 : h1;
      b.fillStyle = 'rgba(28,22,52,0.9)';
      b.beginPath(); b.moveTo(far, 110); b.lineTo(near, 300); b.lineTo(near, FLOOR); b.lineTo(far, FLOOR); b.closePath(); b.fill();
      for (let row = 0; row < 26; row++) {
        for (let i = 0; i < 70; i++) {
          const t = rnd(), x = far + (near - far) * t, top = 110 + 190 * t, y = top + row * ((FLOOR - 60 - top) / 26) + rnd() * 6;
          const phone = rnd() < 0.05;
          b.fillStyle = phone ? 'rgba(255,255,230,0.8)' : `rgba(${120 + rnd() * 100},${110 + rnd() * 80},${200 + rnd() * 55},${0.08 + rnd() * 0.14})`;
          b.fillRect(x, y, phone ? 2 : 3, phone ? 2 : 3);
        }
      }
      // center-hung scoreboard over the house
      const sbx = (h0 + h1) / 2 - 120, sby = 70;
      b.fillStyle = '#5a5f70'; b.fillRect(sbx + 118, 50, 4, 20);
      b.fillStyle = '#0b0d16'; b.fillRect(sbx, sby, 240, 92);
      b.strokeStyle = '#3fd0ff'; b.lineWidth = 3; b.strokeRect(sbx, sby, 240, 92);
      b.fillStyle = '#3fd0ff'; b.font = 'bold 22px system-ui, sans-serif'; b.textAlign = 'center'; b.fillText('LOAD-IN WARS', sbx + 120, sby + 38);
      b.fillStyle = '#ffb400'; b.font = 'bold 18px system-ui, sans-serif'; b.fillText('★ TONIGHT ★', sbx + 120, sby + 68);
      // backstage pipe & drape
      const bx0 = lay.mirror ? 0 : lay.stageX + lay.stageW, bx1 = lay.mirror ? lay.stageX : W;
      for (let x = bx0; x < bx1; x += 9) { b.fillStyle = x % 18 ? 'rgba(10,10,16,0.9)' : 'rgba(22,22,30,0.9)'; b.fillRect(x, 260, 9, FLOOR - 260); }
      b.fillStyle = 'rgba(80,80,90,0.5)'; b.fillRect(bx0, 256, bx1 - bx0, 4);
      // loading dock door
      const dx = lay.mirror ? 10 : W - 100;
      b.fillStyle = '#2a2d38'; b.fillRect(dx, FLOOR - 230, 90, 174);
      for (let y = FLOOR - 230; y < FLOOR - 56; y += 10) { b.fillStyle = '#20232c'; b.fillRect(dx, y, 90, 3); }
      b.fillStyle = '#ffb400'; b.font = 'bold 14px system-ui, sans-serif'; b.fillText('DOCK 1', dx + 45, FLOOR - 238);
      // giant LED wall face behind the stage
      const lx = lay.stageX + 30, lw = lay.stageW - 60, ly = lay.trussY + 26, lh = lay.deckY - 8 - ly;
      const lg = b.createLinearGradient(lx, ly, lx + lw, ly + lh);
      lg.addColorStop(0, 'rgba(255,60,200,0.45)'); lg.addColorStop(0.5, 'rgba(90,60,255,0.35)'); lg.addColorStop(1, 'rgba(40,220,255,0.45)');
      b.fillStyle = lg; b.fillRect(lx, ly, lw, lh);
      b.fillStyle = 'rgba(0,0,0,0.35)';
      for (let x = lx; x < lx + lw; x += 6) b.fillRect(x, ly, 1, lh);
      for (let y = ly; y < ly + lh; y += 6) b.fillRect(lx, y, lw, 1);
      b.fillStyle = 'rgba(255,255,255,0.85)'; b.font = 'bold 54px system-ui, sans-serif';
      b.fillText('LOAD-IN WARS', lx + lw / 2, ly + lh / 2 + 18);
      // ground-support truss towers at the stage corners
      const tower = x => {
        b.strokeStyle = 'rgba(190,195,210,0.55)'; b.lineWidth = 2;
        b.strokeRect(x, lay.trussY + 14, 16, lay.deckY - lay.trussY - 14);
        b.beginPath();
        for (let y = lay.trussY + 14; y < lay.deckY - 8; y += 16) { b.moveTo(x, y); b.lineTo(x + 16, y + 8); b.lineTo(x, y + 16); }
        b.stroke();
      };
      tower(lay.stageX + 4); tower(lay.stageX + lay.stageW - 20);
      // fixtures on the top truss and flown trusses
      b.fillStyle = '#1a1b22';
      for (let x = lay.trussX + 20; x < lay.trussX + lay.trussW - 20; x += 60) b.fillRect(x, lay.trussY + 14, 10, 12);
      for (const f of lay.flown) for (let x = f[0] + 15; x < f[0] + f[2] - 10; x += 45) b.fillRect(x, f[1] + 10, 9, 10);
      // haze
      for (let i = 0; i < 6; i++) {
        const hx = rnd() * W, hy = 250 + rnd() * 400, rg = b.createRadialGradient(hx, hy, 0, hx, hy, 300);
        rg.addColorStop(0, 'rgba(160,140,255,0.06)'); rg.addColorStop(1, 'rgba(160,140,255,0)');
        b.fillStyle = rg; b.fillRect(hx - 300, hy - 300, 600, 600);
      }
    }

    // ---------- terrain pixels ----------
    function px(t, x, y, top, n, out) {
      switch (t) {
        case T.CONCRETE:
          if (top < 3) { out[0] = 170 + n; out[1] = 175 + n; out[2] = 188; }
          else { const k = y % 40 < 2 ? 16 : 0; out[0] = 54 + n - k; out[1] = 52 + n - k; out[2] = 66 + n - k; }
          break;
        case T.SEAT:
          if (x % 8 < 5) { out[0] = 40 + n; out[1] = 80 + n; out[2] = 190; } else { out[0] = 20; out[1] = 40; out[2] = 110; }
          break;
        case T.DECK:
          if (top < 2) { out[0] = 95; out[1] = 95; out[2] = 102; }
          else if (top < 4 && x % 97 < 6) { out[0] = 255; out[1] = 200; out[2] = 0; }   // spike tape
          else { out[0] = 22 + (n >> 1); out[1] = 22 + (n >> 1); out[2] = 26 + (n >> 1); }
          break;
        case T.STEEL:
          if (top >= 2 && (x + y) % 12 > 2 && (x - y + 1200) % 12 > 2) { out[0] = 34; out[1] = 36; out[2] = 46; }
          else { out[0] = 160 + n; out[1] = 166 + n; out[2] = 178 + n; }
          break;
        case T.LED:
          if (x % 4 === 0 || y % 4 === 0) { out[0] = 8; out[1] = 8; out[2] = 12; }
          else { const k = (y % 120) / 120; out[0] = 255 * k | 0; out[1] = 80; out[2] = 255 - 120 * k | 0; }
          break;
        case T.SPEAKER:
          if (top < 2) { out[0] = 110; out[1] = 110; out[2] = 120; }
          else if (x % 3 === 0 && y % 3 === 0) { out[0] = 75; out[1] = 75; out[2] = 82; }
          else { out[0] = 30 + n; out[1] = 30 + n; out[2] = 34 + n; }
          break;
        default: // road case
          if (top === 0 || (x + y) % 16 < 2) { out[0] = 160; out[1] = 165; out[2] = 175; } else { out[0] = 26 + n; out[1] = 26 + n; out[2] = 30 + n; }
      }
    }
    const tmp = [0, 0, 0];
    function redraw(st, x0, y0, x1, y1) {
      x0 = Math.max(0, x0 | 0); y0 = Math.max(0, y0 | 0); x1 = Math.min(W, Math.ceil(x1)); y1 = Math.min(H, Math.ceil(y1 + 4));
      if (x1 <= x0 || y1 <= y0) return;
      const m = st.m, d = timg.data;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = y * W + x, t = m[i], o = i * 4;
          if (!t) { d[o + 3] = 0; continue; }
          let h = Math.imul(x, 374761393) + Math.imul(y, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177);
          const n = (h >>> 24) & 15;
          const top = y < 1 || !m[i - W] ? 0 : y < 2 || !m[i - 2 * W] ? 1 : y < 3 || !m[i - 3 * W] ? 2 : y < 4 || !m[i - 4 * W] ? 3 : 4;
          px(t, x, y, top, n, tmp);
          d[o] = tmp[0]; d[o + 1] = tmp[1]; d[o + 2] = tmp[2]; d[o + 3] = 255;
        }
      }
      tctx.putImageData(timg, 0, 0, x0, y0, x1 - x0, y1 - y0);
    }
    function sync(st) {
      if (st.layout !== lay) { buildBg(st); st.dirty = true; }
      if (st.dirty) { redraw(st, 0, 0, W, H); st.dirty = false; st.dirtyR = null; }
      else if (st.dirtyR) { const r = st.dirtyR; redraw(st, r[0], r[1], r[2], r[3]); st.dirtyR = null; }
    }

    // ---------- sprites ----------
    function drawWorm(ctx, w, now, active) {
      const col = TEAM_COLORS[w.team];
      if (!w.alive) {
        if (w.pit) return;
        ctx.fillStyle = '#6b6f80'; ctx.fillRect(w.x - 6, w.y - 4, 12, 11);
        ctx.fillStyle = '#ccc'; ctx.fillRect(w.x - 1, w.y - 2, 2, 7); ctx.fillRect(w.x - 3, w.y, 6, 2);
        return;
      }
      if (w.rope) {   // tape measure blade
        const r = w.rope;
        ctx.strokeStyle = '#f5c518'; ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.moveTo(w.x, w.y); ctx.lineTo(r.ax, r.ay); ctx.stroke();
        const dx = r.ax - w.x, dy = r.ay - w.y, len = Math.hypot(dx, dy) || 1;
        ctx.strokeStyle = '#222'; ctx.lineWidth = 1; ctx.beginPath();
        for (let s = 6; s < len; s += 8) { const x = w.x + dx * s / len, y = w.y + dy * s / len; ctx.moveTo(x - dy / len * 1.5, y + dx / len * 1.5); ctx.lineTo(x + dy / len * 1.5, y - dx / len * 1.5); }
        ctx.stroke();
        ctx.fillStyle = '#c0c4cc'; ctx.fillRect(r.ax - 2, r.ay - 2, 4, 4);
      }
      ctx.fillStyle = col; ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.ellipse(w.x, w.y + 1, R, R, 0, 0, 7); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ffd400'; ctx.beginPath(); ctx.arc(w.x, w.y - 3, R - 1, Math.PI, 0); ctx.fill();
      ctx.fillRect(w.x - R - 1 + (w.face > 0 ? 2 : 0), w.y - 3, 2 * R, 2);
      const f = w.face || 1;
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(w.x + f * 3, w.y + 1, 2.2, 0, 7); ctx.fill();
      ctx.fillStyle = '#000'; ctx.beginPath(); ctx.arc(w.x + f * 3.8, w.y + 1, 1, 0, 7); ctx.fill();
      if (w.rope) { ctx.fillStyle = '#f5c518'; ctx.fillRect(w.x + f * 5 - 3, w.y + 1, 6, 5); }
      if (w.taped) {
        ctx.strokeStyle = 'rgba(150,150,160,.95)'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(w.x - 9, w.y - 6); ctx.lineTo(w.x + 9, w.y + 8); ctx.moveTo(w.x + 9, w.y - 6); ctx.lineTo(w.x - 9, w.y + 8); ctx.stroke();
      }
      ctx.font = 'bold 9px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 3; ctx.strokeStyle = '#000';
      const label = `${w.name} ${w.hp}`;
      ctx.strokeText(label, w.x, w.y - 14); ctx.fillStyle = col; ctx.fillText(label, w.x, w.y - 14);
      if (active) {
        const by = w.y - 32 + Math.sin(now / 150) * 3;
        ctx.fillStyle = '#ffb400'; ctx.beginPath(); ctx.moveTo(w.x - 5, by); ctx.lineTo(w.x + 5, by); ctx.lineTo(w.x, by + 7); ctx.fill();
      }
    }

    function drawProj(ctx, p) {
      if (p.w === 'tshirt') { ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(Math.atan2(p.vy, p.vx)); ctx.fillStyle = '#fff'; ctx.fillRect(-6, -3, 12, 6); ctx.fillStyle = '#e74c3c'; ctx.fillRect(-1, -3, 2, 6); ctx.restore(); }
      else if (p.w === 'pyro') { ctx.fillStyle = '#ff7b00'; ctx.beginPath(); ctx.arc(p.x, p.y, 4, 0, 7); ctx.fill(); ctx.fillStyle = 'rgba(255,200,0,.5)'; ctx.beginPath(); ctx.arc(p.x - p.vx, p.y - p.vy, 3, 0, 7); ctx.fill(); }
      else if (p.w === 'spark') { ctx.fillStyle = '#ffe14d'; ctx.beginPath(); ctx.arc(p.x, p.y, 2.5, 0, 7); ctx.fill(); }
      else if (p.w === 'gaff') { ctx.fillStyle = '#8d929e'; ctx.beginPath(); ctx.arc(p.x, p.y, 5, 0, 7); ctx.fill(); ctx.fillStyle = '#222'; ctx.beginPath(); ctx.arc(p.x, p.y, 2, 0, 7); ctx.fill(); }
      else if (p.w === 'zamboni') {
        const d = p.dir;
        ctx.fillStyle = '#e9eef5'; ctx.fillRect(p.x - 11, p.y - 7, 22, 12);
        ctx.fillStyle = '#2f6fd6'; ctx.fillRect(p.x - 11, p.y - 1, 22, 3);
        ctx.fillStyle = '#1b2a44'; ctx.fillRect(p.x - d * 6 - 3, p.y - 12, 6, 5);
        ctx.fillStyle = '#ffd400'; ctx.fillRect(p.x + d * 10 - 1, p.y - 5, 2, 3);
        ctx.fillStyle = '#111'; ctx.beginPath(); ctx.arc(p.x - 6, p.y + 6, 3, 0, 7); ctx.arc(p.x + 6, p.y + 6, 3, 0, 7); ctx.fill();
      }
      else if (p.w === 'truss') {
        ctx.strokeStyle = '#c9ced8'; ctx.lineWidth = 2; ctx.strokeRect(p.x - 5, p.y - 44, 10, 44);
        ctx.beginPath(); for (let k = 0; k < 44; k += 8) { ctx.moveTo(p.x - 5, p.y - 44 + k); ctx.lineTo(p.x + 5, p.y - 40 + k); } ctx.stroke();
      }
    }

    function drawFx(ctx, f) {
      const a = 1 - f.t / 40;
      if (f.k === 'boom') { ctx.fillStyle = `rgba(255,${120 + f.t * 3},0,${a * 0.7})`; ctx.beginPath(); ctx.arc(f.x, f.y, f.r * (0.6 + f.t / 30), 0, 7); ctx.fill(); }
      else if (f.k === 'num') { ctx.font = 'bold 13px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = `rgba(255,80,80,${a})`; ctx.fillText(f.txt, f.x, f.y - f.t * 0.6); }
      else if (f.k === 'splash') { ctx.strokeStyle = `rgba(120,200,255,${a})`; ctx.lineWidth = 2; ctx.beginPath(); ctx.ellipse(f.x, f.y, f.t, f.t / 3, 0, 0, 7); ctx.stroke(); }
      else if (f.k === 'tape') { ctx.strokeStyle = `rgba(200,200,210,${a})`; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(f.x, f.y, 10 + f.t / 2, 0, 7); ctx.stroke(); }
      else if (f.k === 'miss') { ctx.strokeStyle = `rgba(245,197,24,${a * 0.7})`; ctx.setLineDash([4, 4]); ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.lineTo(f.x2, f.y2); ctx.stroke(); ctx.setLineDash([]); }
    }

    function beams(ctx, now) {
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      const cols = ['255,80,220', '80,170,255', '255,190,60', '90,255,190'];
      let i = 0;
      const beam = (x, y, len, ang, c) => {
        const ex = x + Math.sin(ang) * len, ey = y + Math.cos(ang) * len;
        const g = ctx.createLinearGradient(x, y, ex, ey);
        g.addColorStop(0, `rgba(${c},0.22)`); g.addColorStop(1, `rgba(${c},0)`);
        ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(x - 3, y); ctx.lineTo(x + 3, y);
        ctx.lineTo(ex + Math.cos(ang) * 70, ey - Math.sin(ang) * 70); ctx.lineTo(ex - Math.cos(ang) * 70, ey + Math.sin(ang) * 70); ctx.fill();
      };
      for (let x = lay.trussX + 25; x < lay.trussX + lay.trussW - 20; x += 120, i++)
        beam(x, lay.trussY + 26, lay.deckY - lay.trussY + 60, Math.sin(now / 1700 + i * 1.3) * 0.45, cols[i % 4]);
      for (const f of lay.flown) for (let x = f[0] + 20; x < f[0] + f[2]; x += 90, i++)
        beam(x, f[1] + 20, FLOOR - f[1], Math.sin(now / 2100 + i) * 0.5, cols[i % 4]);
      ctx.restore();
    }

    function drawPit(ctx, now) {
      const pg = ctx.createLinearGradient(0, PIT, 0, H); pg.addColorStop(0, '#2b1a55'); pg.addColorStop(1, '#0a0716');
      ctx.fillStyle = pg; ctx.fillRect(-2000, PIT, W + 4000, H - PIT + 400);
      ctx.strokeStyle = 'rgba(160,120,255,.6)'; ctx.lineWidth = 2; ctx.beginPath();
      for (let x = -40; x <= W + 40; x += 10) ctx.lineTo(x, PIT + Math.sin(x / 40 + now / 500) * 2);
      ctx.stroke();
      ctx.font = 'bold 12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(210,190,255,.75)';
      ctx.fillText('THE PIT', lay.pitX + lay.pitW / 2, PIT - 6);
    }

    // Draws the world through the camera. Leaves the world transform applied for overlays.
    function draw(ctx, st, now, o) {
      sync(st);
      const { cam, VW, VH } = o;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#03040a'; ctx.fillRect(0, 0, VW, VH);
      ctx.setTransform(cam.z, 0, 0, cam.z, VW / 2 - cam.x * cam.z, VH / 2 - cam.y * cam.z);
      ctx.drawImage(bgCv, 0, 0);
      beams(ctx, now);
      ctx.drawImage(terrCv, 0, 0);
      drawPit(ctx, now);
      for (const w of st.worms) drawWorm(ctx, w, now, w.id === o.activeId);
      for (const p of st.proj) drawProj(ctx, p);
      for (const f of st.fx) drawFx(ctx, f);
    }

    // Screen-space HUD: minimap (returns its rect) and arrows to off-screen crew.
    function drawHud(ctx, st, o) {
      const { cam, VW, VH } = o;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const mw = o.mapW || 260, mh = Math.round(mw * H / W), mx = VW - mw - 12, my = 12;
      // off-screen arrows
      for (const w of st.worms) {
        if (!w.alive) continue;
        const s = toScreen(cam, VW, VH, w.x, w.y);
        if (s.x >= 0 && s.x <= VW && s.y >= 0 && s.y <= VH) continue;
        const cx = Math.max(24, Math.min(VW - 24, s.x)), cy = Math.max(24, Math.min(VH - 24, s.y));
        if (o.minimap !== false && cx > mx - 10 && cy < my + mh + 10) continue;
        const ang = Math.atan2(s.y - cy, s.x - cx);
        ctx.save(); ctx.translate(cx, cy); ctx.rotate(ang);
        ctx.fillStyle = TEAM_COLORS[w.team]; ctx.strokeStyle = '#000'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(12, 0); ctx.lineTo(-8, -9); ctx.lineTo(-8, 9); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.restore();
        ctx.font = 'bold 12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#fff';
        ctx.fillText(w.name, Math.max(40, Math.min(VW - 40, cx - Math.cos(ang) * 26)), cy - Math.sin(ang) * 26 + 4);
      }
      if (o.minimap === false) return null;
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = 'rgba(5,6,12,0.85)'; ctx.fillRect(mx - 3, my - 3, mw + 6, mh + 6);
      ctx.drawImage(terrCv, mx, my, mw, mh);
      ctx.globalAlpha = 1;
      const sx = mw / W;
      ctx.fillStyle = 'rgba(160,120,255,0.6)'; ctx.fillRect(mx, my + PIT * sx, mw, (H - PIT) * sx);
      for (const w of st.worms) {
        if (!w.alive) continue;
        ctx.fillStyle = TEAM_COLORS[w.team];
        ctx.beginPath(); ctx.arc(mx + w.x * sx, my + w.y * sx, w.id === o.activeId ? 4 : 3, 0, 7); ctx.fill();
        if (w.id === o.activeId) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.stroke(); }
      }
      for (const p of st.proj) { ctx.fillStyle = '#fff'; ctx.fillRect(mx + p.x * sx - 1, my + p.y * sx - 1, 3, 3); }
      const vw = VW / cam.z, vh = VH / cam.z;
      ctx.strokeStyle = '#ffb400'; ctx.lineWidth = 1.5;
      ctx.strokeRect(mx + (cam.x - vw / 2) * sx, my + (cam.y - vh / 2) * sx, vw * sx, vh * sx);
      return { x: mx, y: my, w: mw, h: mh };
    }

    return { draw, drawHud, terrain: terrCv };
  }

  root.LoadInRender = { create, fitZoom, clampCam, toWorld, toScreen };
})(window);
