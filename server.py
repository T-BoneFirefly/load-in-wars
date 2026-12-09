#!/usr/bin/env python3
"""Load-In Wars — async turn-based artillery server (stdlib only).

Runs alongside the stats relay. Default port 8090 (stats relay uses 8080).
Env vars:
  LOADIN_PORT     port to listen on (default 8090)
  LOADIN_DB       sqlite file path (default ./loadin.db)
  LOADIN_WEBHOOK  optional Teams Workflows webhook URL for turn pings
  LOADIN_URL      optional base URL used in pings (e.g. http://192.168.1.50:8090)
"""
import hashlib
import json
import os
import random
import secrets
import sqlite3
import threading
import time
import urllib.request
import progression
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

HERE = os.path.dirname(os.path.abspath(__file__))
PORT = int(os.environ.get("LOADIN_PORT", "8090"))
DB = os.environ.get("LOADIN_DB", os.path.join(HERE, "loadin.db"))
WEBHOOK = os.environ.get("LOADIN_WEBHOOK", "").strip()
BASE_URL = os.environ.get("LOADIN_URL", "").strip()
STATIC = os.path.join(HERE, "static")
TEAM_NAMES = ["Red", "Blue", "Green", "Gold", "Purple", "Orange", "Teal", "Pink"]
MAX_PLAYERS = 8
GAME_VERSION = 3  # bump when the turn format changes
# Arenas: key -> (display name, map_unlocks name or None = always available)
ARENAS = {"loadin": ("Load-In", None), "monster_jam": ("Monster Jam", "Monster Jam"), "gymnastics": ("Gymnastics", "Gymnastics")}
LOCK = threading.Lock()


# ---------------- database ----------------
def db():
    conn = sqlite3.connect(DB, timeout=10)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    with db() as c:
        c.executescript(
            """
            CREATE TABLE IF NOT EXISTS players(
              id INTEGER PRIMARY KEY, name TEXT UNIQUE COLLATE NOCASE,
              salt TEXT, pin_hash TEXT, key TEXT UNIQUE);
            CREATE TABLE IF NOT EXISTS matches(
              id INTEGER PRIMARY KEY, name TEXT, seed INTEGER, config TEXT,
              status TEXT, winner INTEGER, current INTEGER,
              created REAL, turn_started REAL);
            CREATE TABLE IF NOT EXISTS turns(
              match_id INTEGER, idx INTEGER, player_id INTEGER, data TEXT, created REAL,
              PRIMARY KEY(match_id, idx));
            CREATE TABLE IF NOT EXISTS notes(
              match_id INTEGER, team INTEGER, text TEXT, updated REAL,
              PRIMARY KEY(match_id, team));
            CREATE TABLE IF NOT EXISTS player_tokens(
  	      player_id INTEGER,
	      token_type TEXT,
  	      amount INTEGER DEFAULT 0,
	      PRIMARY KEY(player_id, token_type));
	    CREATE TABLE IF NOT EXISTS cosmetics(
  	      id TEXT PRIMARY KEY,
  	      name TEXT,
  	      category TEXT,
  	      cost INTEGER,
  	      currency_type TEXT);
	    CREATE TABLE IF NOT EXISTS player_inventory(
  	      player_id INTEGER,
  	      cosmetic_id TEXT,
  	      equipped INTEGER DEFAULT 0,
  	      unlocked_at REAL,
  	      PRIMARY KEY(player_id, cosmetic_id));
	    CREATE TABLE IF NOT EXISTS player_trello_links(
  	      player_id INTEGER PRIMARY KEY,
  	      trello_member_id TEXT,
  	      trello_username TEXT,
  	      linked_at REAL);
	    CREATE TABLE IF NOT EXISTS reward_log(
  	      id INTEGER PRIMARY KEY,
  	      player_id INTEGER,
  	      description TEXT,
  	      created REAL);
	    CREATE TABLE IF NOT EXISTS processed_rewards(
  	      reward_id TEXT PRIMARY KEY,
  	      player_id INTEGER,
  	      created REAL);
	    CREATE TABLE IF NOT EXISTS crew_progress(
	      key TEXT PRIMARY KEY,
	      value INTEGER);
	    CREATE TABLE IF NOT EXISTS map_unlocks(
  	      map_name TEXT PRIMARY KEY,
  	      unlocked INTEGER DEFAULT 0,
  	      unlocked_at REAL);
            """
        )
        progression.seed(c)

        # Matches from older game versions can't be replayed by the new client: close them out.
        for m in c.execute("SELECT id, config FROM matches WHERE status='active'").fetchall():
            if json.loads(m["config"]).get("v", 1) < GAME_VERSION:
                c.execute("UPDATE matches SET status='over', winner=-1, current=NULL WHERE id=?", (m["id"],))


def arena_list(c, me):
    """Every arena with its unlock status. Admins can use locked arenas for testing."""
    admin = progression.is_admin(me)
    out = []
    for key, (name, unlock) in ARENAS.items():
        unlocked = True
        if unlock:
            r = c.execute("SELECT unlocked FROM map_unlocks WHERE map_name=?", (unlock,)).fetchone()
            unlocked = bool(r and r[0])
        out.append({"key": key, "name": name, "unlocked": unlocked, "available": unlocked or admin,
                    "admin_only": (not unlocked) and admin})
    return out
def hash_pin(salt, pin):
    return hashlib.sha256((salt + ":" + pin).encode()).hexdigest()


# ---------------- game rules ----------------
def alive_map(cfg, turns):
    alive = {p["id"]: True for p in cfg["roster"]}
    for t in reversed(turns):
        worms = t["data"].get("worms")
        if worms:
            for w in worms:
                alive[w["id"]] = bool(w.get("alive"))
            break
    return alive


def next_player(cfg, turns, alive):
    """Teams rotate; within a team, surviving members rotate. Eliminated = out."""
    roster, order = cfg["roster"], cfg["team_order"]
    alive_teams = [t for t in order if any(p["team"] == t and alive[p["id"]] for p in roster)]
    if len(alive_teams) <= 1:
        return None
    history = [t["player_id"] for t in turns]
    team_of = {p["id"]: p["team"] for p in roster}
    if not history:
        team = alive_teams[0]
    else:
        i = order.index(team_of[history[-1]])
        team = next(order[(i + k) % len(order)] for k in range(1, len(order) + 1)
                    if order[(i + k) % len(order)] in alive_teams)
    members = [p["id"] for p in roster if p["team"] == team]
    prev = [pid for pid in history if pid in members]
    start = members.index(prev[-1]) + 1 if prev else 0
    for k in range(len(members)):
        pid = members[(start + k) % len(members)]
        if alive[pid]:
            return pid
    return None


def finish_or_advance(c, match, cfg, turns, now, host):
    alive = alive_map(cfg, turns)
    nxt = next_player(cfg, turns, alive)
    if nxt is None:
        teams_alive = {p["team"] for p in cfg["roster"] if alive[p["id"]]}
        winner = teams_alive.pop() if len(teams_alive) == 1 else -1
        c.execute("UPDATE matches SET status='over', winner=?, current=NULL WHERE id=?", (winner, match["id"]))
        label = f"Team {TEAM_NAMES[winner]} wins!" if winner >= 0 else "It's a draw!"
        notify(f"🏁 **{match['name']}** is over. {label}", host, match["id"])
    else:
        c.execute("UPDATE matches SET current=?, turn_started=? WHERE id=?", (nxt, now, match["id"]))
        p = next(p for p in cfg["roster"] if p["id"] == nxt)
        mates = [q["name"] for q in cfg["roster"] if q["team"] == p["team"] and q["id"] != nxt and alive[q["id"]]]
        extra = f" (teammates: {', '.join(mates)})" if mates else ""
        notify(f"🎯 **{p['name']}**, it's your turn in **{match['name']}**, Team {TEAM_NAMES[p['team']]}{extra}.",
               host, match["id"])


def load_turns(c, mid):
    rows = c.execute("SELECT idx, player_id, data, created FROM turns WHERE match_id=? ORDER BY idx", (mid,)).fetchall()
    return [{"idx": r["idx"], "player_id": r["player_id"], "data": json.loads(r["data"]), "created": r["created"]} for r in rows]


def process_timeouts(c, match, host):
    """Lazily auto-skip turns that exceeded the turn timer."""
    for _ in range(50):
        if match["status"] != "active" or match["current"] is None:
            return match
        cfg = json.loads(match["config"])
        limit = cfg.get("timeout_h", 24) * 3600
        if time.time() - match["turn_started"] < limit:
            return match
        turns = load_turns(c, match["id"])
        last_worms = next((t["data"]["worms"] for t in reversed(turns) if t["data"].get("worms")), None)
        if last_worms:  # a skipped turn still uses up any gaff tape on the skipped player
            last_worms = [dict(w, taped=False) if w["id"] == match["current"] else w for w in last_worms]
        data = {"acts": [], "fire": None, "ops": [], "worms": last_worms, "skip": True, "auto": True}
        when = match["turn_started"] + limit
        c.execute("INSERT INTO turns VALUES(?,?,?,?,?)", (match["id"], len(turns), match["current"], json.dumps(data), when))
        turns.append({"idx": len(turns), "player_id": match["current"], "data": data, "created": when})
        finish_or_advance(c, match, cfg, turns, when, host)
        match = c.execute("SELECT * FROM matches WHERE id=?", (match["id"],)).fetchone()
    return match


# ---------------- Teams ping (optional) ----------------
def notify(text, host, mid):
    if not WEBHOOK:
        return
    base = BASE_URL or (f"http://{host}" if host else "")
    link = f"{base}/#/match/{mid}" if base else ""
    body = {
        "type": "message",
        "attachments": [{
            "contentType": "application/vnd.microsoft.card.adaptive",
            "content": {
                "$schema": "http://adaptivecards.io/schemas/adaptive-card.json",
                "type": "AdaptiveCard", "version": "1.4",
                "body": [{"type": "TextBlock", "text": text, "wrap": True}],
                "actions": ([{"type": "Action.OpenUrl", "title": "Open Load-In Wars", "url": link}] if link else []),
            },
        }],
    }

    def send():
        try:
            req = urllib.request.Request(WEBHOOK, data=json.dumps(body).encode(),
                                         headers={"Content-Type": "application/json"})
            urllib.request.urlopen(req, timeout=10).read()
        except Exception as e:  # never let a ping break the game
            print("webhook failed:", e)

    threading.Thread(target=send, daemon=True).start()


# ---------------- HTTP ----------------
class ApiError(Exception):
    def __init__(self, code, msg):
        super().__init__(msg)
        self.code, self.msg = code, msg


class Handler(BaseHTTPRequestHandler):
    server_version = "LoadInWars/1.2"

    def log_message(self, fmt, *args):
        pass  # keep the Pi's journal quiet

    def send_json(self, obj, code=200):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")  # FanConnect observer can read the feed
        self.end_headers()
        self.wfile.write(body)

    def body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > 2_000_000:
            raise ApiError(413, "Request too large")
        try:
            return json.loads(self.rfile.read(n) or b"{}")
        except json.JSONDecodeError:
            raise ApiError(400, "Bad JSON")

    def me(self, c, required=True):
        key = self.headers.get("X-Key", "")
        row = c.execute("SELECT id, name FROM players WHERE key=?", (key,)).fetchone() if key else None
        if required and not row:
            raise ApiError(401, "Sign in first")
        return row

    def host(self):
        return self.headers.get("Host", "")

    def do_GET(self):
        self.route("GET")

    def do_POST(self):
        self.route("POST")

    def route(self, method):
        path = urlparse(self.path).path
        try:
            if path.startswith("/api/"):
                with LOCK:
                    c = db()
                    try:
                        result = self.api(method, path[5:].strip("/").split("/"), c)
                        c.commit()
                    finally:
                        c.close()
                self.send_json(result)
            elif method == "GET":
                self.static(path)
            else:
                raise ApiError(404, "Not found")
        except ApiError as e:
            self.send_json({"error": e.msg}, e.code)
        except Exception as e:
            print("error:", repr(e))
            self.send_json({"error": "Server error"}, 500)

    def static(self, path):
        name = "index.html" if path in ("/", "") else path.lstrip("/")
        if name == "observer":
            name = "observer.html"
        full = os.path.realpath(os.path.join(STATIC, name))
        if not full.startswith(os.path.realpath(STATIC)) or not os.path.isfile(full):
            raise ApiError(404, "Not found")
        ctype = {"html": "text/html", "js": "application/javascript", "css": "text/css",
                 "png": "image/png", "svg": "image/svg+xml"}.get(full.rsplit(".", 1)[-1], "application/octet-stream")
        with open(full, "rb") as f:
            data = f.read()
        self.send_response(200)
        self.send_header("Content-Type", ctype + "; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(data)

    def api(self, method, parts, c):
        p0 = parts[0] if parts else ""

        if method == "POST" and p0 in ("register", "login"):
            b = self.body()
            name, pin = str(b.get("name", "")).strip()[:20], str(b.get("pin", "")).strip()
            if not name or not (pin.isdigit() and 4 <= len(pin) <= 8):
                raise ApiError(400, "Enter a name and a 4–8 digit PIN")
            row = c.execute("SELECT * FROM players WHERE name=?", (name,)).fetchone()
            if p0 == "register":
                if row:
                    raise ApiError(409, "That name is taken. Use Sign in instead.")
                salt, key = secrets.token_hex(8), secrets.token_urlsafe(24)
                cur = c.execute("INSERT INTO players(name,salt,pin_hash,key) VALUES(?,?,?,?)",
                                (name, salt, hash_pin(salt, pin), key))
                return {"id": cur.lastrowid, "name": name, "key": key}
            if not row or row["pin_hash"] != hash_pin(row["salt"], pin):
                raise ApiError(401, "Name or PIN is wrong")
            return {"id": row["id"], "name": row["name"], "key": row["key"]}

        if method == "GET" and p0 == "me":
            r = self.me(c)
            return {"id": r["id"], "name": r["name"]}

        if method == "GET" and p0 == "maps":
            return arena_list(c, self.me(c, required=False))
        if method == "GET" and p0 == "players":
            return [{"id": r["id"], "name": r["name"]} for r in c.execute("SELECT id,name FROM players ORDER BY name")]

        if method == "GET" and p0 == "observe":
            # Public read-only feed for TV observers. Never includes team notes.
            want = parts[1] if len(parts) > 1 and parts[1] else "auto"
            if want == "auto":
                m = (c.execute("SELECT * FROM matches WHERE status='active' ORDER BY turn_started DESC LIMIT 1").fetchone()
                     or c.execute("SELECT * FROM matches ORDER BY id DESC LIMIT 1").fetchone())
            else:
                m = c.execute("SELECT * FROM matches WHERE id=?", (int(want),)).fetchone()
            if not m:
                return {"id": None, "now": time.time()}
            m = process_timeouts(c, m, self.host())
            cfg = json.loads(m["config"])
            return {"id": m["id"], "name": m["name"], "seed": m["seed"],
                    "config": {"roster": cfg["roster"], "team_order": cfg["team_order"], "timeout_h": cfg["timeout_h"],
                               "v": cfg.get("v", 1), "map": cfg.get("map", "loadin")},
                    "status": m["status"], "winner": m["winner"], "current": m["current"],
                    "turn_started": m["turn_started"], "now": time.time(), "turns": load_turns(c, m["id"])}

        if p0 == "matches" and method == "GET":
            out = []
            for m in c.execute("SELECT * FROM matches ORDER BY id DESC LIMIT 50").fetchall():
                m = process_timeouts(c, m, self.host())
                cfg = json.loads(m["config"])
                n = c.execute("SELECT COUNT(*) FROM turns WHERE match_id=?", (m["id"],)).fetchone()[0]
                cur = next((p for p in cfg["roster"] if p["id"] == m["current"]), None)
                out.append({"id": m["id"], "name": m["name"], "status": m["status"], "winner": m["winner"],
                            "turns": n, "current": m["current"], "current_name": cur["name"] if cur else None,
                            "turn_started": m["turn_started"], "timeout_h": cfg["timeout_h"], "map": cfg.get("map", "loadin"),
                            "roster": [{"id": p["id"], "name": p["name"], "team": p["team"]} for p in cfg["roster"]]})
            return out

        if p0 == "matches" and method == "POST":
            me = self.me(c)
            b = self.body()
            arena = str(b.get("map") or "loadin")
            pick = next((a for a in arena_list(c, me) if a["key"] == arena), None)
            if not pick:
                raise ApiError(400, "Unknown arena")
            if not pick["available"]:
                raise ApiError(403, f"The {pick['name']} arena is still locked")
            entries = b.get("roster") or []
            seen, roster = set(), []
            for e in entries:
                pid, team = int(e["id"]), int(e["team"])
                if pid in seen or not (0 <= team < 8):
                    raise ApiError(400, "Bad roster")
                row = c.execute("SELECT id,name FROM players WHERE id=?", (pid,)).fetchone()
                if not row:
                    raise ApiError(400, "Unknown player")
                seen.add(pid)
                roster.append({"id": pid, "name": row["name"], "team": team})
            return create_match(c, str(b.get("name") or "Load-In").strip()[:40], roster,
                                float(b.get("timeout_h") or 24), bool(b.get("balance", True)), self.host(), arena)

        if p0 == "match" and len(parts) >= 2:
            mid = int(parts[1])
            m = c.execute("SELECT * FROM matches WHERE id=?", (mid,)).fetchone()
            if not m:
                raise ApiError(404, "No such match")
            m = process_timeouts(c, m, self.host())
            cfg = json.loads(m["config"])
            sub = parts[2] if len(parts) > 2 else ""

            if method == "GET" and sub == "":
                me = self.me(c, required=False)
                my_team = next((p["team"] for p in cfg["roster"] if me and p["id"] == me["id"]), None)
                note = None
                if my_team is not None:
                    r = c.execute("SELECT text FROM notes WHERE match_id=? AND team=?", (mid, my_team)).fetchone()
                    note = {"team": my_team, "text": r["text"] if r else ""}
                return {"id": mid, "name": m["name"], "seed": m["seed"], "config": cfg, "status": m["status"],
                        "winner": m["winner"], "current": m["current"], "turn_started": m["turn_started"],
                        "now": time.time(), "turns": load_turns(c, mid), "notes": note}

            if method == "POST" and sub == "turn":
                me = self.me(c)
                if m["status"] != "active":
                    raise ApiError(409, "Match is over")
                if m["current"] != me["id"]:
                    raise ApiError(409, "It's not your turn")
                b = self.body()
                turns = load_turns(c, mid)
                if int(b.get("expect", -1)) != len(turns):
                    raise ApiError(409, "Out of sync. Reload the match.")
                ids = sorted(p["id"] for p in cfg["roster"])
                worms = b.get("worms") or []
                if sorted(int(w["id"]) for w in worms) != ids:
                    raise ApiError(400, "Bad worm state")
                data = {"acts": b.get("acts") or [], "fire": b.get("fire"), "ops": b.get("ops") or [],
                        "worms": [{"id": int(w["id"]), "x": float(w["x"]), "y": float(w["y"]),
                                   "hp": int(w["hp"]), "alive": bool(w["alive"]), "taped": bool(w.get("taped"))}
                                  for w in worms],
                        "skip": bool(b.get("skip"))}
                now = time.time()
                c.execute("INSERT INTO turns VALUES(?,?,?,?,?)", (mid, len(turns), me["id"], json.dumps(data), now))
                turns.append({"idx": len(turns), "player_id": me["id"], "data": data, "created": now})
                finish_or_advance(c, m, cfg, turns, now, self.host())
                return {"ok": True}

            if method == "POST" and sub == "notes":
                me = self.me(c)
                team = next((p["team"] for p in cfg["roster"] if p["id"] == me["id"]), None)
                if team is None:
                    raise ApiError(403, "You're not in this match")
                text = str(self.body().get("text", ""))[:2000]
                c.execute("INSERT OR REPLACE INTO notes VALUES(?,?,?,?)", (mid, team, text, time.time()))
                return {"ok": True}

            if method == "POST" and sub == "rematch":
                me = self.me(c)
                if not any(p["id"] == me["id"] for p in cfg["roster"]):
                    raise ApiError(403, "Only players in this match can start a rematch")
                roster = [{"id": p["id"], "name": p["name"], "team": p["team"]} for p in cfg["roster"]]
                return create_match(c, m["name"], roster, cfg["timeout_h"], cfg.get("balance", True), self.host(),
                                    cfg.get("map", "loadin"))   # rematch keeps the same arena

        result = progression.handle(self, method, parts, c)
        if result is not None:
            return result
        raise ApiError(404, "Not found")

def create_match(c, name, roster, timeout_h, balance, host, arena="loadin"):
    if not (2 <= len(roster) <= MAX_PLAYERS):
        raise ApiError(400, f"Pick 2–{MAX_PLAYERS} players")
    teams = sorted({p["team"] for p in roster})
    if len(teams) < 2:
        raise ApiError(400, "You need at least 2 teams")
    timeout_h = max(0.25, min(168.0, timeout_h))
    sizes = {t: sum(1 for p in roster if p["team"] == t) for t in teams}
    biggest = max(sizes.values())
    for p in roster:  # uneven teams: smaller teams get more HP per worm
        p["hp"] = round(100 * biggest / sizes[p["team"]]) if balance else 100
    seed = random.randint(1, 2**31 - 1)
    order = teams[:]
    random.Random(seed).shuffle(order)
    cfg = {"roster": roster, "team_order": order, "timeout_h": timeout_h, "balance": balance, "v": GAME_VERSION,
           "map": arena if arena in ARENAS else "loadin"}
    now = time.time()
    cur = c.execute("INSERT INTO matches(name,seed,config,status,winner,current,created,turn_started) "
                    "VALUES(?,?,?,?,?,?,?,?)", (name, seed, json.dumps(cfg), "active", None, None, now, now))
    mid = cur.lastrowid
    m = c.execute("SELECT * FROM matches WHERE id=?", (mid,)).fetchone()
    finish_or_advance(c, m, cfg, [], now, host)
    return {"id": mid}


if __name__ == "__main__":
    init_db()
    srv = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    print(f"Load-In Wars running on port {PORT} (db: {DB})")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
