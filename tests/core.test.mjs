import test from 'node:test';
import assert from 'node:assert/strict';
import {composeNai, composeProse, composeSd, dropColors, naiWeightsToSd, castOf} from '../src/compose.js';
import {PROSE_STYLES, TAG_STYLES} from '../src/styles.js';
import {planMessages, ideaMessages, readJson, readPlan} from '../src/writer.js';
import {normalize, defaults, connOf, stylesFor, styleOf, tidyKey, ENGINES} from '../src/settings.js';
import {findChatImage, geminiRoot, prepare, readGemini} from '../src/engines.js';
import {storyText, quotesIn, takeMarks, dataOf} from '../src/story.js';
import fs from 'node:fs';

const cast = [{name: '林听晚', aliases: ['晚晚'], look: 'a woman with long black hair', tags: '1girl, black hair, brown eyes', negative: 'short hair'}];
const shot = {title: '雨夜', aspect: 'portrait', scene: 'Night rain', tags: '1girl, 1boy, red umbrella, night', people: [{name: '晚晚', act: 'in a cream cardigan', tags: 'cream cardigan, smile', at: 'left'}, {name: '路人', act: 'walking', tags: 'blue coat', at: 'right'}]};

test('句子提示词：画风在最前，固定外貌按别名带上', () => {
  const p = composeProse({shot, cast, style: PROSE_STYLES[0]});
  assert.match(p, /^ART STYLE/); assert.match(p, /Person 1 \(林听晚\): appearance: a woman with long black hair; in this picture: in a cream cardigan; placed on the left/); assert.match(p, /exactly 2 people/);
});
test('参考图说明对得上编号', () => assert.match(composeProse({shot, cast, style: {}, refs: [{name: '林听晚'}]}), /image 1 shows this person/));
test('NovelAI：人物分格、带位置和各自的负面', () => {
  const r = composeNai({shot, cast, artist: '1.2::someone::', style: TAG_STYLES[0]});
  assert.ok(r.prompt.startsWith('1.2::someone::, 1.3::anime screenshot')); assert.equal(r.characters.length, 2); assert.deepEqual(r.characters[0], {prompt: '1girl, black hair, brown eyes, cream cardigan, smile', negative: 'short hair', center: {x: .3, y: .5}});
});
test('单色画风去掉颜色词，黑白灰留着', () => {
  const r = composeNai({shot, cast, style: TAG_STYLES.find(s => s.id === 'nai-manga')});
  assert.ok(!/red umbrella|cream cardigan|blue coat|brown eyes/.test(r.prompt + r.characters.map(c => c.prompt))); assert.ok(/, umbrella,/.test(r.prompt)); assert.ok(/black hair, eyes, cardigan/.test(r.characters[0].prompt));
  assert.equal(dropColors('golden hour, redhead, orange theme, evergreen'), 'redhead, evergreen');
});
test('NovelAI 权重换成 SD 写法', () => { assert.equal(naiWeightsToSd('1.3::pixel art::, {{cute}}, -1::bad::, dog'), '(pixel art:1.3), cute, dog'); assert.match(composeSd({shot, cast, style: TAG_STYLES[0]}).prompt, /^\(anime screenshot, anime coloring:1\.3\)/); });
test('角色先认名字再认别名', () => { assert.equal(castOf(cast, '晚晚').name, '林听晚'); assert.equal(castOf(cast, '别人'), null); });

test('读模型回答：代码块、思考、多余逗号、写到一半', () => {
  assert.deepEqual(readJson('<think>{"a":0}</think>```json\n{"a":1,}\n```'), {a: 1});
  assert.deepEqual(readJson('{"shots":[{"scene":"a"},{"scene":"b'), {shots: [{scene: 'a'}]});
  assert.throws(() => readJson('对不起，我不能'), /没有按格式回答/);
});
test('分镜：不认识的值有兜底，台词去掉引号', () => {
  const p = readPlan(JSON.stringify({shots: [{anchor: 'x', title: 't', aspect: '随便', scene: 's', people: [{name: 'a', at: '天上', tags: ['x', 'y']}]}, {title: '空的'}], cast: [{name: '甲', sex: '女', look: 'l'}, {name: '乙'}], lines: [{say: '“走吧。”', who: '甲', speak: '「行こう。」', fx: 'phone'}, {say: ''}]}));
  assert.equal(p.shots.length, 1); assert.equal(p.shots[0].aspect, 'portrait'); assert.equal(p.shots[0].people[0].tags, 'x, y'); assert.equal(p.cast.length, 1); assert.deepEqual(p.lines, [{say: '走吧。', who: '甲', sex: '', mood: '', text: '行こう。', fx: 'phone'}]);
});
test('两套规则可以各改各的', () => { const [s] = planMessages({text: 'x', writer: {tags: '我的 tag 规则'}}); assert.match(s.content, /我的 tag 规则/); assert.match(s.content, /【scene 和 act/); assert.ok(!/【tags：/.test(s.content)); assert.match(ideaMessages({idea: '猫'})[1].content, /【想画的画面】\n猫/); });

test('设置：补齐缺的、留住已有的、挡住坏的', () => {
  const s = normalize({engine: '没有这家', story: {count: 5}, conns: {banana: {active: 'zz', list: [{id: 'a', url: 'https://x.test'}]}}, cast: [{name: ' '}, {name: '甲'}]});
  assert.equal(s.engine, 'banana'); assert.equal(s.story.count, 5); assert.equal(connOf(s, 'banana').url, 'https://x.test'); assert.equal(connOf(s, 'banana').model, 'gemini-nano-banana-3'); assert.equal(s.cast.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(normalize(structuredClone(s)))), JSON.parse(JSON.stringify(s))); for (const e of ENGINES) assert.ok(stylesFor(s, e).length); assert.equal(styleOf(s, 'nai', '不存在').id, 'nai-anime');
  assert.ok(!defaults().story.auto && !defaults().voice.on, '默认不自动花钱');
});
test('密钥清理', () => assert.equal(tidyKey(' Bearer\u200b “sk-１23” '.replace(/[“”]/g, '"')), 'sk-123'));
test('Gemini 地址', () => { for (const u of ['https://a.test', 'https://a.test/v1/', 'https://a.test/v1beta/models/x:generateContent']) assert.equal(geminiRoot(u), 'https://a.test'); assert.equal(geminiRoot('https://a.test/gw/v1'), 'https://a.test/gw'); });
test('Banana 没给图时说清楚为什么', () => { assert.throws(() => readGemini({promptFeedback: {blockReason: 'SAFETY'}}), /SAFETY/); assert.throws(() => readGemini({candidates: [{content: {parts: [{text: 'no'}]}, finishReason: 'STOP'}]}), /它说：no/); });
test('聊天接口的图：三种放法', () => { const m = message => findChatImage({choices: [{message}]}).url; assert.equal(m({content: '![x](https://a.test/1.png)'}), 'https://a.test/1.png'); assert.equal(m({images: [{image_url: {url: 'data:image/png;base64,AA'}}]}), 'data:image/png;base64,AA'); assert.equal(m({content: [{type: 'image_url', image_url: {url: 'https://a.test/2'}}]}), 'https://a.test/2'); });
test('NovelAI 免费额度：大尺寸压回去', () => { const s = normalize({}); const conn = {...connOf(s, 'nai'), portrait: [1024, 1536], steps: 40}; const {params} = prepare({engine: 'nai', conn, shot, style: TAG_STYLES[0], cast}); assert.ok(params.steps <= 28 && params.width * params.height <= 1048576); });

test('正文清理：思维链、代码块、标签', () => { const o = {only: '', drop: 'think'}; assert.equal(storyText('<think>想</think>你<b>好</b><!--vo x-->\n```\ncode\n```', o), '你好'); assert.equal(storyText('头<content>里面</content>尾', {only: 'content', drop: ''}), '里面'); });
test('引号', () => assert.deepEqual(quotesIn('“甲。”他说。「乙」『丙』"丁" “……”'), ['甲。', '乙', '丙', '丁']));
test('正文里的配音标记：取出来，正文还原；未闭合标记不删后续正文', () => {
  const r = takeMarks('“走。”<!--vo 甲|着急|行こう。-->他跑了。「喂」<!-- vo: 乙|电话·低沉 -->\n\n<!--别的注释-->“没标”<!--vo 丙\n\n保留尾段');
  assert.equal(r.text, '“走。”他跑了。「喂」\n\n<!--别的注释-->“没标”<!--vo 丙\n\n保留尾段');
  assert.deepEqual(r.lines.map(l => [l.say, l.who, l.mood, l.text, l.fx]), [['走。', '甲', '着急', '行こう。', ''], ['喂', '乙', '低沉', '喂', 'phone']]);
});
test('数据跟着那条回复走', () => { const d = {swipe: 0, shots: [{anchor: '她把伞偏了偏'}]}; assert.ok(dataOf({swipe_id: 0, mes: '', extra: {huawaiyin: d}})); assert.equal(dataOf({swipe_id: 1, mes: '天亮了', extra: {huawaiyin: d}}), null); assert.ok(dataOf({swipe_id: 1, mes: '*她把伞偏了偏*', extra: {huawaiyin: d}})); });

test('内置画风：名字不重、都有测试记录和样图', () => {
  const check = JSON.parse(fs.readFileSync(new URL('../style-check.json', import.meta.url))), all = [...PROSE_STYLES, ...TAG_STYLES]; assert.equal(new Set(all.map(s => s.id)).size, all.length);
  for (const s of all.filter(s => !/none$/.test(s.id))) { const rows = Object.values(check.styles[s.id] || {}).filter(Array.isArray).flat(); assert.ok(rows.length >= 2, s.id); assert.ok(rows.filter(r => r.exact).length * 2 >= rows.length, s.id + ' 认准的不到一半'); for (const k of ['rain', 'sword']) assert.ok(fs.existsSync(new URL(`../assets/styles/${s.id}-${k}.webp`, import.meta.url))); }
});
test('打包的是最新源码版本', () => { const {version} = JSON.parse(fs.readFileSync(new URL('../manifest.json', import.meta.url))); assert.ok(fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8').startsWith(`/* 画外音 ${version} `)); });

test('ComfyUI：两种酒馆的失败都说得出原因', async () => {
  const {comfyGenerate} = await import('../src/core/image-engines.js');
  const run = answer => comfyGenerate({fetch: async () => answer, url: 'http://10.0.0.2:8188', workflow: '{}'}).then(() => '', e => e.message);
  const broken = message => new Response(new ReadableStream({start(c) { c.error(Error(message)); }}), {status: 200});
  const rejected = JSON.stringify({error: {type: 'prompt_outputs_failed_validation', message: 'Prompt outputs failed validation'}, node_errors: {4: {class_type: 'CheckpointLoaderSimple', errors: [{message: 'Value not in list', details: "ckpt_name: 'a' not in ['b']"}]}}});
  assert.match(await run(new Response('ComfyUI returned an error.', {status: 500})), /没接受这个工作流/);
  assert.equal(await run(new Response(rejected, {status: 400})), "ComfyUI 没接受这个工作流：CheckpointLoaderSimple [4] ckpt_name: 'a' not in ['b']");
  assert.equal(await run(broken('ComfyUI generation failed.\n\nKSampler [3] OutOfMemoryError: CUDA out of memory.')), 'ComfyUI 没画成：KSampler [3] OutOfMemoryError: CUDA out of memory.');
  assert.match(await run(broken('Failed to fetch')), /中途断开/);
  assert.match(await run(new Response('{"error":{"message":"connect ECONNREFUSED 10.0.0.2:8188"}}', {status: 502})), /酒馆连不上 ComfyUI/);
});
