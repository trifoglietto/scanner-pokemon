/* Motore locale della webapp: ricerca carte, controllo "giocata", collezione. Tutto nel browser. */
(() => {
'use strict';
const API = 'https://api.tcgdex.net/v2';
const LANGS = ['it','en','fr','de','es','pt'];
const MAX_AGE = 7 * 86400e3;
const U = p => new URL(p, document.baseURI).href;

/* ---------- piccola cache (IndexedDB) ---------- */
let dbP = null;
function db(){
  if (!dbP) dbP = new Promise((ok, ko) => {
    const r = indexedDB.open('scanner-pokemon', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error);
  });
  return dbP;
}
async function kvGet(k){ try { const d = await db(); return await new Promise((ok, ko) => { const q = d.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => ok(q.result); q.onerror = () => ko(q.error); }); } catch(e){ return undefined; } }
async function kvSet(k, v){ try { const d = await db(); await new Promise((ok, ko) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = ok; t.onerror = () => ko(t.error); }); } catch(e){} }

async function getJSON(url, ms){
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms || 60000);
  try { const r = await fetch(url, {signal: c.signal}); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); }
  finally { clearTimeout(t); }
}
async function firstOk(urls, ms){
  let last; for (const u of urls){ try { return await getJSON(u, ms); } catch(e){ last = e; } } throw last;
}

/* ---------- testo ---------- */
const fold = s => (s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
const nameWords = s => (fold(s).match(/[a-z]+/g) || []).filter(w => w.length >= 3);
const normNum = s => { s = String(s || '').trim().toUpperCase(); return /^\d+$/.test(s) ? String(parseInt(s, 10)) : s; };
const metaFold = s => fold(s).replace(/’|`/g, "'").trim().replace(/^basic /, '').replace(/\s+/g, ' ');

/* ---------- somiglianza tra parole (come difflib.SequenceMatcher.ratio) ---------- */
function matchCount(a, i0, i1, b, j0, j1){
  let best = 0, bi = i0, bj = j0;
  for (let i = i0; i < i1; i++) for (let j = j0; j < j1; j++){
    let k = 0; while (i + k < i1 && j + k < j1 && a[i + k] === b[j + k]) k++;
    if (k > best){ best = k; bi = i; bj = j; }
  }
  if (!best) return 0;
  return best + matchCount(a, i0, bi, b, j0, bj) + matchCount(a, bi + best, i1, b, bj + best, j1);
}
function quickRatio(a, b){
  const m = {}; for (const c of b) m[c] = (m[c] || 0) + 1;
  let n = 0; for (const c of a){ if (m[c] > 0){ n++; m[c]--; } }
  return 2 * n / (a.length + b.length);
}
function ratio(a, b){ return 2 * matchCount(a, 0, a.length, b, 0, b.length) / (a.length + b.length); }

/* ---------- indice carte ---------- */
class Index {
  constructor(lang){ this.lang = lang; this.state = 'idle'; this.error = ''; this.cards = []; this.names = {}; this.sets = {}; this.promise = null; }
  start(){ if (!this.promise){ this.state = 'loading'; this.promise = this.load().catch(e => { this.error = e.message || String(e); this.state = 'error'; this.promise = null; }); } return this.promise; }
  async load(){
    const key = 'idx-' + this.lang;
    let pack = await kvGet(key);
    if (!pack || Date.now() - pack.t > MAX_AGE){
      try {
        const [sets, cards] = await Promise.all([
          firstOk([U(`data/sets-${this.lang}.json`), `${API}/${this.lang}/sets`], 60000),
          firstOk([U(`data/cards-${this.lang}.json`), `${API}/${this.lang}/cards`], 240000)]);
        if (!cards || cards.length < 50) throw new Error('elenco carte vuoto');
        pack = {t: Date.now(), sets, cards};
        await kvSet(key, pack);
      } catch(e){ if (!pack) throw e; }
    }
    this.build(pack.cards, pack.sets);
    this.state = 'ready';
  }
  build(cards, sets){
    this.sets = {};
    for (const s of sets) if (s.id){ const cc = s.cardCount || {}; this.sets[s.id] = {name: s.name || '', official: cc.official, total: cc.total}; }
    this.validTots = new Set(); for (const s of Object.values(this.sets)) for (const v of [s.official, s.total]) if (v) this.validTots.add(v);
    const out = [], byLocal = new Map(), wordIdx = new Map(), names = {};
    for (const c of cards){
      const cid = c.id, name = c.name; if (!cid || !name) continue;
      const local = String(c.localId ?? ''), suffix = '-' + local;
      const sid = local && cid.endsWith(suffix) ? cid.slice(0, -suffix.length) : cid.slice(0, cid.lastIndexOf('-'));
      const i = out.length; out.push([cid, local, name, c.image || null, sid]); names[cid] = name;
      const nl = normNum(local); if (!byLocal.has(nl)) byLocal.set(nl, []); byLocal.get(nl).push(i);
      [...new Set(nameWords(name))].forEach((w, k) => { if (!wordIdx.has(w)) wordIdx.set(w, []); wordIdx.get(w).push([i, k === 0]); });
    }
    const buckets = new Map(); for (const w of wordIdx.keys()){ if (!buckets.has(w.length)) buckets.set(w.length, []); buckets.get(w.length).push(w); }
    Object.assign(this, {cards: out, byLocal, wordIdx, buckets, names});
  }
  matchWords(toks, typed){
    const scores = new Map(), put = (w, v) => { if ((scores.get(w) || 0) < v) scores.set(w, v); };
    let fuzzy = [];
    for (const t of toks){ if (this.wordIdx.has(t)) put(t, 1.0); else fuzzy.push(t); }
    for (const t of typed) for (const w of this.wordIdx.keys()) if (w.startsWith(t)) put(w, 0.9);
    for (const t of new Set(fuzzy.filter(x => x.length >= 5)))
      for (const w of this.wordIdx.keys()) if (w.length > t.length && w.includes(t) && t.length / w.length >= 0.5) put(w, 0.7);
    fuzzy = [...new Set(fuzzy.filter(t => t.length >= 4))].sort((a, b) => b.length - a.length).slice(0, 30);
    for (const t of fuzzy) for (let ln = t.length - 1; ln <= t.length + 1; ln++) for (const w of (this.buckets.get(ln) || [])){
      const rq = 2 * Math.min(w.length, t.length) / (w.length + t.length);
      if (rq >= 0.8 && quickRatio(w, t) >= 0.8){ const r = ratio(w, t); if (r >= 0.8) put(w, r * 0.9); }
    }
    return scores;
  }
  identify(name, pairs, words, codes){
    const typed = nameWords(name);
    const toks = [...new Set(typed.concat(words.map(fold).filter(w => /^[a-z]{3,20}$/.test(w))))].slice(0, 150);
    const typedSet = new Set(typed);
    const cand = new Map();
    for (const [w, s] of this.matchWords(toks, typed)){
      const entries = this.wordIdx.get(w), weight = (typedSet.has(w) || entries.length <= 700) ? 1.0 : 0.35;
      for (const [i, first] of entries){ const sc = s * weight * (first ? 1.0 : 0.8); if (sc > (cand.get(i) || 0)) cand.set(i, sc); }
    }
    const cnt = new Map();
    for (const [n0, t0] of pairs){
      const n = normNum(n0), t = String(t0 || '').trim(); if (!n) continue;
      const tv = (/^\d+$/.test(t) && this.validTots.has(parseInt(t, 10))) ? t : '';
      const k = n + '\u0000' + tv; cnt.set(k, (cnt.get(k) || 0) + 1);
    }
    const good = [...cnt].map(([k, c]) => { const [n, t] = k.split('\u0000'); return [n, t, c]; });
    const ids = new Set(cand.keys());
    for (const [n] of good) for (const i of (this.byLocal.get(n) || [])) ids.add(i);
    const fin = new Map(), info = new Map();
    for (const i of ids){
      const ns = cand.get(i) || 0, local = normNum(this.cards[i][1]), st = this.sets[this.cards[i][4]] || {};
      let best = 0, binfo = [false, false, 0];
      for (const [n, t, c] of good){
        const totOk = !!t && (parseInt(t, 10) === st.official || parseInt(t, 10) === st.total);
        const exact = local === n;
        let near = false;
        if (!exact && /^\d+$/.test(n) && /^\d+$/.test(local)){
          const a = n.padStart(3, '0'), b = local.padStart(3, '0');
          if (a.length === b.length){ let d = 0; for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) d++; near = d <= 1; }
        }
        if (ns === 0 && !(totOk && exact)) continue;
        let sc = (totOk ? 0.8 : 0) + (exact ? 1.2 : (near ? 0.5 : 0));
        if (sc && c >= 2) sc += 0.2;
        if (sc > best){ best = sc; binfo = [totOk, exact, c]; }
      }
      if (ns + best > 0){ fin.set(i, ns + best); info.set(i, binfo); }
    }
    if (codes.length && fin.size){
      const hit = new Set(Object.keys(this.sets).filter(sid => codes.some(c => c === fold(sid) || (sid.length >= 3 && c.startsWith(fold(sid))))));
      if (hit.size) for (const i of fin.keys()) if (hit.has(this.cards[i][4])) fin.set(i, fin.get(i) + 0.4);
    }
    if (name && fin.size){
      const nf = nameWords(name).join(' ');
      [...fin.keys()].sort((a, b) => fin.get(b) - fin.get(a)).slice(0, 300).forEach(i => {
        const cn = nameWords(this.cards[i][2]).join(' ');
        if (cn === nf) fin.set(i, fin.get(i) + 0.3); else if (cn.startsWith(nf)) fin.set(i, fin.get(i) + 0.1);
      });
    }
    const top = [...fin.keys()].sort((a, b) => (fin.get(b) - fin.get(a)) || (this.cards[a][4] < this.cards[b][4] ? -1 : this.cards[a][4] > this.cards[b][4] ? 1 : (this.cards[a][1] < this.cards[b][1] ? -1 : 1))).slice(0, 24);
    const res = top.map(i => {
      const [cid, local, nm, img, sid] = this.cards[i], st = this.sets[sid] || {}, [totOk, exact, votes] = info.get(i) || [false, false, 0];
      return {id: cid, localId: local, name: nm, image: img, setId: sid, setName: st.name || '', setTotal: st.official,
              score: Math.round(fin.get(i) * 100) / 100, numMatch: !!(totOk && exact), votes};
    });
    let confident = false;
    if (res.length){
      const gapOk = res.length === 1 || res[1].score <= res[0].score - 0.6;
      confident = gapOk && (res[0].score >= 2.6 || (res[0].numMatch && res[0].votes >= 2));
    }
    return [res, confident];
  }
}
const INDEXES = {};
function getIndex(lang){ lang = LANGS.includes(lang) ? lang : 'it'; const ix = INDEXES[lang] || (INDEXES[lang] = new Index(lang)); ix.start(); return ix; }

/* ---------- carte legali in Standard ---------- */
const STD = {ids: null, state: 'idle'};
async function loadStandard(){
  if (STD.state !== 'idle' && STD.state !== 'error') return;
  STD.state = 'loading';
  try {
    let pack = await kvGet('std');
    if (!pack || Date.now() - pack.t > MAX_AGE){
      const list = await firstOk([U('data/standard-ids.json'), `${API}/en/cards?legal.standard=true`], 60000);
      const ids = list.map(x => typeof x === 'string' ? x : x.id).filter(Boolean);
      if (ids.length < 500) throw new Error('elenco Standard troppo corto');
      pack = {t: Date.now(), ids}; await kvSet('std', pack);
    }
    STD.ids = new Set(pack.ids); STD.state = 'ready';
  } catch(e){ STD.state = 'error'; }
}

/* ---------- carte giocate (meta) ---------- */
let META = null;
async function loadMeta(force){
  if (META && !force) return META;
  try { META = await getJSON(U('data/meta.json') + (force ? '?t=' + Date.now() : ''), 20000); } catch(e){ META = META || {decks: 0, cards: {}, sources: [], origin: 'assente', updated: 0}; }
  return META;
}
function level(pct, inMeta){ return pct >= 25 ? 'staple' : pct >= 5 ? 'played' : inMeta ? 'niche' : 'none'; }
function metaInfo(m, enName){
  const total = Math.max(1, m.decks || 1), c = (m.cards || {})[metaFold(enName)];
  if (!c) return {level: 'none', pct: 0, decks: 0};
  const pct = Math.round(1000 * c.d / total) / 10;
  return {level: level(pct, true), pct, decks: c.d};
}
const EN_CACHE = {};
async function enNameRemote(cid){
  if (EN_CACHE[cid]) return EN_CACHE[cid];
  try { const r = await getJSON(`${API}/en/cards/${encodeURIComponent(cid)}`, 8000); if (r && r.name){ EN_CACHE[cid] = r.name; return r.name; } } catch(e){}
  return null;
}
async function metaLookup(items, lang){
  const m = await loadMeta(), en = getIndex('en');
  const out = {};
  const names = {};
  const todo = [];
  for (const it of items.slice(0, 200)){
    const cid = String(it.id || ''); let n = en.state === 'ready' ? en.names[cid] : null;
    if (!n && lang === 'en') n = it.name;
    if (n) names[cid] = n; else if (cid && !cid.startsWith('custom-')) todo.push(cid);
  }
  await Promise.all(todo.map(async cid => { const n = await enNameRemote(cid); if (n) names[cid] = n; }));
  for (const it of items){
    const cid = String(it.id || ''); if (!(cid in names)) continue;
    const r = metaInfo(m, names[cid]); r.enName = names[cid];
    if (STD.ids){ r.standard = STD.ids.has(cid); if (r.level === 'none' && !r.standard) r.level = 'rotated'; }
    out[cid] = r;
  }
  return {items: out, ready: true};
}
function metaStatus(){
  const m = META || {};
  const age = m.updated ? (Date.now() / 1000 - m.updated) : null;
  return {origin: m.origin, updated: m.updated || 0, ageDays: age == null ? null : Math.round(age / 864) / 100, decks: m.decks || 0,
          sources: m.sources || [], cards: Object.keys(m.cards || {}).length, running: false, msg: '', error: m.origin === 'assente' ? 'dati non trovati (cartella data/)' : '', standard: STD.state};
}

/* ---------- lettore di testo locale? ---------- */
let vendorChecked = null;
async function vendorLocal(){
  if (vendorChecked === null) vendorChecked = fetch(U('vendor/tesseract.min.js'), {method: 'HEAD'}).then(r => r.ok).catch(() => false);
  return vendorChecked;
}

/* ---------- collezione (delegata a Backend: cloud o demo locale) ---------- */
async function csv(){
  const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const rows = [['Nome','Set','Numero','Variante','Lingua','Quantità','ID TCGdex','Aggiunta il']];
  for (const c of await window.Backend.collList()) rows.push([c.name, c.setName, c.localId + (c.setTotal ? '/' + c.setTotal : ''), c.variant, c.lang, c.qty, c.cardId, c.added || '']);
  return '\ufeff' + rows.map(r => r.map(q).join(';')).join('\r\n');
}

/* ---------- router "api" (stessa interfaccia della versione col server) ---------- */
async function localApi(path, body){
  const u = new URL(path, 'http://x'), p = u.pathname, b = body || {};
  if (p === '/api/status'){
    const lang = u.searchParams.get('lang') || 'it', ix = getIndex(lang);
    getIndex('en'); loadStandard(); loadMeta();
    const v = await vendorLocal();
    return {vendor: v, vendorMsg: v ? 'ok' : 'Errore: uso internet', index: {state: ix.state, error: ix.error, count: ix.cards.length}};
  }
  if (p === '/api/identify'){
    const lang = LANGS.includes(b.lang) ? b.lang : 'it', ix = getIndex(lang);
    if (ix.state === 'loading' || ix.state === 'idle') return {loading: true};
    if (ix.state === 'error') throw new Error('Database carte non raggiungibile: ' + ix.error);
    const pairs = [];
    const num = String(b.num || '').trim(), tot = String(b.tot || '').trim();
    if (num) pairs.push([num, tot]);
    for (const s of (b.nums || []).slice(0, 40)) if (typeof s === 'string' && s.includes('/')){ const [a, c] = s.split('/', 2); pairs.push([a.trim(), c.trim()]); }
    const words = (b.words || []).slice(0, 300).map(w => String(w).slice(0, 30));
    const codes = (b.codes || []).slice(0, 40).map(c => fold(String(c)).slice(0, 10));
    const [cards, confident] = ix.identify(String(b.name || '').slice(0, 80), pairs, words, codes);
    const guess = cards.length ? {name: cards[0].name, num: cards[0].localId, tot: cards[0].setTotal || ''} : null;
    return {cards, confident, guess, numOK: cards.slice(0, 3).some(c => c.numMatch)};
  }
  if (p === '/api/meta/status'){ await loadMeta(); return metaStatus(); }
  if (p === '/api/meta/lookup'){ await loadStandard(); return metaLookup(b.cards || [], LANGS.includes(b.lang) ? b.lang : 'it'); }
  if (p === '/api/meta/refresh'){ await loadMeta(true); return {ok: true}; }
  const B = window.Backend;
  if (p === '/api/collection') return {cards: await B.collList()};
  if (p === '/api/collection/add'){
    const cardId = String(b.cardId || '').trim(); if (!cardId) throw new Error('cardId mancante');
    const variant = String(b.variant || 'Normale').slice(0, 40), qty = Math.max(1, Math.min(9999, parseInt(b.qty, 10) || 1));
    return {ok: true, card: await B.collAdd({...b, cardId}, variant, qty)};
  }
  if (p === '/api/collection/set'){ await B.collSet(String(b.key || ''), parseInt(b.qty, 10) || 0); return {ok: true}; }
  if (p === '/api/collection/update'){ await B.collUpdate(String(b.key || ''), {variant: b.variant ? String(b.variant).slice(0, 40) : null, qty: b.qty}); return {ok: true}; }
  if (p === '/api/collection/delete'){ await B.collDelete(String(b.key || '')); return {ok: true}; }
  throw new Error('non trovato');
}
/* conferma rapida: il numero letto esiste davvero E la carta ha una parola del nome letto in alto */
function confirmPair(lang, pair, headerText){
  const ix = INDEXES[lang]; if (!ix || ix.state !== 'ready') return false;
  const m = /^(\d{1,3})\/(\d{2,3})$/.exec(pair); if (!m) return false;
  const tot = parseInt(m[2], 10), hw = new Set(nameWords(headerText));
  if (!hw.size) return false;
  for (const i of (ix.byLocal.get(normNum(m[1])) || [])){
    const st = ix.sets[ix.cards[i][4]] || {};
    if (st.official !== tot && st.total !== tot) continue;
    if (nameWords(ix.cards[i][2]).some(w => hw.has(w))) return true;
  }
  return false;
}
/* il numero letto esiste davvero in un set con quel totale? */
function plausible(lang, pair){
  const ix = INDEXES[lang]; if (!ix || ix.state !== 'ready') return false;
  const m = /^(\d{1,3})\/(\d{2,3})$/.exec(pair); if (!m) return false;
  const tot = parseInt(m[2], 10);
  for (const i of (ix.byLocal.get(normNum(m[1])) || [])){ const st = ix.sets[ix.cards[i][4]] || {}; if (st.official === tot || st.total === tot) return true; }
  return false;
}
window.localApi = localApi; window.Engine = {csv, vendorLocal, getIndex, confirmPair, plausible};
})();
