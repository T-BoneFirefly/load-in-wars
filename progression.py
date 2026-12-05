"""Load-In Wars v4 - progression module (tokens, cosmetics, locker API, admin, Trello hookup).

Kept separate from server.py so gameplay code stays untouched.
server.py calls:
  progression.seed(c)                          inside init_db()
  progression.handle(self, method, parts, c)   at the end of Handler.api()
"""
import json
import os
import time

TOKEN_TYPES = ("universal", "hockey", "concert")

# Admins: comma-separated player names in the LOADIN_ADMINS env var (set in the systemd service file).
ADMINS = {n.strip().lower() for n in os.environ.get("LOADIN_ADMINS", "").split(",") if n.strip()}


def is_admin(row):
    return bool(row) and row["name"].lower() in ADMINS


# (id, name, category, cost, currency)
CATALOG = [
    # ---- Universal ----
    ("hat_white", "White Hard Hat", "hat", 5, "universal"),
    ("hat_red", "Red Hard Hat", "hat", 5, "universal"),
    ("hat_blue", "Blue Hard Hat", "hat", 5, "universal"),
    ("hat_black", "Black Hard Hat", "hat", 5, "universal"),
    ("hat_neon", "Neon Green Hard Hat", "hat", 5, "universal"),
    ("hat_orange", "Safety Orange Hard Hat", "hat", 5, "universal"),
    ("hat_locks", "Luscious Locks", "hat", 10, "universal"),
    ("eyes_safety", "Safety Glasses", "eyes", 5, "universal"),
    ("eyes_sunglasses", "Sunglasses", "eyes", 5, "universal"),
    ("eyes_angry", "Angry Eyes", "eyes", 5, "universal"),
    ("eyes_sleepy", "Sleepy Eyes", "eyes", 5, "universal"),
    ("eyes_crossed", "Cross-Eyed", "eyes", 5, "universal"),
    ("title_mission", "Technician On A Mission", "title", 10, "universal"),
    ("title_eic", "Engineer In Charge", "title", 10, "universal"),
    ("title_iptv", "IPTV Black Belt", "title", 10, "universal"),
    ("title_wrangler", "Cable Wrangler", "title", 10, "universal"),
    ("title_showready", "Show Ready", "title", 10, "universal"),
    ("trail_lightning", "Lightning Trail", "trail", 15, "universal"),
    ("trail_fire", "Fire Trail", "trail", 15, "universal"),
    ("trail_spark", "Spark Trail", "trail", 15, "universal"),
    ("trail_smoke", "Smoke Trail", "trail", 15, "universal"),
    ("trail_confetti", "Confetti Trail", "trail", 15, "universal"),
    ("emote_worm", "Worm Dance", "emote", 25, "universal"),
    ("hat_wizard", "Wizard Hat", "hat", 10, "universal"),
    ("eyes_anime_blue", "Anime Eyes (Blue)", "eyes", 5, "universal"),
    ("eyes_anime_brown", "Anime Eyes (Brown)", "eyes", 5, "universal"),
    ("eyes_anime_green", "Anime Eyes (Green)", "eyes", 5, "universal"),
    ("eyes_anime_purple", "Anime Eyes (Purple)", "eyes", 5, "universal"),
    ("eyes_anime_red", "Anime Eyes (Red)", "eyes", 5, "universal"),
    ("acc_blush_pink", "Blush (Pink)", "accessory", 5, "universal"),
    ("acc_blush_rouge", "Blush (Rouge)", "accessory", 5, "universal"),
    # ---- Winter 2026 (seasonal) ----
    ("hat_beanie_pink", "Beanie (Pink)", "hat", 5, "universal"),
    ("hat_beanie_teal", "Beanie (Teal)", "hat", 5, "universal"),
    ("hat_beanie_red", "Beanie (Red)", "hat", 5, "universal"),
    ("hat_beanie_yellow", "Beanie (Yellow)", "hat", 5, "universal"),
    ("hat_elf", "Elf Hat", "hat", 10, "universal"),
    ("hat_winter", "Winter Hat", "hat", 10, "universal"),
    # ---- Hockey ----
    ("acc_foamfinger", "Foam Finger", "accessory", 5, "hockey"),
    ("acc_facepaint", "Face Paint", "accessory", 5, "hockey"),
    ("hat_thunderbug", "ThunderBug Hat", "hat", 10, "hockey"),
    ("title_1stline", "1st Line Center", "title", 10, "hockey"),
    ("title_backwards", "Able To Skate Backwards", "title", 10, "hockey"),
    ("title_putmein", "Put Me In Coach", "title", 10, "hockey"),
    ("title_bench", "Benchwarmer", "title", 10, "hockey"),
    ("hat_bolt_home", "Lightning Helmet (Home)", "hat", 15, "hockey"),
    ("hat_bolt_away", "Lightning Helmet (Away)", "hat", 15, "hockey"),
    ("hat_bolt_remix", "Lightning Helmet (Hometown Remix)", "hat", 15, "hockey"),
    ("emote_goal", "Goal Celebration", "emote", 25, "hockey"),
    ("emote_tesla", "Tesla Coil Celebration", "emote", 50, "hockey"),
    # ---- Concert ----
    ("acc_vip", "VIP Credential", "accessory", 10, "concert"),
    ("acc_tour", "Tour Credential", "accessory", 15, "concert"),
    ("title_allaccess", "All Access", "title", 10, "concert"),
    ("title_onthelist", "On The List", "title", 10, "concert"),
    ("title_realvip", "The Real VIP", "title", 10, "concert"),
    ("title_a1", "A1 From Day 1", "title", 10, "concert"),
    ("emote_rock", "Rock & Roll Celebration", "emote", 25, "concert"),
]


# Seasonal releases. Items in a season can only be bought while it's active; owners keep them forever.
# To end a season, set "active": False and restart the service.
SEASONS = {
    "winter2026": {"name": "Winter 2026", "active": True},
}
SEASON_OF = {i: "winter2026" for i in ("hat_beanie_pink", "hat_beanie_teal", "hat_beanie_red", "hat_beanie_yellow",
                                       "hat_elf", "hat_winter")}
def season_info(sid):
    if not sid:
        return None
    s = SEASONS.get(sid, {})
    return {"id": sid, "name": s.get("name", sid), "active": bool(s.get("active"))}
def rarity(cost):
    if cost >= 40:
        return "Legendary"
    if cost >= 25:
        return "Epic"
    if cost >= 15:
        return "Rare"
    if cost >= 10:
        return "Uncommon"
    return "Common"


def seed(c):
    """Load/refresh the cosmetic catalog, add Trello tables, start the Trello watcher. Safe on every startup."""
    try:
        c.execute("ALTER TABLE cosmetics ADD COLUMN season TEXT")   # one-time upgrade for existing databases
    except Exception:
        pass
    c.executemany(
        "INSERT OR REPLACE INTO cosmetics(id, name, category, cost, currency_type, season) VALUES(?,?,?,?,?,?)",
        [row + (SEASON_OF.get(row[0]),) for row in CATALOG],
    )
    import trello_watcher
    trello_watcher.ensure_schema(c)
    trello_watcher.start()


# ---------------- helpers (also used by the Trello watcher) ----------------
def get_tokens(c, pid):
    out = {t: 0 for t in TOKEN_TYPES}
    for r in c.execute("SELECT token_type, amount FROM player_tokens WHERE player_id=?", (pid,)):
        out[r[0]] = r[1]
    return out


def add_tokens(c, pid, token_type, n):
    c.execute(
        "INSERT INTO player_tokens(player_id, token_type, amount) VALUES(?,?,?) "
        "ON CONFLICT(player_id, token_type) DO UPDATE SET amount = amount + excluded.amount",
        (pid, token_type, n),
    )


def log_reward(c, pid, text):
    c.execute("INSERT INTO reward_log(player_id, description, created) VALUES(?,?,?)", (pid, text, time.time()))


def get_inventory(c, pid):
    rows = c.execute(
        "SELECT i.cosmetic_id, i.equipped, i.unlocked_at, k.name, k.category, k.cost, k.currency_type, k.season "
        "FROM player_inventory i JOIN cosmetics k ON k.id = i.cosmetic_id "
        "WHERE i.player_id=? ORDER BY k.category, k.name",
        (pid,),
    ).fetchall()
    return [{"id": r[0], "equipped": bool(r[1]), "unlocked_at": r[2], "name": r[3], "category": r[4],
             "rarity": rarity(r[5]), "currency": r[6], "season": season_info(r[7])} for r in rows]


def equipped_map(c, pid):
    return {i["category"]: i["id"] for i in get_inventory(c, pid) if i["equipped"]}


def all_looks(c):
    """Equipped cosmetics for every player: {player_id: {category: cosmetic_id}}. Titles include display text."""
    out = {}
    for r in c.execute(
            "SELECT i.player_id, k.category, k.id, k.name FROM player_inventory i "
            "JOIN cosmetics k ON k.id = i.cosmetic_id WHERE i.equipped=1"):
        look = out.setdefault(str(r[0]), {})
        look[r[1]] = r[2]
        if r[1] == "title":
            look["title_text"] = r[3]
    return out


def admin_matches(c):
    """Every match, newest first, for the admin match controls."""
    out = []
    for m in c.execute("SELECT id, name, config, status, winner, current, created FROM matches ORDER BY id DESC").fetchall():
        try:
            roster = json.loads(m[2]).get("roster", [])
        except Exception:
            roster = []
        names = {p["id"]: p["name"] for p in roster}
        turns = c.execute("SELECT COUNT(*) FROM turns WHERE match_id=?", (m[0],)).fetchone()[0]
        out.append({"id": m[0], "name": m[1], "status": m[3], "winner": m[4], "turns": turns,
                    "current": names.get(m[5]), "players": [p["name"] for p in roster], "created": m[6]})
    return out


# ---------------- API ----------------
def handle(handler, method, parts, c):
    """Return a JSON-able result for progression routes, or None if the route isn't ours."""
    p0 = parts[0] if parts else ""

    if method == "GET" and p0 == "looks":
        # Public, read-only: used by the renderer (game + observer) to draw cosmetics.
        return all_looks(c)

    if method == "GET" and p0 == "locker":
        me = handler.me(c)
        return {"player": {"id": me["id"], "name": me["name"]}, "is_admin": is_admin(me),
                "tokens": get_tokens(c, me["id"]),
                "inventory": get_inventory(c, me["id"]),
                "equipped": equipped_map(c, me["id"])}

    if method == "GET" and p0 == "store":
        me = handler.me(c)
        tokens = get_tokens(c, me["id"])
        owned = {r[0] for r in c.execute("SELECT cosmetic_id FROM player_inventory WHERE player_id=?", (me["id"],))}
        items = []
        for r in c.execute("SELECT id, name, category, cost, currency_type, season FROM cosmetics ORDER BY currency_type, cost, name"):
            sea = season_info(r[5])
            if sea and not sea["active"] and r[0] not in owned:
                continue                      # past seasonal items are hidden unless you already own them
            items.append({"id": r[0], "name": r[1], "category": r[2], "cost": r[3], "currency": r[4],
                          "rarity": rarity(r[3]), "owned": r[0] in owned, "season": sea,
                          "affordable": tokens.get(r[4], 0) >= r[3]})
        return {"tokens": tokens, "items": items}

    if method == "GET" and p0 == "rewards":
        me = handler.me(c)
        rows = c.execute("SELECT description, created FROM reward_log WHERE player_id=? ORDER BY created DESC LIMIT 50",
                         (me["id"],)).fetchall()
        return [{"description": r[0], "created": r[1]} for r in rows]

    if method == "POST" and p0 == "buy":
        # body: {"id": "<cosmetic id>"}
        me = handler.me(c)
        item_id = str(handler.body().get("id", ""))
        item = c.execute("SELECT id, name, cost, currency_type, season FROM cosmetics WHERE id=?", (item_id,)).fetchone()
        if not item:
            return {"ok": False, "error": "Unknown item"}
        sea = season_info(item[4])
        if sea and not sea["active"]:
            return {"ok": False, "error": f"{sea['name']} items are no longer available"}
        if c.execute("SELECT 1 FROM player_inventory WHERE player_id=? AND cosmetic_id=?", (me["id"], item_id)).fetchone():
            return {"ok": False, "error": "You already own this"}
        cost, cur = item[2], item[3]
        if get_tokens(c, me["id"]).get(cur, 0) < cost:
            return {"ok": False, "error": f"Not enough {cur.title()} tokens"}
        add_tokens(c, me["id"], cur, -cost)
        c.execute("INSERT INTO player_inventory(player_id, cosmetic_id, equipped, unlocked_at) VALUES(?,?,0,?)",
                  (me["id"], item_id, time.time()))
        log_reward(c, me["id"], f"Bought {item[1]} (-{cost} {cur.title()})")
        return {"ok": True, "tokens": get_tokens(c, me["id"])}

    if method == "POST" and p0 == "equip":
        # body: {"id": "<cosmetic id>"} to equip, or {"category": "hat"} to empty that slot
        me = handler.me(c)
        b = handler.body()
        item_id = b.get("id")
        if item_id:
            row = c.execute("SELECT k.category FROM player_inventory i JOIN cosmetics k ON k.id = i.cosmetic_id "
                            "WHERE i.player_id=? AND i.cosmetic_id=?", (me["id"], item_id)).fetchone()
            if not row:
                return {"ok": False, "error": "You don't own this"}
            category = row[0]
        else:
            category = str(b.get("category", ""))
        # one item per slot: clear the slot, then equip the chosen item
        c.execute("UPDATE player_inventory SET equipped=0 WHERE player_id=? AND cosmetic_id IN "
                  "(SELECT id FROM cosmetics WHERE category=?)", (me["id"], category))
        if item_id:
            c.execute("UPDATE player_inventory SET equipped=1 WHERE player_id=? AND cosmetic_id=?", (me["id"], item_id))
        return {"ok": True, "equipped": equipped_map(c, me["id"])}

    # ---------------- admin (testing / management) ----------------
    if p0 == "admin":
        me = handler.me(c)
        if not is_admin(me):
            return {"ok": False, "error": "Admins only"}
        sub = parts[1] if len(parts) > 1 else ""
        b = handler.body() if method == "POST" else {}

        def target():
            pid = int(b.get("player_id") or me["id"])
            row = c.execute("SELECT id, name FROM players WHERE id=?", (pid,)).fetchone()
            if not row:
                raise ValueError("Unknown player")
            return row

        def target_match():
            mid = int(b.get("match_id") or 0)
            row = c.execute("SELECT id, name, status FROM matches WHERE id=?", (mid,)).fetchone()
            if not row:
                raise ValueError("Unknown match")
            return row

        def grant(pid, cid):
            c.execute("INSERT OR IGNORE INTO player_inventory(player_id, cosmetic_id, equipped, unlocked_at) "
                      "VALUES(?,?,0,?)", (pid, cid, time.time()))

        try:
            if method == "GET" and sub == "":
                players = []
                for r in c.execute("SELECT id, name FROM players ORDER BY name").fetchall():
                    n = c.execute("SELECT COUNT(*) FROM player_inventory WHERE player_id=?", (r[0],)).fetchone()[0]
                    players.append({"id": r[0], "name": r[1], "tokens": get_tokens(c, r[0]), "owned": n})
                items = [{"id": r[0], "name": r[1], "category": r[2], "currency": r[3]}
                         for r in c.execute("SELECT id, name, category, currency_type FROM cosmetics ORDER BY category, name")]
                return {"ok": True, "players": players, "items": items, "token_types": list(TOKEN_TYPES),
                        "matches": admin_matches(c)}

            if method == "POST" and sub == "end_match":
                m = target_match()
                if m["status"] != "active":
                    return {"ok": False, "error": f"Match #{m['id']} is already over"}
                # Same result as a draw: no winner, nobody's turn.
                c.execute("UPDATE matches SET status='over', winner=-1, current=NULL WHERE id=?", (m["id"],))
                return {"ok": True, "message": f"Ended match #{m['id']} ({m['name']}) with no winner"}

            if method == "POST" and sub == "delete_match":
                m = target_match()
                c.execute("DELETE FROM turns WHERE match_id=?", (m["id"],))
                c.execute("DELETE FROM notes WHERE match_id=?", (m["id"],))
                c.execute("DELETE FROM matches WHERE id=?", (m["id"],))
                return {"ok": True, "message": f"Removed match #{m['id']} ({m['name']}) and its turn history"}

            if method == "POST" and sub == "unlock_all":
                t = target()
                for r in c.execute("SELECT id FROM cosmetics").fetchall():
                    grant(t["id"], r[0])
                log_reward(c, t["id"], "Admin: unlocked every cosmetic")
                return {"ok": True, "message": f"Unlocked every cosmetic for {t['name']}"}

            if method == "POST" and sub == "grant":
                t = target()
                cid = str(b.get("cosmetic_id", ""))
                item = c.execute("SELECT name FROM cosmetics WHERE id=?", (cid,)).fetchone()
                if not item:
                    return {"ok": False, "error": "Unknown cosmetic"}
                grant(t["id"], cid)
                log_reward(c, t["id"], f"Admin gift: {item[0]}")
                return {"ok": True, "message": f"Gave {item[0]} to {t['name']}"}

            if method == "POST" and sub == "tokens":
                t = target()
                tt = str(b.get("token_type", ""))
                if tt not in TOKEN_TYPES:
                    return {"ok": False, "error": "Unknown token type"}
                amt = int(b.get("amount") or 0)
                bal = get_tokens(c, t["id"]).get(tt, 0)
                amt = max(amt, -bal)  # never go below zero
                add_tokens(c, t["id"], tt, amt)
                log_reward(c, t["id"], f"Admin: {amt:+d} {tt.title()}")
                return {"ok": True, "message": f"{t['name']}: {amt:+d} {tt.title()} (now {bal + amt})"}

            if method == "POST" and sub == "reset":
                t = target()
                c.execute("DELETE FROM player_inventory WHERE player_id=?", (t["id"],))
                c.execute("DELETE FROM player_tokens WHERE player_id=?", (t["id"],))
                log_reward(c, t["id"], "Admin: tokens and cosmetics reset")
                return {"ok": True, "message": f"Reset {t['name']} to zero tokens and no cosmetics"}
        except ValueError as e:
            return {"ok": False, "error": str(e)}
        return {"ok": False, "error": "Unknown admin action"}
    if method == "GET" and p0 == "leaderboard":
        import leaderboard
        return leaderboard.summary(c)
    if method == "GET" and p0 == "lookahead":
        import lookahead
        return lookahead.summary()

    # Trello linking, crew progress, watcher status
    import trello_watcher
    return trello_watcher.handle(handler, method, parts, c)
