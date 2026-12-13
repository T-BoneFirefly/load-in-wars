"""Load-In Wars v4 - Trello watcher (read-only).

Two background threads talk to Trello; web requests never do, so a slow Trello can't hold up the game.
  - Reward watcher: checks the watched boards about once a minute for checklist items that were just
    marked complete, then awards tokens / crew credits / cosmetics.
  - Display cache: refreshes today's cards, the Today's Events details, and the board member list.
It never writes anything to Trello.

Started automatically by progression.seed() when TRELLO_KEY and TRELLO_TOKEN are set, so server.py
needs no changes. Settings (environment variables in the systemd service file):
  TRELLO_KEY, TRELLO_TOKEN   required
  TRELLO_BOARDS              comma-separated board IDs (defaults: Events Calendar, Project Tracker)
  TRELLO_EVENTS_BOARD        board used for the Today's Events page (default: Events Calendar)
  TRELLO_POLL                seconds between reward checks (default 60)
  TRELLO_REFRESH             seconds between display refreshes (default 60)
  TRELLO_EVENT_KEYWORDS      label keyword -> token type, e.g. "hockey=hockey,concert=concert"
  TRELLO_IPV4                1 (default) = connect to Trello over IPv4 only; 0 = let the system choose
"""
import json
import os
import re
import socket
import sqlite3
import threading
import time
import urllib.error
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
EVENTS_BOARD = os.environ.get("TRELLO_EVENTS_BOARD", "642c224ac374093cf6b7f8e8").strip()
POLL = max(15, int(os.environ.get("TRELLO_POLL", "60")))
REFRESH = max(15, int(os.environ.get("TRELLO_REFRESH", "60")))
MEMBERS_REFRESH = 300
KEYWORDS = {}
for pair in os.environ.get("TRELLO_EVENT_KEYWORDS", "hockey=hockey,concert=concert").split(","):
    if "=" in pair:
        k, v = pair.split("=", 1)
        KEYWORDS[k.strip().lower()] = v.strip().lower()

# Crew credit thresholds for map unlocks (locked design)
MAPS = [("Monster Jam", 100), ("Gymnastics", 250), ("Basketball", 500), ("Concert", 750), ("Stanley Cup Final", 1000)]

TAG_RE = re.compile(r"\[(reward|crew|unlock|secret)(?::([^\]=\s]+))?(?:=(\d+))?\]", re.I)

STATUS = {"enabled": bool(KEY and TOKEN), "boards": BOARDS, "last_poll": None, "last_error": None, "processed": 0,
          "last_refresh": None, "refresh_error": None}
_started = False
_refresh_now = threading.Event()      # set to ask the display cache to refresh right away

# ---------------- network: IPv4 for Trello (avoids slow/broken IPv6 routes on some networks) ----------------
_TRELLO_HOST = urllib.parse.urlparse(API).hostname or ""
if os.environ.get("TRELLO_IPV4", "1") != "0" and _TRELLO_HOST:
    _orig_getaddrinfo = socket.getaddrinfo

    def _ipv4_for_trello(host, *args, **kwargs):
        res = _orig_getaddrinfo(host, *args, **kwargs)
        if host == _TRELLO_HOST:
            v4 = [r for r in res if r[0] == socket.AF_INET]
            return v4 or res
        return res

    socket.getaddrinfo = _ipv4_for_trello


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
        CREATE TABLE IF NOT EXISTS checkitem_log(
          item_id TEXT PRIMARY KEY, player_name TEXT, created REAL, crew INTEGER);
    """)
    for name, need in MAPS:
        c.execute("INSERT OR IGNORE INTO map_unlocks(map_name, unlocked, unlocked_at) VALUES(?,0,NULL)", (name,))
    c.execute("INSERT OR IGNORE INTO crew_progress(key, value) VALUES('credits', 0)")


def start():
    """Start the background threads once (no-op without a key/token)."""
    global _started
    if _started or not STATUS["enabled"]:
        return
    _started = True
    threading.Thread(target=_loop, daemon=True, name="trello-watcher").start()
    threading.Thread(target=_cache_loop, daemon=True, name="trello-cache").start()
    print(f"Trello watcher running: {len(BOARDS)} board(s), rewards every {POLL}s, displays every {REFRESH}s")


# ---------------- Trello REST (background threads only) ----------------
def trello_get(path, **params):
    """GET from Trello, retrying up to 3 times on network errors (timeouts, dropped handshakes)."""
    params.update(key=KEY, token=TOKEN)
    url = f"{API}{path}?{urllib.parse.urlencode(params)}"
    last = None
    for attempt in range(3):
        try:
            with urllib.request.urlopen(url, timeout=25) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError:
            raise                      # Trello answered (401, 404...): retrying won't help
        except (urllib.error.URLError, socket.timeout, TimeoutError, ConnectionError, OSError) as e:
            last = e
            time.sleep(1.5 * (attempt + 1))
    raise last


def event_theme(card_labels, title=""):
    """Color theme for the Today's Events page: sparkman (green), concert (yellow), hockey (blue),
    or None for everything else (purple)."""
    text = " ".join((l.get("name") or "") for l in (card_labels or [])).lower() + " " + (title or "").lower()
    if "sparkman" in text:
        return "sparkman"
    if "concert" in text:
        return "concert"
    if "hockey" in text:
        return "hockey"
    return None


def label_color(card_labels):
    """Trello label color used to color the card on the TV pages.
    A label with "event" in its name wins (alphabetically first if there are several); otherwise the card's
    first label. Labels with no color are skipped. None = no colored label (shown in gray)."""
    labs = [l for l in (card_labels or []) if l.get("color")]
    ev = sorted((l for l in labs if "event" in (l.get("name") or "").lower()), key=lambda l: (l.get("name") or "").lower())
    pick = ev[0] if ev else (labs[0] if labs else None)
    return pick.get("color") if pick else None
def event_from_labels(card_labels):
    for lab in card_labels or []:
        n = (lab.get("name") or "").lower()
        for kw, tt in KEYWORDS.items():
            if kw in n:
                return tt
    return None


# Events Calendar titles start with "MM/DD/YYYY 7:00pm - 10:00pm"; displays show the time separately.
DATE_PREFIX = re.compile(r"^\s*\d{1,2}/\d{1,2}(?:/\d{2,4})?\s+\d{1,2}(?::\d{2})?\s*[ap]m"
                         r"(?:\s*-\s*\d{1,2}(?::\d{2})?\s*[ap]m)?\s*[-–:·]?\s*", re.I)
TIME_PREFIX = re.compile(r"^\s*\d{1,2}/\d{1,2}(?:/\d{2,4})?\s+(\d{1,2}(?::\d{2})?\s*[ap]m)"
                         r"(?:\s*-\s*(\d{1,2}(?::\d{2})?\s*[ap]m))?", re.I)


def short_title(name):
    return DATE_PREFIX.sub("", name or "").strip() or (name or "")


def _fmt_time(t):
    m = re.match(r"(\d{1,2})(?::(\d{2}))?\s*([ap]m)", t.strip(), re.I)
    if not m:
        return t
    return f"{int(m.group(1))}:{m.group(2) or '00'} {m.group(3).lower()}"


def time_range(name, due_dt=None):
    """'9:00 am - 10:00 am' from the title, or the due time if the title has none."""
    m = TIME_PREFIX.match(name or "")
    if m:
        a = _fmt_time(m.group(1))
        return a + (f" - {_fmt_time(m.group(2))}" if m.group(2) else "")
    if due_dt:
        return due_dt.strftime("%I:%M %p").lstrip("0").lower()
    return ""


def _local_due(cd):
    if not cd.get("due"):
        return None
    return datetime.fromisoformat(cd["due"].replace("Z", "+00:00")).astimezone()


def clean_name(item_name):
    return TAG_RE.sub("", item_name or "").strip()


EM_RE = re.compile(r"^\s*[*_#>\-\s]*(?:event\s*manager|event\s*mgr|em)\s*[*_]*\s*[:\-–]\s*(.+?)\s*[*_]*\s*$", re.I | re.M)


def clean_desc(text):
    """Trello markdown -> plain text suitable for a TV."""
    t = text or ""
    t = re.sub(r"!\[[^\]]*\]\([^)]*\)", "", t)              # images
    t = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", t)           # [text](url) -> text
    t = re.sub(r"https?://\S+", "", t)                        # bare links
    t = re.sub(r"[*_`~]{1,3}", "", t)                         # bold/italic/code markers
    t = re.sub(r"^\s*#{1,6}\s*", "", t, flags=re.M)           # headings
    t = re.sub(r"^\s*[-*+]\s+", "• ", t, flags=re.M)          # bullets
    t = re.sub(r"[ \t]+\n", "\n", t)
    t = re.sub(r"\n{3,}", "\n\n", t)
    return t.strip()


# ---------------- display cache (filled by the background thread, read by web requests) ----------------
_CACHE_LOCK = threading.Lock()
_cache = {"day": None, "cards": None, "events": None, "by_id": {}, "members": None, "members_at": 0}


def _fetch_cards(today):
    out = []
    for b in BOARDS:
        for cd in trello_get(f"/boards/{b}/cards", fields="name,due,dueComplete,badges,labels"):
            dt = _local_due(cd)
            if not dt or dt.date() != today:
                continue
            bd = cd.get("badges") or {}
            out.append({"id": cd.get("id"), "board": b, "title": cd.get("name", ""),
                        "name": short_title(cd.get("name", "")), "due": dt.isoformat(),
                        "time": dt.strftime("%I:%M%p").lstrip("0").lower(),
                        "range": time_range(cd.get("name", ""), dt),
                        "total": bd.get("checkItems", 0), "done": bd.get("checkItemsChecked", 0),
                        "complete": bool(cd.get("dueComplete")), "event": event_from_labels(cd.get("labels")),
                        "theme": event_theme(cd.get("labels"), cd.get("name", "")),
                        "color": label_color(cd.get("labels"))})
    out.sort(key=lambda x: x["due"])
    return out


def _event_details(cd):
    full = trello_get(f"/cards/{cd['id']}", fields="name,desc", checklists="all",
                      checklist_fields="name,pos", checkItem_fields="name,state,pos")
    desc = full.get("desc") or ""
    m = EM_RE.search(desc)
    manager = re.sub(r"[*_`]", "", m.group(1)).strip() if m else ""
    if m:
        desc = desc[:m.start()] + desc[m.end():]
    # Who checked each item, from the card's history (covers items checked before the watcher logged them).
    hist = {}
    try:
        for a in trello_get(f"/cards/{cd['id']}/actions", filter="updateCheckItemStateOnCard", limit=1000,
                            memberCreator="true", memberCreator_fields="fullName,username"):
            ci = (a.get("data") or {}).get("checkItem") or {}
            if ci.get("id") and ci["id"] not in hist:            # newest first: keep the latest change
                mc = a.get("memberCreator") or {}
                when = datetime.fromisoformat(a["date"].replace("Z", "+00:00")).timestamp() if a.get("date") else None
                hist[ci["id"]] = {"state": ci.get("state"), "mid": a.get("idMemberCreator"),
                                  "name": mc.get("fullName") or mc.get("username") or "", "at": when}
    except Exception:
        pass
    lists = []
    for cl in sorted(full.get("checklists") or [], key=lambda x: x.get("pos", 0)):
        items = []
        for it in sorted(cl.get("checkItems") or [], key=lambda x: x.get("pos", 0)):
            row = {"id": it["id"], "name": clean_name(it.get("name", "")), "done": it.get("state") == "complete",
                   "crew_tag": parse_rewards(it.get("name", ""), [])["crew"]}
            h = hist.get(it["id"])
            if row["done"] and h and h["state"] == "complete":
                row.update(t_mid=h["mid"], t_by=h["name"], t_at=h["at"])
            items.append(row)
        lists.append({"name": cl.get("name") or "Checklist", "items": items})
    return {"id": cd["id"], "name": cd["name"], "range": cd["range"], "manager": manager, "theme": cd.get("theme"),
            "color": cd.get("color"), "desc": clean_desc(desc), "checklists": lists}


def _fetch_members():
    seen = {}
    for b in BOARDS:
        for m in trello_get(f"/boards/{b}/members", fields="username,fullName"):
            seen[m["id"]] = {"id": m["id"], "username": m.get("username", ""), "fullName": m.get("fullName", "")}
    return sorted(seen.values(), key=lambda m: (m["fullName"] or m["username"]).lower())


def refresh_displays():
    """One refresh pass. Each piece keeps its last good value if Trello fails."""
    today = datetime.now().astimezone().date()
    with _CACHE_LOCK:
        if _cache["day"] != today:              # new day: yesterday's cards no longer apply
            _cache.update(day=today, cards=None, events=None, by_id={})
        by_id = dict(_cache["by_id"])
    errors = []
    cards = None
    try:
        cards = _fetch_cards(today)
        with _CACHE_LOCK:
            _cache["cards"] = cards
    except Exception as e:
        errors.append(f"cards: {type(e).__name__}: {e}")
    if cards is not None:
        events = []
        for cd in cards:
            if EVENTS_BOARD and cd["board"] != EVENTS_BOARD:
                continue
            try:
                ev = _event_details(cd)
                by_id[cd["id"]] = ev
            except Exception as e:
                errors.append(f"card {cd['id']}: {type(e).__name__}")
                ev = by_id.get(cd["id"]) or {"id": cd["id"], "name": cd["name"], "range": cd["range"],
                                             "manager": "", "desc": "", "checklists": [], "theme": cd.get("theme")}
            ev = dict(ev, theme=cd.get("theme"), color=cd.get("color"), name=cd["name"], range=cd["range"])
            events.append(ev)
        with _CACHE_LOCK:
            _cache.update(events=events, by_id=by_id)
    if time.time() - _cache["members_at"] >= MEMBERS_REFRESH or _cache["members"] is None:
        try:
            mem = _fetch_members()
            with _CACHE_LOCK:
                _cache.update(members=mem, members_at=time.time())
        except Exception as e:
            errors.append(f"members: {type(e).__name__}: {e}")
    STATUS["refresh_error"] = "; ".join(errors) or None
    if cards is not None:
        STATUS["last_refresh"] = time.time()


def _cache_loop():
    while True:
        try:
            refresh_displays()
        except Exception as e:
            STATUS["refresh_error"] = f"{type(e).__name__}: {e}"
            print("trello cache:", STATUS["refresh_error"])
        # Retry sooner after a failure; refresh right away when the reward watcher saw a completion.
        wait = REFRESH if not STATUS["refresh_error"] else min(REFRESH, 30)
        _refresh_now.wait(wait)
        _refresh_now.clear()


def todays_cards():
    """Cached cards due today. Never contacts Trello. None = not loaded yet."""
    with _CACHE_LOCK:
        return _cache["cards"]


def board_members():
    with _CACHE_LOCK:
        return _cache["members"]


def todays_events(c):
    """Cached Today's Events, plus who completed each item (from the local database). Never contacts Trello."""
    with _CACHE_LOCK:
        events = _cache["events"]
    if events is None:
        return None
    out = []
    for ev in events:
        ev = json.loads(json.dumps(ev))
        for cl in ev["checklists"]:
            for it in cl["items"]:
                if it["done"]:
                    r = c.execute("SELECT player_name, created, crew FROM checkitem_log WHERE item_id=?", (it["id"],)).fetchone()
                    if r:
                        it.update(by=r[0] or "", at=r[1], crew=r[2] or 0)
                    elif it.get("t_mid") or it.get("t_by"):
                        # Not in the watcher's log: use the card history. Show a reward only if one was paid.
                        p = c.execute("SELECT p.name FROM player_trello_links l JOIN players p ON p.id=l.player_id "
                                      "WHERE l.trello_member_id=?", (it.get("t_mid"),)).fetchone() if it.get("t_mid") else None
                        paid = c.execute("SELECT 1 FROM processed_rewards WHERE reward_id=?", ("trello:" + it["id"],)).fetchone()
                        it.update(by=(p[0] if p else it.get("t_by", "")), at=it.get("t_at"),
                                  crew=(it.get("crew_tag", 1) if paid else 0))
                for k in ("t_mid", "t_by", "t_at", "crew_tag"):
                    it.pop(k, None)
        out.append(ev)
    return out


# ---------------- rewards ----------------
def parse_rewards(item_name, card_labels):
    """Return {'tokens': {type: n}, 'crew': n, 'unlocks': [ids], 'secrets': [ids], 'event': type|None}."""
    tokens = {"universal": 1}
    crew = 1
    event = event_from_labels(card_labels)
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
    cname = short_title(card.get("name", ""))
    label = f"{item} ({cname})"
    mid = a.get("idMemberCreator")
    mc = a.get("memberCreator") or {}
    link = c.execute("SELECT player_id FROM player_trello_links WHERE trello_member_id=?", (mid,)).fetchone() if mid else None

    add_crew(c, r["crew"], now)
    if link:
        pid = link[0]
        apply_personal(c, pid, r, label)
        pname = c.execute("SELECT name FROM players WHERE id=?", (pid,)).fetchone()[0]
    elif mid:
        c.execute("INSERT INTO pending_rewards(trello_member_id, trello_username, payload, description, created) "
                  "VALUES(?,?,?,?,?)", (mid, mc.get("username", ""), json.dumps(r), label, now))
        pid, pname = None, mc.get("fullName") or mc.get("username") or "Someone"
    else:
        pid, pname = None, ""
    c.execute("INSERT INTO processed_rewards(reward_id, player_id, created) VALUES(?,?,?)", (rid, pid, now))
    c.execute("INSERT OR REPLACE INTO checkitem_log(item_id, player_name, created, crew) VALUES(?,?,?,?)",
              (ci["id"], pname, now, r["crew"]))
    c.execute("INSERT INTO work_feed(created, kind, card, item, player_name, rewards) VALUES(?,?,?,?,?,?)",
              (now, "check", cname, item, pname,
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


# ---------------- reward polling ----------------
def iso_now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def poll_once():
    """Fetch everything from Trello first, then write to the database in one quick step,
    so the database is never locked while waiting on the network."""
    c = sqlite3.connect(DB, timeout=15)
    c.row_factory = sqlite3.Row
    try:
        since = {r[0]: r[1] for r in c.execute("SELECT board, since FROM trello_state").fetchall()}
    finally:
        c.close()

    plan = []          # (board, since_or_None, actions, label_cache)
    for board in BOARDS:
        if board not in since:
            plan.append((board, None, [], {}))      # first run: start from now, so old completions aren't paid out
            continue
        actions = trello_get(f"/boards/{board}/actions", filter="updateCheckItemStateOnCard",
                             since=since[board], limit=1000, memberCreator="true", memberCreator_fields="username,fullName")
        labels = {}
        for a in actions:
            cid = a.get("data", {}).get("card", {}).get("id")
            if cid and cid not in labels:
                try:
                    labels[cid] = trello_get(f"/cards/{cid}", fields="labels").get("labels", [])
                except Exception:
                    labels[cid] = []
        plan.append((board, since[board], actions, labels))

    new = 0
    c = sqlite3.connect(DB, timeout=15)
    c.row_factory = sqlite3.Row
    try:
        for board, prev, actions, labels in plan:
            if prev is None:
                c.execute("INSERT OR IGNORE INTO trello_state(board, since) VALUES(?,?)", (board, iso_now()))
                continue
            if not actions:
                continue
            for a in sorted(actions, key=lambda x: x.get("date", "")):
                cid = a.get("data", {}).get("card", {}).get("id")
                if process_completion(c, a, labels.get(cid, [])):
                    new += 1
            newest = max(a.get("date", "") for a in actions)
            c.execute("UPDATE trello_state SET since=? WHERE board=?", (newest, board))
        c.commit()
    finally:
        c.close()
    if new:
        _refresh_now.set()      # update the Today's Events page right away
    return new


def _loop():
    time.sleep(5)   # let the server finish starting up
    while True:
        try:
            n = poll_once()
            STATUS["processed"] += n
            STATUS["last_poll"] = time.time()
            STATUS["last_error"] = None
        except Exception as e:
            STATUS["last_error"] = f"{type(e).__name__}: {e}"
            print("trello watcher:", STATUS["last_error"])
        time.sleep(POLL)


# ---------------- API (called from progression.handle; none of these contact Trello) ----------------
def crew_summary(c):
    total = c.execute("SELECT value FROM crew_progress WHERE key='credits'").fetchone()
    total = total[0] if total else 0
    maps = []
    for name, need in MAPS:
        r = c.execute("SELECT unlocked FROM map_unlocks WHERE map_name=?", (name,)).fetchone()
        maps.append({"name": name, "needed": need, "unlocked": bool(r and r[0])})
    nxt = next((m for m in maps if not m["unlocked"]), None)
    feed = [{"created": r[0], "kind": r[1], "card": r[2], "item": r[3], "player": r[4], "rewards": r[5], "id": r[6]}
            for r in c.execute("SELECT created, kind, card, item, player_name, rewards, id FROM work_feed "
                               "ORDER BY created DESC LIMIT 20")]
    return {"credits": total, "maps": maps, "next": nxt, "feed": feed}


LOADING = "Still loading from Trello, try again in a minute"


def link_player(c, pid, username="", member_id=""):
    if not STATUS["enabled"]:
        return {"ok": False, "error": "Trello isn't set up on the server yet"}
    members = board_members()
    if members is None:
        _refresh_now.set()
        return {"ok": False, "error": LOADING}
    m = None
    if member_id:
        m = next((x for x in members if x["id"] == member_id), None)
    elif username:
        u = username.strip().lstrip("@").lower()
        m = next((x for x in members if x["username"].lower() == u), None)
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

    if method == "GET" and p0 == "work" and sub == "today":   # public: today's cards for the observer
        if not STATUS["enabled"]:
            return {"ok": False, "cards": []}
        cards = todays_cards()
        if cards is None:
            return {"ok": False, "error": STATUS["refresh_error"] or LOADING, "cards": []}
        return {"ok": True, "cards": cards}

    if method == "GET" and p0 == "work" and sub == "events":  # public: Today's Events page
        if not STATUS["enabled"]:
            return {"ok": False, "events": [], "error": "Trello isn't set up on the server yet"}
        events = todays_events(c)
        if events is None:
            return {"ok": False, "error": STATUS["refresh_error"] or LOADING, "events": []}
        return {"ok": True, "events": events}

    if p0 == "trello":
        me = handler.me(c)
        if method == "GET" and sub == "link":
            r = c.execute("SELECT trello_username, linked_at FROM player_trello_links WHERE player_id=?", (me["id"],)).fetchone()
            return {"enabled": STATUS["enabled"], "linked": bool(r), "username": r[0] if r else None}
        if method == "GET" and sub == "members":
            if not STATUS["enabled"]:
                return {"ok": False, "error": "Trello isn't set up on the server yet", "members": []}
            members = board_members()
            if members is None:
                _refresh_now.set()
                return {"ok": False, "error": STATUS["refresh_error"] or LOADING, "members": []}
            taken = {r[0]: r[1] for r in c.execute(
                "SELECT l.trello_member_id, p.name FROM player_trello_links l JOIN players p ON p.id=l.player_id")}
            return {"ok": True, "members": [dict(m, linked_to=taken.get(m["id"])) for m in members]}
        if method == "POST" and sub == "link":
            b = handler.body()
            return link_player(c, me["id"], str(b.get("username", "")), str(b.get("member_id", "")))
        if method == "POST" and sub == "unlink":
            c.execute("DELETE FROM player_trello_links WHERE player_id=?", (me["id"],))
            return {"ok": True, "message": "Trello account unlinked"}
        if sub in ("status", "admin_link", "test_feed") and not P.is_admin(me):
            return {"ok": False, "error": "Admins only"}
        if method == "GET" and sub == "status":
            links = [{"player": r[0], "username": r[1]} for r in c.execute(
                "SELECT p.name, l.trello_username FROM player_trello_links l JOIN players p ON p.id=l.player_id ORDER BY p.name")]
            pending = [{"username": r[0], "count": r[1]} for r in c.execute(
                "SELECT trello_username, COUNT(*) FROM pending_rewards GROUP BY trello_member_id")]
            st = dict(STATUS, links=links, pending=pending)
            if STATUS["refresh_error"] and not st["last_error"]:
                st["last_error"] = "Display refresh: " + STATUS["refresh_error"]
            return st
        if method == "POST" and sub == "test_feed":
            kind = str(handler.body().get("kind", "check"))
            now = time.time()
            if kind == "map":
                c.execute("INSERT INTO work_feed(created, kind, card, item, player_name, rewards) VALUES(?,?,?,?,?,?)",
                          (now, "map", "", "Test Arena", "", "Crew unlocked the Test Arena arena (test)"))
            else:
                c.execute("INSERT INTO work_feed(created, kind, card, item, player_name, rewards) VALUES(?,?,?,?,?,?)",
                          (now, "check", "Load-In Wars", "Test highlight", me["name"], "+1 Universal, +1 Crew Credit"))
            return {"ok": True, "message": "Test highlight sent. The observer shows it within about 15 seconds."}
        if method == "POST" and sub == "admin_link":
            b = handler.body()
            return link_player(c, int(b.get("player_id") or 0), str(b.get("username", "")), str(b.get("member_id", "")))
    return None
