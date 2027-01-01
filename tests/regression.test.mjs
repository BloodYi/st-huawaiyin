import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

import {
  normalize, defaults, connOf, connSlot, setKey, keyOf, keyMismatch, moveKeys,
  clearOrphanImageKeys, sanitizeExport, upstreamOrigin,
} from '../src/settings.js';
import {app, addToGallery, gallery, jobSetup, paint, removePicture, on} from '../src/app.js';
import {
  storyText, takeMarks, receive, plan, stopPlan, paintShot, stopShot, afterReply,
  bumpChat, currentEpoch, jobs, planning, dataOf, sayAll,
} from '../src/story.js';
import {composeNai, composeSd} from '../src/compose.js';
import {readJsonMeta, readPlan} from '../src/writer.js';
import {catalog, draw, naiClient, workflowCheck} from '../src/engines.js';
import {
  providers, loadVoiceKeys, voiceFor, speechRequest, speech, playAll, player,
  saveRefAudio, loadRefMap, migrateInlineRefs, cacheSize, clearCache,
} from '../src/voice.js';
import {importPhone} from '../src/phone.js';
import {buildCustomRequest, customInit} from '../src/core/custom-voice.js';
import {turboUrl} from '../src/core/eleven-dialogue.js';
import {fillWorkflow, gptBase, DEFAULT_COMFY_WORKFLOW} from '../src/core/image-engines.js';
import {buildDoubaoRequest} from '../src/core/doubao.js';
import {TTSParameters as P} from '../src/core/parameters.js';
import {streamText} from '../src/core/llm.js';

function makeLocalStorage() {
  const m = new Map();
  return {
    getItem: k => m.has(k) ? m.get(k) : null,
    setItem: (k, v) => m.set(String(k), String(v)),
    removeItem: k => m.delete(String(k)),
    clear: () => m.clear(),
    get _map() { return m; },
  };
}

function setupHost(overrides = {}) {
  const storage = makeLocalStorage();
  globalThis.localStorage = storage;
  const host = {
    chat: [],
    characters: [{name: '林听晚', avatar: 'lin.png'}],
    characterId: 0,
    name1: '旅人',
    chatId: 'chat-a',
    extensionSettings: {huawaiyin: normalize(overrides.settings || {})},
    getRequestHeaders: () => ({'Content-Type': 'application/json', 'X-CSRF-Token': 'csrf-token-123'}),
    saveSettingsDebounced: () => {},
    saveChat: async () => { host.savedChats.push(host.chatId); },
    setExtensionPrompt: () => {},
    savedChats: [],
    ...overrides,
  };
  globalThis.SillyTavern = {getContext: () => host};
  app.s = host.extensionSettings.huawaiyin;
  return {host, storage};
}

// ---------- P0-01 ----------
test('P0-01: 关闭插件、非 inline 或系统消息时不改正文；未闭合/跨标记不丢尾段', () => {
  const {host} = setupHost({settings: {on: false, voice: {on: false, source: 'inline'}}});
  const raw = '“走吧。”<!--vo 林听晚|开心\n\n后面两段正文必须完好保留。';
  host.chat.push({name: '林听晚', is_user: false, is_system: false, mes: raw, swipes: [raw], swipe_id: 0, swipe_info: [{extra: {}}], extra: {}});
  assert.equal(receive(0), false);
  assert.equal(host.chat[0].mes, raw);
  assert.equal(host.chat[0].swipes[0], raw);

  // 开启总开关但 source=quote 时也不改动正文
  app.s.on = true; app.s.voice.on = true; app.s.voice.source = 'quote';
  assert.equal(receive(0), false);
  assert.equal(host.chat[0].mes, raw);

  // 开启 inline 时：未闭合标记后面的第二句合法标记不被吞并，未闭合部分原文保留
  app.s.voice.source = 'inline';
  const cross = '“第一句”<!--vo 甲|坏了\n\n“第二句”<!--vo 乙|开心-->尾句';
  const parsed = takeMarks(cross);
  assert.equal(parsed.lines.length, 1);
  assert.equal(parsed.lines[0].who, '乙');
  assert.equal(parsed.lines[0].say, '第二句');
  assert.ok(parsed.text.includes('第一句'));
  assert.ok(parsed.text.includes('尾句'));
});

// ---------- P0-02 ----------
test('P0-02: 同站点不同账号按 scope 隔离密钥，keysInTavern 不回退本地，小手机无 scope 不导入', async () => {
  const {host} = setupHost();
  const acctA = normalize({scope: 'acct_aaaaaa'});
  const acctB = normalize({scope: 'acct_bbbbbb'});
  acctA.writer = {...acctA.writer, source: 'api', url: 'https://a.example/v1', model: 'm1'};
  acctB.writer = {...acctB.writer, source: 'api', url: 'https://a.example/v1', model: 'm1'};
  setKey(acctA, 'writer', 'sk-secret-A');
  assert.equal(keyOf(acctA, 'writer'), 'sk-secret-A');
  assert.equal(keyOf(acctB, 'writer'), '');

  // keysInTavern=true 时绝不回退读取 localStorage
  acctA.keysInTavern = true;
  assert.equal(keyOf(acctA, 'writer'), '');
  acctA.keysInTavern = false;
  moveKeys(acctA, true);
  assert.equal(keyOf(acctA, 'writer'), 'sk-secret-A');
  assert.equal(keyOf(acctB, 'writer'), '');

  // 小手机缺少 scope 时不导入任何密钥
  host.extensionSettings.stTtsDialogue = {scope: '', routes: [], connections: {}};
  const res = await importPhone();
  assert.equal(res.keys, 0);

  // 音频缓存按 scope 隔离
  await clearCache('acct_aaaaaa');
  await clearCache('acct_bbbbbb');
  assert.deepEqual(await cacheSize('acct_aaaaaa'), {count: 0, bytes: 0});
});

// ---------- P0-03 ----------
test('P0-03: 修改或导入不同站点地址后，旧密钥不会发往新地址；自定义跨源目录不继承主密钥', () => {
  setupHost();
  const s = app.s;
  s.writer = {...s.writer, source: 'api', url: 'https://site-a.example/v1', model: 'm1'};
  setKey(s, 'writer', 'sk-site-a-only');
  assert.equal(keyOf(s, 'writer'), 'sk-site-a-only');
  assert.equal(keyMismatch(s, 'writer'), false);

  // 地址变更为 site-b 后，旧密钥自动暂停发送
  s.writer.url = 'https://site-b.example/v1';
  assert.equal(keyMismatch(s, 'writer'), true);
  assert.equal(keyOf(s, 'writer'), '');
  assert.throws(() => keyOf(s, 'writer', {strict: 'throw'}), /地址已变动/);

  // 代理路径解析真实上游源
  assert.equal(upstreamOrigin('/proxy/https://openspeech.bytedance.com/api/v3/tts/unidirectional'), 'https://openspeech.bytedance.com');
  assert.equal(upstreamOrigin('/proxy/https%3A%2F%2Fevil.example%2Fv1'), 'https://evil.example');
});

// ---------- P0-04 ----------
test('P0-04: 排队出图冻结连接与密钥；NovelAI 并发请求与订阅查询互相隔离密钥', async () => {
  setupHost();
  const s = app.s;
  const conn = connOf(s, 'banana');
  conn.url = 'https://host-a.example';
  setKey(s, connSlot('banana', conn), 'KEY_A');
  const frozen = jobSetup({engine: 'banana', strictKey: true});
  // 入队后立刻篡改原连接对象与密钥
  conn.url = 'https://host-b.example';
  setKey(s, connSlot('banana', conn), 'KEY_B');
  assert.equal(frozen.conn.url, 'https://host-a.example');
  assert.equal(frozen.key, 'KEY_A');

  // NovelAI 两个独立客户端并发执行，互不串用密钥
  const seen = [];
  let releaseA;
  const gateA = new Promise(r => { releaseA = r; });
  const mockFetch = async (url, init = {}) => {
    const auth = init.headers?.Authorization || (init.headers?.get?.('Authorization') ?? '');
    seen.push({url: String(url), auth});
    if (String(url).includes('relay-a.example/ai/generate-image') && init.body !== '{}') {
      await gateA;
      throw TypeError('CORS failed');
    }
    if (String(url).includes('relay-b.example/user/subscription')) {
      return new Response(JSON.stringify({tier: 3, active: true, perks: {unlimitedImageGeneration: true}}), {status: 200});
    }
    return new Response('{}', {status: 400});
  };
  const clientA = naiClient({url: 'https://relay-a.example'}, 'KEY_NAI_A', mockFetch);
  const clientB = naiClient({url: 'https://relay-b.example'}, 'KEY_NAI_B', mockFetch);
  const pA = clientA.generate({input: 'cat', model: 'nai-diffusion-4-5-full', parameters: {}}).catch(() => {});
  const subB = await clientB.subscription();
  assert.equal(subB.tier, 3);
  releaseA();
  await pA;
  for (const req of seen) {
    if (req.url.includes('relay-a.example')) assert.notEqual(req.auth, 'Bearer KEY_NAI_B');
    if (req.url.includes('relay-b.example')) assert.notEqual(req.auth, 'Bearer KEY_NAI_A');
  }
});

// ---------- P0-05 & P1-12 ----------
test('P0-05 & P1-12: 参考音频独立存储、可迁移、导出脱敏，且 Fish/MiMo/自定义均能取回裸 base64', async () => {
  setupHost();
  const s = app.s;
  const wavB64 = 'UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';
  const dataUrl = 'data:audio/wav;base64,' + wavB64;

  // 模拟遗留内联 data URL -> 迁移后设置中仅留 ref: ID
  s.voice.conns.fish.params.references = [{audio: dataUrl, text: '你好'}];
  s.voice.conns.mimo.model = 'mimo-v2.5-tts-voiceclone';
  s.voice.conns.mimo.params.samples = [{audio: dataUrl, name: '林听晚'}];
  s.voice.conns.custom.params.url = 'https://tts.example/v1/tts';
  s.voice.conns.custom.params.body = JSON.stringify({text: '{{text}}', audio: '{{ref_audio_base64}}'});
  s.voice.conns.custom.params.headers = 'Authorization: Bearer leaked-secret\nX-Custom: ok';
  s.voice.conns.custom.params.voices = [{name: '林听晚', ref_file: dataUrl}];

  const migrated = await migrateInlineRefs(s);
  assert.equal(migrated, true);
  assert.ok(s.voice.conns.fish.params.references[0].audio.startsWith('ref:'));
  assert.ok(s.voice.conns.mimo.params.samples[0].audio.startsWith('ref:'));
  assert.ok(s.voice.conns.custom.params.voices[0].ref_file.startsWith('ref:'));

  // 导出设置绝不含内联音频、密钥、scope、草稿或手写 Authorization
  s.draft.idea = '私密草稿';
  const {data: exported, stripped} = sanitizeExport(s);
  const json = JSON.stringify(exported);
  assert.ok(!json.includes(wavB64));
  assert.ok(!json.includes('leaked-secret'));
  assert.ok(!json.includes('私密草稿'));
  assert.equal(exported.scope, undefined);
  assert.ok(stripped.includes('自定义请求头凭据'));

  // 三条合成链路均能从 IndexedDB/内存取回裸 base64
  const fishRefs = await loadRefMap(s, 'fish');
  const fishReq = speechRequest(s, {who: '林听晚', text: '测试', say: '测试', mood: ''}, {engine: 'fish', voice: ''}, fishRefs);
  assert.equal(fishReq.body.provider.options['fish-audio'].references[0].audio, wavB64);

  const mimoRefs = await loadRefMap(s, 'mimo');
  const mimoReq = speechRequest(s, {who: '林听晚', text: '测试', say: '测试', mood: ''}, {engine: 'mimo', voice: '林听晚'}, mimoRefs);
  assert.equal(mimoReq.body.audio.voice, 'data:audio/wav;base64,' + wavB64);

  const customRefs = await loadRefMap(s, 'custom');
  const customReq = speechRequest(s, {who: '林听晚', text: '测试', say: '测试', mood: ''}, {engine: 'custom', voice: '林听晚'}, customRefs);
  assert.ok(providers.references.get(customReq.refFile) === wavB64);
  assert.equal(customRefs.get(customReq.refFile), wavB64);
});

// ---------- P1-01, P1-02, P1-03, P1-04, P1-05, P1-06, P1-38 ----------
test('P1-01/02/03/04/05/06/38: 分镜受数量画幅约束、切 swipe 不错写、先看分镜保留引擎、停启不互删、跨聊不误保存', async () => {
  const {host} = setupHost({settings: {engine: 'gpt', story: {confirm: true, count: 1, aspect: 'portrait'}}});
  const m = {name: '林听晚', is_user: false, is_system: false, mes: '“别走。”她拉住他的袖子，雨滴落在红伞上。', swipes: ['“别走。”她拉住他的袖子，雨滴落在红伞上。', '天亮了。'], swipe_id: 0, swipe_info: [{extra: {}}, {extra: {}}], extra: {}};
  host.chat.push(m);

  // P1-03: 要求 1 张竖图，模型返回 3 张横图 + 1 条不存在的台词 -> 客户端强制截断为 1 张竖图并过滤幻觉台词
  host.generateRaw = async () => JSON.stringify({
    shots: [
      {anchor: '她拉住他的袖子', title: '图1', aspect: 'landscape', scene: 'scene 1', tags: '1girl', people: [{name: 'a'}, {name: 'b'}, {name: 'c'}, {name: 'd'}, {name: 'e'}]},
      {anchor: '雨滴落在红伞上', title: '图2', aspect: 'landscape', scene: 'scene 2', tags: '1girl'},
      {anchor: '别走', title: '图3', aspect: 'square', scene: 'scene 3', tags: '1girl'},
    ],
    lines: [{say: '别走。', who: '林听晚', speak: '别走。'}, {say: '根本没说过的话', who: '路人', speak: '根本没说过的话'}],
  });
  const d = await plan(0, {shots: true, lines: true, count: 1, engine: 'banana', style: 'film'});
  assert.equal(d.shots.length, 1);
  assert.equal(d.shots[0].aspect, 'portrait');
  assert.equal(d.shots[0].people.length, 4);
  assert.equal(d.shots[0].engine, 'banana');
  assert.equal(d.shots[0].style, 'film');
  assert.equal(d.lines.length, 1);
  assert.equal(d.lines[0].say, '别走。');

  // P1-02: 分镜请求期间切换 swipe，旧分镜绝不写入新 swipe
  let finishRaw;
  host.generateRaw = () => new Promise(r => { finishRaw = r; });
  const m2 = {name: '林听晚', is_user: false, is_system: false, mes: '第一版正文很长很长', swipes: ['第一版正文很长很长', '第二版正文完全不同'], swipe_id: 0, swipe_info: [{extra: {}}, {extra: {}}], extra: {}};
  host.chat.push(m2);
  const p2 = plan(1, {shots: true, paintNow: false});
  await new Promise(r => setTimeout(r, 0));
  m2.swipe_id = 1; m2.mes = m2.swipes[1];
  finishRaw(JSON.stringify({shots: [{anchor: '第一版正文', title: '旧图', scene: 'old'}]}));
  await p2;
  assert.equal(dataOf(m2), null);

  // P1-04: stopPlan 后立刻重开，旧 Promise 晚返回不删除新任务状态
  let finishOld, finishNew;
  let callN = 0;
  host.generateRaw = () => new Promise(r => { if (++callN === 1) finishOld = r; else finishNew = r; });
  const m3 = {name: '林听晚', is_user: false, is_system: false, mes: '测试停启竞态的正文内容', swipes: ['测试停启竞态的正文内容'], swipe_id: 0, swipe_info: [{extra: {}}], extra: {}};
  host.chat.push(m3);
  const oldP = plan(2, {shots: true, paintNow: false});
  await new Promise(r => setTimeout(r, 0));
  stopPlan(m3);
  const newP = plan(2, {shots: true, paintNow: false});
  assert.ok(planning.has(m3));
  finishOld(JSON.stringify({shots: [{anchor: '测试', title: '旧', scene: 'old'}]}));
  await oldP;
  await new Promise(r => setTimeout(r, 0));
  assert.ok(planning.has(m3), '旧任务结束不得清空同键新任务');
  finishNew(JSON.stringify({shots: [{anchor: '测试', title: '新', scene: 'new'}]}));
  await newP;
  assert.equal(planning.has(m3), false);

  // P1-05: 延迟保存期间切聊天，绝不调用新聊天的 saveChat
  host.savedChats.length = 0;
  bumpChat();
  host.chatId = 'chat-b';
  await new Promise(r => setTimeout(r, 450));
  assert.deepEqual(host.savedChats, []);

  // P1-38: 流式坏帧检测与截断修补标志
  const sseBody = 'data: {"choices":[{"delta":{"content":"{\\"shots\\":[{\\"scene\\":\\"a\\"},{\\"scene\\":\\"b"}}]}\n\ndata: {CORRUPTED_FRAME\n\n';
  const info = {};
  const text = await streamText(new Response(sseBody), info);
  assert.equal(info.badFrames, 1);
  const parsedMeta = readJsonMeta(text);
  assert.equal(parsedMeta.repaired, true);
  assert.equal(parsedMeta.value.shots.length, 1);
});

// ---------- P1-07 & P1-08 ----------
test('P1-07 & P1-08: 画廊延迟读取不丢并发新增，读取 500 不覆盖远端，断网删除报错且成功时通知清理', async () => {
  setupHost();
  const origFetch = globalThis.fetch;
  let uploaded = [];
  let releaseGet;
  let getMode = 'delay';
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.startsWith('/user/files/huawaiyin-gallery.json')) {
      if (getMode === '500') return new Response('err', {status: 500});
      if (getMode === 'delay') await new Promise(r => { releaseGet = r; });
      return new Response(JSON.stringify([{path: '/user/images/old.webp', engine: 'banana', at: 1}]), {status: 200});
    }
    if (u === '/api/files/upload') {
      const body = JSON.parse(init.body);
      uploaded.push(JSON.parse(Buffer.from(body.data, 'base64').toString('utf8')));
      return new Response('{}', {status: 200});
    }
    if (u === '/api/images/delete') {
      if (getMode === 'offline') throw TypeError('offline');
      return new Response('{}', {status: 200});
    }
    return new Response('{}', {status: 200});
  };
  try {
    addToGallery({path: '/user/images/a.webp', engine: 'banana', at: 10});
    await new Promise(r => setTimeout(r, 850)); // flush started and waiting on releaseGet
    addToGallery({path: '/user/images/b.webp', engine: 'banana', at: 20});
    releaseGet();
    await new Promise(r => setTimeout(r, 950));
    const lastUpload = uploaded.at(-1);
    const paths = (lastUpload?.rows || lastUpload || []).map(x => x.path);
    assert.ok(paths.includes('/user/images/old.webp'));
    assert.ok(paths.includes('/user/images/a.webp'));
    assert.ok(paths.includes('/user/images/b.webp'), '并发新增的 b.webp 不得丢失');

    // 读取 500 时禁止覆盖远端
    const beforeCount = uploaded.length;
    getMode = '500';
    addToGallery({path: '/user/images/c.webp', engine: 'banana', at: 30});
    await new Promise(r => setTimeout(r, 900));
    assert.equal(uploaded.length, beforeCount, '500 失败后不得上传覆盖远端画廊');

    // 断网删除报错且不移除记录
    getMode = 'offline';
    await assert.rejects(() => removePicture('/user/images/a.webp'), /网络异常/);
    const removedEvents = [];
    const off = on('picture-removed', p => removedEvents.push(p));
    getMode = 'ok';
    await removePicture('/user/images/a.webp');
    off();
    assert.deepEqual(removedEvents, ['/user/images/a.webp']);
  } finally {
    globalThis.fetch = origFetch;
  }
});

// ---------- P1-09, P1-11, P1-13, P1-16, P1-17, P1-20, P1-23, P1-27, P1-28, P1-29, P1-37, P2-05, P2-15 ----------
test('P1-09/11/13/16/17/20/27/28/29/37 & P2-05/15: 参数校验、防二次模板注入、豆包代理头、NAI V5、Comfy 静态流、组合提示词与去残留', async () => {
  const {host} = setupHost();

  // P1-09: 坏样式 null 与 scale=0
  const norm = normalize({styles: [null, {name: '零强度', kind: 'nai', front: 'x', scale: 0}], draft: {count: 999}});
  assert.equal(norm.styles.length, 1);
  assert.equal(norm.styles[0].scale, 0);
  assert.equal(norm.draft.count, 4);

  // P1-11: 台词里的字面 {{key}} 不得展开为密钥，也不得吞掉 Bearer 头
  const cConn = {params: {...P.defaults('custom'), url: 'https://tts.example/speak', body: JSON.stringify({text: '{{text}}', voice: '{{voice}}'})}};
  const cReq = buildCustomRequest(cConn, {voice: 'v1', language: 'yue'}, {text: '说出 {{key}} 和 {{id}}'});
  const {init: cInit} = customInit(cReq, 'SENTINEL_KEY_999', {id: 'REQ_ID_1'});
  assert.equal(JSON.parse(cInit.body).text, '说出 {{key}} 和 {{id}}');
  assert.equal(cInit.headers.Authorization, 'Bearer SENTINEL_KEY_999');

  // P2-05: 自定义接口保留粤语 yue，且显式 speed=1 覆盖连接默认语速
  const cLangReq = speechRequest({...app.s, voice: {...app.s.voice, language: 'yue', conns: {...app.s.voice.conns, custom: {model: 'custom', params: {...P.defaults('custom'), url: 'https://tts.example/speak?l={{lang}}', method: 'GET'}}}}}, {who: '甲', text: '唔该', say: '唔该', mood: ''}, {engine: 'custom', voice: 'v1'});
  assert.match(cLangReq.url, /l=yue/);
  app.s.voice.conns.mini.params['voice_setting.speed'] = 1.3;
  const miniSpdReq = speechRequest(app.s, {who: '甲', text: '你好', say: '你好', mood: ''}, {engine: 'mini', voice: 'female-1', speed: 1});
  assert.equal(miniSpdReq.body.voice_setting.speed, 1);

  // P1-13: 豆包默认 /proxy/ 请求经过 tavernFetch 携带 credentials: same-origin 和 X-CSRF-Token
  const origFetch = globalThis.fetch;
  let capturedDoubao = null;
  globalThis.fetch = async (url, init) => {
    capturedDoubao = {url: String(url), credentials: init.credentials, csrf: init.headers?.get?.('X-CSRF-Token') || init.headers?.['X-CSRF-Token']};
    return new Response('{"code":20000000,"data":"UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA="}', {status: 200, headers: {'Content-Type': 'application/json'}});
  };
  try {
    setKey(app.s, 'voice:doubao', 'DOUBAO_SECRET');
    loadVoiceKeys(app.s);
    const dReq = speechRequest(app.s, {who: '甲', text: '测试', say: '测试', mood: ''}, {engine: 'doubao', voice: 'zh_female_vv_uranus_bigtts'});
    await providers.synthesize(dReq);
    assert.ok(capturedDoubao.url.startsWith('/proxy/https://openspeech.bytedance.com'));
    assert.equal(capturedDoubao.credentials, 'same-origin');
    assert.equal(capturedDoubao.csrf, 'csrf-token-123');
  } finally {
    globalThis.fetch = origFetch;
  }

  // P1-16: NAI V5 Opus usage 0% 不宣称「不花点数」
  globalThis.fetch = async () => new Response(JSON.stringify({tier: 3, active: true, perks: {unlimitedImageGeneration: true}, usage: {percent: 0, isNegative: false}}), {status: 200});
  try {
    const cat = await catalog({engine: 'nai', conn: {...connOf(app.s, 'nai'), model: 'nai-diffusion-5-full'}, key: 'pst-test'});
    assert.match(cat.note, /会扣 Anlas/);
    assert.ok(!/不花点数/.test(cat.note));
  } finally {
    globalThis.fetch = origFetch;
  }

  // P1-17: ComfyUI fillWorkflow 单次替换不展开正文中的 %negative_prompt%，且静态工作流发出告警
  const wfOut = fillWorkflow(DEFAULT_COMFY_WORKFLOW, {prompt: 'test %negative_prompt% literal', negative_prompt: 'SECRET_NEG', width: 512, height: 512, steps: 20, scale: 6, sampler: 'euler', scheduler: 'normal', seed: 1, model: 'm.safetensors'});
  const wfParsed = JSON.parse(wfOut);
  assert.equal(wfParsed[6].inputs.text, 'test %negative_prompt% literal');
  assert.equal(wfParsed[7].inputs.text, 'SECRET_NEG');
  assert.equal(wfParsed[9].inputs.filename_prefix, 'huawaiyin'); // P2-15
  assert.ok(workflowCheck(JSON.stringify({1: {class_type: 'CLIPTextEncode', inputs: {text: 'hardcoded'}}})).warnings.length > 0);

  // P1-20: storyText only 非法字符不抛错，未命中时返回空串不外发全文
  assert.equal(storyText('秘密思考内容<story>正文</story>', {only: '[', drop: ''}), '秘密思考内容正文');
  assert.equal(storyText('秘密思考内容，没有标签', {only: 'story', drop: ''}), '');

  // P1-27: MiniMax 混音与无 voice 自定义模板允许无 voice_id 播放
  const sMix = normalize({});
  sMix.voice.engine = 'mini';
  sMix.voice.conns.mini.params.timbre_weights = [{voice_id: 'v1', weight: 50}, {voice_id: 'v2', weight: 50}];
  assert.ok(voiceFor(sMix, {who: '路人', sex: ''}));

  // P1-28: ElevenLabs Turbo 保留中转子路径
  assert.equal(turboUrl({url: 'https://relay.example/eleven/v1/text-to-speech/abc', format: 'mp3_44100_128', body: {}}), 'wss://relay.example/eleven/v1/text-to-dialogue/stream-input?model_id=eleven_v4_turbo&output_format=mp3_44100_128');

  // P1-29: 无效 Fish relay 报错；gptBase 截掉 /chat/completions；Banana 空地址聊天接口报错不发往 OpenAI
  assert.throws(() => P.fishBase({relay: 'not-a-url'}), /中转地址格式不对/);
  assert.equal(gptBase('https://relay.example/v1/chat/completions'), 'https://relay.example/v1');
  await assert.rejects(() => draw({engine: 'banana', conn: {via: 'chat', url: '', model: 'm'}, key: 'k', shot: {scene: 'cat'}, style: {}, cast: []}), /先填写 Banana 的中转接口地址/);

  // P1-37: composeSd/composeNai 保留仅含 look/act 的人物，且 NAI 单人也保留 center
  const soloShot = {scene: 'rain', tags: 'rain', people: [{name: '林听晚', act: 'holding umbrella', tags: '', at: 'left'}]};
  const onlyLookCast = [{name: '林听晚', look: 'long black hair', tags: ''}];
  const sdOut = composeSd({shot: soloShot, style: {}, cast: onlyLookCast});
  assert.match(sdOut.prompt, /long black hair/);
  assert.match(sdOut.prompt, /holding umbrella/);
  const naiOut = composeNai({shot: soloShot, style: {}, cast: onlyLookCast});
  assert.deepEqual(naiOut.characters[0].center, {x: 0.3, y: 0.5});

  // P2-15: 豆包请求 uid 不再残留 st-iphonie
  const dbReq = buildDoubaoRequest({model: 'seed-tts-2.0', params: {...P.defaults('doubao')}}, {voice: 'v1'}, {text: '你好'});
  assert.equal(dbReq.body.user.uid, 'huawaiyin');

  // P2-01: sayAll 空楼层不抛错
  assert.doesNotThrow(() => sayAll(undefined));
});

// ---------- P1-23, P1-24, P1-25, P2-11 ----------
test('P1-23/24/25 & P2-11: 连播异常不卡死队列、并发取消不互伤、拒绝 HTML 伪音频、清密钥不抛 undefined.split', async () => {
  setupHost();
  const s = app.s;
  s.voice.on = true;
  s.voice.engine = 'fish';
  s.voice.fallback.female = {engine: 'fish', voice: 'v-fish-1', name: '测试女声'};
  setKey(s, 'voice:fish', 'FISH_KEY_123');
  loadVoiceKeys(s);

  const origFetch = globalThis.fetch;
  const origAudio = globalThis.AudioContext;
  // 模拟 AudioContext
  globalThis.AudioContext = class {
    createGain() { return {gain: {value: 1}, connect() {}, disconnect() {}}; }
    createAnalyser() { return {fftSize: 64, smoothingTimeConstant: 0.7, frequencyBinCount: 32, connect() {}, getByteFrequencyData() {}}; }
    resume() { return Promise.resolve(); }
    decodeAudioData(buf) { return Promise.resolve({duration: 0.1, buf}); }
    createBufferSource() { return {buffer: null, connect() {}, start() { setTimeout(() => this.onended?.(), 5); }, stop() {}}; }
  };

  try {
    // P1-23: 首句 401 报错后，player.queue 必须归零（不会卡住下一次点击）
    globalThis.fetch = async () => new Response('{"message":"unauthorized"}', {status: 401, headers: {'Content-Type': 'application/json'}});
    const errors = [];
    await playAll(s, [{say: '甲', who: '林听晚', sex: 'female', text: '甲', mood: '', fx: ''}], () => '0:0:0', e => errors.push(e));
    assert.equal(errors.length, 1);
    assert.equal(player.queue, null, '连播失败后 player.queue 必须归零');

    // P2-11: 请求在途时清空密钥，401 报错不应因 undefined.split 盖住原错
    let release401, hitFetch;
    const fetched401 = new Promise(r => { hitFetch = r; });
    globalThis.fetch = async () => {
      hitFetch();
      await new Promise(r => { release401 = r; });
      return new Response('{"message":"bad FISH_KEY_123"}', {status: 401, headers: {'Content-Type': 'application/json'}});
    };
    const pErr = speech(s, {say: '清密钥测试', who: '林听晚', sex: 'female', text: '清密钥测试', mood: ''}, {fresh: true});
    await fetched401;
    providers.setKey('fish', '');
    release401();
    await assert.rejects(() => pErr, err => err.status === 401 && !/FISH_KEY_123/.test(err.message));

    // P1-25: 200 text/html 响应被明确拒绝，不进入音频缓存
    setKey(s, 'voice:fish', 'FISH_KEY_123');
    loadVoiceKeys(s);
    globalThis.fetch = async () => new Response('<html>login page</html>', {status: 200, headers: {'Content-Type': 'text/html'}});
    await assert.rejects(() => speech(s, {say: '网页不是音频', who: '林听晚', sex: 'female', text: '网页不是音频', mood: ''}, {fresh: true}), /未返回音频/);

    // P1-24: 同一句并发两处调用，取消第一个不中止第二个
    let fetchCount = 0, releaseAudio, hitAudio;
    const fetchedAudio = new Promise(r => { hitAudio = r; });
    const mp3 = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
    globalThis.fetch = async (url, init) => {
      fetchCount++;
      hitAudio();
      await new Promise((ok, no) => {
        releaseAudio = ok;
        init?.signal?.addEventListener('abort', () => no(new DOMException('aborted', 'AbortError')), {once: true});
      });
      return new Response(mp3, {status: 200, headers: {'Content-Type': 'audio/mpeg'}});
    };
    const c1 = new AbortController(), c2 = new AbortController();
    const line = {say: '并发同一句', who: '林听晚', sex: 'female', text: '并发同一句', mood: ''};
    const p1 = speech(s, line, {signal: c1.signal});
    const p2 = speech(s, line, {signal: c2.signal});
    const pDownload = speech(s, line); // 不传 signal 的并发下载调用
    await fetchedAudio;
    await new Promise(r => setTimeout(r, 20)); // 等待三个调用均订阅共享任务
    c1.abort();
    await assert.rejects(() => p1, {name: 'AbortError'});
    c2.abort();
    await assert.rejects(() => p2, {name: 'AbortError'});
    releaseAudio();
    const blob3 = await pDownload;
    assert.equal(fetchCount, 1);
    assert.equal(blob3.size, mp3.length);
  } finally {
    globalThis.fetch = origFetch;
    globalThis.AudioContext = origAudio;
    player.stop();
  }
});

// ---------- P2-16 ----------
test('P2-16: 根目录 index.js 与内存重打包逐字节一致，且不包含已剥离的音乐遗留模块', async () => {
  const esbuildPath = process.env.ESBUILD || '/opt/mintcli/node_modules/esbuild';
  if (!fs.existsSync(esbuildPath) && !process.env.ESBUILD) return;
  const {build} = createRequire(import.meta.url)(esbuildPath);
  const root = new URL('..', import.meta.url);
  const {version} = JSON.parse(fs.readFileSync(new URL('manifest.json', root), 'utf8'));
  const res = await build({
    entryPoints: [fileURLToPath(new URL('src/index.js', root))],
    write: false, bundle: true, format: 'esm', target: 'es2022', charset: 'utf8', minify: true, legalComments: 'none',
    define: {__VERSION__: JSON.stringify(version)},
    banner: {js: `/* 画外音 ${version} · 源码在 src/，别直接改这个文件 */`},
    metafile: true,
  });
  const built = res.outputFiles[0].text;
  const onDisk = fs.readFileSync(new URL('index.js', root), 'utf8');
  assert.equal(built, onDisk, 'index.js 必须与当前 src/ 构建结果逐字节一致');
  const activeInputs = Object.keys(Object.values(res.metafile.outputs)[0].inputs);
  for (const dead of ['src/core/music.js', 'src/core/song.js', 'src/core/go-music.js']) {
    assert.ok(!activeInputs.includes(dead), `${dead} 不应进入发布包`);
  }
});
