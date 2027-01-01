// 设置放在酒馆的 extensionSettings.huawaiyin 里（跟着账号走），密钥默认只放在这台浏览器。
import {TTSParameters as P} from './core/parameters.js';
import {defaultComfy, COMFY_LOADERS} from './core/image-engines.js';
import {proxyAddress} from './core/proxy-url.js';
import {PROSE_STYLES, TAG_STYLES} from './styles.js';

export const NAME = 'huawaiyin';
export const ENGINES = ['banana', 'gpt', 'nai', 'comfy', 'sdwebui'];
export const ENGINE_NAMES = {banana: 'Banana', gpt: 'GPT', nai: 'NovelAI', comfy: 'ComfyUI', sdwebui: 'SD WebUI'};
/** 读句子的用 prose 画风，认 tag 的用 tags 画风，ComfyUI / SD 的画风取决于底模，只给自建的。 */
export const styleKind = engine => engine === 'nai' ? 'nai' : engine === 'gpt' || engine === 'banana' ? 'prose' : 'sd';
export const VOICE_ENGINES = ['fish', 'mini', 'eleven', 'mimo', 'doubao', 'custom'];
export const VOICE_NAMES = {fish: 'Fish Audio', mini: 'MiniMax', eleven: 'ElevenLabs', mimo: '小米 MiMo', doubao: '豆包语音', custom: '自己的接口'};
export const REF_ROLES = ['edit', 'compose', 'style', 'general'];
export const REF_ROLE_NAMES = {edit: '改图底图', compose: '构图参考', style: '画风参考', general: '综合参考'};
export const MAX_SHOT_REFS = 4;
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
    v: 1, scope: uid(), on: true, engine: 'banana',
    conns: Object.fromEntries(ENGINES.map(e => { const c = newConn(e); return [e, {active: c.id, list: [c]}]; })),
    writer: {source: 'tavern', profile: '', url: '', model: '', proxy: false, temperature: 0.7, maxTokens: 6000, prose: '', tags: ''},
    style: {banana: 'donghua3d', gpt: 'donghua3d', nai: 'nai-anime', comfy: 'sd-none', sdwebui: 'sd-none'},
    styles: [],
    story: {auto: false, every: 1, count: 2, before: 2, minLength: 120, aspect: 'auto', addCast: true, confirm: false, size: 'medium', pick: true, only: '', drop: 'think,thinking,reasoning,details,style,script,UpdateVariable,Analysis,StatusPlaceHolderImpl'},
    cast: [],
    voice: {on: false, source: 'quote', auto: false, language: 'zh', engine: 'fish', conns: {}, fallback: {female: null, male: null}, volume: 1},
    save: {webp: true, folder: 'huawaiyin'},
    look: {theme: 'auto', ball: true, at: null, pic: ''},
    draft: {idea: '', polish: true, aspect: 'auto', count: 1, cast: [], refs: []},
    keysInTavern: false, keys: {},
  };
}

const isObject = v => v && typeof v === 'object' && !Array.isArray(v);
const clampInt = (v, min, max, fallback) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback; };
const clampNum = (v, min, max, fallback) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback; };
const cleanStrList = v => Array.isArray(v) ? v.map(x => typeof x === 'string' ? x.trim() : '').filter(Boolean) : [];
const safePortrait = v => Array.isArray(v) && v.length === 2 && v.every(n => Number.isFinite(Number(n)) && Number(n) >= 64 && Number(n) <= 4096) ? [Math.round(Number(v[0])), Math.round(Number(v[1]))] : [832, 1216];
const SAFE_IMG_EXT = /\.(?:png|jpe?g|webp|gif|avif)$/i;
const TRUSTED_IMG_PREFIX = /^\/(?:user\/images|characters|assets|img)\//i;
/** 垫图/参考图只允许酒馆本地可信图片目录内的栅格图片路径，按浏览器 URL 规则规范化后校验。 */
export function isSafeRefPath(u) {
  if (typeof u !== 'string') return false;
  if (/[\x00-\x1f\x7f\\?#]/.test(u)) return false;
  const s = u.trim();
  if (!s || s !== u || !s.startsWith('/') || s.startsWith('//')) return false;
  if (/%(?:2e|2f|5c|0[0-9a-f]|1[0-9a-f]|7f)/i.test(s)) return false;
  if (/(?:^|\/)\.\.?(?:\/|$)/.test(s)) return false;
  let parsed;
  try { parsed = new URL(s, 'https://local.invalid'); } catch { return false; }
  if (parsed.origin !== 'https://local.invalid' || parsed.search || parsed.hash) return false;
  const norm = parsed.pathname;
  let decoded;
  try { decoded = decodeURIComponent(norm); } catch { return false; }
  if (/[\x00-\x1f\x7f\\?#]/.test(decoded) || /%(?:2e|2f|5c)/i.test(decoded)) return false;
  if (/(?:^|\/)\.\.?(?:\/|$)/.test(decoded)) return false;
  if (/^\/(?:api|proxy)\//i.test(norm) || /^\/(?:api|proxy)\//i.test(decoded)) return false;
  if (!TRUSTED_IMG_PREFIX.test(norm) || !TRUSTED_IMG_PREFIX.test(decoded)) return false;
  if (!SAFE_IMG_EXT.test(norm) || !SAFE_IMG_EXT.test(decoded)) return false;
  return true;
}
export const isSafeAssetUrl = (u, {allowExternal = false} = {}) => {
  if (typeof u !== 'string' || /[\x00-\x1f\x7f\\]/.test(u)) return false;
  const s = u.trim(); if (!s) return false;
  if (s.startsWith('/')) return isSafeRefPath(s);
  if (/^assets\//i.test(s)) return isSafeRefPath('/' + s);
  if (/^blob:/i.test(s) || /^data:image\/(?:png|jpe?g|webp|gif|avif);base64,/i.test(s)) return true;
  if (!allowExternal) return false;
  try { const parsed = new URL(s); return parsed.protocol === 'https:' || parsed.protocol === 'http:'; } catch { return false; }
};
export function normalizeRefs(list) {
  const out = [], seen = new Set();
  for (const r of Array.isArray(list) ? list : []) {
    if (!isObject(r)) continue;
    const path = String(r.path || '').trim();
    if (!isSafeRefPath(path) || seen.has(path)) continue;
    seen.add(path);
    out.push({
      path,
      role: REF_ROLES.includes(r.role) ? r.role : 'general',
      note: String(r.note || '').replace(/\s+/g, ' ').trim().slice(0, 120),
    });
    if (out.length >= MAX_SHOT_REFS) break;
  }
  return out;
}
/** 缺的补上、多的留着：旧版本存下来的设置升级后不丢。 */
function fill(value, base) {
  if (!isObject(base)) return value === undefined ? base : value;
  const out = isObject(value) ? value : {};
  for (const [k, v] of Object.entries(base)) out[k] = Array.isArray(v) ? (Array.isArray(out[k]) ? out[k] : v) : isObject(v) ? fill(out[k], v) : out[k] === undefined ? v : out[k];
  return out;
}
export function normalize(value) {
  const s = fill(value, defaults());
  s.scope = typeof s.scope === 'string' && /^[\w-]{6,64}$/.test(s.scope) ? s.scope : uid();
  if (!ENGINES.includes(s.engine)) s.engine = 'banana';
  for (const e of ENGINES) {
    const g = s.conns[e], seen = new Set();
    g.list = g.list.filter(isObject).map(c => {
      const item = fill(c, {id: uid(), name: '默认', ...CONN[e]()});
      if (!item.id || typeof item.id !== 'string' || seen.has(item.id)) item.id = uid();
      seen.add(item.id);
      if ('portrait' in item) item.portrait = safePortrait(item.portrait);
      if (e === 'banana' && !['gemini', 'chat', 'images'].includes(item.via)) item.via = 'gemini';
      if (e === 'gpt' && !['images', 'chat'].includes(item.via)) item.via = 'images';
      if ('steps' in item) item.steps = clampInt(item.steps, 1, e === 'nai' ? 50 : 150, 28);
      if ('scale' in item) item.scale = clampNum(item.scale, 0, 30, 6);
      if (e === 'nai') item.seed = clampInt(item.seed, -1, 4294967295, -1);
      if (e === 'sdwebui') item.clipSkip = clampInt(item.clipSkip, 0, 12, 0);
      return item;
    });
    if (!g.list.length) g.list = [newConn(e)];
    if (!g.list.some(c => c.id === g.active)) g.active = g.list[0].id;
  }
  for (const c of s.conns.comfy.list) if (!COMFY_LOADERS.includes(c.loader)) c.loader = 'checkpoint';
  if (!['tavern', 'profile', 'api'].includes(s.writer.source)) s.writer.source = 'tavern';
  s.writer.temperature = clampNum(s.writer.temperature, 0, 2, 0.7);
  s.writer.maxTokens = clampInt(s.writer.maxTokens, 500, 64000, 6000);
  s.story.count = clampInt(s.story.count, 1, 8, 2);
  s.story.every = clampInt(s.story.every, 1, 20, 1);
  s.story.before = clampInt(s.story.before, 0, 10, 2);
  s.story.minLength = clampInt(s.story.minLength, 0, 5000, 120);
  if (!['auto', 'portrait', 'landscape', 'square'].includes(s.story.aspect)) s.story.aspect = 'auto';
  if (!['small', 'medium', 'large'].includes(s.story.size)) s.story.size = 'medium';
  s.draft.count = clampInt(s.draft.count, 1, 4, 1);
  if (!['auto', 'portrait', 'landscape', 'square'].includes(s.draft.aspect)) s.draft.aspect = 'auto';
  s.draft.cast = cleanStrList(s.draft.cast);
  s.draft.refs = normalizeRefs(s.draft.refs);
  if (!['auto', 'light', 'dark'].includes(s.look.theme)) s.look.theme = 'auto';
  if (!isSafeRefPath(s.look.pic)) s.look.pic = '';
  if (!VOICE_ENGINES.includes(s.voice.engine)) s.voice.engine = 'fish';
  if (!['quote', 'plan', 'inline'].includes(s.voice.source)) s.voice.source = 'quote';
  s.voice.volume = clampNum(s.voice.volume, 0, 1, 1);
  for (const e of VOICE_ENGINES) {
    const c = s.voice.conns[e] = isObject(s.voice.conns[e]) ? s.voice.conns[e] : {};
    const catalog = P.catalogs[e];
    c.model = typeof c.model === 'string' && c.model ? c.model : e === 'fish' ? 's2.1-pro' : catalog.model || catalog.models?.[0] || 'custom';
    c.params = {...P.defaults(e), ...(isObject(c.params) ? c.params : {})};
    c.relay = typeof c.relay === 'string' ? c.relay : '';
    if (e === 'mini') c.region ||= 'cn';
  }
  const seenStyles = new Set();
  s.styles = (Array.isArray(s.styles) ? s.styles : []).filter(x => isObject(x) && typeof x.name === 'string' && x.name.trim()).map(x => {
    const kind = ['prose', 'nai', 'sd'].includes(x.kind) ? x.kind : x.look ? 'prose' : 'nai';
    let id = typeof x.id === 'string' && x.id.trim() ? x.id.trim() : 'my-' + uid();
    if (seenStyles.has(id)) id = 'my-' + uid();
    seenStyles.add(id);
    const scaleNum = Number(x.scale), rescaleNum = Number(x.cfgRescale);
    return {
      ...x, id, name: String(x.name).trim().slice(0, 60), group: '我的', kind, built: undefined,
      look: String(x.look || '').slice(0, 4000), avoid: String(x.avoid || '').slice(0, 4000),
      front: String(x.front || '').slice(0, 4000), back: String(x.back || '').slice(0, 4000), negative: String(x.negative || '').slice(0, 4000),
      quality: ['standard', 'none'].includes(x.quality) ? x.quality : 'standard',
      uc: ['heavy', 'light', 'humanFocus', 'none'].includes(x.uc) ? x.uc : 'heavy',
      scale: Number.isFinite(scaleNum) ? Math.min(10, Math.max(0, scaleNum)) : 5,
      cfgRescale: Number.isFinite(rescaleNum) ? Math.min(1, Math.max(0, rescaleNum)) : 0,
      mono: !!x.mono,
      ...(x.sample && isSafeAssetUrl(x.sample, {allowExternal: false}) ? {sample: x.sample} : {sample: undefined}),
    };
  });
  s.cast = s.cast.filter(c => isObject(c) && String(c.name || '').trim()).map(c => {
    const item = fill(c, {id: uid(), name: '', aliases: [], sex: '', look: '', tags: '', negative: '', ref: null, useRef: true, voice: null, cards: []});
    item.name = String(item.name).trim();
    item.aliases = cleanStrList(item.aliases);
    item.cards = cleanStrList(item.cards);
    item.ref = item.ref && isSafeAssetUrl(item.ref, {allowExternal: false}) ? item.ref : null;
    if (item.voice && !isObject(item.voice)) item.voice = null;
    return item;
  });
  if (!isObject(s.keys)) s.keys = {};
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

// ---------- 密钥（按账号 scope 隔离 + 目标站点绑定） ----------
const SPOT_V2 = 'huawaiyin.keys.v2:';
const spotOf = s => SPOT_V2 + (s?.scope || 'default');
const readBucket = key => { try { const v = JSON.parse(localStorage.getItem(key) || '{}'); return isObject(v) ? v : {}; } catch { return {}; } };
const local = s => readBucket(spotOf(s));
export function upstreamOrigin(raw) {
  const text = String(raw || '').trim(); if (!text) return '';
  let target = text;
  if (target.startsWith('/proxy/')) {
    const rest = target.slice(7);
    if (/^https?:\/\//i.test(rest)) target = rest;
    else { try { target = decodeURIComponent(rest); } catch { return ''; } }
  } else {
    try { const p = proxyAddress(text); if (p) target = p.slice(7); } catch { return ''; }
  }
  try { const u = new URL(target); return ['http:', 'https:'].includes(u.protocol) ? u.origin.toLowerCase() : ''; } catch { return ''; }
}
export function slotDestination(s, slot) {
  if (!s || !slot) return '';
  if (slot === 'writer') return upstreamOrigin(s.writer?.url || '');
  if (slot.startsWith('voice:')) {
    const e = slot.slice(6), c = s.voice?.conns?.[e];
    if (!c) return '';
    if (e === 'fish') return upstreamOrigin(c.relay || 'https://api.fish.audio');
    if (e === 'eleven') return upstreamOrigin(c.relay || 'https://api.elevenlabs.io');
    if (e === 'mini') return 'https://' + (c.region === 'cn' ? 'api.minimaxi.com' : c.region === 'uw' ? 'api-uw.minimax.io' : 'api.minimax.io');
    if (e === 'mimo') return 'https://api.xiaomimimo.com';
    if (e === 'doubao') return upstreamOrigin(c.params?.url || '');
    if (e === 'custom') return upstreamOrigin(c.params?.url || '');
    return '';
  }
  const [engine, connId] = slot.split(':');
  const conn = s.conns?.[engine]?.list?.find(x => x.id === connId);
  if (!conn) return '';
  if (engine === 'nai') return upstreamOrigin(conn.url || 'https://image.novelai.net');
  if (engine === 'banana') return upstreamOrigin(conn.url || (conn.via === 'gemini' ? 'https://generativelanguage.googleapis.com' : ''));
  if (engine === 'gpt') return upstreamOrigin(conn.url || (conn.via === 'images' ? 'https://api.openai.com/v1' : ''));
  if (engine === 'sdwebui') return upstreamOrigin(conn.url || '');
  return '';
}
const unpackKey = entry => typeof entry === 'string' ? {k: entry, to: ''} : isObject(entry) && typeof entry.k === 'string' ? {k: entry.k, to: String(entry.to || '')} : {k: '', to: ''};
const rawEntry = (s, slot) => s?.keysInTavern ? s.keys?.[slot] : local(s)[slot];
/** 复制来的密钥常带零宽字符、引号、Bearer 前缀，存之前去掉。 */
export const tidyKey = v => String(v ?? '').normalize('NFKC').replace(/[\u00AD\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/g, '').trim().replace(/^bearer\s+/i, '').replace(/^["'`]+|["'`]+$/g, '').trim();
export function keyMismatch(s, slot, dest) {
  const {k, to} = unpackKey(rawEntry(s, slot));
  if (!k || !to) return false;
  const target = dest !== undefined ? dest : slotDestination(s, slot);
  return !!target && target !== to;
}
export function keyOf(s, slot, {dest, strict = true} = {}) {
  const {k, to} = unpackKey(rawEntry(s, slot));
  if (!k) return '';
  if (strict && to) {
    const target = dest !== undefined ? dest : slotDestination(s, slot);
    if (!target || target !== to) {
      if (strict === 'throw') throw Error('这个接口的地址已变动，原有密钥已暂停发送，请重新填写或确认新地址的密钥');
      return '';
    }
  }
  return k;
}
export function hasAnyKey(s, slot) { return !!unpackKey(rawEntry(s, slot)).k; }
export function setKey(s, slot, value, dest) {
  const key = tidyKey(value);
  if (key && /[^\x21-\x7E\s]/.test(key)) throw Error('密钥里有不是英文字母、数字或符号的字，请重新复制一次');
  const to = dest !== undefined ? dest : slotDestination(s, slot);
  const packed = key ? (to ? {k: key, to} : key) : null;
  if (s.keysInTavern) {
    if (packed) s.keys[slot] = packed; else delete s.keys[slot];
    try { const all = local(s); if (slot in all) { delete all[slot]; localStorage.setItem(spotOf(s), JSON.stringify(all)); } } catch { /* 存酒馆时不因 localStorage 受限失败 */ }
    return key;
  }
  const all = local(s);
  if (packed) all[slot] = packed; else delete all[slot];
  try { localStorage.setItem(spotOf(s), JSON.stringify(all)); } catch { throw Error('浏览器不让保存密钥：可能是无痕窗口，或者网站存储满了'); }
  return key;
}
/** 切换密钥放哪里：放酒馆就写进 settings.json（明文，换设备能用），放本机就只留在这台浏览器。 */
export function moveKeys(s, toTavern) {
  const spot = spotOf(s);
  if (toTavern) {
    const fromLocal = local(s);
    s.keys = {...s.keys, ...fromLocal};
    s.keysInTavern = true;
    try { localStorage.removeItem(spot); } catch { /* ignore */ }
  } else {
    const merged = {...local(s), ...s.keys};
    try { localStorage.setItem(spot, JSON.stringify(merged)); } catch { throw Error('浏览器不让保存密钥，已保留在酒馆设置中'); }
    s.keys = {};
    s.keysInTavern = false;
  }
}
export function clearOrphanImageKeys(s) {
  const valid = new Set(ENGINES.flatMap(e => s.conns[e].list.map(c => connSlot(e, c))));
  const cleanMap = obj => {
    let changed = false;
    for (const k of Object.keys(obj)) {
      const prefix = k.split(':')[0];
      if (ENGINES.includes(prefix) && !valid.has(k)) { delete obj[k]; changed = true; }
    }
    return changed;
  };
  if (s.keysInTavern) cleanMap(s.keys);
  else { try { const all = local(s); if (cleanMap(all)) localStorage.setItem(spotOf(s), JSON.stringify(all)); } catch { /* ignore */ } }
}
/** 导出可分享设置：移除密钥、账号 scope、草稿、内联音频与明文认证头/查询凭据。 */
export function sanitizeExport(s) {
  const copy = structuredClone(s);
  copy.keys = {}; copy.keysInTavern = false; delete copy.scope;
  copy.draft = defaults().draft;
  const stripped = [];
  const stripQuerySecrets = u => {
    try {
      const parsed = new URL(u);
      let hit = false;
      for (const k of [...parsed.searchParams.keys()]) if (/(key|token|secret|auth|sig|password|pass)/i.test(k)) { parsed.searchParams.delete(k); hit = true; }
      if (hit) stripped.push('URL 查询凭据');
      return hit ? parsed.href : u;
    } catch { return u; }
  };
  for (const e of VOICE_ENGINES) {
    const c = copy.voice?.conns?.[e]; if (!c?.params) continue;
    for (const field of ['references', 'samples', 'voices']) {
      if (!Array.isArray(c.params[field])) continue;
      for (const row of c.params[field]) {
        for (const k of ['audio', 'ref_file']) {
          if (typeof row[k] === 'string' && /^data:/i.test(row[k])) { row[k] = ''; stripped.push('参考音频样本'); }
        }
      }
    }
    if (typeof c.params.headers === 'string' && c.params.headers.trim()) {
      const lines = c.params.headers.split('\n').filter(line => {
        const sensitive = /^\s*(authorization|x-api-key|xi-api-key|api-key|x-api-access-key|cookie|token)\s*:/i.test(line) && !/\{\{\s*key\s*\}\}/.test(line);
        if (sensitive) stripped.push('自定义请求头凭据');
        return !sensitive;
      });
      c.params.headers = lines.join('\n');
    }
    if (typeof c.params.url === 'string' && c.params.url) c.params.url = stripQuerySecrets(c.params.url);
    if (typeof c.relay === 'string' && c.relay) c.relay = stripQuerySecrets(c.relay);
  }
  for (const e of ENGINES) {
    for (const c of copy.conns?.[e]?.list || []) {
      if (typeof c.url === 'string' && c.url) c.url = stripQuerySecrets(c.url);
      if (c.auth) { c.auth = ''; stripped.push('SD 认证信息'); }
    }
  }
  if (copy.writer?.url) copy.writer.url = stripQuerySecrets(copy.writer.url);
  for (const c of copy.cast || []) {
    if (typeof c.ref === 'string' && /^(?:data:|blob:|https?:)/i.test(c.ref)) { c.ref = null; stripped.push('角色内联参考图'); }
  }
  for (const st of copy.styles || []) if (st.sample && /^(?:https?:|data:|blob:)/i.test(st.sample)) delete st.sample;
  return {data: copy, stripped: [...new Set(stripped)]};
}
export const connSlot = (engine, conn) => `${engine}:${conn.id}`;
