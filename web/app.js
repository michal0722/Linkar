import { Timetable, norm } from './engine.js';
import { strings, config } from './config.js';   // written by build.py from a file in feeds/

// text by name, for example tx('time.minutes', { m: 5 }); counts pick their form by the number n
const plurals = new Intl.PluralRules(strings.language);
function tx(name, values = {}) {
  let x = name.split('.').reduce((o, k) => o?.[k], strings) ?? name;
  if (typeof x === 'object' && !Array.isArray(x)) x = x[plurals.select(values.n)] ?? x.other;
  return typeof x === 'string' ? x.replace(/\{(\w+)\}/g, (all, k) => values[k] ?? all) : x;
}

const $ = (s, r = document) => r.querySelector(s), app = $('#app');
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(config.id + '.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(config.id + '.' + k, JSON.stringify(v)); } catch {} },
};
const hm = m => { m = (m + 2880) % 1440; return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
const hhmm = m => hm(m).padStart(5, '0');
// time with seconds if the feed has them
const ss = s => s >= 0 ? `<span class="ss">:${String(s).padStart(2, '0')}</span>` : '';
const hms = (t, i, m, arr = false) => hm(m) + ss(T.sec(t, i, arr));
const lasting = m => m < 60 ? tx('time.minutes', { m }) : tx('time.hours', { h: Math.floor(m / 60), m: m % 60 });
const ICON = {
  back: '<svg width="24" height="24" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  star: '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M12 3.500l2.600 5.400 5.900.8-4.300 4.100 1 5.900-5.200-2.800-5.200 2.800 1-5.900L3.500 9.700l5.900-.8z"/></svg>',
  swap: '<svg width="24" height="24" viewBox="0 0 24 24"><path d="M8 4v16M4 8l4-4 4 4M16 20V4M12 16l4 4 4-4"/></svg>',
};
let T, today, view = {}, cleanup = 0;

// ---------- data stored in the phone ----------
async function box() { try { return await caches.open(config.id + '-data'); } catch { return null; } }
async function download() {
  const r = await fetch('data.json', { cache: 'no-cache' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const text = await r.text(), data = JSON.parse(text), c = await box();
  try { await c?.put('data.json', new Response(text)); } catch {}
  return data;
}
async function boot() {
  try { localStorage.setItem('timetables.app', config.app); } catch {}   // the opening page returns here
  document.documentElement.lang = strings.language;
  document.querySelectorAll('[data-text]').forEach(e => { e.textContent = tx(e.dataset.text); });
  $('nav').setAttribute('aria-label', tx('menu.main'));
  let data;
  try { data = await (await (await box())?.match('data.json'))?.json(); } catch {}
  const cached = !!data;
  try { data ||= await download(); } catch {
    $('#load').textContent = tx('data.notDownloaded'); return;
  }
  T = new Timetable(data);
  // names of screens used by older versions
  for (const k of ['start', 'tab']) { const v = { linky: 'lines', spojeni: 'search', zastavky: 'stops' }[store.get(k)]; if (v) store.set(k, v); }
  setToday();
  addEventListener('hashchange', render);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { countdown(); if (Date.now() - checked > 6 * 36e5) update(); const old = today; setToday(); if (old !== today) { view = {}; render(); } } });
  render();
  if (today.age > 0) note(tx('data.expired', { date: label(T.days - 1) }));
  if (cached) update();
}
// ---------- connection and settings ----------
// Only some browsers reveal the type of connection (Chrome on Android does, Firefox does not).
const net = () => { const t = navigator.connection?.type; return t === 'wifi' || t === 'ethernet' ? 'wifi' : t === 'cellular' || t === 'wimax' ? 'cellular' : 'unknown'; };
const setting = { get start() { return store.get('start', 'last'); }, get reserve() { return store.get('reserve', 2); }, get live() { return store.get('live', 'wifi'); }, get key() { return config.golemio ? store.get('key', '') : ''; } };

// Only announces new timetables, they are downloaded after a tap.
let checked = 0;
async function update() {
  checked = Date.now();
  let v;
  try { v = await (await fetch('version.json', { cache: 'no-store' })).json(); } catch { return tx('data.noConnection'); }
  // another feed or format replaces the stored data as well
  if (!(v.feed !== T.feed || (v.fmt || 1) > (T.fmt || 1))) return tx('data.current');
  const get = async () => {
    note(tx('data.downloading'));
    try { await download(); note(tx('data.downloaded'), tx('button.use'), () => location.reload()); }
    catch { note(tx('data.failed'), tx('button.retry'), get); }
  };
  note(tx('data.available', { mb: String(v.mb || 1).replace('.', ',') }), tx('button.download'), get);
  return tx('data.availableShort');
}
function note(text, action, fn) {
  const n = $('#note'); n.hidden = false;
  n.innerHTML = `<div class="wrap"><span>${esc(text)}</span><button>${esc(action || tx('button.close'))}</button></div>`;
  $('button', n).onclick = fn || (() => n.hidden = true);
}

// ---------- days and time ----------
const date = i => { const [y, m, d] = T.from.split('-').map(Number); return new Date(y, m - 1, d + i); };
const now = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
function setToday() {
  const d = new Date(), i = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - date(0)) / 864e5);
  const v = Math.max(0, Math.min(T.days - 1, i));
  if (!today || today.i !== v || today.real !== i) today = { i: v, real: i, age: i - T.days + 1 };
}
const isNow = d => today.real === d;
const label = i => { const d = date(i); return tx('time.date', { day: strings.time.days[d.getDay()], d: d.getDate(), m: d.getMonth() + 1 }); };
const daySelect = d => `<select class="field" id="day" aria-label="${tx('time.day')}">${Array.from({ length: T.days }, (_, i) =>
  `<option value="${i}"${i === d ? ' selected' : ''}>${i === today.real ? tx('time.today', { date: label(i) }) : i === today.real + 1 ? tx('time.tomorrow', { date: label(i) }) : label(i)}</option>`).join('')}</select>`;

// ---------- shared pieces ----------
const color = r => { const x = T.routes[r]; return /^[0-9A-F]{6}$/i.test(x[4]) ? `background:#${x[4]};color:#${/^[0-9A-F]{6}$/i.test(x[5]) ? x[5] : 'FFFFFF'}` : 'background:#555;color:#fff'; };
const badge = r => `<span class="badge" style="${color(r)}">${esc(T.routes[r][1])}</span>`;
const gname = p => T.groups[T.poles[p][0]];
const platform = p => T.poles[p][3] ? tx('stop.platformShort', { code: esc(T.poles[p][3]) }) : '';
const head = (title, sub = '', opt = {}) => `<header${opt.style ? ` style="${opt.style}"` : ''}><div class="wrap">
  <div class="top">${opt.back ? `<button class="back" id="back" aria-label="${tx('button.back')}">${ICON.back}</button>` : ''}${opt.big || ''}<div><h1${opt.big ? ' style="font-size:19px;line-height:1.2"' : ''}>${title}</h1>${sub ? `<p>${sub}</p>` : ''}</div>
  ${opt.star !== undefined ? `<button class="star" id="star" aria-label="${tx('button.favourite')}" aria-pressed="${opt.star}">${ICON.star}</button>` : ''}</div>${opt.more || ''}</div></header>`;
// route ids may contain anything, '-' separates parts of the address
const rid = r => encodeURIComponent(T.routes[r][0]).replace(/-/g, '%2D');
const go = h => location.hash = h;
const lines = g => T.linesOf[g].map(r => T.routes[r][1]);
const stopSub = g => { const l = lines(g); return esc(l.slice(0, 12).join(', ') + (l.length > 12 ? '…' : '')); };

// favourite stops are stored by name and position, numbers change between versions of the data
const favLines = () => store.get('lines', []), favStops = () => store.get('stops', []);
const where = g => { const p = T.poles[T.polesOf[g][0]]; return [T.groups[g], p[1], p[2]]; };
function findGroup([name, y, x]) {
  let best = -1, bd = 1e12;
  T.groups.forEach((n, g) => { if (n === name) for (const p of T.polesOf[g]) { const d = (T.poles[p][1] - y) ** 2 + (T.poles[p][2] - x) ** 2; if (d < bd) { bd = d; best = g; } } });
  return best;
}
const favIndex = g => favStops().findIndex(f => findGroup(f) === g);

// ---------- routing ----------
const scrolls = new Map(); let shown = null;
function render() {
  const h = location.hash.slice(1) || (setting.start === 'last' ? store.get('tab', 'lines') : setting.start), [kind, ...a] = h.split('-');
  if (shown !== null) scrolls.set(shown, scrollY);
  shown = h; cleanup++;
  const tab = { lines: 'lines', l: 'lines', c: 'lines', p: 'lines', n: 'lines', search: 'search', stops: 'stops', z: 'stops', settings: 'settings' }[kind];
  if (['lines', 'search', 'stops'].includes(kind)) store.set('tab', kind);
  document.querySelectorAll('nav a').forEach(x => x.hash === '#' + (tab || store.get('tab', 'lines')) ? x.setAttribute('aria-current', 'page') : x.removeAttribute('aria-current'));
  const byId = id => { try { id = decodeURIComponent(id); } catch {} return T.routes.findIndex(r => r[0] === id); };
  const pages = {
    lines: pageLines, search: pageSearch, stops: pageStops, settings: pageSettings,
    l: () => byId(a[0]) >= 0 && pageLine(byId(a[0]), +a[1] || 0),
    c: () => byId(a[0]) >= 0 && pageLine(byId(a[0]), +a[1] || 0, true),
    p: () => byId(a[0]) >= 0 && T.groups[a[2]] && pagePoster(byId(a[0]), +a[1], +a[2]),
    n: () => byId(a[0]) >= 0 && T.groups[a[2]] && pageTowards(byId(a[0]), +a[1], +a[2]),
    z: () => T.groups[a[0]] && pageStop(+a[0]),
    t: () => T.start[a[0]] !== undefined && pageTrip(+a[0], +a[1], +a[2] || 0),
  };
  if (!pages[kind] || pages[kind]() === false) { location.replace('#lines'); return; }
  const b = $('#back'); if (b) b.onclick = () => history.length > 1 ? history.back() : go('lines');
  scrollTo(0, scrolls.get(h) || 0);
}

// ---------- live data from Golemio ----------
const API = 'https://api.golemio.cz/v2/';
async function api(path, key = setting.key, type = 'json') {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 12000);
  let res;
  try { res = await fetch(API + path, { headers: { 'X-Access-Token': key }, signal: stop.signal, cache: 'no-store' }); }
  catch { throw new Error(tx('golemio.noAnswer')); }
  finally { clearTimeout(timer); }
  if (res.status === 404) return null;
  if (res.status === 401 || res.status === 403) throw Object.assign(new Error(tx('golemio.rejected')), { final: true });
  if (res.status === 429) throw new Error(tx('golemio.tooMany'));
  if (!res.ok) throw new Error(tx('golemio.code', { code: res.status }));
  return res[type]();
}
// auto = load by itself, ask = only after a tap, otherwise the reason why not
function liveState() {
  if (!setting.key || setting.live === 'off') return 'off';
  if (!T.ids) return 'old';
  if (navigator.onLine === false) return 'offline';
  if (setting.live === 'always') return 'auto';
  return { wifi: 'auto', unknown: 'ask', cellular: 'cellular' }[net()];
}
// line with the state of live data; load() returns the text to show
function liveLine(load) {
  const el = $('#live'), id = cleanup, state = liveState();
  if (!el) return;
  const say = (text, action, fn) => { el.innerHTML = `<span>${esc(text)}</span>${action ? `<button class="link">${esc(action)}</button>` : ''}`; if (action) $('button', el).onclick = fn; };
  el.hidden = state === 'off';
  const TEXT = { offline: tx('delay.offline'), cellular: tx('delay.wifiOnly') };
  const go = async () => {
    if (id !== cleanup) return;
    if (document.hidden) { setTimeout(go, 5000); return; }
    if (!el.dataset.on) say(tx('delay.loading'));
    let wait = 30000;
    try {
      const text = await load();
      if (id !== cleanup) return;
      el.dataset.on = 1; say(`${tx('delay.updated', { message: text, time: hm(now()) })}`, tx('button.refresh'), go);
    } catch (e) {
      if (id !== cleanup) return;
      say(e.message, tx('button.retry'), go); wait = e.final ? 0 : 60000;
    }
    clearTimeout(liveLine.timer);
    if (state === 'auto' && wait) liveLine.timer = setTimeout(go, wait);
  };
  clearTimeout(liveLine.timer);
  if (state === 'auto') go();
  else if (state === 'ask') say(tx('delay.scheduled'), tx('delay.load'), go);
  else if (state === 'old') say(tx('delay.oldData'), tx('button.download'), () => update());
  else say(TEXT[state] || '', state === 'cellular' ? tx('button.load') : '', go);
}
const pidPoles = ps => [...new Set(ps)].map(p => T.poles[p][6]).filter(x => x?.[0] === 'U').slice(0, 50);
const minuteOf = (iso, day) => Math.round((new Date(iso) - date(day)) / 6e4);
const boardQuery = groups => groups.map((g, i) => 'stopIds[]=' + encodeURIComponent(JSON.stringify({ [i]: g }))).join('&');
// departures from Golemio -> trip_id -> [{ at, delay, canceled, reg }]
function boardMap(res, day) {
  const m = new Map();
  for (const x of (res || []).flat()) {
    const at = minuteOf(x.departure.timestamp_scheduled, day), e = { at, delay: x.departure.delay_seconds, canceled: !!x.trip.is_canceled, reg: x.vehicle?.id?.match(/^service-\d+-(\d+)$/)?.[1] };
    m.has(x.trip.id) ? m.get(x.trip.id).push(e) : m.set(x.trip.id, [e]);
  }
  return m;
}
const liveOf = (m, t, at) => { if (m) return m.get(T.tripId(t))?.find(e => Math.abs(e.at - at) <= 2); };
const late = s => { const m = Math.trunc(s / 60); return m > 0 ? `<span class="late">${tx('delay.late', { m })}</span>` : m < 0 ? `<span class="late">${tx('delay.early', { m: -m })}</span>` : `<span class="ok">${tx('delay.onTime')}</span>`; };
const agency = t => T.agencies[T.agencyOf[t]] || '';
const shortAgency = t => /^Dopravní podnik hl/.test(agency(t)) ? 'DPP' : agency(t).replace(/,?\s*(akciová společnost|a\.\s?s\.|spol\. s r\.\s?o\.|s\.\s?r\.\s?o\.)\s*$/i, '');
// The vehicle number can be reliably read from the vehicle id only for DPP, others show it in the trip detail.
const regOf = (t, e) => e?.reg && /^Dopravní podnik hl/.test(agency(t)) ? e.reg : '';

// ---------- disruptions ----------
// Golemio sends them as protobuf; reading a few fields is enough here.
function* fields(b) {
  let i = 0;
  const num = () => { let v = 0, m = 1, x; do { x = b[i++]; v += (x & 127) * m; m *= 128; } while (x & 128); return v; };
  while (i < b.length) {
    const k = num(), wire = k & 7, no = Math.floor(k / 8);
    if (wire === 0) yield [no, num()];
    else if (wire === 2) { const n = num(); yield [no, b.subarray(i, i + n)]; i += n; }
    else if (wire === 1) i += 8; else if (wire === 5) i += 4; else throw new Error(tx('golemio.format'));
  }
}
const utf = new TextDecoder();
function translated(b) {
  let out = '';
  for (const [n, t] of fields(b)) if (n === 1) { const f = Object.fromEntries(fields(t)), l = f[2] ? utf.decode(f[2]) : strings.language; if (f[1] && (l === strings.language || !out)) out = utf.decode(f[1]); }
  return out.trim();
}
function readAlerts(buf) {
  const out = [];
  for (const [n, e] of fields(new Uint8Array(buf))) if (n === 2) for (const [m, a] of fields(e)) if (m === 5) {
    const x = { lines: [], when: [], title: '', text: '', url: '' };
    for (const [k, v] of fields(a)) {
      if (k === 1) { const p = Object.fromEntries(fields(v)); x.when.push([(p[1] || 0) * 1000, p[2] ? p[2] * 1000 : null]); }
      else if (k === 5) { const r = Object.fromEntries(fields(v))[2]; if (r) x.lines.push(utf.decode(r)); }
      else if (k === 8) x.url = translated(v); else if (k === 10) x.title = translated(v); else if (k === 11) x.text = translated(v);
    }
    if (x.lines.length && x.title) out.push(x);
  }
  return out;
}
let news = null;
const alerts = () => news ||= store.get('alerts', { at: 0, list: [] });
async function loadAlerts() {
  if (Date.now() - alerts().at < 5 * 6e4) return;
  news = { at: Date.now(), list: readAlerts(await api('vehiclepositions/gtfsrt/alerts.pb', setting.key, 'arrayBuffer')) };
  store.set('alerts', news);
}
// disruptions of a line valid between two times (minutes of the day)
function alertsOf(r, day, from, to) {
  if (setting.live === 'off' || !setting.key) return [];
  const [id, name] = T.routes[r], a = date(day).getTime() + from * 6e4, b = date(day).getTime() + to * 6e4;
  return alerts().list.filter(x => x.lines.some(l => l === id || l === name) && (!x.when.length || x.when.some(([s, e]) => s <= b && (!e || e >= a))));
}
const moment = ms => { const d = new Date(ms); return tx('time.moment', { d: d.getDate(), m: d.getMonth() + 1, time: hm(d.getHours() * 60 + d.getMinutes()) }); };
function alertBox(l, train = '') {
  return l.map(x => {
    const [s, e] = x.when[0] || [], own = train && new RegExp(`(^|\\D)${train}(\\D|$)`).test(x.title + ' ' + x.text);
    return `<details class="alert"><summary>${esc(x.title)}<small>${[s || e ? tx(s && e ? 'alerts.fromTo' : s ? 'alerts.from' : 'alerts.to', { from: s && moment(s), to: e && moment(e) }) : '', own ? tx('alerts.train') : ''].filter(Boolean).join('. ')}</small></summary>${x.text ? `<p>${esc(x.text)}</p>` : ''}${/^https:\/\/([\w-]+\.)*(pid|dpp)\.cz\//.test(x.url) ? `<p><a class="link" href="${esc(x.url)}" target="_blank" rel="noopener">${tx('alerts.details')}</a></p>` : ''}</details>`;
  }).join('');
}
const warn = l => l.length ? `<small class="warn">${tx(l.length > 1 ? 'alerts.more' : 'alerts.one', { title: esc(l[0].title), n: l.length - 1 })}</small>` : '';
// fills #alerts on the page of a line, stop or trip
function showAlerts(get, train) {
  const el = $('#alerts'), id = cleanup, state = liveState();
  if (!el || state === 'off') return;
  const fresh = () => Date.now() - alerts().at < 5 * 6e4;
  const draw = () => { el.innerHTML = alertBox(get(), train); };
  const load = async () => {
    try { await loadAlerts(); if (id === cleanup) draw(); }
    catch (e) { if (id === cleanup) el.innerHTML = alertBox(get(), train) + `<p class="soft">${tx('alerts.failed', { error: esc(e.message) })}</p>`; }
  };
  draw();
  if (fresh() || state === 'offline' || state === 'old') return;
  if (state === 'auto') load();
  else { el.insertAdjacentHTML('beforeend', `<button class="link">${tx('alerts.check')}</button>`); $('button', el).onclick = e => { e.target.textContent = tx('alerts.loading'); load(); }; }
}

// ---------- metro boarding, guaranteed transfers, trips on demand ----------
const CAR = strings.metro.cars;
const carsOf = l => l.map((c, i) => i < l.length - 1 ? tx('metro.carShort', { n: c }) : CAR[c]).reduce((a, b) => tx('metro.or', { a, b }));
const isMetro = r => T.routes[r][3] === 1;
// all exits and changes of a station sorted by car
function exitList(pole) {
  const m = T.exits.get(pole); if (!m) return '';
  const by = new Map(); m.exits.forEach(e => by.has(e[0]) ? by.get(e[0]).push(e[1]) : by.set(e[0], [e[1]]));
  return [...m.change].map(([r, c]) => `<dt>${carsOf(c)}</dt><dd>${tx('metro.change', { line: esc(T.routes[r][1]) })}</dd>`).join('') + [...by].sort((a, b) => a[0] - b[0]).map(([c, l]) => `<dt>${CAR[c]}</dt><dd>${l.map(x => `<span>${esc(x)}</span>`).join('')}</dd>`).join('');
}
// advice for a metro leg: depends on where the journey goes next
function boardWhere(leg, next) {
  const m = T.exits.get(leg.to); if (!m) return '';
  if (next && isMetro(next.route)) { const c = m.change.get(next.route); return c ? `<p class="tip">${tx('metro.boardForChange', { car: `<b>${carsOf(c)}</b>`, line: esc(T.routes[next.route][1]) })}</p>` : ''; }
  if (next) {
    // the exit with the shortest way to the next stop
    const [, y, x] = T.poles[next.from], way = e => e[2] + Math.hypot(e[3] - y, (e[4] - x) * T.cos) * 1.1132 * 1.3 / 1.25;
    const e = m.exits.slice().sort((a, b) => way(a) - way(b))[0];
    return e ? `<p class="tip">${tx('metro.boardForExit', { car: `<b>${CAR[e[0]]}</b>`, exit: esc(e[1]) })}</p>` : '';
  }
  return `<details class="tip"><summary>${tx('metro.byExit')}</summary><dl class="cars">${exitList(leg.to)}</dl></details>`;
}
// choice of the destination station on metro pages
const boardPick = stops => stops.some(s => T.exits.has(s)) ? `<div class="bar"><select class="field" id="exit" aria-label="${tx('metro.byStation')}"><option value="">${tx('metro.pick')}</option>${stops.map(s => `<option value="${s}">${esc(gname(s))}</option>`).join('')}</select></div><dl class="cars" id="cars"></dl>` : '';
function bindPick() { const e = $('#exit'); if (e) e.onchange = () => $('#cars').innerHTML = e.value === '' ? '' : exitList(+e.value); }
const byOrder = t => T.pats[T.pat[t]].order;
const ORDER = `<div class="alert"><p style="padding-top:11px"><b>${tx('onDemand.title')}</b> ${(config.onDemand?.text || '').replace(/\{(\d)\}/g, (all, n) => { const l = config.onDemand.links?.[n]; return l ? `<a class="link" href="${esc(l.url)}"${/^http/.test(l.url) ? ' target="_blank" rel="noopener"' : ''}>${esc(l.label)}</a>` : ''; })}</p></div>`;
const orderNote = `<small class="warn">${tx('onDemand.short')}</small>`;
// guaranteed transfers of one trip on the given day
function waitList(t, day) {
  const one = (i, u, j, w, out) => ({ i, html: `<a class="row" href="#t-${u}-${day}-${j}"><span class="time">${hms(u, j, out ? T.depAt(u, j) : T.arrAt(u, j), !out)}</span>${badge(T.pats[T.pat[u]].route)}<span class="grow">${out ? tx('trip.to', { to: esc(T.heads[T.headOf[u]]) }) : tx('trip.from', { to: esc(gname(T.pats[T.pat[u]].stops[0])) })}<small>${tx(out ? 'trip.waits' : 'trip.waitsFor', { stop: esc(gname(T.pats[T.pat[t]].stops[i])), m: w })}</small></span></a>` });
  const out = (T.waitedBy.get(t) || []).filter(x => x[3] && T.runs(x[1], day)).map(([i, u, j, w]) => one(i, u, j, w, true)), inn = (T.waitsFor.get(t) || []).filter(x => x[3] && T.runs(x[1], day)).map(([i, u, j, w]) => one(i, u, j, w, false));
  const box = (title, l) => l.length ? `<details class="tip"><summary>${title} (${l.length})</summary>${l.sort((a, b) => a.i - b.i).map(x => x.html).join('')}</details>` : '';
  return box(tx('trip.guaranteed'), out) + box(tx('trip.waiting'), inn);
}

// ---------- Lines ----------
// bits of r[6]: 1 night, 2 regional, 4 replacement (from PID extensions of routes.txt, zero in other feeds)
const KINDS = [['metro', r => r[3] === 1], ['trams', r => r[3] === 0 && !(r[6] & 1)], ['cityBuses', r => r[3] === 3 && !(r[6] & 7)], ['trolleybuses', r => r[3] === 11],
  ['night', r => (r[6] & 1) && !(r[6] & 4)], ['trains', r => r[3] === 2], ['ferries', r => r[3] === 4 || r[3] === 7], ['regionalBuses', r => r[3] === 3 && (r[6] & 7) === 2], ['replacement', r => r[6] & 4], ['other', () => true]];
const VEHICLE = {
  0: [tx('vehicle.tram'), '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 3h6M12 3v3M6 12h12M9 18l-2 3M15 18l2 3"/>'], 1: [tx('vehicle.metro'), '<path d="M4 18L8 6l4 8 4-8 4 12"/>'],
  2: [tx('vehicle.train'), '<rect x="5" y="4" width="14" height="13" rx="4"/><path d="M5 11h14M8 17l-3 4M16 17l3 4M12 4v7"/>'], 3: [tx('vehicle.bus'), '<rect x="4" y="5" width="16" height="13" rx="2"/><path d="M4 12h16M7 18v2M17 18v2"/>'],
  4: [tx('vehicle.ferry'), '<path d="M3 14h18l-3 5H6zM7 14V8h10v6M12 8V4"/>'], 7: [tx('vehicle.funicular'), '<path d="M3 5l18-2M12 4v5"/><rect x="5" y="9" width="14" height="10" rx="2"/><path d="M5 14h14"/>'], 11: [tx('vehicle.trolleybus'), '<rect x="4" y="9" width="16" height="10" rx="2"/><path d="M4 14h16M9 9l5-6M13 9l5-6"/>'],
};
const vehicle = r => VEHICLE[T.routes[r][3]] || VEHICLE[3];
// termini of the most common route, not the long name of the line
const ends = r => {
  let best = -1, n = 0;
  for (const p of T.patsOf[r]) { const c = T.counts[p] * (T.pats[p].dir ? 1 : 1.5) * (T.flag[T.patStart[p]] & 2 ? .01 : 1); if (c > n) { n = c; best = p; } }
  if (best < 0) return esc(T.routes[r][2]);
  const st = T.pats[best].stops; return `${esc(gname(st[0]))} → ${esc(gname(st[st.length - 1]))}`;
};
const lineRow = r => `<a class="row ln" href="#l-${rid(r)}-0"><span class="pill" style="${color(r)}"><svg width="18" height="18" viewBox="0 0 24 24">${vehicle(r)[1]}</svg>${vehicle(r)[0]} ${esc(T.routes[r][1])}</span><span class="soft">${ends(r)}</span>${warn(alertsOf(r, today.i, now(), now()))}</a>`;
function pageLines() {
  app.innerHTML = head(tx('lines.title'), '', { more: `<input class="field" id="q" type="search" style="margin-top:12px" placeholder="${tx('lines.placeholder')}" aria-label="${tx('lines.search')}" value="${esc(view.lq || '')}">` }) + '<main class="wrap" id="out"></main>';
  const draw = () => {
    const q = norm(view.lq || '');
    if (q) {
      const s = q.replace(/ /g, ''), hit = [];
      T.routes.forEach((r, i) => { if (!T.patsOf[i].length) return; const n = norm(r[1]).replace(/ /g, ''); const k = n === s ? 0 : n.startsWith(s) ? 1 : q.length > 1 && (' ' + norm(r[2])).includes(' ' + q) ? 2 : -1; if (k >= 0) hit.push([k, i]); });
      hit.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      $('#out').innerHTML = hit.slice(0, 80).map(x => lineRow(x[1])).join('') || `<p class="empty">${tx('lines.notFound')}</p>`;
      return;
    }
    const fav = favLines().map(id => T.routes.findIndex(r => r[0] === id)).filter(i => i >= 0), left = new Set([...T.routes.keys()].filter(i => T.patsOf[i].length));   // lines without trips are hidden
    const parts = KINDS.map(([t, f]) => {
      const l = [...left].filter(i => f(T.routes[i])); l.forEach(i => left.delete(i));
      return [tx('lines.' + (t === 'cityBuses' && !T.routes.some(r => r[6] & 2) ? 'buses' : t)), l.sort((a, b) => T.routes[a][1].localeCompare(T.routes[b][1], strings.language, { numeric: true }))];
    }).filter(x => x[1].length);
    $('#out').innerHTML = `<div class="jump">${parts.map(([t], n) => `<button class="plain" data-k="${n}">${t}</button>`).join('')}</div>` + (fav.length ? `<h2>${tx('button.favourite')}</h2>${fav.map(lineRow).join('')}` : '')
      + parts.map(([t, l], n) => `<h2 id="k${n}">${t}</h2>${l.map(lineRow).join('')}`).join('') + `<p class="soft" style="margin:24px 0">${tx('lines.source', { source: esc(config.source), from: label(0), to: label(T.days - 1) })}</p>`;
  };
  $('#out').onclick = e => { const b = e.target.closest('[data-k]'); if (b) $('#k' + b.dataset.k).scrollIntoView(); };
  $('#q').oninput = e => { view.lq = e.target.value; draw(); };
  draw();
  const id = cleanup, had = alerts().at;
  if (liveState() === 'auto') loadAlerts().then(() => { if (id === cleanup && alerts().at !== had) { const y = scrollY; draw(); scrollTo(0, y); } }).catch(() => {});
}

// ---------- Line ----------
function pageLine(r, dir, full = false) {
  const R = T.routes[r], dirs = T.directions(r), day = view.day ?? today.i;
  if (dirs.length && !dirs.some(d => d.dir === dir)) dir = dirs[0].dir;
  let { rows, cols } = T.lineTable(r, dir, day), other = -1;
  // on a day without service show the stops of the nearest day with service
  if (!full && !cols.length) for (let i = 1; i < T.days && other < 0; i++) for (const d of [day + i, day - i]) if (other < 0 && d >= 0 && d < T.days) { const x = T.lineTable(r, dir, d); if (x.cols.length) { rows = x.rows; other = d; } }
  const train = R[3] === 2, t0 = now(), fav = favLines().includes(R[0]);
  const last = c => Math.max(...c.cells), begin = c => c.cells.find(x => x >= 0);
  const next = isNow(day) ? cols.findIndex(c => begin(c) >= t0) : -1;
  const lineStops = () => {
    if (!rows.length) return `<p class="empty">${tx('line.neverRuns')}</p>`;
    const some = rows.some(x => x.regular);
    const leaves = rows.map(() => other >= 0), soon = rows.map(() => -1), soonSec = [];
    for (const c of cols) {
      let b = c.cells.length - 1; while (c.cells[b] < 0) b--;
      for (let k = 0; k < b; k++) if (c.cells[k] >= 0) { leaves[k] = true; if (isNow(day) && c.cells[k] >= t0 && (soon[k] < 0 || c.cells[k] < soon[k])) { soon[k] = c.cells[k]; soonSec[k] = c.secs[k]; } }
    }
    if (other >= 0) leaves[rows.length - 1] = false;
    return `${other >= 0 ? `<p class="soft">${tx('line.notTodayStops', { date: label(other) })}</p>` : `<p class="soft">${tx(isNow(day) ? 'line.pickToday' : 'line.pick')}</p>`}
     <ol class="stops pickstop" style="--c:#${/^[0-9A-F]{6}$/i.test(R[4]) ? R[4] : '555555'}">${rows.map((x, k) => some && !x.regular ? '' : `<li><a href="${leaves[k] ? `#p-${rid(r)}-${dir}-${x.group}` : `#z-${x.group}`}"><i></i><span>${esc(T.groups[x.group])}${x.req ? ' ×' : ''}</span><span class="soft">${!leaves[k] ? tx('line.terminus') : soon[k] >= 0 ? hm(soon[k]) + ss(soonSec[k]) : isNow(day) && other < 0 ? tx('line.ended') : ''}</span></a></li>`).join('')}</ol>${some && rows.some(x => !x.regular) ? `<p class="soft">${tx('line.otherRoute', { link: `<a class="link" href="#c-${rid(r)}-${dir}">${tx('line.otherRouteLink')}</a>` })}</p>` : ''}${rows.some(x => x.req) ? `<p class="soft">${tx('line.onRequest')}</p>` : ''}`;
  };
  app.innerHTML = head(esc(R[2]), '', { back: 1, star: fav, style: color(r), big: `<span class="big">${esc(R[1])}</span>` }) + `<main>
   <div class="wrap"><div class="bar"><div class="seg" style="flex-basis:100%">${dirs.map(d => `<button data-dir="${d.dir}" aria-pressed="${d.dir === dir}">${esc(d.head)}</button>`).join('')}</div>
   <div class="seg" style="flex-basis:100%"><button data-full="0" aria-pressed="${!full}">${tx('line.stops')}</button><button data-full="1" aria-pressed="${full}">${tx('line.full')}</button></div>
   ${daySelect(day)}</div>
   ${T.patsOf[r].some(p => T.pats[p].order) ? ORDER : ''}<div id="alerts"></div>
   ${!full ? lineStops() + '</div>' : `${cols.length ? `<p class="soft" style="margin-bottom:8px">${tx('line.help', { count: tx('count.trips', { n: cols.length }) })}</p>` : `<p class="empty">${tx('line.notToday')}</p>`}</div>
   ${cols.length ? `<div class="tt${cols.some(c => c.secs.some(x => x >= 0)) ? ' sec' : ''}" tabindex="0" aria-label="${tx('line.fullOfLine')}"><div><div class="names">${train ? `<span class="soft">${tx('line.trainNumber')}</span>` : ''}${rows.map(x => `<button data-g="${x.group}">${esc(T.groups[x.group])}${x.req ? ' ×' : ''}</button>`).join('')}</div>${cols.map((c, i) => {
     let a = c.cells.findIndex(x => x >= 0), b = c.cells.length - 1; while (c.cells[b] < 0) b--;
     const txt = c.cells.map((x, k) => x >= 0 ? hm(x) + (c.secs[k] >= 0 ? ':' + String(c.secs[k]).padStart(2, '0') : '') : k > a && k < b ? '|' : ' ').join('\n');
     return `<div class="col${next === i ? ' next' : isNow(day) && last(c) < t0 ? ' gone' : ''}" data-t="${c.t}">${train ? esc(T.names[T.nameOf[c.t]].match(/\d+/)?.[0] || ' ') + '\n' : ''}${txt}</div>`;
   }).join('')}</div></div>
   ${rows.some(x => x.req) ? `<p class="wrap soft" style="margin-top:8px">${tx('line.onRequestPasses')}</p>` : ''}` : ''}`}</main>`;
  showAlerts(() => alertsOf(r, day, isNow(day) ? now() : 0, 1680));
  const tt = $('.tt');
  if (tt) {
    const key = [R[0], dir, day].join(), n = $('.col.next', tt);
    tt.scrollLeft = view.ttKey === key ? view.ttX : n ? n.offsetLeft - $('.names', tt).offsetWidth - 52 : 0;
    view.ttKey = key; view.ttX = tt.scrollLeft;
    tt.onscroll = () => view.ttX = tt.scrollLeft;
    tt.onclick = e => {
      const g = e.target.closest('[data-g]'), c = e.target.closest('[data-t]');
      if (g) go(`p-${rid(r)}-${dir}-${g.dataset.g}`); else if (c) go(`t-${c.dataset.t}-${day}`);
    };
  }
  const page = f => f ? 'c' : 'l';
  document.querySelectorAll('[data-dir]').forEach(b => b.onclick = () => location.replace(`#${page(full)}-${rid(r)}-${b.dataset.dir}`));
  document.querySelectorAll('[data-full]').forEach(b => b.onclick = () => location.replace(`#${page(+b.dataset.full)}-${rid(r)}-${dir}`));
  $('#day').onchange = e => { view.day = +e.target.value; render(); };
  $('#star').onclick = () => { const f = favLines(); store.set('lines', fav ? f.filter(i => i !== R[0]) : [...f, R[0]]); render(); };
}

// ---------- Timetable of a line at a stop (hours and minutes) ----------
// stops ahead, by the trip with the longest route
const ahead = all => all.reduce((best, d) => { const s = T.pats[T.pat[d.t]].stops.slice(d.i + 1); return s.length > best.length ? s : best; }, []);
function pagePoster(r, dir, g) {
  const R = T.routes[r], day = view.day ?? today.i;
  const all = [];
  for (const s of T.polesOf[g]) for (const [p, i] of T.at[s]) {
    const P = T.pats[p]; if (P.route !== r || P.dir !== dir || i === P.stops.length - 1 || P.up[i] === 1) continue;
    for (let t = T.patStart[p]; t < T.patStart[p + 1]; t++) if (T.runs(t, day) ) all.push({ at: T.depAt(t, i), t, i, pole: s });
  }
  all.sort((a, b) => a.at - b.at);
  const heads = new Map(); all.forEach(d => heads.set(T.headOf[d.t], (heads.get(T.headOf[d.t]) || 0) + 1));
  const order = [...heads].sort((a, b) => b[1] - a[1]).map(x => x[0]), mark = h => order.indexOf(h) > 0 ? String.fromCharCode(96 + Math.min(order.indexOf(h), 26)) : '';
  const hours = new Map(); all.forEach(d => { const h = Math.floor(d.at / 60); hours.has(h) ? hours.get(h).push(d) : hours.set(h, [d]); });
  const t0 = now(), next = isNow(day) ? all.find(d => d.at >= t0) : null, pl = [...new Set(all.map(d => platform(d.pole)).filter(Boolean))].join(', ');
  app.innerHTML = head(esc(T.groups[g]), order.length ? `${tx('trip.to', { to: esc(T.heads[order[0]]) })}${pl ? ', ' + pl : ''}` : '', { back: 1, style: color(r), big: `<span class="big">${esc(R[1])}</span>` }) + `<main class="wrap"><div class="bar">${daySelect(day)}<a class="plain" style="display:grid;place-items:center" href="#z-${g}">${tx('stop.allDepartures')}</a></div>${all.some(d => byOrder(d.t)) ? ORDER : ''}<div id="alerts"></div>${isMetro(r) && all.length ? boardPick(ahead(all)) : ''}
   ${all.length ? `<table class="hours"><tbody>${[...hours].map(([h, l]) => `<tr><th scope="row">${h % 24}</th><td>${l.map(d => `<button data-t="${d.t}" data-i="${d.i}" class="${d === next ? 'next' : isNow(day) && d.at < t0 ? 'gone' : ''}">${String(d.at % 60).padStart(2, '0')}${ss(T.sec(d.t, d.i))}${mark(T.headOf[d.t]) ? `<sup>${mark(T.headOf[d.t])}</sup>` : ''}</button>`).join('')}</td></tr>`).join('')}</tbody></table>
   <p class="soft" style="margin:12px 0">${order.slice(1).map(h => tx('stop.terminus', { mark: mark(h), to: esc(T.heads[h]) })).join('<br>')}</p>` : `<p class="empty">${tx('stop.notThisWay')}</p>`}${next ? `<a class="main wide" href="#n-${rid(r)}-${dir}-${g}">${tx('towards.button')}</a>` : ''}</main>`;
  if (!scrolls.has(shown)) { const x = $('.hours .next'); if (x) scrolls.set(shown, Math.max(0, x.getBoundingClientRect().top + scrollY - innerHeight / 2)); }
  $('#day').onchange = e => { view.day = +e.target.value; render(); };
  bindPick();
  app.querySelectorAll('[data-t]').forEach(b => b.onclick = () => go(`t-${b.dataset.t}-${day}-${b.dataset.i}`));
}

// ---------- Ride towards ----------
const slack = (m, exact) => { const s = Math.round(m * 60); return tx(exact && s % 60 ? 'time.seconds' : 'time.minutes', { m: Math.floor(s / 60), s: s % 60 }); };
function pageTowards(r, dir, g) {
  const R = T.routes[r], day = today.i;
  let board = null;
  app.innerHTML = head(esc(T.groups[g]), tx('towards.subtitle'), { back: 1, style: color(r), big: `<span class="big">${esc(R[1])}</span>` }) + `<main class="wrap">
    <p class="soft" style="margin-top:14px">${tx('towards.about', { m: setting.reserve })} <a class="link" href="#settings">${tx('towards.changeReserve')}</a></p>
    <div class="live" id="live" hidden></div><div id="list"></div></main>`;
  const draw = () => {
    const t0 = now(), late = (t, at) => { const e = liveOf(board, t, at); return e?.canceled ? null : (e?.delay || 0) / 60; };
    const res = isNow(day) ? T.towards(r, dir, g, day, t0, setting.reserve, late) : [];
    $('#list').innerHTML = res.map(({ target: d, best: b }) => {
      const wait = `<h2>${tx('towards.trip', { time: hms(d.t, d.i, d.at), to: esc(T.heads[T.headOf[d.t]]) })}</h2>`;
      if (!b) return `${wait}<p class="soft">${d.at - t0 > 1 ? tx('towards.impossible', { m: d.at - t0 }) : tx('towards.leaving')}</p>`;
      const P = T.pats[T.pat[d.t]], Q = T.pats[T.pat[b.ride.t]], y = Q.stops[b.j], z = P.stops[b.k];
      return `${wait}<a class="row" href="#t-${b.ride.t}-${b.ride.day}-${b.ride.i}"><span class="time">${hms(b.ride.t, b.ride.i, b.ride.at)}</span>${badge(Q.route)}<span class="grow">${tx('trip.to', { to: esc(T.heads[T.headOf[b.ride.t]]) })}</span><small>${platform(b.ride.pole)}</small></a>
        <div class="row"><span class="time">${hm(Math.floor(b.arr)) + (T.sec(b.ride.t, b.j, true) >= 0 ? ss(Math.floor((b.arr % 1) * 60 + .01)) : '')}</span><span class="grow">${tx('towards.getOff', { stop: `<b>${esc(gname(y))}</b>` })}<small>${tx('towards.toChange', { time: slack(b.dep - b.arr, T.sec(b.ride.t, b.j, true) >= 0) })}</small></span></div>
        <a class="row" href="#t-${d.t}-${d.day}-${b.k}"><span class="time">${hms(d.t, b.k, Math.floor(b.dep))}</span>${badge(r)}<span class="grow">${tx('towards.chosen')}</span><small>${platform(z)}</small></a>`;
    }).join('') || `<p class="empty">${tx('towards.nothing')}</p>`;
  };
  draw();
  if (isNow(day)) liveLine(async () => {
    const id = cleanup, poles = pidPoles(T.polesOf[g]);
    const res = await api(`public/departureboards?${boardQuery(poles.map(p => [p]))}&limit=30&minutesBefore=1&minutesAfter=60`);
    if (id !== cleanup) return '';
    board = boardMap(res, day); draw();
    return tx('delay.included');
  });
}

// ---------- Trip ----------
function pageTrip(t, day, from) {
  const P = T.pats[T.pat[t]], R = T.routes[P.route], n = P.stops.length - 1, name = T.names[T.nameOf[t]];
  const runs = Array.from({ length: T.days }, (_, i) => i).filter(i => T.runs(t, i)), cont = (T.next.get(t) || []).filter(u => T.runs(u, day));
  const isLive = day === today.real || day === today.real - 1 && T.arrAt(t, n) >= 1440;
  app.innerHTML = head(tx('trip.to', { to: esc(T.heads[T.headOf[t]]) }), `${name ? esc(name) + ', ' : ''}${T.runs(t, day) ? label(day) : ''}`, { back: 1, style: color(P.route), big: `<span class="big">${esc(R[1])}</span>` }) + `<main class="wrap" style="--c:#${/^[0-9A-F]{6}$/i.test(R[4]) ? R[4] : '555555'}">
   ${isLive ? '<div class="live" id="live" hidden></div><div id="veh"></div>' : ''}${byOrder(t) ? ORDER : ''}<div id="alerts"></div>${isMetro(P.route) ? boardPick(P.stops.slice(from + 1)) : ''}<ol class="stops">${P.stops.map((s, i) => `<li data-s="${s}"><a href="#z-${T.poles[s][0]}" class="${i < from ? 'off' : ''}"><span class="time" style="font-size:18px">${hms(t, i, i === n ? T.arrAt(t, i) : T.depAt(t, i), i === n)}</span><i></i><span>${esc(gname(s))}${P.up[i] === 3 || P.off[i] === 3 ? ' ×' : ''}${P.up[i] === 1 && i < n ? ` <small class="soft">${tx('trip.exitOnly')}</small>` : P.off[i] === 1 && i ? ` <small class="soft">${tx('trip.entryOnly')}</small>` : ''}</span><small class="soft">${[platform(s), T.poles[s][4] && T.poles[s][4] !== '-' ? tx('trip.zone', { zone: esc(T.poles[s][4]) }) : ''].filter(Boolean).join(', ')}</small></a></li>`).join('')}</ol>
   ${cont.map(u => `<a class="row" href="#t-${u}-${day}">${badge(T.pats[T.pat[u]].route)}<span class="grow">${tx('trip.continues', { to: esc(T.heads[T.headOf[u]]) })}</span></a>`).join('')}
   ${waitList(t, day)}
   <a class="row link" href="#c-${rid(P.route)}-${P.dir}">${tx('line.fullOfNumber', { line: esc(R[1]) })}</a>
   <p class="soft" style="margin:12px 0">${T.flag[t] & 1 ? tx('trip.accessible') : tx('trip.notAccessible')}${T.agencyOf[t] >= 0 ? ` ${tx('trip.operatedBy', { operator: esc(T.agencies[T.agencyOf[t]]) })}` : ''}<br>${tx('trip.runs', { days: runs.map(label).join(', ') })}<br>${tx('trip.legend')}</p></main>`;
  bindPick();
  showAlerts(() => alertsOf(P.route, day, T.start[t], T.arrAt(t, n)), R[3] === 2 ? name.match(/\d+/)?.[0] : '');
  if (isLive) liveLine(() => liveTrip(t, day));
}
async function liveTrip(t, day) {
  const id = cleanup, box = $('#veh');
  const p = (await api(`vehiclepositions/${encodeURIComponent(T.tripId(t))}?includeNotTracking=true`))?.properties;
  // the same trip runs on more days, an older record is of no interest
  if (!p?.trip || !(Math.abs(minuteOf(p.trip.start_timestamp, day) - T.start[t]) <= 180)) { if (box && id === cleanup) box.innerHTML = ''; return tx('trip.noPosition'); }
  const x = p.trip, pos = p.last_position || {}, reg = x.vehicle_registration_number, type = T.routes[T.pats[T.pat[t]].route][3];
  let model = liveTrip.models.get(type + '-' + reg);
  if (reg && model === undefined && (type === 0 || type === 3 || type === 11)) {
    try { model = (await api(`public/vehiclepositions/service-${type}-${reg}?scopes=vehicle_descriptor`))?.vehicle_descriptor?.vehicle_type || ''; liveTrip.models.set(type + '-' + reg, model); } catch { model = ''; }
  }
  if (id !== cleanup || !box) return '';
  const at = pos.last_stop?.id ? T.poleBySid(pos.last_stop.id) : -1, d = pos.delay?.actual, order = x.sequence_id != null ? `${x.origin_route_name || ''}/${x.sequence_id}` : '';
  const facts = [[tx('trip.delay'), pos.is_canceled ? `<span class="late">${tx('delay.cancelled')}</span>` : d == null ? tx('trip.unknown') : late(d)], [tx('trip.lastStop'), at >= 0 ? esc(gname(at)) : ''], [tx('trip.operator'), esc(x.agency_name?.real || x.agency_name?.scheduled || agency(t))],
    [tx('trip.vehicle'), reg ? esc(reg) : ''], [tx('trip.model'), esc(model || '')], [tx('trip.block'), esc(order)], [tx('trip.airConditioning'), x.air_conditioned == null ? '' : x.air_conditioned ? tx('trip.yes') : tx('trip.no')]].filter(a => a[1]);
  box.innerHTML = `<dl class="facts">${facts.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('')}</dl>`;
  app.querySelectorAll('.stops .here').forEach(e => e.classList.remove('here'));
  if (at >= 0) $(`.stops [data-s="${at}"] a`)?.classList.add('here');
  return pos.tracking === false ? tx('trip.offRoute') : tx('trip.live');
}
liveTrip.models = new Map();

// ---------- Stops ----------
const stopRow = g => `<a class="row" href="#z-${g}"><span class="grow"><b>${esc(T.groups[g])}</b><small>${stopSub(g)}</small></span></a>`;
function pageStops() {
  app.innerHTML = head(tx('menu.stops'), '', { more: `<input class="field" id="q" type="search" style="margin-top:12px" placeholder="${tx('stop.placeholder')}" aria-label="${tx('stop.search')}" value="${esc(view.sq || '')}">` }) + '<main class="wrap" id="out"></main>';
  const draw = () => {
    const hits = T.findStops(view.sq || '', 40), fav = favStops().map(findGroup).filter(g => g >= 0), last = store.get('recent', []).map(findGroup).filter(g => g >= 0 && !fav.includes(g));
    $('#out').innerHTML = norm(view.sq || '') ? hits.map(stopRow).join('') || `<p class="empty">${tx('stop.notFound')}</p>`
      : fav.length || last.length ? (fav.length ? `<h2>${tx('button.favourite')}</h2>${fav.map(stopRow).join('')}` : '') + (last.length ? `<h2>${tx('stop.recent')}</h2>${last.map(stopRow).join('')}` : '') : `<p class="empty">${tx('stop.help')}</p>`;
  };
  $('#q').oninput = e => { view.sq = e.target.value; draw(); };
  draw();
}
function pageStop(g) {
  if (view.g !== g) {
    Object.assign(view, { g, line: -1, more: 40, from: undefined, sday: undefined });
    store.set('recent', [where(g), ...store.get('recent', []).filter(x => findGroup(x) !== g)].slice(0, 8));
  }
  const byLine = store.get('stopview', 'lines') === 'lines';
  const day = view.sday ?? today.i, from = view.from ?? (isNow(day) ? now() : 0), fav = favIndex(g);
  const ls = T.linesOf[g], live = isNow(day) && from <= now() + 60;
  let board = null, list = [];
  app.innerHTML = head(esc(T.groups[g]), '', { back: 1, star: fav >= 0 }) + `<main class="wrap"><div class="seg" style="margin-top:14px"><button data-view="lines" aria-pressed="${byLine}">${tx('stop.linesAndDirections')}</button><button data-view="next" aria-pressed="${!byLine}">${tx('stop.next')}</button></div>
    <div class="bar">${daySelect(day)}<input class="field" type="time" id="time" aria-label="${tx('stop.since')}" value="${hhmm(from)}">
    ${byLine ? '' : `<select class="field" id="line" aria-label="${tx('stop.line')}"><option value="-1">${tx('stop.allLines')}</option>${ls.map(r => `<option value="${r}"${r === view.line ? ' selected' : ''}>${esc(T.routes[r][1])}</option>`).join('')}</select>`}</div>
    <div class="bar"><button class="plain" id="f">${tx('stop.fromHere')}</button><button class="plain" id="t">${tx('stop.toHere')}</button></div>
    ${live ? '<div class="live" id="live" hidden></div>' : ''}<div id="list"></div></main>`;
  const draw = () => {
    const t0 = view.from ?? (isNow(day) ? now() : 0);
    // delayed trips that should have left but have not arrived yet stay in the list
    const some = n => board ? T.departures(g, day, t0 - 60, n + 400, byLine ? -1 : view.line).filter(d => { const e = liveOf(board, d.t, d.at); return d.at >= t0 || e && !e.canceled && e.delay > 0 && d.at + e.delay / 60 >= t0; }).slice(0, n) : T.departures(g, day, t0, n, byLine ? -1 : view.line);
    if (byLine) { list = drawLines(g, day, some(1e6), board); return; }
    list = some(view.more);
    $('#list').innerHTML = (list.map(d => {
      const P = T.pats[T.pat[d.t]], e = liveOf(board, d.t, d.at), reg = regOf(d.t, e);
      return `<a class="row" href="#t-${d.t}-${d.day}-${d.i}"><span class="time${e?.canceled ? ' gone-row' : ''}">${hms(d.t, d.i, d.at)}${e && !e.canceled && e.delay != null ? `<small>${late(e.delay)}</small>` : ''}</span>${badge(P.route)}<span class="grow">${esc(T.heads[T.headOf[d.t]])}${d.at >= 1440 ? `<small>${label(day + 1)}</small>` : ''}${e?.canceled ? `<small class="late">${tx('delay.cancelled')}</small>` : e && e.delay != null ? `<small class="cut">${reg ? `${tx('delay.vehicle', { number: esc(reg) })}, ` : ''}${esc(shortAgency(d.t))}</small>` : ''}${byOrder(d.t) ? orderNote : ''}${warn(alertsOf(P.route, day, d.at, d.at))}</span><small>${platform(d.pole)}</small></a>`;
    }).join('') || `<p class="empty">${tx('stop.nothing')}</p>`) + (list.length === view.more ? `<button class="link" id="more">${tx('stop.more')}</button>` : '');
    const m = $('#more'); if (m) m.onclick = () => { view.more += 40; draw(); };
  };
  draw();
  if (live) liveLine(async () => {
    const id = cleanup, poles = pidPoles(list.map(d => d.pole));
    if (!poles.length) return tx('delay.noneStop');
    const line = !byLine && view.line >= 0 ? '&routeShortNames=' + encodeURIComponent(T.routes[view.line][1]) : '';
    const [res] = await Promise.all([api(`public/departureboards?${boardQuery(poles.map(p => [p]))}&limit=30&minutesBefore=1&minutesAfter=120${line}`), loadAlerts().catch(() => {})]);
    if (id !== cleanup) return '';
    board = boardMap(res, day); draw();
    return [...board.values()].flat().some(e => e.delay != null) ? tx('delay.included') : tx('delay.none');
  });
  $('#day').onchange = e => { view.sday = +e.target.value; view.more = 40; render(); };
  $('#time').onchange = e => { const [h, m] = e.target.value.split(':').map(Number); view.from = h >= 0 ? h * 60 + m : undefined; view.more = 40; render(); };
  app.querySelectorAll('[data-view]').forEach(b => b.onclick = () => { store.set('stopview', b.dataset.view); render(); });
  if (!byLine) $('#line').onchange = e => { view.line = +e.target.value; view.more = 40; render(); };
  $('#f').onclick = () => { setEnd('from', g); go('search'); };
  $('#t').onclick = () => { setEnd('to', g); go('search'); };
  $('#star').onclick = () => { const f = favStops(); fav >= 0 ? f.splice(fav, 1) : f.push(where(g)); store.set('stops', f); render(); };
}

// Lines and directions by platform; returns the departures it shows (needed to ask for delays).
function drawLines(g, day, next, board) {
  const rows = new Map(), shown = [];
  for (const s of T.polesOf[g]) for (const [p, i] of T.at[s]) {
    const P = T.pats[p]; if (i === P.stops.length - 1 || P.up[i] === 1) continue;
    const pole = T.poles[s], node = (pole[6] || '').match(/^U\d+/)?.[0] || '', key = [node, pole[3], P.route, P.dir].join('|');
    let row = rows.get(key);
    for (let t = T.patStart[p]; t < T.patStart[p + 1]; t++) {
      if (!row) rows.set(key, row = { key, place: node + '|' + pole[3], code: pole[3], route: P.route, dir: P.dir, heads: new Map(), next: [], runs: false });
      row.heads.set(T.headOf[t], (row.heads.get(T.headOf[t]) || 0) + 1);
      row.runs ||= T.runs(t, day);
    }
  }
  for (const d of next) {
    if (d.at >= 1680) continue;
    const P = T.pats[T.pat[d.t]], pole = T.poles[d.pole], row = rows.get([(pole[6] || '').match(/^U\d+/)?.[0] || '', pole[3], P.route, P.dir].join('|'));
    if (row && row.next.length < 3) { row.next.push(d); shown.push(d); }
  }
  const places = new Map();
  for (const x of rows.values()) places.has(x.place) ? places.get(x.place).push(x) : places.set(x.place, [x]);
  const cmp = (a, b) => a.localeCompare(b, strings.language, { numeric: true });
  const time = d => { const e = liveOf(board, d.t, d.at), m = e && !e.canceled ? Math.trunc(e.delay / 60) : 0; return `<span${e?.canceled ? ' class="gone-row"' : ''}>${hms(d.t, d.i, d.at)}${m ? `<b class="late">${m > 0 ? '+' : '−'}${Math.abs(m)}</b>` : ''}</span>`; };
  $('#list').innerHTML = [...places.values()].sort((a, b) => cmp(a[0].code || '\uffff', b[0].code || '\uffff') || a[0].route - b[0].route).map(l => (l[0].code ? `<h2>${tx('stop.platform', { code: esc(l[0].code) })}</h2>` : places.size > 1 ? `<h2>${tx('stop.noPlatform')}</h2>` : '') +
    l.sort((a, b) => cmp(T.routes[a.route][1], T.routes[b.route][1]) || a.dir - b.dir).map(x => {
      const heads = [...x.heads].sort((a, b) => b[1] - a[1]).map(h => T.heads[h[0]]);
      return `<a class="row line" href="#p-${rid(x.route)}-${x.dir}-${g}">${badge(x.route)}<span class="grow">${esc(heads[0])}${heads[1] ? `<small class="cut">${tx('stop.also', { smery: esc(heads.slice(1, 4).join(', ')) })}</small>` : ''}<span class="soon">${x.next.map(time).join('') || `<i>${x.runs ? tx('stop.endedToday') : tx('stop.notToday')}</i>`}</span>${x.next.some(d => byOrder(d.t)) ? orderNote : ''}${x.next.length ? warn(alertsOf(x.route, day, x.next[0].at, x.next[x.next.length - 1].at)) : ''}</span></a>`;
    }).join('')).join('') || `<p class="empty">${tx('stop.noTrips')}</p>`;
  // the line opens on the day chosen here
  $('#list').onclick = e => { if (e.target.closest('a.line')) view.day = day; };
  return shown;
}

// ---------- Journeys ----------
const S = { from: -1, to: -1, arrive: false, transfers: 4, res: null };
let ready = false;
function setEnd(k, g) { load(); S[k] = g; S.res = null; store.set(k, g < 0 ? null : where(g)); }
function load() { if (ready) return; ready = true; for (const k of ['from', 'to']) { const v = store.get(k); if (v) S[k] = findGroup(v); } S.transfers = store.get('transfers', 4); }
function pageSearch() {
  load();
  const day = S.day ?? today.i, time = S.time ?? now();
  const pick = (k, l) => `<div class="pick"><input class="field" id="${k}" autocomplete="off" placeholder="${l}" aria-label="${l}" value="${S[k] >= 0 ? esc(T.groups[S[k]]) : ''}"><div class="sug" hidden></div></div>`;
  app.innerHTML = head(tx('menu.search'), '', { more: `<div class="od" style="margin-top:12px"><div>${pick('from', tx('search.from'))}${pick('to', tx('search.to'))}</div><button class="back" id="swap" style="margin:0;height:100%" aria-label="${tx('search.swap')}">${ICON.swap}</button></div>` }) + `<main class="wrap">
   <div class="bar"><div class="seg"><button id="dep" aria-pressed="${!S.arrive}">${tx('search.departure')}</button><button id="arr" aria-pressed="${S.arrive}">${tx('search.arrival')}</button></div>${daySelect(day)}<input class="field" type="time" id="time" aria-label="${tx('time.time')}" value="${hhmm(time)}">
   <select class="field" id="tr" aria-label="${tx('search.changes')}">${[[0, tx('search.direct')], [1, tx('search.max1')], [2, tx('search.max2')], [4, tx('search.max4')]].map(([v, l]) => `<option value="${v}"${v === S.transfers ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
   <button class="main" id="go" style="width:100%">${tx('search.go')}</button><div id="res" aria-live="polite"></div></main>`;
  for (const k of ['from', 'to']) {
    const i = $('#' + k), box = i.nextElementSibling;
    const choose = g => { setEnd(k, g); i.value = T.groups[g]; box.hidden = true; if (k === 'from' && S.to < 0) $('#to').focus(); };
    const open = () => {
      const typed = S[k] < 0 && norm(i.value), l = typed ? T.findStops(i.value, 12) : favStops().map(findGroup).filter(g => g >= 0);
      box.hidden = !l.length;
      box.innerHTML = l.map(g => `<button data-g="${g}">${esc(T.groups[g])}<small>${stopSub(g)}</small></button>`).join('');
    };
    i.oninput = () => { S[k] = -1; S.res = null; open(); };
    i.onfocus = () => { i.select(); open(); };
    i.onblur = () => setTimeout(() => { box.hidden = true; if (S[k] < 0 && norm(i.value)) { const g = T.findStops(i.value, 1)[0]; if (g !== undefined) { setEnd(k, g); i.value = T.groups[g]; } } }, 200);
    i.onkeydown = e => { if (e.key === 'Enter') { const g = S[k] >= 0 ? S[k] : T.findStops(i.value, 1)[0]; if (g !== undefined) { choose(g); if (S.from >= 0 && S.to >= 0) { i.blur(); run(); } } } if (e.key === 'Escape') box.hidden = true; };
    box.onpointerdown = e => { if (e.pointerType === 'mouse') e.preventDefault(); };
    box.onclick = e => { const b = e.target.closest('[data-g]'); if (b) choose(+b.dataset.g); };
  }
  $('#swap').onclick = () => { const { from, to } = S; setEnd('from', to); setEnd('to', from); render(); };
  $('#dep').onclick = () => { S.arrive = false; S.res = null; render(); };
  $('#arr').onclick = () => { S.arrive = true; S.res = null; render(); };
  $('#day').onchange = e => { S.day = +e.target.value; S.time ??= time; };
  $('#time').onchange = e => { const [h, m] = e.target.value.split(':').map(Number); S.time = h >= 0 ? h * 60 + m : undefined; };
  $('#tr').onchange = e => { S.transfers = +e.target.value; store.set('transfers', S.transfers); };
  $('#go').onclick = () => run();
  if (S.res) results();
}
async function run() {
  // wait until the blurred field fills in the best match
  await new Promise(r => setTimeout(r, 220));
  const out = $('#res'); if (!out) return;
  if (S.from < 0 || S.to < 0) { out.innerHTML = `<p class="empty">${tx('search.pick')}</p>`; return; }
  if (S.from === S.to) { out.innerHTML = `<p class="empty">${tx('search.same')}</p>`; return; }
  out.innerHTML = `<p class="empty">${tx('search.searching')}</p>`;
  const id = cleanup, pause = () => new Promise(r => setTimeout(r));
  await pause(); await pause();
  S.q = { day: S.day ?? today.i, time: S.time ?? now(), arrive: S.arrive, transfers: S.transfers };
  const list = await T.search({ from: S.from, to: S.to, ...S.q, pause });
  if (id !== cleanup) return;
  S.res = list; S.a = S.arrive ? Math.max(0, list.length - 5) : 0; S.b = S.arrive ? list.length : Math.min(5, list.length);
  results();
}
async function shift(later) {
  // moves the selection; computes more journeys when it runs out
  if (later ? S.b < S.res.length : S.a > 0) { later ? S.b = Math.min(S.res.length, S.b + 5) : S.a = Math.max(0, S.a - 5); return results(); }
  const b = $(later ? '#later' : '#sooner'); b.textContent = tx('search.searching'); b.disabled = true;
  const pause = () => new Promise(r => setTimeout(r)), id = cleanup, old = S.res; await pause(); await pause();
  const lastDep = old[old.length - 1].dep, firstArr = Math.min(...old.map(j => j.arr));
  const more = await T.search({ from: S.from, to: S.to, day: S.q.day, transfers: S.q.transfers, arrive: !later, time: later ? lastDep + 1 : firstArr - 1, pause });
  if (id !== cleanup || S.res !== old) return;
  const key = j => j.legs.map(l => [l.t, l.off, l.bi, l.ai]).join(), have = new Set(old.map(key)), add = more.filter(j => !have.has(key(j)));
  if (!add.length) { b.textContent = tx('search.noMore'); return; }
  if (later) { S.res = [...old, ...add]; S.b = Math.min(S.res.length, S.b + 5); } else { S.res = [...add, ...old]; S.b += add.length; S.a = Math.max(0, add.length - 5); }
  results();
}
function results() {
  const out = $('#res'), list = S.res.slice(S.a, S.b);
  if (!S.res.length) { out.innerHTML = `<p class="empty">${tx('search.notFound')}</p>`; return; }
  const dayOf = m => Math.floor(m / 1440), when = m => dayOf(m) ? ` <small class="soft">${label(S.q.day + dayOf(m))}</small>` : '';
  const leg = (l, i, a) => {
    const P = T.pats[T.pat[l.t]], mid = P.stops.slice(l.bi + 1, l.ai), prev = a[i - 1], w = prev && !l.stay && prev.to !== l.from ? T.walkTime(prev.to, l.from) : 0;
    const g = prev && !l.stay ? T.guarantee(prev, l) : 0;
    return `<p class="walk late" data-miss="${i}" hidden>${tx('search.atRisk')}</p>${g ? `<p class="walk ok">${tx('search.guaranteed', { m: g })}</p>` : ''}${w ? `<p class="walk">${tx('search.walk', { place: gname(l.from) === gname(prev.to) ? tx('search.otherPlatform') : esc(gname(l.from)), m: w })}</p>` : l.stay ? `<p class="walk">${tx('search.staySeated')}</p>` : ''}<div class="leg"><a class="row" href="#t-${l.t}-${S.q.day + l.off / 1440}-${l.bi}">${badge(l.route)}<span class="grow">${tx('trip.to', { to: esc(T.heads[T.headOf[l.t]]) })}${T.names[T.nameOf[l.t]] ? `<small>${esc(T.names[T.nameOf[l.t]])}</small>` : ''}</span></a>
      <div class="pt"><b>${hms(l.t, l.bi, l.dep)}</b><span>${esc(gname(l.from))}</span><small class="soft">${platform(l.from)}</small></div><div data-alert="${l.route},${l.dep},${l.arr}"></div><div class="pt" data-live="${l.t},${l.dep}" hidden><span></span><span></span></div>${mid.length ? `<div class="pt soft"><span></span><span>${tx('count.stops', { n: mid.length })}</span></div>` : ''}<div class="pt"><b>${hms(l.t, l.ai, l.arr, true)}</b><span>${esc(gname(l.to))}</span><small class="soft">${platform(l.to)}</small></div>${byOrder(l.t) ? ORDER : ''}${isMetro(l.route) ? boardWhere(l, a[i + 1]) : ''}</div>`;
  };
  const live = S.q.day === today.real;
  out.innerHTML = `${live ? '<div class="live" id="live" hidden></div>' : ''}<button class="link" id="sooner" style="margin-top:8px">${tx('search.earlier')}</button>` + list.map((j, n) => `<details class="trip"${list.length === 1 ? ' open' : ''}><summary><strong>${hm(j.dep)} – ${hm(j.arr)}${when(j.dep)}</strong><span class="soft">${tx('search.summary', { duration: lasting(j.arr - j.dep), changes: j.changes ? tx('count.changes', { n: j.changes }) : tx('search.noChange') })}</span><span class="until" data-dep="${j.dep}"${j.walkIn ? ' data-walk' : ''}></span><span class="chain">${j.walkIn ? `<span class="soft">${tx('search.walkMinutes', { m: j.walkIn })}</span>` : ''}${j.legs.map(l => badge(l.route)).join('')}${j.walkOut ? `<span class="soft">${tx('search.walkMinutes', { m: j.walkOut })}</span>` : ''}<span class="sum"></span><span class="warn news"></span>${j.legs.some(l => byOrder(l.t)) ? `<span class="warn">${tx('onDemand.short')}</span>` : ''}</span></summary>
     ${j.walkIn ? `<p class="walk">${tx('search.walkToStop', { stop: esc(gname(j.legs[0].from)), m: j.walkIn })}</p>` : ''}${j.legs.map(leg).join('')}${j.walkOut ? `<p class="walk">${tx('search.walkToEnd', { m: j.walkOut })}</p>` : ''}</details>`).join('') + `<button class="link" id="later">${tx('search.later')}</button><p class="soft" style="margin:8px 0 24px">${tx('search.note')}${config.walking ? ' ' + tx('search.walkNote') : ''}</p>`;
  $('#sooner').onclick = () => shift(false); $('#later').onclick = () => shift(true);
  countdown();
  markAlerts();
  if (live) liveLine(() => liveResults(list));
}
// time left to departure; more than 12 hours ahead it would say nothing
function countdown() {
  if (!T || !S.q) return;
  const d = new Date(), day = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - date(0)) / 864e5);
  app.querySelectorAll('[data-dep]').forEach(e => {
    const m = (S.q.day - day) * 1440 + +e.dataset.dep - now(), what = 'walk' in e.dataset ? 'search.leave' : 'search.departure';
    e.textContent = m >= 720 || m <= -60 ? '' : m > 0 ? tx(what + 'In', { duration: lasting(m) }) : m ? tx(what + 'Ago', { m: -m }) : tx(what + 'Now');
    e.classList.toggle('gone', m < 0);
  });
}
setInterval(countdown, 5000);
function markAlerts() {
  app.querySelectorAll('details.trip').forEach(el => {
    let n = 0;
    el.querySelectorAll('[data-alert]').forEach(x => { const [r, a, b] = x.dataset.alert.split(',').map(Number), l = alertsOf(r, S.q.day, a, b); n += l.length; x.innerHTML = alertBox(l); });
    $('.news', el).textContent = n ? tx('alerts.onRoute') : '';
  });
}
async function liveResults(list) {
  loadAlerts().then(markAlerts).catch(() => {});
  const id = cleanup, t0 = now(), legs = list.flatMap(j => j.legs).filter(l => l.dep > t0 - 30 && l.dep < t0 + 350);
  const poles = pidPoles(legs.map(l => l.from));
  if (!poles.length) return tx('delay.noneSearch');
  const m = boardMap(await api(`public/departureboards?${boardQuery(poles.map(p => [p]))}&limit=30&minutesBefore=5&minutesAfter=${Math.max(10, Math.min(360, Math.max(...legs.map(l => l.dep)) - t0 + 5))}`), S.q.day);
  if (id !== cleanup) return '';
  let any = false;
  app.querySelectorAll('details.trip').forEach((el, n) => {
    const j = list[n]; if (!j) return;
    const e = j.legs.map(l => liveOf(m, l.t, l.dep)), sum = [];
    j.legs.forEach((l, i) => {
      const box = el.querySelectorAll('[data-live]')[i], x = e[i], known = x && (x.canceled || x.delay != null);
      box.hidden = !known;
      if (known) { any = true; box.children[1].innerHTML = x.canceled ? `<span class="late">${tx('delay.cancelled')}</span>` : late(x.delay) + (regOf(l.t, x) ? `, ${tx('delay.vehicle', { number: esc(regOf(l.t, x)) })}` : ''); }
      if (known && !sum.length) sum.push(x.canceled ? `<span class="late">${tx('delay.cancelled')}</span>` : late(x.delay));
      const p = j.legs[i - 1], y = e[i - 1], miss = !!p && !l.stay && y?.delay > 0 && p.arr + y.delay / 60 + (T.guarantee(p, l) || p.to === l.from ? 0 : T.walkTime(p.to, l.from)) > l.dep + Math.max(T.guarantee(p, l), (x?.delay || 0) / 60);
      const w = el.querySelector(`[data-miss="${i}"]`); w.hidden = !miss;
      if (miss) sum.push(`<span class="late">${tx('delay.changeAtRisk')}</span>`);
    });
    $('.sum', el).innerHTML = [...new Set(sum)].join(', ');
  });
  return any ? tx('delay.shown') : tx('delay.noneYet');
}

// ---------- Settings ----------
function pageSettings() {
  const key = setting.key, radios = (name, val, opts) => opts.map(([v, l]) => `<label class="opt"><input type="radio" name="${name}" id="${name}-${v}" value="${v}"${v === val ? ' checked' : ''}><span>${l}</span></label>`).join('');
  const link = { wifi: tx('settings.onWifi'), cellular: tx('settings.onMobile'), unknown: tx('settings.unknown') }[net()];
  app.innerHTML = head(tx('menu.settings')) + `<main class="wrap">
   ${config.apps.length > 1 ? `<fieldset><legend><h2>${tx('settings.timetables')}</h2></legend>${radios('app', config.app, config.apps.map(a => [a.app, esc(a.name)]))}</fieldset><p id="appmsg" role="status"></p>` : ''}
   <fieldset><legend><h2>${tx('settings.start')}</h2></legend>${radios('start', setting.start, [['lines', tx('menu.lines')], ['search', tx('menu.search')], ['stops', tx('menu.stops')], ['last', tx('settings.last')]])}</fieldset>
   <h2><label for="reserve">${tx('settings.reserve')}</label></h2>
   <select class="field" id="reserve">${[1, 2, 3, 4, 5, 6, 8, 10].map(n => `<option value="${n}"${n === setting.reserve ? ' selected' : ''}>${tx('time.minutes', { m: n })}</option>`).join('')}</select>
   <h2>${tx('settings.update')}</h2>
   <p class="soft" style="margin:10px 0">${tx('settings.validity', { from: label(0), to: label(T.days - 1) })}</p>
   <button class="plain" id="check">${tx('settings.check')}</button> <span class="soft" id="checked" role="status"></span>
   ${config.golemio ? `<fieldset><legend><h2>${tx('settings.live')}</h2></legend>${radios('live', setting.live, [['wifi', tx('settings.wifi')], ['always', tx('settings.always')], ['off', tx('settings.off')]])}</fieldset>
   <p class="soft" style="margin:10px 0">${link}</p>
   <h2><label for="key">${tx('settings.key')}</label></h2>
   ${key ? `<p>${tx(key.length > 12 ? 'settings.savedEnd' : 'settings.saved', { end: esc(key.slice(-4)) })}</p><div class="bar"><button class="plain" id="test">${tx('settings.test')}</button><button class="plain" id="forget">${tx('settings.forget')}</button></div>`
     : `<input class="field" id="key" type="password" autocomplete="off" spellcheck="false" placeholder="${tx('settings.paste')}"><div class="bar"><button class="main" id="save">${tx('settings.save')}</button></div>`}
   <p id="keymsg" role="status"></p>
   <p class="soft" style="margin:10px 0 24px">${tx('settings.noKey', { link: '<a class="link" href="https://api.golemio.cz/api-keys/" rel="noopener" target="_blank">api.golemio.cz/api-keys</a>' })}</p>` : ''}
   <p class="soft" style="margin:24px 0">${tx('settings.version', { name: esc(config.name), version: esc(config.version) })}</p></main>`;
  for (const n of ['start', 'live']) app.querySelectorAll(`[name=${n}]`).forEach(x => x.onchange = () => store.set(n, x.value));
  app.querySelectorAll('[name=app]').forEach(x => x.onchange = async () => {
    const to = config.apps.find(a => a.app === x.value), stored = await caches.has(to.id + '-data').catch(() => false);
    if (navigator.onLine || stored) return location.replace(`../${to.app}/`);
    $('#appmsg').textContent = tx('settings.firstOnline'); $(`#app-${config.app}`).checked = true;
  });
  $('#reserve').onchange = e => store.set('reserve', +e.target.value);
  $('#check').onclick = async () => { $('#checked').textContent = tx('settings.checking'); const m = await update(), c = $('#checked'); if (c) c.textContent = m; };
  const test = async k => {
    const say = (t, c) => { const m = $('#keymsg'); if (m) { m.textContent = t; m.className = c; } };
    say(tx('settings.testing'), '');
    try { const r = await api('public/departureboards?' + boardQuery([['U1040Z101P', 'U1040Z102P']]) + '&limit=5', k); say(tx(r?.flat().length ? 'settings.valid' : 'settings.validEmpty'), 'ok'); }
    catch (e) { say(e.final ? tx('golemio.rejectedNew') : e.message, 'late'); }
  };
  if (key) { $('#test').onclick = () => test(key); $('#forget').onclick = () => { store.set('key', ''); render(); }; }
  else if ($('#save')) $('#save').onclick = () => { const k = $('#key').value.trim(); if (!k) return; store.set('key', k); render(); if (setting.key === k) test(k); else $('#keymsg').textContent = tx('settings.notSaved'); };
}

boot();
if ('serviceWorker' in navigator) {
  const had = navigator.serviceWorker.controller?.scriptURL === new URL('sw.js', location).href;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) note(tx('data.newApp'), tx('button.use'), () => location.reload()); });
  navigator.serviceWorker.register('sw.js').catch(() => {});
  navigator.serviceWorker.register('../sw.js', { scope: '../' }).catch(() => {});   // the opening page
}
