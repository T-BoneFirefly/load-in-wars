// Load-In Wars — shared renderer with camera (player client + TV observer + Locker previews).
(function (root) {
  'use strict';
  const L = root.LoadIn, { W, H, PIT, FLOOR, R, TEAM_COLORS, T } = L;

  // ---------- cosmetics (v4): draw-only, never affects gameplay or replays ----------
  // Loaded from the same server this script came from, so it works in the game and the observer.
  const SRC = (document.currentScript && document.currentScript.src) || location.href;
  const API = (() => { try { return new URL(SRC, location.href).origin; } catch (e) { return ''; } })();
  let LOOKS = {};
  function refreshLooks() {
    fetch(API + '/api/looks', { cache: 'no-store' })
      .then(r => r.ok ? r.json() : {}).then(j => { if (j && typeof j === 'object') LOOKS = j; })
      .catch(() => {});
  }
  refreshLooks();
  setInterval(refreshLooks, 60000);
  const lookOf = id => LOOKS[String(id)] || {};

  const HARD_HATS = { hat_white: '#f2f2f2', hat_red: '#e0352b', hat_blue: '#2f6fd6', hat_black: '#1c1c22', hat_neon: '#7dff3a', hat_orange: '#ff7a1a' };
  const HELMETS = { hat_bolt_home: ['#002868', '#ffffff'], hat_bolt_away: ['#ffffff', '#002868'], hat_bolt_remix: ['#00a7b5', '#0b0b10'] };

  // ---------- image cosmetics: static/cosmetics/<id>.png (256 x 256, 8 px per game unit, worm at center) ----------
  const IMG = {};
  function cosmeticImage(id) {
    let e = IMG[id];
    if (!e) {
      e = IMG[id] = { img: new Image(), ok: false };
      e.img.onload = () => { e.ok = true; };
      e.img.src = API + '/cosmetics/' + encodeURIComponent(id) + '.png';
    }
    return e;
  }
  function drawImageCosmetic(ctx, w, id) {
    const e = cosmeticImage(id);
    if (!e.ok) return false;                      // not loaded (yet): caller draws the default
    ctx.save(); ctx.translate(w.x, w.y); ctx.scale(w.face || 1, 1);
    ctx.drawImage(e.img, -16, -16, 32, 32);       // 256 px / 8 px per unit = 32 units
    ctx.restore();
    return true;
  }
  // Built-in eyes / accessories drawn in code; any other id is looked up as a PNG.
  const CODE_EYES = { eyes_sunglasses: 1, eyes_crossed: 1, eyes_sleepy: 1, eyes_angry: 1, eyes_safety: 1 };
  const CODE_ACC = { acc_facepaint: 1, acc_foamfinger: 1, acc_vip: 1, acc_tour: 1 };

  function drawHat(ctx, w, id) {
    const f = w.face || 1;
    if (id && !HELMETS[id] && !HARD_HATS[id] && drawImageCosmetic(ctx, w, id)) return;
    if (HELMETS[id]) {                                   // Lightning helmet: fuller dome + bolt + visor
      const [shell, bolt] = HELMETS[id];
      ctx.fillStyle = shell; ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(w.x, w.y - 1, R + 0.5, Math.PI * 1.02, Math.PI * 1.98); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = bolt; ctx.beginPath();
      ctx.moveTo(w.x + 1, w.y - 8); ctx.lineTo(w.x - 2, w.y - 3.5); ctx.lineTo(w.x + 0.5, w.y - 3.5);
      ctx.lineTo(w.x - 1, w.y + 0.5); ctx.lineTo(w.x + 3, w.y - 4.5); ctx.lineTo(w.x + 0.5, w.y - 4.5); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(170,220,255,.55)'; ctx.fillRect(w.x + (f > 0 ? 1 : -7), w.y - 2, 6, 2);   // visor
      return;
    }
    if (id === 'hat_thunderbug') {                       // ThunderBug: blue cap with antennae
      ctx.strokeStyle = '#0b0b10'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(w.x - 2, w.y - 8); ctx.quadraticCurveTo(w.x - 5, w.y - 14, w.x - 6, w.y - 13);
      ctx.moveTo(w.x + 2, w.y - 8); ctx.quadraticCurveTo(w.x + 5, w.y - 14, w.x + 6, w.y - 13); ctx.stroke();
      ctx.fillStyle = '#ffd400'; ctx.beginPath(); ctx.arc(w.x - 6, w.y - 13, 1.5, 0, 7); ctx.arc(w.x + 6, w.y - 13, 1.5, 0, 7); ctx.fill();
      ctx.fillStyle = '#1e5bd8'; ctx.beginPath(); ctx.arc(w.x, w.y - 3, R - 1, Math.PI, 0); ctx.fill();
      ctx.fillRect(w.x + (f > 0 ? -1 : -8), w.y - 3, 9, 2);   // brim
      return;
    }
    // hard hat (default yellow, or the equipped colour)
    ctx.fillStyle = HARD_HATS[id] || '#ffd400';
    ctx.beginPath(); ctx.arc(w.x, w.y - 3, R - 1, Math.PI, 0); ctx.fill();
    ctx.fillRect(w.x - R - 1 + (f > 0 ? 2 : 0), w.y - 3, 2 * R, 2);
    if (id === 'hat_black' || id === 'hat_blue') { ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.arc(w.x, w.y - 3, R - 1, Math.PI, 0); ctx.stroke(); }
  }

  function drawEyes(ctx, w, id) {
    const f = w.face || 1, ex = w.x + f * 3, ey = w.y + 1;
    if (id && !CODE_EYES[id] && drawImageCosmetic(ctx, w, id)) return;
    if (id === 'eyes_sunglasses') {
      ctx.fillStyle = '#0b0b10'; ctx.fillRect(ex - 3, ey - 1.6, 6, 3.2);
      ctx.fillRect(w.x - f * 1, ey - 0.8, f * 2, 1);
      ctx.fillStyle = 'rgba(255,255,255,.6)'; ctx.fillRect(ex - 2, ey - 1.2, 1.2, 0.8);
      return;
    }
    if (id === 'eyes_crossed') {                         // two eyes, pupils pointing at each other
      const e1 = w.x + f * 0.6, e2 = w.x + f * 4.6, ey2 = ey - 0.5;
      ctx.fillStyle = '#fff'; ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.lineWidth = 0.5;
      ctx.beginPath(); ctx.arc(e1, ey2, 2, 0, 7); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.arc(e2, ey2, 2, 0, 7); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#000';
      ctx.beginPath(); ctx.arc(e1 + f * 1.1, ey2 + 0.3, 0.9, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(e2 - f * 1.1, ey2 + 0.3, 0.9, 0, 7); ctx.fill();
      return;
    }
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(ex, ey, 2.2, 0, 7); ctx.fill();
    ctx.fillStyle = '#000'; ctx.beginPath(); ctx.arc(ex + f * 0.8, ey, 1, 0, 7); ctx.fill();
    if (id === 'eyes_sleepy') {                          // heavy eyelid
      ctx.fillStyle = TEAM_COLORS[w.team]; ctx.beginPath(); ctx.arc(ex, ey, 2.4, Math.PI, 0); ctx.fill();
      ctx.strokeStyle = '#000'; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.moveTo(ex - 2.2, ey); ctx.lineTo(ex + 2.2, ey); ctx.stroke();
    } else if (id === 'eyes_angry') {                    // slanted brow
      ctx.strokeStyle = '#000'; ctx.lineWidth = 1.2; ctx.beginPath();
      ctx.moveTo(ex - f * 2.5, ey - 3.6); ctx.lineTo(ex + f * 2.2, ey - 2); ctx.stroke();
    } else if (id === 'eyes_safety') {                   // clear wrap-around lens
      ctx.strokeStyle = 'rgba(210,235,255,.95)'; ctx.lineWidth = 0.8; ctx.fillStyle = 'rgba(180,220,255,.25)';
      ctx.beginPath(); ctx.rect(ex - 3, ey - 2.4, 6, 4.4); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(ex - f * 3, ey - 0.5); ctx.lineTo(w.x - f * 6, ey - 0.5); ctx.stroke();
    }
  }

  function drawAccessory(ctx, w, id) {
    const f = w.face || 1;
    if (id && !CODE_ACC[id]) { drawImageCosmetic(ctx, w, id); return; }
    if (id === 'acc_facepaint') {                        // blue/white stripes on the cheek
      ctx.fillStyle = '#1e4fd8'; ctx.fillRect(w.x + f * 1 - 1, w.y + 3.2, 2, 2.6);
      ctx.fillStyle = '#ffffff'; ctx.fillRect(w.x + f * 3 - 1, w.y + 3.2, 2, 2.6);
      ctx.fillStyle = '#1e4fd8'; ctx.fillRect(w.x + f * 5 - 1, w.y + 3.2, 2, 2.6);
    } else if (id === 'acc_foamfinger') {                // big foam finger held up behind the worm
      const hx = w.x - f * 8, hy = w.y - 1;
      ctx.fillStyle = '#1e4fd8'; ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 0.8;
      ctx.beginPath(); ctx.rect(hx - 3, hy - 1, 6, 6); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.rect(hx - 1.3, hy - 8, 2.6, 7.5); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.fillRect(hx - 2, hy + 1.5, 4, 1);
    } else if (id === 'acc_vip' || id === 'acc_tour') {  // lanyard + credential
      ctx.strokeStyle = id === 'acc_vip' ? '#d4af37' : '#e0352b'; ctx.lineWidth = 0.9;
      const cx = w.x - f * 1.5;
      ctx.beginPath(); ctx.moveTo(cx - 3, w.y - 1); ctx.lineTo(cx, w.y + 2); ctx.lineTo(cx + 3, w.y - 1); ctx.stroke();
      ctx.fillStyle = id === 'acc_vip' ? '#d4af37' : '#111'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 0.5;
      ctx.beginPath(); ctx.rect(cx - 2.5, w.y + 2, 5, 5.5); ctx.fill(); ctx.stroke();
      ctx.fillStyle = id === 'acc_vip' ? '#111' : '#d4af37'; ctx.font = 'bold 2.4px system-ui, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(id === 'acc_vip' ? 'VIP' : 'TOUR', cx, w.y + 5.6);
    }
  }

  // Projectile trails: positions are remembered per projectile on the drawing side only.
  const TRAILED = { tshirt: 1, pyro: 1, gaff: 1, zamboni: 1 };
  const CONFETTI = ['#ff3b6b', '#ffd400', '#3fd0ff', '#7dff3a', '#b46bff'];
  function drawTrail(ctx, p, now, forced) {
    if (!TRAILED[p.w]) return;
    const style = forced || lookOf(p.owner).trail; if (!style) return;
    const tr = p._tr || (p._tr = []);
    const last = tr[tr.length - 1];
    if (!last || Math.abs(last[0] - p.x) + Math.abs(last[1] - p.y) > 2) tr.push([p.x, p.y]);
    if (tr.length > 26) tr.shift();
    const n = tr.length;
    if (style === 'trail_lightning') {
      ctx.strokeStyle = 'rgba(120,220,255,.9)'; ctx.lineWidth = 1.6; ctx.beginPath();
      tr.forEach((q, i) => { const j = ((i * 7919 + (now / 60 | 0)) % 5) - 2; i ? ctx.lineTo(q[0] + j, q[1] - j) : ctx.moveTo(q[0], q[1]); });
      ctx.stroke();
      return;
    }
    for (let i = 0; i < n; i++) {
      const [x, y] = tr[i], a = (i + 1) / n;
      if (style === 'trail_fire') {
        ctx.fillStyle = `rgba(255,${80 + 150 * a | 0},0,${a * 0.7})`; ctx.beginPath(); ctx.arc(x, y, 1 + a * 3, 0, 7); ctx.fill();
      } else if (style === 'trail_spark') {
        if (i % 2) continue;
        ctx.fillStyle = `rgba(255,230,90,${a})`; ctx.fillRect(x - 1, y - 1, 2, 2);
      } else if (style === 'trail_smoke') {
        ctx.fillStyle = `rgba(170,170,180,${a * 0.35})`; ctx.beginPath(); ctx.arc(x, y - (n - i) * 0.3, 2 + (n - i) * 0.25, 0, 7); ctx.fill();
      } else if (style === 'trail_confetti') {
        if (i % 2) continue;
        ctx.fillStyle = CONFETTI[i % CONFETTI.length]; ctx.globalAlpha = a;
        ctx.fillRect(x - 1.2 + Math.sin(i + now / 200) * 2, y - 1.2, 2.4, 2.4); ctx.globalAlpha = 1;
      }
    }
  }

  // ---------- worm (used by matches, observer, and Locker previews) ----------
  function paintWorm(ctx, w, look, now, active) {
    const col = TEAM_COLORS[w.team];
    look = look || {};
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
    if (look.accessory === 'acc_foamfinger') drawAccessory(ctx, w, look.accessory);   // held behind the body
    ctx.fillStyle = col; ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.ellipse(w.x, w.y + 1, R, R, 0, 0, 7); ctx.fill(); ctx.stroke();
    if (look.accessory && look.accessory !== 'acc_foamfinger') drawAccessory(ctx, w, look.accessory);
    drawEyes(ctx, w, look.eyes);
    drawHat(ctx, w, look.hat);          // hats sit on top of eyes
    const f = w.face || 1;
    if (w.rope) { ctx.fillStyle = '#f5c518'; ctx.fillRect(w.x + f * 5 - 3, w.y + 1, 6, 5); }
    if (w.taped) {
      ctx.strokeStyle = 'rgba(150,150,160,.95)'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(w.x - 9, w.y - 6); ctx.lineTo(w.x + 9, w.y + 8); ctx.moveTo(w.x + 9, w.y - 6); ctx.lineTo(w.x - 9, w.y + 8); ctx.stroke();
    }
    const hatTop = 0;   // keep labels clear of the antennae
    ctx.font = 'bold 9px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 3; ctx.strokeStyle = '#000';
    const label = `${w.name} ${w.hp}`, ly = w.y - 14 - hatTop;
    let top = ly + 9;
    if (!w.hideName) { ctx.strokeText(label, w.x, ly); ctx.fillStyle = col; ctx.fillText(label, w.x, ly); top = ly; }
    if (look.title_text) {
      top = top - 9;
      ctx.font = 'italic bold 7px system-ui, sans-serif'; ctx.lineWidth = 2.5;
      ctx.strokeText(look.title_text, w.x, top); ctx.fillStyle = '#ffd77a'; ctx.fillText(look.title_text, w.x, top);
    }
    if (active) {
      const by = top - 18 + Math.sin(now / 150) * 3;
      ctx.fillStyle = '#ffb400'; ctx.beginPath(); ctx.moveTo(w.x - 5, by); ctx.lineTo(w.x + 5, by); ctx.lineTo(w.x, by + 7); ctx.fill();
    }
  }

  // ---------- celebrations (Locker previews + in-match emotes) ----------
  function jag(ctx, x1, y1, x2, y2, seed, amp) {
    const n = 7; ctx.beginPath(); ctx.moveTo(x1, y1);
    for (let i = 1; i < n; i++) {
      const r = Math.sin(seed * 12.9898 + i * 78.233) * 43758.5453, o = ((r - Math.floor(r)) - 0.5) * amp * 2, k = i / n;
      ctx.lineTo(x1 + (x2 - x1) * k, y1 + (y2 - y1) * k + o);
    }
    ctx.lineTo(x2, y2); ctx.stroke();
  }
  function arm(ctx, w, hx, hy) {
    const f = w.face || 1, col = TEAM_COLORS[w.team];
    ctx.strokeStyle = col; ctx.lineWidth = 2.2; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(w.x - f * 5, w.y + 1); ctx.lineTo(hx, hy); ctx.stroke();
    ctx.fillStyle = col; ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 0.8;
    ctx.beginPath(); ctx.arc(hx, hy, 2.4, 0, 7); ctx.fill(); ctx.stroke();
  }
  // Full-frame color wash. In the arena (box.soft) it fades out from the worm instead of filling a hard rectangle.
  function wash(ctx, box, color) {
    if (!box.soft) { ctx.fillStyle = color; ctx.fillRect(0, 0, box.w, box.h); return; }
    const cx = box.w / 2, cy = box.h * 0.6, r = Math.max(box.w, box.h) * 0.75;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, color); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(cx - r, cy - r, 2 * r, 2 * r);
  }
  // t = frame counter (about 30 per second); box = visible area {w, h}
  function celebrate(ctx, w, look, id, t, now, box) {
    const f = w.face || 1, feet = w.y + 7;
    if (id === 'emote_worm') {                                   // Worm Dance: bounce, squash, flip
      const ph = t * 0.35, hop = Math.abs(Math.sin(ph)), s = Math.sin(ph * 2);
      const ww = Object.assign({}, w, { face: Math.sin(t * 0.09) >= 0 ? 1 : -1 });
      ctx.save(); ctx.translate(w.x, feet - hop * 5); ctx.scale(1 + 0.2 * s, 1 - 0.2 * s); ctx.translate(-w.x, -feet);
      paintWorm(ctx, ww, look, now, false); ctx.restore();
      ctx.font = 'bold 7px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#ffd77a';
      for (let i = 0; i < 2; i++) {
        const k = ((t + i * 25) % 50) / 50;
        ctx.globalAlpha = 1 - k; ctx.fillText('♪', w.x + (i ? 16 : -16) + Math.sin(k * 6) * 2, w.y + 2 - k * 16);
      }
      ctx.globalAlpha = 1; return;
    }
    if (id === 'emote_goal') {                                   // Goal: red light + wash, fist pump
      const on = (t % 16) < 8, gx = box.soft ? w.x + 22 : box.w - 10, gy = box.soft ? w.y - 40 : 3;
      wash(ctx, box, `rgba(255,20,20,${on ? 0.2 : 0.05})`);
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      for (const ph of [0, Math.PI]) {
        const a = Math.PI / 2 + Math.sin(t * 0.2 + ph) * 1.3, ex = gx + Math.cos(a) * 40, ey = gy + 5 + Math.sin(a) * 40;
        const g = ctx.createLinearGradient(gx, gy + 5, ex, ey);
        g.addColorStop(0, 'rgba(255,40,40,.55)'); g.addColorStop(1, 'rgba(255,40,40,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(gx, gy + 5);
        ctx.lineTo(ex - Math.sin(a) * 7, ey + Math.cos(a) * 7); ctx.lineTo(ex + Math.sin(a) * 7, ey - Math.cos(a) * 7); ctx.fill();
      }
      ctx.restore();
      ctx.fillStyle = '#555'; ctx.fillRect(gx - 4, gy, 8, 2.5);
      ctx.fillStyle = on ? '#ff2a2a' : '#8a1010'; ctx.beginPath(); ctx.arc(gx, gy + 2.5, 3.5, 0, Math.PI); ctx.fill();
      paintWorm(ctx, w, look, now, false);
      arm(ctx, w, w.x - f * 9, w.y - 6 - Math.abs(Math.sin(t * 0.3)) * 6);
      if (on) {
        const tx = box.soft ? w.x - 14 : 3, ty = box.soft ? w.y - 30 : 9;
        ctx.font = 'bold 8px system-ui, sans-serif'; ctx.textAlign = box.soft ? 'center' : 'left'; ctx.lineWidth = 2; ctx.strokeStyle = '#000';
        ctx.strokeText('GOAL!', tx, ty); ctx.fillStyle = '#ff3b3b'; ctx.fillText('GOAL!', tx, ty);
      }
      return;
    }
    if (id === 'emote_tesla') {                                  // Tesla coils drop in, blackout, then fire
      const e = 1 - Math.pow(1 - Math.min(1, t / 30), 3), ty = -8 + w.y * e, firing = t > 38;
      paintWorm(ctx, w, look, now, false);
      if (t > 30) wash(ctx, box, t < 38 ? 'rgba(0,0,0,.6)' : 'rgba(0,0,12,.35)');
      for (const cx of [w.x - 24, w.x + 24]) {
        ctx.strokeStyle = '#777'; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.moveTo(cx, 0); ctx.lineTo(cx, ty - 14); ctx.stroke();
        ctx.fillStyle = '#2a2a33'; ctx.fillRect(cx - 3, ty - 14, 6, 2);
        ctx.fillStyle = '#b86b2a'; ctx.fillRect(cx - 2, ty - 12, 4, 10);
        ctx.fillStyle = '#e8a060'; for (let k = ty - 12; k < ty - 2; k += 1.6) ctx.fillRect(cx - 2, k, 4, 0.6);
        ctx.fillStyle = '#c9ced8'; ctx.beginPath(); ctx.ellipse(cx, ty, 5, 2.2, 0, 0, 7); ctx.fill();
      }
      if (firing) {
        const seed = Math.floor(t / 2);
        ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round';
        for (const cx of [w.x - 24, w.x + 24]) {
          const g = ctx.createRadialGradient(cx, ty, 0, cx, ty, 9);
          g.addColorStop(0, 'rgba(150,190,255,.6)'); g.addColorStop(1, 'rgba(150,190,255,0)');
          ctx.fillStyle = g; ctx.fillRect(cx - 9, ty - 9, 18, 18);
        }
        ctx.strokeStyle = 'rgba(160,200,255,.95)'; ctx.lineWidth = 1.1; jag(ctx, w.x - 19, ty, w.x + 19, ty, seed, 3);
        ctx.strokeStyle = 'rgba(230,240,255,.85)'; ctx.lineWidth = 0.6; jag(ctx, w.x - 19, ty, w.x + 19, ty, seed + 5, 4);
        ctx.strokeStyle = 'rgba(160,200,255,.8)';
        jag(ctx, w.x - 24, ty + 2, w.x - 24 + ((seed % 5) - 2) * 3, feet, seed + 9, 2);
        jag(ctx, w.x + 24, ty + 2, w.x + 24 - ((seed % 3) - 1) * 3, feet, seed + 13, 2);
        ctx.restore();
      }
      if (t >= 38 && t < 41) wash(ctx, box, 'rgba(255,255,255,.55)');
      return;
    }
    if (id === 'emote_rock') {                                   // Rock & Roll: spotlight, sparklers, headbang, horns
      const hue = (t * 6) % 360, g = ctx.createLinearGradient(w.x, 0, w.x, feet);
      g.addColorStop(0, `hsla(${hue},90%,60%,0)`); g.addColorStop(1, `hsla(${hue},90%,60%,.4)`);
      ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(w.x - 3, 0); ctx.lineTo(w.x + 3, 0); ctx.lineTo(w.x + 16, feet); ctx.lineTo(w.x - 16, feet); ctx.fill();
      const sp = box.soft ? [w.x - 30, w.x + 30] : [6, box.w - 6];
      for (const sx of sp) for (let i = 0; i < 7; i++) {
        const k = ((t * 1.5 + i * 9) % 30) / 30, x = sx + Math.sin(i * 2.1) * k * 8, y = feet - k * 22 + k * k * 10;
        ctx.fillStyle = `rgba(255,${190 + i * 9},80,${1 - k})`; ctx.fillRect(x - 0.7, y - 0.7, 1.4, 1.4);
      }
      const bang = Math.sin(t * 0.45);
      ctx.save(); ctx.translate(w.x, feet); ctx.rotate(bang * 0.22); ctx.translate(-w.x, -feet);
      paintWorm(ctx, w, look, now, false); ctx.restore();
      const hx = w.x - f * 9, hy = w.y - 7 + bang * 1.5;
      arm(ctx, w, hx, hy);
      ctx.strokeStyle = TEAM_COLORS[w.team]; ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.moveTo(hx - 1.2, hy - 1.5); ctx.lineTo(hx - 1.8, hy - 5.5); ctx.moveTo(hx + 1.2, hy - 1.5); ctx.lineTo(hx + 1.8, hy - 5.5); ctx.stroke();
      return;
    }
    paintWorm(ctx, w, look, now, false);
  }

  // ---------- in-match emotes: knockouts and wins ----------
  // Detected from what happens on screen while a turn plays, so the game, observer, and Plays of the Week
  // all get them. Draw-only: worm positions, HP, and replays are never touched.
  const EMOTE_MS = 4000;                                     // each emote plays for about 4 seconds
  const EMO_BOX = { w: 160, h: 96, soft: true }, EMO_X = 80, EMO_Y = 81;
  function trackEmotes(st, activeId, now) {
    const E = st._emo || (st._emo = { prev: null, pending: [], active: {} });
    const alive = {}, byId = {};
    st.worms.forEach(w => { alive[w.id] = !!w.alive; byId[w.id] = w; });
    if (E.prev) {
      // Only count changes that happen during play (an explosion, splash, or damage number is on screen).
      // Loading a match or skipping replays changes worms without effects, so it never triggers emotes.
      if (st.fx.length || st.proj.length) {
        const shooter = byId[activeId];
        const ko = shooter && st.worms.some(w => E.prev[w.id] && !w.alive && w.team !== shooter.team);
        if (ko && E.pending.indexOf(activeId) < 0) E.pending.push(activeId);
        const before = new Set(st.worms.filter(w => E.prev[w.id]).map(w => w.team));
        const after = new Set(st.worms.filter(w => w.alive).map(w => w.team));
        if (before.size >= 2 && after.size === 1) {              // that shot won the match
          const team = after.values().next().value;
          st.worms.forEach(w => { if (w.alive && w.team === team && E.pending.indexOf(w.id) < 0) E.pending.push(w.id); });
        }
      }
    }
    E.prev = alive;
    // Start once everything has landed.
    if (E.pending.length && !st.proj.length && !st.worms.some(w => w.alive && (w.air || w.rope))) {
      E.pending.forEach(id => {
        const w = byId[id], emote = lookOf(id).emote;
        if (w && w.alive && emote) E.active[id] = { emote, start: now };
      });
      E.pending = [];
    }
    for (const id in E.active) if (now - E.active[id].start >= EMOTE_MS) delete E.active[id];
  }
  function drawEmote(ctx, w, em, now) {
    const t = Math.max(0, Math.min(119, Math.floor((now - em.start) / 33)));
    ctx.save(); ctx.translate(w.x - EMO_X, w.y - EMO_Y);
    celebrate(ctx, Object.assign({}, w, { x: EMO_X, y: EMO_Y }), lookOf(w.id), em.emote, t, now, EMO_BOX);
    ctx.restore();
  }
  // True while an emote is playing (or about to), so pages can wait before moving on.
  function emoting(st) {
    const E = st && st._emo;
    if (!E) return false;
    return Object.keys(E.active).length > 0 || E.pending.some(id => !!lookOf(id).emote);
  }
  // Where the camera should look during an emote.
  function emoteFocus(st) {
    const E = st && st._emo; if (!E) return null;
    const ids = Object.keys(E.active); if (!ids.length) return null;
    const w = st.worms.find(x => String(x.id) === ids[0]);
    return w ? { x: w.x, y: w.y - 20 } : null;
  }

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
    // Centerhung board: live mini-view of the arena, masked to the screen pixels that are still standing.
    const BQ = 2, STRIP = 22;                           // board canvas resolution multiplier; caption strip height (world units)
    let boardCv = null, maskCv = null, thumbCv = null;
    function setupBoard() {
      const b = lay && lay.board;
      if (!b) { boardCv = maskCv = thumbCv = null; return; }
      boardCv = canvas(b.sw * BQ, b.sh * BQ); maskCv = canvas(b.sw * BQ, b.sh * BQ);
      thumbCv = canvas(b.sw * BQ, Math.round(b.sw * BQ * H / W));
    }
    function rebuildBoard(st) {                         // after any terrain change: screen mask + terrain thumbnail
      const b = lay && lay.board; if (!b || !maskCv) return;
      const one = canvas(b.sw, b.sh), oc = one.getContext('2d'), id = oc.createImageData(b.sw, b.sh);
      for (let y = 0; y < b.sh; y++) for (let x = 0; x < b.sw; x++)
        if (st.m[(b.sy + y) * W + b.sx + x] === T.BOARD) id.data[(y * b.sw + x) * 4 + 3] = 255;
      oc.putImageData(id, 0, 0);
      const mc = maskCv.getContext('2d'); mc.clearRect(0, 0, maskCv.width, maskCv.height);
      mc.imageSmoothingEnabled = false; mc.drawImage(one, 0, 0, maskCv.width, maskCv.height);
      const tc = thumbCv.getContext('2d'); tc.clearRect(0, 0, thumbCv.width, thumbCv.height);
      tc.drawImage(terrCv, 0, 0, W, H, 0, 0, thumbCv.width, thumbCv.height);
    }
    function drawBoard(ctx, st, now, activeId) {
      const b = lay && lay.board; if (!b || !boardCv) return;
      const g = boardCv.getContext('2d'), bw = boardCv.width, bh = boardCv.height, strip = STRIP * BQ, vh = bh - strip;
      const mj = lay.map === 'monster_jam';
      g.globalCompositeOperation = 'source-over';
      g.fillStyle = mj ? '#120a04' : '#06102a'; g.fillRect(0, 0, bw, bh);
      const s = Math.min(bw / W, vh / H), tw = W * s, th = H * s, ox = (bw - tw) / 2, oy = (vh - th) / 2;
      g.globalAlpha = 0.95; g.drawImage(thumbCv, ox, oy, tw, th); g.globalAlpha = 1;
      g.fillStyle = mj ? 'rgba(120,70,30,.8)' : 'rgba(120,160,255,.6)'; g.fillRect(ox, oy + PIT * s, tw, Math.max(1, (H - PIT) * s));
      for (const p of st.proj) { g.fillStyle = '#fff'; g.fillRect(ox + p.x * s - 2, oy + p.y * s - 2, 4, 4); }
      for (const w of st.worms) {
        if (!w.alive) continue;
        const x = ox + w.x * s, y = oy + w.y * s, act = w.id === activeId;
        g.fillStyle = TEAM_COLORS[w.team]; g.beginPath(); g.arc(x, y, act ? 5 : 4, 0, 7); g.fill();
        if (act && (now / 300 | 0) % 2) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke(); }
      }
      // caption strip
      g.fillStyle = mj ? '#ff7a00' : '#0c6de9'; g.fillRect(0, vh, bw, strip);
      g.fillStyle = mj ? '#140800' : '#ffffff'; g.font = `bold ${14 * BQ / 2 * 1.3 | 0}px system-ui, sans-serif`; g.textBaseline = 'middle';
      const alive = st.worms.filter(w => w.alive);
      if (mj) {
        g.textAlign = 'left'; g.fillText('MONSTER JAM', 8, vh + strip / 2);
        g.textAlign = 'right'; g.fillText(alive.length + ' CREW LEFT', bw - 8, vh + strip / 2);
      } else {
        const teams = {};
        st.worms.forEach(w => { const t = teams[w.team] || (teams[w.team] = { hp: 0, max: 0 }); t.hp += w.alive ? w.hp : 0; t.max += w.maxHp; });
        let best = null; for (const k in teams) if (!best || teams[k].hp / teams[k].max > teams[best].hp / teams[best].max) best = k;
        g.textAlign = 'left'; g.fillText('SCORE', 8, vh + strip / 2);
        if (best !== null) {
          const sc = (10 * teams[best].hp / teams[best].max).toFixed(3);
          g.textAlign = 'right'; g.fillStyle = TEAM_COLORS[best]; g.fillText(L.TEAM_NAMES[best].toUpperCase(), bw - 8 - g.measureText(' ' + sc).width, vh + strip / 2);
          g.fillStyle = '#fff'; g.fillText(' ' + sc, bw - 8, vh + strip / 2);
        }
      }
      // LED texture
      g.fillStyle = 'rgba(0,0,0,.28)';
      for (let y = 0; y < bh; y += 3) g.fillRect(0, y, bw, 1);
      g.globalCompositeOperation = 'destination-in'; g.drawImage(maskCv, 0, 0); g.globalCompositeOperation = 'source-over';
      ctx.drawImage(boardCv, b.sx, b.sy, b.sw, b.sh);
    }

    // ---------- background (decor only, no collision) ----------
    function crowd(b, rnd, far, near, topFar, topNear, tint) {   // upper-deck crowd wedge
      b.fillStyle = tint; b.beginPath(); b.moveTo(far, topFar); b.lineTo(near, topNear); b.lineTo(near, FLOOR); b.lineTo(far, FLOOR); b.closePath(); b.fill();
      for (let row = 0; row < 22; row++) for (let i = 0; i < 50; i++) {
        const t = rnd(), x = far + (near - far) * t, top = topFar + (topNear - topFar) * t, y = top + row * ((FLOOR - 60 - top) / 22) + rnd() * 6;
        const phone = rnd() < 0.05;
        b.fillStyle = phone ? 'rgba(255,255,230,0.8)' : `rgba(${140 + rnd() * 100},${120 + rnd() * 80},${150 + rnd() * 90},${0.08 + rnd() * 0.14})`;
        b.fillRect(x, y, phone ? 2 : 3, phone ? 2 : 3);
      }
    }
    function bgMonsterJam(st) {
      const b = bgCv.getContext('2d'), rnd = L.rng((st.seed ^ 0x2468ace) >>> 0);
      const g = b.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#05060c'); g.addColorStop(0.6, '#1a0f0a'); g.addColorStop(1, '#2a160a');
      b.fillStyle = g; b.fillRect(0, 0, W, H);
      b.strokeStyle = 'rgba(255,255,255,0.05)'; b.lineWidth = 2;
      for (let x = 0; x < W; x += 140) { b.beginPath(); b.moveTo(x, 0); b.lineTo(x + 70, 40); b.lineTo(x + 140, 0); b.stroke(); }
      crowd(b, rnd, 0, lay.standL + 260, 120, 330, 'rgba(40,24,16,0.9)');
      crowd(b, rnd, W, lay.standR - 260, 120, 330, 'rgba(40,24,16,0.9)');
      for (const tx of [lay.standL + 120, lay.standR - 130]) {          // light towers
        b.fillStyle = '#2a2d38'; b.fillRect(tx, 90, 10, FLOOR - 90);
        b.fillStyle = '#3a3d48'; b.fillRect(tx - 30, 80, 70, 22);
        for (let k = 0; k < 5; k++) { b.fillStyle = 'rgba(255,240,200,0.9)'; b.fillRect(tx - 26 + k * 13, 84, 9, 14); }
      }
      // dasher wall with signage behind the dirt
      const panels = ['MONSTER JAM', 'LOAD-IN WARS', 'MUD PIT', 'CREW TRUCKS', 'MONSTER JAM'];
      for (let x = lay.standL, i = 0; x < lay.standR; x += 220, i++) {
        b.fillStyle = i % 2 ? '#ff7a00' : '#1c1c22'; b.fillRect(x, FLOOR - 140, 216, 40);
        b.fillStyle = i % 2 ? '#140800' : '#ff7a00'; b.font = 'bold 20px system-ui, sans-serif'; b.textAlign = 'center';
        b.fillText(panels[i % panels.length], x + 108, FLOOR - 113);
      }
      // pennant strings
      b.lineWidth = 1;
      for (let s2 = 0; s2 < 2; s2++) {
        const y0 = 170 + s2 * 90; b.strokeStyle = 'rgba(200,200,210,0.25)'; b.beginPath(); b.moveTo(lay.standL, y0); b.quadraticCurveTo(W / 2, y0 + 60, lay.standR, y0); b.stroke();
        for (let i = 0; i <= 30; i++) {
          const t = i / 30, x = lay.standL + (lay.standR - lay.standL) * t, y = y0 + 120 * t * (1 - t) * 1;
          b.fillStyle = ['#ff7a00', '#ffd400', '#e0352b', '#2f6fd6'][i % 4]; b.beginPath(); b.moveTo(x - 5, y); b.lineTo(x + 5, y); b.lineTo(x, y + 12); b.fill();
        }
      }
    }
    function bgGymnastics(st) {
      const b = bgCv.getContext('2d'), rnd = L.rng((st.seed ^ 0x13579bd) >>> 0);
      const g = b.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#060a18'); g.addColorStop(0.6, '#0e1a3a'); g.addColorStop(1, '#16244a');
      b.fillStyle = g; b.fillRect(0, 0, W, H);
      b.strokeStyle = 'rgba(255,255,255,0.06)'; b.lineWidth = 2;
      for (let x = 0; x < W; x += 110) { b.beginPath(); b.moveTo(x, 0); b.lineTo(x + 55, 50); b.lineTo(x + 110, 0); b.stroke(); }
      b.beginPath(); b.moveTo(0, 50); b.lineTo(W, 50); b.stroke();
      crowd(b, rnd, 0, lay.standL + 240, 110, 320, 'rgba(22,30,62,0.9)');
      crowd(b, rnd, W, lay.standR - 240, 110, 320, 'rgba(22,30,62,0.9)');
      // apparatus banners on the back wall
      b.textAlign = 'center';
      for (const [x, , text] of lay.labels) {
        b.fillStyle = 'rgba(80,90,110,0.6)'; b.fillRect(x - 1, 50, 2, FLOOR - 320 - 50);
        b.fillStyle = '#0c6de9'; b.fillRect(x - 46, FLOOR - 320, 92, 30);
        b.fillStyle = '#ffffff'; b.font = 'bold 16px system-ui, sans-serif'; b.fillText(text, x, FLOOR - 299);
      }
      b.fillStyle = 'rgba(255,255,255,0.07)'; b.font = 'bold 90px system-ui, sans-serif'; b.fillText('GYMNASTICS', W / 2, FLOOR - 150);
    }
    function buildBg(st) {
      lay = st.layout;
      setupBoard();
      if (lay.map === 'monster_jam') return bgMonsterJam(st);
      if (lay.map === 'gymnastics') return bgGymnastics(st);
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
        case T.DIRT: {
          const k = y % 34 < 2 ? 12 : 0, sp = (n > 13) ? 22 : 0;
          if (top < 3) { out[0] = 78 + n; out[1] = 52 + (n >> 1); out[2] = 30; }
          else { out[0] = 112 + n - k + sp; out[1] = 76 + (n >> 1) - k + (sp >> 1); out[2] = 44 - (k >> 1); }
          break;
        }
        case T.CAR: {
          const pal = [[168, 44, 40], [46, 96, 160], [206, 172, 42], [58, 124, 64], [130, 130, 140]];
          const c = pal[(((x / 64) | 0) * 7 + ((y / 20) | 0) * 3) % 5];
          if (y % 20 < 1 || top < 1) { out[0] = 25; out[1] = 25; out[2] = 30; }
          else if (n > 13) { out[0] = 120; out[1] = 62; out[2] = 30; }          // rust
          else if (y % 20 < 7 && x % 64 > 30 && x % 64 < 52) { out[0] = 150; out[1] = 190; out[2] = 210; }   // window
          else { out[0] = c[0] + (n >> 1); out[1] = c[1] + (n >> 1); out[2] = c[2] + (n >> 1); }
          break;
        }
        case T.TIRE:
          if ((x + y) % 7 < 2) { out[0] = 52; out[1] = 52; out[2] = 58; } else { out[0] = 20 + (n >> 1); out[1] = 20 + (n >> 1); out[2] = 24; }
          break;
        case T.MAT:
          if (top < 3) { out[0] = 120; out[1] = 180; out[2] = 255; }
          else if (x % 60 < 1) { out[0] = 20; out[1] = 60; out[2] = 150; }
          else { out[0] = 30 + n; out[1] = 96 + n; out[2] = 210; }
          break;
        case T.BEAM:
          if (top < 2) { out[0] = 226; out[1] = 200; out[2] = 160; } else { out[0] = 186 + (n >> 1); out[1] = 152 + (n >> 1); out[2] = 112; }
          break;
        case T.BOARD:
          if (x % 3 === 0 || y % 3 === 0) { out[0] = 4; out[1] = 4; out[2] = 8; } else { out[0] = 14; out[1] = 16; out[2] = 24; }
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
      rebuildBoard(st);
    }
    function sync(st) {
      if (st.layout !== lay) { buildBg(st); st.dirty = true; }
      if (st.dirty) { redraw(st, 0, 0, W, H); st.dirty = false; st.dirtyR = null; }
      else if (st.dirtyR) { const r = st.dirtyR; redraw(st, r[0], r[1], r[2], r[3]); st.dirtyR = null; }
    }

    // ---------- sprites ----------
    const drawWorm = (ctx, w, now, active) => paintWorm(ctx, w, lookOf(w.id), now, active);

    function drawProj(ctx, p, now) {
      drawTrail(ctx, p, now);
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
      if (lay.map === 'monster_jam' || lay.map === 'gymnastics') return beamsAlt(ctx, now);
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

    function beamsAlt(ctx, now) {
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      const cone = (x, y, tx, ty, spread, c, a) => {
        const g = ctx.createLinearGradient(x, y, tx, ty);
        g.addColorStop(0, `rgba(${c},${a})`); g.addColorStop(1, `rgba(${c},0)`);
        const dx = tx - x, dy = ty - y, len = Math.hypot(dx, dy) || 1, nx = -dy / len * spread, ny = dx / len * spread;
        ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(tx + nx, ty + ny); ctx.lineTo(tx - nx, ty - ny); ctx.fill();
      };
      if (lay.map === 'monster_jam') {
        const towers = [lay.standL + 125, lay.standR - 125];
        towers.forEach((x, i) => {
          for (let k = 0; k < 2; k++) {
            const tx = W / 2 + Math.sin(now / 2300 + i * 2 + k * 1.7) * 600 * (i ? -1 : 1);
            cone(x, 92, tx, FLOOR, 90, '255,235,190', 0.13);
          }
        });
      } else {
        lay.labels.forEach((l, i) => cone(l[0] + Math.sin(now / 1900 + i) * 30, 0, l[0], FLOOR, 70, i % 2 ? '170,200,255' : '255,255,255', 0.09));
      }
      ctx.restore();
    }
    function drawPit(ctx, now) {
      if (lay.map === 'monster_jam' || lay.map === 'gymnastics') return drawPitAlt(ctx, now);
      const pg = ctx.createLinearGradient(0, PIT, 0, H); pg.addColorStop(0, '#2b1a55'); pg.addColorStop(1, '#0a0716');
      ctx.fillStyle = pg; ctx.fillRect(-2000, PIT, W + 4000, H - PIT + 400);
      ctx.strokeStyle = 'rgba(160,120,255,.6)'; ctx.lineWidth = 2; ctx.beginPath();
      for (let x = -40; x <= W + 40; x += 10) ctx.lineTo(x, PIT + Math.sin(x / 40 + now / 500) * 2);
      ctx.stroke();
      ctx.font = 'bold 12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(210,190,255,.75)';
      ctx.fillText('THE PIT', lay.pitX + lay.pitW / 2, PIT - 6);
    }

    function drawPitAlt(ctx, now) {
      const mj = lay.map === 'monster_jam';
      const pg = ctx.createLinearGradient(0, PIT, 0, H);
      pg.addColorStop(0, mj ? '#3a2414' : '#16244a'); pg.addColorStop(1, mj ? '#120904' : '#060a18');
      ctx.fillStyle = pg; ctx.fillRect(-2000, PIT, W + 4000, H - PIT + 400);
      if (!mj) {                                                  // foam cubes in the pit
        const cols = ['#ff5a7a', '#ffd400', '#3fd0ff', '#7dff3a', '#b46bff', '#ff9a3a'];
        for (let row = 0; row < 3; row++) for (let x = lay.pitX + (row % 2) * 6; x < lay.pitX + lay.pitW - 10; x += 13) {
          const k = (x * 7 + row * 13) % cols.length, y = PIT - 12 - row * 11 + Math.sin(now / 600 + x) * 1.2;
          ctx.fillStyle = cols[k]; ctx.save(); ctx.translate(x + 6, y + 5); ctx.rotate(((x * 31 + row * 7) % 9 - 4) * 0.06);
          ctx.fillRect(-6, -5, 12, 10); ctx.restore();
        }
      }
      ctx.strokeStyle = mj ? 'rgba(170,120,70,.7)' : 'rgba(140,180,255,.6)'; ctx.lineWidth = 2; ctx.beginPath();
      for (let x = -40; x <= W + 40; x += 10) ctx.lineTo(x, PIT + Math.sin(x / 40 + now / (mj ? 900 : 500)) * 2);
      ctx.stroke();
      ctx.font = 'bold 12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = mj ? 'rgba(255,190,120,.8)' : 'rgba(210,225,255,.8)';
      ctx.fillText(mj ? 'MUD PIT' : 'FOAM PIT', lay.pitX + lay.pitW / 2, mj ? PIT - 6 : FLOOR + 14);
    }
    // Draws the world through the camera. Leaves the world transform applied for overlays.
    function draw(ctx, st, now, o) {
      sync(st);
      trackEmotes(st, o.activeId, now);
      const { cam, VW, VH } = o;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#03040a'; ctx.fillRect(0, 0, VW, VH);
      ctx.setTransform(cam.z, 0, 0, cam.z, VW / 2 - cam.x * cam.z, VH / 2 - cam.y * cam.z);
      ctx.drawImage(bgCv, 0, 0);
      beams(ctx, now);
      ctx.drawImage(terrCv, 0, 0);
      drawPit(ctx, now);
      drawBoard(ctx, st, now, o.activeId);
      const emo = st._emo ? st._emo.active : {};
      for (const w of st.worms) {
        const em = emo[w.id];
        if (em && w.alive) drawEmote(ctx, w, em, now); else drawWorm(ctx, w, now, w.id === o.activeId);
      }
      for (const p of st.proj) drawProj(ctx, p, now);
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

    return { draw, drawHud, terrain: terrCv, emoting, emoteFocus };
  }

  root.LoadInRender = { create, fitZoom, clampCam, toWorld, toScreen, refreshLooks, paintWorm, paintTrail: drawTrail, celebrate, emoting, emoteFocus };
})(window);
