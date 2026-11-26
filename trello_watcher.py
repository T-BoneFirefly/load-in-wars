"""Load-In Wars v4 - Trello watcher (read-only).

Checks the watched boards about once a minute for checklist items that were just marked complete,
then awards tokens / crew credits / cosmetics. It never writes anything to Trello.

Started automatically by progression.seed() when TRELLO_KEY and TRELLO_TOKEN are set, so server.py
needs no changes. Settings (environment variables in the systemd service file):
  TRELLO_KEY, TRELLO_TOKEN   required
  TRELLO_BOARDS              comma-separated board IDs (defaults: Events Calendar, Project Tracker)
  TRELLO_POLL                seconds between checks (default 60)
  TRELLO_EVENT_KEYWORDS      label keyword -> token type, e.g. "hockey=hockey,concert=concert"
"""
import json
import os
import re
import sqlite3
import threading
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone

import progression as P

HERE = os.path.dirname(os.path.abspath(__file__))
DB = os.environ.get("LOADIN_DB", os.path.join(HERE, "loadin.db"))
API = os.environ.get("TRELLO_API", "https://api.trello.com/1").rstrip("/")
KEY = os.environ.get("TRELLO_KEY", "").strip()
TOKEN = os.environ.get("TRELLO_TOKEN", "").strip()
BOARDS = [b.strip() for b in os.environ.get(
    "TRELLO_BOARDS", "642c224ac374093cf6b7f8e8,642844ac01551ff0f32d8cd8").split(",") if b.strip()]
POLL = max(15, int(os.environ.get("TRELLO_POLL", "60")))
KEYWORDS = {}
for pair in os.environ.get("TRELLO_EVENT_KEYWORDS", "hockey=hockey,concert=concert").split(","):
    if "=" in pair:
        k, v = pair.split("=", 1)
        KEYWORDS[k.strip().lower()] = v.strip().lower()

# Crew credit thresholds for map unlocks (locked design)
MAPS = [("Monster Jam", 100), ("Gymnastics", 250), ("Basketball", 500), ("Concert", 750), ("Stanley Cup Final", 1000)]

TAG_RE = re.compile(r"\[(reward|crew|unlock|secret)(?::([^\]=\s]+))?(?:=(\d+))?\]", re.I)

STATUS = {"enabled": bool(KEY and TOKEN), "boards": BOARDS, "last_poll": None, "last_error": None, "processed": 0}
_started = False


# ---------------- schema (called from progression.seed) ----------------
def ensure_schema(c):
    c.executescript("""
        CREATE TABLE IF NOT EXISTS pending_rewards(
          id INTEGER PRIMARY KEY, trello_member_id TEXT, trello_username TEXT,
          payload TEXT, description TEXT, created REAL);
        CREATE TABLE IF NOT EXISTS trello_state(board TEXT PRIMARY KEY, since TEXT);
        CREATE TABLE IF NOT EXISTS work_feed(
          id INTEGER PRIMARY KEY, created REAL, kind TEXT, card TEXT, item TEXT,
          player_name TEXT, rewards TEXT);
    """)
    for name, need in MAPS:
        c.execute("INSERT OR IGNORE INTO map_unlocks(map_name, unlocked, unlocked_at) VALUES(?,0,NULL)", (name,))
    c.execute("INSERT OR IGNORE INTO crew_progress(key, value) VALUES('credits', 0)")


def start():
    """Start the background thread once (no-op without a key/token)."""
    global _started
    if _started or not STATUS["enabled"]:
        return
    _started = True
    threading.Thread(target=_loop, daemon=True, name="trello-watcher").start()
    print(f"Trello watcher running: {len(BOARDS)} board(s), every {POLL}s")


# ---------------- Trello REST ----------------
def trello_get(path, **params):
    params.update(key=KEY, token=TOKEN)
    url = f"{API}{path}?{urllib.parse.urlencode(params)}"
    with urllib.request.urlopen(url, timeout=20) as r:
        return json.loads(r.read())


_members_cache = {"at": 0, "list": []}


def board_members():
    """Everyone on the watched boards, sorted by name. Cached for 5 minutes."""
    if time.time() - _members_cache["at"] < 300 and _members_cache["list"]:
        return _members_cache["list"]
    seen = {}
    for b in BOARDS:
        for m in trello_get(f"/boards/{b}/members", fields="username,fullName"):
            seen[m["id"]] = {"id": m["id"], "username": m.get("username", ""), "fullName": m.get("fullName", "")}
    _members_cache["list"] = sorted(seen.values(), key=lambda m: (m["fullName"] or m["username"]).lower())
    _members_cache["at"] = time.time()
    return _members_cache["list"]


def lookup_member(username):
    m = trello_get(f"/members/{urllib.parse.quote(username.strip().lstrip('@'))}", fields="id,username,fullName")
    return {"id": m["id"], "username": m.get("username", username), "fullName": m.get("fullName", "")}


# ---------------- rewards ----------------
def parse_rewards(item_name, card_labels):
    """Return {'tokens': {type: n}, 'crew': n, 'unlocks': [ids], 'secrets': [ids], 'event': type|None}."""
    tokens = {"universal": 1}
    crew = 1
    event = None
    for lab in card_labels:
        n = (lab.get("name") or "").lower()
        for kw, tt in KEYWORDS.items():
            if kw in n:
                event = tt
                break
        if event:
            break
    if event:
        tokens[event] = tokens.get(event, 0) + 1
    unlocks, secrets = [], []
    for kind, arg, num in TAG_RE.findall(item_name or ""):
        kind = kind.lower()
        if kind == "reward" and arg and num:
            tokens[arg.lower()] = tokens.get(arg.lower(), 0) + int(num)
        elif kind == "crew":
            crew += int(num or 0)
        elif kind == "unlock" and arg:
            unlocks.append(arg)
        elif kind == "secret" and arg:
            secrets.append(arg)
    return {"tokens": tokens, "crew": crew, "unlocks": unlocks, "secrets": secrets, "event": event}


def clean_name(item_name):
    return TAG_RE.sub("", item_name or "").strip()


def describe(r):
    parts = [f"+{n} {t.title()}" for t, n in r["tokens"].items() if n]
    names = r.get("unlock_names") or []
    parts += [f"Unlocked {n}" for n in names]
    return ", ".join(parts)


def apply_personal(c, pid, payload, label):
    """Give a player their tokens and cosmetics. Returns description text."""
    names = []
    for t, n in payload["tokens"].items():
        if t in P.TOKEN_TYPES and n:
            P.add_tokens(c, pid, t, n)
    for cid in payload["unlocks"] + payload["secrets"]:
        row = c.execute("SELECT name FROM cosmetics WHERE id=?", (cid,)).fetchone()
        if row:
            c.execute("INSERT OR IGNORE INTO player_inventory(player_id, cosmetic_id, equipped, unlocked_at) "
                      "VALUES(?,?,0,?)", (pid, cid, time.time()))
            names.append(("SECRET: " if cid in payload["secrets"] else "") + row[0])
    payload = dict(payload, unlock_names=names)
    who = c.execute("SELECT name FROM players WHERE id=?", (pid,)).fetchone()
    crew = payload.get("crew", 0)
    parts = [describe(payload)]
    if crew:
        parts.append(f"+{crew} Crew Credit{'s' if crew != 1 else ''} for the crew")
    text = f"✅ {label}, completed by {who[0] if who else 'you'}: " + ", ".join(x for x in parts if x)
    P.log_reward(c, pid, text)
    return text


def add_crew(c, n, now):
    if n <= 0:
        return
    c.execute("UPDATE crew_progress SET value = value + ? WHERE key='credits'", (n,))
    total = c.execute("SELECT value FROM crew_progress WHERE key='credits'").fetchone()[0]
    for name, need in MAPS:
        row = c.execute("SELECT unlocked FROM map_unlocks WHERE map_name=?", (name,)).fetchone()
        if total >= need and row and not row[0]:
            c.execute("UPDATE map_unlocks SET unlocked=1, unlocked_at=? WHERE map_name=?", (now, name))
            c.execute("INSERT INTO work_feed(created, kind, card, item, player_name, rewards) VALUES(?,?,?,?,?,?)",
                      (now, "map", "", name, "", f"Crew unlocked the {name} arena"))


def process_completion(c, a, card_labels):
    """Handle one 'check item marked complete' action. Returns True if it was new."""
    d = a.get("data", {})
    ci, card = d.get("checkItem", {}), d.get("card", {})
    if ci.get("state") != "complete" or not ci.get("id"):
        return False
    rid = "trello:" + ci["id"]
    if c.execute("SELECT 1 FROM processed_rewards WHERE reward_id=?", (rid,)).fetchone():
        return False   # each checklist item pays out once, even if it's unchecked and re-checked
    now = time.time()
    r = parse_rewards(ci.get("name", ""), card_labels)
    item = clean_name(ci.get("name", ""))
    label = f"{item} ({card.get('name', '')})"
    mid = a.get("idMemberCreator")
    mc = a.get("memberCreator") or {}
    link = c.execute("SELECT player_id FROM player_trello_links WHERE trello_member_id=?", (mid,)).fetchone() if mid else None

    add_crew(c, r["crew"], now)
    if link:
        pid = link[0]
        text = apply_personal(c, pid, r, label)
        pname = c.execute("SELECT name FROM players WHERE id=?", (pid,)).fetchone()[0]
    elif mid:
        c.execute("INSERT INTO pending_rewards(trello_member_id, trello_username, payload, description, created) "
                  "VALUES(?,?,?,?,?)", (mid, mc.get("username", ""), json.dumps(r), label, now))
        pid, pname, text = None, mc.get("fullName") or mc.get("username") or "Someone", ""
    else:
        pid, pname, text = None, "", ""
    c.execute("INSERT INTO processed_rewards(reward_id, player_id, created) VALUES(?,?,?)", (rid, pid, now))
    c.execute("INSERT INTO work_feed(created, kind, card, item, player_name, rewards) VALUES(?,?,?,?,?,?)",
              (now, "check", card.get("name", ""), item, pname,
               ((describe(r) + ", ") if mid else "") +
               (f"+{r['crew']} Crew Credit{'s' if r['crew'] != 1 else ''}" if r["crew"] else "")))
    return True


def apply_pending(c, pid, member_id):
    rows = c.execute("SELECT id, payload, description FROM pending_rewards WHERE trello_member_id=? ORDER BY created",
                     (member_id,)).fetchall()
    for row in rows:
        apply_personal(c, pid, json.loads(row[1]), row[2] + " (earned before linking)")
        c.execute("DELETE FROM pending_rewards WHERE id=?", (row[0],))
    return len(rows)


# ---------------- polling ----------------
def iso_now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def poll_once(c):
    new = 0
    for board in BOARDS:
        row = c.execute("SELECT since FROM trello_state WHERE board=?", (board,)).fetchone()
        if not row:
            # First run: start from now, so old completions aren't paid out.
            c.execute("INSERT INTO trello_state(board, since) VALUES(?,?)", (board, iso_now()))
            continue
        actions = trello_get(f"/boards/{board}/actions", filter="updateCheckItemStateOnCard",
                             since=row[0], limit=1000, memberCreator="true", memberCreator_fields="username,fullName")
        if not actions:
            continue
        label_cache = {}
        for a in sorted(actions, key=lambda x: x.get("date", "")):
            cid = a.get("data", {}).get("card", {}).get("id")
            if cid and cid not in label_cache:
                try:
                    label_cache[cid] = trello_get(f"/cards/{cid}", fields="labels").get("labels", [])
                except Exception:
                    label_cache[cid] = []
            if process_completion(c, a, label_cache.get(cid, [])):
                new += 1
        newest = max(a.get("date", "") for a in actions)
        c.execute("UPDATE trello_state SET since=? WHERE board=?", (newest, board))
    return new


def _loop():
    time.sleep(5)   # let the server finish starting up
    while True:
        try:
            c = sqlite3.connect(DB, timeout=15)
            c.row_factory = sqlite3.Row
            try:
                n = poll_once(c)
                c.commit()
            finally:
                c.close()
            STATUS["processed"] += n
            STATUS["last_poll"] = time.time()
            STATUS["last_error"] = None
        except Exception as e:
            STATUS["last_error"] = f"{type(e).__name__}: {e}"
            print("trello watcher:", STATUS["last_error"])
        time.sleep(POLL)


# ---------------- API (called from progression.handle) ----------------
def crew_summary(c):
    total = c.execute("SELECT value FROM crew_progress WHERE key='credits'").fetchone()
    total = total[0] if total else 0
    maps = []
    for name, need in MAPS:
        r = c.execute("SELECT unlocked FROM map_unlocks WHERE map_name=?", (name,)).fetchone()
        maps.append({"name": name, "needed": need, "unlocked": bool(r and r[0])})
    nxt = next((m for m in maps if not m["unlocked"]), None)
    feed = [{"created": r[0], "kind": r[1], "card": r[2], "item": r[3], "player": r[4], "rewards": r[5]}
            for r in c.execute("SELECT created, kind, card, item, player_name, rewards FROM work_feed "
                               "ORDER BY created DESC LIMIT 20")]
    return {"credits": total, "maps": maps, "next": nxt, "feed": feed}


def link_player(c, pid, username="", member_id=""):
    if not STATUS["enabled"]:
        return {"ok": False, "error": "Trello isn't set up on the server yet"}
    m = None
    if member_id:
        try:
            m = next((x for x in board_members() if x["id"] == member_id), None)
        except Exception as e:
            return {"ok": False, "error": f"Couldn't reach Trello: {e}"}
    elif username:
        try:
            m = lookup_member(username)
        except Exception:
            m = None
    if not m:
        return {"ok": False, "error": "Couldn't find that Trello user"}
    other = c.execute("SELECT p.name FROM player_trello_links l JOIN players p ON p.id = l.player_id "
                      "WHERE l.trello_member_id=? AND l.player_id<>?", (m["id"], pid)).fetchone()
    if other:
        return {"ok": False, "error": f"That Trello account is already linked to {other[0]}"}
    c.execute("INSERT OR REPLACE INTO player_trello_links(player_id, trello_member_id, trello_username, linked_at) "
              "VALUES(?,?,?,?)", (pid, m["id"], m["username"], time.time()))
    n = apply_pending(c, pid, m["id"])
    msg = f"Linked to Trello user @{m['username']}"
    if n:
        msg += f" and applied {n} reward{'s' if n != 1 else ''} you earned before linking"
    return {"ok": True, "message": msg}


def handle(handler, method, parts, c):
    p0 = parts[0] if parts else ""
    sub = parts[1] if len(parts) > 1 else ""

    if method == "GET" and p0 == "crew":          # public: crew progress + recent work feed
        return crew_summary(c)

    if p0 == "trello":
        me = handler.me(c)
        if method == "GET" and sub == "link":
            r = c.execute("SELECT trello_username, linked_at FROM player_trello_links WHERE player_id=?", (me["id"],)).fetchone()
            return {"enabled": STATUS["enabled"], "linked": bool(r), "username": r[0] if r else None}
        if method == "GET" and sub == "members":
            if not STATUS["enabled"]:
                return {"ok": False, "error": "Trello isn't set up on the server yet", "members": []}
            try:
                taken = {r[0]: r[1] for r in c.execute(
                    "SELECT l.trello_member_id, p.name FROM player_trello_links l JOIN players p ON p.id=l.player_id")}
                return {"ok": True, "members": [dict(m, linked_to=taken.get(m["id"])) for m in board_members()]}
            except Exception as e:
                return {"ok": False, "error": f"Couldn't reach Trello: {e}", "members": []}
        if method == "POST" and sub == "link":
            b = handler.body()
            return link_player(c, me["id"], str(b.get("username", "")), str(b.get("member_id", "")))
        if method == "POST" and sub == "unlink":
            c.execute("DELETE FROM player_trello_links WHERE player_id=?", (me["id"],))
            return {"ok": True, "message": "Trello account unlinked"}
        if sub in ("status", "admin_link") and not P.is_admin(me):
            return {"ok": False, "error": "Admins only"}
        if method == "GET" and sub == "status":
            links = [{"player": r[0], "username": r[1]} for r in c.execute(
                "SELECT p.name, l.trello_username FROM player_trello_links l JOIN players p ON p.id=l.player_id ORDER BY p.name")]
            pending = [{"username": r[0], "count": r[1]} for r in c.execute(
                "SELECT trello_username, COUNT(*) FROM pending_rewards GROUP BY trello_member_id")]
            return dict(STATUS, links=links, pending=pending)
        if method == "POST" and sub == "admin_link":
            b = handler.body()
            return link_player(c, int(b.get("player_id") or 0), str(b.get("username", "")), str(b.get("member_id", "")))
    return None
