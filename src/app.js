// 全插件共用的状态：设置、事件、画廊、出图队列。
import {NAME, normalize, connOf, connSlot, keyOf, styleOf, ENGINE_NAMES} from './settings.js';
import {castOf} from './compose.js';
import {draw} from './engines.js';
import {blobToBase64, ctx, headers, imageBlob, readFile, saveImage, shrink, writeFile} from './tavern.js';

export const app = {s: null};
const ears = new Map();
export const on = (name, fn) => { if (!ears.has(name)) ears.set(name, new Set()); ears.get(name).add(fn); return () => ears.get(name).delete(fn); };
export const emit = (name, value) => { for (const fn of ears.get(name) || []) try { fn(value); } catch (error) { console.error('[画外音]', error); } };

export function load() { const all = ctx().extensionSettings; app.s = all[NAME] = normalize(all[NAME]); return app.s; }
export function save(what = '') { ctx().saveSettingsDebounced(); emit('settings', what); }

/** 现在开着的角色卡：角色外貌按卡分开，免得两张卡里同名的人串脸。 */
export function cardKey() { const c = ctx(); if (c.groupId) return 'group:' + c.groupId; const who = c.characters?.[c.characterId]; return who?.avatar || ''; }
export function cardName() { const c = ctx(); return (c.groupId ? c.groups?.find(g => g.id === c.groupId)?.name : c.characters?.[c.characterId]?.name) || ''; }
export const castHere = (key = cardKey()) => app.s.cast.filter(c => !c.cards.length || c.cards.includes(key));
export const settingsHere = key => ({...app.s, cast: castHere(key)});

// ---------- 画廊：索引存在 user/files 里，换设备也在 ----------
const INDEX = 'huawaiyin-gallery.json', MOST = 2000, FULL = 200; // 提示词只给最近 200 张留着，索引文件才不会越来越大
let rows = null, loading = null, timer = 0; const gone = new Set();
const merge = (a, b) => { const seen = new Map(); for (const r of [...a, ...b]) if (r?.path && !gone.has(r.path) && !seen.has(r.path)) seen.set(r.path, r); return [...seen.values()].sort((x, y) => y.at - x.at).slice(0, MOST); };
const readIndex = async () => { try { const v = JSON.parse(await readFile(INDEX) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
export async function gallery() { loading ||= readIndex().then(v => { rows = merge(rows || [], v); }); await loading; return rows; }
async function flush() { try { rows = merge(rows || [], await readIndex()); await writeFile(INDEX, JSON.stringify(rows.map((r, i) => { if (i < FULL) return r; const {prompt, negative, ...rest} = r; return rest; }))); } catch (error) { console.warn('[画外音] 画廊索引没存上', error); } }
const later = () => { clearTimeout(timer); timer = setTimeout(flush, 800); };
export function addToGallery(pic) { rows = merge([pic], rows || []); emit('gallery'); later(); }
export async function removePicture(path) {
  const r = await fetch('/api/images/delete', {method: 'POST', headers: {...headers(), 'Content-Type': 'application/json'}, body: JSON.stringify({path})}).catch(() => null);
  if (r && !r.ok && r.status !== 404) throw Error('删不掉这张图（' + r.status + '）');
  gone.add(path); rows = (rows || []).filter(x => x.path !== path); emit('gallery'); later();
}

// ---------- 出图 ----------
/** 每家同时最多画几张：NovelAI、本机显卡一张一张来，云端可以并排。 */
const LANES = {nai: 1, comfy: 1, sdwebui: 1, banana: 3, gpt: 3}, busy = {}, waiting = {};
const enter = (engine, signal) => new Promise((go, no) => {
  const q = waiting[engine] ||= []; busy[engine] ||= 0;
  const leave = () => { busy[engine]--; q.shift()?.(); }, start = () => { if (signal?.aborted) { q.shift()?.(); return no(new DOMException('已取消', 'AbortError')); } busy[engine]++; go(leave); };
  if (busy[engine] < LANES[engine]) return start();
  q.push(start); signal?.addEventListener('abort', () => { const i = q.indexOf(start); if (i >= 0) { q.splice(i, 1); no(new DOMException('已取消', 'AbortError')); } }, {once: true});
});
async function refsOf(shot, cast) {
  const out = [];
  for (const p of shot.people || []) {
    const c = castOf(cast, p.name); if (!c?.ref || !c.useRef || out.some(r => r.name === c.name) || out.length >= 4) continue;
    try { const small = await shrink(await imageBlob(c.ref), {max: 1024, type: 'image/jpeg', quality: .9}); out.push({name: c.name, image: await blobToBase64(small), type: small.type}); } catch { /* 参考图没了就只靠文字 */ }
  }
  return out;
}
export const jobSetup = ({engine = app.s.engine, style, cast = castHere()} = {}) => { const conn = connOf(app.s, engine); return {engine, conn, key: keyOf(app.s, connSlot(engine, conn)), style: styleOf(app.s, engine, style), cast}; };

/** 画一张并存进酒馆。onState('wait' | 'draw' | 'save')。 */
export async function paint({shot, engine, style, aspect = 'auto', extra, cast, signal, onState = () => {}}) {
  const job = {...jobSetup({engine, style, cast}), shot, aspect, extra, signal}; onState('wait');
  const leave = await enter(job.engine, signal);
  try {
    onState('draw'); if (job.engine === 'gpt' || job.engine === 'banana') job.refs = await refsOf(shot, job.cast);
    let made; try { made = await draw(job); } catch (error) {
      if (signal?.aborted || ![429, 502, 503].includes(error.status)) throw error;
      await new Promise(r => setTimeout(r, 4000)); if (signal?.aborted) throw error; made = await draw(job);
    }
    onState('save');
    const at = Date.now(), path = await saveImage(made.blob, {folder: 'huawaiyin', webp: app.s.save.webp, name: `${new Date(at).toISOString().slice(0, 19).replace(/[-:T]/g, '')}-${Math.random().toString(36).slice(2, 6)}`});
    const size = await new Promise(ok => { const i = new Image(); i.onload = () => ok([i.naturalWidth, i.naturalHeight]); i.onerror = () => ok([0, 0]); i.src = path; });
    const pic = {path, engine: job.engine, model: job.conn.model || '', style: job.style.id, styleName: job.style.name, title: shot.title || '', prompt: made.prompt, ...(made.negative ? {negative: made.negative} : {}), ...(made.seed != null ? {seed: made.seed} : {}), w: size[0], h: size[1], at, from: cardName()};
    addToGallery(pic); return pic;
  } finally { leave(); }
}
export const picLabel = p => [ENGINE_NAMES[p.engine] || p.engine, p.styleName].filter(Boolean).join(' · ');
