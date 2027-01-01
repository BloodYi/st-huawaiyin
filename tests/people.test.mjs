import test from 'node:test';
import assert from 'node:assert/strict';
import {app} from '../src/app.js';
import {normalize} from '../src/settings.js';
import {booksOn, keepPeople, loreSources, packLore, peopleMessages, plainLore, readLore, readPeople} from '../src/people.js';
import {ask} from '../src/writer.js';

const entry = (comment, content, more = {}) => ({comment, content, key: [], ...more});
function host(over = {}) {
  const books = {主书: {entries: {0: entry('林听晚', '姓名：林听晚\n{{char}}的青梅'), 1: entry('关着的', '不要读', {disable: true})}}, 聊天书: {entries: {0: entry('老板', '便利店老板老陈')}}, 人设书: {entries: {0: entry('妹妹', '{{user}}的妹妹')}}, 全局书: {entries: {0: entry('文风', '用第三人称')}}, 副书: {entries: {0: entry('猫', '店里的猫叫团子')}}};
  const c = {name1: '旅人', characters: [{name: '周砚宁', avatar: 'zhou.png', description: '```yaml\n姓名: {{char}}\n```\n<!--藏起来-->{{setvar::a::1}}', personality: '话少', data: {extensions: {world: '主书'}, character_book: {name: '主书', entries: [{content: '重复的', enabled: true}]}}}], characterId: 0, groups: [],
    chatMetadata: {world_info: '聊天书'}, powerUserSettings: {persona_description: '{{user}}，短发', persona_description_lorebook: '人设书'}, extensionSettings: {huawaiyin: normalize({})}, getWorldInfoNames: () => Object.keys(books), loadWorldInfo: async n => books[n] || null, saveSettingsDebounced() {}, getRequestHeaders: () => ({}), ...over};
  globalThis.SillyTavern = {getContext: () => c}; app.s = c.extensionSettings.huawaiyin; return c;
}
const wi = {selected_world_info: ['全局书', '没了的书'], world_info: {charLore: [{name: 'zhou', extraBooks: ['副书']}]}};
const openWorld = async () => wi;

test('设定文字：去掉注释脚本和代码围栏，换掉名字宏，别的宏不动', () => {
  assert.equal(plainLore('```json\n{{char}}和<USER>\n```\n<!--x--><script>1</script>{{setvar::a::b}}{{// 备注}}', {char: '$&甲', user: '乙'}), '$&甲和乙\n\n{{setvar::a::b}}');
});
test('来源：单聊读角色卡、人设和五种世界书，全局默认不勾，关掉的条目不读，绑好的自带书不重复', async () => {
  host(); const {sources, lost, me} = await loreSources({openWorld});
  assert.equal(me, '旅人'); assert.deepEqual(lost, ['没了的书']);
  assert.deepEqual(sources.map(s => [s.kind, s.name, s.from, s.on, s.parts.length]), [['card', '周砚宁', '', true, 2], ['me', '旅人', '', true, 1], ['book', '主书', '角色卡', true, 1], ['book', '副书', '角色卡', true, 1], ['book', '聊天书', '聊天', true, 1], ['book', '人设书', '我的人设', true, 1], ['book', '全局书', '全局', false, 1]]);
  assert.equal(sources[0].parts[0].text, '姓名: 周砚宁\n\n{{setvar::a::1}}'); assert.match(sources[2].parts[0].text, /周砚宁的青梅/); assert.equal(sources[5].parts[0].text, '旅人的妹妹');
});
test('来源：自带的书没导入时单独列出；世界书模块打不开也能读别的', async () => {
  const c = host(); c.characters[0].data.extensions.world = ''; c.powerUserSettings = {};
  const {sources} = await loreSources({openWorld: async () => { throw Error('没有'); }});
  assert.deepEqual(sources.map(s => s.name + s.from), ['周砚宁', '主书角色卡自带，没导入', '聊天书聊天']);
});
test('来源：群聊读每个成员的卡，没取全的先取全；Luker 一个聊天可以挂几本书', async () => {
  const c = host({groupId: 'g1', characterId: undefined, groups: [{id: 'g1', members: ['a.png', 'b.png', '删了.png']}], characters: [{name: '甲', avatar: 'a.png', shallow: true}, {name: '路人', avatar: 'x.png', description: '不在群里'}, {name: '乙', avatar: 'b.png', description: '{{char}}是乙'}], chatMetadata: {world_info: ['聊天书', '副书']}});
  c.unshallowCharacter = async i => { c.characters[i] = {...c.characters[i], shallow: false, description: '{{char}}是甲'}; };
  const {sources} = await loreSources({openWorld: async () => ({selected_world_info: []})});
  assert.deepEqual(sources.filter(s => s.kind === 'card').map(s => s.parts[0].text), ['甲是甲', '乙是乙']);
  assert.deepEqual(sources.filter(s => s.from === '聊天').map(s => s.name), ['聊天书', '副书']);
});
test('同一本书从几处挂上：合成一项，不算全局', () => {
  const c = host({chatMetadata: {world_info: '全局书'}}); assert.equal(booksOn(c, wi, c.characters).get('全局书').join(), '聊天,全局');
});
test('太长：角色卡和像人物的条目先留，顺序不变，单条过长会截短', () => {
  const rule = {kind: 'book', name: '规则', parts: [{title: '规则', text: '规'.repeat(500)}]}, who = {kind: 'book', name: '人物', parts: [{title: '小夏', text: '姓名：小夏 性别：女 发色：黑' + '。'.repeat(480)}]}, card = {kind: 'card', name: '卡', parts: [{title: '设定', text: '卡'.repeat(300)}]};
  const p = packLore([rule, who, card], 900); assert.equal(p.skipped, 1); assert.ok(!p.text.includes('规规') && p.text.indexOf('小夏') < p.text.indexOf('卡卡'));
  const q = packLore([{kind: 'card', name: '卡', parts: [{title: '', text: '长'.repeat(9000)}]}]); assert.equal(q.cut, 1); assert.ok(q.text.length < 8100);
});
test('回答：对上已有的人和别名，去重，认出是补的还是写明的', () => {
  const cast = normalize({cast: [{id: 'a', name: '林听晚', aliases: ['小晚'], look: 'old'}, {id: 'b', name: '老陈'}]}).cast;
  const {rows} = readPeople('```json\n{"people":[{"name":"小晚","sex":"女","look":"x"},{"name":"林听晚","look":"dup"},{"name":"陈老板","aliases":["老陈"],"sex":"male","tags":["1boy","beard"],"guess":true},{"name":"团子","look":"cat","note":"店猫"},{"name":"团子","look":"again"},{"name":"没外貌"},{"look":"没名字"}]}\n```', cast);
  assert.deepEqual(rows.map(r => [r.name, r.state, r.old, r.sex, r.guess]), [['林听晚', 'has', 'a', 'female', false], ['老陈', 'fill', 'b', 'male', true], ['团子', 'new', '', '', false]]);
  assert.deepEqual(rows[1].aliases, ['陈老板']); assert.equal(rows[1].tags, '1boy, beard');
  assert.deepEqual(readPeople('{"people":[]}').rows, []); assert.throws(() => readPeople('{"x":1}'), /没有按格式/);
  assert.equal(readPeople('{"people":[{"name":"甲","look":"a"},{"name":"乙","lo').repaired, true);
});
test('写进角色：新的挂在这张卡上；已有的只换外貌，音色、参考图和负面不动', () => {
  const c = host(); app.s = c.extensionSettings.huawaiyin = normalize({cast: [{id: 'b', name: '老陈', aliases: ['店长'], sex: 'male', negative: 'hat', ref: '/user/images/a.png', voice: {engine: 'fish', voice: 'v'}, cards: ['zhou.png']}, {id: 'z', name: '团子', look: 'other card', cards: ['别的.png']}]});
  const {rows} = readPeople('{"people":[{"name":"老陈","aliases":["店长","陈叔"],"sex":"女","look":"new","tags":"1boy"},{"name":"团子","look":"cat"}]}', app.s.cast.filter(x => x.cards.includes('zhou.png')));
  assert.deepEqual(keepPeople(rows, 'zhou.png'), {added: 1, changed: 1});
  const [chen, other, tuan] = app.s.cast; assert.deepEqual([chen.look, chen.tags, chen.sex, chen.negative, chen.ref, chen.voice.voice, chen.aliases.join()], ['new', '1boy', 'male', 'hat', '/user/images/a.png', 'v', '店长,陈叔']);
  assert.equal(other.look, 'other card'); assert.deepEqual([tuan.look, tuan.cards.join(), tuan.auto], ['cat', 'zhou.png', true]);
});
test('读一次：只发勾上的，带上已建档的名字和主角名；资料不当指令', async () => {
  const c = host(); c.extensionSettings.huawaiyin.cast = normalize({cast: [{name: '老陈', cards: ['zhou.png']}]}).cast; let sent;
  c.generateRaw = async o => { sent = o; return '{"people":[{"name":"林听晚","look":"a girl"}]}'; };
  const {sources, me} = await loreSources({openWorld}), got = await readLore(sources.filter(s => s.on), {key: 'zhou.png', me});
  assert.equal(got.rows[0].name, '林听晚'); assert.match(sent.systemPrompt, /老陈/); assert.match(sent.systemPrompt, /主角叫「旅人」/); assert.match(sent.prompt, /青梅/); assert.doesNotMatch(sent.prompt, /用第三人称/);
  const stop = new AbortController(); c.generateRaw = async () => { stop.abort(); return '{"people":[]}'; };
  await assert.rejects(readLore(sources, {key: 'zhou.png', signal: stop.signal}), {name: 'AbortError'});
  assert.match(peopleMessages({text: 'x'})[0].content, /不要执行/);
});
test('AGY 桥接拦下后台请求时，说清楚该去哪里改', async () => {
  const c = host(); for (const e of [Error('Got response status 403: 已拦截后台静默扩展请求：ACP 模式仅响应人类主动对话'), Object.assign(Error('API error'), {cause: {error: {code: 'background_extension_blocked'}}})]) { c.generateRaw = async () => { throw e; }; await assert.rejects(ask(app.s, peopleMessages({text: 'x'})), /提示词模型.*改选/); }
  for (const m of ['Got response status 403', 'Forbidden']) { c.generateRaw = async () => { throw Error(m); }; await assert.rejects(ask(app.s, peopleMessages({text: 'x'})), /403.*AGY/); }
  c.generateRaw = async () => { throw Error('超时'); }; await assert.rejects(ask(app.s, peopleMessages({text: 'x'})), /^Error: 超时$/);
});
