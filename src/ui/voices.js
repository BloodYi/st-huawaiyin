// 选音色：搜音色库、试听、手填编号，或者让文字模型替你挑。
import {app, castHere, save} from '../app.js';
import {castOf} from '../compose.js';
import {uid, VOICE_ENGINES, VOICE_NAMES} from '../settings.js';
import {TTSParameters as P} from '../core/parameters.js';
import {pickVoice, player, providers, speechRequest} from '../voice.js';
import {cardKey} from '../app.js';
import {say} from '../tavern.js';
import {btn, field, h, icon, number, pick, text} from './kit.js';
import {slip} from './shell.js';

const SAY = {zh: '你来啦，我等你好久了。', ja: 'やっと来てくれたんだね、ずっと待ってたよ。', en: "You're finally here. I've been waiting for you.", ko: '드디어 왔네, 한참 기다렸어.', yue: '你終於嚟喇，我等咗你好耐。'};
export const tryVoice = (voice, line = {}) => player.play('try:' + voice.voice, signal => providers.synthesize(speechRequest(app.s, {who: '试听', mood: '开心', text: SAY[app.s.voice.language], say: SAY.zh, ...line}, voice), signal)).catch(e => say(e.message, 'error'));

/** value：{engine, voice, name, model, speed}；换了就叫 change。 */
export function voicePicker(value, change, role = null) {
  const v = {engine: app.s.voice.engine, voice: '', name: '', model: '', speed: 1, ...(value || {})}, q = {words: '', page: 0, token: ''}, box = h('div'), list = h('div', {class: 'voices'}), now = h('div'), put = () => { change(v.voice ? {...v} : null); show(); };
  const show = () => now.replaceChildren(v.voice ? h('div', {class: 'voice on'}, h('button', {type: 'button', class: 'hear', 'aria-label': '试听', onclick: () => tryVoice(v)}, icon('play', 15)), h('div', {}, h('b', {}, v.name || v.voice), h('small', {}, VOICE_NAMES[v.engine] + ' · ' + v.voice)), btn('取下', {small: true, onclick: () => { v.voice = ''; v.name = ''; put(); }})) : h('p', {class: 'note'}, '还没有选音色。'));
  const row = x => h('div', {class: 'voice' + (x.id === v.voice ? ' on' : '')}, h('button', {type: 'button', class: 'hear', 'aria-label': '试听 ' + x.name, onclick: () => x.sample ? player.play('sample:' + x.id, async signal => { const r = await fetch(x.sample, {signal}); if (!r.ok) throw Error('样音打不开'); return r.blob(); }).catch(() => tryVoice({...v, voice: x.id})) : tryVoice({...v, voice: x.id})}, icon('play', 15)), h('div', {}, h('b', {}, x.name), h('small', {}, [x.info, x.likes && `${x.likes} 收藏`].filter(Boolean).join(' · ') || x.id)), btn('用它', {small: true, onclick: () => { v.voice = x.id; v.name = x.name; put(); draw(); }}));
  let found = [], more = null;
  const draw = () => list.replaceChildren(...found.map(row), more ? btn('再来一页', {small: true, onclick: () => load(true)}) : '');
  async function load(next) { const r = await providers.voices(v.engine, app.s.voice.conns[v.engine], {search: q.words.trim(), page: next ? q.page + 1 : 0, token: next ? q.token : ''}); q.page = next ? q.page + 1 : 0; q.token = r.token || ''; found = next ? [...found, ...r.voices] : r.voices; more = r.more; draw(); if (!found.length) list.replaceChildren(h('p', {class: 'note'}, r.note || '没有搜到，换个词试试。')); }
  const words = text(q, 'words', {placeholder: '搜音色，比如：温柔 御姐', what: 'draft'}); words.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go.click(); } });
  const go = btn('搜', {icon: 'search', onclick: () => load()}), models = () => P.catalogs[v.engine].models || [];
  const build = () => { show(); box.replaceChildren(now, h('div', {class: 'grid2'}, field('哪一家', h('select', {class: 'in', onchange: e => { Object.assign(v, {engine: e.target.value, voice: '', name: '', model: ''}); found = []; put(); build(); draw(); }}, VOICE_ENGINES.map(e => h('option', {value: e, selected: e === v.engine}, VOICE_NAMES[e])))), field('语速', number(v, 'speed', {min: .5, max: 2, step: .05, what: 'draft', change: put}))),
    h('div', {class: 'line', style: 'margin-bottom:10px'}, words, go, role && btn('帮我挑', {icon: 'wand', title: '让提示词模型根据角色资料到音色库里挑', onclick: async () => { const got = await pickVoice({...app.s, voice: {...app.s.voice, engine: v.engine}}, role()); Object.assign(v, got); put(); say(`挑了「${got.name}」，点播放键听听`, 'success'); tryVoice(v); }})), list,
    h('details', {}, h('summary', {}, '直接填音色编号'), h('div', {}, field('音色编号', text(v, 'voice', {mono: true, what: 'draft', change: () => { v.name = ''; change(v.voice ? {...v} : null); }})), field('单独用的模型（留空跟随接口设置）', pick(v, 'model', [['', '跟随接口设置'], ...models().map(x => Array.isArray(x) ? x : [x, x])], {what: 'draft', change: put}))))); };
  build(); return box;
}
/** 点了没有音色的台词：当场给这个人选一个。 */
export function needVoice({who, sex}) {
  let c = castOf(castHere(), who); const fresh = !c; c ||= {id: uid(), name: who || '旁白', aliases: [], sex: sex || '', look: '', tags: '', negative: '', ref: null, useRef: true, voice: null, cards: cardKey() ? [cardKey()] : []};
  const s = slip(`给「${c.name}」选音色`, voicePicker(c.voice, v => { c.voice = v; if (v && fresh && !app.s.cast.includes(c)) app.s.cast.push(c); save('cast'); }, () => c), [h('span', {class: 'gap'}), btn('好了', {kind: 'main', onclick: () => s.close()})]);
}
