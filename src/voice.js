// 配音：接口层沿用小手机的 Providers（Fish / MiniMax / ElevenLabs / MiMo / 豆包 / 自己的接口），这里管选音色、缓存和播放。
import {Providers, buildRequest} from './core/providers.js';
import {effectChain} from './core/voice-fx.js';
import {sha256Hex} from './core/hash.js';
import {castOf} from './compose.js';
import {tavernFetch} from './tavern.js';
import {keyOf, VOICE_ENGINES, VOICE_NAMES} from './settings.js';
import {ask} from './writer.js';

export const providers = new Providers((...a) => globalThis.fetch(...a));
providers.proxy = (url, init, signal) => tavernFetch('/proxy/' + encodeURIComponent(url), {...init, signal});
export function loadVoiceKeys(s) { for (const e of VOICE_ENGINES) { try { providers.setKey(e, keyOf(s, 'voice:' + e)); } catch { providers.setKey(e, ''); } } }

// ---------- 缓存 ----------
const DB = 'huawaiyin-audio', LIMIT = 150 * 1024 * 1024;
let opening;
const open = () => opening ||= new Promise((ok, no) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore('audio', {keyPath: 'id'}).createIndex('at', 'at'); r.onsuccess = () => { r.result.onclose = () => { opening = null; }; ok(r.result); }; r.onerror = () => no(r.error); }).catch(e => { opening = null; throw e; });
const store = async (mode, run) => { const db = await open(); return new Promise((ok, no) => { const t = db.transaction('audio', mode), r = run(t.objectStore('audio')); t.oncomplete = () => ok(r?.result); t.onerror = t.onabort = () => no(t.error); }); };
const recall = id => store('readonly', s => s.get(id)).then(r => r?.blob || null).catch(() => null);
async function keep(id, blob) {
  try {
    await store('readwrite', s => s.put({id, blob, size: blob.size, at: Date.now()}));
    const all = await store('readonly', s => s.getAll()); let total = all.reduce((n, r) => n + r.size, 0);
    for (const r of all.sort((a, b) => a.at - b.at)) { if (total <= LIMIT) break; total -= r.size; await store('readwrite', s => s.delete(r.id)); }
  } catch { /* 存不下就不存，照样能播 */ }
}
export const cacheSize = () => store('readonly', s => s.getAll()).then(a => ({count: a.length, bytes: a.reduce((n, r) => n + r.size, 0)})).catch(() => ({count: 0, bytes: 0}));
export const clearCache = () => store('readwrite', s => s.clear());

// ---------- 音色 ----------
/** 这句话用谁的声音：角色自己的 → 同性别的备用音色。 */
export function voiceFor(s, line) {
  const c = castOf(s.cast, line.who), f = s.voice.fallback, sex = c?.sex || line.sex;
  if (c?.voice?.voice) return {...c.voice, from: 'cast'};
  const spare = sex === 'male' ? f.male : sex === 'female' ? f.female : f.female || f.male;
  return spare?.voice ? {...spare, from: 'spare'} : null;
}
/** 直接读引号时念的是原文，语言看字来定，不看「念哪种语言」。 */
const tongue = t => /[\u3040-\u30ff]/.test(t) ? 'ja' : /[\uac00-\ud7af]/.test(t) ? 'ko' : /[\u4e00-\u9fff]/.test(t) ? 'zh' : 'en';
export function speechRequest(s, line, voice) {
  const conn = s.voice.conns[voice.engine], route = {engine: voice.engine, name: line.who, voice: voice.voice, model: voice.model || '', language: line.own ? tongue(line.text) : s.voice.language === 'yue' ? 'zh' : s.voice.language};
  if (Number(voice.speed) > 0 && Number(voice.speed) !== 1) route.bindings = {[voice.engine]: {speed: Number(voice.speed)}};
  return buildRequest(voice.engine, conn, route, {text: line.text, emotion: line.mood || 'calm', role: line.who, translation: line.say});
}
const making = new Map();
/** 一句话的声音；做过的直接拿缓存，同一句同时要两次只做一次。 */
export async function speech(s, line, {signal, fresh = false} = {}) {
  const voice = voiceFor(s, line);
  if (!voice) throw Object.assign(Error(`还没有给「${line.who || '这句话'}」选音色`), {code: 'NO_VOICE', who: line.who});
  const request = speechRequest(s, line, voice), id = await sha256Hex(JSON.stringify(request));
  if (!fresh) { const old = await recall(id); if (old) return old; if (making.has(id)) return making.get(id); }
  const job = providers.synthesize(request, signal || new AbortController().signal).then(async blob => { await keep(id, blob); return blob; }).finally(() => making.delete(id));
  making.set(id, job); return job;
}

// ---------- 播放 ----------
class Player {
  constructor() { this.now = null; this.listeners = new Set(); this.volume = 1; }
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  tell() { for (const fn of this.listeners) fn(this.now); }
  /** 手机浏览器要在点按的当下打开声音。 */
  unlock() {
    this.ctx ||= new (globalThis.AudioContext || globalThis.webkitAudioContext)();
    if (!this.out) { this.out = this.ctx.createGain(); this.meter = this.ctx.createAnalyser(); this.meter.fftSize = 64; this.meter.smoothingTimeConstant = .7; this.out.connect(this.meter); this.meter.connect(this.ctx.destination); }
    return this.ctx.resume();
  }
  /** 五根波形条的高度，0～1。 */
  bars() { if (!this.meter) return [0, 0, 0, 0, 0]; const d = new Uint8Array(this.meter.frequencyBinCount); this.meter.getByteFrequencyData(d); return [1, 3, 5, 8, 12].map(i => d[i] / 255); }
  stop() { const n = this.now; this.now = null; this.queue = null; n?.abort.abort(); try { n?.source?.stop(); } catch { /* 已经停了 */ } this.tell(); }
  async play(id, load, {fx = '', gain = 1} = {}) {
    this.stop(); const ready = this.unlock(), me = this.now = {id, state: 'loading', abort: new AbortController()}; this.tell();
    try {
      const blob = await load(me.abort.signal); await ready; if (this.now !== me) return false;
      let buffer; try { buffer = await this.ctx.decodeAudioData(await blob.arrayBuffer()); } catch { throw Error('这段声音浏览器放不了，到「配音」里把音频格式换成 mp3 或 wav'); }
      if (this.now !== me) return false;
      const source = me.source = this.ctx.createBufferSource(), level = this.ctx.createGain(); source.buffer = buffer; level.gain.value = this.volume * gain; level.connect(this.out);
      const chain = effectChain(this.ctx, fx, level); source.connect(chain ? chain.input : level);
      me.state = 'playing'; this.tell();
      await new Promise(done => { source.onended = done; me.abort.signal.addEventListener('abort', done, {once: true}); source.start(); });
      const finished = this.now === me; setTimeout(() => { chain?.dispose?.(); level.disconnect(); }, finished && chain ? (chain.tail || 0) * 1000 + 200 : 0);
      if (finished) { this.now = null; this.tell(); }
      return finished;
    } catch (error) { if (this.now === me) { this.now = null; this.tell(); } if (me.abort.signal.aborted) return false; throw error; }
  }
}
export const player = new Player();

/** 连着念：念这句的时候先把下一句做好。 */
export async function playAll(s, lines, idOf, onError) {
  const run = {}; player.stop(); player.queue = run;
  for (let i = 0; i < lines.length; i++) {
    if (i + 1 < lines.length && voiceFor(s, lines[i + 1])) speech(s, lines[i + 1]).catch(() => {});
    const keepRun = run;
    try { const p = player.play(idOf(lines[i]), signal => speech(s, lines[i], {signal}), {fx: lines[i].fx}); player.queue = keepRun; const ended = await p; if (!ended) return; }
    catch (error) { onError?.(error, lines[i]); if (error.code !== 'NO_VOICE') return; }
    if (player.queue !== run) return;
  }
  player.queue = null; player.tell();
}

// ---------- 自动挑音色 ----------
/** 让文字模型听音辨人：先想找什么样的声音，到音色库里搜，再从候选里挑一个。 */
export async function pickVoice(s, role, {said = [], signal} = {}) {
  const engine = s.voice.engine, conn = s.voice.conns[engine];
  const who = [`名字：${role.name}`, role.sex && `性别：${role.sex === 'male' ? '男' : '女'}`, role.look && `外貌：${role.look}`, said.length && `说过的话：\n${said.slice(-6).map(x => '- ' + x).join('\n')}`].filter(Boolean).join('\n');
  const want = await ask(s, [{role: 'system', content: '你是配音导演。根据角色资料想好该找什么样的声音。只输出一行 JSON：{"sex":"女 或 男","words":["到音色库里搜的中文短词，2～4 个，例如 温柔御姐、清冷少年、低沉大叔"]}'}, {role: 'user', content: who}], {signal, maxTokens: 1500});
  let j = {}; try { j = JSON.parse(String(want).match(/\{[\s\S]*\}/)[0]); } catch { /* 用性别兜底 */ }
  const searches = [...(Array.isArray(j.words) ? j.words : []).map(String), j.sex === '男' ? '青年' : '少女'].slice(0, 4), found = new Map();
  for (const search of searches) { try { const r = await providers.voices(engine, conn, {search}); for (const v of r.voices.slice(0, 10)) if (!found.has(v.id)) found.set(v.id, v); } catch (error) { if (!found.size && search === searches.at(-1)) throw error; } if (found.size >= 24) break; }
  const list = [...found.values()].slice(0, 24); if (!list.length) throw Error(`${VOICE_NAMES[engine]} 的音色库里没搜到合适的，请手动选`);
  const pick = await ask(s, [{role: 'system', content: '你是配音导演。从候选里挑一个最贴合角色的声音：先看性别和年龄对不对，再看气质，同样合适时选用的人多的。只输出编号。'}, {role: 'user', content: `${who}\n\n候选：\n${list.map((v, i) => `${i + 1}. ${v.name}${v.info ? ' · ' + v.info.slice(0, 80) : ''}${v.likes ? ` · ${v.likes} 人收藏` : ''}`).join('\n')}`}], {signal, maxTokens: 1500});
  const n = Number(String(pick).replace(/<think[\s\S]*?<\/think\w*>/gi, '').match(/\d+/)?.[0]) - 1, v = list[n] || list[0];
  return {engine, voice: v.id, name: v.name, model: '', speed: 1, auto: true};
}
