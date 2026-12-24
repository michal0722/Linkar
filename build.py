#!/usr/bin/env python3
"""Převede PID_GTFS.zip na malý soubor web/data.json pro aplikaci.

Použití:  python3 build.py PID_GTFS.zip web
Nepotřebuje žádné knihovny navíc.
"""
import csv, io, json, math, sys, zipfile
from collections import defaultdict
from datetime import date, timedelta
from itertools import groupby

src, out = sys.argv[1], sys.argv[2]
z = zipfile.ZipFile(src)


def rows(name):
    return csv.DictReader(io.TextIOWrapper(z.open(name), encoding="utf-8-sig", newline=""))


def day(s):
    return date(int(s[:4]), int(s[4:6]), int(s[6:]))


def minutes(s):
    h, m, _ = s.split(":")
    return int(h) * 60 + int(m)


class Table:
    """Očísluje opakující se hodnoty."""
    def __init__(self):
        self.ix, self.items = {}, []

    def __call__(self, v):
        if v not in self.ix:
            self.ix[v] = len(self.items)
            self.items.append(v)
        return self.ix[v]


# --- platnost: každý kalendář se převede na bitovou masku dnů ---------------
info = next(rows("feed_info.txt"))
first, last = day(info["feed_start_date"]), day(info["feed_end_date"])
days = min((last - first).days + 1, 30)
WD = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
mask = {}
for c in rows("calendar.txt"):
    a, b, m = day(c["start_date"]), day(c["end_date"]), 0
    for i in range(days):
        d = first + timedelta(i)
        if a <= d <= b and c[WD[d.weekday()]] == "1":
            m |= 1 << i
    mask[c["service_id"]] = m
for c in rows("calendar_dates.txt"):
    i = (day(c["date"]) - first).days
    if 0 <= i < days:
        m = mask.get(c["service_id"], 0)
        mask[c["service_id"]] = m | 1 << i if c["exception_type"] == "1" else m & ~(1 << i)

# --- linky ------------------------------------------------------------------
agencies = Table()
agency_of = {(a["route_id"], a["sub_agency_id"]): agencies(a["sub_agency_name"]) for a in rows("route_sub_agencies.txt")}
route_ix, routes = {}, []
for r in rows("routes.txt"):
    route_ix[r["route_id"]] = len(routes)
    routes.append([r["route_id"], r["route_short_name"], r["route_long_name"], int(r["route_type"]),
                   r["route_color"], r["route_text_color"],
                   int(r["is_night"]) | int(r["is_regional"]) << 1 | int(r["is_substitute_transport"]) << 2])

trips = {t["trip_id"]: t for t in rows("trips.txt") if mask.get(t["service_id"], 0)}

# --- jízdní doby -> vzory tras (stejné zastávky) + profily (stejné doby) -----
pole_ids, heads, names, masks, profiles = Table(), Table(), Table(), Table(), Table()
patterns, by_pattern, uids = Table(), defaultdict(list), {}
ends = {}
for tid, st in groupby(rows("stop_times.txt"), key=lambda s: s["trip_id"]):
    t = trips.get(tid)
    if not t:
        continue
    if tid in uids:
        sys.exit(f"stop_times.txt není seřazený podle spojů ({tid})")
    # body, kde se jen projíždí, vynecháme
    st = [s for s in st if not (s["pickup_type"] == "1" and s["drop_off_type"] == "1") and s["stop_id"][0] != "T"]
    if len(st) < 2:
        continue
    p = patterns((route_ix[t["route_id"]], int(t["direction_id"] or 0),
                  tuple(pole_ids(s["stop_id"]) for s in st),
                  "".join(str(int(s["pickup_type"] or 0) * 4 + int(s["drop_off_type"] or 0)).rjust(2, "0") for s in st)))
    start = minutes(st[0]["departure_time"])
    prof, prev = [], start
    for s in st:
        a, d = minutes(s["arrival_time"]), minutes(s["departure_time"])
        prof += [a - prev, d - a]
        prev = d
    prof[0] = prof[1] = 0
    uids[tid] = None
    ends[tid] = (start, prev)
    by_pattern[p].append((start, profiles(tuple(prof)), masks(mask[t["service_id"]]), heads(t["trip_headsign"]),
                          (t["wheelchair_accessible"] == "1") | (t["exceptional"] == "1") << 1,
                          agency_of.get((t["route_id"], t["sub_agency_id"]), -1), names(t["trip_short_name"]), tid))

n, columns, counts = 0, [[] for _ in range(7)], []
for p in range(len(patterns.items)):
    ts = sorted(by_pattern[p])
    counts.append(len(ts))
    prev = 0
    for t in ts:
        uids[t[7]] = n
        n += 1
        for c, v in zip(columns, (t[0] - prev,) + t[1:7]):
            c.append(v)
        prev = t[0]

# --- spoje, které pokračují dál bez přestupu -------------------------------
blocks, follow = defaultdict(list), []
for tid, t in trips.items():
    if t["block_id"] and tid in ends:
        blocks[t["block_id"]].append(tid)
for b in blocks.values():
    b.sort(key=lambda t: ends[t])
    for i, a in enumerate(b):
        left = mask[trips[a]["service_id"]]
        for c in b[i + 1:]:
            m = mask[trips[c]["service_id"]]
            if left & m and ends[c][0] >= ends[a][1]:
                follow.append([uids[a], uids[c]])
                left &= ~m

# --- zastávky: sloupky stejného jména do 1,2 km od sebe tvoří jednu zastávku -
stops = {s["stop_id"]: s for s in rows("stops.txt") if s["stop_id"] in pole_ids.ix}


def dist(a, b):
    k = math.cos(math.radians(50))
    return math.hypot(a[0] - b[0], (a[1] - b[1]) * k) * 111320


byname = defaultdict(list)
for sid in pole_ids.items:
    s = stops[sid]
    byname[s["stop_name"]].append((float(s["stop_lat"]), float(s["stop_lon"]), sid))
groups, group_of = [], {}
for name in sorted(byname):
    left = byname[name]
    while left:
        cluster, todo = [], [left.pop()]
        while todo:
            q = todo.pop()
            cluster.append(q)
            near = [x for x in left if dist(x, q) < 1200]
            left = [x for x in left if dist(x, q) >= 1200]
            todo += near
        for q in cluster:
            group_of[q[2]] = len(groups)
        groups.append(name)

change = {t["from_stop_id"]: int(t["min_transfer_time"]) // 60 for t in rows("transfers.txt")
          if t["transfer_type"] == "2" and t["from_stop_id"] == t["to_stop_id"]}
poles = []
for sid in pole_ids.items:
    s = stops[sid]
    poles.append([group_of[sid], round(float(s["stop_lat"]) * 1e5), round(float(s["stop_lon"]) * 1e5),
                  s["platform_code"], s["zone_id"], change.get(sid, 1)])

data = {
    "version": f"{first}", "from": f"{first}", "days": days, "agencies": agencies.items, "routes": routes,
    "groups": groups, "poles": poles, "heads": heads.items, "names": names.items, "masks": masks.items,
    "profiles": profiles.items, "patterns": [[r, d, list(s), f] for r, d, s, f in patterns.items], "counts": counts,
    "trips": columns, "follow": follow,
}
if n < 1000:
    sys.exit("Podezřele málo spojů, data nepřepisuji.")
with open(f"{out}/data.json", "w", encoding="utf-8") as f:
    f.write("{\n" + ",\n".join(f"{json.dumps(k)}:{json.dumps(v, ensure_ascii=False, separators=(',', ':'))}" for k, v in data.items()) + "\n}\n")
with open(f"{out}/version.json", "w") as f:
    json.dump({"version": f"{first}"}, f)
print(f"{len(routes)} linek, {len(groups)} zastávek, {n} spojů, {len(patterns.items)} tras, platnost {first} až {last}")
