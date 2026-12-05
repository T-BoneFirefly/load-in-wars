"""Load-In Wars - Look Ahead (read-only).
Events Calendar cards due from tomorrow through the next 14 days, with checklist counts.
Checklist counts come from the card badges, so it's one Trello request per refresh (every 5 minutes).
A background thread does the Trello work; web requests only read the cache.

progression.handle() routes GET /api/lookahead here.
"""
import threading
import time
from datetime import datetime, timedelta

import trello_watcher as TW

DAYS = 14
REFRESH = 300          # seconds between refreshes
RETRY = 60             # sooner after a failure

_lock = threading.Lock()
_cache = {"data": None, "day": None, "error": None}
_started = False
_kick = threading.Event()


def _fetch():
    today = datetime.now().astimezone().date()
    start, end = today + timedelta(days=1), today + timedelta(days=DAYS)
    boards = [TW.EVENTS_BOARD] if TW.EVENTS_BOARD else list(TW.BOARDS)
    out = []
    for b in boards:
        for cd in TW.trello_get(f"/boards/{b}/cards", fields="name,due,badges,labels"):
            dt = TW._local_due(cd)
            if not dt or not (start <= dt.date() <= end):
                continue
            name = cd.get("name", "")
            rng = TW.time_range(name, dt)
            bd = cd.get("badges") or {}
            out.append({"id": cd.get("id"), "name": TW.short_title(name),
                        "date": dt.date().isoformat(), "due": dt.isoformat(),
                        "time": rng.split(" - ")[0], "range": rng,
                        "total": bd.get("checkItems", 0), "done": bd.get("checkItemsChecked", 0),
                        "theme": TW.event_theme(cd.get("labels"), name)})
    out.sort(key=lambda e: e["due"])
    return today, {"start": start.isoformat(), "end": end.isoformat(), "days": DAYS, "events": out}


def _loop():
    while True:
        wait = REFRESH
        try:
            day, data = _fetch()
            with _lock:
                _cache.update(data=data, day=day, error=None)
        except Exception as e:
            with _lock:
                _cache["error"] = f"{type(e).__name__}: {e}"
            wait = RETRY
        _kick.wait(wait)
        _kick.clear()


def _ensure_started():
    global _started
    if not _started and TW.STATUS.get("enabled"):
        _started = True
        threading.Thread(target=_loop, daemon=True, name="trello-lookahead").start()


def summary():
    if not TW.STATUS.get("enabled"):
        return {"ok": False, "error": "Trello isn't set up on the server yet", "events": []}
    _ensure_started()
    with _lock:
        data, day, err = _cache["data"], _cache["day"], _cache["error"]
    today = datetime.now().astimezone().date()
    if data is not None and day != today:
        _kick.set()                 # new day: refresh now, keep showing yesterday's window meanwhile
    if data is None:
        return {"ok": False, "error": err or TW.LOADING, "events": []}
    return dict(data, ok=True)
