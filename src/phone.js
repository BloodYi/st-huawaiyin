// 从「小手机」搬角色、音色、配音连接和密钥过来。只读它的设置，不改。
import {app, save} from './app.js';
import {ctx} from './tavern.js';
import {setKey, uid, VOICE_ENGINES} from './settings.js';

export const phone = () => ctx().extensionSettings?.stTtsDialogue || null;
function readKeys(scope) {
  return new Promise(ok => {
    let r; try { r = indexedDB.open('st-iphonie-keys'); } catch { return ok([]); }
    r.onupgradeneeded = () => r.transaction.abort(); r.onerror = () => ok([]);
    r.onsuccess = () => { const db = r.result; if (!db.objectStoreNames.contains('keys')) { db.close(); return ok([]); } const q = db.transaction('keys').objectStore('keys').getAll(); q.onsuccess = () => { db.close(); ok(q.result.filter(x => !scope || x.scope === scope)); }; q.onerror = () => { db.close(); ok([]); }; };
  });
}
export async function importPhone() {
  const p = phone(); if (!p) throw Error('没有找到小手机的设置'); const done = {cast: 0, keys: 0};
  for (const r of p.routes || []) {
    const name = String(r.name || '').trim(); if (!name || app.s.cast.some(c => c.name === name && String(c.cards) === String(r.cards || []))) continue;
    const g = /\b(1girl|female|woman)\b/i.test(r.appearance || '') ? 'female' : /\b(1boy|male|man)\b/i.test(r.appearance || '') ? 'male' : '', speed = Number(Object.values(r.bindings?.[r.engine] || {})[0]?.speed);
    app.s.cast.push({id: uid(), name, aliases: [...(r.aliases || [])], sex: g, look: '', tags: String(r.appearance || ''), negative: String(r.negative || ''), ref: r.ref?.full || null, useRef: r.ref?.enabled !== false, cards: [...(r.cards || [])], voice: r.voice ? {engine: r.engine, voice: r.voice, name: r.voiceName || '', model: r.model || '', speed: speed > 0 ? speed : 1} : null}); done.cast++;
  }
  for (const e of VOICE_ENGINES) { const c = p.connections?.[e]; if (!c) continue; const mine = app.s.voice.conns[e]; Object.assign(mine, {model: c.model || mine.model, relay: c.relay || '', params: {...mine.params, ...(c.params || {})}, ...(c.region ? {region: c.region} : {}), ...(c.relayApi ? {relayApi: c.relayApi} : {})}); }
  for (const row of await readKeys(p.scope)) { if (typeof row.key !== 'string' || !row.key.trim()) continue; if (VOICE_ENGINES.includes(row.engine)) { setKey(app.s, 'voice:' + row.engine, row.key.split('\n')[0]); done.keys++; } }
  save('import'); return done;
}
