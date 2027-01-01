// 从「小手机」搬角色、音色、配音连接和密钥过来。只读它的设置，不改。
import {app, save} from './app.js';
import {ctx} from './tavern.js';
import {hasAnyKey, isSafeAssetUrl, setKey, slotDestination, uid, upstreamOrigin, VOICE_ENGINES} from './settings.js';

export const phone = () => ctx().extensionSettings?.stTtsDialogue || null;
const cleanList = v => Array.isArray(v) ? v.map(x => typeof x === 'string' ? x.trim() : '').filter(Boolean) : [];
function readKeys(scope) {
  const wanted = typeof scope === 'string' ? scope.trim() : scope != null ? String(scope).trim() : '';
  if (!wanted) return Promise.resolve([]);
  return new Promise(ok => {
    let done = false;
    const finish = val => { if (!done) { done = true; clearTimeout(timer); ok(val); } };
    const timer = setTimeout(() => finish([]), 5000);
    let r; try { r = indexedDB.open('st-iphonie-keys'); } catch { return finish([]); }
    r.onblocked = () => finish([]);
    r.onupgradeneeded = () => { try { r.transaction.abort(); } catch { /* ignore */ } finish([]); };
    r.onerror = () => finish([]);
    r.onsuccess = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('keys')) { db.close(); return finish([]); }
      try {
        const q = db.transaction('keys').objectStore('keys').getAll();
        q.onsuccess = () => { db.close(); finish((q.result || []).filter(x => String(x?.scope ?? '').trim() === wanted)); };
        q.onerror = () => { db.close(); finish([]); };
      } catch { db.close(); finish([]); }
    };
  });
}
export async function importPhone() {
  const p = phone(); if (!p) throw Error('没有找到小手机的设置');
  const keyRows = await readKeys(p.scope);
  const keyByEngine = new Map();
  for (const row of keyRows) {
    if (typeof row?.key !== 'string' || !row.key.trim() || !VOICE_ENGINES.includes(row.engine)) continue;
    const first = row.key.split('\n').map(x => x.trim()).find(Boolean);
    if (first && !keyByEngine.has(row.engine)) keyByEngine.set(row.engine, first);
  }
  const nextCast = [];
  for (const r of Array.isArray(p.routes) ? p.routes : []) {
    if (!r || typeof r !== 'object') continue;
    const name = String(r.name || '').trim();
    const cards = cleanList(r.cards);
    if (!name || app.s.cast.some(c => c.name === name && String(c.cards) === String(cards))) continue;
    const g = /\b(1girl|female|woman)\b/i.test(r.appearance || '') ? 'female' : /\b(1boy|male|man)\b/i.test(r.appearance || '') ? 'male' : '';
    const bind = r.bindings?.[r.engine];
    const directSpeed = Number(bind?.speed);
    const nestedSpeed = bind && typeof bind === 'object' ? Number(Object.values(bind).find(v => v && typeof v === 'object' && Number.isFinite(Number(v.speed)))?.speed) : NaN;
    const speed = Number.isFinite(directSpeed) && directSpeed > 0 ? directSpeed : Number.isFinite(nestedSpeed) && nestedSpeed > 0 ? nestedSpeed : null;
    const refPath = r.ref?.full && isSafeAssetUrl(r.ref.full, {allowExternal: false}) ? r.ref.full : null;
    nextCast.push({
      id: uid(), name, aliases: cleanList(r.aliases), sex: g, look: '', tags: String(r.appearance || ''), negative: String(r.negative || ''),
      ref: refPath, useRef: r.ref?.enabled !== false, cards,
      voice: r.voice ? {engine: r.engine, voice: String(r.voice), name: String(r.voiceName || ''), model: String(r.model || ''), speed} : null,
    });
  }
  const nextConns = {};
  for (const e of VOICE_ENGINES) {
    const c = p.connections?.[e]; if (!c || typeof c !== 'object') continue;
    const mine = structuredClone(app.s.voice.conns[e]);
    const hasIncomingKey = keyByEngine.has(e);
    const hasExistingKey = hasAnyKey(app.s, 'voice:' + e);
    const curDest = slotDestination(app.s, 'voice:' + e);
    const newRelay = typeof c.relay === 'string' ? c.relay.trim() : '';
    const newDest = newRelay ? upstreamOrigin(newRelay) : curDest;
    const allowRelay = hasIncomingKey || !hasExistingKey || newDest === curDest;
    Object.assign(mine, {
      model: c.model || mine.model,
      ...(allowRelay ? {relay: newRelay} : {}),
      params: {...mine.params, ...(c.params && typeof c.params === 'object' ? c.params : {})},
      ...(c.region ? {region: c.region} : {}),
      ...(allowRelay && c.relayApi ? {relayApi: c.relayApi} : {}),
    });
    nextConns[e] = mine;
  }
  const snapCast = structuredClone(app.s.cast), snapConns = structuredClone(app.s.voice.conns);
  const done = {cast: nextCast.length, keys: 0};
  try {
    app.s.cast.push(...nextCast);
    for (const [e, conn] of Object.entries(nextConns)) app.s.voice.conns[e] = conn;
    for (const [e, k] of keyByEngine) { setKey(app.s, 'voice:' + e, k); done.keys++; }
  } catch (err) {
    app.s.cast = snapCast; app.s.voice.conns = snapConns;
    throw err;
  }
  save('import');
  return done;
}
