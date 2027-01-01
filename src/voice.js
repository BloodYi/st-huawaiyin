// 配音：接口层使用 Providers（Fish / MiniMax / ElevenLabs / MiMo / 豆包 / 自己的接口），这里管选音色、参考音频存储、缓存和播放。
import {Providers, buildRequest} from './core/providers.js';
import {customSlots} from './core/custom-voice.js';
import {TTSParameters as P} from './core/parameters.js';
import {effectChain} from './core/voice-fx.js';
import {sha256Hex} from './core/hash.js';
import {castOf} from './compose.js';
import {tavernFetch} from './tavern.js';
import {keyOf, uid, VOICE_ENGINES, VOICE_NAMES} from './settings.js';
import {ask} from './writer.js';

export const providers = new Providers(tavernFetch);
providers.proxy = (url, init, signal) => tavernFetch('/proxy/' + encodeURIComponent(url), {...init, signal});
export function loadVoiceKeys(s) { for (const e of VOICE_ENGINES) { try { providers.setKey(e, keyOf(s, 'voice:' + e, {strict: true})); } catch { providers.setKey(e, ''); } } }

// ---------- 按账号隔离的缓存 & 参考音频存储（IndexedDB + 有界内存回退） ----------
const DB = 'huawaiyin-audio', DB_VER = 2, LIMIT = 150 * 1024 * 1024, MEM_LIMIT = 20;
let opening;
const memCache = new Map();
const memRefs = new Map();
const open = () => opening ||= new Promise((ok, no) => {
  if (typeof indexedDB === 'undefined') return no(Error('IndexedDB 不可用'));
  const r = indexedDB.open(DB, DB_VER);
  r.onupgradeneeded = () => {
    const db = r.result;
    if (!db.objectStoreNames.contains('audio')) db.createObjectStore('audio', {keyPath: 'id'}).createIndex('at', 'at');
    if (!db.objectStoreNames.contains('refs')) db.createObjectStore('refs', {keyPath: 'id'});
  };
  r.onsuccess = () => { r.result.onclose = () => { opening = null; }; ok(r.result); };
  r.onerror = () => no(r.error);
}).catch(e => { opening = null; throw e; });
const storeOf = async (name, mode, run) => {
  const db = await open();
  return new Promise((ok, no) => {
    const t = db.transaction(name, mode), r = run(t.objectStore(name));
    t.oncomplete = () => ok(r?.result);
    t.onerror = t.onabort = () => no(t.error);
  });
};
const scopePrefix = scope => `${scope || 'default'}:`;
const memPut = (key, blob) => {
  memCache.delete(key); memCache.set(key, blob);
  while (memCache.size > MEM_LIMIT) memCache.delete(memCache.keys().next().value);
};
const recall = async key => {
  const fromDb = await storeOf('audio', 'readonly', s => s.get(key)).then(r => r?.blob || null).catch(() => null);
  return fromDb || memCache.get(key) || null;
};
export async function evictAudio(key) {
  memCache.delete(key);
  try { await storeOf('audio', 'readwrite', s => s.delete(key)); } catch { /* ignore */ }
}
async function keep(key, blob) {
  memPut(key, blob);
  try {
    await storeOf('audio', 'readwrite', s => s.put({id: key, blob, size: blob.size, at: Date.now()}));
    // 用 at 索引游标估算并按最旧时间逐条淘汰，避免一次性把全部音频字节读入内存。
    const db = await open();
    const metas = await new Promise((ok, no) => {
      const list = [], t = db.transaction('audio', 'readonly'), req = t.objectStore('audio').index('at').openCursor();
      req.onsuccess = () => { const c = req.result; if (!c) return ok(list); list.push({id: c.value.id, size: c.value.size || 0}); c.continue(); };
      t.onerror = t.onabort = () => no(t.error);
    });
    let total = metas.reduce((n, r) => n + r.size, 0);
    for (const r of metas) { if (total <= LIMIT) break; total -= r.size; await storeOf('audio', 'readwrite', s => s.delete(r.id)); }
  } catch { /* IndexedDB 不可用时仍保留有界内存缓存 */ }
}
export async function cacheSize(scope = '') {
  const pre = scope ? scopePrefix(scope) : '';
  try {
    const db = await open();
    return await new Promise((ok, no) => {
      let count = 0, bytes = 0;
      const t = db.transaction('audio', 'readonly'), req = t.objectStore('audio').openCursor();
      req.onsuccess = () => { const c = req.result; if (!c) return ok({count, bytes}); if (!pre || String(c.key).startsWith(pre)) { count++; bytes += c.value.size || 0; } c.continue(); };
      t.onerror = t.onabort = () => no(t.error);
    });
  } catch {
    let count = 0, bytes = 0;
    for (const [k, b] of memCache) if (!pre || k.startsWith(pre)) { count++; bytes += b.size || 0; }
    return {count, bytes};
  }
}
export async function clearCache(scope = '') {
  const pre = scope ? scopePrefix(scope) : '';
  for (const k of [...memCache.keys()]) if (!pre || k.startsWith(pre)) memCache.delete(k);
  if (!pre) return storeOf('audio', 'readwrite', s => s.clear()).catch(() => {});
  try {
    const db = await open();
    await new Promise((ok, no) => {
      const t = db.transaction('audio', 'readwrite'), req = t.objectStore('audio').openCursor();
      req.onsuccess = () => { const c = req.result; if (!c) return ok(); if (String(c.key).startsWith(pre)) c.delete(); c.continue(); };
      t.onerror = t.onabort = () => no(t.error);
    });
  } catch { /* ignore */ }
}

// ---------- 参考音频独立存储在 IndexedDB（不进设置和导出） ----------
const stripDataHead = v => String(v || '').replace(/^data:[^;,]*;base64,/i, '').replace(/\s+/g, '');
export async function saveRefAudio(scope, dataUrlOrBase64, name = '') {
  const raw = stripDataHead(dataUrlOrBase64);
  if (!raw) throw Error('参考音频内容为空');
  const refId = 'ref:' + uid(), fullKey = scopePrefix(scope) + refId;
  memRefs.set(fullKey, raw);
  try { await storeOf('refs', 'readwrite', s => s.put({id: fullKey, audio: raw, name: String(name || '').slice(0, 80), at: Date.now()})); }
  catch { /* 内存兜底 */ }
  return refId;
}
export async function getRefAudio(scope, refId) {
  if (!refId || typeof refId !== 'string') return '';
  if (/^data:/i.test(refId)) return stripDataHead(refId);
  const fullKey = scopePrefix(scope) + refId;
  const fromDb = await storeOf('refs', 'readonly', s => s.get(fullKey)).then(r => r?.audio || '').catch(() => '');
  return fromDb || memRefs.get(fullKey) || '';
}
export async function migrateInlineRefs(s) {
  if (!s?.voice?.conns) return false;
  let changed = false;
  const pairs = [['fish', 'references', 'audio'], ['mimo', 'samples', 'audio'], ['custom', 'voices', 'ref_file']];
  for (const [eng, listKey, fieldKey] of pairs) {
    const rows = s.voice.conns[eng]?.params?.[listKey];
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      const val = row?.[fieldKey];
      if (typeof val === 'string' && /^data:/i.test(val)) {
        try { row[fieldKey] = await saveRefAudio(s.scope, val, row.name || ''); changed = true; } catch { /* ignore */ }
      }
    }
  }
  return changed;
}
export async function loadRefMap(s, engine) {
  const map = new Map(), c = s?.voice?.conns?.[engine];
  if (!c?.params) return map;
  const ids = [];
  if (engine === 'fish') for (const r of c.params.references || []) if (r?.audio) ids.push(r.audio);
  if (engine === 'mimo') for (const r of c.params.samples || []) if (r?.audio) ids.push(r.audio);
  if (engine === 'custom') for (const r of c.params.voices || []) if (r?.ref_file) ids.push(r.ref_file);
  for (const id of ids) {
    const audio = await getRefAudio(s.scope, id);
    if (audio) {
      map.set(id, audio);
      if (engine === 'custom') providers.references.set(id, audio);
    }
  }
  return map;
}

// ---------- 音色 ----------
export function hasPlayableVoice(s, voice) {
  if (!voice?.engine) return false;
  if (String(voice.voice || '').trim()) return true;
  const c = s?.voice?.conns?.[voice.engine];
  if (!c?.params) return false;
  if (voice.engine === 'mini' && (c.params.timbre_weights || []).length > 0) return true;
  if (voice.engine === 'fish' && (c.params.references || []).length > 0) return true;
  if (voice.engine === 'custom' && c.params.url && !customSlots(c.params).has('voice')) return true;
  return false;
}
/** 这句话用谁的声音：角色自己的 → 同性别的备用音色 → 允许无 voice_id 的默认配音接口（如 MiniMax 混音 / Fish 参考音频 / 无 voice 自定义模板）。 */
export function voiceFor(s, line) {
  const c = castOf(s.cast, line.who), f = s.voice.fallback, sex = c?.sex || line.sex;
  if (c?.voice && hasPlayableVoice(s, c.voice)) return {...c.voice, from: 'cast'};
  const spare = sex === 'male' ? f.male : sex === 'female' ? f.female : f.female || f.male;
  if (spare && hasPlayableVoice(s, spare)) return {...spare, from: 'spare'};
  const def = {engine: s.voice.engine, voice: '', model: '', speed: null};
  if (hasPlayableVoice(s, def)) return {...def, from: 'engine'};
  return null;
}
/** 直接读引号时念的是原文，语言看字来定，不看「念哪种语言」。 */
const tongue = t => /[\u3040-\u30ff]/.test(t) ? 'ja' : /[\uac00-\ud7af]/.test(t) ? 'ko' : /[\u4e00-\u9fff]/.test(t) ? 'zh' : 'en';
export function speechRequest(s, line, voice, references = new Map()) {
  const conn = s.voice.conns[voice.engine];
  const lang = line.own ? tongue(line.text) : voice.engine === 'custom' ? s.voice.language : s.voice.language === 'yue' ? 'zh' : s.voice.language;
  const route = {engine: voice.engine, name: line.who, voice: voice.voice || '', model: voice.model || '', language: lang};
  if (voice.speed !== '' && voice.speed != null && Number.isFinite(Number(voice.speed)) && Number(voice.speed) > 0) {
    route.bindings = {[voice.engine]: {speed: Number(voice.speed)}};
  }
  return buildRequest(voice.engine, conn, route, {text: line.text, emotion: line.mood || 'calm', role: line.who, translation: line.say}, references);
}

/** Fish 的模型不在自带的直连名单里时，先读一次它的公开名单，能直连就直连；读不到照旧借酒馆转发。名单里有的不用等。 */
export async function fishRoute(s, voice) {
  const c = s.voice.conns.fish;
  if (voice.engine === 'fish' && P.fishNative({...c, model: voice.model || c.model})) await providers.fishCatalog();
}

const making = new Map(), cacheGen = new Map();
/** 一句话的声音；做过的直接拿缓存，同一句并发共用请求且各自取消互不影响，fresh 强刷版本不回退。 */
export async function speech(s, line, {signal, fresh = false} = {}) {
  const voice = voiceFor(s, line);
  if (!voice) throw Object.assign(Error(`还没有给「${line.who || '这句话'}」选音色`), {code: 'NO_VOICE', who: line.who});
  const refs = await loadRefMap(s, voice.engine);
  await fishRoute(s, voice);
  const request = speechRequest(s, line, voice, refs);
  const cacheKey = scopePrefix(s.scope) + await sha256Hex(JSON.stringify(request));
  if (!fresh) {
    const old = await recall(cacheKey);
    if (old) return Object.assign(old, {__cacheKey: cacheKey});
  }
  if (signal?.aborted) throw new DOMException('已停止', 'AbortError');
  let entry = !fresh ? making.get(cacheKey) : null;
  if (!entry) {
    const gen = (cacheGen.get(cacheKey) || 0) + 1;
    cacheGen.set(cacheKey, gen);
    const ctrl = new AbortController();
    const subs = new Set();
    const promise = providers.synthesize(request, ctrl.signal).then(async blob => {
      if (cacheGen.get(cacheKey) === gen) await keep(cacheKey, blob);
      return Object.assign(blob, {__cacheKey: cacheKey});
    }).finally(() => { if (making.get(cacheKey) === entry) making.delete(cacheKey); });
    entry = {gen, ctrl, subs, promise};
    making.set(cacheKey, entry);
  }
  const token = {};
  entry.subs.add(token);
  if (!signal) return entry.promise.finally(() => entry.subs.delete(token));
  return new Promise((ok, no) => {
    const onAbort = () => {
      entry.subs.delete(token);
      if (entry.subs.size === 0) entry.ctrl.abort();
      no(new DOMException('已停止', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, {once: true});
    entry.promise.then(v => { signal.removeEventListener('abort', onAbort); entry.subs.delete(token); ok(v); }, e => { signal.removeEventListener('abort', onAbort); entry.subs.delete(token); no(e); });
  });
}

// ---------- 播放 ----------
class Player {
  constructor() { this.now = null; this.queue = null; this.queueAbort = null; this.listeners = new Set(); this.volume = 1; }
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  tell() { for (const fn of this.listeners) fn(this.now); }
  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, Number(v) || 0));
    if (this.now?.level) this.now.level.gain.value = this.volume * (this.now.gain ?? 1);
  }
  /** 手机浏览器要在点按的当下打开声音。 */
  unlock() {
    this.ctx ||= new (globalThis.AudioContext || globalThis.webkitAudioContext)();
    if (!this.out) { this.out = this.ctx.createGain(); this.meter = this.ctx.createAnalyser(); this.meter.fftSize = 64; this.meter.smoothingTimeConstant = .7; this.out.connect(this.meter); this.meter.connect(this.ctx.destination); }
    return this.ctx.resume();
  }
  /** 五根波形条的高度，0～1。 */
  bars() { if (!this.meter) return [0, 0, 0, 0, 0]; const d = new Uint8Array(this.meter.frequencyBinCount); this.meter.getByteFrequencyData(d); return [1, 3, 5, 8, 12].map(i => d[i] / 255); }
  stop() {
    const n = this.now, qa = this.queueAbort;
    this.now = null; this.queue = null; this.queueAbort = null;
    qa?.abort(); n?.abort.abort();
    try { n?.source?.stop(); } catch { /* 已经停了 */ }
    this.tell();
  }
  async play(id, load, {fx = '', gain = 1, keepQueue = false, onPlaying = null} = {}) {
    const savedQueue = keepQueue ? this.queue : null, savedQA = keepQueue ? this.queueAbort : null;
    if (keepQueue) {
      const n = this.now; this.now = null; n?.abort.abort(); try { n?.source?.stop(); } catch { /* 已经停了 */ }
    } else {
      this.stop();
    }
    if (keepQueue) { this.queue = savedQueue; this.queueAbort = savedQA; }
    const ready = this.unlock(), me = this.now = {id, state: 'loading', abort: new AbortController(), gain}; this.tell();
    try {
      const blob = await load(me.abort.signal); await ready; if (this.now !== me) return false;
      let buffer;
      try { buffer = await this.ctx.decodeAudioData(await blob.arrayBuffer()); }
      catch {
        if (blob?.__cacheKey) await evictAudio(blob.__cacheKey);
        throw Error('这段声音浏览器放不了，已清除该条缓存；如持续失败请在「配音」里把音频格式换成 mp3 或 wav');
      }
      if (this.now !== me) return false;
      const source = me.source = this.ctx.createBufferSource(), level = me.level = this.ctx.createGain(); source.buffer = buffer; level.gain.value = this.volume * gain; level.connect(this.out);
      const chain = effectChain(this.ctx, fx, level); source.connect(chain ? chain.input : level);
      me.state = 'playing'; this.tell();
      try { onPlaying?.(); } catch { /* ignore */ }
      await new Promise(done => { source.onended = done; me.abort.signal.addEventListener('abort', done, {once: true}); source.start(); });
      const finished = this.now === me; setTimeout(() => { chain?.dispose?.(); level.disconnect(); }, finished && chain ? (chain.tail || 0) * 1000 + 200 : 0);
      if (finished) { this.now = null; this.tell(); }
      return finished;
    } catch (error) { if (this.now === me) { this.now = null; this.tell(); } if (me.abort.signal.aborted) return false; throw error; }
  }
}
export const player = new Player();

/** 连着念：当前句开始播放后再预取下一句，停止或出错均彻底清理队列并中止预取。 */
export async function playAll(s, lines, idOf, onError) {
  const run = {}, qa = new AbortController();
  player.stop();
  player.queue = run;
  player.queueAbort = qa;
  try {
    for (let i = 0; i < lines.length; i++) {
      if (player.queue !== run || qa.signal.aborted) return;
      try {
        const ended = await player.play(idOf(lines[i]), signal => speech(s, lines[i], {signal}), {
          fx: lines[i].fx,
          keepQueue: true,
          onPlaying: () => {
            if (player.queue === run && i + 1 < lines.length && voiceFor(s, lines[i + 1])) {
              speech(s, lines[i + 1], {signal: qa.signal}).catch(() => {});
            }
          },
        });
        if (!ended) return;
      } catch (error) {
        onError?.(error, lines[i]);
        if (error.code !== 'NO_VOICE') return;
      }
      if (player.queue !== run) return;
    }
  } finally {
    if (player.queue === run) {
      player.queue = null;
      player.queueAbort = null;
      qa.abort();
      player.tell();
    }
  }
}

// ---------- 自动挑音色 ----------
/** 让文字模型听音辨人：先想找什么样的声音，到音色库里搜，再从候选里挑一个。 */
export async function pickVoice(s, role, {said = [], signal} = {}) {
  const engine = s.voice.engine, conn = s.voice.conns[engine];
  const who = [`名字：${role.name}`, role.sex && `性别：${role.sex === 'male' ? '男' : '女'}`, role.look && `外貌：${role.look}`, said.length && `说过的话：\n${said.slice(-6).map(x => '- ' + x).join('\n')}`].filter(Boolean).join('\n');
  const want = await ask(s, [{role: 'system', content: '你是配音导演。根据角色资料想好该找什么样的声音。只输出一行 JSON：{"sex":"女 或 男","words":["到音色库里搜的中文短词，2～4 个，例如 温柔御姐、清冷少年、低沉大叔"]}'}, {role: 'user', content: who}], {signal, maxTokens: 1500});
  signal?.throwIfAborted?.();
  let j = {}; try { j = JSON.parse(String(want).match(/\{[\s\S]*\}/)[0]); } catch { /* 用性别兜底 */ }
  const searches = [...(Array.isArray(j.words) ? j.words : []).map(String), j.sex === '男' ? '青年' : '少女'].slice(0, 4), found = new Map();
  for (const search of searches) { signal?.throwIfAborted?.(); try { const r = await providers.voices(engine, conn, {search}); for (const v of r.voices.slice(0, 10)) if (!found.has(v.id)) found.set(v.id, v); } catch (error) { if (!found.size && search === searches.at(-1)) throw error; } if (found.size >= 24) break; }
  const list = [...found.values()].slice(0, 24); if (!list.length) throw Error(`${VOICE_NAMES[engine]} 的音色库里没搜到合适的，请手动选`);
  const pick = await ask(s, [{role: 'system', content: '你是配音导演。从候选里挑一个最贴合角色的声音：先看性别和年龄对不对，再看气质，同样合适时选用的人多的。只输出编号。'}, {role: 'user', content: `${who}\n\n候选：\n${list.map((v, i) => `${i + 1}. ${v.name}${v.info ? ' · ' + v.info.slice(0, 80) : ''}${v.likes ? ` · ${v.likes} 人收藏` : ''}`).join('\n')}`}], {signal, maxTokens: 1500});
  signal?.throwIfAborted?.();
  const n = Number(String(pick).replace(/<think[\s\S]*?<\/think\w*>/gi, '').match(/\d+/)?.[0]) - 1, v = list[n] || list[0];
  return {engine, voice: v.id, name: v.name, model: '', speed: null, auto: true};
}
