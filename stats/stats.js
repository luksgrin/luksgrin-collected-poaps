/* luksgrin.eth · POAP stats
 * Reads ../data/poaps.json and draws everything with DOM / SVG nodes (no innerHTML, no dependencies, no external requests). */
(() => {
  'use strict';

  const NETWORKS = { 'xdai': 'Gnosis', 'base': 'Base', 'celo': 'Celo', 'arbitrum-one': 'Arbitrum', 'linea': 'Linea', 'mainnet': 'Ethereum', 'optimism': 'Optimism', 'polygon': 'Polygon' };
  const netName = (n) => NETWORKS[n] || n || 'Unknown';
  const PALETTE = ['#ff00ff', '#00e5ff', '#ffff66', '#66ff99', '#ff9966', '#aa88ff', '#ff6699'];
  const ART_RE = /^art\/\d+\.(webp|gif|png|jpg)$/;
  const SVGNS = 'http://www.w3.org/2000/svg';
  const $ = (id) => document.getElementById(id);
  const num = (n) => Number(n).toLocaleString('en');
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function h(tag, props = {}, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v; else n.setAttribute(k, String(v));
    }
    for (const kid of kids.flat()) if (kid != null) n.append(kid);
    return n;
  }
  function s(tag, props = {}, ...kids) {
    const n = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(props)) { if (k === 'text') n.textContent = v; else if (v != null) n.setAttribute(k, String(v)); }
    for (const kid of kids.flat()) if (kid != null) n.append(kid);
    return n;
  }
  function module(title, wide, ...body) {
    return h('section', { class: 'module' + (wide ? ' s-wide' : '') },
      h('div', { class: 'module-head', text: title }), h('div', { class: 'module-body' }, ...body));
  }

  // ---- country names are free text in the drops: merge the obvious variants ----
  const COUNTRY_ALIASES = {
    colombia: 'Colombia', columbia: 'Colombia', colmbia: 'Colombia',
    turkey: 'Turkey', turkiye: 'Turkey', 'türkiye': 'Turkey',
    usa: 'United States', 'united states': 'United States', 'united states of america': 'United States',
    netherlands: 'Netherlands', 'the netherlands': 'Netherlands',
    spain: 'Spain', 'españa': 'Spain', 'portugal, spain': 'Portugal',
  };
  const NOT_A_COUNTRY = new Set(['worldwide', 'woldwide', 'cow-land', '']);
  function country(c) {
    const k = String(c || '').normalize('NFC').replace(/[^\p{L}\p{N}, -]/gu, '').trim().toLowerCase();
    if (NOT_A_COUNTRY.has(k)) return null;
    return COUNTRY_ALIASES[k] || (k ? k.replace(/\b\p{L}/gu, (m) => m.toUpperCase()) : null);
  }
  const month = (p) => p.minted_at.slice(0, 7);
  const poapLink = (p, text) => h('a', { href: `../#poap-${p.poap_id}`, text });
  function artThumb(p) {
    if (!p.art || !ART_RE.test(p.art)) return h('span');
    return h('img', { src: '../' + p.art, alt: '', loading: 'lazy', decoding: 'async', width: 44, height: 44 });
  }

  // ---- reusable charts ----
  function bars(rows, { fmt = num } = {}) {
    const max = Math.max(1, ...rows.map((r) => r[1]));
    const g = h('div', { class: 'bars' });
    for (const [label, v] of rows) {
      g.append(h('span', { class: 'lab', title: label, text: label }),
        h('span', { class: 'trk' }, h('i', { class: 'fil', style: `width:${Math.max(2, (v / max) * 100)}%` })),
        h('span', { class: 'val', text: fmt(v) }));
    }
    return g;
  }
  function splitBar(parts) {
    const total = parts.reduce((a, p) => a + p.v, 0) || 1;
    return h('div', {},
      h('div', { class: 'split', role: 'img', 'aria-label': parts.map((p) => `${p.label} ${p.v}`).join(', ') },
        ...parts.map((p, i) => h('i', { style: `width:${(p.v / total) * 100}%;background:${PALETTE[i % PALETTE.length]}`, title: `${p.label}: ${p.v}` }))),
      h('div', { class: 'legend' }, ...parts.map((p, i) =>
        h('span', {}, h('b', { style: `background:${PALETTE[i % PALETTE.length]}` }), `${p.label} · ${num(p.v)} (${pct(p.v, total)}%)`))));
  }

  // ---- sections ----
  function timeline(ALL) {
    const counts = new Map();
    for (const p of ALL) counts.set(month(p), (counts.get(month(p)) || 0) + 1);
    return timelineFrom(counts, '» minted per month', ALL.length, 'POAPs', 'whole collection');
  }
  function timelineFrom(counts, title, total, unit, of) {
    const keys = [...counts.keys()].sort();
    const [y0, m0] = keys[0].split('-').map(Number), [y1, m1] = keys[keys.length - 1].split('-').map(Number);
    const series = [];
    for (let y = y0, m = m0; y < y1 || (y === y1 && m <= m1); m === 12 ? (y++, m = 1) : m++) {
      const k = `${y}-${String(m).padStart(2, '0')}`; series.push([k, counts.get(k) || 0]);
    }
    const max = Math.max(...series.map((x) => x[1]));
    const W = 720, H = 150, padL = 4, padB = 18, bw = (W - padL) / series.length;
    const svg = s('svg', { class: 'chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'POAPs minted per month' });
    series.forEach(([k, v], i) => {
      const bh = v ? Math.max(1.5, (v / max) * (H - padB - 14)) : 0;
      const x = padL + i * bw;
      const peak = v === max;
      if (bh) svg.append(s('rect', { x: x + 0.5, y: H - padB - bh, width: Math.max(1, bw - 1), height: bh, fill: peak ? '#ffff66' : '#ff00ff', opacity: peak ? 1 : 0.85 }, s('title', { text: `${k}: ${v}` })));
      const [yy, mm] = k.split('-').map(Number);
      if (mm === 1) svg.append(s('text', { x: x + 1, y: H - 4, text: String(yy) }));
      if (peak) svg.append(s('text', { class: 'peak', x: Math.min(x, W - 120), y: H - padB - bh - 4, text: `${MONTHS[mm - 1]} ${yy}: ${v}` }));
    });
    const peakKey = series.find((x) => x[1] === max)[0];
    return module(title, true, svg,
      h('p', { class: 'note', text: `Busiest month: ${MONTHS[Number(peakKey.slice(5)) - 1]} ${peakKey.slice(0, 4)} with ${num(max)} ${unit} (${pct(max, total)}% of the ${of}).` }));
  }

  function countries(ALL) {
    const c = new Map(); let unknown = 0;
    for (const p of ALL) { const k = country(p.drop.country); if (k) c.set(k, (c.get(k) || 0) + 1); else unknown++; }
    const rows = [...c.entries()].sort((a, b) => b[1] - a[1]);
    return module('» countries', false, bars(rows.slice(0, 12)),
      h('p', { class: 'note', text: `${rows.length} countries · ${num(unknown)} POAPs with no country (virtual or online-only drops)${rows.length > 12 ? ` · ${rows.length - 12} more not shown` : ''}.` }));
  }

  function metRanking(ALL) {
    const m = new Map(); let total = 0;
    for (const p of ALL) {
      const r = /^I met .+? at (.+)$/i.exec(String(p.drop.title).trim());
      if (r) { total++; const k = r[1].trim(); m.set(k, (m.get(k) || 0) + 1); }
    }
    const rows = [...m.entries()].sort((a, b) => b[1] - a[1]);
    return module('» "i met … at …" badges', false,
      h('div', { class: 'big' }, num(total), ' ', h('small', { text: `of ${num(ALL.length)} POAPs are “I met X at Y”` })),
      bars(rows.slice(0, 8)),
      h('p', { class: 'note', text: `${num(rows.length)} different events.` }));
  }

  function earlyMinter(ALL) {
    const o = ALL.map((p) => p.stats && p.stats.mint_order).filter((x) => x);
    const b10 = o.filter((x) => x <= 10).length, b100 = o.filter((x) => x <= 100).length;
    const buckets = [['#1', 1, 1], ['#2–5', 2, 5], ['#6–10', 6, 10], ['#11–50', 11, 50], ['#51–100', 51, 100], ['#101–500', 101, 500], ['#501+', 501, Infinity]];
    return module('» early-minter score', false,
      h('div', { class: 'big' }, `${pct(b10, o.length)}%`, ' ', h('small', { text: `in the first 10 minters (${num(b10)} drops)` })),
      h('div', { class: 'big' }, `${pct(b100, o.length)}%`, ' ', h('small', { text: `in the first 100 (${num(b100)} drops)` })),
      bars(buckets.map(([l, a, z]) => [l, o.filter((x) => x >= a && x <= z).length])),
      h('p', { class: 'note', text: 'Where your mint landed in each drop (mint number 1 = first to claim).' }));
  }

  function rankList(items, valueFn) {
    return h('ol', { class: 'ranklist' }, ...items.map((p) =>
      h('li', {}, artThumb(p), poapLink(p, p.drop.title || 'Untitled POAP'), h('span', { class: 'v', text: valueFn(p) }))));
  }
  function rarest(ALL) {
    const top = [...ALL].filter((p) => p.stats && p.stats.minted_supply).sort((a, b) => a.stats.minted_supply - b.stats.minted_supply || a.poap_id - b.poap_id).slice(0, 10);
    return module('» rarest poaps', false, rankList(top, (p) => `${num(p.stats.minted_supply)} minted`));
  }
  function biggest(ALL) {
    const top = [...ALL].filter((p) => p.stats && p.stats.minted_supply).sort((a, b) => b.stats.minted_supply - a.stats.minted_supply).slice(0, 10);
    return module('» biggest drops', false, rankList(top, (p) => `${num(p.stats.minted_supply)} minted`));
  }

  function chains(ALL) {
    const c = new Map(); for (const p of ALL) c.set(p.network, (c.get(p.network) || 0) + 1);
    return module('» networks', false, splitBar([...c.entries()].sort((a, b) => b[1] - a[1]).map(([n, v]) => ({ label: netName(n), v }))));
  }
  function kinds(ALL) {
    const virt = ALL.filter((p) => p.drop.is_virtual === 1).length;
    const priv = ALL.filter((p) => p.is_private).length;
    return module('» virtual vs in person · private vs public', false,
      splitBar([{ label: 'In person / other', v: ALL.length - virt }, { label: 'Virtual', v: virt }]),
      h('div', { style: 'height:8px' }),
      splitBar([{ label: 'Public drops', v: ALL.length - priv }, { label: 'Private drops', v: priv }]));
  }

  function yearCards(ALL) {
    const by = new Map();
    for (const p of ALL) { const y = p.drop.year != null ? Number(p.drop.year) : Number(String(p.drop.start_date || p.minted_at).slice(0, 4)); if (!by.has(y)) by.set(y, []); by.get(y).push(p); }
    const cards = [...by.keys()].sort((a, b) => a - b).map((y) => {
      const ps = by.get(y), pl = new Map();
      for (const p of ps) { const k = country(p.drop.country); if (k) pl.set(k, (pl.get(k) || 0) + 1); }
      const top = [...pl.entries()].sort((a, b) => b[1] - a[1])[0];
      const rare = [...ps].sort((a, b) => a.stats.minted_supply - b.stats.minted_supply)[0];
      return h('div', { class: 'ycard' }, h('h3', { text: String(y) }),
        h('p', {}, h('b', { text: num(ps.length) }), ` POAP${ps.length === 1 ? '' : 's'}`),
        top ? h('p', {}, 'top country: ', h('b', { text: top[0] }), ` (${top[1]})`) : null,
        h('p', {}, 'rarest: ', poapLink(rare, rare.drop.title), ` (${num(rare.stats.minted_supply)} minted)`));
    });
    return module('» year in review (by event year)', true, h('div', { class: 'years-cards' }, ...cards));
  }

  function heatmap(ALL) {
    const days = new Map(); for (const p of ALL) days.set(p.minted_at.slice(0, 10), (days.get(p.minted_at.slice(0, 10)) || 0) + 1);
    const years = [...new Set([...days.keys()].map((d) => Number(d.slice(0, 4))))].sort((a, b) => a - b);
    const cell = 9, gap = 2, step = cell + gap, left = 30, rowH = 7 * step + 16, W = left + 54 * step, H = years.length * rowH;
    const max = Math.max(...days.values());
    const shade = (v) => (!v ? '#1a0028' : v === 1 ? '#7a0a8a' : v <= 3 ? '#c000c0' : v <= 10 ? '#ff00ff' : '#ffff66');
    const svg = s('svg', { class: 'heat', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Calendar heatmap of mint days' });
    years.forEach((y, yi) => {
      const top = yi * rowH + 12;
      svg.append(s('text', { x: 0, y: top + 40, text: String(y) }));
      const start = Date.UTC(y, 0, 1), end = Date.UTC(y, 11, 31);
      const first = new Date(start).getUTCDay();
      for (let t = start; t <= end; t += 86400000) {
        const d = new Date(t), key = d.toISOString().slice(0, 10), doy = Math.round((t - start) / 86400000);
        const col = Math.floor((doy + first) / 7), row = (doy + first) % 7, v = days.get(key) || 0;
        svg.append(s('rect', { x: left + col * step, y: top + row * step, width: cell, height: cell, fill: shade(v) }, s('title', { text: `${key}: ${v} minted` })));
      }
      for (let m = 0; m < 12; m++) {
        const doy = Math.round((Date.UTC(y, m, 1) - start) / 86400000);
        svg.append(s('text', { x: left + Math.floor((doy + first) / 7) * step, y: top - 3, text: MONTHS[m] }));
      }
    });
    const best = [...days.entries()].sort((a, b) => b[1] - a[1])[0];
    return module('» mint calendar', true, svg,
      h('p', { class: 'note', text: `${num(days.size)} different mint days · most in one day: ${best[0]} with ${num(best[1])} POAPs (darker = fewer, yellow = 11+).` }));
  }

  // ---- the drops luksgrin released (data/collections.json, collection 2832) ----
  function offeredSection(C) {
    const col = C.collections.find((c) => c.role === 'offered');
    const o = C.offered, sum = o.summary;
    const drops = o.drops.map((d) => ({ ...d, meta: C.drops[String(d.drop_id)] || {} }));
    const monthly = new Map();
    for (const d of drops) for (const [k, v] of Object.entries(d.monthly)) monthly.set(k, (monthly.get(k) || 0) + v);
    const repeat = Object.entries(sum.met_histogram).map(([k, v]) => [k === '1' ? 'met once' : `met ${k} times`, v]);
    const out = [
      h('h2', { class: 'section-title', text: `✦ drops i released · ${col ? col.title : 'web3 friends'} ✦` }),
      module('» the numbers', false,
        h('div', { class: 'big' }, num(sum.distinct_collectors), ' ', h('small', { text: 'different people collected one of my drops' })),
        h('div', { class: 'big' }, num(sum.total_minted_by_others), ' ', h('small', { text: `mints across ${sum.drops} drops (not counting my own)` })),
        h('div', { class: 'big' }, `${sum.most_drops_met_by_one_person}×`, ' ', h('small', { text: 'most drops collected by a single person' })),
        h('p', { class: 'note', text: 'Counted from each drop’s public token list. Addresses are never stored.' })),
      module('» how many times have we met?', false, bars(repeat),
        h('p', { class: 'note', text: 'People grouped by how many of my drops they collected.' })),
      module('» mints per drop', true, h('ol', { class: 'ranklist' }, ...[...drops].sort((a, b) => b.minted_by_others - a.minted_by_others).map((d) => {
        const m = d.meta, held = !!m.art && ART_RE.test(m.art);
        const label = String(m.title || d.drop_id).replace(/^You've met luksgrin at /, '').replace(/^I met luksgrin\.eth at /, '');
        const when = [m.start_date ? m.start_date.slice(0, 10) : null, m.city].filter(Boolean).join(' · ');
        return h('li', {}, held ? h('img', { src: '../' + m.art, alt: '', loading: 'lazy', decoding: 'async', width: 44, height: 44 }) : h('span'),
          h('span', {}, h('a', { href: `https://poap.in/drop/${encodeURIComponent(d.drop_id)}`, rel: 'noopener noreferrer', target: '_blank', text: label }),
            h('br'), h('span', { class: 'note', text: `${when} · ${num(d.collectors)} ${d.collectors === 1 ? 'person' : 'people'}` })),
          h('span', { class: 'v', text: `${num(d.minted_by_others)} minted` }));
      }))),
    ];
    const designed = (C.designed || []).map((x) => ({ ...x, d: drops.find((d) => d.drop_id === x.drop_id) })).filter((x) => x.d);
    if (designed.length) {
      out.push(module('» designed by me (animated badges)', true,
        h('ol', { class: 'ranklist' }, ...designed.sort((a, b) => b.d.minted_by_others - a.d.minted_by_others).map((x) => {
          const m = x.d.meta;
          return h('li', {}, m.art && ART_RE.test(m.art) ? h('img', { src: '../' + m.art, alt: '', loading: 'lazy', decoding: 'async', width: 44, height: 44 }) : h('span'),
            h('span', {}, h('a', { href: `https://poap.in/drop/${encodeURIComponent(x.drop_id)}`, rel: 'noopener noreferrer', target: '_blank', text: x.event }),
              h('br'), h('span', { class: 'note', text: `${num(x.d.collectors)} ${x.d.collectors === 1 ? 'person' : 'people'}` })),
            h('span', { class: 'v', text: `${num(x.d.minted_by_others)} minted` }));
        })),
        h('p', { class: 'note', text: `${designed.length} of my ${sum.drops} drops use artwork I animated myself (source files in luksgrin-made-poaps): ${num(designed.reduce((a, x) => a + x.d.minted_by_others, 0))} mints.` })));
    }
    if (monthly.size) out.push(timelineFrom(monthly, '» my drops minted per month', sum.total_minted_by_others, 'mints', 'mints on my drops'));
    return out;
  }

  async function main() {
    let data;
    try { const r = await fetch('../data/poaps.json', { cache: 'no-cache' }); if (!r.ok) throw new Error(`HTTP ${r.status}`); data = await r.json(); }
    catch (e) {
      const el = $('error'); el.hidden = false;
      el.textContent = location.protocol === 'file:' ? 'Open this page through a web server (for example: python3 -m http.server).' : `Could not load the collection (${e.message}).`;
      return;
    }
    const ALL = data.poaps;
    const hs = data.sources && data.sources.holdings;
    $('snapshot').textContent = hs && hs.holdings_snapshot_at ? `Holdings as of ${hs.holdings_snapshot_at.slice(0, 10)} · page built ${data.built_at.slice(0, 10)}` : `Page built ${data.built_at.slice(0, 10)}`;
    const cs = new Set(ALL.map((p) => country(p.drop.country)).filter(Boolean));
    const stat = (l, v) => h('div', { class: 'stat' }, h('dt', { text: l }), h('dd', { text: v }));
    $('stats').replaceChildren(stat('POAPs', num(ALL.length)), stat('Events', num(new Set(ALL.map((p) => p.drop_id)).size)),
      stat('Countries', num(cs.size)), stat('Networks', num(new Set(ALL.map((p) => p.network)).size)),
      stat('Mint days', num(new Set(ALL.map((p) => p.minted_at.slice(0, 10))).size)));
    let C = null;
    try { const r = await fetch('../data/collections.json', { cache: 'no-cache' }); if (r.ok) C = await r.json(); } catch { /* optional */ }
    const offered = C && C.offered && C.offered.drops.length ? offeredSection(C) : [];
    $('out').replaceChildren(h('h2', { class: 'section-title', text: '✦ drops i collected ✦' }), timeline(ALL), countries(ALL), metRanking(ALL), earlyMinter(ALL), rarest(ALL), biggest(ALL), chains(ALL), kinds(ALL), yearCards(ALL), heatmap(ALL), ...offered);
  }
  main();
})();
