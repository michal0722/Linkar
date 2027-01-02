#!/usr/bin/env python3
"""Turn public transport feeds into offline timetable web apps.

python3 build.py                     builds all timetables in feeds/ and the opening page
python3 build.py pid --feed FILE     builds only feeds/pid.json, from a file already downloaded

The finished site is written to dist/, each app to its own folder.
Only the Python standard library is needed.
"""
import argparse, csv, glob, gzip, hashlib, heapq, io, json, math, os, re, shutil, subprocess, sys, time, urllib.request, zipfile, zlib
from collections import Counter, defaultdict
from datetime import date, timedelta

FORMAT = 5                                                   # raise when the layout of data.json changes
HERE = os.path.dirname(os.path.abspath(__file__))
WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]

args = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
args.add_argument("app", nargs="?", help="name of a file in feeds/, all of them when left out")
args.add_argument("--feed", help="zip file or address, overrides the one in feeds/")
args.add_argument("--version", default="dev", help="version shown in the app, usually the git tag")
args.add_argument("--date", help="build as if today was this day")
args.add_argument("--out", default="dist")
args = args.parse_args()
escape = lambda s: s.replace("&", "&amp;").replace('"', "&quot;").replace("<", "&lt;")


with open(os.path.join(HERE, "site.json"), encoding="utf-8") as f:
    site = json.load(f)


def settings(app):
    with open(os.path.join(HERE, "feeds", app + ".json"), encoding="utf-8") as f:
        return json.load(f)


def app_names():
    """The default one comes first."""
    names = (os.path.basename(f)[:-5] for f in glob.glob(os.path.join(HERE, "feeds", "*.json")))
    return sorted(names, key=lambda a: (a != site.get("default"), a))


def build_all():
    """Each app is built separately; when one fails, its previous version in dist/ stays."""
    apps = app_names()
    built, failed = [], []
    for app in apps:
        extra = ["--date", args.date] if args.date else []
        if subprocess.run([sys.executable, os.path.abspath(__file__), app, "--version", args.version, "--out", args.out, *extra]).returncode:
            failed.append(app)
            print(f"::warning::{app} could not be built" + (", its previous version stays" if os.path.exists(os.path.join(args.out, app, "data.json")) else ""), flush=True)
        if os.path.exists(os.path.join(args.out, app, "data.json")):
            built.append(app)
    for old in glob.glob(os.path.join(args.out, "*", "version.json")):
        if os.path.basename(os.path.dirname(old)) not in apps:
            shutil.rmtree(os.path.dirname(old))              # apps removed from feeds/
    if len(failed) == len(apps):
        sys.exit("No app could be built.")
    shutil.copy(os.path.join(HERE, "web", "icon-192.png"), args.out)
    with open(os.path.join(HERE, "home", "index.html"), encoding="utf-8") as f:
        page = f.read()
    first = site.get("default") if site.get("default") in built else built[0]
    for key, value in (("name", escape(site["name"])), ("apps", json.dumps(built)), ("default", first),
                       ("links", " ".join(f'<a href="{a}/">{escape(settings(a)["name"])}</a>' for a in built))):
        page = page.replace("{{" + key + "}}", value)
    with open(os.path.join(HERE, "home", "sw.js"), encoding="utf-8") as f:
        worker = f.read().replace("{{build}}", f"{zlib.crc32(page.encode()):08x}")
    for name, content in (("index.html", page), ("sw.js", worker)):
        with open(os.path.join(args.out, name), "w", encoding="utf-8") as f:
            f.write(content)


if not args.app:
    build_all()
    sys.exit()
config = settings(args.app)
args.out = os.path.join(args.out, args.app)
for key in ("id", "name", "feed", "source", "language"):
    if not config.get(key):
        sys.exit(f"feeds/{args.app}.json: '{key}' is missing")
if not re.fullmatch(r"[a-z0-9-]+", config["id"]):
    sys.exit(f"feeds/{args.app}.json: 'id' may contain only a-z, 0-9 and -")
today = date.fromisoformat(args.date) if args.date else date.today()


def open_feed(where):
    if not re.match(r"https?://", where):
        return zipfile.ZipFile(where)
    for attempt in range(5):
        try:
            request = urllib.request.Request(where, headers={"User-Agent": "gtfs-timetable-app"})
            with urllib.request.urlopen(request, timeout=300) as r:
                return zipfile.ZipFile(io.BytesIO(r.read()))
        except (OSError, zipfile.BadZipFile) as e:
            print(f"Download failed ({e}), attempt {attempt + 1} of 5")
            time.sleep(30 if attempt < 4 else 0)
    sys.exit("The feed could not be downloaded.")


feed = open_feed(args.feed or config["feed"])
# some feeds are zipped together with their folder
inside = {os.path.basename(n): n for n in feed.namelist() if n.endswith(".txt")}
tables = None
if config.get("format") == "netex":
    import netex
    tables = netex.read(feed, config)


def rows(name):
    """Rows of one GTFS file; a missing optional file is simply empty."""
    if tables is not None:
        yield from tables.get(name, [])
        return
    if name not in inside:
        return
    with feed.open(inside[name]) as f:
        reader = csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig", newline=""), skipinitialspace=True, restval="")
        reader.fieldnames = [c.strip() for c in reader.fieldnames or []]
        yield from reader


def day(s):
    return date(int(s[:4]), int(s[4:6]), int(s[6:8]))


def number(s, default=0):
    return int(s) if s and s.strip() else default


def clock(s):
    """'25:10:30' -> seconds, None when the time is not given"""
    if not s or not s.strip():
        return None
    h, m, sec = s.split(":")
    return int(h) * 3600 + int(m) * 60 + int(sec)


def distance(a, b):
    return math.hypot(a[0] - b[0], (a[1] - b[1]) * math.cos(math.radians(a[0]))) * 111320


class Table:
    """Numbers repeated values."""
    def __init__(self):
        self.ix, self.items = {}, []

    def __call__(self, v):
        if v not in self.ix:
            self.ix[v] = len(self.items)
            self.items.append(v)
        return self.ix[v]


class Trip:
    """stops = [(stop, arrival, departure, pickup, drop-off, arrival seconds, departure seconds)], times in minutes"""
    __slots__ = "route dir stops mask head wheel extra agency name id block".split()

    def __init__(self, **k):
        for a, v in k.items():
            setattr(self, a, v)


# ---------- days of service ----------
calendar, exceptions = list(rows("calendar.txt")), list(rows("calendar_dates.txt"))
info = next(rows("feed_info.txt"), {})
known = [day(c["start_date"]) for c in calendar] + [day(c["date"]) for c in exceptions if c["exception_type"] == "1"]
ends = [day(c["end_date"]) for c in calendar] + [day(c["date"]) for c in exceptions if c["exception_type"] == "1"]
if not known:
    sys.exit("The feed has no days of service.")
first = day(info["feed_start_date"]) if info.get("feed_start_date") else min(known)
last = day(info["feed_end_date"]) if info.get("feed_end_date") else max(ends)
span = min(config.get("days", 14), 30)                       # the app keeps days in a 32-bit mask
if last < today:
    print(f"Warning: the feed ended on {last}")
    first = max(first, last - timedelta(span - 1))
else:
    first = max(first, today - timedelta(today.weekday()))   # feeds valid for months start with this week
days = min((last - first).days + 1, span)
last = first + timedelta(days - 1)

mask = {}                                                    # service -> bit mask of days
for c in calendar:
    a, b, m = day(c["start_date"]), day(c["end_date"]), 0
    for i in range(days):
        d = first + timedelta(i)
        if a <= d <= b and c[WEEKDAYS[d.weekday()]] == "1":
            m |= 1 << i
    mask[c["service_id"]] = m
for c in exceptions:
    i = (day(c["date"]) - first).days
    if 0 <= i < days:
        m = mask.get(c["service_id"], 0)
        mask[c["service_id"]] = m | 1 << i if c["exception_type"] == "1" else m & ~(1 << i)

# ---------- stops, routes, agencies ----------
all_stops = {s["stop_id"]: s for s in rows("stops.txt")}
all_routes = {r["route_id"]: r for r in rows("routes.txt")}
agency_name = {a.get("agency_id", ""): a["agency_name"] for a in rows("agency.txt")}
sub_agency = {(a["route_id"], a["sub_agency_id"]): a["sub_agency_name"] for a in rows("route_sub_agencies.txt")}
transfers = list(rows("transfers.txt"))
change = {t["from_stop_id"]: number(t.get("min_transfer_time")) // 60 for t in transfers
          if t["transfer_type"] == "2" and t["from_stop_id"] == t["to_stop_id"] and t["from_stop_id"]}


def position(sid):
    s = all_stops[sid]
    for s in (s, all_stops.get(s.get("parent_station"))):
        if s and s["stop_lat"].strip() and s["stop_lon"].strip():
            return float(s["stop_lat"]), float(s["stop_lon"])
    return 0, 0                                              # the app does not walk to stops without a position


def stop_name(sid):
    s = all_stops[sid]
    return (all_stops.get(s.get("parent_station")) or s)["stop_name"].strip() or s["stop_name"].strip() or sid


def node(sid):
    """Platforms of one interchange share a node."""
    s = all_stops[sid]
    return s.get("asw_node_id") or s.get("parent_station") or stop_name(sid)


def vehicle(route_type):
    """Extended route types are reduced to the basic ones."""
    t = number(route_type, 3)
    if t in (5, 6, 12):
        return {5: 0, 6: 7, 12: 1}[t]
    for low, high, basic in ((100, 199, 2), (200, 299, 3), (400, 404, 1), (405, 405, 1), (700, 799, 3), (800, 899, 11),
                             (900, 999, 0), (1000, 1099, 4), (1200, 1299, 4), (1300, 1499, 7), (1500, 1799, 3)):
        if low <= t <= high:
            return basic
    return t


def agency_of(trip):
    if sub_agency:
        return sub_agency.get((trip["route_id"], trip.get("sub_agency_id")))
    return agency_name.get(all_routes[trip["route_id"]].get("agency_id", "")) or (next(iter(agency_name.values())) if len(agency_name) == 1 else None)


# ---------- trips ----------
def fill_gaps(st):
    """Times may be given only at some stops, the rest is spread evenly."""
    for s in st:
        s[1], s[2] = (s[2] if s[1] is None else s[1]), (s[1] if s[2] is None else s[2])
    timed = [i for i, s in enumerate(st) if s[1] is not None]
    if not timed:
        return []
    st = st[timed[0]:timed[-1] + 1]
    timed = [i - timed[0] for i in timed]
    for a, b in zip(timed, timed[1:]):
        for i in range(a + 1, b):
            t = st[a][2] + (st[b][1] - st[a][2]) * (i - a) / (b - a)
            st[i][1] = st[i][2] = round(t / 60) * 60
    return st


def read_trips():
    use = {t["trip_id"]: t for t in rows("trips.txt") if mask.get(t["service_id"]) and t["route_id"] in all_routes}
    times = defaultdict(list)
    for s in rows("stop_times.txt"):
        if s["trip_id"] in use and s["stop_id"] in all_stops:
            up, off = number(s.get("pickup_type")), number(s.get("drop_off_type"))
            times[s["trip_id"]].append([number(s["stop_sequence"]), clock(s["arrival_time"]), clock(s["departure_time"]), up, off, sys.intern(s["stop_id"])])
    repeat = defaultdict(list)                               # trips given as "every N minutes"
    for f in rows("frequencies.txt"):
        repeat[f["trip_id"]].append((clock(f["start_time"]), clock(f["end_time"]), int(f["headway_secs"])))
    trips = []
    for tid, st in times.items():
        t = use[tid]
        st.sort(key=lambda s: s[0])
        # points that are only passed through are left out
        st = [s for s in fill_gaps(st) if not (s[3] == 1 and s[4] == 1)]
        if len(st) < 2:
            continue
        starts = [x for a, b, step in repeat[tid] for x in range(a, b, step)] if tid in repeat else [st[0][2]]
        for n, start in enumerate(starts):
            move = start - st[0][2]
            stops = [(s[5], (s[1] + move) // 60, (s[2] + move) // 60, s[3], s[4], (s[1] + move) % 60, (s[2] + move) % 60) for s in st]
            trips.append(Trip(route=t["route_id"], dir=1 if t.get("direction_id") == "1" else 0, stops=stops, mask=mask[t["service_id"]],
                              head=t.get("trip_headsign") or stop_name(st[-1][5]), wheel=t.get("wheelchair_accessible") == "1",
                              extra=t.get("exceptional") == "1", agency=agency_of(t), name=t.get("trip_short_name", ""),
                              id=tid if not n else f"{tid}#{n}", block="" if tid in repeat else t.get("block_id", "")))
    return trips


def guess_directions(trips):
    """Feeds without direction_id: trips going against the most common route are the other direction."""
    by_route = defaultdict(list)
    for t in trips:
        by_route[t.route].append((t, tuple(stop_name(s[0]) for s in t.stops)))
    for group in by_route.values():
        common = Counter(names for _, names in group).most_common(1)[0][0]
        at = {name: i for i, name in enumerate(common)}
        for t, names in group:
            order = [at[x] for x in names if x in at]
            t.dir = int(sum(1 if b > a else -1 for a, b in zip(order, order[1:])) < 0)


trips = read_trips()
if not trips:
    sys.exit("The feed has no trips in the next days, nothing was written.")
if not any(t.dir for t in trips):
    guess_directions(trips)


# ---------- metro: which car to board to be closest to an exit or a change ----------
def metro_exits(pole_ix, route_ix):
    """Needs pathways.txt and the PID extensions vehicle_boardings.txt and route_stops.txt; empty for other feeds."""
    if not {"pathways.txt", "vehicle_boardings.txt", "route_stops.txt"} <= set(inside):
        return []
    ways = defaultdict(list)
    for p in rows("pathways.txt"):
        a, b, mode = p["from_stop_id"], p["to_stop_id"], p["pathway_mode"]
        t = float(p["traversal_time"] or 0) or {"1": distance(position(a), position(b)) / 1.2, "2": abs(int(p["stair_count"] or 30)) * .6, "4": 45, "5": 60}.get(mode, 4)
        if mode == "5":
            t += 90                                          # waiting for the lift
        ways[a].append((b, t, p["signposted_as"]))
        if p["is_bidirectional"] == "1":
            ways[b].append((a, t, p["reversed_signposted_as"]))

    def reach(start):
        best, queue = {start: (0, ())}, [(0, start)]
        while queue:
            d, u = heapq.heappop(queue)
            if d == best[u][0]:
                for v, t, sign in ways[u]:
                    if d + t < best.get(v, (1e9,))[0]:
                        best[v] = (d + t, best[u][1] + ((sign,) if sign else ()))
                        heapq.heappush(queue, (d + t, v))
        return best

    def label(exit_id, signs):
        # signs in the PID feed are bilingual and numbered, e.g. "E1 - Výtah / Lift"
        code = re.sub(r"\s*\([ABC]\)$", "", all_stops[exit_id]["stop_name"]).strip()
        if code.startswith("("):
            return code.strip("()")
        rest = re.sub(r"^(?:E\s?\d+\s*[-,–]*\s*)+", "", signs[-1]) if signs else ""
        rest = re.sub(r"\s*(?:Výtah\s*[/,]\s*(?:E\d+ )?Lift|Lift\s*,\s*Výtah|, Lift)", " výtah", rest)
        return " ".join(f"{code} {rest}".split())

    # car 1 is always at the front
    cars = defaultdict(dict)
    for b in rows("vehicle_boardings.txt"):
        cars[all_stops[b["boarding_area_id"]]["parent_station"]][int(b["child_sequence"])] = b["boarding_area_id"]
    line = {r["stop_id"]: r["route_id"] for r in rows("route_stops.txt") if all_routes[r["route_id"]]["route_type"] == "1"}
    result = []
    for sid, doors in cars.items():
        if sid not in pole_ix or sid not in line:
            continue
        ways_from = {c: reach(a) for c, a in doors.items()}
        exits, via = {}, {}
        for x in all_stops.values():
            if x["location_type"] != "2":
                continue
            got = min(((w[x["stop_id"]][0], c) for c, w in ways_from.items() if x["stop_id"] in w), default=None)
            if got:
                signs = ways_from[got[1]][x["stop_id"]][1]
                lat, lon = position(x["stop_id"])
                entry = [got[1], label(x["stop_id"], signs), round(got[0]), round(lat * 1e5), round(lon * 1e5)]
                store = via if any("Přestup" in s for s in signs) else exits      # exits behind another line are the last resort
                if entry[1] not in store or store[entry[1]][2] > entry[2]:
                    store[entry[1]] = entry
        change_to = {}
        for other, their in cars.items():
            if node(other) == node(sid) and line.get(other) not in (None, line[sid]):
                for c, w in ways_from.items():
                    t = min((w[a][0] for a in their.values() if a in w), default=None)
                    if t is not None:
                        have = change_to.setdefault(line[other], {})
                        have[c] = min(t, have.get(c, 1e9))
        result.append([pole_ix[sid], sorted((exits or via).values(), key=lambda e: (e[0], e[1])), [[route_ix[r], sorted(c for c in t if t[c] <= min(t.values()) + 8)] for r, t in sorted(change_to.items())]])
    return result


# ---------- data.json ----------
def split_id(tid):
    """Golemio pairs delays by trip_id (e.g. 22_1234_261223); three parts take less space."""
    a, num, b = re.fullmatch(r"(.*)_(\d+)_(\d{6}.*)", tid).groups()
    if str(int(num)) != num:
        sys.exit(f"Unknown form of trip_id: {tid}")
    return a, int(num), b


def group_stops(poles):
    """Poles of the same name within 1.2 km of each other make one stop."""
    by_name = defaultdict(list)
    for sid in poles:
        by_name[stop_name(sid)].append((*position(sid), sid))
    groups, group_of = [], {}
    for name in sorted(by_name):
        left = by_name[name]
        while left:
            todo = [left.pop()]
            while todo:
                q = todo.pop()
                group_of[q[2]] = len(groups)
                near = [x for x in left if distance(x, q) < 1200]
                left = [x for x in left if distance(x, q) >= 1200]
                todo += near
            groups.append(name)
    return groups, group_of


def make_data():
    color = lambda s, default: s.strip().lstrip("#") if s else default
    routes = [[i, r.get("route_short_name", "").strip(), r.get("route_long_name", "").strip(), vehicle(r["route_type"]), color(r.get("route_color"), ""), color(r.get("route_text_color"), ""),
               number(r.get("is_night")) | number(r.get("is_regional")) << 1 | number(r.get("is_substitute_transport")) << 2] for i, r in all_routes.items()]
    route_ix = {r[0]: i for i, r in enumerate(routes)}
    agencies, pole_ids, heads, names, masks, profiles, patterns, id_head, id_tail, seconds = (Table() for _ in range(10))
    by_pattern = defaultdict(list)
    seconds(())                                              # 0 = the trip has times in whole minutes
    for t in trips:
        p = patterns((route_ix[t.route], t.dir, tuple(pole_ids(s[0]) for s in t.stops), "".join(f"{s[3] * 4 + s[4]:02d}" for s in t.stops)))
        start = prev = t.stops[0][2]
        profile = []
        for _, a, d, *_ in t.stops:
            profile += [a - prev, d - a]
            prev = d
        profile[0] = profile[1] = 0
        a, num, b = split_id(t.id) if config.get("golemio") else ("", 0, "")
        by_pattern[p].append(((start, profiles(tuple(profile)), masks(t.mask), heads(t.head), int(t.wheel) | int(t.extra) << 1,
                               agencies(t.agency) if t.agency else -1, names(t.name), id_head(a), num, id_tail(b),
                               seconds(tuple(x for s in t.stops for x in s[5:7]) if any(s[5] or s[6] for s in t.stops) else ())), id(t)))
    n, columns, counts, index = 0, [[] for _ in range(11)], [], {}
    for p in range(len(patterns.items)):
        ts = sorted(by_pattern[p], key=lambda x: x[0])
        counts.append(len(ts))
        prev = 0
        for v, key in ts:
            index[key] = n
            for c, x in zip(columns, (v[0] - prev,) + v[1:]):
                c.append(x)
            prev = v[0]
            n += 1

    # lines without a number or a name
    for r in routes:
        if not r[1]:
            r[1] = r[2] if 0 < len(r[2]) <= 12 else r[0]
        if not r[2]:
            p = max((i for i, x in enumerate(patterns.items) if x[0] == route_ix[r[0]]), key=lambda i: counts[i], default=None)
            r[2] = "" if p is None else " – ".join(stop_name(pole_ids.items[patterns.items[p][2][i]]) for i in (0, -1))

    # trips that continue as another trip without changing
    blocks, follow = defaultdict(list), []
    for t in trips:
        if t.block:
            blocks[t.block].append(t)
    for b in blocks.values():
        b.sort(key=lambda t: (t.stops[0][2], t.stops[-1][2]))
        for i, a in enumerate(b):
            left = a.mask
            for c in b[i + 1:]:
                if left & c.mask and c.stops[0][2] >= a.stops[-1][2]:
                    follow.append([index[id(a)], index[id(c)]])
                    left &= ~c.mask

    # guaranteed transfers: [trip, stop number, connecting trip, stop number, how many minutes it waits]
    by_id = {t.id: t for t in trips}

    def where(t, sid):
        if sid not in all_stops:
            return None
        same = [i for i, s in enumerate(t.stops) if s[0] == sid] or [i for i, s in enumerate(t.stops) if node(s[0]) == node(sid)]
        return same[0] if same else None

    waits, have = [], {tuple(f) for f in follow}
    for x in transfers:
        a, b = by_id.get(x.get("from_trip_id")), by_id.get(x.get("to_trip_id"))
        if not a or not b or not a.mask & b.mask:
            continue
        if x["transfer_type"] == "4":                        # stay seated
            pair = (index[id(a)], index[id(b)])
            if pair not in have and b.stops[0][2] >= a.stops[-1][2]:
                have.add(pair)
                follow.append(list(pair))
        elif x["transfer_type"] == "1":
            i, j = where(a, x["from_stop_id"]), where(b, x["to_stop_id"])
            if i and j is not None and j < len(b.stops) - 1:
                waits.append([index[id(a)], i, index[id(b)], j, number(x.get("max_waiting_time")) // 60])

    groups, group_of = group_stops(pole_ids.items)
    poles = []
    for k in pole_ids.items:
        s, (lat, lon) = all_stops[k], position(k)
        poles.append([group_of[k], round(lat * 1e5), round(lon * 1e5), s.get("platform_code", ""), s.get("zone_id", ""), change.get(k, 1), k])
    print(f"{len({p[0] for p in patterns.items})} lines, {len(groups)} stops, {n} trips, {first} to {last}")
    return {
        "fmt": FORMAT, "version": f"{first}", "from": f"{first}", "days": days, "agencies": agencies.items, "routes": routes,
        "groups": groups, "poles": poles, "heads": heads.items, "names": names.items, "masks": masks.items,
        "profiles": profiles.items, "patterns": [[r, d, list(s), f] for r, d, s, f in patterns.items], "counts": counts,
        "trips": columns, "follow": follow, "waits": waits, "seconds": seconds.items, "metro": metro_exits(pole_ids.ix, route_ix),
        "ids": [id_head.items, id_tail.items] if config.get("golemio") else None,
    }


# ---------- the site ----------
def write(name, text):
    with open(os.path.join(args.out, name), "w", encoding="utf-8") as f:
        f.write(text)


data = make_data()
compact = lambda v: json.dumps(v, ensure_ascii=False, separators=(",", ":"))
data["feed"] = f"{zlib.crc32(compact(data).encode()):08x}"   # phones offer the download whenever it changes
text = "{\n" + ",\n".join(f"{json.dumps(k)}:{compact(v)}" for k, v in data.items()) + "\n}\n"

if os.path.exists(os.path.join(args.out, "version.json")):
    shutil.rmtree(args.out)
shutil.copytree(os.path.join(HERE, "web"), args.out, dirs_exist_ok=True)
if not os.path.exists(os.path.join(args.out, "lang", config["language"] + ".js")):
    sys.exit(f"web/lang/{config['language']}.js does not exist, translate one of the files in web/lang.")
version = re.sub(r"^v(?=\d)", "", args.version)
public = {**{k: config.get(k) for k in ("id", "source", "golemio", "onDemand")}, "name": site["name"], "app": args.app, "walking": config.get("walking", True),
          "apps": [{"app": a, "id": settings(a)["id"], "name": settings(a)["name"]} for a in app_names()]}
write("config.js", f"// written by build.py\nexport {{ default as strings }} from './lang/{config['language']}.js';\nexport const config = {json.dumps({**public, 'version': version}, ensure_ascii=False, indent=2)};\n")


def fill(name, values):
    with open(os.path.join(args.out, name), encoding="utf-8") as f:
        page = f.read()
    write(name, re.sub(r"\{\{(\w+)\}\}", lambda m: values[m[1]], page))


fill("index.html", {"name": escape(site["name"]), "description": escape(site.get("description", "")), "language": config["language"]})
fill("manifest.webmanifest", {k: json.dumps(v, ensure_ascii=False)[1:-1] for k, v in
                              (("name", site["name"]), ("description", site.get("description", "")), ("language", config["language"]))})
files = sorted(os.path.relpath(os.path.join(d, f), args.out).replace(os.sep, "/") for d, _, fs in os.walk(args.out) for f in fs)
files = [f for f in files if f != "sw.js" and not f.startswith("lang/") or f == f"lang/{config['language']}.js"]
digest = hashlib.sha256()
for f in files:
    with open(os.path.join(args.out, f), "rb") as x:
        digest.update(x.read())
# the service worker gets a new name whenever any file changes, phones then offer the update
fill("sw.js", {"id": config["id"], "build": digest.hexdigest()[:12], "files": json.dumps(["./"] + files)})
size = max(0.1, round(len(gzip.compress(text.encode(), 6)) / 1e6, 1))
write("data.json", text)
write("version.json", json.dumps({"version": data["version"], "feed": data["feed"], "fmt": FORMAT, "mb": size}))
print(f"{config['name']}, version {version} is in {args.out}/, timetables to download: {size} MB")
