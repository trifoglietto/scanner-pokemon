/* Accesso, utenti e collezione. Due modi:
   - cloud: Supabase (config.js compilato)  -> utenti veri, dati sul server, ovunque
   - local: DEMO nel browser (config.js vuoto) -> stessa interfaccia, ma NON sicuro e dati solo qui */
(() => {
'use strict';
const CFG = window.APP_CONFIG || {};
const now = () => Math.floor(Date.now() / 1000);
const emailOf = u => String(u).trim().toLowerCase() + '@scanner.local';
const cleanName = u => String(u || '').trim().toLowerCase();
const USER_RE = /^[a-z0-9_.-]{3,30}$/;
const MSG = {
  badName: 'Nome utente: 3-30 caratteri tra lettere minuscole, numeri, . _ -',
  shortPw: 'La password deve avere almeno 6 caratteri',
};
const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch(e){ return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch(e){ throw new Error('Memoria del browser piena'); } };
const lsDel = k => { try { localStorage.removeItem(k); } catch(e){} };

/* ===================================================== CLOUD (Supabase) */
const fromRow = r => ({key: r.key, cardId: r.card_id, variant: r.variant, qty: r.qty, name: r.name, setName: r.set_name,
  setTotal: r.set_total, localId: r.local_id, image: r.image, lang: r.lang, added: r.added});
const eq = v => 'eq.' + encodeURIComponent(v);

class Cloud {
  constructor(url, key){ this.mode = 'cloud'; this.url = url.replace(/\/+$/, ''); this.key = key; this.sess = null; this.user = null; }
  async req(path, o = {}){
    const auth = o.auth !== false;
    if (auth) await this.fresh();
    const h = {apikey: this.key, 'Content-Type': 'application/json', Authorization: 'Bearer ' + ((auth && this.sess) ? this.sess.access_token : this.key), ...(o.headers || {})};
    let r;
    try { r = await fetch(this.url + path, {method: o.method || 'GET', headers: h, body: o.body === undefined ? undefined : JSON.stringify(o.body)}); }
    catch(e){ throw new Error('Server non raggiungibile: controlla la connessione'); }
    const txt = await r.text(); let j = null; try { j = txt ? JSON.parse(txt) : null; } catch(e){}
    if (!r.ok){
      let m = (j && (j.message || j.error_description || j.msg || j.error)) || ('Errore ' + r.status);
      if (/invalid login credentials/i.test(m)) m = 'Nome utente o password non corretti';
      if (r.status === 401 && !/password|credenz/i.test(m)) m = 'Sessione scaduta: accedi di nuovo';
      throw new Error(m);
    }
    return j;
  }
  save(){ this.sess ? lsSet('scanner-session', this.sess) : lsDel('scanner-session'); }
  setSession(t){ this.sess = {access_token: t.access_token, refresh_token: t.refresh_token, expires_at: now() + (t.expires_in || 3600), uid: (t.user || {}).id}; this.save(); }
  async fresh(){
    if (!this.sess || this.sess.expires_at - now() > 60) return;
    try { this.setSession(await this.req('/auth/v1/token?grant_type=refresh_token', {method: 'POST', auth: false, body: {refresh_token: this.sess.refresh_token}})); }
    catch(e){ this.sess = null; this.user = null; this.save(); throw new Error('Sessione scaduta: accedi di nuovo'); }
  }
  async loadProfile(){
    const rows = await this.req('/rest/v1/profiles?select=*&id=' + eq(this.sess.uid));
    if (!rows || !rows[0]) throw new Error('Profilo non trovato');
    const p = rows[0];
    this.user = {id: p.id, username: p.username, role: p.role, mustChange: !!p.must_change_password, hasCodes: !!p.has_codes};
    return this.user;
  }
  async init(){
    this.sess = lsGet('scanner-session', null);
    if (!this.sess) return null;
    try { await this.fresh(); return await this.loadProfile(); } catch(e){ this.sess = null; this.save(); return null; }
  }
  async login(u, p){
    if (!cleanName(u) || !p) throw new Error('Inserisci nome utente e password');
    this.setSession(await this.req('/auth/v1/token?grant_type=password', {method: 'POST', auth: false, body: {email: emailOf(u), password: p}}));
    return this.loadProfile();
  }
  async signupOpen(){ try { return (await this.rpc('signup_status', {}, false)) === true; } catch(e){ return false; } }
  async setSignup(open){ await this.rpc('admin_set_signup', {p_open: !!open}); }
  async register(u, p){ await this.rpc('register_user', {p_username: cleanName(u), p_password: p}, false); return this.login(u, p); }
  async logout(){ try { await this.req('/auth/v1/logout', {method: 'POST'}); } catch(e){} this.sess = null; this.user = null; this.save(); }
  rpc(name, args, auth){ return this.req('/rest/v1/rpc/' + name, {method: 'POST', body: args || {}, auth}); }
  async changePassword(pw){ await this.rpc('change_my_password', {p_new: pw}); await this.loadProfile(); }
  async makeCodes(){ const c = await this.rpc('make_recovery_codes'); await this.loadProfile(); return c; }
  recover(u, code, pw){ return this.rpc('recover_password', {p_username: cleanName(u), p_code: code, p_new: pw}, false); }
  async listUsers(){ return (await this.req('/rest/v1/profiles?select=id,username,role,must_change_password,created_at&order=created_at.asc')).map(p => ({id: p.id, username: p.username, role: p.role, mustChange: p.must_change_password, created: p.created_at})); }
  async createUser(u, pw, role){ await this.rpc('admin_create_user', {p_username: cleanName(u), p_password: pw, p_role: role}); }
  async setRole(id, role){ await this.rpc('admin_set_role', {p_id: id, p_role: role}); }
  async deleteUser(id){ await this.rpc('admin_delete_user', {p_id: id}); }
  async resetPassword(id, pw){ await this.rpc('admin_reset_password', {p_id: id, p_password: pw}); }
  /* collezione */
  async collList(){
    const all = [];
    for (let off = 0; ; off += 1000){
      const rows = await this.req(`/rest/v1/collection?select=*&order=set_name.asc,local_id.asc,variant.asc&limit=1000&offset=${off}`);
      all.push(...rows); if (rows.length < 1000) break;
    }
    return all.map(fromRow);
  }
  async collGet(key){ const r = await this.req('/rest/v1/collection?select=*&key=' + eq(key)); return r && r[0] ? fromRow(r[0]) : null; }
  async collAdd(c, variant, qty){
    const key = c.cardId + '|' + variant, cur = await this.collGet(key);
    if (cur){ await this.req('/rest/v1/collection?key=' + eq(key), {method: 'PATCH', body: {qty: Math.min(9999, cur.qty + qty)}}); return {...cur, qty: Math.min(9999, cur.qty + qty)}; }
    const img = String(c.image || '');
    const row = {user_id: this.user.id, key, card_id: c.cardId, variant, qty, name: String(c.name || '').slice(0, 120), set_name: String(c.setName || '').slice(0, 120),
      set_total: c.setTotal ? parseInt(c.setTotal, 10) || null : null, local_id: String(c.localId || '').slice(0, 20),
      image: (img.startsWith('https://') || (img.startsWith('data:image/jpeg;base64,') && img.length < 90000)) ? img : null,
      lang: String(c.lang || 'it').slice(0, 5), added: new Date().toISOString().slice(0, 16).replace('T', ' ')};
    const r = await this.req('/rest/v1/collection', {method: 'POST', body: row, headers: {Prefer: 'return=representation'}});
    return fromRow(r[0]);
  }
  async collSet(key, qty){
    if (qty <= 0) return this.collDelete(key);
    await this.req('/rest/v1/collection?key=' + eq(key), {method: 'PATCH', body: {qty: Math.min(9999, qty)}});
  }
  async collUpdate(key, ch){      // ch = {variant, qty}
    const cur = await this.collGet(key); if (!cur) throw new Error('Carta non trovata');
    const variant = ch.variant || cur.variant, qty = Math.max(1, Math.min(9999, parseInt(ch.qty, 10) || cur.qty));
    const nk = cur.cardId + '|' + variant;
    if (nk === key){ await this.req('/rest/v1/collection?key=' + eq(key), {method: 'PATCH', body: {qty}}); return; }
    const other = await this.collGet(nk);
    if (other){ await this.req('/rest/v1/collection?key=' + eq(nk), {method: 'PATCH', body: {qty: Math.min(9999, other.qty + qty)}}); await this.collDelete(key); }
    else await this.req('/rest/v1/collection?key=' + eq(key), {method: 'PATCH', body: {key: nk, variant, qty}});
  }
  async collDelete(key){ await this.req('/rest/v1/collection?key=' + eq(key), {method: 'DELETE'}); }
}

/* ===================================================== DEMO LOCALE (solo nel browser) */
function sha256(str){      // implementazione compatta (funziona anche senza HTTPS)
  const K = new Uint32Array(64), H = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
  const isP = n => { for (let i = 2; i * i <= n; i++) if (n % i === 0) return false; return true; };
  for (let n = 2, i = 0; i < 64; n++) if (isP(n)){ K[i++] = (Math.cbrt(n) % 1) * 4294967296; }
  const b = new TextEncoder().encode(str), l = b.length, pad = new Uint8Array(((l + 9 + 63) >> 6) << 6);
  pad.set(b); pad[l] = 0x80; new DataView(pad.buffer).setUint32(pad.length - 4, l * 8, false); new DataView(pad.buffer).setUint32(pad.length - 8, Math.floor(l * 8 / 4294967296), false);
  const w = new Uint32Array(64), rr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let o = 0; o < pad.length; o += 64){
    const dv = new DataView(pad.buffer, o, 64); for (let i = 0; i < 16; i++) w[i] = dv.getUint32(i * 4, false);
    for (let i = 16; i < 64; i++){ const s0 = rr(w[i-15],7) ^ rr(w[i-15],18) ^ (w[i-15] >>> 3), s1 = rr(w[i-2],17) ^ rr(w[i-2],19) ^ (w[i-2] >>> 10); w[i] = (w[i-16] + s0 + w[i-7] + s1) | 0; }
    let [a, bb, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++){
      const S1 = rr(e,6) ^ rr(e,11) ^ rr(e,25), ch = (e & f) ^ (~e & g), t1 = (h + S1 + ch + K[i] + w[i]) | 0;
      const S0 = rr(a,2) ^ rr(a,13) ^ rr(a,22), mj = (a & bb) ^ (a & c) ^ (bb & c), t2 = (S0 + mj) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = bb; bb = a; a = (t1 + t2) | 0;
    }
    H[0] += a; H[1] += bb; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  return [...H].map(x => (x >>> 0).toString(16).padStart(8, '0')).join('');
}
const rnd = n => { const a = new Uint8Array(n); (self.crypto || window.crypto).getRandomValues(a); return a; };
const hex = a => [...a].map(x => x.toString(16).padStart(2, '0')).join('');
const stretch = (pw, salt) => { let h = sha256(salt + ':' + pw); for (let i = 0; i < 3000; i++) h = sha256(h + salt); return h; };
const uuid = () => { const h = hex(rnd(16)); return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`; };
const CODE_ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

class Local {
  constructor(){ this.mode = 'local'; this.user = null; }
  users(){ return lsGet('demo-users', []); }
  saveUsers(u){ lsSet('demo-users', u); }
  seed(){
    if (this.users().length) return;
    const salt = hex(rnd(8));
    this.saveUsers([{id: uuid(), username: 'admin', role: 'admin', salt, hash: stretch('admin', salt), mustChange: true, codes: [], created: new Date().toISOString()}]);
  }
  pub(u){ return {id: u.id, username: u.username, role: u.role, mustChange: !!u.mustChange, hasCodes: u.codes.length > 0}; }
  async init(){ this.seed(); const id = lsGet('demo-session', null); const u = this.users().find(x => x.id === id); this.user = u ? this.pub(u) : null; return this.user; }
  async login(name, pw){
    this.seed(); name = cleanName(name);
    const u = this.users().find(x => x.username === name);
    if (!u || stretch(pw || '', u.salt) !== u.hash) throw new Error('Nome utente o password non corretti');
    lsSet('demo-session', u.id); this.user = this.pub(u); return this.user;
  }
  async signupOpen(){ return lsGet('demo-signup', true) !== false; }
  async setSignup(open){ this.admin(); lsSet('demo-signup', !!open); }
  async register(name, pw){
    this.seed(); name = cleanName(name);
    if (!(await this.signupOpen())) throw new Error('Le registrazioni sono chiuse: chiedi a un admin di creare il tuo utente');
    if (!USER_RE.test(name)) throw new Error(MSG.badName);
    if (String(pw || '').length < 6) throw new Error(MSG.shortPw);
    const us = this.users(); if (us.some(u => u.username === name)) throw new Error('Nome utente già esistente');
    const salt = hex(rnd(8)); const u = {id: uuid(), username: name, role: 'user', salt, hash: stretch(pw, salt), mustChange: false, codes: [], created: new Date().toISOString()};
    us.push(u); this.saveUsers(us); lsSet('demo-session', u.id); this.user = this.pub(u); return this.user;
  }
  async logout(){ lsDel('demo-session'); this.user = null; }
  me(){ const us = this.users(), i = us.findIndex(x => x.id === (this.user || {}).id); if (i < 0) throw new Error('Non hai effettuato l\'accesso'); return [us, i]; }
  setPw(u, pw){ if (String(pw || '').length < 6) throw new Error(MSG.shortPw); u.salt = hex(rnd(8)); u.hash = stretch(pw, u.salt); }
  async changePassword(pw){ const [us, i] = this.me(); this.setPw(us[i], pw); us[i].mustChange = false; this.saveUsers(us); this.user = this.pub(us[i]); }
  async makeCodes(){
    const [us, i] = this.me(), codes = [];
    us[i].codes = [];
    for (let j = 0; j < 8; j++){
      const b = rnd(8); let c = ''; for (let k = 0; k < 8; k++){ c += CODE_ALPHA[b[k] % 32]; if (k === 3) c += '-'; }
      codes.push(c); const salt = hex(rnd(4)); us[i].codes.push({salt, hash: sha256(salt + c), used: false});
    }
    this.saveUsers(us); this.user = this.pub(us[i]); return codes;
  }
  async recover(name, code, pw){
    if (String(pw || '').length < 6) throw new Error(MSG.shortPw);
    name = cleanName(name).slice(0, 40); const att = lsGet('demo-attempts', {}), a = att[name];
    if (a && a.fails >= 5 && Date.now() - a.first < 15 * 60e3) return 'locked';
    const us = this.users(), u = us.find(x => x.username === name), cd = String(code || '').trim().toUpperCase();
    const c = u && u.codes.find(x => !x.used && sha256(x.salt + cd) === x.hash);
    if (c){ c.used = true; this.setPw(u, pw); u.mustChange = false; this.saveUsers(us); delete att[name]; lsSet('demo-attempts', att); return 'ok'; }
    att[name] = (a && Date.now() - a.first < 15 * 60e3) ? {fails: a.fails + 1, first: a.first} : {fails: 1, first: Date.now()};
    lsSet('demo-attempts', att); return 'invalid';
  }
  admin(){ if (!this.user || this.user.role !== 'admin') throw new Error('Solo gli admin possono farlo'); }
  async listUsers(){ this.admin(); return this.users().map(u => ({id: u.id, username: u.username, role: u.role, mustChange: !!u.mustChange, created: u.created})); }
  async createUser(name, pw, role){
    this.admin(); name = cleanName(name);
    if (!USER_RE.test(name)) throw new Error(MSG.badName);
    if (String(pw || '').length < 6) throw new Error(MSG.shortPw);
    if (!['admin', 'user'].includes(role)) throw new Error('Ruolo non valido');
    const us = this.users(); if (us.some(u => u.username === name)) throw new Error('Nome utente già esistente');
    const salt = hex(rnd(8)); us.push({id: uuid(), username: name, role, salt, hash: stretch(pw, salt), mustChange: true, codes: [], created: new Date().toISOString()}); this.saveUsers(us);
  }
  async setRole(id, role){
    this.admin(); const us = this.users(), u = us.find(x => x.id === id); if (!u) throw new Error('Utente non trovato');
    if (!['admin', 'user'].includes(role)) throw new Error('Ruolo non valido');
    if (role === 'user' && u.role === 'admin' && us.filter(x => x.role === 'admin').length <= 1) throw new Error('Deve restare almeno un admin');
    u.role = role; this.saveUsers(us); if (id === this.user.id) this.user = this.pub(u);
  }
  async deleteUser(id){
    this.admin(); if (id === this.user.id) throw new Error('Non puoi eliminare il tuo stesso utente');
    const us = this.users(), u = us.find(x => x.id === id); if (!u) throw new Error('Utente non trovato');
    if (u.role === 'admin' && us.filter(x => x.role === 'admin').length <= 1) throw new Error('Deve restare almeno un admin');
    this.saveUsers(us.filter(x => x.id !== id)); lsDel('demo-coll-' + id);
  }
  async resetPassword(id, pw){ this.admin(); const us = this.users(), u = us.find(x => x.id === id); if (!u) throw new Error('Utente non trovato'); this.setPw(u, pw); u.mustChange = true; this.saveUsers(us); }
  /* collezione */
  ck(){ return 'demo-coll-' + this.user.id; }
  load(){ return lsGet(this.ck(), {}); }
  async collList(){ return Object.values(this.load()).sort((a, b) => ((a.setName || '') + (a.localId || '') + a.variant).localeCompare((b.setName || '') + (b.localId || '') + b.variant)); }
  async collAdd(c, variant, qty){
    const d = this.load(), key = c.cardId + '|' + variant;
    if (d[key]) d[key].qty = Math.min(9999, d[key].qty + qty);
    else { const img = String(c.image || '');
      d[key] = {key, cardId: c.cardId, variant, qty, name: String(c.name || '').slice(0, 120), setName: String(c.setName || '').slice(0, 120), setTotal: c.setTotal || null,
        localId: String(c.localId || '').slice(0, 20), image: (img.startsWith('https://') || (img.startsWith('data:image/jpeg;base64,') && img.length < 90000)) ? img : null,
        lang: String(c.lang || 'it').slice(0, 5), added: new Date().toISOString().slice(0, 16).replace('T', ' ')}; }
    lsSet(this.ck(), d); return d[key];
  }
  async collSet(key, qty){ const d = this.load(); if (!d[key]) throw new Error('Carta non trovata'); if (qty <= 0) delete d[key]; else d[key].qty = Math.min(9999, qty); lsSet(this.ck(), d); }
  async collUpdate(key, ch){
    const d = this.load(), cur = d[key]; if (!cur) throw new Error('Carta non trovata');
    const variant = ch.variant || cur.variant, qty = Math.max(1, Math.min(9999, parseInt(ch.qty, 10) || cur.qty)), nk = cur.cardId + '|' + variant;
    if (nk === key){ cur.qty = qty; }
    else { delete d[key]; if (d[nk]) d[nk].qty = Math.min(9999, d[nk].qty + qty); else d[nk] = {...cur, key: nk, variant, qty}; }
    lsSet(this.ck(), d);
  }
  async collDelete(key){ const d = this.load(); delete d[key]; lsSet(this.ck(), d); }
}

window.Backend = (CFG.supabaseUrl && CFG.supabaseKey) ? new Cloud(CFG.supabaseUrl, CFG.supabaseKey) : new Local();
window.__sha256 = sha256;
})();
