// The computing part of the app: data, line timetables, departures, journey search.
// Times are minutes since midnight of the chosen day (night trips go over 1440).

export const norm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[łøđß]/g, c => ({ ł: 'l', ø: 'o', đ: 'd', ß: 'ss' })[c]).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const NEVER = 1e6;

export class Timetable {
  constructor(d) {
    Object.assign(this, d);
    const N = d.trips[0].length;
    this.start = new Int16Array(N); this.pat = new Int32Array(N);
    [this.prof, this.maskOf, this.headOf, this.flag, this.agencyOf, this.nameOf] = d.trips.slice(1).map(a => Int32Array.from(a));
    this.patStart = new Int32Array(d.patterns.length + 1);
    for (let p = 0, t = 0; p < d.patterns.length; p++) {
      this.patStart[p] = t;
      for (let i = 0, s = 0; i < d.counts[p]; i++, t++) { s += d.trips[0][t]; this.start[t] = s; this.pat[t] = p; }
      this.patStart[p + 1] = t;
    }
    // running times as sums since departure
    this.arr = []; this.dep = [];
    for (const pr of d.profiles) {
      const n = pr.length / 2, a = new Int16Array(n), b = new Int16Array(n);
      for (let i = 0, t = 0; i < n; i++) { t += pr[2 * i]; a[i] = t; t += pr[2 * i + 1]; b[i] = t; }
      this.arr.push(a); this.dep.push(b);
    }
    this.pats = d.patterns.map(([route, dir, stops, f]) => {
      const n = stops.length, up = new Uint8Array(n), off = new Uint8Array(n);
      for (let i = 0; i < n; i++) { const v = +f.substr(2 * i, 2); up[i] = v >> 2; off[i] = v & 3; }
      return { route, dir, stops, up, off, order: up.includes(2) };
    });
    this.next = new Map();
    for (const [a, b] of d.follow) this.next.has(a) ? this.next.get(a).push(b) : this.next.set(a, [b]);
    // guaranteed transfers: trip -> [[stop number, connecting trip, stop number, minutes]] and back
    this.waitsFor = new Map(); this.waitedBy = new Map();
    for (const [a, i, b, j, w] of d.waits || []) {
      this.waitedBy.has(a) ? this.waitedBy.get(a).push([i, b, j, w]) : this.waitedBy.set(a, [[i, b, j, w]]);
      this.waitsFor.has(b) ? this.waitsFor.get(b).push([j, a, i, w]) : this.waitsFor.set(b, [[j, a, i, w]]);
    }
    this.exits = new Map((d.metro || []).map(([p, e, c]) => [p, { exits: e, change: new Map(c) }]));
    // degrees of longitude are shorter than degrees of latitude
    const placed = d.poles.filter(p => p[1] || p[2]);
    this.cos = Math.cos(placed.reduce((n, p) => n + p[1], 0) / (placed.length || 1) / 1e5 * Math.PI / 180);
    this.polesOf = d.groups.map(() => []);
    d.poles.forEach((p, i) => this.polesOf[p[0]].push(i));
    this.at = d.poles.map(() => []);          // pole -> [pattern, stop number]
    this.patsOf = d.routes.map(() => []);
    this.pats.forEach((p, i) => { this.patsOf[p.route].push(i); p.stops.forEach((s, k) => this.at[s].push([i, k])); });
    this.linesOf = this.polesOf.map(ps => {
      const c = new Map();
      for (const p of ps) for (const [i] of this.at[p]) c.set(this.pats[i].route, (c.get(this.pats[i].route) || 0) + d.counts[i]);
      return [...c.keys()].sort((a, b) => a - b);
    });
    this.weight = this.polesOf.map(ps => ps.reduce((n, p) => n + this.at[p].reduce((m, [i]) => m + d.counts[i], 0), 0));
    this.keys = d.groups.map(norm);
    this.dayCache = new Map();
  }

  // trip_id of the feed, delays are paired by it (only in feeds with Golemio)
  tripId(t) { const c = this.trips, i = this.ids; return i ? `${i[0][c[7][t]]}_${c[8][t]}_${i[1][c[9][t]]}` : null; }
  poleBySid(sid) { this._sid ||= new Map(this.poles.map((p, i) => [p[6], i])); return this._sid.get(sid) ?? -1; }

  runs(t, day) { return day >= 0 && day < this.days && (this.masks[this.maskOf[t]] >>> day & 1) === 1; }
  arrAt(t, i) { return this.start[t] + this.arr[this.prof[t]][i]; }
  // seconds on top of whole minutes, -1 for trips that have none in the feed
  sec(t, i, arr = false) { const s = this.seconds?.[this.trips[10]?.[t]]; return s?.length ? s[2 * i + (arr && i ? 0 : 1)] : -1; }
  exact(t, i, arr = false) { return (arr ? this.arrAt(t, i) : this.depAt(t, i)) + Math.max(0, this.sec(t, i, arr)) / 60; }
  depAt(t, i) { return this.start[t] + this.dep[this.prof[t]][i]; }

  // ---- stop search by name (without accents, beginnings of words are enough) ----
  findStops(q, max = 20) {
    const words = norm(q).split(' ').filter(Boolean), full = words.join(' ');
    if (!full) return [];
    const hits = [];
    this.keys.forEach((k, g) => {
      const w = k.split(' ');
      if (!words.every(x => w.some(y => y.startsWith(x)))) return;
      const rank = k === full ? 0 : k.startsWith(full) ? 1 : 2;
      hits.push([rank * 3 - Math.log10(this.weight[g] + 1), g]);
    });
    return hits.sort((a, b) => a[0] - b[0]).slice(0, max).map(h => h[1]);
  }

  // ---- full timetable of a line in one direction ----
  directions(route) {
    const c = [new Map(), new Map()];
    for (const p of this.patsOf[route]) for (let t = this.patStart[p]; t < this.patStart[p + 1]; t++)
      c[this.pats[p].dir].set(this.headOf[t], (c[this.pats[p].dir].get(this.headOf[t]) || 0) + (this.flag[t] & 2 ? .01 : 1));
    return c.map((m, dir) => ({ dir, head: [...m].sort((a, b) => b[1] - a[1]).map(x => this.heads[x[0]])[0] })).filter(x => x.head !== undefined);
  }

  lineTable(route, dir, day) {
    const use = [];
    for (const p of this.patsOf[route]) if (this.pats[p].dir === dir) {
      const ts = [];
      for (let t = this.patStart[p]; t < this.patStart[p + 1]; t++) if (this.runs(t, day)) {
        ts.push(t);
      }
      if (ts.length) use.push({ p, ts, groups: this.pats[p].stops.map(s => this.poles[s][0]) });
    }
    use.sort((a, b) => b.ts.length * b.groups.length - a.ts.length * a.groups.length);
    let rows = [];
    for (const u of use) {
      // align on common stops (longest common subsequence)
      const A = rows, B = u.groups, n = A.length, m = B.length;
      const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
      for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
        L[i][j] = A[i].group === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
      const out = []; u.map = [];
      let i = 0, j = 0;
      const add = () => { const r = { group: B[j], req: true }; u.map.push(r); out.push(r); j++; };
      while (i < n || j < m) {
        if (i < n && j < m && A[i].group === B[j]) { u.map.push(A[i]); out.push(A[i]); i++; j++; }
        else if (j < m && (i >= n || L[i][j + 1] === L[i][j] && (j > 0 && L[i][j] === 0 || L[i + 1][j] !== L[i][j]))) add();
        else if (i < n) out.push(A[i++]);
        else add();
      }
      rows = out;
      this.pats[u.p].up.forEach((f, k) => { if (f !== 3 && this.pats[u.p].off[k] !== 3) u.map[k].req = false; });
      // depot runs carry passengers too, only partly elsewhere; each row knows whether it is on the regular route
      if (u.ts.some(t => !(this.flag[t] & 2))) u.map.forEach(r => r.regular = true);
    }
    rows.forEach((r, i) => r.i = i);
    // typical time at each row -> sorts columns even for trips covering only a part of the route
    const cols = [];
    let todo = use.slice(), started = false;
    while (todo.length) {
      let k = started ? todo.findIndex(u => u.map.some(r => r.off !== undefined)) : 0;
      if (k < 0) k = 0;
      const [u] = todo.splice(k, 1), dep = t => this.dep[this.prof[t]];
      const mid = dep(u.ts[u.ts.length >> 1]);
      const shift = t => {
        const ds = []; u.map.forEach((r, i) => { if (r.off !== undefined) ds.push(r.off - dep(t)[i]); });
        return ds.length ? ds.sort((a, b) => a - b)[ds.length >> 1] : 0;
      };
      const s = shift(u.ts[u.ts.length >> 1]);
      u.map.forEach((r, i) => { if (r.off === undefined) r.off = mid[i] + s; });
      started = true;
      for (const t of u.ts) cols.push({ t, key: this.start[t] - shift(t), map: u.map });
    }
    cols.sort((a, b) => a.key - b.key || a.t - b.t);
    for (const c of cols) {
      c.cells = new Array(rows.length).fill(-1);
      c.secs = [];
      c.map.forEach((r, i) => { const end = i === c.map.length - 1; c.cells[r.i] = end ? this.arrAt(c.t, i) : this.depAt(c.t, i); c.secs[r.i] = this.sec(c.t, i, end); });
      delete c.map;
    }
    return { rows, cols };
  }

  // ---- departures from a stop; route/dir are optional filters ----
  departures(group, day, from, max = 40, route = -1, dir = -1) {
    const out = [];
    for (const s of this.polesOf[group]) for (const [p, i] of this.at[s]) {
      const P = this.pats[p];
      if (i === P.stops.length - 1 || P.up[i] === 1 || route >= 0 && P.route !== route || dir >= 0 && P.dir !== dir) continue;
      for (let t = this.patStart[p]; t < this.patStart[p + 1]; t++) {
        const at = this.depAt(t, i);
        if (at >= from && this.runs(t, day)) out.push({ at, t, i, pole: s, day });
        if (at - 1440 >= from && this.runs(t, day - 1)) out.push({ at: at - 1440, t, i, pole: s, day: day - 1 });
        if (this.runs(t, day + 1)) out.push({ at: at + 1440, t, i, pole: s, day: day + 1 });
      }
    }
    return out.sort((a, b) => a.at - b.at || a.t - b.t).slice(0, max);
  }

  // ---- ride towards your vehicle: how far against the direction can the next trip still be caught ----
  // late(t, at) returns the known delay in minutes, or null for a cancelled trip
  towards(route, dir, group, day, from, reserve, late = () => 0) {
    const targets = this.departures(group, day, from, 12, route, dir).filter(d => late(d.t, d.at) !== null).slice(0, 3);
    if (!targets.length) return [];
    const rides = this.departures(group, day, from, 1e6).filter(d => d.at < targets[targets.length - 1].at && late(d.t, d.at) !== null);
    return targets.map(d => {
      const P = this.pats[this.pat[d.t]], off = d.at - this.depAt(d.t, d.i), before = new Map();
      for (let k = 0; k < d.i; k++) if (P.up[k] !== 1) before.set(this.poles[P.stops[k]][0], k);
      let best = null;
      for (const r of rides) {
        if (r.at >= d.at || r.t === d.t) continue;
        const Q = this.pats[this.pat[r.t]], o = r.at - this.depAt(r.t, r.i) + Math.max(0, late(r.t, r.at));
        for (let j = r.i + 1; j < Q.stops.length; j++) {
          const k = before.get(this.poles[Q.stops[j]][0]);
          if (k === undefined || Q.off[j] === 1 || best && k > best.k) continue;
          // a later trip may make up its delay, so the delay is not counted on
          const arr = this.exact(r.t, j, true) + o, dep = this.exact(d.t, k) + off;
          const need = this.routes[P.route][3] === 1 ? reserve : Math.max(reserve, this.walkTime(Q.stops[j], P.stops[k]));
          if (dep - arr >= need - 1e-6 && (!best || k < best.k || dep - arr > best.dep - best.arr)) best = { k, j, ride: r, arr, dep };
        }
      }
      return { target: d, best };
    });
  }

  // ---- walking transfers ----
  walks() {
    if (this._walks) return this._walks;
    const cell = 0.0065, grid = new Map(), key = (a, b) => a * 100003 + b;
    const P = this.poles.map(p => [p[1] / 1e5, p[2] / 1e5 * this.cos]);
    P.forEach(([y, x], i) => { const k = key(Math.floor(y / cell), Math.floor(x / cell)); grid.has(k) ? grid.get(k).push(i) : grid.set(k, [i]); });
    return this._walks = P.map(([y, x], i) => {
      const out = [[i, this.poles[i][5]]], a = Math.floor(y / cell), b = Math.floor(x / cell);
      for (let u = a - 1; u <= a + 1; u++) for (let v = b - 1; v <= b + 1; v++) for (const j of grid.get(key(u, v)) || []) {
        if (j === i || !this.poles[i][1] && !this.poles[i][2] && this.poles[i][0] !== this.poles[j][0]) continue;
        const m = Math.hypot(P[j][0] - y, P[j][1] - x) * 111320;
        // walking 75 m/min, the way is 30 % longer than the straight line, one minute to spare
        if (m <= (this.poles[i][0] === this.poles[j][0] ? 700 : 400)) out.push([j, Math.max(this.poles[i][5], 1 + Math.ceil(m * 1.3 / 75))]);
      }
      return out;
    });
  }

  // ---- trips of one day split into lanes without overtaking ----
  dayRoutes(day) {
    if (this.dayCache.has(day)) return this.dayCache.get(day);
    const routes = [], at = this.poles.map(() => []);
    this.pats.forEach((P, p) => {
      const list = [];
      for (const [d, off] of [[day - 1, -1440], [day, 0], [day + 1, 1440]])
        for (let t = this.patStart[p]; t < this.patStart[p + 1]; t++) if (this.runs(t, d)) {
          if (off < 0 && this.arrAt(t, P.stops.length - 1) < 1440 || off > 0 && this.start[t] > 960) continue;
          list.push([this.start[t] + off, t, off]);
        }
      list.sort((a, b) => a[0] - b[0]);
      const lanes = [];
      for (const x of list) {
        const a = this.arr[this.prof[x[1]]], d = this.dep[this.prof[x[1]]];
        let lane = lanes.find(l => {
          const y = l[l.length - 1];
          if (this.prof[y[1]] === this.prof[x[1]]) return true;
          const a2 = this.arr[this.prof[y[1]]], d2 = this.dep[this.prof[y[1]]], q = x[0] - y[0];
          for (let i = 0; i < a.length; i++) if (a[i] + q < a2[i] || d[i] + q < d2[i]) return false;
          return true;
        });
        if (!lane) lanes.push(lane = []);
        lane.push(x);
      }
      for (const l of lanes) { P.stops.forEach((s, i) => at[s].push([routes.length, i])); routes.push({ p, P, l }); }
    });
    if (this.dayCache.size > 1) this.dayCache.clear();
    const r = { routes, at };
    this.dayCache.set(day, r);
    return r;
  }

  // ---- journey search (RAPTOR over a window of departures) ----
  // Returns journeys not beaten by another one with a later departure, earlier arrival and fewer changes.
  async search({ from, to, day, time, arrive = false, transfers = 4, want = 5, pause }) {
    const walks = this.walks(), D = this.dayRoutes(day), K = transfers + 1, S = this.poles.length;
    const access = new Map(), egress = new Map();
    const reach = (m, g) => {
      for (const p of this.polesOf[g]) m.set(p, 0);
      for (const p of this.polesOf[g]) for (const [q, w] of walks[p]) if (this.poles[q][0] !== g && w < (m.get(q) ?? NEVER)) m.set(q, w);
    };
    reach(access, from); reach(egress, to);
    let found = [], span = 60, edge = time, first = true;
    const limit = arrive ? time - 1080 : time + 1080;
    while (found.length < want && (arrive ? edge > limit : edge < limit)) {
      const a = arrive ? edge - span : edge, b = arrive ? edge + (first ? 1 : 0) : edge + span;
      found = this.prune(found.concat(await this.window(D, walks, access, egress, a, b, K, S, arrive ? time : NEVER, pause)));
      edge = arrive ? a : b; first = false;
      span = Math.min(span * 2, 360);
    }
    found.sort((x, y) => x.dep - y.dep || x.arr - y.arr);
    return found;
  }

  prune(list) {
    // an extra change must save at least 2 minutes
    return list.filter((a, i) => !list.some((b, j) => i !== j && b.dep >= a.dep && b.legs.length <= a.legs.length &&
      b.arr <= a.arr + (b.legs.length < a.legs.length ? 1 : 0) && (b.dep > a.dep || b.arr < a.arr || b.legs.length < a.legs.length || j < i)));
  }

  async window(D, walks, access, egress, a, b, K, S, deadline, pause) {
    const events = new Set();
    for (const [p, w] of access) for (const [r, i] of D.at[p]) {
      const R = D.routes[r];
      if (i === R.P.stops.length - 1 || R.P.up[i] === 1) continue;
      for (const [s, t] of R.l) { const e = s + this.dep[this.prof[t]][i] - w; if (e >= a && e < b) events.add(e); }
    }
    if (!events.size) return [];
    const ready = [], label = [];
    for (let k = 0; k <= K; k++) { ready.push(new Int32Array(S).fill(NEVER)); label.push(new Array(S).fill(null)); }
    const goal = new Int32Array(K + 1).fill(deadline === NEVER ? NEVER : deadline + 1), out = [];
    const order = [...events].sort((x, y) => y - x), sure = Array.from({ length: K + 2 }, () => []), taken = new Set();
    if (deadline === NEVER) order.unshift(b);   // warm-up pass: what leaves right after the window
    let clock = Date.now();
    for (const e of order) {
      if (pause && Date.now() - clock > 40) { await pause(); clock = Date.now(); }
      let marked = new Set();
      for (const [p, w] of access) if (e + w < ready[0][p]) { ready[0][p] = e + w; marked.add(p); }
      for (let k = 1; k <= K && (marked.size || sure[k].length); k++) {
        const scan = new Map();
        for (const p of marked) for (const [r, i] of D.at[p]) { const v = scan.get(r); if (v === undefined || i < v) scan.set(r, i); }
        const next = new Set();
        let win = null;
        const reached = (pole, time, make) => {
          let lim = NEVER;
          for (let j = 1; j <= k; j++) if (goal[j] < lim) lim = goal[j];
          if (time >= lim) return;
          let lab = null;
          const g = egress.get(pole);
          if (g !== undefined && time + g < lim) { lab = make(); goal[k] = time + g; win = { arr: time + g, lab, walk: g }; }
          if (k === K) return;
          relax: for (const [q, w] of walks[pole]) {
            const x = time + w;
            for (let j = 0; j <= k; j++) if (ready[j][q] <= x) continue relax;
            ready[k][q] = x; label[k][q] = lab ||= make(); next.add(q);
          }
        };
        // a guaranteed connection waits even when there is too little time for a usual change
        const wait = (t, off, i, make) => {
          if (k < K) for (const [ia, b, ib, w] of this.waitedBy.get(t) || []) if (ia === i && w > 0 && this.runs(b, this._day(D) + off / 1440) && this.depAt(b, ib) >= this.arrAt(t, i)) {
            const id = `${k}|${b}|${off}`;
            if (!taken.has(id)) { taken.add(id); sure[k + 1].push({ t: b, off, bi: ib, prev: make() }); }
          }
        };
        const ride = (P, t, base, bi, prev, i, off, stay = true) => {
          // rides the rest of a trip boarded outside the usual scan
          const arr = this.arr[this.prof[t]];
          for (; i < P.stops.length; i++) if (P.off[i] !== 1) { const ai = i, make = () => ({ t, off, bi, ai, prev, stay }); reached(P.stops[i], base + arr[i], make); wait(t, off, i, make); }
          chain(t, off, P, base, bi, prev, stay);
        };
        const chain = (t, off, P, base, bi, prev, stay) => {
          for (const u of this.next.get(t) || []) if (this.runs(u, this._day(D) + off / 1440)) {
            const last = P.stops.length - 1;
            ride(this.pats[this.pat[u]], u, this.start[u] + off, 0, { t, off, bi, ai: last, prev, stay }, 1, off);
          }
        };
        for (const x of sure[k].splice(0)) ride(this.pats[this.pat[x.t]], x.t, this.start[x.t] + x.off, x.bi, x.prev, x.bi + 1, x.off, false);
        for (const [r, i0] of scan) {
          const { P, l } = D.routes[r], n = P.stops.length, prevReady = ready[k - 1];
          let cur = -1, t = 0, base = 0, off = 0, bi = 0, prev = null;
          for (let i = i0; i < n; i++) {
            const s = P.stops[i];
            if (cur >= 0 && P.off[i] !== 1) { const ai = i, T = t, O = off, B = bi, V = prev, make = () => ({ t: T, off: O, bi: B, ai, prev: V }); reached(s, base + this.arr[this.prof[t]][i], make); if (this.waitedBy.has(t)) wait(t, off, i, make); }
            if (i < n - 1 && P.up[i] !== 1 && prevReady[s] < NEVER) {
              const x = prevReady[s];
              if (cur < 0 || base + this.dep[this.prof[t]][i] >= x) {
                let lo = 0, hi = cur < 0 ? l.length : cur;
                while (lo < hi) { const m = lo + hi >> 1; l[m][0] + this.dep[this.prof[l[m][1]]][i] >= x ? hi = m : lo = m + 1; }
                if (lo < l.length && lo !== cur) { cur = lo; [base, t, off] = l[lo]; bi = i; prev = label[k - 1][s]; }
              }
            }
          }
          if (cur >= 0 && this.next.has(t)) chain(t, off, P, base, bi, prev, false);
        }
        if (win && e < b) out.push(this.journey(win, access));
        marked = next;
      }
    }
    return out;
  }

  _day(D) { for (const [d, v] of this.dayCache) if (v === D) return d; return -9; }

  journey(win, access) {
    const legs = [];
    for (let l = win.lab; l; l = l.prev) {
      const P = this.pats[this.pat[l.t]];
      legs.unshift({ t: l.t, off: l.off, bi: l.bi, ai: l.ai, stay: !!l.stay, route: P.route, from: P.stops[l.bi], to: P.stops[l.ai],
        dep: this.depAt(l.t, l.bi) + l.off, arr: this.arrAt(l.t, l.ai) + l.off });
    }
    const walkIn = access.get(legs[0].from) || 0;
    return { dep: legs[0].dep - walkIn, arr: win.arr, walkIn, walkOut: win.walk, legs, changes: legs.filter(l => !l.stay).length - 1 };
  }

  // how many minutes leg q waits for leg p (two consecutive legs)
  guarantee(p, q) { return p.off === q.off ? (this.waitedBy.get(p.t) || []).find(([i, b, j]) => i === p.ai && b === q.t && j === q.bi)?.[3] || 0 : 0; }

  walkTime(a, b) { return a === b ? 0 : (this.walks()[a].find(w => w[0] === b) || [0, 0])[1]; }
}
