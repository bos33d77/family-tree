// تطبيق شجرة العائلة — الواجهة والمنطق
import * as fb from './fb.js';
import { firebaseConfig, enablePhoneLogin, enableEmailLogin, enableGoogleLogin } from './firebase-config.js';

/* ================= أدوات عامة ================= */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const N = s => String(s || '').replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, '');
const STOP = ['بن', 'ابن', 'بنت'];
const num = n => Number(n).toLocaleString('ar-SA');
const ms = x => (x && x.toMillis ? x.toMillis() : +x || 0);
const when = t => new Date(ms(t)).toLocaleString('ar-SA', { dateStyle: 'medium', timeStyle: 'short' });
let seq = 0;
const rid = () => fb.newId();
const fem = p => !!p && p.gender === 'f';
const nv = v => (v === false || v == null ? '' : v); // يعتبر الفارغ وغير المحدد و«لا» شيئاً واحداً عند المقارنة
const g = (p, m, f) => (fem(p) ? f : m);
const ROLE = { admin: 'مشرف', editor: 'مساهم', viewer: 'مشاهد' };
const LS = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} } };

function toast(t) { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(e._t); e._t = setTimeout(() => e.classList.remove('on'), 3000); }
function applyTheme() { const t = LS.get('theme') || 'auto'; if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t; }
applyTheme();

/* ================= الحالة ================= */
const S = {
  user: null, screen: 'loading', myTrees: [], treeId: null, tree: {}, role: 'viewer',
  members: new Map(), base: new Map(), props: [], P: new Map(), kidsOf: new Map(), dcm: new Map(),
  unsub: [], loaded: false, joinCode: null,
  chunkCount: new Map(), photos: new Map(), pchunkOf: new Map(), pcount: new Map(), storage: 0
};
const ui = { fam: -1, searchAll: false, tab: 'tree', view: LS.get('view') || 'family', focus: null, fUp: 3, fexp: new Set(), addMode: LS.get('addMode') !== '0', root: null, exp: new Set(), q: '', rel: [null, null], sheet: null, cardId: null, inited: false, openWhen: null, last: null, cz: null, dragged: false };

/* ================= نموذج البيانات ================= */
function applyLocal(M, ops, pending) {
  for (const o of ops) {
    if (o.op === 'add') M.set(o.id, { ...o.data, id: o.id, pending });
    else if (o.op === 'patch') { const p = M.get(o.id); if (p) M.set(o.id, { ...p, ...o.data, pending: pending || p.pending }); }
    else if (o.op === 'spouse') { for (const [x, y] of [[o.a, o.b], [o.b, o.a]]) { const p = M.get(x); if (p) M.set(x, { ...p, spouses: [...new Set([...(p.spouses || []), y])] }); } }
    else if (o.op === 'unspouse') { for (const [x, y] of [[o.a, o.b], [o.b, o.a]]) { const p = M.get(x); if (p) M.set(x, { ...p, spouses: (p.spouses || []).filter(s => s !== y) }); } }
    else if (o.op === 'del') { M.delete(o.id); for (const [k, p] of M) if ((p.spouses || []).includes(o.id)) M.set(k, { ...p, spouses: p.spouses.filter(s => s !== o.id) }); }
  }
}
function rebuild() {
  S.P = new Map([...S.base].map(([k, v]) => [k, S.storage === 2 ? { ...v, photo: S.photos.get(k) || null } : { ...v }]));
  if (S.role === 'editor') for (const it of S.props) applyLocal(S.P, it.ops || [], true);
  S.kidsOf = new Map(); S.dcm = new Map();
  for (const p of S.P.values()) for (const k of [p.fatherId, p.motherId]) if (k && S.P.has(k)) { if (!S.kidsOf.has(k)) S.kidsOf.set(k, []); S.kidsOf.get(k).push(p); }
  for (const a of S.kidsOf.values()) a.sort((x, y) => (x.at || 0) - (y.at || 0));
  if (!ui.inited && S.P.size) { ui.inited = true; const r = roots()[0]; if (r) { ui.exp.add(r.id); for (const k of S.kidsOf.get(r.id) || []) ui.exp.add(k.id); } }
  if (ui.openWhen && S.P.has(ui.openWhen)) { const id = ui.openWhen; ui.openWhen = null; revealPath(id); renderTree(true); openCard(id); return; }
  renderTree();
  if (ui.sheet === 'card') S.P.has(ui.cardId) ? openCard(ui.cardId) : closeSheet();
}
const P = id => S.P.get(id);
function revealPath(id) { let c = P(id), i = 0; while (c && i < 40) { const f = P(c.fatherId) || P(c.motherId); if (f) ui.exp.add(f.id); c = f; i++; } }
function famOf(p) { let c = p, i = 0; while (c && i < 30) { if (c.family) return c.family; c = P(c.fatherId); i++; } return ''; }
const hid = p => fem(p) && S.tree.hideFemNames && S.role === 'viewer';
function shown(p) { if (!p) return 'غير معروف'; if (hid(p)) { const f = P(p.fatherId); return f ? 'كريمة ' + f.name : '—'; } return p.name || '—'; }
function nasab(p, d = 3) { if (!p) return ''; if (hid(p)) return shown(p); let s = p.name, c = p, i = 0; while (i < d) { const f = P(c.fatherId); if (!f) break; s += (i === 0 && fem(p) ? ' بنت ' : ' بن ') + f.name; c = f; i++; } const fm = famOf(p); return fm ? s + ' ' + fm : s; }
function skey(p) { const a = [p.name]; let c = p, i = 0; while (i < 6) { const f = P(c.fatherId); if (!f) break; a.push(f.name); c = f; i++; } return N(a.join('') + famOf(p)); }
function dc(id) { if (S.dcm.has(id)) return S.dcm.get(id); const seen = new Set(), st = [id]; while (st.length) { const c = st.pop(); for (const k of S.kidsOf.get(c) || []) if (!seen.has(k.id) && k.id !== id) { seen.add(k.id); st.push(k.id); } } S.dcm.set(id, seen.size); return seen.size; }
function roots() { const r = [...S.P.values()].filter(p => !S.P.has(p.fatherId) && !S.P.has(p.motherId) && (p.gender === 'm' || !(p.spouses || []).some(s => S.P.has(s)))); const R = S.myRoot && S.P.has(S.myRoot) ? S.myRoot : S.tree.rootId; if (R && S.P.has(R) && !r.some(x => x.id === R)) r.unshift(P(R)); r.sort((a, b) => (b.id === R) - (a.id === R) || dc(b.id) - dc(a.id)); return r; }
const photoOf = p => (p && typeof p.photo === 'string' && p.photo.startsWith('data:image/') && !(fem(p) && S.tree.hideFemPhotos) ? p.photo : null);
function av(p, s = 40) {
  const ph = photoOf(p), st = `style="width:${s}px;height:${s}px"`, c = 'av ' + (fem(p) ? 'f' : 'm');
  if (ph) return `<span class="${c}" ${st}><img src="${esc(ph)}" alt=""></span>`;
  return `<span class="${c}" ${st}><svg viewBox="0 0 40 40" aria-hidden="true">${fem(p) ? '<path class="hair" d="M9 22c0-11 4-15 11-15s11 4 11 15c0 5-3 8-3 8H12s-3-3-3-8z"/>' : ''}<circle cx="20" cy="16" r="7"/><path d="M6 38c1-8 7-12 14-12s13 4 14 12z"/></svg></span>`;
}
const canW = () => S.role === 'admin' || S.role === 'editor';
const isAdmin = () => S.role === 'admin';
const tp = sub => `trees/${S.treeId}/${sub}`;

/* ================= الكتابة ================= */
function opsToBatch(ops) {
  if (S.storage === 2) return opsToChunks(ops);
  const out = [], known = new Set(S.base.keys());
  for (const o of ops) {
    if (o.op === 'add') { out.push({ t: 'set', path: tp('people/' + o.id), data: o.data }); known.add(o.id); }
    else if (o.op === 'patch') { if (known.has(o.id)) out.push({ t: 'update', path: tp('people/' + o.id), data: o.data }); }
    else if (o.op === 'spouse') { for (const [x, y] of [[o.a, o.b], [o.b, o.a]]) if (known.has(x)) out.push({ t: 'update', path: tp('people/' + x), data: { spouses: fb.arrayUnion(y) } }); }
    else if (o.op === 'unspouse') { for (const [x, y] of [[o.a, o.b], [o.b, o.a]]) if (known.has(x)) out.push({ t: 'update', path: tp('people/' + x), data: { spouses: fb.arrayRemove(y) } }); }
    else if (o.op === 'del') { for (const p of S.base.values()) if (p.id !== o.id && (p.spouses || []).includes(o.id)) out.push({ t: 'update', path: tp('people/' + p.id), data: { spouses: fb.arrayRemove(o.id) } }); out.push({ t: 'delete', path: tp('people/' + o.id) }); known.delete(o.id); }
  }
  return out;
}
async function submit(ops, summary) {
  try {
    if (isAdmin()) { await fb.batch(opsToBatch(ops)); toast('تم الحفظ'); return true; }
    if (S.role === 'editor') { await fb.set(tp('proposals/' + rid()), { by: S.user.uid, byName: myName(), ops, summary, at: Date.now() }); toast('أُرسل للمشرف للموافقة'); return true; }
  } catch (e) { console.error(e); toast(e && e.code === 'permission-denied' ? 'ليست لديك صلاحية لهذا الإجراء' : 'تعذّر الحفظ، تحقق من الاتصال'); }
  return false;
}
const mk = (name, gender, fatherId, family) => ({ name, gender, fatherId: fatherId || null, motherId: null, family: family || '', spouses: [], at: Date.now() + (seq++), by: S.user ? S.user.uid : '' });
const myName = () => (S.user && (S.user.displayName || S.user.phoneNumber || S.user.email)) || 'عضو';

/* ---------- الحفظ المجمّع: كل ~٣٠٠ شخص في مستند، والصور في مستندات منفصلة ---------- */
const CAP = 300, PCAP = 40;
function opsToChunks(ops, fresh) {
  const loc = new Map(fresh ? [] : [...S.base].map(([k, v]) => [k, v._c]));
  const counts = new Map(fresh ? [] : S.chunkCount), pcounts = new Map(fresh ? [] : S.pcount), ploc = new Map(fresh ? [] : S.pchunkOf);
  const M = new Map(fresh ? [] : [...S.base].map(([k, v]) => [k, { spouses: v.spouses || [] }]));
  const newId = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const alloc = (cnt, cap, pre) => { for (const [c, n] of cnt) if (n < cap) { cnt.set(c, n + 1); return c; } const c = newId(pre); cnt.set(c, 1); return c; };
  const W = new Map(), PW = new Map();
  const dels = new Set();
  const put = (c, pid, obj) => { if (!c) return; if (!W.has(c)) W.set(c, {}); const m = W.get(c); if (obj === null) { dels.add(pid); m[pid] = fb.deleteField(); return; } if (dels.has(pid)) { dels.delete(pid); m[pid] = {}; } m[pid] = Object.assign(m[pid] || {}, obj); };
  const putPhoto = (pid, v) => { let c = ploc.get(pid); if (!c) { if (!v) return; c = alloc(pcounts, PCAP, 'p'); ploc.set(pid, c); } if (!PW.has(c)) PW.set(c, {}); PW.get(c)[pid] = v || fb.deleteField(); };
  const setSp = (x, arr) => { if (!loc.has(x)) return; M.set(x, { spouses: arr }); put(loc.get(x), x, { spouses: arr }); };
  for (const o of ops) {
    if (o.op === 'add') { const c = alloc(counts, CAP, 'c'); loc.set(o.id, c); const { photo, id, _c, pending, ...rest } = o.data; put(c, o.id, rest); M.set(o.id, { spouses: rest.spouses || [] }); if (photo) putPhoto(o.id, photo); }
    else if (o.op === 'patch') { if (!loc.has(o.id)) continue; const { photo, ...rest } = o.data; if (Object.keys(rest).length) put(loc.get(o.id), o.id, rest); if ('photo' in o.data) putPhoto(o.id, photo); if (rest.spouses) M.set(o.id, { spouses: rest.spouses }); }
    else if (o.op === 'spouse') { for (const [x, y] of [[o.a, o.b], [o.b, o.a]]) { const s = (M.get(x) || {}).spouses || []; if (!s.includes(y)) setSp(x, [...s, y]); } }
    else if (o.op === 'unspouse') { for (const [x, y] of [[o.a, o.b], [o.b, o.a]]) { const s = (M.get(x) || {}).spouses || []; if (s.includes(y)) setSp(x, s.filter(z => z !== y)); } }
    else if (o.op === 'del') { for (const [x, v] of M) if (x !== o.id && (v.spouses || []).includes(o.id)) setSp(x, v.spouses.filter(z => z !== o.id)); if (loc.has(o.id)) put(loc.get(o.id), o.id, null); if (ploc.has(o.id)) putPhoto(o.id, null); loc.delete(o.id); M.delete(o.id); }
  }
  return [...[...W].map(([c, people]) => ({ t: 'set', path: tp('chunks/' + c), data: { people }, merge: true })), ...[...PW].map(([c, photos]) => ({ t: 'set', path: tp('photos/' + c), data: { photos }, merge: true }))];
}
let dataUnsub = [];
function subscribeData(storage) {
  dataUnsub.forEach(u => u && u()); dataUnsub = []; S.storage = storage; S.loaded = false;
  if (storage === 2) {
    let chunks = new Map();
    dataUnsub.push(fb.watchCol(tp('chunks'), r => {
      chunks = new Map(r.map(d => [d.id, d.people || {}]));
      const B = new Map(); S.chunkCount = new Map();
      for (const [c, people] of chunks) { let n = 0; for (const [pid, d] of Object.entries(people)) { if (!d) continue; B.set(pid, { ...d, id: pid, _c: c }); n++; } S.chunkCount.set(c, n); }
      S.base = B; S.loaded = true; rebuild();
    }, e => console.error(e)));
    dataUnsub.push(fb.watchCol(tp('photos'), r => {
      S.photos = new Map(); S.pchunkOf = new Map(); S.pcount = new Map();
      for (const d of r) { let n = 0; for (const [pid, v] of Object.entries(d.photos || {})) { if (!v) continue; S.photos.set(pid, v); S.pchunkOf.set(pid, d.id); n++; } S.pcount.set(d.id, n); }
      if (S.loaded) rebuild();
    }, () => {}));
  } else dataUnsub.push(fb.watchCol(tp('people'), r => { S.base = new Map(r.map(p => [p.id, p])); S.loaded = true; rebuild(); }, e => console.error(e)));
}
async function migrateStorage() {
  if (S.storage === 2) return;
  const people = [...S.base.values()];
  const ops = opsToChunks(people.map(p => ({ op: 'add', id: p.id, data: { ...p } })), true);
  try {
    toast('جارٍ نقل البيانات…');
    await fb.batch(ops);
    await fb.update('trees/' + S.treeId, { storage: 2 });
    await fb.batch(people.map(p => ({ t: 'delete', path: tp('people/' + p.id) })));
    toast(`تم تحسين الحفظ لـ ${num(people.length)} شخصاً ✓`);
  } catch (e) { console.error(e); toast('تعذّر النقل. تأكد من تحديث قواعد الحماية ثم حاول مجدداً'); }
}

/* ================= محرك الأسماء الذكي ================= */
function parse(text) {
  const t = String(text || '').replace(/[ً-ْـ]/g, '').replace(/[،,.]/g, ' ').trim().split(/\s+/).filter(w => w && !STOP.includes(w));
  const out = [];
  for (let i = 0; i < t.length; i++) {
    let w = t[i];
    if (/^(عبد|ابو|أبو)$/.test(w) && t[i + 1]) w += t[++i];
    else if (t[i + 1] && /^(الدين|الله)$/.test(t[i + 1]) && !/^ال/.test(w)) w += ' ' + t[++i];
    out.push(w);
  }
  let family = ''; if (out.length >= 2 && /^ال/.test(out[out.length - 1])) family = out.pop();
  return { chain: out, family };
}
function plan(text, gender, choice = null) {
  const { chain, family } = parse(text); if (!chain.length) return null;
  const people = [...S.P.values()];
  const anc = (p, rest) => { let c = p, s = 0; for (const nm of rest) { const f = P(c.fatherId); if (!f) break; if (N(f.name) !== N(nm)) return null; s++; c = f; } return { s, top: c }; };
  const fo = p => { if (!family) return true; const f = famOf(p); return !f || N(f) === N(family); };
  const famExact = p => !!family && N(famOf(p)) === N(family);
  const find = (i, gd) => people.filter(p => p.gender === gd && N(p.name) === N(chain[i]) && fo(p)).map(p => { const a = anc(p, chain.slice(i + 1)); return a && { p, ...a }; }).filter(Boolean);
  const full = find(0, gender).filter(x => x.s === chain.length - 1 && (chain.length > 1 || (family && famOf(x.p))));
  const dup = full[0] || null, dups = full.map(x => x.p);
  let k = -1, cands = [];
  for (let i = 1; i < chain.length; i++) { const c = find(i, 'm'); if (c.length) { k = i; cands = c.sort((x, y) => (famExact(y.p) - famExact(x.p)) || (y.s - x.s) || (dc(y.p.id) - dc(x.p.id))); break; } }
  // الافتراضي: الربط فقط إذا تطابقت العائلة أو اسم الجد؛ وإلا شخص جديد
  const defIdx = cands.length && (famExact(cands[0].p) || cands[0].s > 0) ? 0 : -1;
  const sel = choice == null ? defIdx : choice;
  const kFound = k;
  if (sel < 0 || sel >= cands.length) k = -1;
  const allCands = cands;
  const ops = []; let steps = [], fam = family, parent = null, selfId = null;
  const below = n => { for (let j = n - 1; j >= 0; j--) { const id = rid(); ops.push({ op: 'add', id, data: mk(chain[j], j === 0 ? gender : 'm', parent, fam) }); parent = id; if (j === 0) selfId = id; } };
  if (k > 0) {
    const sel_ = cands[sel]; const sel2 = sel_; fam = fam || famOf(sel2.p);
    const extra = chain.slice(k + 1 + sel2.s); let top = null;
    for (let j = extra.length - 1; j >= 0; j--) { const id = rid(); ops.push({ op: 'add', id, data: mk(extra[j], 'm', top, fam) }); top = id; }
    if (top) ops.push({ op: 'patch', id: sel2.top.id, data: { fatherId: top } });
    const ex = []; let c = sel2.p; for (let j = 0; j <= sel2.s && c; j++) { ex.push({ n: c.name, old: 1 }); c = P(c.fatherId); }
    steps = [...chain.slice(0, k).map(n => ({ n, old: 0 })), ...ex, ...extra.map(n => ({ n, old: 0 }))];
    parent = sel2.p.id; below(k);
  } else { steps = chain.map(n => ({ n, old: 0 })); below(chain.length); }
  return { ops, selfId, steps, dup, dups, cands: allCands, k, kAnc: kFound, sel, fam, chain };
}
function describe(p) {
  const sp = (p.spouses || []).map(P).filter(Boolean).map(s => shown(s)).slice(0, 2), ks = (S.kidsOf.get(p.id) || []).map(k => k.name).slice(0, 3);
  return [nasab(p, 4), sp.length ? g(p, 'زوجته: ', 'زوجها: ') + sp.join('، ') : '', ks.length ? 'أبناؤه: ' + ks.join('، ') + ((S.kidsOf.get(p.id) || []).length > 3 ? '…' : '') : ''].filter(Boolean).join(' — ');
}
function planHTML(pl, mode) {
  if (!pl) return '';
  if (mode === 'link' && pl.lk && pl.lk.length) {
    const opt = (p, i) => { const r = pl.target && pl.target !== p.id ? relation(pl.target, p.id) : null; return `<label class="chk lkopt"><input type="radio" name="lk" value="${i}" ${pl.pick === i ? 'checked' : ''}><span>اربطه بالموجود: <b>${esc(nasab(p, 4))}</b>${r && r.w ? `<small class="warn">${esc(relLine(r, P(pl.target), p).replace(/^\S+\s/, ''))}</small>` : ''}</span></label>`; };
    return `<div class="pv"><p style="margin-top:0">يوجد في الشجرة ${pl.lk.length > 1 ? 'أكثر من شخص' : 'شخص'} بهذا الاسم. اختر:</p>${pl.lk.map(opt).join('')}
    <label class="chk lkopt"><input type="radio" name="lk" value="-1" ${pl.pick === -1 ? 'checked' : ''}><span><b>شخص جديد</b> غير الموجودين</span></label></div>`;
  }
  let h = `<div class="pv"><div class="steps">${pl.steps.map((s, i) => `${i ? '<span class="sep">←</span>' : ''}<span class="st ${s.old ? 'old' : 'new'}">${esc(s.n)}</span>`).join('')}${pl.fam ? `<span class="st">${esc(pl.fam)}</span>` : ''}</div>`;
  const olds = pl.steps.filter(s => s.old).length, news = pl.ops.filter(o => o.op === 'add').length;
  h += `<p class="muted">${olds ? `مربوط بـ ${num(olds)} من الموجودين في الشجرة · ` : 'لا يوجد أجداد مطابقون، ستُضاف السلسلة كاملة · '}جديد: ${num(news)}</p>`;
  if (pl.cands.length) { const nm = pl.chain[pl.kAnc > 0 ? pl.kAnc : 1]; h += `<label>«${esc(nm)}» ${pl.cands.length > 1 ? `يوجد منه ${num(pl.cands.length)} في الشجرة` : 'موجود في الشجرة'}. هل هو المقصود؟</label><select class="in" id="pch">${pl.cands.map((c, i) => `<option value="${i}" ${pl.sel === i ? 'selected' : ''}>${esc(describe(c.p))}</option>`).join('')}<option value="-1" ${pl.sel < 0 ? 'selected' : ''}>➕ ${esc(nm)} جديد (شخص آخر غير الموجودين)</option></select>`; }
  if (pl.dup && mode === 'add') h += `<p class="warn">يوجد في الشجرة شخص مطابق: <button class="chip" data-open="${esc(pl.dup.p.id)}">${esc(nasab(pl.dup.p, 4))}</button></p>`;
  return h + '</div>';
}
function bindPlanBox(inp, box, getGender, mode, onPlan, target) {
  let choice = null, pick = null;
  const mkp = () => {
    const pl = plan(inp.value, getGender(), choice); if (!pl) return pl;
    pl.target = target;
    if (mode === 'link') {
      // لا نقترح الربط بأحد من ذرية الشخص أو أصوله
      pl.lk = (pl.dups || []).filter(x => !target || (x.id !== target && !isDesc(target, x.id) && !isDesc(x.id, target))).slice(0, 4);
      if (pick === null) pick = pl.lk.length && pl.chain.length > 1 ? 0 : -1; // الاسم الأول وحده ← شخص جديد افتراضياً
      if (pick >= pl.lk.length) pick = -1;
      pl.pick = pick; pl.dup = pick >= 0 ? { p: pl.lk[pick] } : null;
    }
    return pl;
  };
  const upd = () => {
    const pl = mkp(); box.innerHTML = planHTML(pl, mode);
    const s = box.querySelector('#pch'); if (s) { s.onchange = () => { choice = +s.value; upd(); }; }
    box.querySelectorAll('input[name=lk]').forEach(r => r.addEventListener('change', () => { pick = +r.value; }));
    onPlan && onPlan(pl);
  };
  inp.addEventListener('input', () => { choice = null; pick = null; upd(); });
  return { upd, get: () => mkp() };
}
function picker(box, { filter = () => true, onPick, ph = 'اكتب للبحث…', value = null, sort = null, meta = null, suggest = null }) {
  box.innerHTML = `<input class="in" placeholder="${esc(ph)}"><div class="opts"></div>`;
  const inp = box.querySelector('input'), o = box.querySelector('.opts');
  if (value) inp.value = nasab(value, 3);
  const show = (list, title) => { o.innerHTML = (title ? `<p class="muted" style="margin:2px 0;font-size:13px">${esc(title)}</p>` : '') + (list.map(p => `<button type="button" data-id="${esc(p.id)}">${av(p, 30)}<span>${esc(nasab(p, 4))}${meta ? `<small class="muted" style="display:block;font-size:12px">${esc(meta(p))}</small>` : ''}</span></button>`).join('') || '<p class="muted">لا نتائج</p>'); };
  inp.addEventListener('input', () => {
    const t = inp.value.split(/\s+/).filter(w => w && !STOP.includes(w)).map(N);
    if (!t.length) { if (suggest) show(suggest().slice(0, 8), 'الأكبر ذرية'); else o.innerHTML = ''; onPick(null); return; }
    let r = [...S.P.values()].filter(p => filter(p) && t.every(x => skey(p).includes(x)));
    if (sort) r.sort(sort);
    show(r.slice(0, 30));
  });
  if (suggest) inp.addEventListener('focus', () => { if (!inp.value || (value && inp.value === nasab(value, 3))) { show(suggest().slice(0, 8), 'الأكبر ذرية'); } });
  o.addEventListener('click', e => { const b = e.target.closest('[data-id]'); if (!b) return; e.stopPropagation(); const p = P(b.dataset.id); inp.value = nasab(p, 3); o.innerHTML = ''; onPick(p); });
}
// خيارات اختيار «جد أكبر»: الأكثر ذرية أولاً، مع عدد الذرية
const bySize = (a, b) => dc(b.id) - dc(a.id);
const sizeMeta = p => `الذرية: ${num(dc(p.id))}${P(p.fatherId) ? '' : ' · لا أب له في الشجرة'}`;
const topAncestors = famName => { const all = [...S.P.values()].filter(p => p.gender === 'm' && dc(p.id) > 0); const fam = famName ? all.filter(p => N(famOf(p)) === N(famName)) : []; return (fam.length ? fam : all).sort((x, y) => (!!P(x.fatherId) - !!P(y.fatherId)) || bySize(x, y)); };
const rootPick = famName => ({ filter: p => p.gender === 'm', sort: bySize, meta: sizeMeta, suggest: () => topAncestors(famName) });
const seg = (id, opts, val) => `<div class="seg" id="${id}">${opts.map(([v, t]) => `<button type="button" data-v="${v}" aria-pressed="${v === val}">${t}</button>`).join('')}</div>`;
function bindSeg(id, cb) { const el = $('#' + id); el.addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (!b) return; el.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); cb(b.dataset.v); }); }

/* ================= حاسبة القرابة ================= */
function ancs(id) { const m = new Map([[id, [id]]]), q = [id]; while (q.length) { const c = q.shift(), p = P(c); if (!p) continue; for (const k of [p.fatherId, p.motherId]) if (k && S.P.has(k) && !m.has(k)) { m.set(k, [...m.get(c), k]); q.push(k); } } return m; }
function lca(a, b) { const A = ancs(a), B = ancs(b); let best = null; for (const [k, pb] of B) if (A.has(k)) { const pa = A.get(k), s = pa.length + pb.length; if (!best || s < best.s) best = { s, pa, pb }; } return best; }
function words(pa, pb) {
  const a = pa.length - 1, b = pb.length - 1, B = P(pb[0]);
  if (a >= 3) return words(pa.slice(1), pb).concat(g(P(pa[1]), 'أب', 'أم'));
  if (b >= 3) return [g(B, 'ابن', 'بنت')].concat(words(pa, pb.slice(1)));
  if (a === 0) return [b === 1 ? g(B, 'ابن', 'بنت') : g(B, 'حفيد', 'حفيدة')];
  if (b === 0) return [a === 1 ? g(B, 'أب', 'أم') : g(B, 'جد', 'جدة')];
  if (a === 1 && b === 1) return [g(B, 'أخ', 'أخت')];
  if (a === 1 && b === 2) return [g(B, 'ابن', 'بنت'), g(P(pb[1]), 'أخ', 'أخت')];
  const fs = !fem(P(pa[1]));
  if (a === 2 && b === 1) return [fs ? g(B, 'عم', 'عمة') : g(B, 'خال', 'خالة')];
  const bp = P(pb[1]); return [g(B, 'ابن', 'بنت'), fs ? g(bp, 'عم', 'عمة') : g(bp, 'خال', 'خالة')];
}
function relation(a, b) {
  if (a === b) return { same: 1 };
  const A = P(a), B = P(b), r = lca(a, b);
  if (r) {
    const al = r.pa.length - 1, bl = r.pb.length - 1; let q = '';
    if (al === 1 && bl === 1 && A.fatherId && A.motherId && B.fatherId && B.motherId && !(A.fatherId === B.fatherId && A.motherId === B.motherId)) q = A.fatherId === B.fatherId ? 'من الأب' : 'من الأم';
    if (al === 2 && bl === 0) q = fem(P(r.pa[1])) ? 'من جهة الأم' : 'من جهة الأب';
    return { w: words(r.pa, r.pb), q, pa: r.pa, pb: r.pb };
  }
  if ((A.spouses || []).includes(b)) return { w: [g(B, 'زوج', 'زوجة')] };
  for (const s of B.spouses || []) { if (!S.P.has(s) || s === a) continue; const x = lca(a, s); if (x) return { w: [g(B, 'زوج', 'زوجة'), ...words(x.pa, x.pb)] }; }
  for (const s of A.spouses || []) { if (!S.P.has(s) || s === b) continue; const x = lca(s, b); if (x) return { w: [...words(x.pa, x.pb), g(P(s), 'زوج', 'زوجة')] }; }
  return null;
}
const relLine = (r, A, B) => `${shown(B)} ${g(B, 'هو', 'هي')} ${r.w.join(' ')} ${shown(A)}${r.q ? ' ' + r.q : ''}`;

/* ================= الشاشات: الدخول والرئيسية ================= */
const TREE_ART = `<svg viewBox="0 0 120 120" width="110" height="110" aria-hidden="true"><path d="M60 112V60M60 72L32 50M60 64l28-22M32 50V28M88 42V22M60 60V36" stroke="#e7d3a6" stroke-width="5" fill="none" stroke-linecap="round"/><circle cx="32" cy="24" r="10" fill="#7fb6d6"/><circle cx="88" cy="18" r="10" fill="#e3a0b8"/><circle cx="60" cy="32" r="10" fill="#d9a548"/><circle cx="60" cy="60" r="7" fill="#fff"/></svg>`;
function renderApp() {
  const a = $('#app');
  if (S.screen === 'loading') { a.innerHTML = `<div class="splash"><img src="icon-192.png" alt="" width="96" height="96"><p>شجرة العائلة</p></div>`; return; }
  if (S.screen === 'config') { a.innerHTML = `<div class="auth"><div class="hd">${TREE_ART}<h1>إعداد مطلوب</h1><p class="lead">أضف إعدادات مشروع Firebase في ملف firebase-config.js كما في دليل التشغيل.</p></div></div>`; return; }
  if (S.screen === 'login') return renderLogin();
  if (S.screen === 'home') return renderHome();
  if (S.screen === 'tree') { ui.last = null; a.innerHTML = `<header class="top"><div class="t"><h1 id="ttl"></h1><span class="pill" id="rolep"></span></div><div class="sub" id="sub"></div></header><p class="ban" id="ban" hidden></p><main id="main"></main><button class="fab" id="fab" data-act="smart" aria-label="إضافة شخص" hidden><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></button><nav class="tabs" id="nav"></nav>`; renderTree(true); }
}
const AUTH_ERR = {
  'auth/invalid-email': 'البريد الإلكتروني غير صحيح', 'auth/missing-password': 'اكتب كلمة المرور',
  'auth/invalid-credential': 'البريد أو كلمة المرور غير صحيحة', 'auth/wrong-password': 'كلمة المرور غير صحيحة', 'auth/user-not-found': 'لا يوجد حساب بهذا البريد',
  'auth/email-already-in-use': 'يوجد حساب بهذا البريد، اختر «تسجيل الدخول»', 'auth/weak-password': 'كلمة المرور قصيرة، ٦ أحرف على الأقل',
  'auth/too-many-requests': 'محاولات كثيرة، انتظر قليلاً ثم حاول', 'auth/network-request-failed': 'تحقق من الاتصال بالإنترنت',
  'auth/invalid-phone-number': 'رقم الجوال غير صحيح', 'auth/invalid-verification-code': 'رمز التحقق غير صحيح', 'auth/code-expired': 'انتهت صلاحية الرمز، أعد الإرسال',
  'auth/billing-not-enabled': 'الدخول بالجوال غير مفعّل بعد في المشروع (يحتاج خطة Blaze)', 'auth/operation-not-allowed': 'طريقة الدخول هذه غير مفعّلة في Firebase',
  'auth/quota-exceeded': 'تجاوزت حد الرسائل اليومي، حاول لاحقاً', 'auth/popup-closed-by-user': 'أُغلقت نافذة الدخول'
};
const authErr = e => AUTH_ERR[e && e.code] || 'تعذّر الدخول، حاول مرة أخرى';
const methods = () => [enableEmailLogin && ['email', 'البريد الإلكتروني'], enablePhoneLogin && ['phone', 'رقم الجوال']].filter(Boolean);
function renderLogin() {
  const ms_ = methods(); if (!ui.auth || !ms_.some(m => m[0] === ui.auth)) ui.auth = ms_[0] ? ms_[0][0] : null;
  if (!ui.amode) ui.amode = 'in';
  const up = ui.amode === 'up';
  const emailForm = `<form id="ef" novalidate>${up ? '<label for="an">الاسم</label><input id="an" class="in" autocomplete="name" placeholder="مثال: سعد خليفة السعيد">' : ''}
    <label for="ae">البريد الإلكتروني</label><input id="ae" class="in" type="email" inputmode="email" dir="ltr" autocomplete="email">
    <label for="ap">كلمة المرور</label><input id="ap" class="in" type="password" dir="ltr" autocomplete="${up ? 'new-password' : 'current-password'}" placeholder="${up ? '٦ أحرف على الأقل' : ''}">
    <button class="btn block" type="submit">${up ? 'إنشاء حساب' : 'تسجيل الدخول'}</button></form>
    <div class="row" style="justify-content:space-between;margin-top:10px;font-size:14px">${up ? '<button class="lnk" data-amode="in">لدي حساب؟ سجّل الدخول</button>' : '<button class="lnk" data-amode="up">حساب جديد</button><button class="lnk" id="fp">نسيت كلمة المرور؟</button>'}</div>`;
  const phoneForm = `<div id="ph1"><label for="pn">رقم الجوال</label><input id="pn" class="in" type="tel" inputmode="tel" dir="ltr" autocomplete="tel" placeholder="05XXXXXXXX"><button class="btn block" id="pgo">إرسال رمز التحقق</button></div>
    <div id="ph2" hidden><p class="muted" id="pinfo" style="margin:10px 0 0"></p><label for="pc">رمز التحقق</label><input id="pc" class="in" inputmode="numeric" dir="ltr" autocomplete="one-time-code" maxlength="6"><button class="btn block" id="pok">تأكيد</button><button class="lnk" id="pback" style="margin-top:10px">تغيير الرقم</button></div>`;
  $('#app').innerHTML = `<div class="auth"><div class="hd">${TREE_ART}<h1>شجرة العائلة</h1><p class="lead">اجمع الأجداد والأبناء والأحفاد في مكان واحد، خاص بعائلتك.</p></div>
  <div class="box">${S.joinCode ? '<p class="note" style="margin-top:0">لديك دعوة للانضمام إلى شجرة. سجّل الدخول أو أنشئ حساباً للمتابعة.</p>' : ''}
  ${ms_.length > 1 ? `<div style="text-align:center">${seg('am', ms_, ui.auth)}</div>` : ''}
  ${ui.auth === 'email' ? emailForm : ui.auth === 'phone' ? phoneForm : ''}
  ${enableGoogleLogin ? `${ms_.length ? '<div class="or">أو</div>' : ''}<button class="btn gbtn" id="gbtn"><svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.6l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.7 13.2l7.8 6C12.4 13.4 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.1 5.3-4.6 7l7.2 5.6c4.2-3.9 7.1-9.6 7.1-17.1z"/><path fill="#FBBC05" d="M10.5 28.8c-.5-1.4-.8-3-.8-4.8s.3-3.3.8-4.8l-7.8-6C1 16.5 0 20.1 0 24s1 7.5 2.7 10.8l7.8-6z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.2-5.6c-2 1.4-4.7 2.3-8.7 2.3-6.3 0-11.6-3.9-13.5-9.7l-7.8 6C6.6 42.6 14.6 48 24 48z"/></svg>الدخول بحساب Google</button>` : ''}
  <p class="priv">بيانات العائلة لا تظهر إلا للأفراد الذين يدعوهم المشرف.</p></div></div>`;
  if (ms_.length > 1) bindSeg('am', v => { ui.auth = v; renderLogin(); });
  document.querySelectorAll('[data-amode]').forEach(b => b.addEventListener('click', () => { ui.amode = b.dataset.amode; renderLogin(); }));
  const gb = $('#gbtn'); if (gb) gb.addEventListener('click', async () => { try { await fb.google(); } catch (e) { toast(authErr(e)); } });
  if (ui.auth === 'email') {
    $('#ef').addEventListener('submit', async e => {
      e.preventDefault(); const btn = e.target.querySelector('button[type=submit]');
      const email = $('#ae').value.trim(), pass = $('#ap').value;
      if (up && !$('#an').value.trim()) return toast('اكتب اسمك');
      btn.disabled = true;
      try {
        if (up) { const u = await fb.emailSignUp($('#an').value.trim(), email, pass); S.user = u; if (S.screen !== 'tree') { S.screen = 'home'; renderApp(); } }
        else await fb.emailSignIn(email, pass);
      } catch (x) { btn.disabled = false; toast(authErr(x)); }
    });
    const fp = $('#fp'); if (fp) fp.addEventListener('click', async () => { const email = $('#ae').value.trim(); if (!email) return toast('اكتب بريدك أولاً'); try { await fb.resetPassword(email); toast('أرسلنا رابط تغيير كلمة المرور إلى بريدك'); } catch (x) { toast(authErr(x)); } });
  }
  if (ui.auth === 'phone') {
    let conf = null;
    $('#pgo').addEventListener('click', async e => {
      let n = $('#pn').value.replace(/[^\d+]/g, '');
      if (n.startsWith('+')) n = n.slice(1); else if (n.startsWith('00')) n = n.slice(2); else if (n.startsWith('05')) n = '966' + n.slice(1); else if (/^5\d{8}$/.test(n)) n = '966' + n;
      if (n.length < 11) return toast('اكتب رقم الجوال كاملاً');
      e.target.disabled = true;
      try { conf = await fb.phoneStart('+' + n, 'pgo'); $('#ph1').hidden = true; $('#ph2').hidden = false; $('#pinfo').textContent = 'أرسلنا رمزاً إلى +' + n; $('#pc').focus(); }
      catch (x) { e.target.disabled = false; toast(authErr(x)); }
    });
    $('#pok').addEventListener('click', async e => { e.target.disabled = true; try { await fb.phoneConfirm(conf, $('#pc').value.trim()); } catch (x) { e.target.disabled = false; toast(authErr(x)); } });
    $('#pback').addEventListener('click', () => renderLogin());
  }
}
function nameCard() {
  if (S.user.displayName) return '';
  return `<div class="card" style="border-color:var(--gold)"><h2 class="sec" style="margin-top:0">مرحباً بك</h2><label for="myn" style="margin-top:0">ما اسمك؟ <small>ليعرفك أفراد العائلة</small></label><input id="myn" class="in" autocomplete="name" placeholder="مثال: سعد خليفة السعيد"><button class="btn" id="mynok">حفظ</button></div>`;
}
async function renderHome() {
  const a = $('#app');
  a.innerHTML = `<header class="top"><div class="t"><h1>أشجار عائلتي</h1></div><div class="sub">${esc(myName())}</div></header><main id="hm"><p class="muted">جارٍ التحميل…</p></main>`;
  const u = await fb.get('users/' + S.user.uid), ids = (u && u.trees) || [];
  const trees = (await Promise.all(ids.map(async id => { const t = await fb.get('trees/' + id); return t && { ...t, id }; }))).filter(Boolean);
  S.myTrees = trees;
  let h = nameCard();
  if (S.joinCode) h += await joinCard();
  if (trees.length) h += `<h2 class="sec">أشجاري</h2><div class="list">${trees.map(t => `<button class="li" data-opentree="${esc(t.id)}"><span class="av m" style="width:44px;height:44px;border-color:var(--gold)"><svg viewBox="0 0 24 24" style="fill:none;stroke:var(--gold);stroke-width:2"><path d="M12 21v-8M12 13l-5-4M12 13l5-4"/></svg></span><span><b>${esc(t.title || 'شجرة العائلة')}</b><small>${t.ownerUid === S.user.uid ? 'أنت المالك' : 'عضو'}</small></span></button>`).join('')}</div>`;
  h += `<h2 class="sec">${trees.length ? 'شجرة جديدة' : 'ابدأ شجرتك الأولى'}</h2><div class="card"><label for="nt" style="margin-top:0">اسم الشجرة</label><input id="nt" class="in" placeholder="مثال: أحفاد عبدالرحمن ووضحى"><button class="btn" id="ntgo">إنشاء الشجرة</button></div>
  <h2 class="sec">لديك دعوة؟</h2><div class="card"><label for="jl" style="margin-top:0">الصق رابط الدعوة</label><input id="jl" class="in" dir="ltr"><button class="btn alt" id="jgo">متابعة</button></div>
  <button class="btn alt" data-act="logout">تسجيل الخروج</button>`;
  $('#hm').innerHTML = h;
  $('#ntgo').addEventListener('click', createTree);
  $('#jgo').addEventListener('click', () => { const v = $('#jl').value.trim(); const m = v.match(/join=([\w-]+\.[\w-]+)/) || v.match(/^([\w-]+\.[\w-]+)$/); if (!m) return toast('الرابط غير صحيح'); S.joinCode = m[1]; renderHome(); });
  const j = $('#jok'); if (j) j.addEventListener('click', doJoin);
  const mn = $('#mynok'); if (mn) mn.addEventListener('click', async () => { const v = $('#myn').value.trim(); if (!v) return toast('اكتب اسمك'); try { S.user = await fb.setName(v); toast('أهلاً ' + v); renderHome(); } catch (x) { toast('تعذّر الحفظ'); } });
  if (!S.user.displayName) {}
  else if (!S.joinCode && trees.length === 1 && !S._homeShown) { S._homeShown = true; openTree(trees[0].id); }
  else if (!S.joinCode && LS.get('lastTree') && trees.some(t => t.id === LS.get('lastTree')) && !S._homeShown) { S._homeShown = true; openTree(LS.get('lastTree')); }
}
async function joinCard() {
  const [t, c] = S.joinCode.split('.');
  const inv = await fb.get(`trees/${t}/invites/${c}`);
  if (!inv) return `<div class="card"><b>رابط الدعوة غير صالح</b><p class="muted">ربما حُذف أو انتهت صلاحيته. اطلب رابطاً جديداً من المشرف.</p></div>`;
  if (ms(inv.expiresAt) < Date.now()) return `<div class="card"><b>انتهت صلاحية رابط الدعوة</b><p class="muted">اطلب رابطاً جديداً من المشرف.</p></div>`;
  return `<div class="card" style="border-color:var(--gold)"><h2 class="sec" style="margin-top:0">دعوة للانضمام</h2><p>دُعيت للانضمام إلى شجرة <b>${esc(inv.title || 'العائلة')}</b> بصفة <span class="role">${esc(ROLE[inv.role] || inv.role)}</span>.</p><button class="btn" id="jok">انضمام</button></div>`;
}
async function doJoin() {
  const [t, c] = S.joinCode.split('.');
  const inv = await fb.get(`trees/${t}/invites/${c}`);
  if (!inv) return toast('رابط الدعوة غير صالح');
  try { await fb.set(`trees/${t}/members/${S.user.uid}`, { role: inv.role, invite: c, name: myName(), contact: S.user.phoneNumber || S.user.email || '', joinedAt: Date.now() }); }
  catch (e) { /* قد يكون عضواً من قبل */ }
  try { await fb.set('users/' + S.user.uid, { trees: fb.arrayUnion(t) }, true); } catch (e) {}
  S.joinCode = null; history.replaceState(null, '', location.pathname);
  openTree(t);
}
async function createTree() {
  const title = $('#nt').value.trim(); if (!title) return toast('اكتب اسم الشجرة');
  const id = rid();
  try {
    await fb.set('trees/' + id, { title, ownerUid: S.user.uid, createdAt: Date.now(), rootId: null, hideFemPhotos: false, hideFemNames: false, storage: 2 });
    await fb.set(`trees/${id}/members/${S.user.uid}`, { role: 'admin', name: myName(), contact: S.user.phoneNumber || S.user.email || '', joinedAt: Date.now() });
    await fb.set('users/' + S.user.uid, { trees: fb.arrayUnion(id) }, true);
    openTree(id);
  } catch (e) { console.error(e); toast('تعذّر إنشاء الشجرة. تأكد من نشر قواعد الحماية.'); }
}

/* ================= فتح شجرة والاشتراك في بياناتها ================= */
function closeTree() { S.unsub.forEach(u => u && u()); S.unsub = []; S.storage = 0; S.photos = new Map(); S.base = new Map(); S.props = []; S.members = new Map(); S.tree = {}; S.loaded = false; ui.inited = false; ui.exp.clear(); ui.root = null; ui.focus = null; ui.fexp.clear(); ui.cz = null; S.me = null; S.myRoot = null; }
function openTree(id) {
  closeTree(); S.treeId = id; LS.set('lastTree', id); S.screen = 'tree'; ui.tab = 'tree'; const fs = LS.get('fam:' + id); ui.fam = fs == null ? 0 : +fs; renderApp();
  const lost = () => { toast('لم تعد عضواً في هذه الشجرة'); fb.set('users/' + S.user.uid, { trees: fb.arrayRemove(id) }, true).catch(() => {}); LS.set('lastTree', ''); goHome(); };
  S.unsub.push(fb.watchDoc('trees/' + id, t => { if (!t) return lost(); S.tree = t; const st = t.storage === 2 ? 2 : 1; if (st !== S.storage) subscribeData(st); ui.last = ui.tab === 'more' ? null : ui.last; renderTree(); }, lost));
  S.unsub.push(() => { dataUnsub.forEach(u => u && u()); dataUnsub = []; });
  let propUnsub = null, memUnsub = null, myRole = null;
  S.unsub.push(() => { propUnsub && propUnsub(); memUnsub && memUnsub(); });
  S.unsub.push(fb.watchDoc(`trees/${id}/members/${S.user.uid}`, m => {
    if (!m) return lost();
    if (m.role === myRole) return;
    myRole = S.role = m.role;
    if (propUnsub) { propUnsub(); propUnsub = null; }
    S.props = [];
    const onProps = r => { S.props = r.sort((a, b) => a.at - b.at); S.role === 'editor' ? rebuild() : renderTree(); };
    if (memUnsub) { memUnsub(); memUnsub = null; } S.members = new Map();
    if (S.role === 'admin') memUnsub = fb.watchCol(tp('members'), r => { S.members = new Map(r.map(m => [m.id, m])); if (ui.tab === 'fam') { ui.last = null; renderTree(); } }, () => {});
    if (S.role === 'admin') propUnsub = fb.watchCol(tp('proposals'), onProps, () => {});
    else if (S.role === 'editor') propUnsub = fb.watchCol(tp('proposals'), onProps, () => {}, [['by', '==', S.user.uid]]);
    ui.last = null; rebuild();
  }, lost));
  fb.get('users/' + S.user.uid).then(u => { const m = u && u.links && u.links[id], rr = u && u.roots && u.roots[id]; if (rr) S.myRoot = rr; if (m) { S.me = m; ui.cz = null; } if (m || rr) { ui.last = null; renderTree(true); } });
}
function goHome() { closeTree(); closeSheet(); S.treeId = null; S.screen = 'home'; S._homeShown = true; renderApp(); }

/* ================= شاشة الشجرة ================= */
const IC = {
  tree: '<path d="M12 21v-8M12 13l-5-4M12 13l5-4M7 9V5M17 9V5"/><circle cx="7" cy="4" r="1.6"/><circle cx="17" cy="4" r="1.6"/><circle cx="12" cy="13" r="1.6"/>',
  rel: '<circle cx="7" cy="8" r="3"/><circle cx="17" cy="8" r="3"/><path d="M2 20c0-3 2-6 5-6s5 3 5 6M12 20c0-3 2-6 5-6s5 3 5 6"/>',
  rev: '<path d="M4 12l5 5L20 6"/>',
  fam: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-7 8-7s8 3 8 7"/>',
  more: '<path d="M4 6h16M4 12h16M4 18h16"/>'
};
function renderTree(force) {
  if (S.screen !== 'tree' || !$('#main')) return;
  const title = S.tree.title || 'شجرة العائلة';
  $('#ttl').textContent = title; document.title = title;
  $('#sub').textContent = S.loaded ? `${num(S.P.size)} شخصاً` : 'جارٍ التحميل…';
  $('#rolep').textContent = ROLE[S.role] || '';
  const nIss = isAdmin() && S.loaded ? treeIssues().length : 0;
  const ban = isAdmin() && S.loaded && S.storage === 1 && S.base.size > 50 ? 'حسّن سرعة الحفظ وقلّل الاستهلاك من «المزيد ← تحسين الحفظ».' : nIss ? `وجدنا ${num(nIss)} ملاحظة في روابط الشجرة وأسمائها. راجعها من «المزيد ← فحص الشجرة».` : S.role === 'editor' ? 'أنت مساهم: ما تضيفه يظهر لك بإطار ذهبي متقطع حتى يوافق عليه المشرف.' : S.role === 'viewer' ? 'وضع العرض فقط.' : '';
  $('#ban').hidden = !ban; $('#ban').textContent = ban;
  $('#fab').hidden = !canW() || !['tree', 'rel'].includes(ui.tab);
  const pend = S.props.length;
  const tabs = [['tree', 'الشجرة'], ['rel', 'القرابة'], isAdmin() ? ['rev', 'المراجعة'] : S.role === 'editor' ? ['rev', 'طلباتي'] : null, isAdmin() ? ['fam', 'الأعضاء'] : null, ['more', 'المزيد']].filter(Boolean);
  if (!tabs.some(t => t[0] === ui.tab)) ui.tab = 'tree';
  $('#nav').innerHTML = tabs.map(([k, t]) => `<button data-tab="${k}" ${ui.tab === k ? 'aria-current="page"' : ''}><svg viewBox="0 0 24 24">${IC[k]}</svg>${t}${k === 'rev' && pend ? `<span class="bdg">${num(pend)}</span>` : ''}</button>`).join('');
  if (!force && ui.tab === ui.last && ['rel', 'more'].includes(ui.tab)) return;
  const fq = document.activeElement && document.activeElement.id === 'q';
  ui.last = ui.tab;
  const m = $('#main');
  if (ui.tab === 'tree') {
    if (!force && m.querySelector('#tv')) { $('#tv').innerHTML = treeBody(); afterTreeBody(); return; }
    m.innerHTML = vTree(); afterTreeBody();
    $('#q').addEventListener('input', e => { ui.q = e.target.value; $('#tv').innerHTML = treeBody(); afterTreeBody(); });
    bindSeg('vw', v => { ui.view = v; ui.cz = null; LS.set('view', v); $('#tv').innerHTML = treeBody(); afterTreeBody(); });
    if (fq) { const q = $('#q'); q.focus(); }
  } else if (ui.tab === 'rel') { m.innerHTML = vRel(); bindRel(); }
  else if (ui.tab === 'rev') { m.innerHTML = vRev(); }
  else if (ui.tab === 'fam') { m.innerHTML = vFam(); bindFam(); }
  else { m.innerHTML = vMore(); bindMore(); }
}
function vTree() {
  return `<div class="srch"><input id="q" class="in" type="search" placeholder="ابحث بالاسم أو النسب، مثل: سعد خليفة" value="${esc(ui.q)}"></div>
  <div class="fams" id="fams">${famsHTML()}</div>
  <div class="tools">${seg('vw', [['family', 'العائلة'], ['chart', 'الذرية'], ['list', 'قائمة']], ui.view)}<span class="sp"></span><span id="vtools">${viewTools()}</span></div><div id="tv">${treeBody()}</div>`;
}
function viewTools() {
  const legend = '<span class="legend"><i class="lm"></i>ذكر <i class="lf"></i>أنثى <i class="ld"></i>متوفى</span>';
  if (ui.view === 'family') return `${S.me && ui.focus && ui.focus !== S.me ? '<button class="chipbtn" data-act="gome">العودة إليّ</button>' : ''}${ui.fUp < 6 ? '<button class="chipbtn" data-act="moreup">أجداد أكثر ▲</button>' : ''}${canW() ? `<button class="chipbtn${ui.addMode ? ' on' : ''}" data-act="addmode">${ui.addMode ? 'إخفاء مربعات الإضافة' : 'إظهار مربعات الإضافة'}</button>` : ''}`;
  return `${legend}<button class="chipbtn" data-act="expall">توسيع الكل</button><button class="chipbtn" data-act="colall">طيّ</button>`;
}
function treeBody() {
  if (!S.loaded) return '<p class="muted pad">جارٍ تحميل الشجرة…</p>';
  if (ui.q.trim()) {
    const t = ui.q.split(/\s+/).filter(w => w && !STOP.includes(w)).map(N);
    const fr = famRoot(), lim = fr && !ui.searchAll ? famSet(fr) : null;
    const r = [...S.P.values()].filter(p => (!lim || lim.has(p.id)) && t.every(x => skey(p).includes(x))).slice(0, 80);
    const note = fr ? `<p class="muted" style="margin:0 0 8px;font-size:14px">${ui.searchAll ? 'البحث في كل الشجرة.' : `البحث داخل عائلة ${esc(fams()[ui.fam].name || '')}.`} <button class="lnk" data-act="searchscope">${ui.searchAll ? 'البحث داخل العائلة فقط' : 'البحث في الكل'}</button></p>` : '';
    return note + `<div class="list">${r.map(p => `<button class="li" data-open="${esc(p.id)}">${av(p, 42)}<span><b>${esc(nasab(p, 4))}</b><small>${dc(p.id) ? 'الذرية: ' + num(dc(p.id)) : ''}</small></span></button>`).join('') || '<p class="muted pad">لا توجد نتائج</p>'}</div>`;
  }
  if (!S.P.size) return `<div class="empty">${TREE_ART.replace(/#e7d3a6/g, 'var(--g2)')}<h2 class="sec">الشجرة فارغة</h2><p class="muted">${canW() ? 'اضغط زر الإضافة واكتب اسم أحد الأحفاد كاملاً، وسيُبنى نسبه تلقائياً.' : 'لم تتم إضافة أحد بعد.'}</p>${isAdmin() ? '<button class="btn alt" data-tab="more">أو استورد بياناتك السابقة</button>' : ''}</div>`;
  if (ui.view === 'family') return familyBody();
  const fr = famRoot();
  const rs = ui.root && S.P.has(ui.root) ? [P(ui.root)] : fr ? [fr] : roots();
  if (!rs[0]) return '';
  let h = ui.root && S.P.has(ui.root) ? `<div class="branch"><span>فرع <b>${esc(nasab(P(ui.root), 2))}</b></span><button class="chipbtn" data-act="unroot">عرض الشجرة كاملة</button></div>` : '';
  if (ui.view === 'chart') { const L = chartLayout(rs[0]); return h + chartBox(chartSVG(rs[0], L), L.W, L.H, L.W / 2, 0, 'top'); }
  h += `<ul class="tr">${treeHTML(rs[0], new Set())}</ul>`;
  const rest = fr || ui.root ? [] : rs.slice(1);
  if (rest.length) h += `<h3 class="sec">عوائل وفروع مرتبطة</h3><p class="muted" style="margin-top:0">أصهار وأنساب دخلوا الشجرة بالزواج، مع أصولهم.</p><ul class="tr">${rest.map(p => treeHTML(p, new Set())).join('')}</ul>`;
  return h;
}
function treeHTML(p, path) {
  const ks = (S.kidsOf.get(p.id) || []).filter(k => !path.has(k.id)), open = ui.exp.has(p.id), n = dc(p.id);
  const sp = (p.spouses || []).map(s => P(s)).filter(Boolean);
  let h = `<li><div class="node${p.pending ? ' pend' : ''}">${ks.length ? `<button class="tog" data-tog="${esc(p.id)}" aria-expanded="${open}" aria-label="${open ? 'طي' : 'توسيع'}">${open ? '−' : '+'}</button>` : '<span class="tog0"></span>'}<button class="who ${fem(p) ? 'f' : 'm'}${p.deceased ? ' dead' : ''}" data-open="${esc(p.id)}">${av(p, 44)}<span><b>${esc(shown(p) + (!path.size && famOf(p) && !hid(p) ? ' ' + famOf(p) : ''))}${p.deceased ? ` <i class="rip">${g(p, 'رحمه الله', 'رحمها الله')}</i>` : ''}</b>${sp.length ? `<small>${g(p, 'زوجته', 'زوجها')}: ${sp.map(s => esc(shown(s) + (famOf(s) && famOf(s) !== famOf(p) ? ' ' + famOf(s) : ''))).join('، ')}</small>` : ''}</span></button>${n ? `<span class="cnt" title="عدد الذرية">${num(n)}</span>` : ''}</div>`;
  if (open && ks.length) {
    const np = new Set(path).add(p.id), ok = fem(p) ? 'fatherId' : 'motherId', gr = new Map();
    for (const k of ks) { const x = S.P.has(k[ok]) ? k[ok] : ''; if (!gr.has(x)) gr.set(x, []); gr.get(x).push(k); }
    h += '<ul class="tr">';
    for (const [x, arr] of gr) { if (gr.size > 1) h += `<li class="grp">${g(p, 'من زوجته', 'من زوجها')}: ${esc(x ? shown(P(x)) : 'غير محدد')}</li>`; h += arr.map(k => treeHTML(k, np)).join(''); }
    h += '</ul>';
  }
  return h + '</li>';
}

/* ---------- العوائل: أزرار فوق الشجرة، لكل عائلة جدها الأكبر ---------- */
const fams = () => (S.tree.families || []).filter(f => f && f.rootId && S.P.has(f.rootId));
function famRoot() { const f = fams()[ui.fam]; return ui.fam >= 0 && f ? P(f.rootId) : null; }
function famSet(root) { const s = new Set([root.id]); const st = [root.id]; while (st.length) { const c = st.pop(); for (const k of S.kidsOf.get(c) || []) if (!s.has(k.id)) { s.add(k.id); st.push(k.id); } } for (const id of [...s]) for (const sp of (P(id) || {}).spouses || []) s.add(sp); return s; }
function famsHTML() {
  const F = fams(); if (!F.length) return '';
  return F.map((f, i) => `<button class="fam${ui.fam === i ? ' on' : ''}" data-famsel="${i}">${esc(f.name || famOf(P(f.rootId)))}<small>${num(dc(f.rootId) + 1)}</small></button>`).join('') + `<button class="fam${ui.fam < 0 ? ' on' : ''}" data-famsel="-1">الكل<small>${num(S.P.size)}</small></button>`;
}
function suggestFams() { const seen = new Set(), out = []; for (const r of [...roots()].filter(r => dc(r.id) > 0).sort((x, y) => dc(y.id) - dc(x.id))) { const n = famOf(r) || r.name; if (seen.has(N(n))) continue; seen.add(N(n)); out.push({ name: n, rootId: r.id }); if (out.length >= 4) break; } return out; }

/* ---------- الرسم البياني للشجرة ---------- */
const CW = 150, CH = 66, GX = 14, GY = 46;
function chartLayout(root) {
  const build = (p, path, d) => {
    const all = (S.kidsOf.get(p.id) || []).filter(k => !path.has(k.id)), ks = ui.exp.has(p.id) ? all : [], np = new Set(path).add(p.id);
    const n = { p, d, has: all.length > 0, open: ks.length > 0, kids: ks.map(k => build(k, np, d + 1)) };
    n.w = Math.max(CW, n.kids.reduce((s, k) => s + k.w, 0) + GX * Math.max(0, n.kids.length - 1)); return n;
  };
  const place = (n, x) => { n.cx = x + n.w / 2; n.y = n.d * (CH + GY); const kw = n.kids.reduce((s, k) => s + k.w, 0) + GX * Math.max(0, n.kids.length - 1); let cx = x + (n.w - kw) / 2; for (const k of n.kids) { place(k, cx); cx += k.w + GX; } };
  const r = build(root, new Set(), 0); place(r, 0);
  let maxD = 0; const all = []; (function walk(n) { all.push(n); maxD = Math.max(maxD, n.d); n.kids.forEach(walk); })(r);
  for (const n of all) n.x = r.w - n.cx; // من اليمين لليسار
  return { r, all, W: r.w, H: (maxD + 1) * (CH + GY) - GY + 14 };
}
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const DEFS = '<defs><clipPath id="cc" clipPathUnits="objectBoundingBox"><circle cx=".5" cy=".5" r=".5"/></clipPath></defs>';
function nodeSVG(p, x, y, o = {}) {
  const ph = photoOf(p), x0 = x - CW / 2;
  const sp = (p.spouses || []).map(s => P(s)).filter(Boolean).map(s => shown(s)).join('، ');
  const line2 = o.line2 != null ? o.line2 : sp ? g(p, 'زوجته: ', 'زوجها: ') + sp : (p.deceased ? g(p, 'رحمه الله', 'رحمها الله') : (famOf(p) || ''));
  return `<g class="cn ${fem(p) ? 'f' : 'm'}${p.deceased ? ' dead' : ''}${p.pending ? ' pend' : ''}${o.focus ? ' focus' : ''}" ${o.click || `data-open="${esc(p.id)}"`} transform="translate(${x0},${y})"><rect class="box" width="${CW}" height="${CH}" rx="14"/>
    <circle class="avc" cx="${CW - 28}" cy="${CH / 2}" r="19"/>${ph ? `<image href="${esc(ph)}" x="${CW - 47}" y="${CH / 2 - 19}" width="38" height="38" clip-path="url(#cc)" preserveAspectRatio="xMidYMid slice"/>` : `<g class="sil" transform="translate(${CW - 41},${CH / 2 - 13})"><circle cx="13" cy="9" r="5"/><path d="M3 26c1-6 5-9 10-9s9 3 10 9z"/></g>`}
    <text class="nm" x="${CW - 54}" y="${CH / 2 - 3}" text-anchor="start">${esc(cut(shown(p), 12))}</text><text class="s2" x="${CW - 54}" y="${CH / 2 + 16}" text-anchor="start">${esc(cut(line2, 18))}</text>
    ${o.focus ? `<g class="me-tag"><rect x="${CW / 2 - 24}" y="-11" width="48" height="20" rx="10"/><text x="${CW / 2}" y="3.5" text-anchor="middle">${o.focus === 'me' ? 'أنا' : 'المركز'}</text></g>` : ''}
    ${o.tog ? `<g class="tg" ${o.tog}><circle cx="${CW / 2}" cy="${CH}" r="12"/><text x="${CW / 2}" y="${CH + 5.5}" text-anchor="middle">${o.open ? '−' : '+'}</text></g>${!o.open && o.count ? `<text class="cnt-b" x="12" y="17" text-anchor="end">${num(o.count)}</text>` : ''}` : ''}</g>`;
}
function ghostSVG(kind, p, x, y) {
  const t = { father: '+ الأب', mother: '+ الأم', spouse: g(p, '+ زوجة', '+ زوج'), child: '+ ابن / بنت' }[kind];
  return `<g class="gh" data-act="gadd" data-kind="${kind}" data-id="${esc(p.id)}" transform="translate(${x - CW / 2},${y + 6})"><rect width="${CW}" height="${CH - 12}" rx="14"/><text x="${CW / 2}" y="${(CH - 12) / 2 + 5}" text-anchor="middle">${t}</text></g>`;
}
function chartSVG(root, lay) {
  const L = lay || chartLayout(root);
  let e = '', nd = '';
  for (const n of L.all) {
    if (n.kids.length) { const py = n.y + CH, my = py + GY / 2; for (const k of n.kids) e += `<path class="edge" d="M${n.x} ${py}V${my}H${k.x}V${k.y}"/>`; }
    nd += nodeSVG(n.p, n.x, n.y, n.has ? { tog: `data-tog="${esc(n.p.id)}"`, open: n.open, count: dc(n.p.id) } : {});
  }
  return DEFS + e + nd;
}

/* ---------- عرض «العائلة»: الشخص في الوسط، أجداد الجهتين فوق، والأبناء تحت ---------- */
function famFocus() { for (const i of [ui.focus, S.me, S.tree.centerId]) if (i && S.P.has(i)) return P(i); return roots()[0] || null; }
function familyLayout(F) {
  const RH = CH + GY, showG = ui.addMode && canW(), D = ui.fUp, step = CW + GX;
  let e = '', nd = '', gh = '';
  const bx = [];
  const put = (x, y) => bx.push([x - CW / 2, y, x + CW / 2, y + CH]);
  // الأجداد
  const up = (p, d) => {
    const n = { p, d, par: [] };
    if (d < D) {
      const fa = P(p.fatherId), mo = P(p.motherId);
      const mk_ = (q, kind) => (q ? up(q, d + 1) : showG ? { ghost: kind, of: p, d: d + 1, par: [], w: CW } : null);
      n.par = [mk_(mo, 'mother'), mk_(fa, 'father')].filter(Boolean); // الأب يمين والأم يسار
    }
    n.w = Math.max(CW, n.par.reduce((s, k) => s + k.w, 0) + GX * Math.max(0, n.par.length - 1));
    return n;
  };
  const placeUp = (n, x0) => { n.cx = x0 + n.w / 2; n.y = -n.d * RH; const tw = n.par.reduce((s, k) => s + k.w, 0) + GX * Math.max(0, n.par.length - 1); let s = x0 + (n.w - tw) / 2; for (const k of n.par) { placeUp(k, s); s += k.w + GX; } };
  const root = up(F, 0); placeUp(root, -root.w / 2);
  (function walk(n) {
    if (n.par.length) { const my = n.y - GY / 2; e += `<path class="edge" d="M${n.cx} ${n.y}V${my}"/>`; for (const k of n.par) e += `<path class="edge${k.ghost ? ' ge' : ''}" d="M${k.cx} ${k.y + CH}V${my}H${n.cx}"/>`; }
    if (n.ghost) { gh += ghostSVG(n.ghost, n.of, n.cx, n.y); put(n.cx, n.y); }
    else if (n.d > 0) { nd += nodeSVG(n.p, n.cx, n.y, { click: `data-focus="${esc(n.p.id)}"`, line2: n.p.deceased ? g(n.p, 'رحمه الله', 'رحمها الله') : famOf(n.p) }); put(n.cx, n.y); }
    n.par.forEach(walk);
  })(root);
  // صف الشخص: إخوته الأكبر يمينه، وزوجاته وإخوته الأصغر يساره
  const sibs = [...new Map([...(S.kidsOf.get(F.fatherId) || []), ...(S.kidsOf.get(F.motherId) || [])].map(k => [k.id, k])).values()].sort((a, b) => (a.at || 0) - (b.at || 0));
  const i0 = sibs.findIndex(s => s.id === F.id), older = i0 > 0 ? sibs.slice(0, i0) : [], younger = i0 >= 0 ? sibs.slice(i0 + 1) : [];
  const sps = (F.spouses || []).map(P).filter(Boolean);
  const midy = -GY / 2, hasPar = root.par.length > 0;
  older.forEach((s, i) => { const x = step * (older.length - i); if (hasPar) e += `<path class="edge" d="M${x} 0V${midy}H0"/>`; nd += nodeSVG(s, x, 0, { click: `data-focus="${esc(s.id)}"` }); put(x, 0); });
  let slot = 1;
  sps.forEach(s => { const x = -step * slot++; e += `<path class="marry" d="M${x + CW / 2} ${CH / 2}H${-CW / 2}"/>`; nd += nodeSVG(s, x, 0, { click: `data-focus="${esc(s.id)}"`, line2: famOf(s) && famOf(s) !== famOf(F) ? 'من ' + famOf(s) : (s.deceased ? g(s, 'رحمه الله', 'رحمها الله') : '') }); put(x, 0); });
  if (showG) { const x = -step * slot++; gh += ghostSVG('spouse', F, x, 0); put(x, 0); }
  younger.forEach(s => { const x = -step * slot++; if (hasPar) e += `<path class="edge" d="M${x} 0V${midy}H0"/>`; nd += nodeSVG(s, x, 0, { click: `data-focus="${esc(s.id)}"` }); put(x, 0); });
  nd += nodeSVG(F, 0, 0, { focus: F.id === S.me ? 'me' : 'center', line2: F.deceased ? g(F, 'رحمه الله', 'رحمها الله') : famOf(F) }); put(0, 0);
  // الأبناء والأحفاد
  const down = (p, d, path) => {
    const all = (S.kidsOf.get(p.id) || []).filter(k => !path.has(k.id)), open = d === 1 || ui.fexp.has(p.id);
    const n = { p, d, has: all.length > 0, open: open && all.length > 0, kids: [] };
    if (n.open) { const np = new Set(path).add(p.id); n.kids = all.map(k => down(k, d + 1, np)); }
    n.w = Math.max(CW, n.kids.reduce((s, k) => s + k.w, 0) + GX * Math.max(0, n.kids.length - 1)); return n;
  };
  const placeDown = (n, xr) => { n.cx = xr - n.w / 2; n.y = n.d * RH; const kw = n.kids.reduce((s, k) => s + k.w, 0) + GX * Math.max(0, n.kids.length - 1); let s = n.cx + kw / 2; for (const k of n.kids) { placeDown(k, s); s -= k.w + GX; } };
  const kids = (S.kidsOf.get(F.id) || []).map(k => ({ ...down(k, 1, new Set([F.id])) }));
  const items = showG ? [...kids, { ghost: true, w: CW, d: 1 }] : kids;
  if (items.length) {
    const cx0 = sps.length ? -step / 2 : 0, sy = sps.length ? CH / 2 : CH, my = CH + GY / 2;
    const tw = items.reduce((s, k) => s + k.w, 0) + GX * (items.length - 1);
    let s = cx0 + tw / 2;
    for (const k of items) { if (k.ghost) { k.cx = s - CW / 2; k.y = RH; } else placeDown(k, s); s -= k.w + GX; }
    for (const k of items) e += `<path class="edge${k.ghost ? ' ge' : ''}" d="M${cx0} ${sy}V${my}H${k.cx}V${k.y}"/>`;
    (function walkD(list) {
      for (const n of list) {
        if (n.ghost) { gh += ghostSVG('child', F, n.cx, n.y); put(n.cx, n.y); continue; }
        if (n.kids.length) { const py = n.y + CH, m2 = py + GY / 2; for (const k of n.kids) e += `<path class="edge" d="M${n.cx} ${py}V${m2}H${k.cx}V${k.y}"/>`; }
        nd += nodeSVG(n.p, n.cx, n.y, { click: `data-focus="${esc(n.p.id)}"`, ...(n.has && n.d > 1 || n.has ? { tog: `data-ftog="${esc(n.p.id)}"`, open: n.open, count: dc(n.p.id) } : {}) }); put(n.cx, n.y);
        walkD(n.kids);
      }
    })(items);
  }
  const minX = Math.min(...bx.map(b => b[0])), minY = Math.min(...bx.map(b => b[1])) - 14, maxX = Math.max(...bx.map(b => b[2])), maxY = Math.max(...bx.map(b => b[3])) + 14;
  const tx = 10 - minX, ty = 10 - minY;
  return { svg: `${DEFS}<g transform="translate(${tx},${ty})">${e}${gh}${nd}</g>`, W: maxX - minX + 20, H: maxY - minY + 20, fx: tx, fy: ty + CH / 2 };
}
function familyBody() {
  const F = famFocus(); if (!F) return '';
  const L = familyLayout(F);
  let h = '';
  if (!S.me) {
    const t = myName().split(/\s+/).filter(w => w && !STOP.includes(w)).map(N).slice(0, 2);
    const guess = t.length ? [...S.P.values()].filter(p => t.every(x => skey(p).includes(x))).slice(0, 3) : [];
    h += `<div class="card mecard"><b>من أنت في الشجرة؟</b> <span class="muted">اختر نفسك ليكون عرض العائلة متمركزاً عليك.</span><div class="chips" style="margin-top:8px">${guess.map(p => `<button class="chip ${fem(p) ? 'f' : 'm'}" data-act="me" data-id="${esc(p.id)}">${av(p, 28)}<span>${esc(nasab(p, 2))}</span></button>`).join('')}</div><div id="mepick" style="margin-top:8px"></div></div>`;
  }
  return h + chartBox(L.svg, L.W, L.H, L.fx, L.fy, 'focus') + `<p class="muted hint">اضغط على أي شخص ليصبح في الوسط، واضغط على الشخص في الوسط لفتح صفحته.${ui.addMode && canW() ? ' المربعات المنقّطة للإضافة السريعة.' : ''}</p>`;
}
function chartBox(inner, W, H, fx, fy, mode) {
  return `<div class="chart" id="chart"><svg id="csv" direction="rtl" data-w="${W}" data-h="${H}" data-fx="${fx}" data-fy="${fy}" data-mode="${mode}"><g id="cg">${inner}</g></svg><div class="zoom"><button data-act="zin" aria-label="تكبير">+</button><button data-act="zout" aria-label="تصغير">−</button><button data-act="zfit" aria-label="ملاءمة">⤢</button></div></div>`;
}
function afterTreeBody() {
  const vt = $('#vtools'); if (vt) vt.innerHTML = viewTools();
  const fm = $('#fams'); if (fm) fm.innerHTML = famsHTML();
  const mp = $('#mepick'); if (mp) picker(mp, { onPick: p => p && setMe(p.id), ph: 'أو ابحث عن اسمك' });
  const svg = $('#csv'); if (!svg) return;
  const g0 = $('#cg'), d = svg.dataset, W = +d.w, H = +d.h;
  const box = svg.getBoundingClientRect();
  const fit = (minS) => { const s = Math.max(minS, Math.min(1, (box.width - 24) / W, (box.height - 24) / H)); ui.cz = { s, x: (box.width - W * s) / 2, y: 14 }; };
  const center = () => { const s = Math.min(.9, Math.max(.5, box.width / (CW * 3.6))); ui.cz = { s, x: box.width / 2 - +d.fx * s, y: box.height * 0.5 - +d.fy * s }; };
  if (!ui.cz) d.mode === 'focus' ? center() : fit(.62);
  const apply = () => g0.setAttribute('transform', `translate(${ui.cz.x},${ui.cz.y}) scale(${ui.cz.s})`);
  apply();
  const zoomAt = (f, cx, cy) => { const z = ui.cz, ns = Math.min(2.5, Math.max(.15, z.s * f)); z.x = cx - (cx - z.x) * ns / z.s; z.y = cy - (cy - z.y) * ns / z.s; z.s = ns; apply(); };
  svg._zoom = { zoomAt, fit: () => { fit(.15); apply(); }, box };
  const pts = new Map(); let start = null;
  svg.addEventListener('pointerdown', e => { svg.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); ui.dragged = false; start = { x: e.clientX, y: e.clientY }; });
  svg.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) return;
    const prev = pts.get(e.pointerId), cur = { x: e.clientX, y: e.clientY };
    if (Math.hypot(cur.x - start.x, cur.y - start.y) > 6) ui.dragged = true;
    if (pts.size === 1) { ui.cz.x += cur.x - prev.x; ui.cz.y += cur.y - prev.y; apply(); }
    else if (pts.size === 2) {
      const [a, b] = [...pts.entries()].map(([id, v]) => (id === e.pointerId ? cur : v));
      const [a0, b0] = [...pts.values()];
      const d0 = Math.hypot(a0.x - b0.x, a0.y - b0.y), d1 = Math.hypot(a.x - b.x, a.y - b.y);
      if (d0 > 0) zoomAt(d1 / d0, (a.x + b.x) / 2 - box.left, (a.y + b.y) / 2 - box.top);
    }
    pts.set(e.pointerId, cur);
  });
  const up = e => pts.delete(e.pointerId);
  svg.addEventListener('pointerup', up); svg.addEventListener('pointercancel', up);
  svg.addEventListener('wheel', e => { e.preventDefault(); const r = svg.getBoundingClientRect(); zoomAt(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
}
function printChart() {
  let inner, W, H, sub;
  if (ui.view === 'family') { const F = famFocus(); if (!F) return toast('الشجرة فارغة'); const sv = ui.addMode; ui.addMode = false; const L = familyLayout(F); ui.addMode = sv; inner = L.svg; W = L.W; H = L.H; sub = 'عائلة ' + nasab(F, 2); }
  else { const rs = ui.root && S.P.has(ui.root) ? [P(ui.root)] : famRoot() ? [famRoot()] : roots(); if (!rs[0]) return toast('الشجرة فارغة'); const L = chartLayout(rs[0]); inner = chartSVG(rs[0], L); W = L.W; H = L.H; sub = 'ذرية ' + nasab(rs[0], 2); }
  $('#print').innerHTML = `<h1>${esc(S.tree.title || 'شجرة العائلة')}</h1><p>${esc(sub)} · ${num(S.P.size)} شخصاً · ${esc(new Date().toLocaleDateString('ar-SA', { dateStyle: 'long' }))}</p><svg viewBox="-10 -10 ${W + 20} ${H + 20}" direction="rtl" xmlns="http://www.w3.org/2000/svg">${inner}</svg>`;
  setTimeout(() => window.print(), 200);
}
async function setMyRoot(id) {
  S.myRoot = id; ui.root = null; ui.cz = null; ui.inited = false;
  try { await fb.set('users/' + S.user.uid, { roots: { [S.treeId]: id || null } }, true); } catch (e) {}
  toast(id ? 'أصل الذرية عندك: ' + nasab(P(id), 2) : 'رجعت لأصل الشجرة العام'); ui.last = null; renderTree(true);
}
async function setMe(id) {
  S.me = id; ui.focus = null; ui.cz = null;
  try { await fb.set('users/' + S.user.uid, { links: { [S.treeId]: id } }, true); } catch (e) {}
  if (isAdmin() && !S.tree.centerId) { try { await fb.update('trees/' + S.treeId, { centerId: id }); } catch (e) {} }
  toast('تم ربط حسابك بـ ' + nasab(P(id), 2)); renderTree(true);
}

/* ---------- الإضافة السريعة من مربعات الرسم ---------- */
function fQuick(kind, p) {
  const isChild = kind === 'child', sp = (p.spouses || []).map(P).filter(Boolean);
  let gd = kind === 'father' ? 'm' : kind === 'mother' ? 'f' : kind === 'spouse' ? (fem(p) ? 'm' : 'f') : 'm';
  const t = { father: 'الأب', mother: 'الأم', spouse: g(p, 'زوجة', 'زوج'), child: 'ابن أو بنت' }[kind];
  sheet(`<h2>إضافة ${t} لـ ${esc(nasab(p, 1))}</h2>
  ${isChild ? `<div class="row" style="margin-top:10px">${seg('qkg', [['m', 'ابن'], ['f', 'بنت']], 'm')}</div>` : ''}
  <label for="qkn">الاسم <small>${isChild ? 'الاسم الأول يكفي' : 'الاسم الأول يكفي، أو الكامل مع العائلة لربطه بشخص موجود'}</small></label>
  <input id="qkn" class="in" autocomplete="off" enterkeyhint="done">
  ${isChild && sp.length ? `<label for="qko">${g(p, 'الأم', 'الأب')}</label><select id="qko" class="in">${sp.map(x => `<option value="${esc(x.id)}">${esc(nasab(x, 1))}</option>`).join('')}<option value="">غير محدد</option></select>` : ''}
  <label class="chk" style="margin-top:12px"><input type="checkbox" id="qkd"> متوفى</label>
  <div id="qkpv"></div><button class="btn block" id="qkgo">إضافة</button>`, 'form');
  const inp = $('#qkn'); setTimeout(() => inp.focus(), 200);
  if (isChild) bindSeg('qkg', v => (gd = v));
  const box = isChild ? null : bindPlanBox(inp, $('#qkpv'), () => gd, 'link', null, p.id);
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('#qkgo').click(); } });
  $('#qkgo').addEventListener('click', async e => {
    const dead = $('#qkd').checked; let ops = [];
    if (isChild) {
      const n = inp.value.trim(); if (!n) return toast('اكتب الاسم');
      if ((S.kidsOf.get(p.id) || []).some(k => N(k.name) === N(n))) return toast('يوجد ابن بهذا الاسم');
      const o = $('#qko') ? $('#qko').value : '', fa = fem(p) ? o || null : p.id, mo = fem(p) ? p.id : o || null;
      const d = mk(n, gd, fa, fa && P(fa) ? famOf(P(fa)) : ''); d.motherId = mo; d.deceased = dead;
      ops = [{ op: 'add', id: rid(), data: d }];
    } else {
      const pl = box.get(); if (!pl) return toast('اكتب الاسم');
      const sid = pl.dup ? pl.dup.p.id : pl.selfId; if (sid === p.id) return toast('لا يمكن ربط الشخص بنفسه');
      ops = pl.dup ? [] : pl.ops.map(o => (o.op === 'add' && kind === 'father' && !o.data.family ? { ...o, data: { ...o.data, family: famOf(p) } } : o));
      const self = ops.find(o => o.id === sid); if (self && dead) self.data.deceased = true;
      if (kind === 'spouse') ops.push({ op: 'spouse', a: p.id, b: sid });
      else { ops.push({ op: 'patch', id: p.id, data: { [kind === 'father' ? 'fatherId' : 'motherId']: sid } }); const other = P(kind === 'father' ? p.motherId : p.fatherId); if (other) ops.push({ op: 'spouse', a: other.id, b: sid }); }
    }
    e.target.disabled = true;
    if (await submit(ops, 'إضافة ' + t)) { if (kind === 'spouse') { const sid = ops.find(o => o.op === 'spouse').b; setTimeout(() => afterSpouse(P(p.id) || p, sid, true), 300); } else closeSheet(); } else e.target.disabled = false;
  });
}

/* ---------- تبويب القرابة ---------- */
function vRel() { return `<h2 class="sec">حاسبة القرابة</h2><p class="muted" style="margin-top:0">اختر شخصين لتعرف صلة القرابة بينهما، بالدم أو بالمصاهرة.</p><label>الشخص الأول</label><div id="ra"></div><label>الشخص الثاني</label><div id="rb"></div><div id="rr"></div>`; }
function bindRel() {
  const show = () => {
    const [a, b] = ui.rel, o = $('#rr'); if (!a || !b || !S.P.has(a) || !S.P.has(b)) { o.innerHTML = ''; return; }
    const A = P(a), B = P(b), r = relation(a, b);
    if (r && r.same) { o.innerHTML = '<div class="res"><p class="big">نفس الشخص</p></div>'; return; }
    if (!r) { o.innerHTML = `<div class="res"><p class="big">لا توجد صلة مسجلة في الشجرة</p><p>قد تكون الصلة موجودة لكن بعض الآباء أو الأمهات غير مُضافين بعد.</p></div>`; return; }
    const back = relation(b, a);
    let path = ''; if (r.pa) { const ids = [...r.pa, ...r.pb.slice(0, -1).reverse()]; path = `<p>الأصل المشترك: <b>${esc(nasab(P(r.pa[r.pa.length - 1]), 2))}</b></p><div class="path">${ids.map(i => `<span>${esc(shown(P(i)))}</span>`).join('')}</div>`; }
    o.innerHTML = `<div class="res"><p class="big">${esc(relLine(r, A, B))}</p>${back && back.w ? `<p>${esc(relLine(back, B, A))}</p>` : ''}${path}</div>`;
  };
  picker($('#ra'), { value: P(ui.rel[0]), onPick: p => { ui.rel[0] = p && p.id; show(); }, ph: 'ابحث بالاسم' });
  picker($('#rb'), { value: P(ui.rel[1]), onPick: p => { ui.rel[1] = p && p.id; show(); }, ph: 'ابحث بالاسم' });
  show();
}

/* ---------- تبويب المراجعة ---------- */
/* ---------- عرض تفاصيل الطلب قبل القبول ---------- */
function pendingAdds() { const m = new Map(); for (const it of S.props) for (const o of it.ops || []) if (o.op === 'add') m.set(o.id, o.data); return m; }
function opsList(ops) {
  const pend = pendingAdds();
  for (const o of ops) if (o.op === 'add') pend.set(o.id, o.data);
  const who = (id, depth = 3) => {
    if (S.base.has(id)) { const p = S.base.get(id); return `<button class="chip mini ${p.gender === 'f' ? 'f' : 'm'}" data-open="${esc(id)}">${esc(nasab(P(id) || p, depth))}</button>`; }
    const d = pend.get(id); if (!d) return '<span class="muted">شخص غير موجود</span>';
    const f = d.fatherId ? (S.base.has(d.fatherId) ? nasab(P(d.fatherId), 2) : (pend.get(d.fatherId) || {}).name) : '';
    return `<b>${esc(d.name)}${f ? ' ' + (d.gender === 'f' ? 'بنت' : 'بن') + ' ' + esc(f) : ''}</b> <span class="newtag">جديد</span>`;
  };
  const FL = { name: 'الاسم', gender: 'الجنس', fatherId: 'الأب', motherId: 'الأم', family: 'العائلة', birth: 'الميلاد', death: 'الوفاة', deceased: 'الوفاة', notes: 'ملاحظات', photo: 'الصورة', at: 'الترتيب بين الإخوة' };
  const val = (k, v) => {
    if (k === 'gender') return v === 'f' ? 'أنثى' : 'ذكر';
    if (k === 'deceased') return v ? 'متوفى' : 'على قيد الحياة';
    if (k === 'photo') return v ? 'صورة جديدة' : 'بدون صورة';
    if (k === 'at') return '…';
    if (k === 'fatherId' || k === 'motherId') return v ? null : 'بدون';
    return v == null || v === '' ? '—' : String(v);
  };
  const cell = (k, v) => { const t = val(k, v); return t === null ? who(v, 2) : esc(t); };
  return ops.map(o => {
    if (o.op === 'add') {
      const d = o.data, bits = [];
      if (d.fatherId) bits.push(`الأب: ${who(d.fatherId, 2)}`);
      if (d.motherId) bits.push(`الأم: ${who(d.motherId, 2)}`);
      if (!d.fatherId && !d.motherId) bits.push('<span class="warn">بدون والدين في الشجرة</span>');
      if (d.birth) bits.push('الميلاد: ' + esc(d.birth));
      if (d.deceased) bits.push('متوفى');
      return `<li><span class="opk add">إضافة ${d.gender === 'f' ? 'أنثى' : 'ذكر'}</span> <b>${esc(d.name)}</b>${d.family ? ' ' + esc(d.family) : ''}<div class="opd">${bits.join(' · ')}</div></li>`;
    }
    if (o.op === 'patch') {
      const cur = S.base.get(o.id) || pend.get(o.id) || {};
      const rows = Object.entries(o.data).map(([k, v]) => `<div class="chg"><span class="muted">${FL[k] || k}:</span> <s>${cell(k, cur[k])}</s> ← <b>${cell(k, v)}</b></div>`).join('');
      return `<li><span class="opk edit">تعديل</span> ${who(o.id)}<div class="opd">${rows}</div></li>`;
    }
    if (o.op === 'spouse') return `<li><span class="opk add">زواج</span> ${who(o.a, 2)} و ${who(o.b, 2)}</li>`;
    if (o.op === 'unspouse') return `<li><span class="opk del">فك زواج</span> ${who(o.a, 2)} و ${who(o.b, 2)}</li>`;
    return `<li><span class="opk del">حذف</span> ${who(o.id)}</li>`;
  }).join('');
}
function vRev() {
  if (S.role === 'editor') return `<h2 class="sec">طلباتي بانتظار الموافقة</h2>${S.props.length ? S.props.map(i => `<div class="card"><p class="muted" style="margin:0">${esc(when(i.at))}</p><ul class="ops">${opsList(i.ops || [])}</ul><button class="btn alt" data-cancel="${esc(i.id)}">إلغاء الطلب</button></div>`).join('') : '<p class="muted">لا توجد طلبات معلّقة. كل ما أضفته تمت مراجعته.</p>'}`;
  return `<h2 class="sec">طلبات المراجعة</h2><p class="muted" style="margin-top:0">إضافات المساهمين لا تظهر للعائلة حتى توافق عليها.</p>${S.props.length > 1 ? '<button class="btn alt" data-act="approveall" style="margin-top:0">قبول الكل</button>' : ''}${S.props.length ? S.props.map(i => `<div class="card"><p style="margin:0"><b>${esc(i.byName || 'أحد أفراد العائلة')}</b> <span class="muted">· ${esc(when(i.at))}</span></p><ul class="ops">${opsList(i.ops || [])}</ul><div class="row"><button class="btn" data-dec="1" data-i="${esc(i.id)}">قبول</button><button class="btn alt" data-dec="0" data-i="${esc(i.id)}">رفض</button></div></div>`).join('') : '<p class="muted">لا توجد طلبات جديدة.</p>'}`;
}
async function decide(id, ok) {
  const it = S.props.find(i => i.id === id); if (!it) return;
  try { await fb.batch([...(ok ? opsToBatch(it.ops || []) : []), { t: 'delete', path: tp('proposals/' + id) }]); toast(ok ? 'تمت الموافقة' : 'تم الرفض'); }
  catch (e) { console.error(e); toast('تعذّر التنفيذ، حاول مرة أخرى'); }
}

/* ---------- تبويب العائلة: الأعضاء والدعوات ---------- */
function vFam() {
  const ms_ = [...S.members.values()].sort((a, b) => (b.role === 'admin') - (a.role === 'admin') || (a.joinedAt || 0) - (b.joinedAt || 0));
  let h = `<h2 class="sec">أفراد التطبيق (${num(ms_.length)})</h2><div class="list">${ms_.map(m => {
    const owner = m.id === S.tree.ownerUid, me = m.id === S.user.uid;
    const ctl = isAdmin() && !owner && !me ? `<select class="in" style="width:auto;min-height:40px" data-role="${esc(m.id)}">${['admin', 'editor', 'viewer'].map(r => `<option value="${r}" ${m.role === r ? 'selected' : ''}>${ROLE[r]}</option>`).join('')}</select><button class="chipbtn" data-rm="${esc(m.id)}">إزالة</button>` : `<span class="role">${owner ? 'المالك' : ROLE[m.role] || ''}</span>`;
    return `<div class="li"><span class="av m" style="width:40px;height:40px;border-color:var(--gold);font-weight:700">${esc((m.name || '؟').trim().charAt(0))}</span><span><b>${esc(m.name || 'عضو')}${me ? ' (أنت)' : ''}</b><small dir="ltr" style="text-align:right">${esc(m.contact || '')}</small></span><span class="end row">${ctl}</span></div>`;
  }).join('')}</div>`;
  if (isAdmin()) h += `<h2 class="sec">دعوة فرد من العائلة</h2><div class="card"><p class="muted" style="margin-top:0">أنشئ رابطاً وأرسله بالواتساب. صلاحية الرابط ٧ أيام.</p>${seg('ir', [['editor', 'مساهم'], ['viewer', 'مشاهد'], ['admin', 'مشرف']], 'editor')}
  <p class="muted" id="irh" style="font-size:14px">المساهم يضيف ويعدّل، وتصلك إضافاته للموافقة.</p><button class="btn" id="igo">إنشاء رابط دعوة</button><div id="iout"></div></div>`;

  return h;
}
function bindFam() {
  if (!isAdmin()) return;
  let role = 'editor';
  const H = { editor: 'المساهم يضيف ويعدّل، وتصلك إضافاته للموافقة.', viewer: 'المشاهد يتصفح الشجرة فقط.', admin: 'المشرف يضيف مباشرة ويوافق على الطلبات ويدير الأعضاء. أعطها لمن تثق به.' };
  bindSeg('ir', v => { role = v; $('#irh').textContent = H[v]; });
  $('#igo').addEventListener('click', async e => {
    e.target.disabled = true;
    const code = Math.random().toString(36).slice(2, 8) + Math.random().toString(36).slice(2, 8);
    try {
      await fb.set(tp('invites/' + code), { role, title: S.tree.title || '', createdBy: S.user.uid, createdAt: Date.now(), expiresAt: fb.ts(new Date(Date.now() + 7 * 864e5)) });
      const link = `${location.origin}${location.pathname}?join=${S.treeId}.${code}`;
      const msg = `أدعوك للانضمام إلى شجرة عائلتنا «${S.tree.title || ''}» بصفة ${ROLE[role]}:\n${link}`;
      $('#iout').innerHTML = `<p class="link">${esc(link)}</p><div class="row"><a class="btn wa" href="https://wa.me/?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">إرسال بالواتساب</a><button class="btn alt" id="icp">نسخ الرابط</button>${navigator.share ? '<button class="btn alt" id="ish">مشاركة</button>' : ''}</div>`;
      $('#icp').addEventListener('click', () => navigator.clipboard.writeText(link).then(() => toast('تم النسخ'), () => toast('تعذّر النسخ')));
      const sh = $('#ish'); if (sh) sh.addEventListener('click', () => navigator.share({ title: 'دعوة لشجرة العائلة', text: msg }).catch(() => {}));
    } catch (x) { toast('تعذّر إنشاء الرابط'); }
    e.target.disabled = false;
  });
}

/* ---------- تبويب المزيد ---------- */
function depth(id, seen = new Set()) { if (seen.has(id)) return 0; seen.add(id); let m = 0; for (const k of S.kidsOf.get(id) || []) m = Math.max(m, depth(k.id, seen)); seen.delete(id); return 1 + m; }
function treeIssues() {
  const out = [];
  const groups = new Map();
  for (const p of S.P.values()) {
    const F = P(p.fatherId), M = P(p.motherId);
    if ((F && fem(F)) || (M && !fem(M))) {
      const nf = M && !fem(M) ? M.id : (F && !fem(F) ? F.id : null), nm = F && fem(F) ? F.id : (M && fem(M) ? M.id : null);
      out.push({ p, text: F && fem(F) ? `الأب مسجّل «${shown(F)}» وهي أنثى` : `الأم مسجّلة «${shown(M)}» وهو ذكر`, ops: [{ op: 'patch', id: p.id, data: { fatherId: nf, motherId: nm } }], fixText: 'تبديل الأب والأم' });
    }
    for (const [k, t] of [['fatherId', 'الأب'], ['motherId', 'الأم']]) if (p[k] && S.P.has(p[k]) && isDesc(p.id, p[k])) out.push({ p, text: `${t} «${shown(P(p[k]))}» من ذريته نفسه`, ops: [{ op: 'patch', id: p.id, data: { [k]: null } }], fixText: 'فك هذا الربط' });
    for (const s of p.spouses || []) { const q = P(s); if (q && q.gender === p.gender && p.id < q.id) out.push({ p, text: `${g(p, 'زوجته', 'زوجها')} «${shown(q)}» مسجّل بنفس الجنس`, act: 'spouses' }); }
    const ch = parse(p.name).chain;
    // «ناصر حسين» وأبوه حسين موجود ← الاسم «ناصر» فقط
    if (F && !fem(F) && ch.length > 1 && N(ch[1]) === N(F.name)) out.push({ p, text: `الاسم «${p.name}» فيه اسم الأب مكرر`, ops: [{ op: 'patch', id: p.id, data: { name: ch[0] } }], fixText: `تغييره إلى «${ch[0]}»`, kind: 'name' });
    // «ناصر حسين، فهد حسين…» بلا أب ← الأب «حسين»
    if (!p.fatherId && ch.length > 1 && !/^(عبد|ابو|أبو)$/.test(ch[1])) { const key = N(ch[1]) + '|' + N(famOf(p)) + '|' + (p.motherId || ''); if (!groups.has(key)) groups.set(key, []); groups.get(key).push(p); }
  }
  for (const arr of groups.values()) {
    const p = arr[0], ch = parse(p.name).chain, fname = ch[1], fam = famOf(p), M = P(p.motherId);
    if (arr.length < 2 && !M) continue; // اسم مركب منفرد بلا أم: قد يكون اسماً واحداً
    const fid = rid(), d = mk(fname, 'm', null, fam);
    const ops = [{ op: 'add', id: fid, data: d }, ...arr.map(x => ({ op: 'patch', id: x.id, data: { fatherId: fid, name: parse(x.name).chain[0] } }))];
    if (M) ops.push({ op: 'spouse', a: M.id, b: fid });
    out.push({ p, text: `${arr.map(x => x.name).slice(0, 4).join('، ')}${arr.length > 4 ? '…' : ''}: بلا أب، والاسم يدل أن الأب «${fname}${fam ? ' ' + fam : ''}»${M ? ` زوج ${shown(M)}` : ''}`, ops, fixText: `إضافة الأب «${fname}» وربطهم`, kind: 'father' });
  }
  return out;
}
function vMore() {
  const ps = [...S.P.values()], r = roots()[0];
  const st = [['الإجمالي', ps.length], ['الذكور', ps.filter(p => p.gender === 'm').length], ['الإناث', ps.filter(fem).length], ['الأجيال', r ? depth(r.id) : 0], ['العوائل', new Set(ps.map(famOf).filter(Boolean)).size], ['المتوفون', ps.filter(p => p.deceased).length]];
  const th = LS.get('theme') || 'auto';
  let h = `<h2 class="sec">إحصائيات</h2><div class="stats">${st.map(([t, v]) => `<div class="stat"><b>${num(v)}</b><span>${t}</span></div>`).join('')}</div>
  <h2 class="sec">عرضي الشخصي</h2><div class="card"><p class="muted" style="margin-top:0">إعدادات لك وحدك، ولا تغيّر ما يراه الآخرون.</p>
  <label style="margin-top:0">أنا في الشجرة <small>(مركز عرض «العائلة» عندك)</small></label><div id="pme"></div>
  <label>أصل «الذرية» عندي</label><div id="proot"></div>${S.myRoot ? '<button class="lnk" data-act="myrootreset">استخدام أصل الشجرة العام</button>' : ''}</div>
  <h2 class="sec">المظهر</h2>${seg('th', [['auto', 'تلقائي'], ['light', 'فاتح'], ['dark', 'ليلي']], th)}
  <h2 class="sec">طباعة وتصدير</h2><div class="row"><button class="btn" data-act="print" style="margin-top:0">طباعة الشجرة / حفظ PDF</button><button class="btn alt" data-act="export" style="margin-top:0">تنزيل نسخة احتياطية</button></div>
  <p class="muted" style="font-size:14px">تُطبع الشجرة كما تظهر في عرض «رسم». وسّع الفروع التي تريدها قبل الطباعة.</p>`;
  if (isAdmin()) { const is = treeIssues(); h += `<h2 class="sec">فحص الشجرة</h2>${is.length ? `<p class="warn" style="margin-top:0">وجدنا ${num(is.length)} ملاحظة في الروابط والأسماء:</p>${is.length > 1 ? `<button class="btn alt" data-act="fixall" style="margin-top:0;margin-bottom:10px">إصلاح الكل (${num(is.length)})</button>` : ''}<div class="list">${is.slice(0, 50).map((x, i) => `<div class="li">${av(x.p, 36)}<span><b>${esc(nasab(x.p, 2))}</b><small>${esc(x.text)}</small></span><span class="end row">${x.ops ? `<button class="chipbtn" data-fix="${i}">${esc(x.fixText)}</button>` : x.act ? `<button class="chipbtn" data-act="${x.act}" data-id="${esc(x.p.id)}">تصحيح</button>` : ''}<button class="chipbtn" data-open="${esc(x.p.id)}">فتح</button></span></div>`).join('')}</div>` : '<p class="muted" style="margin-top:0">لا توجد أخطاء في الروابط ✓</p>'}`; }
  if (isAdmin()) {
    const F = S.tree.families || [];
    h += `<h2 class="sec">العوائل</h2><div class="card"><p class="muted" style="margin-top:0">تظهر أزراراً فوق الشجرة. لكل عائلة اسم وجد أكبر تبدأ منه قائمتها.</p>
    ${F.map((f, i) => `<div class="famrow"><input class="in famn" data-i="${i}" value="${esc(f.name || '')}" placeholder="اسم العائلة"><div id="famr${i}" style="margin-top:6px"></div>${f.rootId && S.P.has(f.rootId) ? `<p class="muted" style="font-size:13px;margin:4px 0 0">الجد الأكبر الحالي: <b>${esc(nasab(P(f.rootId), 2))}</b> · الذرية ${num(dc(f.rootId))}. اضغط الخانة لعرض الأكبر ذرية.</p>` : '<p class="muted" style="font-size:13px;margin:4px 0 0">اضغط الخانة لعرض الأجداد الأكبر ذرية.</p>'}<button class="lnk dzb" data-famdel="${i}">حذف هذه العائلة</button></div>`).join('')}
    <div class="row">${!F.length && suggestFams().length ? `<button class="btn" data-act="famsuggest" style="margin-top:6px">اقتراح تلقائي: ${esc(suggestFams().map(f => f.name).join(' و '))}</button>` : ''}<button class="btn alt" data-act="famadd" style="margin-top:6px">إضافة عائلة</button></div></div>`;
    if (S.storage !== 2) h += `<h2 class="sec">تحسين الحفظ</h2><div class="card" style="border-color:var(--gold)"><p style="margin-top:0">الشجرة محفوظة بالطريقة القديمة (مستند لكل شخص). النقل للحفظ المحسّن يقلل القراءات من ${num(S.base.size)} إلى نحو ${num(Math.ceil(S.base.size / CAP) + 1)} في كل فتحة، فيبقى التطبيق مجانياً مع عدد أعضاء أكبر.</p><button class="btn" data-act="migrate">نقل البيانات الآن</button></div>`;
  }
  if (isAdmin()) h += `<h2 class="sec">إعدادات المشرف</h2><div class="card">
  <label for="st" style="margin-top:0">اسم الشجرة</label><input id="st" class="in" value="${esc(S.tree.title || '')}">
  <label>مركز عرض «العائلة» للجميع <small>(لمن لم يحدد نفسه في الشجرة)</small></label><div id="sc"></div>
  <label>أصل عرض «الذرية» للجميع <small>(لمن لم يختر أصلاً خاصاً)</small></label><div id="sr"></div>
  <h3 class="h3">الخصوصية</h3>
  <label class="chk"><input type="checkbox" id="hp" ${S.tree.hideFemPhotos ? 'checked' : ''}> إخفاء صور النساء عن الجميع</label>
  <label class="chk"><input type="checkbox" id="hn" ${S.tree.hideFemNames ? 'checked' : ''}> إظهار النساء كـ«كريمة فلان» للمشاهدين</label></div>
  <h2 class="sec">استيراد البيانات</h2><div class="card"><p class="muted" style="margin-top:0">اختر ملف GEDCOM (‎.ged) من MyHeritage أو غيره، أو ملف نسخة احتياطية، أو الصق البيانات المنسوخة من نسخة Claude السابقة.</p><textarea id="imp" class="in" rows="3" dir="ltr" placeholder='{"people":[...]}'></textarea><div class="row"><button class="btn" id="igo2">استيراد</button><label class="btn alt" style="margin-top:16px">اختيار ملف<input type="file" id="impf" accept=".json,.ged,.gedcom,application/json,text/plain" hidden></label></div></div>`;
  h += `<h2 class="sec">الحساب</h2><div class="row"><button class="btn alt" data-act="home" style="margin-top:0">كل أشجاري</button><button class="btn alt" data-act="logout" style="margin-top:0">تسجيل الخروج</button>${S.tree.ownerUid !== S.user.uid ? '<button class="btn alt dzb" data-act="leave" style="margin-top:0">مغادرة الشجرة</button>' : ''}</div><p class="muted" style="font-size:13px">صلاحيتك في هذه الشجرة: <b>${ROLE[S.role] || ''}</b></p><p class="muted" style="font-size:13px">${esc(myName())}</p>`;
  return h;
}
function bindMore() {
  bindSeg('th', v => { LS.set('theme', v); applyTheme(); });
  picker($('#pme'), { value: P(S.me), onPick: p => p && setMe(p.id), ph: 'ابحث عن اسمك' });
  picker($('#proot'), { ...rootPick(), value: P(S.myRoot) || null, onPick: p => p && setMyRoot(p.id), ph: 'ابحث عن الجد' });
  if (!isAdmin()) return;
  $('#st').addEventListener('change', e => saveTree({ title: e.target.value.trim() }));
  picker($('#sr'), { ...rootPick(), value: P(S.tree.rootId) || roots()[0], onPick: p => p && saveTree({ rootId: p.id }), ph: 'ابحث عن الجد' });
  (S.tree.families || []).forEach((f, i) => {
    picker($('#famr' + i), { ...rootPick(f.name), value: P(f.rootId), onPick: p => { if (!p) return; const F = [...S.tree.families]; F[i] = { ...F[i], rootId: p.id, name: F[i].name && F[i].name !== 'عائلة جديدة' ? F[i].name : (famOf(p) || p.name) }; saveTree({ families: F }); }, ph: 'الجد الأكبر لهذه العائلة' });
  });
  document.querySelectorAll('.famn').forEach(inp => inp.addEventListener('change', () => { const F = [...S.tree.families]; F[+inp.dataset.i] = { ...F[+inp.dataset.i], name: inp.value.trim() }; saveTree({ families: F }); }));
  picker($('#sc'), { value: P(S.tree.centerId), onPick: p => p && saveTree({ centerId: p.id }), ph: 'ابحث عن الشخص' });
  $('#hp').addEventListener('change', e => saveTree({ hideFemPhotos: e.target.checked }));
  $('#hn').addEventListener('change', e => saveTree({ hideFemNames: e.target.checked }));
  $('#igo2').addEventListener('click', () => importData($('#imp').value));
  $('#impf').addEventListener('change', async e => { const f = e.target.files[0]; if (f) importData(await f.text()); });
}
async function saveTree(x) { try { await fb.update('trees/' + S.treeId, x); toast('تم الحفظ'); } catch (e) { toast('تعذّر الحفظ'); } }
async function importData(txt) {
  txt = String(txt || '').replace(/^﻿/, '');
  if (/^\s*0\s+HEAD/.test(txt)) return importGedcom(txt);
  let d; try { d = JSON.parse(txt); } catch (e) { return toast('البيانات غير صحيحة'); }
  const people = Array.isArray(d) ? d : d.people; if (!Array.isArray(people) || !people.length) return toast('لا يوجد أشخاص في البيانات');
  await writePeople(people, d.settings || {});
}
async function writePeople(people, st) {
  const clean = p => ({ name: String(p.name || ''), gender: p.gender === 'f' ? 'f' : 'm', fatherId: p.fatherId || null, motherId: p.motherId || null, family: p.family || '', spouses: Array.isArray(p.spouses) ? p.spouses : [], at: p.at || 0, birth: p.birth || '', death: p.death || '', deceased: !!p.deceased, notes: p.notes || '', photo: typeof p.photo === 'string' && p.photo.startsWith('data:image/') ? p.photo : null, by: S.user.uid });
  const valid = people.filter(p => p.id && /^[\w-]+$/.test(p.id));
  const ops = S.storage === 2 ? opsToChunks(valid.map(p => ({ op: 'add', id: p.id, data: clean(p) }))) : valid.map(p => ({ t: 'set', path: tp('people/' + p.id), data: clean(p) }));
  try {
    toast('جارٍ الاستيراد…');
    await fb.batch(ops);
    const up = {}; if (st && st.rootId) up.rootId = st.rootId; if (st && st.title && !S.tree.title) up.title = st.title; if (Object.keys(up).length) await fb.update('trees/' + S.treeId, up);
    toast(`تم استيراد ${num(valid.length)} شخصاً`); ui.inited = false; ui.tab = 'tree'; renderTree(true);
  } catch (e) { console.error(e); toast('تعذّر الاستيراد'); }
}

/* ---------- استيراد GEDCOM (من MyHeritage وغيره) ---------- */
function parseGedcom(txt) {
  const indi = {}, fam = {}; let cur = null, kind = null, sub = null;
  for (const ln of txt.split(/\r?\n/)) {
    const m = ln.match(/^\s*(\d+)\s+(@[^@]+@)?\s*(\S+)\s?(.*)$/); if (!m) continue;
    const lv = +m[1], xref = m[2], tag = m[3], val = (m[4] || '').trim();
    if (lv === 0) { cur = null; if (xref && tag === 'INDI') { cur = indi[xref] = { id: xref, famc: [], fams: [] }; kind = 'I'; } else if (xref && tag === 'FAM') { cur = fam[xref] = { chil: [] }; kind = 'F'; } continue; }
    if (!cur) continue;
    if (lv === 1) {
      sub = tag;
      if (kind === 'I') { if (tag === 'NAME' && cur.name == null) cur.name = val; else if (tag === 'SEX') cur.sex = val; else if (tag === 'DEAT') cur.dead = true; }
      else { if (tag === 'HUSB') cur.husb = val; else if (tag === 'WIFE') cur.wife = val; else if (tag === 'CHIL') cur.chil.push(val); }
    } else if (lv === 2 && kind === 'I') {
      if (sub === 'NAME' && tag === 'GIVN' && cur.givn == null) cur.givn = val;
      if (sub === 'NAME' && tag === 'SURN' && cur.surn == null) cur.surn = val;
      if (sub === 'BIRT' && tag === 'DATE') cur.birth = val;
      if (sub === 'DEAT' && tag === 'DATE') cur.death = val;
    }
  }
  return { indi, fam };
}
const gGiven = i => (i.givn != null ? i.givn : String(i.name || '').replace(/\/[^/]*\//, '')).replace(/\s+/g, ' ').trim();
const gSurn = i => (i.surn != null ? i.surn : (String(i.name || '').match(/\/([^/]*)\//) || [])[1] || '').trim();
const gUnknown = i => !gGiven(i) || /^(غير معروف|غير معروفة|unknown|\?)$/i.test(gGiven(i));
function gedToPeople(g, skipUnknown) {
  const idOf = x => 'g' + String(x).replace(/[^\w]/g, '');
  const keep = new Set(Object.values(g.indi).filter(i => !(skipUnknown && gUnknown(i))).map(i => i.id));
  const M = new Map(); let at = 0;
  for (const i of Object.values(g.indi)) if (keep.has(i.id)) M.set(i.id, { id: idOf(i.id), name: '', gender: i.sex === 'F' ? 'f' : 'm', fatherId: null, motherId: null, family: gSurn(i), spouses: [], at: at++, birth: i.birth || '', death: i.death || '', deceased: !!(i.dead || i.death), _g: gGiven(i) || 'غير معروف' });
  for (const f of Object.values(g.fam)) {
    const h = keep.has(f.husb) ? f.husb : null, w = keep.has(f.wife) ? f.wife : null;
    if (h && w) { M.get(h).spouses.push(idOf(w)); M.get(w).spouses.push(idOf(h)); }
    for (const c of f.chil) if (M.has(c)) { const p = M.get(c); if (h) p.fatherId = idOf(h); if (w) p.motherId = idOf(w); }
  }
  // «سعد خليفه احمد» مع وجود الأب في الشجرة ← الاسم الأول فقط، والنسب يُبنى من الروابط
  for (const p of M.values()) { const ch = parse(p._g).chain; p.name = p.fatherId && ch.length > 1 ? ch[0] : p._g; delete p._g; }
  return [...M.values()];
}
function importGedcom(txt) {
  let g; try { g = parseGedcom(txt); } catch (e) { return toast('تعذّر قراءة الملف'); }
  const all = Object.values(g.indi), n = all.length, fams = Object.keys(g.fam).length;
  if (!n) return toast('لا يوجد أشخاص في الملف');
  const unk = all.filter(gUnknown).length, males = all.filter(i => i.sex === 'M').length;
  sheet(`<h2>استيراد شجرة من ملف GEDCOM</h2>
  <div class="stats" style="margin-top:12px"><div class="stat"><b>${num(n)}</b><span>شخصاً</span></div><div class="stat"><b>${num(fams)}</b><span>أسرة</span></div><div class="stat"><b>${num(males)}</b><span>ذكور</span></div><div class="stat"><b>${num(n - males)}</b><span>إناث</span></div></div>
  ${unk ? `<label class="chk" style="margin-top:16px"><input type="checkbox" id="gsu" checked> تجاهل ${num(unk)} من الأسماء «غير معروف»</label>` : ''}
  <p class="muted">تُنقل الأسماء والروابط والجنس وتواريخ الميلاد والوفاة. الصور لا تُنقل، وتقدر تضيفها من صفحة كل شخص.</p>
  ${S.P.size ? `<p class="warn">الشجرة فيها ${num(S.P.size)} شخصاً حالياً. الاستيراد يضيف الجدد فوقهم، وقد يتكرر بعض الأشخاص.</p>` : ''}
  <button class="btn block" id="ggo">استيراد ${num(n)} شخصاً</button>`, 'form');
  $('#ggo').addEventListener('click', async e => { e.target.disabled = true; e.target.textContent = 'جارٍ الاستيراد…'; await writePeople(gedToPeople(g, $('#gsu') ? $('#gsu').checked : false), {}); closeSheet(); });
}
function exportData() {
  const data = { app: 'family-tree', exportedAt: new Date().toISOString(), settings: { title: S.tree.title, rootId: S.tree.rootId }, people: [...S.base.values()].map(({ _c, ...p }) => (S.storage === 2 ? { ...p, photo: S.photos.get(p.id) || null } : p)) };
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
  a.download = `شجرة-العائلة-${new Date().toISOString().slice(0, 10)}.json`; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

/* ================= النافذة السفلية: صفحة الشخص والنماذج ================= */
function sheet(html, kind) { $('#shc').innerHTML = html; $('#sh').hidden = false; ui.sheet = kind; $('.pn').scrollTop = 0; }
function closeSheet() { const s = $('#sh'); if (s) s.hidden = true; ui.sheet = null; ui.cardId = null; }
const chip = (x, ref) => `<button class="chip ${fem(x) ? 'f' : 'm'}${x.deceased ? ' dead' : ''}" data-open="${esc(x.id)}">${av(x, 32)}<span>${esc(shown(x))}${famOf(x) && famOf(x) !== famOf(ref) ? ' ' + esc(famOf(x)) : ''}</span></button>`;
function openCard(id) {
  const p = P(id); if (!p) return closeSheet();
  ui.cardId = id; const w = canW();
  const F = P(p.fatherId), M = P(p.motherId), sp = (p.spouses || []).map(x => P(x)).filter(Boolean);
  const sib = new Map(); for (const k of [...(S.kidsOf.get(p.fatherId) || []), ...(S.kidsOf.get(p.motherId) || [])]) if (k.id !== id) sib.set(k.id, k);
  const ks = S.kidsOf.get(id) || [], ok = fem(p) ? 'fatherId' : 'motherId', gr = new Map();
  for (const k of ks) { const x = S.P.has(k[ok]) ? k[ok] : ''; if (!gr.has(x)) gr.set(x, []); gr.get(x).push(k); }
  const addc = (act, t) => (w ? `<button class="chip add" data-act="${act}" data-id="${esc(id)}">+ ${t}</button>` : '');
  const badges = [p.deceased && g(p, 'رحمه الله', 'رحمها الله'), famOf(p) && 'عائلة ' + famOf(p), dc(id) && 'الذرية: ' + num(dc(id))].filter(Boolean);
  let h = `<div class="hero ${fem(p) ? 'f' : 'm'}${p.deceased ? ' dead' : ''}">${av(p, 128)}<h2>${esc(nasab(p, 4))}</h2><div class="badges">${badges.map(b => `<span>${esc(b)}</span>`).join('')}</div>${p.pending ? '<p class="pendtag" style="color:#f3d18a">بانتظار موافقة المشرف</p>' : ''}</div>`;
  const tl = [];
  if (p.birth) tl.push(['الميلاد', p.birth]);
  for (const s of sp) tl.push([g(p, 'الزواج من ', 'الزواج من ') + shown(s), famOf(s) && famOf(s) !== famOf(p) ? 'من عائلة ' + famOf(s) : '']);
  if (ks.length) tl.push([`${num(ks.length)} من الأبناء والبنات`, ks.slice(0, 6).map(shown).join('، ') + (ks.length > 6 ? '…' : '')]);
  if (p.deceased || p.death) tl.push(['الوفاة', p.death || '']);
  if (w) h += `<div class="topacts"><button class="btn alt" data-act="edit" data-id="${esc(id)}">تعديل البيانات</button>${sp.length ? `<button class="btn alt" data-act="spouses" data-id="${esc(id)}">${g(p, 'تعديل الزوجات', 'تعديل الأزواج')}</button>` : ''}${ks.length ? `<button class="btn alt" data-act="kids" data-id="${esc(id)}">تعديل الأبناء</button>` : ''}<button class="btn alt dzb" data-act="del" data-id="${esc(id)}">حذف</button></div>`;
  if (tl.length) h += `<ul class="timeline">${tl.map(([a, b]) => `<li><b>${esc(a)}</b>${b ? `<span>${esc(b)}</span>` : ''}</li>`).join('')}</ul>`;
  if (p.notes) h += `<p class="note">${esc(p.notes)}</p>`;
  h += `<div class="h3 row" style="justify-content:space-between"><span>الوالدان</span>${w && (F || M) ? `<button class="lnk" data-act="edit" data-id="${esc(id)}">تصحيح الوالدين</button>` : ''}</div><div class="chips">${F ? chip(F, p) : addc('father', 'إضافة الأب')}${M ? chip(M, p) : addc('mother', 'إضافة الأم')}</div>`;
  h += `<div class="h3 row" style="justify-content:space-between"><span>${g(p, 'الزوجات', 'الزوج')}</span>${w && sp.length ? `<button class="lnk" data-act="spouses" data-id="${esc(id)}">تعديل أو إزالة</button>` : ''}</div><div class="chips">${sp.map(x => chip(x, p)).join('')}${addc('spouse', g(p, 'زوجة', 'زوج'))}</div>`;
  if (sib.size) h += `<div class="h3">الإخوة والأخوات (${num(sib.size)})</div><div class="chips">${[...sib.values()].map(x => chip(x, p)).join('')}</div>`;
  h += `<div class="h3 row" style="justify-content:space-between"><span>الأبناء والبنات${ks.length ? ' (' + num(ks.length) + ')' : ''}</span>${w && ks.length ? `<button class="lnk" data-act="kids" data-id="${esc(id)}">تعديل أو إزالة</button>` : ''}</div>`;
  for (const [x, arr] of gr) { if (gr.size > 1) h += `<p class="muted" style="margin:8px 0 4px">من ${esc(x ? shown(P(x)) : 'غير محدد')}</p>`; h += `<div class="chips">${arr.map(k => chip(k, p)).join('')}</div>`; }
  h += `<div class="chips" style="margin-top:8px">${addc('child-m', 'ابن')}${addc('child-f', 'بنت')}</div>`;
  h += `<div class="acts">${w ? `<button data-act="edit" data-id="${esc(id)}">تعديل البيانات والصورة</button>` : ''}<button data-act="showfam" data-id="${esc(id)}">عرض عائلته (في الوسط)</button><button data-act="branch" data-id="${esc(id)}">عرض ذريته</button>${S.me !== id ? `<button data-act="me" data-id="${esc(id)}">هذا أنا</button>` : ''}${isAdmin() && S.tree.centerId !== id ? `<button data-act="center" data-id="${esc(id)}">مركز العائلة للجميع</button>` : ''}<button data-act="relwith" data-id="${esc(id)}">صلة القرابة معه</button>${S.myRoot !== id ? `<button data-act="myroot" data-id="${esc(id)}">أصل الذرية عندي</button>` : ''}${isAdmin() && S.tree.rootId !== id ? `<button data-act="setroot" data-id="${esc(id)}">أصل الذرية للجميع</button>` : ''}${w ? `<button data-act="dead" data-id="${esc(id)}">${p.deceased ? 'إلغاء تحديد الوفاة' : 'تحديد كمتوفى'}</button>` : ''}${w ? `<button class="dz" data-act="del" data-id="${esc(id)}">حذف</button>` : ''}</div>`;
  sheet(h, 'card');
}
function fSmart() {
  let gd = 'm', mother = null;
  sheet(`<h2>إضافة ذكية</h2><p class="muted">اكتب الاسم الرباعي أو الخماسي مع العائلة. يتعرّف التطبيق على الأب والجد الموجودين ويربطهم، ويضيف الناقص منهم.</p>
  <label for="sm">الاسم الكامل</label><input id="sm" class="in" placeholder="مثال: سعد خليفة أحمد السعيد" autocomplete="off">
  <div class="row" style="margin-top:12px">${seg('sg', [['m', 'ذكر'], ['f', 'أنثى']], 'm')}</div><div id="pv"></div>
  <label>الأم <small>(اختياري)</small></label><div id="smo"></div>
  <label for="sb">الميلاد <small>(اختياري)</small></label><input id="sb" class="in" placeholder="مثال: 1405هـ">
  <label class="chk" style="margin-top:14px"><input type="checkbox" id="sd"> متوفى</label>
  <label class="chk" id="frc" hidden><input type="checkbox" id="force"> أضفه رغم وجود شخص مطابق</label>
  <button class="btn block" id="sgo">إضافة إلى الشجرة</button>
  <p class="muted" style="font-size:14px">لإضافة عدة أبناء دفعة واحدة أو زوجة أو أب: افتح صفحة الشخص.</p>`, 'form');
  const box = bindPlanBox($('#sm'), $('#pv'), () => gd, 'add', pl => { $('#frc').hidden = !(pl && pl.dup); });
  bindSeg('sg', v => { gd = v; box.upd(); });
  picker($('#smo'), { filter: fem, onPick: p => (mother = p), ph: 'ابحث عن الأم في الشجرة' });
  setTimeout(() => $('#sm').focus(), 250);
  $('#sgo').addEventListener('click', async () => {
    const pl = box.get(); if (!pl) return toast('اكتب الاسم أولاً');
    if (pl.dup && !$('#force').checked) return toast('يوجد شخص مطابق في الشجرة');
    const self = pl.ops.find(o => o.id === pl.selfId);
    Object.assign(self.data, { motherId: mother ? mother.id : null, birth: $('#sb').value.trim(), deceased: $('#sd').checked });
    const ops = [...pl.ops]; if (mother && self.data.fatherId && !(mother.spouses || []).includes(self.data.fatherId)) ops.push({ op: 'spouse', a: self.data.fatherId, b: mother.id });
    if (await submit(ops, 'إضافة ' + pl.chain.join(' '))) { ui.openWhen = pl.selfId; ui.tab = 'tree'; ui.q = ''; closeSheet(); renderTree(true); if (S.P.has(pl.selfId)) { ui.openWhen = null; revealPath(pl.selfId); renderTree(true); openCard(pl.selfId); } }
  });
}
function fChild(p, gd0) {
  let gd = gd0; const sp = (p.spouses || []).map(x => P(x)).filter(Boolean);
  sheet(`<h2>إضافة أبناء لـ ${esc(nasab(p, 2))}</h2><div class="row" style="margin-top:10px">${seg('cg', [['m', 'أبناء'], ['f', 'بنات']], gd)}</div>
  <label for="cn">الأسماء <small>كل اسم في سطر لإضافة عدة أشخاص دفعة واحدة</small></label><textarea id="cn" class="in" rows="4" placeholder="منير&#10;خليفة&#10;بدر"></textarea>
  ${sp.length ? `<label for="co">${g(p, 'الأم', 'الأب')}</label><select id="co" class="in">${sp.map(x => `<option value="${esc(x.id)}">${esc(nasab(x, 2))}</option>`).join('')}<option value="">غير محدد</option></select>` : ''}
  <div id="cpv"></div><button class="btn block" id="cgo">إضافة</button>`, 'form');
  const exist = () => new Set((S.kidsOf.get(p.id) || []).map(k => N(k.name)));
  const prev = () => { const ex = exist(), ls = $('#cn').value.split('\n').map(s => s.trim()).filter(Boolean); $('#cpv').innerHTML = ls.length ? `<div class="pv"><div class="steps">${ls.map(n => `<span class="st ${ex.has(N(n)) ? 'old' : 'new'}">${esc(n)}${ex.has(N(n)) ? ' · موجود' : ''}</span>`).join('')}</div>${ls.some(n => ex.has(N(n))) ? '<p class="warn">الأسماء الموجودة مسبقاً لن تُكرر.</p>' : ''}</div>` : ''; };
  bindSeg('cg', v => (gd = v)); $('#cn').addEventListener('input', prev);
  $('#cgo').addEventListener('click', async () => {
    const ex = exist(), ls = [...new Set($('#cn').value.split('\n').map(s => s.trim()).filter(Boolean))].filter(n => !ex.has(N(n)));
    if (!ls.length) return toast('اكتب اسماً جديداً واحداً على الأقل');
    const o = $('#co') ? $('#co').value : '', fa = fem(p) ? o || null : p.id, mo = fem(p) ? p.id : o || null;
    const fam = fa && P(fa) ? famOf(P(fa)) : '';
    const ops = ls.map(n => { const d = mk(n, gd, fa, fam); d.motherId = mo; return { op: 'add', id: rid(), data: d }; });
    if (await submit(ops, 'إضافة أبناء')) { ui.exp.add(p.id); renderTree(); fQuickEdit(ops.map(o => ({ id: o.id, ...o.data })), p.id); }
  });
}
function fQuickEdit(added, parentId) { fKids(added.map(x => P(x.id) || x), parentId, true); }
function fManageKids(p) { fKids(S.kidsOf.get(p.id) || [], p.id, false); }
function fKids(rows, parentId, justAdded) {
  const par = P(parentId), side = fem(par) ? 'motherId' : 'fatherId', other = fem(par) ? 'fatherId' : 'motherId', oT = fem(par) ? 'الأب' : 'الأم';
  const sps = (par.spouses || []).map(P).filter(Boolean);
  const oSel = (val, cls) => `<select class="in ${cls}">${sps.map(s => `<option value="${esc(s.id)}" ${val === s.id ? 'selected' : ''}>${esc(nasab(s, 1))}</option>`).join('')}<option value="" ${!val || !sps.some(s => s.id === val) ? 'selected' : ''}>${oT} غير محدد</option></select>`;
  if (!rows.length) return openCard(parentId);
  sheet(`<h2>${justAdded ? 'تمت الإضافة ✓' : 'تعديل أبناء ' + esc(nasab(par, 1))}</h2><p class="muted">${justAdded ? 'راجع بيانات كل واحد وعدّل ما تحتاج، أو اضغط «تم».' : 'صحّح الأسماء أو الجنس أو حالة الوفاة، أو أزل من أُضيف بالخطأ.'}</p>
  ${rows.length > 1 ? `<p class="muted" style="font-size:14px">الترتيب من الأكبر إلى الأصغر. حرّك بالسهمين ▲▼${rows.some(r => /\d{3,4}/.test(r.birth || '')) ? ' أو <button class="lnk" id="qbirth">رتّب حسب سنة الميلاد</button>' : ''}.</p>` : ''}
  ${sps.length ? `<label>تعيين ${oT} لكل الأبناء</label><select class="in" id="qall"><option value="">— اختر —</option>${sps.map(s => `<option value="${esc(s.id)}">${esc(nasab(s, 1))}</option>`).join('')}</select>` : ''}
  <div class="qlist">${rows.map((x, i) => { const hasKids = (S.kidsOf.get(x.id) || []).length > 0; return `<div class="qrow ${fem(x) ? 'f' : 'm'}" data-i="${i}">
    <div class="row qtop"><span class="ordbtns"><button type="button" data-mv="-1" aria-label="أكبر">▲</button><button type="button" data-mv="1" aria-label="أصغر">▼</button></span><input class="in qn" value="${esc(x.name)}" aria-label="الاسم"></div>
    <div class="row" style="margin-top:8px">${seg('qg' + i, [['m', 'ذكر'], ['f', 'أنثى']], x.gender)}
    <label class="chk" style="margin:0"><input type="checkbox" class="qd" ${x.deceased ? 'checked' : ''}> متوفى</label></div>
    <input class="in qb" value="${esc(x.birth || '')}" placeholder="الميلاد (اختياري)" style="margin-top:8px">
    ${sps.length ? `<div style="margin-top:8px"><small class="muted">${oT}</small>${oSel(x[other], 'qo')}</div>` : ''}
    <div class="row qact" style="margin-top:8px">${seg('qa' + i, [['keep', 'إبقاء'], ['unlink', 'ليس من أبنائه'], ...(hasKids ? [] : [['del', 'حذف نهائياً']])], 'keep')}</div>
    ${hasKids ? '<p class="muted" style="font-size:13px;margin:6px 0 0">لديه أبناء، فلا يُحذف نهائياً. يمكنك فك ربطه فقط.</p>' : ''}</div>`; }).join('')}</div>
  <div class="row"><button class="btn" id="qok">حفظ التعديلات</button><button class="btn alt" data-open="${esc(parentId)}">${justAdded ? 'تم' : 'إلغاء'}</button></div>`, 'form');
  const gs = rows.map(x => x.gender), acts = rows.map(() => 'keep');
  const ql = document.querySelector('.qlist');
  ql.addEventListener('click', e => { const b = e.target.closest('[data-mv]'); if (!b) return; const r = b.closest('.qrow'); if (+b.dataset.mv < 0 && r.previousElementSibling) ql.insertBefore(r, r.previousElementSibling); else if (+b.dataset.mv > 0 && r.nextElementSibling) ql.insertBefore(r.nextElementSibling, r); r.classList.add('moved'); setTimeout(() => r.classList.remove('moved'), 400); });
  const qb = $('#qbirth'); if (qb) qb.addEventListener('click', () => { const yr = r => { const m = (r.querySelector('.qb').value || '').match(/\d{3,4}/); return m ? +m[0] : Infinity; }; [...ql.children].sort((x, y) => yr(x) - yr(y)).forEach(r => ql.appendChild(r)); toast('رُتّبوا حسب سنة الميلاد'); });
  const qa = $('#qall'); if (qa) qa.addEventListener('change', () => { if (qa.value) document.querySelectorAll('.qo').forEach(s => (s.value = qa.value)); });
  const label = () => { const n = acts.filter(x => x !== 'keep').length; $('#qok').textContent = n ? `حفظ التعديلات (${num(n)} إزالة)` : 'حفظ التعديلات'; };
  rows.forEach((x, i) => {
    const row = () => document.querySelector(`.qrow[data-i="${i}"]`);
    bindSeg('qg' + i, v => { gs[i] = v; row().classList.toggle('f', v === 'f'); row().classList.toggle('m', v === 'm'); });
    bindSeg('qa' + i, v => { acts[i] = v; row().classList.toggle('gone', v !== 'keep'); label(); });
  });
  $('#qok').addEventListener('click', async () => {
    const ops = [], order = [...document.querySelectorAll('.qrow')].map(r => +r.dataset.i), atMap = new Map();
    if (order.some((v, k) => v !== k)) { const base = Math.min(...rows.map(r => +r.at || 0)) || Date.now(); order.forEach((idx, k) => atMap.set(idx, base + k)); }
    document.querySelectorAll('.qrow').forEach(r => {
      const i = +r.dataset.i, x = P(rows[i].id) || rows[i];
      if (acts[i] === 'del') { ops.push({ op: 'del', id: x.id }); return; }
      const d = { name: r.querySelector('.qn').value.trim() || x.name, gender: gs[i], deceased: r.querySelector('.qd').checked, birth: r.querySelector('.qb').value.trim() };
      const qo = r.querySelector('.qo'); if (qo) d[other] = qo.value || null;
      if (atMap.has(i)) d.at = atMap.get(i);
      if (acts[i] === 'unlink') d[side] = null;
      const ch = {}; for (const k in d) if (nv(d[k]) !== nv(x[k])) ch[k] = d[k];
      if (Object.keys(ch).length) ops.push({ op: 'patch', id: x.id, data: ch });
    });
    if (!ops.length) return openCard(parentId);
    const dels = ops.filter(o => o.op === 'del').length;
    if (dels) return fConfirm(`حذف ${num(dels)} نهائياً من الشجرة وحفظ باقي التعديلات؟`, 'نعم، احفظ', async () => { if (await submit(ops, 'تعديل الأبناء')) openCard(parentId); });
    if (await submit(ops, 'تعديل الأبناء')) openCard(parentId);
  });
}
function fSpouses(p) {
  const rows = (p.spouses || []).map(P).filter(Boolean);
  if (!rows.length) return openCard(p.id);
  const T = g(p, 'الزوجات', 'الأزواج');
  sheet(`<h2>تعديل ${T} لـ ${esc(nasab(p, 1))}</h2><p class="muted">صحّح الاسم أو الجنس، أو فك الزواج إذا انربط بالخطأ.</p>
  <div class="qlist">${rows.map((x, i) => {
    const kidsTogether = (S.kidsOf.get(p.id) || []).filter(k => k.fatherId === x.id || k.motherId === x.id).length;
    const otherLinks = (S.kidsOf.get(x.id) || []).length || P(x.fatherId) || P(x.motherId) || (x.spouses || []).filter(s => s !== p.id && S.P.has(s)).length;
    const sameG = x.gender === p.gender;
    return `<div class="qrow ${fem(x) ? 'f' : 'm'}" data-i="${i}">
    ${sameG ? `<p class="warn" style="margin:0 0 6px">مسجّل بنفس جنس ${esc(shown(p))}. صحّح الجنس أو فك الزواج.</p>` : ''}
    <input class="in qn" value="${esc(x.name)}" aria-label="الاسم">
    <input class="in qf" value="${esc(x.family || '')}" placeholder="العائلة" style="margin-top:8px">
    <div class="row" style="margin-top:8px">${seg('sg' + i, [['m', 'ذكر'], ['f', 'أنثى']], x.gender)}
    <label class="chk" style="margin:0"><input type="checkbox" class="qd" ${x.deceased ? 'checked' : ''}> متوفى</label></div>
    ${kidsTogether ? `<p class="muted" style="font-size:13px;margin:6px 0 0">بينهما ${num(kidsTogether)} من الأبناء</p>` : ''}
    <div class="row" style="margin-top:8px">${seg('sa' + i, [['keep', 'إبقاء'], ['unlink', 'فك الزواج'], ...(otherLinks || kidsTogether ? [] : [['del', 'حذف نهائياً']])], 'keep')}</div>
    <button type="button" class="lnk" data-open="${esc(x.id)}" style="margin-top:4px">فتح صفحته</button></div>`; }).join('')}</div>
  <div class="row"><button class="btn" id="spok">حفظ التعديلات</button><button class="btn alt" data-open="${esc(p.id)}">إلغاء</button></div>`, 'form');
  const gs = rows.map(x => x.gender), acts = rows.map(() => 'keep');
  rows.forEach((x, i) => {
    const row = () => document.querySelector(`.qrow[data-i="${i}"]`);
    bindSeg('sg' + i, v => { gs[i] = v; row().classList.toggle('f', v === 'f'); row().classList.toggle('m', v === 'm'); });
    bindSeg('sa' + i, v => { acts[i] = v; row().classList.toggle('gone', v !== 'keep'); });
  });
  $('#spok').addEventListener('click', async () => {
    const ops = [];
    document.querySelectorAll('.qrow').forEach(r => {
      const i = +r.dataset.i, x = P(rows[i].id) || rows[i];
      if (acts[i] === 'del') { ops.push({ op: 'del', id: x.id }); return; }
      if (acts[i] === 'unlink') {
        ops.push({ op: 'unspouse', a: p.id, b: x.id });
        for (const k of S.kidsOf.get(p.id) || []) { if (k.fatherId === x.id) ops.push({ op: 'patch', id: k.id, data: { fatherId: null } }); if (k.motherId === x.id) ops.push({ op: 'patch', id: k.id, data: { motherId: null } }); }
      }
      const d = { name: r.querySelector('.qn').value.trim() || x.name, family: r.querySelector('.qf').value.trim(), gender: gs[i], deceased: r.querySelector('.qd').checked };
      const ch = {}; for (const k in d) if (nv(d[k]) !== nv(x[k])) ch[k] = d[k];
      if (Object.keys(ch).length) ops.push({ op: 'patch', id: x.id, data: ch });
    });
    if (!ops.length) return openCard(p.id);
    const risky = ops.filter(o => o.op === 'del' || o.op === 'unspouse').length;
    if (risky) return fConfirm(`فك ${num(risky)} زواج أو حذف وحفظ التعديلات؟`, 'نعم، احفظ', async () => { if (await submit(ops, 'تعديل ' + T)) openCard(p.id); });
    if (await submit(ops, 'تعديل ' + T)) openCard(p.id);
  });
}
function orphanKids(p, sid) {
  const pSide = fem(p) ? 'motherId' : 'fatherId', sSide = fem(p) ? 'fatherId' : 'motherId';
  const a1 = (S.kidsOf.get(p.id) || []).filter(k => !k[sSide] || !S.P.has(k[sSide])).map(k => ({ k, set: { [sSide]: sid } }));
  const a2 = (S.kidsOf.get(sid) || []).filter(k => !k[pSide] || !S.P.has(k[pSide])).map(k => ({ k, set: { [pSide]: p.id } }));
  return [...a1, ...a2];
}
function fLinkKids(p, sid, list) {
  const sp = P(sid), only = (p.spouses || []).filter(x => S.P.has(x)).length <= 1;
  sheet(`<h2>ربط الأبناء</h2><p class="muted">هؤلاء أبناء ${esc(shown(p))} أو ${esc(shown(sp))} وأحد والديهم غير محدد. حدد من هم أبناؤهما معاً:</p>
  <div class="list" style="margin-top:10px">${list.map((x, i) => `<label class="li chk" style="margin:0"><input type="checkbox" class="lkk" data-i="${i}" ${only ? 'checked' : ''}>${av(x.k, 34)}<span><b>${esc(nasab(x.k, 1))}</b></span></label>`).join('')}</div>
  <div class="row"><button class="btn" id="lkok">ربط المحدّدين</button><button class="btn alt" data-open="${esc(p.id)}">تخطي</button></div>`, 'form');
  $('#lkok').addEventListener('click', async () => {
    const ops = [...document.querySelectorAll('.lkk')].filter(c => c.checked).map(c => { const x = list[+c.dataset.i]; return { op: 'patch', id: x.k.id, data: x.set }; });
    if (!ops.length) return openCard(p.id);
    if (await submit(ops, 'ربط الأبناء')) openCard(p.id);
  });
}
async function afterSpouse(p, sid, closeOnly) {
  const list = orphanKids(p, sid);
  if (list.length) return fLinkKids(p, sid, list);
  closeOnly ? closeSheet() : openCard(p.id);
}
function fLink(p, kind) {
  const gd = kind === 'father' ? 'm' : kind === 'mother' ? 'f' : fem(p) ? 'm' : 'f';
  const t = kind === 'father' ? 'إضافة الأب' : kind === 'mother' ? 'إضافة الأم' : g(p, 'إضافة زوجة', 'إضافة زوج');
  sheet(`<h2>${t} لـ ${esc(nasab(p, 2))}</h2><p class="muted">اكتب الاسم كاملاً مع العائلة. إن كان موجوداً سيُربط به، وإن كان من عائلة أخرى ستُنشأ له سلسلته.</p>
  <label for="ln">الاسم الكامل</label><input id="ln" class="in" autocomplete="off" placeholder="${kind === 'spouse' ? (gd === 'f' ? 'مثال: نوره عبدالله المحسن' : 'مثال: سعد خليفة السعيد') : 'الاسم مع اسم أبيه والعائلة'}"><div id="lpv"></div><button class="btn block" id="lgo">حفظ</button>`, 'form');
  const box = bindPlanBox($('#ln'), $('#lpv'), () => gd, 'link', null, p.id);
  $('#lgo').addEventListener('click', async () => {
    const pl = box.get(); if (!pl) return toast('اكتب الاسم أولاً');
    const sid = pl.dup ? pl.dup.p.id : pl.selfId, ops = pl.dup ? [] : [...pl.ops];
    if (sid === p.id) return toast('لا يمكن ربط الشخص بنفسه');
    if (kind === 'spouse') ops.push({ op: 'spouse', a: p.id, b: sid });
    else { ops.push({ op: 'patch', id: p.id, data: { [kind === 'father' ? 'fatherId' : 'motherId']: sid } }); const other = P(kind === 'father' ? p.motherId : p.fatherId); if (other) ops.push({ op: 'spouse', a: other.id, b: sid }); }
    if (await submit(ops, t)) { if (kind === 'spouse') setTimeout(() => afterSpouse(P(p.id) || p, sid, false), 300); else openCard(p.id); }
  });
}
function readPhoto(file) { return new Promise((res, rej) => { const img = new Image(), u = URL.createObjectURL(file); img.onload = () => { const s = 220, c = document.createElement('canvas'); c.width = c.height = s; const m = Math.min(img.width, img.height); c.getContext('2d').drawImage(img, (img.width - m) / 2, (img.height - m) / 2, m, m, 0, 0, s, s); URL.revokeObjectURL(u); res(c.toDataURL('image/jpeg', 0.8)); }; img.onerror = rej; img.src = u; }); }
function isDesc(a, b) { const st = [a], seen = new Set(); while (st.length) { const c = st.pop(); for (const k of S.kidsOf.get(c) || []) { if (k.id === b) return true; if (!seen.has(k.id)) { seen.add(k.id); st.push(k.id); } } } return false; }
function fEdit(p) {
  let gd = p.gender, photo = p.photo || null, fa = p.fatherId || null, mo = p.motherId || null;
  sheet(`<h2>تعديل ${esc(shown(p))}</h2>
  <div class="row" style="margin-top:10px"><span id="epv">${av({ ...p, photo }, 72)}</span><label class="btn alt" style="margin:0">اختيار صورة<input type="file" id="eph" accept="image/*" hidden></label><button class="btn alt" id="erm" style="margin:0">إزالة</button></div>
  <label for="en">الاسم</label><input id="en" class="in" value="${esc(p.name)}">
  <label for="ef">العائلة</label><input id="ef" class="in" value="${esc(p.family || '')}" placeholder="${esc(famOf(p))}">
  <div class="row" style="margin-top:14px">${seg('eg', [['m', 'ذكر'], ['f', 'أنثى']], gd)}</div>
  <label class="row" style="justify-content:space-between"><span>الأب</span><button type="button" class="lnk" id="efax">بدون أب</button></label><div id="efa"></div><label class="row" style="justify-content:space-between"><span>الأم</span><button type="button" class="lnk" id="emox">بدون أم</button></label><div id="emo"></div>
  <label for="eb">الميلاد</label><input id="eb" class="in" value="${esc(p.birth || '')}" placeholder="مثال: 1390هـ">
  <label for="ed">الوفاة</label><input id="ed" class="in" value="${esc(p.death || '')}">
  <label class="chk" style="margin-top:14px"><input type="checkbox" id="ex" ${p.deceased ? 'checked' : ''}> متوفى</label>
  <label for="eo">ملاحظات</label><textarea id="eo" class="in" rows="3">${esc(p.notes || '')}</textarea>
  <button class="btn block" id="ego">حفظ التعديلات</button>`, 'form');
  bindSeg('eg', v => (gd = v));
  const ok = x => x.id !== p.id && !isDesc(p.id, x.id);
  picker($('#efa'), { value: P(fa), filter: x => x.gender === 'm' && ok(x), onPick: x => (fa = x ? x.id : null), ph: 'ابحث عن الأب' });
  picker($('#emo'), { value: P(mo), filter: x => fem(x) && ok(x), onPick: x => (mo = x ? x.id : null), ph: 'ابحث عن الأم' });
  $('#efax').addEventListener('click', () => { fa = null; $('#efa input').value = ''; $('#efa input').placeholder = 'بدون أب، أو ابحث لاختيار أب'; });
  $('#emox').addEventListener('click', () => { mo = null; $('#emo input').value = ''; $('#emo input').placeholder = 'بدون أم، أو ابحث لاختيار أم'; });
  $('#eph').addEventListener('change', async e => { const f = e.target.files[0]; if (!f) return; try { photo = await readPhoto(f); $('#epv').innerHTML = av({ ...p, photo }, 72); } catch (x) { toast('تعذّر قراءة الصورة'); } });
  $('#erm').addEventListener('click', () => { photo = null; $('#epv').innerHTML = av({ ...p, photo: null }, 72); });
  $('#ego').addEventListener('click', async () => {
    const d = { name: $('#en').value.trim(), family: $('#ef').value.trim(), gender: gd, fatherId: fa, motherId: mo, birth: $('#eb').value.trim(), death: $('#ed').value.trim(), deceased: $('#ex').checked, notes: $('#eo').value.trim(), photo };
    if (!d.name) return toast('الاسم مطلوب');
    const ch = {}; for (const k in d) if (nv(d[k]) !== nv(p[k])) ch[k] = d[k];
    if (!Object.keys(ch).length) return openCard(p.id);
    if (await submit([{ op: 'patch', id: p.id, data: ch }], 'تعديل ' + p.name)) openCard(p.id);
  });
}
function fDel(p) {
  if ((S.kidsOf.get(p.id) || []).length) return sheet(`<h2>لا يمكن حذف ${esc(shown(p))}</h2><p>${g(p, 'لديه', 'لديها')} أبناء في الشجرة. احذفهم أو انقلهم أولاً حتى لا ينقطع النسب.</p><div class="row"><button class="btn" data-act="kids" data-id="${esc(p.id)}">تعديل الأبناء</button><button class="btn alt" data-open="${esc(p.id)}">رجوع</button></div>`, 'form');
  sheet(`<h2>حذف ${esc(nasab(p, 2))}؟</h2><p class="muted">سيُزال من الشجرة ومن روابط الزواج.</p><div class="row"><button class="btn red" id="dgo">نعم، احذف</button><button class="btn alt" data-open="${esc(p.id)}">إلغاء</button></div>`, 'form');
  $('#dgo').addEventListener('click', async () => { if (await submit([{ op: 'del', id: p.id }], 'حذف ' + p.name)) closeSheet(); });
}
function fConfirm(text, okText, fn) {
  sheet(`<h2>${esc(text)}</h2><div class="row"><button class="btn red" id="cfok">${esc(okText)}</button><button class="btn alt" data-act="close">إلغاء</button></div>`, 'form');
  $('#cfok').addEventListener('click', async () => { closeSheet(); await fn(); });
}

/* ================= الأحداث ================= */
document.addEventListener('click', async e => {
  const t = e.target.closest('[data-tab],[data-famsel],[data-famdel],[data-tog],[data-ftog],[data-focus],[data-fix],[data-open],[data-act],[data-dec],[data-cancel],[data-opentree],[data-rm]'); if (!t) return;
  if (ui.dragged && t.closest('#chart')) { ui.dragged = false; return; }
  const d = t.dataset;
  if (d.opentree) return openTree(d.opentree);
  if (d.tab) { ui.tab = d.tab; closeSheet(); renderTree(true); scrollTo(0, 0); return; }
  if (d.tog) { ui.exp.has(d.tog) ? ui.exp.delete(d.tog) : ui.exp.add(d.tog); if ($('#tv')) { $('#tv').innerHTML = treeBody(); afterTreeBody(); } return; }
  if (d.famsel != null) { ui.fam = +d.famsel; LS.set('fam:' + S.treeId, ui.fam); ui.root = null; ui.cz = null; ui.searchAll = false; const fr = famRoot(); if (fr) { ui.exp.add(fr.id); for (const k of S.kidsOf.get(fr.id) || []) ui.exp.add(k.id); } if (ui.view === 'family') { ui.view = 'list'; LS.set('view', 'list'); renderTree(true); } else if ($('#tv')) { $('#tv').innerHTML = treeBody(); afterTreeBody(); } return; }
  if (d.famdel != null) { const F = [...(S.tree.families || [])]; F.splice(+d.famdel, 1); saveTree({ families: F }); return; }
  if (d.focus) { ui.focus = d.focus; ui.cz = null; if ($('#tv')) { $('#tv').innerHTML = treeBody(); afterTreeBody(); } return; }
  if (d.ftog) { ui.fexp.has(d.ftog) ? ui.fexp.delete(d.ftog) : ui.fexp.add(d.ftog); if ($('#tv')) { $('#tv').innerHTML = treeBody(); afterTreeBody(); } return; }
  if (d.fix) { const x = treeIssues()[+d.fix]; if (x && x.ops) { t.disabled = true; if (await submit(x.ops, 'تصحيح ' + x.p.name)) { ui.last = null; renderTree(true); } } return; }
  if (d.open) return openCard(d.open);
  if (d.dec) { t.disabled = true; return decide(d.i, d.dec === '1'); }
  if (d.cancel) { try { await fb.del(tp('proposals/' + d.cancel)); toast('أُلغي الطلب'); } catch (x) { toast('تعذّر الإلغاء'); } return; }
  if (d.rm) { const m = S.members.get(d.rm); return fConfirm(`إزالة ${m ? m.name : 'العضو'} من الشجرة؟`, 'إزالة', async () => { try { await fb.del(tp('members/' + d.rm)); toast('تمت الإزالة'); } catch (x) { toast('تعذّرت الإزالة'); } }); }
  const a = d.act, p = P(d.id);
  const tv = () => { if ($('#tv')) { $('#tv').innerHTML = treeBody(); afterTreeBody(); } };
  if (a === 'close') closeSheet();
  else if (a === 'gadd') fQuick(d.kind, p);
  else if (a === 'searchscope') { ui.searchAll = !ui.searchAll; tv(); }
  else if (a === 'famadd') { saveTree({ families: [...(S.tree.families || []), { name: 'عائلة جديدة', rootId: null }] }); }
  else if (a === 'famsuggest') { saveTree({ families: suggestFams() }); }
  else if (a === 'migrate') fConfirm(`نقل ${num(S.base.size)} شخصاً إلى الحفظ المحسّن؟ تأكد أولاً أنك نشرت قواعد الحماية الجديدة.`, 'نعم، انقل', migrateStorage);
  else if (a === 'fixall') { const is = treeIssues(); fConfirm(`تطبيق ${num(is.length)} إصلاح؟`, 'نعم، أصلح الكل', async () => { if (await submit(is.flatMap(x => x.ops || []), 'إصلاح الشجرة')) { ui.last = null; renderTree(true); } }); }
  else if (a === 'me') setMe(d.id);
  else if (a === 'gome') { ui.focus = null; ui.cz = null; tv(); }
  else if (a === 'moreup') { ui.fUp = Math.min(6, ui.fUp + 1); tv(); }
  else if (a === 'addmode') { ui.addMode = !ui.addMode; LS.set('addMode', ui.addMode ? '1' : '0'); tv(); }
  else if (a === 'center') { saveTree({ centerId: p.id }); }
  else if (a === 'showfam') { ui.focus = p.id; ui.view = 'family'; LS.set('view', 'family'); ui.tab = 'tree'; ui.q = ''; ui.cz = null; closeSheet(); renderTree(true); scrollTo(0, 0); }
  else if (a === 'smart') fSmart();
  else if (a === 'child-m' || a === 'child-f') fChild(p, a.slice(-1));
  else if (a === 'spouse' || a === 'father' || a === 'mother') fLink(p, a);
  else if (a === 'edit') fEdit(p);
  else if (a === 'kids') fManageKids(p);
  else if (a === 'spouses') fSpouses(p);
  else if (a === 'del') fDel(p);
  else if (a === 'dead') { if (await submit([{ op: 'patch', id: p.id, data: { deceased: !p.deceased } }], (p.deceased ? 'إلغاء وفاة ' : 'وفاة ') + p.name)) openCard(p.id); }
  else if (a === 'branch') { ui.root = p.id; ui.exp.add(p.id); if (ui.view === 'family') { ui.view = 'chart'; LS.set('view', 'chart'); } ui.tab = 'tree'; ui.q = ''; ui.cz = null; closeSheet(); renderTree(true); scrollTo(0, 0); }
  else if (a === 'relwith') { ui.rel = [p.id, null]; ui.tab = 'rel'; closeSheet(); renderTree(true); }
  else if (a === 'setroot') saveTree({ rootId: p.id });
  else if (a === 'myroot') setMyRoot(p.id);
  else if (a === 'myrootreset') setMyRoot(null);
  else if (a === 'unroot') { ui.root = null; ui.cz = null; tv(); }
  else if (a === 'expall') { for (const [k] of S.kidsOf) ui.exp.add(k); ui.cz = null; tv(); }
  else if (a === 'colall') { ui.exp.clear(); ui.cz = null; tv(); }
  else if (a === 'zin' || a === 'zout') { const z = $('#csv')._zoom; z.zoomAt(a === 'zin' ? 1.25 : 0.8, z.box.width / 2, z.box.height / 2); }
  else if (a === 'zfit') $('#csv')._zoom.fit();
  else if (a === 'approveall') { t.disabled = true; try { const ops = []; for (const i of S.props) ops.push(...opsToBatch(i.ops || []), { t: 'delete', path: tp('proposals/' + i.id) }); await fb.batch(ops); toast('تمت الموافقة على الكل'); } catch (x) { toast('تعذّر إكمال الموافقة'); } }
  else if (a === 'print') { if (ui.view !== 'chart') { ui.view = 'chart'; LS.set('view', 'chart'); } printChart(); }
  else if (a === 'export') exportData();
  else if (a === 'home') goHome();
  else if (a === 'leave') fConfirm('مغادرة هذه الشجرة؟', 'مغادرة', async () => { try { await fb.del(tp('members/' + S.user.uid)); await fb.set('users/' + S.user.uid, { trees: fb.arrayRemove(S.treeId) }, true); goHome(); } catch (x) { toast('تعذّرت المغادرة'); } });
  else if (a === 'logout') fConfirm('تسجيل الخروج؟', 'خروج', async () => { closeTree(); LS.set('lastTree', ''); await fb.logout(); });
});
document.addEventListener('change', async e => {
  const s = e.target.closest('[data-role]'); if (!s) return;
  try { await fb.update(tp('members/' + s.dataset.role), { role: s.value }); toast('تم تغيير الصلاحية'); } catch (x) { toast('تعذّر التغيير'); }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && ui.sheet) closeSheet(); });
addEventListener('resize', () => { if ($('#csv')) { ui.cz = null; $('#tv').innerHTML = treeBody(); afterTreeBody(); } });

/* ================= البدء ================= */
(function start() {
  const j = new URLSearchParams(location.search).get('join');
  if (j && /^[\w-]+\.[\w-]+$/.test(j)) S.joinCode = j;
  if (!firebaseConfig.apiKey || /ضع/.test(firebaseConfig.apiKey)) { S.screen = 'config'; return renderApp(); }
  fb.init(firebaseConfig);
  fb.onUser(u => {
    S.user = u;
    if (!u) { closeTree(); S.screen = 'login'; S._homeShown = false; return renderApp(); }
    if (S.screen === 'tree') return;
    S.screen = 'home'; renderApp();
  });
})();
