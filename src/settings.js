// 设置放在酒馆的 extensionSettings.huawaiyin 里（跟着账号走），密钥默认只放在这台浏览器。
import {TTSParameters as P} from './core/parameters.js';
import {defaultComfy, COMFY_LOADERS} from './core/image-engines.js';
import {PROSE_STYLES, TAG_STYLES} from './styles.js';

export const NAME = 'huawaiyin';
export const ENGINES = ['banana', 'gpt', 'nai', 'comfy', 'sdwebui'];
export const ENGINE_NAMES = {banana: 'Banana', gpt: 'GPT', nai: 'NovelAI', comfy: 'ComfyUI', sdwebui: 'SD WebUI'};
/** 读句子的用 prose 画风，认 tag 的用 tags 画风，ComfyUI / SD 的画风取决于底模，只给自建的。 */
export const styleKind = engine => engine === 'nai' ? 'nai' : engine === 'gpt' || engine === 'banana' ? 'prose' : 'sd';
export const VOICE_ENGINES = ['fish', 'mini', 'eleven', 'mimo', 'doubao', 'custom'];
export const VOICE_NAMES = {fish: 'Fish Audio', mini: 'MiniMax', eleven: 'ElevenLabs', mimo: '小米 MiMo', doubao: '豆包语音', custom: '自己的接口'};
export const uid = () => (globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/-/g, '').slice(0, 12);

const CONN = {
  banana: () => ({url: 'https://generativelanguage.googleapis.com', model: 'gemini-nano-banana-3', via: 'gemini', size: '1K'}),
  gpt: () => ({url: 'https://api.openai.com/v1', model: 'gpt-image-2.6-flare', via: 'images', quality: 'auto'}),
  nai: () => ({url: '', model: 'nai-diffusion-4-5-full', steps: 28, sampler: 'k_euler_ancestral', schedule: 'karras', artist: '', free: true, variety: false, seed: -1, portrait: [832, 1216]}),
  comfy: () => {
    const {url, model, loader, clip, clipType, vae, sampler, scheduler, steps, scale, clipSkip, denoise} = defaultComfy();
    return {url, model, loader, clip, clipType, vae, sampler, scheduler, steps, scale, clipSkip, denoise, workflow: '', output: '', portrait: [832, 1216]};
  },
  sdwebui: () => ({url: 'http://127.0.0.1:7860', model: '', steps: 28, scale: 6, sampler: 'Euler a', scheduler: '', portrait: [832, 1216], clipSkip: 0, auth: ''}),
};
export const newConn = (engine, name = '默认') => ({id: uid(), name, ...CONN[engine]()});

export function defaults() {
  return {
    v: 1, on: true, engine: 'banana',
    conns: Object.fromEntries(ENGINES.map(e => { const c = newConn(e); return [e, {active: c.id, list: [c]}]; })),
    writer: {source: 'tavern', profile: '', url: '', model: '', proxy: false, temperature: 0.7, maxTokens: 6000, prose: '', tags: ''},
    style: {banana: 'donghua3d', gpt: 'donghua3d', nai: 'nai-anime', comfy: 'sd-none', sdwebui: 'sd-none'},
    styles: [],
    story: {auto: false, every: 1, count: 2, before: 2, minLength: 120, aspect: 'auto', addCast: true, confirm: false, size: 'medium', pick: true, only: '', drop: 'think,thinking,reasoning,details,style,script,UpdateVariable,Analysis,StatusPlaceHolderImpl'},
    cast: [],
    voice: {on: false, source: 'quote', auto: false, language: 'zh', engine: 'fish', conns: {}, fallback: {female: null, male: null}, volume: 1},
    save: {webp: true, folder: 'huawaiyin'},
    look: {theme: 'auto', ball: true, at: null},
    draft: {idea: '', polish: true, aspect: 'auto', count: 1, cast: []},
    keysInTavern: false, keys: {},
  };
}

const isObject = v => v && typeof v === 'object' && !Array.isArray(v);
/** 缺的补上、多的留着：旧版本存下来的设置升级后不丢。 */
function fill(value, base) {
  if (!isObject(base)) return value === undefined ? base : value;
  const out = isObject(value) ? value : {};
  for (const [k, v] of Object.entries(base)) out[k] = Array.isArray(v) ? (Array.isArray(out[k]) ? out[k] : v) : isObject(v) ? fill(out[k], v) : out[k] === undefined ? v : out[k];
  return out;
}
export function normalize(value) {
  const s = fill(value, defaults());
  if (!ENGINES.includes(s.engine)) s.engine = 'banana';
  for (const e of ENGINES) {
    const g = s.conns[e];
    g.list = g.list.filter(isObject).map(c => fill(c, {id: uid(), name: '默认', ...CONN[e]()}));
    if (!g.list.length) g.list = [newConn(e)];
    if (!g.list.some(c => c.id === g.active)) g.active = g.list[0].id;
  }
  for (const c of s.conns.comfy.list) if (!COMFY_LOADERS.includes(c.loader)) c.loader = 'checkpoint';
  for (const e of VOICE_ENGINES) {
    const c = s.voice.conns[e] = isObject(s.voice.conns[e]) ? s.voice.conns[e] : {};
    const catalog = P.catalogs[e];
    c.model = typeof c.model === 'string' && c.model ? c.model : e === 'fish' ? 's2.1-pro' : catalog.model || catalog.models?.[0] || 'custom';
    c.params = {...P.defaults(e), ...(isObject(c.params) ? c.params : {})};
    c.relay = typeof c.relay === 'string' ? c.relay : '';
    if (e === 'mini') c.region ||= 'cn';
  }
  s.cast = s.cast.filter(c => isObject(c) && String(c.name || '').trim()).map(c => fill(c, {id: uid(), name: '', aliases: [], sex: '', look: '', tags: '', negative: '', ref: null, useRef: true, voice: null, cards: []}));
  return s;
}

export const connOf = (s, engine = s.engine) => s.conns[engine].list.find(c => c.id === s.conns[engine].active) || s.conns[engine].list[0];

/** 一个引擎能用的画风：内置的加自己建的。 */
export function stylesFor(s, engine) {
  const kind = styleKind(engine), mine = s.styles.filter(x => x.kind === kind || kind === 'sd' && x.kind === 'nai');
  const built = kind === 'prose' ? PROSE_STYLES : kind === 'nai' ? TAG_STYLES : [{id: 'sd-none', name: '跟随底模', group: '其它', front: '', back: '', negative: 'lowres, bad anatomy, bad hands, extra digits, worst quality, jpeg artifacts, signature, watermark'}];
  return [...built.map(x => ({...x, built: true, kind})), ...mine];
}
export const styleOf = (s, engine, id = s.style[engine]) => stylesFor(s, engine).find(x => x.id === id) || stylesFor(s, engine)[0];

// ---------- 密钥 ----------
const SPOT = 'huawaiyin.keys.v1';
const local = () => { try { return JSON.parse(localStorage.getItem(SPOT) || '{}') || {}; } catch { return {}; } };
/** 复制来的密钥常带零宽字符、引号、Bearer 前缀，存之前去掉。 */
export const tidyKey = v => String(v ?? '').normalize('NFKC').replace(/[\u00AD\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/g, '').trim().replace(/^bearer\s+/i, '').replace(/^["'`]+|["'`]+$/g, '').trim();
export const keyOf = (s, slot) => (s.keysInTavern ? s.keys[slot] : '') || local()[slot] || '';
export function setKey(s, slot, value) {
  const key = tidyKey(value);
  if (key && /[^\x21-\x7E\s]/.test(key)) throw Error('密钥里有不是英文字母、数字或符号的字，请重新复制一次');
  if (s.keysInTavern) { if (key) s.keys[slot] = key; else delete s.keys[slot]; }
  const all = local();
  if (key && !s.keysInTavern) all[slot] = key; else delete all[slot];
  try { localStorage.setItem(SPOT, JSON.stringify(all)); } catch { throw Error('浏览器不让保存密钥：可能是无痕窗口，或者网站存储满了'); }
  return key;
}
/** 切换密钥放哪里：放酒馆就写进 settings.json（明文，换设备能用），放本机就只留在这台浏览器。 */
export function moveKeys(s, toTavern) {
  if (toTavern) { s.keys = {...s.keys, ...local()}; s.keysInTavern = true; localStorage.removeItem(SPOT); }
  else { localStorage.setItem(SPOT, JSON.stringify({...local(), ...s.keys})); s.keys = {}; s.keysInTavern = false; }
}
export const connSlot = (engine, conn) => `${engine}:${conn.id}`;
