import { Timetable, norm } from './engine.js';

const $ = (s, r = document) => r.querySelector(s), app = $('#app');
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('linkar.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('linkar.' + k, JSON.stringify(v)); } catch {} },
};
const hm = m => { m = (m + 2880) % 1440; return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
const hhmm = m => hm(m).padStart(5, '0');
const count = (n, one, few, many) => `${n} ${n === 1 ? one : n > 1 && n < 5 ? few : many}`;
const plural = n => count(n, 'přestup', 'přestupy', 'přestupů');
const lasting = m => m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
const ICON = {
  back: '<svg width="24" height="24" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  star: '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M12 3.500l2.600 5.400 5.900.8-4.300 4.100 1 5.900-5.200-2.800-5.200 2.800 1-5.900L3.500 9.700l5.900-.8z"/></svg>',
  swap: '<svg width="24" height="24" viewBox="0 0 24 24"><path d="M8 4v16M4 8l4-4 4 4M16 20V4M12 16l4 4 4-4"/></svg>',
};
let T, today, view = {}, cleanup = 0;

// ---------- data: uložená v telefonu, novější se stáhnou na pozadí ----------
async function box() { try { return await caches.open('linkar-data'); } catch { return null; } }
async function download() {
  const r = await fetch('data.json', { cache: 'no-cache' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const text = await r.text(), data = JSON.parse(text), c = await box();
  try { await c?.put('data.json', new Response(text)); } catch {}
  return data;
}
async function boot() {
  let data;
  try { data = await (await (await box())?.match('data.json'))?.json(); } catch {}
  const cached = !!data;
  try { data ||= await download(); } catch {
    $('#load').textContent = 'Jízdní řády se nepodařilo stáhnout. Zkontrolujte připojení a otevřete aplikaci znovu.'; return;
  }
  T = new Timetable(data);
  setToday();
  addEventListener('hashchange', render);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { const old = today; setToday(); if (old !== today) { view = {}; render(); } } });
  render();
  if (today.age > 0) note(`Data platila do ${label(T.days - 1)} Připojte se k internetu, stáhnou se nová.`);
  if (cached) update();
}
async function update() {
  try {
    const v = (await (await fetch('version.json', { cache: 'no-store' })).json()).version;
    if (v <= T.version) return;
    const get = async () => {
      note('Stahuji nové jízdní řády…');
      try { await download(); note('Nové jízdní řády jsou připravené.', 'Použít', () => location.reload()); }
      catch { note('Stažení se nepovedlo.', 'Zkusit znovu', get); }
    };
    if (navigator.connection?.type === 'cellular') note('Jsou k dispozici nové jízdní řády (asi 1 MB).', 'Stáhnout', get); else get();
  } catch {}
}
function note(text, action, fn) {
  const n = $('#note'); n.hidden = false;
  n.innerHTML = `<div class="wrap"><span>${esc(text)}</span><button>${esc(action || 'Zavřít')}</button></div>`;
  $('button', n).onclick = fn || (() => n.hidden = true);
}

// ---------- dny a čas ----------
const date = i => { const [y, m, d] = T.from.split('-').map(Number); return new Date(y, m - 1, d + i); };
const now = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
function setToday() {
  const d = new Date(), i = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - date(0)) / 864e5);
  const v = Math.max(0, Math.min(T.days - 1, i));
  if (!today || today.i !== v || today.real !== i) today = { i: v, real: i, age: i - T.days + 1 };
}
const isNow = d => today.real === d;
const label = i => { const d = date(i); return `${['ne', 'po', 'út', 'st', 'čt', 'pá', 'so'][d.getDay()]} ${d.getDate()}. ${d.getMonth() + 1}.`; };
const daySelect = d => `<select class="field" id="day" aria-label="Den">${Array.from({ length: T.days }, (_, i) =>
  `<option value="${i}"${i === d ? ' selected' : ''}>${i === today.real ? 'dnes, ' : i === today.real + 1 ? 'zítra, ' : ''}${label(i)}</option>`).join('')}</select>`;

// ---------- společné kousky ----------
const color = r => { const x = T.routes[r]; return /^[0-9A-F]{6}$/i.test(x[4]) ? `background:#${x[4]};color:#${/^[0-9A-F]{6}$/i.test(x[5]) ? x[5] : 'FFFFFF'}` : 'background:#555;color:#fff'; };
const badge = r => `<span class="badge" style="${color(r)}">${esc(T.routes[r][1])}</span>`;
const gname = p => T.groups[T.poles[p][0]];
const platform = p => T.poles[p][3] ? `stan. ${esc(T.poles[p][3])}` : '';
const head = (title, sub = '', opt = {}) => `<header${opt.style ? ` style="${opt.style}"` : ''}><div class="wrap">
  <div class="top">${opt.back ? `<button class="back" id="back" aria-label="Zpět">${ICON.back}</button>` : ''}${opt.big || ''}<div><h1${opt.big ? ' style="font-size:19px;line-height:1.2"' : ''}>${title}</h1>${sub ? `<p>${sub}</p>` : ''}</div>
  ${opt.star !== undefined ? `<button class="star" id="star" aria-label="Oblíbené" aria-pressed="${opt.star}">${ICON.star}</button>` : ''}</div>${opt.more || ''}</div></header>`;
const go = h => location.hash = h;
const lines = g => T.linesOf[g].map(r => T.routes[r][1]);
const stopSub = g => { const l = lines(g); return esc(l.slice(0, 12).join(', ') + (l.length > 12 ? '…' : '')); };

// oblíbené zastávky se ukládají jménem a polohou, čísla se mezi verzemi dat mění
const favLines = () => store.get('lines', []), favStops = () => store.get('stops', []);
const where = g => { const p = T.poles[T.polesOf[g][0]]; return [T.groups[g], p[1], p[2]]; };
function findGroup([name, y, x]) {
  let best = -1, bd = 1e12;
  T.groups.forEach((n, g) => { if (n === name) for (const p of T.polesOf[g]) { const d = (T.poles[p][1] - y) ** 2 + (T.poles[p][2] - x) ** 2; if (d < bd) { bd = d; best = g; } } });
  return best;
}
const favIndex = g => favStops().findIndex(f => findGroup(f) === g);

// ---------- směrování ----------
const scrolls = new Map(); let shown = null;
function render() {
  const h = location.hash.slice(1) || store.get('tab', 'linky'), [kind, ...a] = h.split('-');
  if (shown !== null) scrolls.set(shown, scrollY);
  shown = h; cleanup++;
  const tab = { linky: 'linky', l: 'linky', p: 'linky', spojeni: 'spojeni', zastavky: 'zastavky', z: 'zastavky' }[kind];
  if (['linky', 'spojeni', 'zastavky'].includes(kind)) store.set('tab', kind);
  document.querySelectorAll('nav a').forEach(x => x.hash === '#' + (tab || store.get('tab', 'linky')) ? x.setAttribute('aria-current', 'page') : x.removeAttribute('aria-current'));
  const byId = id => T.routes.findIndex(r => r[0] === id);
  const pages = {
    linky: pageLines, spojeni: pageSearch, zastavky: pageStops,
    l: () => byId(a[0]) >= 0 && pageLine(byId(a[0]), +a[1] || 0),
    p: () => byId(a[0]) >= 0 && T.groups[a[2]] && pagePoster(byId(a[0]), +a[1], +a[2]),
    z: () => T.groups[a[0]] && pageStop(+a[0]),
    t: () => T.start[a[0]] !== undefined && pageTrip(+a[0], +a[1], +a[2] || 0),
  };
  if (!pages[kind] || pages[kind]() === false) { location.replace('#linky'); return; }
  const b = $('#back'); if (b) b.onclick = () => history.length > 1 ? history.back() : go('linky');
  scrollTo(0, scrolls.get(h) || 0);
}

// ---------- Linky ----------
const KINDS = [['Metro', r => r[3] === 1], ['Tramvaje', r => r[3] === 0 && !(r[6] & 1)], ['Autobusy v Praze', r => r[3] === 3 && !(r[6] & 7)], ['Trolejbusy', r => r[3] === 11],
  ['Noční linky', r => (r[6] & 1) && !(r[6] & 4)], ['Vlaky', r => r[3] === 2], ['Přívozy a lanovka', r => r[3] === 4 || r[3] === 7], ['Regionální autobusy', r => r[3] === 3 && (r[6] & 7) === 2], ['Náhradní doprava', r => r[6] & 4]];
const lineRow = r => `<a class="row" href="#l-${T.routes[r][0]}-0">${badge(r)}<span class="grow">${esc(T.routes[r][2])}</span></a>`;
function pageLines() {
  app.innerHTML = head('Jízdní řády linek', '', { more: `<input class="field" id="q" type="search" style="margin-top:12px" placeholder="Číslo linky nebo zastávka na trase" aria-label="Hledat linku" value="${esc(view.lq || '')}">` }) + '<main class="wrap" id="out"></main>';
  const draw = () => {
    const q = norm(view.lq || '');
    if (q) {
      const s = q.replace(/ /g, ''), hit = [];
      T.routes.forEach((r, i) => { const n = norm(r[1]).replace(/ /g, ''); const k = n === s ? 0 : n.startsWith(s) ? 1 : q.length > 1 && (' ' + norm(r[2])).includes(' ' + q) ? 2 : -1; if (k >= 0) hit.push([k, i]); });
      hit.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      $('#out').innerHTML = hit.slice(0, 80).map(x => lineRow(x[1])).join('') || '<p class="empty">Taková linka v datech PID není.</p>';
      return;
    }
    const fav = favLines().map(id => T.routes.findIndex(r => r[0] === id)).filter(i => i >= 0), left = new Set(T.routes.keys());
    $('#out').innerHTML = (fav.length ? `<h2>Oblíbené</h2>${fav.map(lineRow).join('')}` : '') + KINDS.map(([t, f]) => {
      const l = [...left].filter(i => f(T.routes[i])); l.forEach(i => left.delete(i));
      l.sort((a, b) => T.routes[a][1].localeCompare(T.routes[b][1], 'cs', { numeric: true }));
      return l.length ? `<h2>${t}</h2><div class="grid">${l.map(i => `<a class="badge" style="${color(i)}" href="#l-${T.routes[i][0]}-0" title="${esc(T.routes[i][2])}">${esc(T.routes[i][1])}</a>`).join('')}</div>` : '';
    }).join('') + `<p class="soft" style="margin:24px 0">Data: Pražská integrovaná doprava (ROPID), CC BY 4.0, upraveno. Platí ${label(0)} až ${label(T.days - 1)} Bez výluk vyhlášených později a bez zpoždění.</p>`;
  };
  $('#q').oninput = e => { view.lq = e.target.value; draw(); };
  draw();
}

// ---------- Řád linky ----------
function pageLine(r, dir) {
  const R = T.routes[r], dirs = T.directions(r), day = view.day ?? today.i;
  if (dirs.length && !dirs.some(d => d.dir === dir)) dir = dirs[0].dir;
  const { rows, cols, hidden } = T.lineTable(r, dir, day, view.extra);
  const train = R[3] === 2, t0 = now(), fav = favLines().includes(R[0]);
  const last = c => Math.max(...c.cells), begin = c => c.cells.find(x => x >= 0);
  const next = isNow(day) ? cols.findIndex(c => begin(c) >= t0) : -1;
  app.innerHTML = head(esc(R[2]), '', { back: 1, star: fav, style: color(r), big: `<span class="big">${esc(R[1])}</span>` }) + `<main>
   <div class="wrap"><div class="bar"><div class="seg" style="flex-basis:100%">${dirs.map(d => `<button data-dir="${d.dir}" aria-pressed="${d.dir === dir}">${esc(d.head)}</button>`).join('')}</div>
   ${daySelect(day)}${hidden || view.extra ? `<button class="plain" id="extra" aria-pressed="${!!view.extra}">${view.extra ? 'Skrýt' : 'Ukázat'} výjezdy a zátahy</button>` : ''}</div>
   ${cols.length ? `<p class="soft" style="margin-bottom:8px">${count(cols.length, 'spoj', 'spoje', 'spojů')}. Klepněte na sloupec pro detail spoje, na zastávku pro její odjezdy.</p>` : '<p class="empty">V tento den linka tímto směrem nejede.</p>'}</div>
   ${cols.length ? `<div class="tt" tabindex="0" aria-label="Celý jízdní řád linky"><div><div class="names">${train ? '<span class="soft">Číslo vlaku</span>' : ''}${rows.map(x => `<button data-g="${x.group}">${esc(T.groups[x.group])}${x.req ? ' ×' : ''}</button>`).join('')}</div>${cols.map((c, i) => {
     let a = c.cells.findIndex(x => x >= 0), b = c.cells.length - 1; while (c.cells[b] < 0) b--;
     const txt = c.cells.map((x, k) => x >= 0 ? hm(x) : k > a && k < b ? '|' : ' ').join('\n');
     return `<div class="col${next === i ? ' next' : isNow(day) && last(c) < t0 ? ' gone' : ''}" data-t="${c.t}">${train ? esc(T.names[T.nameOf[c.t]].replace(/^\D+/, '') || ' ') + '\n' : ''}${txt}</div>`;
   }).join('')}</div></div>
   ${rows.some(x => x.req) ? '<p class="wrap soft" style="margin-top:8px">× zastávka na znamení, | spoj zastávkou projíždí</p>' : ''}` : ''}</main>`;
  const tt = $('.tt');
  if (tt) {
    const key = [R[0], dir, day, !!view.extra].join(), n = $('.col.next', tt);
    tt.scrollLeft = view.ttKey === key ? view.ttX : n ? n.offsetLeft - $('.names', tt).offsetWidth - 52 : 0;
    view.ttKey = key; view.ttX = tt.scrollLeft;
    tt.onscroll = () => view.ttX = tt.scrollLeft;
    tt.onclick = e => {
      const g = e.target.closest('[data-g]'), c = e.target.closest('[data-t]');
      if (g) go(`p-${R[0]}-${dir}-${g.dataset.g}`); else if (c) go(`t-${c.dataset.t}-${day}`);
    };
  }
  document.querySelectorAll('[data-dir]').forEach(b => b.onclick = () => location.replace(`#l-${R[0]}-${b.dataset.dir}`));
  $('#day').onchange = e => { view.day = +e.target.value; render(); };
  const x = $('#extra'); if (x) x.onclick = () => { view.extra = !view.extra; render(); };
  $('#star').onclick = () => { const f = favLines(); store.set('lines', fav ? f.filter(i => i !== R[0]) : [...f, R[0]]); render(); };
}

// ---------- Zastávkový řád linky (hodiny a minuty) ----------
function pagePoster(r, dir, g) {
  const R = T.routes[r], day = view.day ?? today.i;
  const all = [];
  for (const s of T.polesOf[g]) for (const [p, i] of T.at[s]) {
    const P = T.pats[p]; if (P.route !== r || P.dir !== dir || i === P.stops.length - 1 || P.up[i] === 1) continue;
    for (let t = T.patStart[p]; t < T.patStart[p + 1]; t++) if (T.runs(t, day) && (view.extra || !(T.flag[t] & 2))) all.push({ at: T.depAt(t, i), t, i, pole: s });
  }
  all.sort((a, b) => a.at - b.at);
  const heads = new Map(); all.forEach(d => heads.set(T.headOf[d.t], (heads.get(T.headOf[d.t]) || 0) + 1));
  const order = [...heads].sort((a, b) => b[1] - a[1]).map(x => x[0]), mark = h => order.indexOf(h) > 0 ? String.fromCharCode(96 + Math.min(order.indexOf(h), 26)) : '';
  const hours = new Map(); all.forEach(d => { const h = Math.floor(d.at / 60); hours.has(h) ? hours.get(h).push(d) : hours.set(h, [d]); });
  const t0 = now(), next = isNow(day) ? all.find(d => d.at >= t0) : null, pl = [...new Set(all.map(d => platform(d.pole)).filter(Boolean))].join(', ');
  app.innerHTML = head(esc(T.groups[g]), order.length ? `směr ${esc(T.heads[order[0]])}${pl ? ', ' + pl : ''}` : '', { back: 1, style: color(r), big: `<span class="big">${esc(R[1])}</span>` }) + `<main class="wrap"><div class="bar">${daySelect(day)}<a class="plain" style="display:grid;place-items:center" href="#z-${g}">Všechny odjezdy</a></div>
   ${all.length ? `<table class="hours"><tbody>${[...hours].map(([h, l]) => `<tr><th scope="row">${h % 24}</th><td>${l.map(d => `<button data-t="${d.t}" data-i="${d.i}" class="${d === next ? 'next' : isNow(day) && d.at < t0 ? 'gone' : ''}">${String(d.at % 60).padStart(2, '0')}${mark(T.headOf[d.t]) ? `<sup>${mark(T.headOf[d.t])}</sup>` : ''}</button>`).join('')}</td></tr>`).join('')}</tbody></table>
   <p class="soft" style="margin:12px 0">${order.slice(1).map(h => `${mark(h)} jede do: ${esc(T.heads[h])}`).join('<br>')}</p>` : '<p class="empty">V tento den odtud linka tímto směrem neodjíždí.</p>'}</main>`;
  if (!scrolls.has(shown)) { const x = $('.hours .next'); if (x) scrolls.set(shown, Math.max(0, x.getBoundingClientRect().top + scrollY - innerHeight / 2)); }
  $('#day').onchange = e => { view.day = +e.target.value; render(); };
  app.querySelectorAll('[data-t]').forEach(b => b.onclick = () => go(`t-${b.dataset.t}-${day}-${b.dataset.i}`));
}

// ---------- Detail spoje ----------
function pageTrip(t, day, from) {
  const P = T.pats[T.pat[t]], R = T.routes[P.route], n = P.stops.length - 1, name = T.names[T.nameOf[t]];
  const runs = Array.from({ length: T.days }, (_, i) => i).filter(i => T.runs(t, i)), cont = (T.next.get(t) || []).filter(u => T.runs(u, day));
  app.innerHTML = head(`směr ${esc(T.heads[T.headOf[t]])}`, `${name ? esc(name) + ', ' : ''}${T.runs(t, day) ? label(day) : ''}`, { back: 1, style: color(P.route), big: `<span class="big">${esc(R[1])}</span>` }) + `<main class="wrap" style="--c:#${/^[0-9A-F]{6}$/i.test(R[4]) ? R[4] : '555555'}">
   <ol class="stops">${P.stops.map((s, i) => `<li><a href="#z-${T.poles[s][0]}" class="${i < from ? 'off' : ''}"><span class="time" style="font-size:18px">${hm(i === n ? T.arrAt(t, i) : T.depAt(t, i))}</span><i></i><span>${esc(gname(s))}${P.up[i] === 3 || P.off[i] === 3 ? ' ×' : ''}${P.up[i] === 1 && i < n ? ' <small class="soft">jen výstup</small>' : P.off[i] === 1 && i ? ' <small class="soft">jen nástup</small>' : ''}</span><small class="soft">${[platform(s), T.poles[s][4] && T.poles[s][4] !== '-' ? 'p. ' + esc(T.poles[s][4]) : ''].filter(Boolean).join(', ')}</small></a></li>`).join('')}</ol>
   ${cont.map(u => `<a class="row" href="#t-${u}-${day}">${badge(T.pats[T.pat[u]].route)}<span class="grow">Pokračuje bez přestupu, směr ${esc(T.heads[T.headOf[u]])}</span></a>`).join('')}
   <a class="row link" href="#l-${R[0]}-${P.dir}">Celý řád linky ${esc(R[1])}</a>
   <p class="soft" style="margin:12px 0">${T.flag[t] & 1 ? 'Bezbariérově přístupný spoj.' : 'Spoj není označený jako bezbariérový.'}${T.agencyOf[t] >= 0 ? ` Dopravce: ${esc(T.agencies[T.agencyOf[t]])}.` : ''}<br>Jede: ${runs.map(label).join(', ')}<br>× zastávka na znamení, p. = tarifní pásmo</p></main>`;
}

// ---------- Zastávky ----------
const stopRow = g => `<a class="row" href="#z-${g}"><span class="grow"><b>${esc(T.groups[g])}</b><small>${stopSub(g)}</small></span></a>`;
function pageStops() {
  app.innerHTML = head('Odjezdy ze zastávek', '', { more: `<input class="field" id="q" type="search" style="margin-top:12px" placeholder="Název zastávky" aria-label="Hledat zastávku" value="${esc(view.sq || '')}">` }) + '<main class="wrap" id="out"></main>';
  const draw = () => {
    const hits = T.findStops(view.sq || '', 40), fav = favStops().map(findGroup).filter(g => g >= 0);
    $('#out').innerHTML = norm(view.sq || '') ? hits.map(stopRow).join('') || '<p class="empty">Takovou zastávku v datech PID nemám.</p>'
      : fav.length ? `<h2>Oblíbené</h2>${fav.map(stopRow).join('')}` : '<p class="empty">Stačí začátky slov, háčky psát nemusíte: „nam mir“ najde Náměstí Míru. Hvězdičkou si zastávku uložíte sem.</p>';
  };
  $('#q').oninput = e => { view.sq = e.target.value; draw(); };
  draw();
}
function pageStop(g) {
  if (view.g !== g) Object.assign(view, { g, line: -1, more: 40, from: undefined, sday: undefined });
  const day = view.sday ?? today.i, from = view.from ?? (isNow(day) ? now() : 0), fav = favIndex(g);
  const list = T.departures(g, day, from, view.more, view.line), ls = T.linesOf[g];
  app.innerHTML = head(esc(T.groups[g]), '', { back: 1, star: fav >= 0 }) + `<main class="wrap"><div class="bar">${daySelect(day)}<input class="field" type="time" id="time" aria-label="Od kolika hodin" value="${hhmm(from)}">
    <select class="field" id="line" aria-label="Linka"><option value="-1">Všechny linky</option>${ls.map(r => `<option value="${r}"${r === view.line ? ' selected' : ''}>${esc(T.routes[r][1])}</option>`).join('')}</select></div>
    <div class="bar"><button class="plain" id="f">Jet odsud</button><button class="plain" id="t">Jet sem</button></div>
    ${list.map(d => { const P = T.pats[T.pat[d.t]]; return `<a class="row" href="#t-${d.t}-${d.day}-${d.i}"><span class="time">${hm(d.at)}</span>${badge(P.route)}<span class="grow">${esc(T.heads[T.headOf[d.t]])}${d.at >= 1440 ? `<small>${label(day + 1)}</small>` : ''}</span><small>${platform(d.pole)}</small></a>`; }).join('') || '<p class="empty">Od zadané doby už odtud nic nejede.</p>'}
    ${list.length === view.more ? '<button class="link" id="more">Další odjezdy</button>' : ''}</main>`;
  $('#day').onchange = e => { view.sday = +e.target.value; view.more = 40; render(); };
  $('#time').onchange = e => { const [h, m] = e.target.value.split(':').map(Number); view.from = h >= 0 ? h * 60 + m : undefined; view.more = 40; render(); };
  $('#line').onchange = e => { view.line = +e.target.value; view.more = 40; render(); };
  $('#f').onclick = () => { setEnd('from', g); go('spojeni'); };
  $('#t').onclick = () => { setEnd('to', g); go('spojeni'); };
  const m = $('#more'); if (m) m.onclick = () => { view.more += 40; render(); };
  $('#star').onclick = () => { const f = favStops(); fav >= 0 ? f.splice(fav, 1) : f.push(where(g)); store.set('stops', f); render(); };
}

// ---------- Spojení ----------
const S = { from: -1, to: -1, arrive: false, transfers: 4, res: null };
let ready = false;
function setEnd(k, g) { load(); S[k] = g; S.res = null; store.set(k, g < 0 ? null : where(g)); }
function load() { if (ready) return; ready = true; for (const k of ['from', 'to']) { const v = store.get(k); if (v) S[k] = findGroup(v); } S.transfers = store.get('transfers', 4); }
function pageSearch() {
  load();
  const day = S.day ?? today.i, time = S.time ?? now();
  const pick = (k, l) => `<div class="pick"><input class="field" id="${k}" autocomplete="off" placeholder="${l}" aria-label="${l}" value="${S[k] >= 0 ? esc(T.groups[S[k]]) : ''}"><div class="sug" hidden></div></div>`;
  app.innerHTML = head('Spojení', '', { more: `<div class="od" style="margin-top:12px"><div>${pick('from', 'Odkud')}${pick('to', 'Kam')}</div><button class="back" id="swap" style="margin:0;height:100%" aria-label="Prohodit odkud a kam">${ICON.swap}</button></div>` }) + `<main class="wrap">
   <div class="bar"><div class="seg"><button id="dep" aria-pressed="${!S.arrive}">Odjezd</button><button id="arr" aria-pressed="${S.arrive}">Příjezd</button></div>${daySelect(day)}<input class="field" type="time" id="time" aria-label="Čas" value="${hhmm(time)}">
   <select class="field" id="tr" aria-label="Přestupy">${[[0, 'Jen přímá spojení'], [1, 'Nejvýš 1 přestup'], [2, 'Nejvýš 2 přestupy'], [4, 'Nejvýš 4 přestupy']].map(([v, l]) => `<option value="${v}"${v === S.transfers ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
   <button class="main" id="go" style="width:100%">Vyhledat</button><div id="res" aria-live="polite"></div></main>`;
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
  // počká, až políčko po ztrátě fokusu dosadí nejlepší shodu
  await new Promise(r => setTimeout(r, 220));
  const out = $('#res'); if (!out) return;
  if (S.from < 0 || S.to < 0) { out.innerHTML = '<p class="empty">Vyberte z nabídky zastávku odkud i kam.</p>'; return; }
  if (S.from === S.to) { out.innerHTML = '<p class="empty">Odkud a kam je stejná zastávka.</p>'; return; }
  out.innerHTML = '<p class="empty">Hledám…</p>';
  const id = cleanup, pause = () => new Promise(r => setTimeout(r));
  await pause(); await pause();
  S.q = { day: S.day ?? today.i, time: S.time ?? now(), arrive: S.arrive, transfers: S.transfers };
  const list = await T.search({ from: S.from, to: S.to, ...S.q, pause });
  if (id !== cleanup) return;
  S.res = list; S.a = S.arrive ? Math.max(0, list.length - 5) : 0; S.b = S.arrive ? list.length : Math.min(5, list.length);
  results();
}
async function shift(later) {
  // posune výběr; když dojdou spočítaná spojení, dopočítá další
  if (later ? S.b < S.res.length : S.a > 0) { later ? S.b = Math.min(S.res.length, S.b + 5) : S.a = Math.max(0, S.a - 5); return results(); }
  const b = $(later ? '#later' : '#sooner'); b.textContent = 'Hledám…'; b.disabled = true;
  const pause = () => new Promise(r => setTimeout(r)), id = cleanup, old = S.res; await pause(); await pause();
  const lastDep = old[old.length - 1].dep, firstArr = Math.min(...old.map(j => j.arr));
  const more = await T.search({ from: S.from, to: S.to, day: S.q.day, transfers: S.q.transfers, arrive: !later, time: later ? lastDep + 1 : firstArr - 1, pause });
  if (id !== cleanup || S.res !== old) return;
  const key = j => j.legs.map(l => [l.t, l.off, l.bi, l.ai]).join(), have = new Set(old.map(key)), add = more.filter(j => !have.has(key(j)));
  if (!add.length) { b.textContent = 'Nic dalšího v tento den nejede'; return; }
  if (later) { S.res = [...old, ...add]; S.b = Math.min(S.res.length, S.b + 5); } else { S.res = [...add, ...old]; S.b += add.length; S.a = Math.max(0, add.length - 5); }
  results();
}
function results() {
  const out = $('#res'), list = S.res.slice(S.a, S.b);
  if (!S.res.length) { out.innerHTML = '<p class="empty">V datech PID jsem žádné spojení nenašel. Zkuste jiný čas nebo povolit víc přestupů.</p>'; return; }
  const dayOf = m => Math.floor(m / 1440), when = m => dayOf(m) ? ` <small class="soft">${label(S.q.day + dayOf(m))}</small>` : '';
  const leg = (l, i, a) => {
    const P = T.pats[T.pat[l.t]], mid = P.stops.slice(l.bi + 1, l.ai), prev = a[i - 1], w = prev && !l.stay && prev.to !== l.from ? T.walkTime(prev.to, l.from) : 0;
    return `${w ? `<p class="walk">Přejít na ${gname(l.from) === gname(prev.to) ? 'jiné stanoviště' : esc(gname(l.from))}, asi ${w} min</p>` : l.stay ? '<p class="walk">Zůstaňte sedět, vůz pokračuje dál</p>' : ''}<div class="leg"><a class="row" href="#t-${l.t}-${S.q.day + l.off / 1440}-${l.bi}">${badge(l.route)}<span class="grow">směr ${esc(T.heads[T.headOf[l.t]])}${T.names[T.nameOf[l.t]] ? `<small>${esc(T.names[T.nameOf[l.t]])}</small>` : ''}</span></a>
      <div class="pt"><b>${hm(l.dep)}</b><span>${esc(gname(l.from))}</span><small class="soft">${platform(l.from)}</small></div>${mid.length ? `<div class="pt soft"><span></span><span>${count(mid.length, 'zastávka', 'zastávky', 'zastávek')} mezi tím</span></div>` : ''}<div class="pt"><b>${hm(l.arr)}</b><span>${esc(gname(l.to))}</span><small class="soft">${platform(l.to)}</small></div></div>`;
  };
  out.innerHTML = `<button class="link" id="sooner" style="margin-top:8px">Dřívější spojení</button>` + list.map((j, n) => `<details class="trip"${list.length === 1 ? ' open' : ''}><summary><strong>${hm(j.dep)} – ${hm(j.arr)}${when(j.dep)}</strong><span class="soft">${lasting(j.arr - j.dep)}, ${j.changes ? plural(j.changes) : 'přímo'}</span><span class="chain">${j.walkIn ? `<span class="soft">pěšky ${j.walkIn} min</span>` : ''}${j.legs.map(l => badge(l.route)).join('')}${j.walkOut ? `<span class="soft">pěšky ${j.walkOut} min</span>` : ''}</span></summary>
     ${j.walkIn ? `<p class="walk">Dojít na zastávku ${esc(gname(j.legs[0].from))}, asi ${j.walkIn} min</p>` : ''}${j.legs.map(leg).join('')}${j.walkOut ? `<p class="walk">Dojít do cíle, asi ${j.walkOut} min</p>` : ''}</details>`).join('') + '<button class="link" id="later">Pozdější spojení</button><p class="soft" style="margin:8px 0 24px">Podle jízdních řádů, bez zpoždění. Doba chůze je odhad podle vzdušné vzdálenosti.</p>';
  $('#sooner').onclick = () => shift(false); $('#later').onclick = () => shift(true);
}

boot();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
