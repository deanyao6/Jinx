#!/usr/bin/env python3
"""College venues, step two of two (session F, step 5): place every venue the collector found.

  npx tsx ingest/src/college/venues.ts            # step one: ingest/.cache/college-venues/collected.json
  python3 seed/scripts/college_venues.py          # step two: geocode, zone, elevation -> seed/college_venues.json
  python3 seed/scripts/college_venues.py --report # counts and misses, no network

For each venue ESPN names (per namespace: football, basketball, soccer):

1. A pro venue that already carries the same ESPN id (an NBA arena's `espn_venue_ids`, an MLS
   stadium's `espn_soccer_venue_ids`) is the same building: the college ids join that row.
2. Otherwise OpenStreetMap Nominatim, one request a second, User-Agent "Jinx-fan-passport/0.1"
   (the MLS pipeline's, docs/verification.md), trying "name, city, state", then "name, state",
   then the name with the zip, then the name without a leading "The" or a parenthetical; and
   last the venue's Wikipedia article coordinate. A hit is kept only within 30 km of ESPN's city
   (itself geocoded once per city), else it is a miss.
3. A placed venue within 300 m of a pro venue whose name shares a word is that venue (Ford
   Field for a bowl, Lincoln Financial Field for Temple). A football and a soccer venue of the
   same school within 300 m sharing a word are one row (soccer on the football field).
   (Before 2: a venue in seed/college_venue_overrides.json takes its hand-checked coordinate and
   skips geocoding; the pro-venue merge in step 3 still applies.)
4. Zone from timezonefinder, elevation from USGS (US) or Open-Elevation, like fill_*.py.

Every network answer is cached under ingest/.cache/college-venues/, so a rerun is free and
resumable. Geofence: football 500 m, basketball 250 m, soccer 300 m.
"""
import json, math, os, re, sys, time, urllib.parse, urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from venues import merged_venues, slug  # noqa: E402
from fill_elevations import usgs_feet, open_elevation_feet, USGS_COUNTRIES  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CACHE = os.path.join(ROOT, "ingest", ".cache", "college-venues")
COLLECTED = os.path.join(CACHE, "collected.json")
OUT = os.path.join(ROOT, "seed", "college_venues.json")
OVERRIDES = os.path.join(ROOT, "seed", "college_venue_overrides.json")
UA = "Jinx-fan-passport/0.1"
NS_KEY = {"football": "espn_football_venue_ids", "basketball": "espn_venue_ids", "soccer": "espn_soccer_venue_ids"}
GEOFENCE = {"football": 500, "basketball": 250, "soccer": 300}
STOP = {"the", "at", "of", "and", "stadium", "field", "arena", "center", "centre", "park", "complex", "gym",
        "gymnasium", "coliseum", "hall", "fieldhouse", "pavilion", "dome", "memorial", "university", "college", "sports"}

_last = [0.0]


def cached(name, key, fetch):
    path = os.path.join(CACHE, name + ".json")
    data = json.load(open(path)) if os.path.exists(path) else {}
    if key in data:
        return data[key]
    value = fetch()
    data = json.load(open(path)) if os.path.exists(path) else {}
    data[key] = value
    os.makedirs(CACHE, exist_ok=True)
    tmp = path + ".part"
    with open(tmp, "w") as f:
        json.dump(data, f)
    os.replace(tmp, path)
    return value


def nominatim(q):
    def fetch():
        wait = 1.05 - (time.time() - _last[0])
        if wait > 0:
            time.sleep(wait)
        _last[0] = time.time()
        url = "https://nominatim.openstreetmap.org/search?" + urllib.parse.urlencode(
            {"q": q, "format": "jsonv2", "limit": 3, "addressdetails": 1})
        for attempt in range(4):
            try:
                req = urllib.request.Request(url, headers={"User-Agent": UA})
                with urllib.request.urlopen(req, timeout=30) as res:
                    return json.loads(res.read().decode("utf8"))
            except Exception as err:  # noqa: BLE001
                last = str(err)
                time.sleep(2 * (attempt + 1))
        return {"error": last}
    return cached("nominatim", q, fetch)


def building(hit):
    """A Nominatim hit that can be a venue: not a road ("Arena Park Drive" for UD Arena), a town or a boundary."""
    return hit.get("class") not in ("highway", "place", "boundary") and hit.get("addresstype") not in ("road", "city", "town", "village", "county", "state")


def km(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(h))


def words(name):
    return {w for w in re.findall(r"[a-z0-9]+", (name or "").lower()) if w not in STOP and len(w) > 1}


def same_name(a, b):
    """The same name word for word, but for "The" and case ("UCCU Center" is not "UCCU Stadium")."""
    norm = lambda s: [w for w in re.findall(r"[a-z0-9]+", (s or "").lower()) if w != "the"]  # noqa: E731
    return norm(a) == norm(b)


def city_point(city, state, country):
    if not city:
        return None
    q = ", ".join(x for x in (city, state, country if country not in (None, "USA") else None) if x)
    hits = nominatim(q)
    if isinstance(hits, dict) or not hits:
        return None
    # The first hit is not always the town: "Davidson, NC" was Davidson County, "Hamilton, NY"
    # Hamilton County, "Bethlehem, PA" Belem in Brazil, "University Park, PA" a hamlet in
    # Alabama, and a right coordinate then failed the 30 or 50 km check. With a US state, take
    # the first hit in that state that is not a county.
    if state and re.fullmatch(r"[A-Z]{2}", state) and country in (None, "USA"):
        def in_state(h):
            return (h.get("address") or {}).get("ISO3166-2-lvl4") == f"US-{state}"
        for h in hits:
            if in_state(h) and h.get("addresstype") != "county":
                return (float(h["lat"]), float(h["lon"]))
    return (float(hits[0]["lat"]), float(hits[0]["lon"]))


def place(v):
    """(lat, lng, source) or None. Sets place.state to the US state code of a Nominatim hit."""
    place.state = None
    centre = city_point(v["city"], v["state"], v["country"])
    queries = []
    if v["city"]:
        queries.append(f"{v['name']}, {v['city']}, {v['state'] or ''}".strip(", "))
    if v["state"]:
        queries.append(f"{v['name']}, {v['state']}")
    if v["zip"]:
        queries.append(f"{v['name']} {v['zip']}")
    # Name variants for the misses: ESPN's "The HTC Center" is OSM's "HTC Center", and ESPN
    # disambiguates with a parenthetical ("Memorial Stadium (Clemson)") OSM does not carry.
    bare = re.sub(r"^the\s+", "", re.sub(r"\s*\([^)]*\)", "", v["name"]), flags=re.I).strip()
    variants = [bare]
    # "McKale Center at ALKEME Arena", "Abessinio Court at Eleanor R. Baldwin Arena": either half
    # may be what OSM calls it. "The Barn by Blue Cross ...": drop the sponsor.
    variants += [part.strip() for part in re.split(r"\s+at\s+", bare) if part.strip()]
    variants.append(re.sub(r"\s+(by|presented by)\s+.*$", "", bare, flags=re.I).strip())
    if v["city"]:
        for name in dict.fromkeys(x for x in variants if x and x != v["name"] and len(x) > 3):
            queries.append(f"{name}, {v['city']}, {v['state'] or ''}".strip(", "))
    for q in queries:
        hits = nominatim(q)
        if isinstance(hits, dict):
            continue
        for h in hits:
            if not building(h):
                continue
            p = (float(h["lat"]), float(h["lon"]))
            if centre is None or km(p, centre) <= 30:
                iso = (h.get("address") or {}).get("ISO3166-2-lvl4", "")
                place.state = iso[3:] if iso.startswith("US-") else None
                return (round(p[0], 6), round(p[1], 6), f"nominatim {time.strftime('%Y-%m-%d')}: {q}")
    # Last: the venue's Wikipedia article coordinate (the MLS pipeline's second source), held to
    # the same 30 km of ESPN's city. Without a city there is nothing to hold it to, so no.
    if centre is not None:
        got = wikipedia(f"{v['name']} {v['city'] or ''} {v['state'] or ''}".strip())
        # The article must be the building, not its city or university (the audit found
        # "Morgantown, West Virginia" for Hope Coliseum): its title shares a word with the name.
        if got and km(got[:2], centre) <= 30 and words(got[2]) & words(v["name"]):
            return (round(got[0], 6), round(got[1], 6), f"wikipedia {time.strftime('%Y-%m-%d')}: {got[2]}")
    return None


def wikipedia(q):
    """(lat, lng, title) of the first search hit that has a coordinate, or None."""
    def fetch():
        wait = 1.05 - (time.time() - _last[0])
        if wait > 0:
            time.sleep(wait)
        _last[0] = time.time()
        url = "https://en.wikipedia.org/w/api.php?" + urllib.parse.urlencode({
            "action": "query", "format": "json", "generator": "search", "gsrsearch": q, "gsrlimit": 3,
            "prop": "coordinates", "colimit": 3})
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=30) as res:
                pages = json.loads(res.read().decode("utf8")).get("query", {}).get("pages", {})
        except Exception as err:  # noqa: BLE001
            return {"error": str(err)}
        for page in sorted(pages.values(), key=lambda p: p.get("index", 99)):
            for c in page.get("coordinates") or []:
                return [c["lat"], c["lon"], page["title"]]
        return None
    got = cached("wikipedia", q, fetch)
    return None if not got or isinstance(got, dict) else got


def tz_of(lat, lng):
    from timezonefinder import TimezoneFinder
    tz_of.tf = getattr(tz_of, "tf", None) or TimezoneFinder()
    return tz_of.tf.timezone_at(lat=lat, lng=lng)


def elevation(lat, lng, country):
    def fetch():
        try:
            if country in USGS_COUNTRIES:
                f = usgs_feet(lat, lng)
                return [round(f), "usgs-epqs"] if f is not None else None
            f = open_elevation_feet(lat, lng)
            return [round(f), "open-elevation"] if f is not None else None
        except Exception:  # noqa: BLE001
            return None
    return cached("elevation", f"{lat},{lng}", fetch)


def prefetch_elevations(points, workers=8):
    """USGS answers in seconds per point, so fetch the uncached ones in parallel, write once."""
    from concurrent.futures import ThreadPoolExecutor
    path = os.path.join(CACHE, "elevation.json")
    data = json.load(open(path)) if os.path.exists(path) else {}
    todo = [(la, ln, c) for la, ln, c in points if f"{la},{ln}" not in data]
    if not todo:
        return
    print(f"  elevations: fetching {len(todo)} ({len(points) - len(todo)} cached)", flush=True)

    def one(p):
        la, ln, country = p
        try:
            if country in USGS_COUNTRIES:
                f = usgs_feet(la, ln)
                return p, ([round(f), "usgs-epqs"] if f is not None else None)
            f = open_elevation_feet(la, ln)
            return p, ([round(f), "open-elevation"] if f is not None else None)
        except Exception:  # noqa: BLE001
            return p, None

    with ThreadPoolExecutor(workers) as pool:
        for i, (p, v) in enumerate(pool.map(one, todo), 1):
            data[f"{p[0]},{p[1]}"] = v
            if i % 100 == 0:
                print(f"  elevations: {i}/{len(todo)}", flush=True)
    with open(path + ".part", "w") as f:
        json.dump(data, f)
    os.replace(path + ".part", path)


def main():
    report_only = "--report" in sys.argv
    collected = json.load(open(COLLECTED))
    # Pre-2016 basketball venues the collector (2016 on) never saw (seed/college_venue_extra.json).
    have = {(v["namespace"], v["espn_venue_id"]) for v in collected}
    collected += [v for v in json.load(open(os.path.join(ROOT, "seed", "college_venue_extra.json")))["venues"]
                  if (v["namespace"], v["espn_venue_id"]) not in have]
    pros = merged_venues()
    for v in json.load(open(os.path.join(ROOT, "seed", "mls_venues.json")))["venues"]:
        if not v.get("merge_into") and v["key"] not in pros:
            pros[v["key"]] = {**v, "aliases": set(v.get("aliases", [])) | {v["name"]},
                              "provider_ids": {"espn_soccer_venue_ids": v["provider_ids"]["espn_venue_ids"]}}
    by_pro_id = {}
    for k, p in pros.items():
        for ns, field in NS_KEY.items():
            for i in p["provider_ids"].get(field, []) or []:
                by_pro_id[(ns, str(i))] = k

    # Hand-checked coordinates (seed/college_venue_overrides.json) come before any geocoding.
    overrides = {(o["namespace"], o["espn_venue_id"]): o for o in json.load(open(OVERRIDES))["venues"]}
    rows, misses = {}, []
    for n, v in enumerate(sorted(collected, key=lambda x: -x["games"])):
        if n and n % 50 == 0:
            print(f"  {n}/{len(collected)} venues, {len(misses)} misses so far", flush=True)
        field = NS_KEY[v["namespace"]]
        pro = by_pro_id.get((v["namespace"], v["espn_venue_id"]))
        lat = lng = source = None
        if pro:
            p = pros[pro]
            lat, lng, source = p.get("lat"), p.get("lng"), f"pro venue {pro}"
        elif (v["namespace"], v["espn_venue_id"]) in overrides:
            o = overrides[(v["namespace"], v["espn_venue_id"])]
            lat, lng, source = o["lat"], o["lng"], f"override: {o['source']}"
        elif not report_only:
            got = place(v)
            if got:
                lat, lng, source = got
                if not v["state"] and place.state:
                    v = {**v, "state": place.state}
        if lat is None and not pro:
            # Kept as a venue without coordinates, so its games still link to it and a stamp
            # names it; only a proximity check-in cannot work there. Listed for a later pass.
            misses.append({k: v[k] for k in ("namespace", "espn_venue_id", "name", "city", "state", "games", "sports")})
            source = None
        if not pro and lat is not None:
            # The same building as a pro venue: within 300 m with a word in common.
            for k, p in pros.items():
                if p.get("lat") is None:
                    continue
                if km((lat, lng), (p["lat"], p["lng"])) <= 0.3 and words(v["name"]) & set().union(*(words(a) for a in p["aliases"])):
                    pro = k
                    break
        target = None
        if not pro and lat is not None:
            for k, r in rows.items():
                if r["merge_into"] or r["lat"] is None:
                    continue
                if km((lat, lng), (r["lat"], r["lng"])) > 0.3:
                    continue
                # Football and soccer share a field, so a word in common is enough. A basketball
                # row joins another sport only under the same name, a dome used for both (Holt
                # Arena, the DakotaDome): an arena next to its stadium is its own building, and
                # the O'Connell Center and Florida's stadium share only "Hill".
                spaces = set(r["provider_ids"]) | {field}
                if len(spaces) > 1 and not spaces <= {NS_KEY["football"], NS_KEY["soccer"]}:
                    if not any(same_name(v["name"], a) for a in r["aliases"]):
                        continue
                if words(v["name"]) & set().union(*(words(a) for a in r["aliases"])):
                    target = k
                    break
        key = pro and f"pro:{pro}" or target
        if not key:
            base = "college-" + slug(v["name"])[:50]
            key = base if base not in rows else f"{base}-{slug(v['state'] or v['espn_venue_id'])}"
            if key in rows:
                key = f"{base}-{v['espn_venue_id']}"
        r = rows.get(key) or {
            "key": pro or key, "merge_into": pro, "name": v["name"], "city": v["city"], "state": v["state"],
            "country": v["country"] or "USA", "lat": lat, "lng": lng, "coords_source": source,
            "geofence_m": GEOFENCE[v["namespace"]], "sports": [], "aliases": [], "games": 0,
            "provider_ids": {}, "home_of": {},
        }
        r["provider_ids"].setdefault(field, [])
        if v["espn_venue_id"] not in r["provider_ids"][field]:
            r["provider_ids"][field].append(v["espn_venue_id"])
        r["sports"] = sorted(set(r["sports"]) | set(v["sports"]))
        r["aliases"] = sorted(set(r["aliases"]) | {v["name"]})
        r["games"] += v["games"]
        r["geofence_m"] = max(r["geofence_m"], GEOFENCE[v["namespace"]])
        for sport, ids in v["home_of"].items():
            r["home_of"][sport] = sorted(set(r["home_of"].get(sport, [])) | set(ids))
        rows[key] = r

    if not report_only:
        prefetch_elevations([(r["lat"], r["lng"], r["country"]) for r in rows.values()
                             if not r["merge_into"] and r["lat"] is not None])
        for r in rows.values():
            if r["merge_into"]:
                continue
            if r["lat"] is None:
                # No building, but the city is known: its zone is right for the local date.
                c = city_point(r["city"], r["state"], r["country"])
                r["tz"] = tz_of(*c) if c else None
                r["elevation_ft"], r["elevation_source"] = None, None
                continue
            r["tz"] = tz_of(r["lat"], r["lng"])
            e = elevation(r["lat"], r["lng"], r["country"])
            r["elevation_ft"], r["elevation_source"] = (e[0], e[1]) if e else (None, None)

    # Each team's home venue, decided here once (load.ts writes it): its most-used non-neutral
    # venue within 50 km of its school's home city, which is the arena's (reference.ts). ESPN's
    # own address is wrong for some football venues (Illinois "in Lexington, VA"), and a venue
    # placed within 30 km of a wrong city would get coordinates 1,000 km from campus and a
    # geofence nobody can enter (session I's finding). A team with none close enough gets no
    # home venue and a line in home_misses for Dean.
    team_homes, home_misses, second_pass = {}, [], []
    if not report_only:
        schools = {x["key"]: x for x in json.load(open(os.path.join(ROOT, "seed", "college_schools.json")))}
        team_school = {f"{t['sport_id']}:{t['provider_team_id']}": schools[t["school_key"]]
                       for t in json.load(open(os.path.join(ROOT, "seed", "college_teams.json")))}
        # Second pass for unplaced home venues (session I): the school names the building where
        # ESPN's sponsored name does not ("Purcell Pavilion" is Notre Dame's Joyce Center). For
        # each name variant, Wikipedia with the school's name, then Nominatim in the school's
        # city; a hit counts only within 50 km of the school.
        for k, r in rows.items():
            if r["merge_into"] or r["lat"] is not None:
                continue
            owners = [team_school[f"{sp}:{i}"] for sp, ids in r["home_of"].items() for i in ids if f"{sp}:{i}" in team_school]
            if not owners:
                continue
            school = owners[0]
            centre = city_point(school["home_city"], school["state"], "USA")
            if centre is None:
                continue
            bare = re.sub(r"^the\s+", "", re.sub(r"\s*\([^)]*\)", "", r["name"]), flags=re.I).strip()
            variants = list(dict.fromkeys([r["name"], bare, *[x.strip() for x in re.split(r"\s+at\s+", bare) if x.strip()],
                                          re.sub(r"\s+(by|presented by)\s+.*$", "", bare, flags=re.I).strip()]))
            found = None
            for name in variants:
                got = wikipedia(f"{name} {school['short_name']}")
                # The article must be the building: its title shares a word with the venue's name.
                # Without this a search hit the school ("Alabama A&M University"), its city
                # ("Chicago") or another arena ("Rupp Arena" for Baptist Health Arena), all within
                # 50 km and all wrong (79 of 239 on the first run). A renamed building is lost
                # this way and stays listed, which beats a geofence in the wrong place.
                if got and km(got[:2], centre) <= 50 and words(got[2]) & words(name):
                    found = (got[0], got[1], f"wikipedia {time.strftime('%Y-%m-%d')}: {got[2]} (home of {school['short_name']})")
                    break
                hits = nominatim(f"{name}, {school['home_city']}, {school['state']}")
                for h in hits if isinstance(hits, list) else []:
                    if not building(h):
                        continue
                    pt = (float(h["lat"]), float(h["lon"]))
                    if km(pt, centre) <= 50 and words(h.get("display_name", "").split(",")[0]) & words(name):
                        found = (pt[0], pt[1], f"nominatim {time.strftime('%Y-%m-%d')}: {name} (home of {school['short_name']})")
                        break
                if found:
                    break
            if found:
                r["lat"], r["lng"], r["coords_source"] = round(found[0], 6), round(found[1], 6), found[2]
                r["tz"] = tz_of(r["lat"], r["lng"])
                e = elevation(r["lat"], r["lng"], r["country"])
                r["elevation_ft"], r["elevation_source"] = (e[0], e[1]) if e else (None, None)
                misses[:] = [m for m in misses if not (m["name"] == r["name"] and m["city"] == r["city"])]
                second_pass.append(r["name"])
        print(f"  second pass placed {len(second_pass)} home venues", flush=True)

        candidates = {}
        for k, r in rows.items():
            for sport, ids in r["home_of"].items():
                for i in ids:
                    candidates.setdefault(f"{sport}:{i}", []).append(r)
        for team, venues_ in candidates.items():
            school = team_school.get(team)
            if not school:
                continue  # a non-Division I team's home: A, B and C keep those teams school-less
            centre = city_point(school["home_city"], school["state"], "USA")
            chosen = None
            for r in sorted(venues_, key=lambda r: -r["games"]):
                lat, lng = (pros[r["merge_into"]]["lat"], pros[r["merge_into"]]["lng"]) if r["merge_into"] else (r["lat"], r["lng"])
                if lat is None:
                    same_city = (r["city"] or "").lower() == (school["home_city"] or "").lower() and r["state"] == school["state"]
                    if same_city:
                        chosen = r["merge_into"] or r["key"]
                        break
                    continue
                if centre is None or km((lat, lng), centre) <= 50:
                    chosen = r["merge_into"] or r["key"]
                    break
                home_misses.append({"team": team, "school": school["short_name"], "venue": r["name"],
                                    "km_from_school": round(km((lat, lng), centre))})
            if chosen:
                team_homes[team] = chosen

    out = sorted(rows.values(), key=lambda r: (r["merge_into"] is not None, r["key"]))
    doc = {
        "_comment": [
            "Every venue a Division I college game used since 2016 (football, basketball, soccer), and basketball's from 2005 (seed/college_venue_extra.json).",
            "Generated by seed/scripts/college_venues.py from ingest/src/college/venues.ts; coordinates from",
            "OpenStreetMap Nominatim within 30 km of ESPN's city, zones from timezonefinder, elevations from USGS.",
            "merge_into names the pro venue a row is (the college ESPN ids join it); misses are listed apart.",
        ],
        "venues": out,
        "team_homes": dict(sorted(team_homes.items())),
        "home_misses": sorted(home_misses, key=lambda m: -m["km_from_school"]),
        "misses": sorted(misses, key=lambda m: -m["games"]),
    }
    if not report_only:
        with open(OUT, "w") as f:
            json.dump(doc, f, indent=1)
            f.write("\n")
    placed = [r for r in out if not r["merge_into"]]
    print(f"{len(collected)} ESPN venues -> {len(out)} rows: {len(placed)} new ({sum(1 for r in placed if r['lat'] is None)} without coordinates), "
          f"{len(out) - len(placed)} pro venues gained college ids; "
          f"{len(misses)} misses ({sum(m['games'] for m in misses)} games); {len(team_homes)} team homes, "
          f"{len(home_misses)} home venues refused as more than 50 km from the school")


if __name__ == "__main__":
    main()
