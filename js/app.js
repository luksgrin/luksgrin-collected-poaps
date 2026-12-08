/* luksgrin.eth · POAP collection
 * Static page: reads data/poaps.json and renders it. No dependencies, no external requests.
 * Every piece of data is inserted with textContent / DOM nodes (never innerHTML). */
(() => {
  'use strict';

  const PAGE = 48;
  const NETWORKS = {
    'xdai': 'Gnosis', 'base': 'Base', 'celo': 'Celo', 'arbitrum-one': 'Arbitrum', 'linea': 'Linea',
    'mainnet': 'Ethereum', 'optimism': 'Optimism', 'polygon': 'Polygon', 'unichain': 'Unichain',
  };
  const netName = (n) => NETWORKS[n] || n || 'Unknown';
  const ART_RE = /^art\/\d+\.(webp|gif|png|jpg)$/;

  const $ = (id) => document.getElementById(id);
  const state = { q: '', year: 'all', chain: 'all', col: 'all', sort: 'minted-desc', view: 'grid' };
  let COLS = [], DESIGNED = new Set();
  let DATA = null, ALL = [], LIST = [], shown = PAGE, lastGroup = null, openIndex = -1;

  // ---------- helpers ----------
  function h(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : String(v));
    }
    for (const kid of kids.flat()) if (kid != null) n.append(kid);
    return n;
  }

  const dateFmt = new Intl.DateTimeFormat('en', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
  const monthFmt = new Intl.DateTimeFormat('en', { year: 'numeric', month: 'long', timeZone: 'UTC' });
  const dateTimeFmt = new Intl.DateTimeFormat('en', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC', timeZoneName: 'short' });
  const fmt = (f, v) => { const d = new Date(v); return isNaN(d) ? null : f.format(d); };
  const day = (iso) => (iso || '').slice(0, 10);

  function eventDate(drop) {
    const s = fmt(dateFmt, drop.start_date);
    if (!s) return '';
    if (!drop.end_date || day(drop.end_date) === day(drop.start_date)) return s;
    const e = fmt(dateFmt, drop.end_date);
    return e && e !== s ? `${s} – ${e}` : s;
  }
  function place(drop) {
    const p = [drop.city, drop.country].filter((x) => x && String(x).trim());
    if (p.length) return p.join(', ');
    return drop.is_virtual === 1 ? 'Virtual' : '';
  }
  const eventYear = (p) => (p.drop.year != null ? Number(p.drop.year) : (p.drop.start_date ? Number(p.drop.start_date.slice(0, 4)) : null));
  // country is free text in the drops: merge the obvious variants (same rules as stats/stats.js)
  const COUNTRY_ALIASES = { columbia: 'colombia', colmbia: 'colombia', turkiye: 'turkey', 'türkiye': 'turkey', usa: 'united states',
    'united states of america': 'united states', 'españa': 'spain', 'portugal, spain': 'portugal' };
  const NOT_A_COUNTRY = new Set(['worldwide', 'woldwide', 'cow-land', '']);
  const countryKey = (c) => {
    const k = String(c || '').normalize('NFC').replace(/[^\p{L}\p{N}, -]/gu, '').trim().toLowerCase().replace(/^the\s+/, '');
    return NOT_A_COUNTRY.has(k) ? '' : (COUNTRY_ALIASES[k] || k);
  };
  const num = (n) => (n == null ? '' : Number(n).toLocaleString('en'));
  function safeUrl(u) {
    try { const x = new URL(String(u)); return (x.protocol === 'https:' || x.protocol === 'http:') ? x : null; } catch { return null; }
  }

  // ---------- load ----------
  async function load() {
    let res;
    try { res = await fetch('data/poaps.json', { cache: 'no-cache' }); } catch (e) { return fail(e); }
    if (!res.ok) return fail(new Error(`HTTP ${res.status}`));
    DATA = await res.json();
    ALL = DATA.poaps.map((p) => {
      p._year = eventYear(p);
      p._start = Date.parse(p.drop.start_date) || 0;
      p._place = place(p.drop);
      p._hay = [p.drop.title, p._place, p.drop.description, netName(p.network), p._year, p.poap_id, p.drop_id]
        .filter((x) => x != null).join(' ').toLowerCase();
      return p;
    });
    // optional enrichment: the POAP collections luksgrin curates (data/collections.json). The gallery works without it.
    try {
      const r = await fetch('data/collections.json', { cache: 'no-cache' });
      if (r.ok) {
        const cj = await r.json();
        COLS = cj.collections || [];
        DESIGNED = new Set((cj.designed || []).map((x) => x.drop_id));
        const by = new Map();
        for (const c of COLS) for (const id of c.drop_ids) { if (!by.has(id)) by.set(id, []); by.get(id).push(c); }
        for (const p of ALL) p._cols = by.get(p.drop_id) || [];
      }
    } catch { /* ignore */ }
    init();
  }
  function fail(e) {
    const el = $('error');
    el.hidden = false;
    el.textContent = location.protocol === 'file:'
      ? 'Open this page through a web server (for example: python3 -m http.server) — browsers block loading the data file from file://.'
      : `Could not load the collection (${e && e.message ? e.message : 'unknown error'}).`;
  }

  // ---------- header ----------
  function init() {
    const o = DATA.owner;
    $('ens').textContent = o.ens;
    $('addr').textContent = o.address.slice(0, 8) + '…' + o.address.slice(-6);
    $('addr').title = o.address;
    $('copy-addr').addEventListener('click', async (ev) => {
      const b = ev.currentTarget;
      try { await navigator.clipboard.writeText(o.address); b.textContent = 'Copied'; }
      catch { b.textContent = 'Press ⌘/Ctrl+C'; const r = document.createRange(); r.selectNodeContents($('addr')); getSelection().removeAllRanges(); getSelection().addRange(r); }
      setTimeout(() => { b.textContent = 'Copy'; }, 1600);
    });
    const hs = DATA.sources && DATA.sources.holdings;
    $('snapshot').textContent = hs && hs.holdings_snapshot_at
      ? `Holdings as of ${fmt(dateFmt, hs.holdings_snapshot_at)} · page built ${fmt(dateFmt, DATA.built_at)}`
      : `Page built ${fmt(dateFmt, DATA.built_at)}`;

    const drops = new Set(ALL.map((p) => p.drop_id));
    const countries = new Set(ALL.map((p) => countryKey(p.drop.country)).filter(Boolean));
    const years = ALL.map((p) => p._year).filter((y) => y != null);
    const nets = new Set(ALL.map((p) => p.network));
    const stat = (label, value, sub) => h('div', { class: 'stat' }, h('dt', { text: label }), h('dd', {}, value, sub ? h('small', { text: ' ' + sub }) : null));
    $('stats').replaceChildren(
      stat('POAPs', num(ALL.length)),
      stat('Events', num(drops.size)),
      stat('Countries', num(countries.size)),
      stat('Years', years.length ? `${Math.min(...years)}–${Math.max(...years)}`.replace(/(\d{4})–\1/, '$1') : '—'),
      stat('Networks', num(nets.size)),
    );

    const src = $('sources');
    src.replaceChildren('Data: ', h('a', { href: 'https://poap.in/', rel: 'noopener', text: 'POAPin Archive' }),
      ' (holdings and full drop metadata, including private drops), ', h('a', { href: 'https://poaparchive.com/', rel: 'noopener', text: 'POAP Archive' }),
      ' (mint number and holders of public drops) and POAP’s public Compass service (mint number and holders of private drops).');

    buildYearChips(); buildChainSelect(); buildCollections();
    bind();
    apply();
    openFromHash();
  }

  function buildYearChips() {
    const counts = new Map();
    for (const p of ALL) if (p._year != null) counts.set(p._year, (counts.get(p._year) || 0) + 1);
    const wrap = $('years');
    const mk = (val, label) => h('button', { type: 'button', class: 'chip', 'data-year': val, 'aria-pressed': String(state.year === String(val)), text: label,
      onclick: () => { state.year = String(val); for (const b of wrap.children) b.setAttribute('aria-pressed', String(b.dataset.year === state.year)); apply(); } });
    wrap.replaceChildren(mk('all', `All (${ALL.length})`), ...[...counts.keys()].sort((a, b) => b - a).map((y) => mk(y, `${y} (${counts.get(y)})`)));
  }
  function buildChainSelect() {
    const counts = new Map();
    for (const p of ALL) counts.set(p.network, (counts.get(p.network) || 0) + 1);
    $('chain').replaceChildren(h('option', { value: 'all', text: 'All networks' }),
      ...[...counts.entries()].sort((a, b) => b[1] - a[1]).map(([n, c]) => h('option', { value: n, text: `${netName(n)} (${c})` })));
  }

  function buildCollections() {
    if (!COLS.length) return;
    const held = (c) => ALL.filter((p) => (p._cols || []).includes(c)).length;
    $('col-wrap').hidden = false;
    $('col').replaceChildren(h('option', { value: 'all', text: 'All collections' }),
      ...COLS.map((c) => h('option', { value: String(c.id), text: `${c.title} (${held(c)})` })));
    $('col').addEventListener('change', (e) => { state.col = e.target.value; apply(); });
    $('collist').replaceChildren(...COLS.map((c) => {
      const mine = c.role === 'offered';
      const logo = c.logo && ART_RE.test(c.logo.replace(/^art\/collections\//, 'art/')) ? h('img', { src: c.logo, alt: '', loading: 'lazy', width: 56, height: 56 }) : h('span', { class: 'collist__logo', 'aria-hidden': 'true', text: c.title.slice(0, 1) });
      return h('li', { class: 'collist__item' }, logo,
        h('div', {},
          h('b', { text: c.title }), h('span', { class: 'tag', text: mine ? 'drops i released' : 'drops i hold' }),
          c.description ? h('p', { text: c.description }) : null,
          h('p', { class: 'collist__meta' }, `${c.drop_ids.length} drops · ${held(c)} in my wallet · `,
            h('button', { type: 'button', class: 'linkbtn', text: 'filter the gallery', onclick: () => { state.col = String(c.id); $('col').value = state.col; apply(); $('grid').scrollIntoView({ behavior: 'smooth' }); } }),
            ' · ', h('a', { href: c.url, target: '_blank', rel: 'noopener noreferrer', text: 'poap.in' }))));
    }));
    $('collections').hidden = false;
  }

  // ---------- filtering / sorting ----------
  const sorters = {
    'minted-desc': (a, b) => (b.minted_on || 0) - (a.minted_on || 0) || b.poap_id - a.poap_id,
    'minted-asc': (a, b) => (a.minted_on || 0) - (b.minted_on || 0) || a.poap_id - b.poap_id,
    'event-desc': (a, b) => b._start - a._start || b.poap_id - a.poap_id,
    'event-asc': (a, b) => a._start - b._start || a.poap_id - b.poap_id,
    'title': (a, b) => String(a.drop.title).localeCompare(String(b.drop.title), 'en', { sensitivity: 'base' }),
  };
  function apply() {
    const q = state.q.trim().toLowerCase();
    LIST = ALL.filter((p) =>
      (state.year === 'all' || String(p._year) === state.year) &&
      (state.chain === 'all' || p.network === state.chain) &&
      (state.col === 'all' || (p._cols || []).some((c) => String(c.id) === state.col)) &&
      (!q || q.split(/\s+/).every((t) => p._hay.includes(t)))
    ).sort(sorters[state.sort]);
    shown = PAGE; lastGroup = null;
    $('grid').replaceChildren();
    $('grid').classList.toggle('is-list', state.view === 'list');
    appendCards();
    const total = ALL.length;
    $('count').textContent = LIST.length === total ? `${num(LIST.length)} POAPs` : `${num(LIST.length)} of ${num(total)} POAPs`;
    $('empty').hidden = LIST.length > 0;
  }

  function groupOf(p) {
    if (state.sort.startsWith('minted')) { const m = fmt(monthFmt, p.minted_on * 1000); return m ? `Minted in ${m}` : 'Unknown mint date'; }
    if (state.sort.startsWith('event')) return p._year != null ? String(p._year) : 'No date';
    return null;
  }

  function appendCards() {
    const grid = $('grid');
    const from = grid.querySelectorAll('.card').length;
    const frag = document.createDocumentFragment();
    for (let i = from; i < Math.min(shown, LIST.length); i++) {
      const p = LIST[i], g = groupOf(p);
      if (g !== null && g !== lastGroup) { frag.append(h('h2', { class: 'group', text: g })); }
      lastGroup = g;
      frag.append(card(p, i));
    }
    grid.append(frag);
    const left = LIST.length - Math.min(shown, LIST.length);
    $('more').hidden = left <= 0;
    $('more').textContent = `Show more (${left} left)`;
  }

  function artImg(p, alt) {
    const wrap = document.createDocumentFragment();
    const fallback = () => h('span', { class: 'card__fallback', 'aria-hidden': 'true', text: String(p.drop.title || '?').trim().slice(0, 1).toUpperCase() });
    if (!p.art || !ART_RE.test(p.art)) { wrap.append(fallback()); return wrap; }
    const img = h('img', { src: p.art, alt, loading: 'lazy', decoding: 'async' });
    img.addEventListener('error', () => img.replaceWith(fallback()), { once: true });
    wrap.append(img);
    return wrap;
  }

  function card(p, i) {
    const meta = [fmt(dateFmt, p.drop.start_date), p._place].filter(Boolean).join(' · ');
    return h('button', { type: 'button', class: 'card', 'data-i': i, 'aria-label': `${p.drop.title}. ${meta}. Open details` },
      h('span', { class: 'card__art' },
        h('span', { class: 'card__clip' }, artImg(p, '')),
        h('span', { class: 'card__net', text: netName(p.network) })),
      h('span', { class: 'card__text' },
        h('span', { class: 'card__title', text: p.drop.title || 'Untitled POAP' }),
        h('span', { class: 'card__meta', text: meta })));
  }

  // ---------- events ----------
  function bind() {
    let t;
    $('q').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { state.q = e.target.value; apply(); }, 120); });
    $('chain').addEventListener('change', (e) => { state.chain = e.target.value; apply(); });
    $('sort').addEventListener('change', (e) => { state.sort = e.target.value; apply(); });
    for (const [id, v] of [['v-grid', 'grid'], ['v-list', 'list']]) {
      $(id).addEventListener('click', () => {
        state.view = v;
        $('v-grid').classList.toggle('is-on', v === 'grid'); $('v-grid').setAttribute('aria-pressed', String(v === 'grid'));
        $('v-list').classList.toggle('is-on', v === 'list'); $('v-list').setAttribute('aria-pressed', String(v === 'list'));
        $('grid').classList.toggle('is-list', v === 'list');
      });
    }
    $('more').addEventListener('click', () => { shown += PAGE; appendCards(); });
    $('grid').addEventListener('click', (e) => {
      const c = e.target.closest('.card'); if (c) openSheet(Number(c.dataset.i));
    });
    const sheet = $('sheet');
    $('s-close').addEventListener('click', () => sheet.close());
    $('s-prev').addEventListener('click', () => step(-1));
    $('s-next').addEventListener('click', () => step(1));
    sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });
    sheet.addEventListener('close', () => { if (location.hash.startsWith('#poap-')) history.replaceState(null, '', location.pathname + location.search); });
    sheet.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'ArrowRight') step(1); });
    // swipe left/right inside the sheet
    let x0 = null;
    sheet.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
    sheet.addEventListener('touchend', (e) => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; x0 = null; if (Math.abs(dx) > 70) step(dx < 0 ? 1 : -1); }, { passive: true });
    addEventListener('hashchange', openFromHash);
  }

  // ---------- detail sheet ----------
  function step(d) {
    const i = openIndex + d;
    if (i >= 0 && i < LIST.length) { if (i >= shown) { shown = i + 1; appendCards(); } openSheet(i); }
  }
  function openFromHash() {
    const m = /^#poap-(\d+)$/.exec(location.hash);
    if (!m) return;
    let i = LIST.findIndex((p) => p.poap_id === Number(m[1]));
    if (i < 0) {  // filtered out by the current search/filters: clear them and look again
      if (!ALL.some((x) => x.poap_id === Number(m[1]))) return;
      state.q = ''; state.year = 'all'; state.chain = 'all'; state.col = 'all'; $('q').value = ''; $('chain').value = 'all'; $('col').value = 'all'; buildYearChips();
      apply(); i = LIST.findIndex((p) => p.poap_id === Number(m[1]));
      if (i < 0) return;
    }
    if (i >= shown) { shown = i + 1; appendCards(); }
    openSheet(i, true);
  }
  function fact(dt, dd) { return dd == null || dd === '' ? null : [h('dt', { text: dt }), h('dd', {}, dd)]; }

  function openSheet(i, fromHash) {
    const p = LIST[i]; if (!p) return;
    openIndex = i;
    const d = p.drop;
    $('s-art').replaceChildren(artImg(p, `Artwork for ${d.title || 'this POAP'}`));
    const img = $('s-art').querySelector('img'); if (img) img.loading = 'eager';
    $('s-title').textContent = d.title || 'Untitled POAP';
    const tags = [];
    if (p.is_private) tags.push(h('span', { class: 'tag tag--private', text: 'Private drop' }));
    if (d.is_virtual === 1) tags.push(h('span', { class: 'tag', text: 'Virtual' }));
    tags.push(h('span', { class: 'tag', text: netName(p.network) }));
    if (DESIGNED.has(p.drop_id)) tags.push(h('span', { class: 'tag tag--designed', text: 'Designed by me' }));
    for (const c of p._cols || []) tags.push(h('span', { class: 'tag tag--col', text: c.title }));
    $('s-tags').replaceChildren(...tags);
    $('s-desc').textContent = (d.description || '').trim().replace(/\n{3,}/g, '\n\n');
    $('s-desc').hidden = !d.description;

    const s = p.stats || {};
    const er = p.email_reservations;
    const url = safeUrl(d.event_url);
    const facts = [
      fact('Event date', eventDate(d)),
      fact('Location', p._place),
      fact('Network', netName(p.network)),
      fact('POAP token', h('code', { text: `#${p.poap_id}` })),
      fact('Drop', h('code', { text: `#${p.drop_id}` })),
      fact('Minted', fmt(dateTimeFmt, p.minted_on * 1000)),
      fact('Mint number', s.mint_order && s.minted_supply ? `${num(s.mint_order)} of ${num(s.minted_supply)}` : null),
      fact('Total minted', s.minted_supply != null ? num(s.minted_supply) : null),
      fact('Holders', s.distinct_holders != null ? num(s.distinct_holders) : null),
      fact('Transfers (this POAP)', p.transfer_count != null ? num(p.transfer_count) : null),
      fact('Transfers (whole drop)', s.drop_transfer_count != null ? num(s.drop_transfer_count) : null),
      fact('Email claims', er && er.total ? `${num(er.minted)} of ${num(er.total)} claimed` : null),
      fact('Moments uploaded', s.moments_uploaded ? num(s.moments_uploaded) : null),
      fact('Drop created', fmt(dateFmt, d.created_at)),
      fact('Claimable until', fmt(dateFmt, d.expiry_date)),
      fact('Timezone', d.timezone),
      fact('Website', url ? h('a', { href: url.href, target: '_blank', rel: 'noopener noreferrer', text: url.hostname }) : null),
    ].filter(Boolean).flat();
    $('s-facts').replaceChildren(...facts);

    $('s-links').replaceChildren(h('a', { href: `https://poap.in/drop/${encodeURIComponent(p.drop_id)}`, target: '_blank', rel: 'noopener noreferrer', text: 'View drop on POAPin' }));
    $('s-prev').disabled = i === 0; $('s-next').disabled = i === LIST.length - 1;
    const sheet = $('sheet');
    if (!sheet.open) sheet.showModal();
    sheet.querySelector('.sheet__body').scrollTop = 0;
    if (!fromHash) history.replaceState(null, '', `#poap-${p.poap_id}`);
  }

  load();
})();
