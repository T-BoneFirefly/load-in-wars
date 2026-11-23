# Load-In Wars (v3: Arena Edition)

Async, turn-based artillery for the crew. 2–8 players, any team mix. Runs on the Pi on **port 8090** (stats relay stays on 8080).

## The arena
Every match generates a new arena-floor layout: seating bowl (stepped tiers — jump to climb), vomitory tunnel,
house floor with FOH riser and road cases, flown lighting trusses, a stage with legs you can crawl under,
drum riser, flown top truss with a hanging line array and video wall, a backstage ramp, and a loading dock.
**The Pit** in front of the stage drops straight to elimination. Stage side flips randomly each match.

## Controls
| | |
|---|---|
| Walk / jump / backflip | `A` `D` / `W` / `S` |
| Aim | click the map, `R` `F` fine-tune (Shift = 5°), `Q` `E` power |
| Weapon | `1`–`6` |
| Fire | `Space` |
| Tape Measure | `T` shoots the tape at your aim angle; while swinging `A`/`D` pump, `W`/`S` reel, `T` or `Space` let go (re-shoot mid-air) |
| Road case | `B`, then click |
| Camera | arrow keys pan, right-drag pan, mouse wheel zoom, `C` follow, `Z` overview, click the minimap to jump |

## Rules
- Teams rotate turns; teammates alternate. Free-for-all = everyone on their own team.
- Each turn: move (fuel bar — walking and jumps use it), up to 3 tape measure shots, 1 road case, then fire.
- Eliminated (HP 0 or fell in The Pit) = out for the rest of the round. Last team standing wins.
- "Balance uneven teams" gives smaller teams more HP per worm.
- Missed turn timer = auto-skip.

| Weapon | Ammo | Notes |
|---|---|---|
| 👕 T-Shirt Cannon | ∞ | Standard shot, wind affects it |
| 🎆 Pyro Mortar | 2 | Splits into 5 sparks |
| 🚜 Zamboni | 1 | Drives along the ground in the aimed direction, launches anyone it hits, explodes at walls |
| 🩹 Gaff Tape | 2 | Anyone near the hit can't move, jump, or use the tape on their next turn |
| 🏗️ Truss Drop | 1 | Click a spot; falls from the rigging |
| 🔊 Feedback Blast | 2 | Shockwave around you, big knockback |

## Upgrading from v2
Copy the new files over the old folder and restart: `sudo systemctl restart loadin-wars`.
Players and logins are kept. Matches started on v2 are closed automatically (the arena format changed).

## Install on the Pi (fresh)
```
scp -r loadin-wars t-bone@<pi-ip>:/home/t-bone/
ssh t-bone@<pi-ip>
sudo ss -tlnp | grep -E ':8080|:8090'      # 8080 should be the relay; 8090 should be free
sudo cp ~/loadin-wars/loadin-wars.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now loadin-wars
```
Players open `http://<pi-ip>:8090`. Logs: `journalctl -u loadin-wars -f`.

## TV Observer (FanConnect)
`http://<pi-ip>:8090/observer` — shows the whole arena between plays and zooms in to follow each shot.
Or upload `fanconnect/observer.html` and set `SERVER` near the top. Params: `match=auto|<id>`, `replay=90`, `poll=10`.
