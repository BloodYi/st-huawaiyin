// 楼层里的事：分镜写在哪、图画完放回哪、台词怎么来。全部存在 message.extra.huawaiyin，不动正文，模型看不到。
import {app, castHere, cardKey, emit, paint, save, settingsHere} from './app.js';
import {ask, planMessages, readPlan} from './writer.js';
import {castOf} from './compose.js';
import {squeeze} from './anchor.js';
import {ctx, say} from './tavern.js';
import {uid} from './settings.js';
import {playAll, player, speech, voiceFor} from './voice.js';

const KEY = 'huawaiyin';
/** 正在做的事（不存盘）：画面 id → {state, error, abort, since}；楼层 → 正在写分镜。 */
export const jobs = new Map(), planning = new Map();

// ---------- 正文 ----------
const QUOTES = /“([^“”]{1,800})”|「([^「」]{1,800})」|『([^『』]{1,800})』|"([^"\n]{1,800})"/g;
export function storyText(raw, {only = '', drop = ''} = app.s.story) {
  let t = String(raw || '').replace(/<!--[\s\S]*?-->/g, '').replace(/```[\s\S]*?(?:```|$)/g, '');
  for (const tag of only.split(/[,，\s]+/).filter(Boolean)) { const all = [...t.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}\\s*>`, 'gi'))]; if (all.length) { t = all.map(m => m[1]).join('\n'); break; } }
  for (const tag of drop.split(/[,，\s]+/).filter(x => /^[\w-]+$/.test(x))) t = t.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?</${tag}\\s*>`, 'gi'), '');
  return t.replace(/<br\s*\/?>/gi, '\n').replace(/<\/?[a-z][^<>]*>/gi, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
export const quotesIn = text => [...text.matchAll(QUOTES)].map(m => m[1] || m[2] || m[3] || m[4]).filter(x => /[\p{L}\p{N}]/u.test(x));

// ---------- 存取 ----------
const swipeOf = m => m.swipe_id ?? 0;
/** 这一楼的数据。换了一条回复（swipe）而数据是上一条的，就当没有。 */
export function dataOf(m) {
  const d = m?.extra?.[KEY]; if (!d) return null;
  if (d.swipe === swipeOf(m)) return d;
  const body = squeeze(m.mes), keep = [...(d.shots || []).map(s => s.anchor), ...(d.lines || []).map(l => l.say)].some(x => x && body.includes(squeeze(x)));
  return keep ? d : null;
}
const openData = m => { const d = dataOf(m); if (d) { d.swipe = swipeOf(m); return d; } m.extra ||= {}; return m.extra[KEY] = {swipe: swipeOf(m), shots: []}; };
let saving = 0;
function keep(m) { const i = m.swipe_id, info = m.swipe_info?.[i]; if (info) { info.extra ||= {}; info.extra[KEY] = structuredClone(m.extra[KEY]); } clearTimeout(saving); saving = setTimeout(() => ctx().saveChat?.(), 400); }
/** 画的时候用户可能切了回复：按画面 id 找回它所在的地方。 */
function everywhere(m, shotId) {
  const found = [], look = x => { const s = x?.[KEY]?.shots?.find(s => s.id === shotId); if (s) found.push(s); };
  look(m.extra); (m.swipe_info || []).forEach(i => look(i?.extra)); return found;
}
const idOf = m => ctx().chat.indexOf(m);
const touch = m => { const id = idOf(m); if (id >= 0) emit('message', id); };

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
  const key = cardKey(), cast = castHere(key), abort = new AbortController(), st = app.s.story, n = Math.max(1, Math.min(8, Number(count) || st.count));
  planning.set(m, {abort, shots, since: Date.now()}); touch(m);
  let made;
  try {
    const known = cast.filter(x => x.look || x.tags || x.voice);
    const messages = planMessages({text: text.slice(0, 12000), before: beforeOf(id, st.before), count: anchor ? 1 : n, want: {shots, lines}, cast: known, writer: app.s.writer, aspect: st.aspect, language: app.s.voice.language, addCast: st.addCast, me: c.name1,
      wish: [anchor && `只画这一句对应的瞬间，anchor 就抄这一句：「${anchor}」`, wish].filter(Boolean).join('\n')});
    const reply = await ask(app.s, messages, {signal: abort.signal}); if (abort.signal.aborted) return;
    made = readPlan(reply); if (shots && !made.shots.length) throw Error('提示词模型没有给出画面，换一个模型或者再试一次');
  } catch (error) { if (abort.signal.aborted) return; throw error; } finally { planning.delete(m); touch(m); }
  if (shots && st.addCast) addCast(made.cast, key);
  if (ctx().chat[id] !== m) { say('分镜写好了，但聊天已经切走，没有放进去', 'warning'); return; }
  const d = openData(m), fresh = made.shots.map(s => ({...s, id: uid(), ...(anchor ? {anchor} : {}), pics: [], sel: 0}));
  if (shots) d.shots = [...(d.shots || []), ...fresh];
  if (lines) d.lines = made.lines;
  keep(m); touch(m);
  if (shots && paintNow) await Promise.allSettled(fresh.map(s => paintShot(m, s.id, {engine, style})));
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
export async function paintShot(m, shotId, {engine, style, extra} = {}) {
  const shot = everywhere(m, shotId)[0]; if (!shot || jobs.get(shotId)?.state && jobs.get(shotId).state !== 'error') return;
  const abort = new AbortController(), job = {state: 'wait', abort, since: Date.now(), engine: engine || app.s.engine}; jobs.set(shotId, job); touch(m);
  try {
    const pic = await paint({shot, engine, style, extra, aspect: shot.aspect, signal: abort.signal, onState: s => { job.state = s; if (s === 'draw') job.since = Date.now(); touch(m); }});
    for (const s of everywhere(m, shotId)) { s.pics = [...(s.pics || []), pic].slice(-12); s.sel = s.pics.length - 1; }
    jobs.delete(shotId); if (idOf(m) >= 0) keepAll(m); else say('图画好了，但聊天已经切走，到画廊里找它'); touch(m); return pic;
  } catch (error) { if (abort.signal.aborted) jobs.delete(shotId); else jobs.set(shotId, {state: 'error', error: error.message || String(error)}); touch(m); if (!abort.signal.aborted) throw error; }
}
const keepAll = m => { if (m.extra?.[KEY]) keep(m); else ctx().saveChat?.(); };
export function stopShot(m, id) { jobs.get(id)?.abort?.abort(); jobs.delete(id); touch(m); }
export function changeShot(m, id, change) { for (const s of everywhere(m, id)) Object.assign(s, change); keepAll(m); touch(m); }
export function removeShot(m, id) { stopShot(m, id); const d = dataOf(m); if (d) d.shots = d.shots.filter(s => s.id !== id); keepAll(m); touch(m); }
export function clearMessage(m) { dataOf(m)?.shots?.forEach(s => stopShot(m, s.id)); if (m.extra) { delete m.extra[KEY]; const info = m.swipe_info?.[m.swipe_id]; if (info?.extra) delete info.extra[KEY]; } ctx().saveChat?.(); touch(m); }

// ---------- 台词 ----------
/** 正文里夹的配音标记：“译文”<!--vo 角色|语气|原文-->。注释在网页上本来就看不见，流式输出时也不会露出来。 */
const MARK = /([“"「『])([^“”"「」『』]{1,800})[”"」』]([^\S\n]*)<!--\s*vo\b[:：]?\s*([^|<>]*?)\s*(?:\|\s*([^|]*?)\s*)?(?:\|\s*([\s\S]*?)\s*)?-->/gi;
const FX = mood => /心声|内心/.test(mood) ? 'inner' : /电话|听筒|对讲/.test(mood) ? 'phone' : '';
export function takeMarks(raw) {
  const lines = [], text = raw.replace(MARK, (all, open, said, gap, who, mood = '', words = '') => { lines.push({say: said, who: who.trim(), sex: '', mood: mood.replace(/^(心声|电话)[·・]?/, ''), text: words.trim() || said, fx: FX(mood)}); return all.slice(0, all.indexOf('<!--')).replace(/\s+$/, ''); }).replace(/<!--\s*vo\b[\s\S]*?(?:-->|$)/gi, '');
  return {text, lines};
}
/** 流式输出时注释还没写完，网页会把「<!--vo 林…」当成正文显示；在画到屏幕上之前截掉。 */
export function hideHalfMark(root) {
  if (!root.textContent.includes('<!-')) return;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let node, at = -1;
  while ((node = walk.nextNode())) { at = node.data.search(/<!-(?:-|$)/); if (at >= 0 && !node.parentElement.closest('code,pre,textarea')) break; }
  if (!node) return; let el = node; node.data = node.data.slice(0, at);
  while (el && el !== root && !/^(P|DIV|LI|BLOCKQUOTE)$/.test(el.nodeName)) { while (el.nextSibling) el.nextSibling.remove(); el = el.parentNode; }
}
export function receive(id) {
  const c = ctx(), m = c.chat[id], v = app.s.voice; if (!m || m.is_user || !/<!--\s*vo\b/i.test(m.mes || '')) return false;
  const {text, lines} = takeMarks(m.mes); m.mes = text; if (Array.isArray(m.swipes)) m.swipes[swipeOf(m)] = text;
  if (v.on) { openData(m).lines = lines; } keepAll(m); return true;
}
const LANG = {zh: '中文', ja: '日语', en: '英语', ko: '韩语', yue: '粤语'};
export function inlineRule() {
  const v = app.s.voice, other = v.language !== 'zh', names = castHere().filter(c => c.voice).map(c => c.name);
  return `【配音标记】正文里每一句说出口的台词，写完收尾引号后立刻跟一个 HTML 注释，给配音用，读者看不到：
“台词”<!--vo 说话人|语气${other ? `|${LANG[v.language]}台词` : ''}-->
例：${other ? '“等等，别走。”<!--vo 林夏|着急|' + ({ja: '待って、行かないで。', en: "Wait, don't go.", ko: '잠깐, 가지 마.', yue: '等陣，唔好走。'}[v.language] || '') + '-->' : '“等等，别走。”<!--vo 林夏|着急-->'}
· 说话人写名字，不写「他」「她」；${names.length ? `已有的名字：${names.join('、')}；` : ''}语气用两三个字。心声写成「心声·语气」，隔着电话写成「电话·语气」。
${other ? `· 引号里照常写中文，注释里写同一句话的${LANG[v.language]}，要自然口语。\n` : ''}· 每句台词都要有，一句不漏；旁白、动作不加；除了这个注释，正文写法不变，也不要提到它。`;
}
/** 把规则挂到酒馆的提示词里，或者摘下来。 */
export function applyInline() { const v = app.s.voice; ctx().setExtensionPrompt?.('huawaiyin_voice', app.s.on && v.on && v.source === 'inline' ? inlineRule() : '', 1, 1, false, 0); }

export function linesOf(m) {
  const v = app.s.voice; if (!app.s.on || !v.on || !m || m.is_user || m.is_system) return [];
  const d = dataOf(m); if (d?.lines?.length) return d.lines;
  if (v.source !== 'quote') return [];
  return quotesIn(storyText(m.mes)).map(say => ({say, who: m.name, sex: '', mood: '', text: say, fx: '', own: true}));
}
export const lineId = (m, i) => `${idOf(m)}:${swipeOf(m)}:${i}`;
const trouble = (error, line) => error.code === 'NO_VOICE' ? emit('need-voice', {who: line.who, sex: line.sex}) : say(error.message || String(error), 'error');
export async function sayLine(m, i, {fresh = false} = {}) {
  const line = linesOf(m)[i], id = lineId(m, i); if (!line) return;
  if (player.now?.id === id && !fresh) return player.stop();
  player.volume = app.s.voice.volume; const s = settingsHere();
  if (!voiceFor(s, line)) return trouble({code: 'NO_VOICE'}, line);
  try { await player.play(id, signal => speech(s, line, {signal, fresh}), {fx: line.fx}); } catch (error) { trouble(error, line); }
}
export function sayAll(m) {
  if (player.queue || player.now) return player.stop();
  const lines = linesOf(m), s = settingsHere(); player.volume = app.s.voice.volume;
  if (!lines.some(l => voiceFor(s, l))) return trouble({code: 'NO_VOICE'}, lines[0] || {who: m.name});
  let warned = false; return playAll(s, lines, l => lineId(m, lines.indexOf(l)), (error, line) => { if (error.code !== 'NO_VOICE') trouble(error, line); else if (!warned) { warned = true; say(`「${line.who}」还没有音色，先跳过`, 'warning'); } });
}

// ---------- 自动 ----------
let since = 0;
export async function afterReply(id, type) {
  const c = ctx(), m = c.chat[id], st = app.s.story, v = app.s.voice;
  if (!app.s.on || !m || m.is_user || m.is_system || ['first_message', 'impersonate', 'extension', 'command', 'quiet'].includes(type)) return;
  for (let i = 0; i < 100 && document.body.dataset.generating === 'true'; i++) await new Promise(r => setTimeout(r, 200));
  if (ctx().chat[id] !== m || id !== ctx().chat.length - 1) return;
  const wantShots = st.auto && storyText(m.mes).length >= st.minLength && (++since >= Math.max(1, st.every)) && !dataOf(m)?.shots?.length, wantLines = v.on && v.source === 'plan' && quotesIn(storyText(m.mes)).length > 0;
  if (wantShots) since = 0;
  const read = () => { if (v.on && v.auto && linesOf(m).length) sayAll(m); };
  if (!wantShots && !wantLines) return read();
  try { const job = plan(id, {shots: wantShots, lines: wantLines}); if (wantLines && v.auto) { const stop = setInterval(() => { if (!planning.has(m)) { clearInterval(stop); read(); } }, 300); } await job; if (!wantLines) read(); } catch (error) { say(error.message || String(error), 'error'); }
}
