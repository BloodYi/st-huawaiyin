// 楼层里的事：分镜写在哪、图画完放回哪、台词怎么来。全部存在 message.extra.huawaiyin，不动正文，模型看不到。
import {app, castHere, cardKey, emit, isPictureDeleted, paint, save, settingsHere} from './app.js';
import {ask, planMessages, readPlan} from './writer.js';
import {castOf} from './compose.js';
import {squeeze} from './anchor.js';
import {ctx, say} from './tavern.js';
import {normalizeRefs, uid} from './settings.js';
import {playAll, player, speech, voiceFor} from './voice.js';

const KEY = 'huawaiyin';
/** 正在做的事（不存盘）：画面 id → {state, error, abort, since, token, made}；楼层 → 正在写分镜。 */
export const jobs = new Map(), planning = new Map();
let chatEpoch = 0;
export const currentEpoch = () => chatEpoch;
const chatKeyOf = () => { const c = ctx(); return String(c?.getCurrentChatId?.() || c?.chatId || cardKey() || ''); };
const busyCount = () => planning.size + [...jobs.values()].filter(j => j.state && j.state !== 'error').length;
const notifyQueue = () => emit('queue', busyCount());
export function bumpChat() {
  chatEpoch++;
  clearTimeout(saving); saving = 0; savingEpoch = -1;
  for (const [id, j] of [...jobs.entries()]) if (j.state === 'error') jobs.delete(id);
  emit('chat-changed', chatEpoch);
  notifyQueue();
}

// ---------- 正文 ----------
const QUOTES = /“([^“”]{1,800})”|「([^「」]{1,800})」|『([^『』]{1,800})』|"([^"\n]{1,800})"/g;
const SAFE_TAG = /^[\w-]+$/;
export function storyText(raw, {only = '', drop = ''} = app.s.story) {
  let t = String(raw || '').replace(/<!--[\s\S]*?-->/g, '').replace(/```[\s\S]*?(?:```|$)/g, '');
  const onlyTags = String(only || '').split(/[,，\s]+/).filter(x => SAFE_TAG.test(x));
  if (onlyTags.length) {
    let matched = false;
    for (const tag of onlyTags) {
      const all = [...t.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}\\s*>`, 'gi'))];
      if (all.length) { t = all.map(m => m[1]).join('\n'); matched = true; break; }
    }
    if (!matched) return '';
  }
  for (const tag of String(drop || '').split(/[,，\s]+/).filter(x => SAFE_TAG.test(x))) {
    t = t.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?(?:</${tag}\\s*>|$)`, 'gi'), '');
  }
  return t.replace(/<br\s*\/?>/gi, '\n').replace(/<\/?[a-z][^<>]*>/gi, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
export const quotesIn = text => [...text.matchAll(QUOTES)].map(m => m[1] || m[2] || m[3] || m[4]).filter(x => /[\p{L}\p{N}]/u.test(x));

// ---------- 存取 ----------
const swipeOf = m => m?.swipe_id ?? 0;
function bodySig(raw) {
  const s = squeeze(raw);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return `${s.length}:${(h >>> 0).toString(36)}`;
}
/** 这一楼的数据。换了一条回复（swipe）而数据是上一条的，就当没有。 */
export function dataOf(m) {
  const d = m?.extra?.[KEY]; if (!d) return null;
  if (d.swipe === swipeOf(m)) return d;
  if (d.sig && bodySig(m.mes) !== d.sig) return null;
  const body = squeeze(m.mes), keep = [...(d.shots || []).map(s => s.anchor), ...(d.lines || []).map(l => l.say)].some(x => x && body.includes(squeeze(x)));
  return keep ? d : null;
}
const openData = m => {
  const d = dataOf(m);
  if (d) { d.swipe = swipeOf(m); d.sig = bodySig(m.mes); return d; }
  m.extra ||= {};
  return m.extra[KEY] = {swipe: swipeOf(m), sig: bodySig(m.mes), shots: []};
};
let saving = 0, savingEpoch = -1;
function keep(m, expectedEpoch = chatEpoch) {
  const i = m.swipe_id, info = m.swipe_info?.[i];
  if (info && m.extra?.[KEY]) { info.extra ||= {}; info.extra[KEY] = structuredClone(m.extra[KEY]); }
  if (expectedEpoch !== chatEpoch) return;
  clearTimeout(saving);
  savingEpoch = expectedEpoch;
  saving = setTimeout(() => {
    saving = 0;
    if (savingEpoch !== chatEpoch) return;
    Promise.resolve(ctx()?.saveChat?.()).catch(e => { console.error('[画外音] 保存聊天失败', e); say('保存聊天记录失败：' + (e?.message || String(e)), 'error'); });
  }, 400);
}
export async function appendManualShot(shot, pic) {
  const c = ctx(), id = c.chat.length - 1, m = c.chat[id];
  if (!m) throw Error('现在没有打开聊天');
  const d = openData(m);
  const cleanShot = structuredClone(shot);
  const cleanRefs = normalizeRefs(cleanShot.refs).filter(r => !isPictureDeleted(r.path));
  if (cleanRefs.length) cleanShot.refs = cleanRefs; else delete cleanShot.refs;
  (d.shots ||= []).push({...cleanShot, id: uid(), anchor: '', engine: pic.engine, style: pic.style, pics: [pic], sel: 0});
  const i = m.swipe_id, info = m.swipe_info?.[i];
  if (info) { info.extra ||= {}; info.extra[KEY] = structuredClone(m.extra[KEY]); }
  await Promise.resolve(c.saveChat?.());
  touch(m);
  return id;
}
/** 画的时候用户可能切了回复：按画面 id 找回它所在的地方。 */
function everywhere(m, shotId) {
  const found = [], look = x => { const s = x?.[KEY]?.shots?.find(s => s.id === shotId); if (s) found.push(s); };
  look(m.extra); (m.swipe_info || []).forEach(i => look(i?.extra)); return found;
}
const idOf = m => ctx()?.chat?.indexOf?.(m) ?? -1;
const touch = m => { const id = idOf(m); if (id >= 0) emit('message', id); notifyQueue(); };

// ---------- 分镜 ----------
function beforeOf(id, n) {
  const out = [], chat = ctx().chat;
  for (let i = id - 1; i >= 0 && out.length < n; i--) { const m = chat[i]; if (m.is_system) continue; const text = storyText(m.mes).slice(-1500); if (text) out.unshift({name: m.name, text}); }
  return out;
}
/** 请文字模型写分镜（和台词）。paintNow：写完接着画。 */
export async function plan(id, {shots = true, lines = false, count, wish = '', anchor = '', engine, style, paintNow = !app.s.story.confirm} = {}) {
  const c = ctx(), m = c.chat[id]; if (!m) return; if (planning.has(m)) throw Error('这一楼正在写分镜，等一下');
  const text = storyText(m.mes); if (!text) throw Error('这一楼没有能配图的正文');
  const epoch = chatEpoch, swipe = swipeOf(m), sig = bodySig(m.mes), token = Symbol('plan');
  const key = cardKey(), cast = castHere(key), abort = new AbortController(), st = app.s.story;
  const n = Math.max(1, Math.min(8, Math.round(Number(count) || st.count)));
  const targetEngine = engine || app.s.engine, targetStyle = style || app.s.style[targetEngine];
  planning.set(m, {abort, shots, since: Date.now(), token, epoch}); touch(m);
  let made, meta = {};
  try {
    const knownLook = cast.filter(x => x.look || x.tags);
    const knownVoice = cast.filter(x => x.look || x.tags || x.voice);
    const messages = planMessages({text: text.slice(0, 12000), before: beforeOf(id, st.before), count: anchor ? 1 : n, want: {shots, lines}, cast: knownLook, voiceCast: knownVoice, writer: app.s.writer, aspect: st.aspect, language: app.s.voice.language, addCast: st.addCast, me: c.name1,
      wish: [anchor && `只画这一句对应的瞬间，anchor 就抄这一句：「${anchor}」`, wish].filter(Boolean).join('\n')});
    const res = await ask(app.s, messages, {signal: abort.signal, details: true});
    if (abort.signal.aborted) return;
    const reply = typeof res === 'string' ? res : res.text;
    meta = typeof res === 'object' && res?.meta ? res.meta : {};
    made = readPlan(reply, {maxShots: anchor ? 1 : n, maxPeople: 4, aspect: st.aspect, sourceText: text});
    if (shots && !made.shots.length) throw Error('提示词模型没有给出画面，换一个模型或者再试一次');
  } catch (error) { if (abort.signal.aborted) return; throw error; } finally {
    if (planning.get(m)?.token === token) planning.delete(m);
    touch(m);
  }
  if (chatEpoch !== epoch || ctx().chat[id] !== m || swipeOf(m) !== swipe || bodySig(m.mes) !== sig) {
    say('分镜写好了，但聊天或该楼回复已变动，没有写进去', 'warning');
    return;
  }
  if (shots && st.addCast) addCast(made.cast, key);
  const d = openData(m), fresh = made.shots.map(s => ({...s, id: uid(), ...(anchor ? {anchor} : {}), engine: targetEngine, style: targetStyle, pics: [], sel: 0}));
  if (shots) d.shots = [...(d.shots || []), ...fresh];
  if (lines) d.lines = made.lines;
  keep(m, epoch); touch(m);
  const truncated = !!(made.repaired || meta.corrupted || meta.finish === 'length');
  if (truncated && shots && paintNow) {
    say('提示词模型的回答不完整或流式中断，已先放进分镜卡片，请检查后再点「画这张」', 'warning');
    return d;
  }
  if (shots && paintNow) await Promise.allSettled(fresh.map(s => paintShot(m, s.id, {engine: targetEngine, style: targetStyle})));
  return d;
}
export function stopPlan(m) { planning.get(m)?.abort.abort(); planning.delete(m); touch(m); }
/** 第一次出场的人：记下外貌，以后每张图都照着画。只对这张角色卡生效。 */
function addCast(list, key) {
  let n = 0;
  for (const c of list) {
    const old = castOf(castHere(key), c.name);
    if (old) { if (!old.look && !old.tags) { Object.assign(old, {look: c.look, tags: c.tags, sex: old.sex || c.sex}); n++; } continue; }
    app.s.cast.push({id: uid(), name: c.name, aliases: [], sex: c.sex, look: c.look, tags: c.tags, negative: '', ref: null, useRef: true, voice: null, cards: key ? [key] : [], auto: true}); n++;
  }
  if (n) save('cast');
}

// ---------- 画 ----------
export async function paintShot(m, shotId, {engine, style, extra, retrySave = false} = {}) {
  const shot = everywhere(m, shotId)[0]; if (!shot) return;
  const prev = jobs.get(shotId);
  if (prev?.state && prev.state !== 'error') return;
  const useEngine = engine || shot.engine || app.s.engine;
  const useStyle = style || (useEngine === shot.engine ? shot.style : '') || app.s.style[useEngine];
  const premade = retrySave && prev?.state === 'error' && prev.made && prev.engine === useEngine && prev.style === useStyle ? prev.made : null;
  const epoch = chatEpoch, token = Symbol('shot'), abort = new AbortController();
  const job = {state: 'wait', abort, since: Date.now(), engine: useEngine, style: useStyle, token, epoch};
  if (engine || style) { for (const s of everywhere(m, shotId)) { s.engine = useEngine; s.style = useStyle; } }
  jobs.set(shotId, job); touch(m);
  try {
    const pic = await paint({shot, engine: useEngine, style: useStyle, extra, aspect: shot.aspect, signal: abort.signal, premade, onState: s => { if (jobs.get(shotId)?.token !== token) return; job.state = s; if (s === 'draw') job.since = Date.now(); touch(m); }});
    if (abort.signal.aborted || jobs.get(shotId)?.token !== token) return;
    for (const s of everywhere(m, shotId)) { s.pics = [...(s.pics || []), pic].slice(-12); s.sel = s.pics.length - 1; }
    jobs.delete(shotId);
    if (epoch === chatEpoch && idOf(m) >= 0) keepAll(m, epoch); else say('图画好了，但聊天已经切走，到画廊里找它');
    touch(m); return pic;
  } catch (error) {
    if (jobs.get(shotId)?.token === token) {
      if (abort.signal.aborted) jobs.delete(shotId);
      else jobs.set(shotId, {state: 'error', error: error.message || String(error), engine: useEngine, style: useStyle, ...(error.made ? {made: error.made} : {}), token});
    }
    touch(m);
    if (!abort.signal.aborted) throw error;
  }
}
const keepAll = (m, expectedEpoch = chatEpoch) => {
  if (m.extra?.[KEY]) keep(m, expectedEpoch);
  else if (expectedEpoch === chatEpoch) Promise.resolve(ctx()?.saveChat?.()).catch(e => say('保存聊天记录失败：' + (e?.message || String(e)), 'error'));
};
export function stopShot(m, id) { jobs.get(id)?.abort?.abort(); jobs.delete(id); touch(m); }
export function changeShot(m, id, change) {
  const prev = jobs.get(id);
  if (prev?.state === 'error' && prev.made && ('scene' in change || 'tags' in change || 'people' in change || 'refs' in change || 'aspect' in change || 'style' in change || 'engine' in change)) {
    delete prev.made;
  }
  for (const s of everywhere(m, id)) Object.assign(s, change);
  keepAll(m); touch(m);
}
export function removeShot(m, id) { stopShot(m, id); const d = dataOf(m); if (d) d.shots = d.shots.filter(s => s.id !== id); keepAll(m); touch(m); }
export function clearMessage(m) {
  dataOf(m)?.shots?.forEach(s => stopShot(m, s.id));
  if (m.extra) { delete m.extra[KEY]; const info = m.swipe_info?.[m.swipe_id]; if (info?.extra) delete info.extra[KEY]; }
  Promise.resolve(ctx()?.saveChat?.()).catch(e => say('保存聊天记录失败：' + (e?.message || String(e)), 'error'));
  touch(m);
}
export function purgePictureFromChat(path) {
  const c = ctx(); if (!Array.isArray(c?.chat)) return;
  let dirty = false;
  for (const m of c.chat) {
    const clean = x => {
      const shots = x?.[KEY]?.shots; if (!Array.isArray(shots)) return;
      for (const s of shots) {
        if (Array.isArray(s.pics) && s.pics.some(p => p?.path === path)) {
          s.pics = s.pics.filter(p => p?.path !== path);
          s.sel = Math.min(s.sel || 0, Math.max(0, s.pics.length - 1));
          dirty = true;
        }
        if (Array.isArray(s.refs) && s.refs.some(r => r?.path === path)) {
          s.refs = s.refs.filter(r => r?.path !== path);
          dirty = true;
        }
      }
    };
    clean(m.extra);
    (m.swipe_info || []).forEach(info => clean(info?.extra));
  }
  if (dirty) Promise.resolve(c.saveChat?.()).catch(e => { console.error('[画外音] 清理已删图片后保存聊天失败', e); say('已删除图片，但保存聊天记录失败：' + (e?.message || String(e)), 'error'); });
}

// ---------- 台词 ----------
/** 正文里夹的配音标记：“译文”<!--vo 角色|语气|原文-->。仅匹配完整闭合标记，不跨标记、不删除未闭合标记后的正文。 */
const MARK = /([“"「『])([^“”"「」『』]{1,800})[”"」』]([^\S\n]*)<!--\s*vo\b[:：]?\s*((?:(?!<!--|-->)[^|<>\n]){1,60}?)\s*(?:\|\s*((?:(?!<!--|-->)[^|<>\n]){0,60}?)\s*)?(?:\|\s*((?:(?!<!--|-->)[^<>]){0,1000}?)\s*)?-->/gi;
const CLOSED_ORPHAN_MARK = /<!--\s*vo\b(?:(?!<!--|-->)[^<>]){0,1200}-->/gi;
const FX = mood => /心声|内心/.test(mood) ? 'inner' : /电话|听筒|对讲/.test(mood) ? 'phone' : '';
export function takeMarks(raw) {
  const lines = [];
  const text = String(raw || '').replace(MARK, (all, open, said, gap, who, mood = '', words = '') => {
    lines.push({say: said, who: who.trim(), sex: '', mood: mood.replace(/^(心声|电话)[·・]?/, ''), text: words.trim() || said, fx: FX(mood)});
    return all.slice(0, all.indexOf('<!--')).replace(/\s+$/, '');
  }).replace(CLOSED_ORPHAN_MARK, '');
  return {text, lines};
}
/** 流式输出时仅隐藏末尾尚未闭合的 <!--vo... 文本，不动其它 HTML 注释和兄弟节点。 */
export function hideHalfMark(root) {
  if (!app.s?.on || !app.s?.voice?.on || app.s?.voice?.source !== 'inline') return;
  if (!root?.textContent?.includes('<!-')) return;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walk.nextNode())) {
    if (node.parentElement?.closest?.('code,pre,textarea')) continue;
    const m = /<!--\s*vo\b(?![\s\S]*-->)[\s\S]*$|<!-?(?:-?\s*v?)?$/i.exec(node.data);
    if (m && m.index >= 0) { node.data = node.data.slice(0, m.index); break; }
  }
}
export function receive(id) {
  const c = ctx(), m = c?.chat?.[id], v = app.s?.voice;
  if (!app.s?.on || !v?.on || v.source !== 'inline') return false;
  if (!m || m.is_user || m.is_system || !/<!--\s*vo\b[\s\S]*?-->/i.test(m.mes || '')) return false;
  const {text, lines} = takeMarks(m.mes);
  if (text === m.mes && !lines.length) return false;
  m.mes = text;
  if (Array.isArray(m.swipes)) m.swipes[swipeOf(m)] = text;
  openData(m).lines = lines;
  keepAll(m);
  return true;
}
const LANG = {zh: '中文', ja: '日语', en: '英语', ko: '韩语', yue: '粤语'};
const safeName = s => String(s || '').replace(/[\r\n{}]+/g, '').trim();
export function inlineRule() {
  const v = app.s.voice, other = v.language !== 'zh', names = castHere().filter(c => c.voice).map(c => safeName(c.name)).filter(Boolean);
  return `【配音标记】正文里每一句说出口的台词，写完收尾引号后立刻跟一个 HTML 注释，给配音用，读者看不到：
“台词”<!--vo 说话人|语气${other ? `|${LANG[v.language]}台词` : ''}-->
例：${other ? '“等等，别走。”<!--vo 林夏|着急|' + ({ja: '待って、行かないで。', en: "Wait, don't go.", ko: '잠깐, 가지 마.', yue: '等陣，唔好走。'}[v.language] || '') + '-->' : '“等等，别走。”<!--vo 林夏|着急-->'}
· 说话人写名字，不写「他」「她」；${names.length ? `已有的名字：${names.join('、')}；` : ''}语气用两三个字。心声写成「心声·语气」，隔着电话写成「电话·语气」。
${other ? `· 引号里照常写中文，注释里写同一句话的${LANG[v.language]}，要自然口语。\n` : ''}· 每句台词都要有，一句不漏；旁白、动作不加；除了这个注释，正文写法不变，也不要提到它。`;
}
/** 把规则挂到酒馆的提示词里，或者摘下来。 */
export function applyInline() { const v = app.s.voice; ctx()?.setExtensionPrompt?.('huawaiyin_voice', app.s.on && v.on && v.source === 'inline' ? inlineRule() : '', 1, 1, false, 0); }

export function linesOf(m) {
  const v = app.s.voice; if (!app.s.on || !v.on || !m || m.is_user || m.is_system) return [];
  const d = dataOf(m);
  if (v.source !== 'quote' && d?.lines?.length) return d.lines;
  if (v.source === 'quote') return quotesIn(storyText(m.mes)).map(say => ({say, who: m.name, sex: '', mood: '', text: say, fx: '', own: true}));
  return [];
}
export const lineId = (m, i) => `${idOf(m)}:${swipeOf(m)}:${i}`;
const trouble = (error, line) => error.code === 'NO_VOICE' ? emit('need-voice', {who: line.who, sex: line.sex}) : say(error.message || String(error), 'error');
export async function sayLine(m, i, {fresh = false} = {}) {
  const line = linesOf(m)[i], id = lineId(m, i); if (!line) return;
  if (player.now?.id === id && !fresh) return player.stop();
  player.setVolume(app.s.voice.volume); const s = settingsHere();
  if (!voiceFor(s, line)) return trouble({code: 'NO_VOICE'}, line);
  try { await player.play(id, signal => speech(s, line, {signal, fresh}), {fx: line.fx}); } catch (error) { trouble(error, line); }
}
export function sayAll(m) {
  if (player.queue || player.now) return player.stop();
  if (!m) { say('当前没有可连播的楼层'); return; }
  const lines = linesOf(m), s = settingsHere(); player.setVolume(app.s.voice.volume);
  if (!lines.length) { say('这一楼没有可朗读的台词'); return; }
  if (!lines.some(l => voiceFor(s, l))) return trouble({code: 'NO_VOICE'}, lines[0] || {who: m.name});
  let warned = false; return playAll(s, lines, l => lineId(m, lines.indexOf(l)), (error, line) => { if (error.code !== 'NO_VOICE') trouble(error, line); else if (!warned) { warned = true; say(`「${line.who}」还没有音色，先跳过`, 'warning'); } });
}

// ---------- 自动 ----------
const sinceByChat = new Map();
export async function afterReply(id, type, snap = null) {
  const epoch = snap ? snap.epoch : chatEpoch;
  const c = ctx(), m = snap ? snap.m : c?.chat?.[id], st = app.s.story, v = app.s.voice;
  const swipe = snap ? snap.swipe : swipeOf(m), cKey = snap ? snap.chatKey : chatKeyOf();
  if (!app.s.on || !m || m.is_user || m.is_system || ['first_message', 'impersonate', 'extension', 'command', 'quiet'].includes(type)) return;
  for (let i = 0; i < 100 && document.body?.dataset?.generating === 'true'; i++) {
    await new Promise(r => setTimeout(r, 200));
    if (chatEpoch !== epoch) return;
  }
  if (document.body?.dataset?.generating === 'true') return;
  if (!app.s.on || chatEpoch !== epoch || ctx().chat[id] !== m || swipeOf(m) !== swipe || id !== ctx().chat.length - 1) return;
  const body = storyText(m.mes);
  let wantShots = false;
  if (st.auto && body.length >= st.minLength && !dataOf(m)?.shots?.length) {
    const count = (sinceByChat.get(cKey) || 0) + 1;
    if (count >= Math.max(1, st.every)) { sinceByChat.set(cKey, 0); wantShots = true; }
    else sinceByChat.set(cKey, count);
  }
  const wantLines = v.on && v.source === 'plan' && quotesIn(body).length > 0;
  const read = () => {
    if (app.s.on && app.s.voice.on && app.s.voice.auto && chatEpoch === epoch && ctx().chat[id] === m && swipeOf(m) === swipe && linesOf(m).length) sayAll(m);
  };
  if (!wantShots && !wantLines) return read();
  let stop = 0;
  try {
    const job = plan(id, {shots: wantShots, lines: wantLines});
    if (wantLines && v.auto) {
      stop = setInterval(() => {
        if (chatEpoch !== epoch || !app.s.on || !app.s.voice.on || !planning.has(m)) {
          clearInterval(stop); stop = 0;
          if (chatEpoch === epoch && app.s.on && app.s.voice.on && ctx().chat[id] === m && swipeOf(m) === swipe) read();
        }
      }, 300);
    }
    await job;
    if (!wantLines) read();
  } catch (error) {
    if (stop) { clearInterval(stop); stop = 0; }
    say(error.message || String(error), 'error');
  }
}
