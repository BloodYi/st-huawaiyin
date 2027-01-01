// 全插件共用的状态：设置、事件、画廊、出图队列。
import {NAME, normalize, connOf, connSlot, keyOf, styleOf, ENGINE_NAMES} from './settings.js';
import {castOf} from './compose.js';
import {draw} from './engines.js';
import {blobToBase64, ctx, headers, imageBlob, imageDimensions, readFileResult, saveImage, shrink, writeFile} from './tavern.js';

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
let rows = null, loading = null, timer = 0, flushChain = Promise.resolve();
const gone = new Set();
const merge = (a, b) => { const seen = new Map(); for (const r of [...a, ...b]) if (r?.path && !gone.has(r.path) && !seen.has(r.path)) seen.set(r.path, r); return [...seen.values()].sort((x, y) => y.at - x.at).slice(0, MOST); };
async function readIndex() {
  const res = await readFileResult(INDEX);
  if (res.notFound) return {ok: false, notFound: true, rows: []};
  if (!res.ok) return {ok: false, notFound: false, rows: []};
  try {
    const v = JSON.parse(res.text || '[]');
    if (Array.isArray(v)) return {ok: true, notFound: false, rows: v};
    if (v && typeof v === 'object' && Array.isArray(v.rows)) {
      for (const p of Array.isArray(v.gone) ? v.gone : []) if (typeof p === 'string') gone.add(p);
      return {ok: true, notFound: false, rows: v.rows};
    }
    return {ok: false, notFound: false, rows: []};
  } catch { return {ok: false, notFound: false, rows: []}; }
}
export async function gallery() {
  if (!loading) {
    loading = readIndex().then(res => {
      if (!res.ok && !res.notFound) { loading = null; return rows || []; }
      rows = merge(rows || [], res.rows);
      return rows;
    }).catch(() => { loading = null; return rows || []; });
  }
  await loading;
  return rows || [];
}
async function flushOnce() {
  try {
    const remote = await readIndex();
    if (!remote.ok && !remote.notFound) { console.warn('[画外音] 画廊索引读取失败，跳过写回以免覆盖远端记录'); return; }
    // 在 await readIndex() 之后再读取最新的 rows，避免期间并发新增的图丢失。
    rows = merge(rows || [], remote.rows);
    const payload = {
      v: 2,
      rows: rows.map((r, i) => { if (i < FULL) return r; const {prompt, negative, ...rest} = r; return rest; }),
      gone: [...gone].slice(-500),
    };
    await writeFile(INDEX, JSON.stringify(payload));
  } catch (error) { console.warn('[画外音] 画廊索引没存上', error); }
}
function flush() { flushChain = flushChain.then(flushOnce, flushOnce); return flushChain; }
const later = () => { clearTimeout(timer); timer = setTimeout(flush, 800); };
export function addToGallery(pic) { gone.delete(pic.path); rows = merge([pic], rows || []); emit('gallery'); later(); }
export async function removePicture(path) {
  let r;
  try { r = await fetch('/api/images/delete', {method: 'POST', headers: {...headers(), 'Content-Type': 'application/json'}, body: JSON.stringify({path}), signal: AbortSignal.timeout(20000)}); }
  catch { throw Error('网络异常，删不掉这张图，请稍后再试'); }
  if (!r.ok && r.status !== 404) throw Error('删不掉这张图（' + r.status + '）');
  gone.add(path); rows = (rows || []).filter(x => x.path !== path); emit('picture-removed', path); emit('gallery'); later();
}

// ---------- 出图 ----------
/** 每家同时最多画几张：NovelAI、本机显卡一张一张来，云端可以并排。 */
const LANES = {nai: 1, comfy: 1, sdwebui: 1, banana: 3, gpt: 3}, busy = {}, waiting = {};
const enter = (engine, signal) => new Promise((go, no) => {
  const cap = LANES[engine] || 1;
  const q = waiting[engine] ||= []; busy[engine] ||= 0;
  const leave = () => { busy[engine]--; q.shift()?.(); }, start = () => { if (signal?.aborted) { q.shift()?.(); return no(new DOMException('已取消', 'AbortError')); } busy[engine]++; go(leave); };
  if (busy[engine] < cap) return start();
  q.push(start); signal?.addEventListener('abort', () => { const i = q.indexOf(start); if (i >= 0) { q.splice(i, 1); no(new DOMException('已取消', 'AbortError')); } }, {once: true});
});
const sleep = (ms, signal) => new Promise((ok, no) => {
  if (signal?.aborted) return no(new DOMException('已取消', 'AbortError'));
  const t = setTimeout(() => { signal?.removeEventListener('abort', stop); ok(); }, ms);
  const stop = () => { clearTimeout(t); no(new DOMException('已取消', 'AbortError')); };
  signal?.addEventListener('abort', stop, {once: true});
});
async function refsOf(shot, cast, signal) {
  const out = [], missing = [];
  for (const p of shot.people || []) {
    const c = castOf(cast, p.name); if (!c?.ref || !c.useRef || out.some(r => r.name === c.name) || out.length >= 4) continue;
    try { const small = await shrink(await imageBlob(c.ref, {signal}), {max: 1024, type: 'image/jpeg', quality: .9}); out.push({name: c.name, image: await blobToBase64(small), type: small.type}); }
    catch (err) { if (signal?.aborted || err?.name === 'AbortError') throw err; missing.push(c.name); }
  }
  return {refs: out, missing};
}
/** 入队前冻结连接、画风、角色与目标站点绑定的密钥快照，避免排队期间改设置导致密钥错发。 */
export const jobSetup = ({engine = app.s.engine, connId = '', style, cast = castHere(), strictKey = false} = {}) => {
  const rawConn = (connId && app.s.conns[engine]?.list?.find(x => x.id === connId)) || connOf(app.s, engine);
  const conn = structuredClone(rawConn);
  const slot = connSlot(engine, conn);
  const key = keyOf(app.s, slot, {strict: strictKey ? 'throw' : true});
  return {engine, conn, key, style: structuredClone(styleOf(app.s, engine, style)), cast: structuredClone(cast), from: cardName()};
};

/** 画一张并存进酒馆。onState('wait' | 'draw' | 'save')。支持传入 premade 仅重试存图不重复出图。 */
export async function paint({shot, engine, connId, style, aspect = 'auto', extra, cast, signal, premade = null, onState = () => {}}) {
  const job = {...jobSetup({engine, connId, style, cast, strictKey: true}), shot: structuredClone(shot), aspect, extra, signal}; onState('wait');
  const leave = await enter(job.engine, signal);
  try {
    let made = premade;
    if (!made) {
      onState('draw');
      if (job.engine === 'gpt' || job.engine === 'banana') {
        const {refs, missing} = await refsOf(job.shot, job.cast, signal);
        job.refs = refs;
        if (missing.length) console.warn('[画外音] 参考图加载失败，已按文字外貌继续：', missing.join('、'));
      }
      try { made = await draw(job); } catch (error) {
        // 仅对明确限流 429 自动退避重试，不对不确定是否已扣费的 502/503 重发。
        if (signal?.aborted || error?.status !== 429) throw error;
        await sleep(4000, signal);
        made = await draw(job);
      }
    }
    signal?.throwIfAborted?.();
    onState('save');
    const at = Date.now(), size = await imageDimensions(made.blob);
    let path;
    try {
      path = await saveImage(made.blob, {folder: 'huawaiyin', webp: app.s.save.webp, name: `${new Date(at).toISOString().slice(0, 19).replace(/[-:T]/g, '')}-${Math.random().toString(36).slice(2, 6)}`, signal});
    } catch (saveErr) {
      if (!signal?.aborted) saveErr.made = made;
      throw saveErr;
    }
    const pic = {path, engine: job.engine, model: job.conn.model || '', style: job.style.id, styleName: job.style.name, title: job.shot.title || '', prompt: made.prompt, ...(made.negative ? {negative: made.negative} : {}), ...(made.seed != null ? {seed: made.seed} : {}), w: size[0], h: size[1], at, from: job.from};
    addToGallery(pic); return pic;
  } finally { leave(); }
}
export const picLabel = p => [ENGINE_NAMES[p.engine] || p.engine, p.styleName].filter(Boolean).join(' · ');
