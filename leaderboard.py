"""Load-In Wars - Crew Credits leaderboards + shared crew goal (read-only).
Builds personal crew-credit totals from records the Trello watcher already keeps:
  checkitem_log      one row per paid checklist item (who, when, how many crew credits)
  processed_rewards  the game player it was paid to (empty if their Trello wasn't linked yet)
  crew_progress / map_unlocks   the shared crew total and arena unlocks
Credits earned before a player linked Trello are matched through their Trello name, so they count
as soon as the player links. Nothing here writes to the database or contacts Trello.

progression.handle() routes GET /api/leaderboard here.
"""
import time
from datetime import datetime, timedelta

TOP = 10
RECENT_UNLOCK = 24 * 3600      # an arena unlocked within this window gets the "Unlocked!" moment


def week_start(now=None):
    """Sunday 12:00am (Pi's local time) that starts the current Sunday-Saturday week."""
    d = (now or datetime.now()).date()
    start = d - timedelta(days=(d.weekday() + 1) % 7)   # weekday(): Monday=0 ... Sunday=6
    return start, time.mktime(start.timetuple())


def _member_index():
    """Trello full name / username (lowercase) -> Trello member id, from the watcher's cached member list."""
    try:
        import trello_watcher as TW
        members = TW.board_members() or []
    except Exception:
        members = []
    idx = {}
    for m in members:
        for k in (m.get("fullName"), m.get("username")):
            if k:
                idx.setdefault(k.strip().lower(), m["id"])
    return idx


def _ranked(totals, names):
    rows = sorted(((pid, n) for pid, n in totals.items() if n > 0),
                  key=lambda x: (-x[1], names.get(x[0], "").lower()))
    out, prev, rank = [], None, 0
    for i, (pid, n) in enumerate(rows[:TOP]):
        if n != prev:                 # ties share a rank
            rank, prev = i + 1, n
        out.append({"rank": rank, "id": pid, "name": names.get(pid, "?"), "credits": n})
    return out


def _crew_goal(c, week_ts):
    """Shared crew total, arena unlock track, and progress from the last unlock to the next one."""
    try:
        import trello_watcher as TW
        arena_list = list(TW.MAPS)
    except Exception:
        arena_list = []
    r = c.execute("SELECT value FROM crew_progress WHERE key='credits'").fetchone()
    total = r[0] if r else 0
    maps, now = [], time.time()
    for name, need in arena_list:
        u = c.execute("SELECT unlocked, unlocked_at FROM map_unlocks WHERE map_name=?", (name,)).fetchone()
        maps.append({"name": name, "needed": need, "unlocked": bool(u and u[0]), "unlocked_at": (u[1] if u else None)})
    nxt = next((m for m in maps if not m["unlocked"]), None)
    floor = max([m["needed"] for m in maps if m["unlocked"]] or [0])
    recent = [m for m in maps if m["unlocked"] and m["unlocked_at"] and now - m["unlocked_at"] < RECENT_UNLOCK]
    recent.sort(key=lambda m: m["unlocked_at"], reverse=True)
    week = c.execute("SELECT COALESCE(SUM(crew), 0) FROM checkitem_log WHERE created >= ?", (week_ts,)).fetchone()[0]
    return {"credits": total,
            "week": week,
            "maps": [{"name": m["name"], "needed": m["needed"], "unlocked": m["unlocked"]} for m in maps],
            "next": ({"name": nxt["name"], "needed": nxt["needed"], "from": floor,
                      "to_go": max(0, nxt["needed"] - total)} if nxt else None),
            "recent_unlock": recent[0]["name"] if recent else None}


def summary(c):
    names = {r[0]: r[1] for r in c.execute("SELECT id, name FROM players")}
    links = {r[0]: r[1] for r in c.execute("SELECT trello_member_id, player_id FROM player_trello_links")}
    members = _member_index()
    start_date, start_ts = week_start()
    all_time, week = {}, {}
    rows = c.execute("SELECT l.player_name, l.created, l.crew, r.player_id FROM checkitem_log l "
                     "LEFT JOIN processed_rewards r ON r.reward_id = 'trello:' || l.item_id").fetchall()
    for r in rows:
        pname, created, crew, pid = r[0], r[1], r[2] or 0, r[3]
        if crew <= 0:
            continue
        if pid is None:               # earned before linking: match by Trello name
            mid = members.get((pname or "").strip().lower())
            pid = links.get(mid) if mid else None
        if pid is None or pid not in names:
            continue
        all_time[pid] = all_time.get(pid, 0) + crew
        if (created or 0) >= start_ts:
            week[pid] = week.get(pid, 0) + crew
    return {"ok": True,
            "all_time": _ranked(all_time, names),
            "week": _ranked(week, names),
            "week_of": f"{start_date:%B} {start_date.day}",
            "week_start": start_ts,
            "crew": _crew_goal(c, start_ts),
            "now": time.time()}
