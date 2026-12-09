#!/usr/bin/env python3
"""Load-In Wars: Plays of the Week at most once every 2 hours on the TV.
Run from ~/loadin-wars:  python3 patch_tv_pow.py
Backs up static/tv.html as static/tv.html.bak-pow (once)."""
import os, re, shutil, sys
P = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static", "tv.html")
src = open(P, encoding="utf-8").read()
if "POW_MIN" in src:
    print("tv.html already patched"); sys.exit(0)
EDITS = [
 ("leave Plays of the Week out of the break",
  "min. minutes between Plays of the Week (default 120; pow=0 = off)"),
 ("var USE_POW = qs.get('pow') !== '0';",
  "var POW_MIN = qs.get('pow') != null ? Math.max(0, +qs.get('pow') || 0) : 120;   // minutes between Plays of the Week; 0 = off\n"
  "    var POW_KEY = 'lw_tv_last_pow';\n"
  "    function lastPow() { try { return +localStorage.getItem(POW_KEY) || 0; } catch (e) { return 0; } }\n"
  "    function markPow() { try { localStorage.setItem(POW_KEY, String(Date.now())); } catch (e) {} }\n"
  "    function powDue() { return POW_MIN > 0 && Date.now() - lastPow() >= POW_MIN * 60000; }"),
 ("if (USE_POW) SEGMENTS.push({ id: 'pow', url: '/pow.html?embed=1', max: 5 * 60000 });",
  "var POW_SEG = { id: 'pow', url: '/pow.html?embed=1', max: 5 * 60000 };   // added to a break only when due (see powDue)"),
 ("brk = { queue: SEGMENTS.slice(),",
  "brk = { queue: SEGMENTS.slice().concat(powDue() ? [POW_SEG] : []),"),
 ("SEGMENTS.forEach(function (s) { $(s.id).classList.toggle('off', !(m === 'break' && visible === s.id)); });",
  "SEGMENTS.concat([POW_SEG]).forEach(function (s) { $(s.id).classList.toggle('off', !(m === 'break' && visible === s.id)); });"),
]
RE_READY = re.compile(r"(if \(d\.state === 'ready'\) \{[ \t]*\r?\n([ \t]*)brk\.shown = true;)")
missing = [a for a, _ in EDITS if src.count(a) != 1]
if len(RE_READY.findall(src)) != 1: missing.append("if (d.state === 'ready') { brk.shown = true;")
if missing:
    print("tv.html doesn't match the expected version; nothing changed. Unmatched:")
    for a in missing: print("  " + a.splitlines()[0].strip())
    sys.exit(1)
for a, b in EDITS: src = src.replace(a, b)
src = RE_READY.sub(lambda m: m[1] + "\n" + m[2] + "if (seg.id === 'pow') markPow();   // start the 2-hour clock once it is actually on screen", src)
if not os.path.exists(P + ".bak-pow"): shutil.copy2(P, P + ".bak-pow")
open(P, "w", encoding="utf-8").write(src)
print("tv.html updated: Plays of the Week at most every 120 minutes (override with ?pow=N, ?pow=0 = off)")
