"""Reads bus timetables of the Czech national system (CIS JŘ) in the NeTEx format.

https://portal.cisjr.cz/pub/netex/NeTEx_VerejnaLinkovaDoprava.zip holds one file for each line of the country.
The chosen lines are returned as GTFS tables, so the rest of the build does not know the difference.
The source has no positions of stops.
"""
import re
import xml.etree.ElementTree as ET
from collections import defaultdict
from datetime import date, timedelta

NS = "{http://www.netex.org.uk/netex}"
MODES = {"tram": 0, "metro": 1, "rail": 2, "bus": 3, "coach": 3, "water": 4, "funicular": 7, "cableway": 7, "trolleyBus": 11}


def text(e, name, default=""):
    found = e.find(NS + name)
    return (found.text or "").strip() if found is not None else default


def ref(e, name):
    return e.find(NS + name).get("ref")


def day(s):
    return date.fromisoformat(s[:10])


def valid(e, default):
    """Days between which a line or a trip is valid"""
    v = e.find(NS + "ValidBetween")
    return (day(text(v, "FromDate")), day(text(v, "ToDate"))) if v is not None else default


def nice_name(name, town):
    """'Kladno,,nám.Svobody' -> 'Nám. Svobody', stops in other places keep the name of the place"""
    parts = [p.strip() for p in name.split(",")]
    if parts[0] == town and any(parts[1:]):
        parts = parts[1:]
    name = re.sub(r"\.(?=\w)", ". ", ", ".join(p for p in parts if p))
    return name[:1].upper() + name[1:]


def nice_line(name):
    """'MHD Kladno: Nám.Svobody- Belgická VÝLUKOVÝ' -> 'Nám. Svobody – Belgická'"""
    name = re.sub(r"^MHD [^:]*:\s*", "", name)
    name = re.sub(r"\s*VÝLUKOVÝ\s*$", "", name)
    return re.sub(r"\.(?=\w)", ". ", re.sub(r"\s*-\s+", " – ", name)).strip()


def read(archive, config):
    wanted = re.compile(config["lines"])
    quick = re.compile(rb"<PublicCode>(\d{6})</PublicCode>")    # avoids parsing thousands of other lines
    versions = defaultdict(list)                                # one line may have more timetables
    for name in archive.namelist():
        if name.endswith(".xml"):
            content = archive.read(name)
            if any(wanted.fullmatch(c.decode()) for c in quick.findall(content)):
                root = ET.fromstring(content)
                line = root.find(f".//{NS}Line")
                code = text(line, "PublicCode")
                if wanted.fullmatch(code):
                    keys = {text(k, "Key"): text(k, "Value") for k in line.iter(NS + "KeyValue")}
                    start, end = valid(line, (date.min, date.max))
                    versions[code].append((keys.get("JdfDetourTimetable") == "1", start, end, name, root, line, keys))

    t = {f"{n}.txt": [] for n in ("agency", "routes", "stops", "trips", "stop_times", "calendar_dates")}
    agencies, stops = {}, {}
    for code in sorted(versions):
        # timetables of detours come first, then the newest ones
        ranked = sorted(versions[code], key=lambda v: v[:2], reverse=True)
        for rank, (_, start, end, file, root, line, keys) in enumerate(ranked):
            better = [(v[1], v[2]) for v in ranked[:rank]]
            operators = {o.get("id"): text(o, "LegalName") for o in root.iter(NS + "Operator")}
            agency = operators.get(ref(line, "OperatorRef"), "") if line.find(NS + "OperatorRef") is not None else ""
            agencies.setdefault(agency, str(len(agencies) + 1))
            if not rank:
                t["routes.txt"].append({
                    "route_id": code, "agency_id": agencies[agency], "route_short_name": code[-3:].lstrip("0"), "route_long_name": nice_line(text(line, "Name")),
                    "route_type": str(MODES.get(text(line, "TransportMode"), 3)), "is_regional": "0" if keys.get("JdfLineType") == "A" else "1"})

            # days of service
            periods = {}
            for p in root.iter(NS + "UicOperatingPeriod"):
                first = day(text(p, "FromDate"))
                periods[p.get("id")] = {first + timedelta(i) for i, bit in enumerate(text(p, "ValidDayBits")) if bit == "1"}
            runs = defaultdict(set)
            for a in sorted(root.iter(NS + "DayTypeAssignment"), key=lambda a: int(a.get("order", 0))):
                days = periods[ref(a, "OperatingPeriodRef")]
                runs[ref(a, "DayTypeRef")] = runs[ref(a, "DayTypeRef")] - days if text(a, "isAvailable") == "false" else runs[ref(a, "DayTypeRef")] | days

            points = {}
            for p in root.iter(NS + "ScheduledStopPoint"):
                name = nice_name(text(p, "Name"), config.get("town"))
                stops.setdefault(name, str(len(stops) + 1))
                points[p.get("id")] = stops[name]
            patterns = {}
            for p in root.iter(NS + "ServiceJourneyPattern"):
                patterns[p.get("id")] = (ref(p, "DirectionRef").endswith(":in"), {
                    s.get("id"): (int(s.get("order")), points[ref(s, "ScheduledStopPointRef")], "3" if text(s, "RequestStop") == "true" else "0",
                                  text(s, "ForBoarding") == "false", text(s, "ForAlighting") == "false") for s in p.iter(NS + "StopPointInJourneyPattern")})

            services = {}
            for n, j in enumerate(root.iter(NS + "ServiceJourney")):
                a, b = valid(j, (start, end))
                days = set().union(*(runs[d.get("ref")] for d in j.iter(NS + "DayTypeRef")))
                days = frozenset(d for d in days if max(a, start) <= d <= min(b, end) and not any(x <= d <= y for x, y in better))
                if not days:
                    continue
                if days not in services:
                    services[days] = f"{code}-{rank}-{len(services)}"
                    t["calendar_dates.txt"] += [{"service_id": services[days], "date": f"{d:%Y%m%d}", "exception_type": "1"} for d in sorted(days)]
                back, sequence = patterns[ref(j, "ServiceJourneyPatternRef")]
                trip = f"{code}-{rank}-{n}"
                wheel = any(text(f, "MobilityFacilityList") in ("lowFloor", "suitableForWheelchairs") for f in j.iter(NS + "ServiceFacilitySet"))
                t["trips.txt"].append({"route_id": code, "service_id": services[days], "trip_id": trip, "direction_id": str(int(back)), "wheelchair_accessible": str(int(wheel))})
                before, midnight = 0, 0
                passing = sorted((sequence[ref(p, "StopPointInJourneyPatternRef")], text(p, "ArrivalTime"), text(p, "DepartureTime")) for p in j.iter(NS + "TimetabledPassingTime"))
                for (order, stop, request, no_up, no_off), arrival, departure in passing:
                    times = []
                    for clock in (arrival or departure, departure or arrival):
                        if clock:
                            h, m, s = map(int, clock.split(":"))
                            now = h * 3600 + m * 60 + s + midnight
                            if now < before - 43200:            # past midnight
                                midnight += 86400
                                now += 86400
                            before = now
                            clock = f"{now // 3600}:{now // 60 % 60:02d}:{now % 60:02d}"
                        times.append(clock)
                    t["stop_times.txt"].append({"trip_id": trip, "stop_sequence": str(order), "stop_id": stop, "arrival_time": times[0], "departure_time": times[1],
                                                "pickup_type": "1" if no_up else request, "drop_off_type": "1" if no_off else request})
    t["agency.txt"] = [{"agency_id": i, "agency_name": a} for a, i in agencies.items()]
    t["stops.txt"] = [{"stop_id": i, "stop_name": n, "stop_lat": "", "stop_lon": ""} for n, i in stops.items()]
    return t
