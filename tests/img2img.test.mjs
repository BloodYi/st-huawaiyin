import test from 'node:test';
import assert from 'node:assert/strict';

import {
  normalize, sanitizeExport, normalizeRefs, isSafeRefPath, isSafeAssetUrl, connOf, connSlot, setKey, MAX_SHOT_REFS,
} from '../src/settings.js';
import {composeProse, planRefs} from '../src/compose.js';
import {PROSE_STYLES} from '../src/styles.js';
import {ideaMessages} from '../src/writer.js';
import {app, isPictureDeleted, on, paint, refsOf, removePicture} from '../src/app.js';
import {draw, prepare} from '../src/engines.js';
import {gptGenerate} from '../src/core/image-engines.js';
import {appendManualShot, changeShot, jobs, paintShot, purgePictureFromChat} from '../src/story.js';
import {addEditRef} from '../src/ui/refs.js';

// 最小合法 1×1 PNG（纯字节，方便在 Node 环境中通过 imageKind 检查）
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=',
  'base64',
);

function makeLocalStorage() {
  const m = new Map();
  return {
    getItem: k => m.has(k) ? m.get(k) : null,
    setItem: (k, v) => m.set(String(k), String(v)),
    removeItem: k => m.delete(String(k)),
    clear: () => m.clear(),
  };
}

function setupHost(overrides = {}) {
  globalThis.localStorage = makeLocalStorage();
  const host = {
    chat: [],
    characters: [{name: '林听晚', avatar: 'lin.png'}],
    characterId: 0,
    name1: '旅人',
    chatId: 'chat-img2img',
    extensionSettings: {huawaiyin: normalize(overrides.settings || {})},
    getRequestHeaders: () => ({'Content-Type': 'application/json', 'X-CSRF-Token': 'csrf-123'}),
    saveSettingsDebounced: () => {},
    saveChat: async () => {},
    setExtensionPrompt: () => {},
    ...overrides,
  };
  globalThis.SillyTavern = {getContext: () => host};
  app.s = host.extensionSettings.huawaiyin;
  return host;
}

test('P1-1 & P2-8: isSafeRefPath / isSafeAssetUrl 阻断所有浏览器路径绕过；导出剥离角色内联图', () => {
  for (const ok of [
    '/user/images/huawaiyin-ref/ref-1.webp',
    '/user/images/林听晚/scene.png',
    '/user/images/my%20folder/pic.jpeg',
    '/characters/lin.png',
    '/assets/styles/film-rain.webp',
  ]) {
    assert.equal(isSafeRefPath(ok), true, `应允许合法本地图路径: ${ok}`);
    assert.equal(isSafeAssetUrl(ok, {allowExternal: false}), true);
  }

  for (const bad of [
    '',
    'https://evil.example/a.png',
    'http://127.0.0.1/a.png',
    '//cdn.example/a.png',
    'data:image/png;base64,AAAA',
    'blob:https://st.example/123',
    'javascript:alert(1)',
    '/api/settings/get',
    '/proxy/https://169.254.169.254/latest',
    '/user/images/../secrets.json',
    '/user/images/%2e%2E/%2E%2e/API/foo',
    '/./proxy/foo',
    '/\\example.invalid/a.png',
    '/user/images/a.png?x=1#test',
    '/user/images/a.svg',
    '/other.json',
    '/a\tpi/x',
    '/user/images/a.png\nX-Inject: 1',
  ]) {
    assert.equal(isSafeRefPath(bad), false, `isSafeRefPath 应拒绝: ${JSON.stringify(bad)}`);
    if (!/^(?:data:image\/|blob:)/i.test(bad)) {
      assert.equal(isSafeAssetUrl(bad, {allowExternal: false}), false, `isSafeAssetUrl 应拒绝: ${JSON.stringify(bad)}`);
    }
  }

  const out = normalizeRefs([
    null,
    {path: 'https://evil.example/x.png', role: 'edit'},
    {path: '/user/images/huawaiyin-ref/1.webp', role: 'edit', note: '  把红伞  换成黄伞  '},
    {path: '/user/images/huawaiyin-ref/1.webp', role: 'style', note: '重复路径应去重'},
    {path: '/user/images/huawaiyin-ref/2.webp', role: 'unknown-role', note: 'x'.repeat(200)},
    {path: '/user/images/huawaiyin-ref/3.webp', role: 'compose', note: ''},
    {path: '/user/images/huawaiyin-ref/4.webp', role: 'style', note: ''},
    {path: '/user/images/huawaiyin-ref/5.webp', role: 'general', note: '超出上限'},
  ]);
  assert.equal(out.length, MAX_SHOT_REFS);
  assert.deepEqual(out[0], {path: '/user/images/huawaiyin-ref/1.webp', role: 'edit', note: '把红伞 换成黄伞'});
  assert.equal(out[1].role, 'general');
  assert.equal(out[1].note.length, 120);

  // P2-8: sanitizeExport 同时清理 draft.refs 与角色内联 data:image
  const s = normalize({
    draft: {refs: [{path: '/user/images/huawaiyin-ref/a.webp', role: 'edit'}, {path: 'data:image/png;base64,AAA', role: 'style'}]},
    cast: [{name: '林听晚', ref: 'data:image/png;base64,' + TINY_PNG.toString('base64')}],
    styles: [{name: '自定义', kind: 'prose', look: 'oil', sample: 'data:image/png;base64,' + TINY_PNG.toString('base64')}],
  });
  assert.equal(s.draft.refs.length, 1);
  const {data: exported, stripped} = sanitizeExport(s);
  assert.deepEqual(exported.draft.refs, []);
  assert.equal(exported.cast[0].ref, null);
  assert.equal(exported.styles[0].sample, undefined);
  assert.ok(stripped.includes('角色内联参考图'));
});

test('P1-6 & P2-3 & P2-12: 主底图唯一、自动画幅优先 edit、编辑规则不锁死发色/文字、Chat 记录完整提示词', () => {
  const list = [
    {path: '/user/images/huawaiyin-ref/old-base.webp', role: 'edit', note: ''},
    {path: '/user/images/huawaiyin-ref/pose.webp', role: 'compose', note: ''},
  ];
  addEditRef(list, '/user/images/huawaiyin-ref/new-base.webp');
  assert.equal(list[0].path, '/user/images/huawaiyin-ref/new-base.webp');
  assert.equal(list[0].role, 'edit');
  assert.equal(list.filter(r => r.role === 'edit').length, 1, '只保留唯一主底图');
  assert.equal(list.find(r => r.path.endsWith('old-base.webp')).role, 'general');

  // 竖向 compose 在前、横向 edit 在后时，自动画幅仍优先 edit
  const p = prepare({
    engine: 'banana',
    conn: {via: 'chat', model: 'banana-chat'},
    shot: {title: '改图', aspect: 'auto', scene: 'Change hair to silver and add neon sign text', people: [{name: '林听晚', act: 'smiling'}]},
    style: PROSE_STYLES.find(x => x.id === 'none'),
    cast: [{name: '林听晚', look: 'black hair', ref: '/user/images/huawaiyin-cast/lin.webp', useRef: true}],
    refs: [
      {kind: 'cast', name: '林听晚', path: '/user/images/huawaiyin-cast/lin.webp'},
      {kind: 'ref', role: 'compose', note: '', path: '/user/images/huawaiyin-ref/pose.webp', w: 600, h: 1200},
      {kind: 'ref', role: 'edit', note: '', path: '/user/images/huawaiyin-ref/base.webp', w: 1600, h: 900},
    ],
    aspect: 'auto',
  });
  assert.equal(p.aspect, 'landscape', '自动画幅应优先 edit 而非排在前面的 compose');
  assert.match(p.prompt, /unless EDIT INSTRUCTIONS \/ SCENE explicitly requests changing them/);
  assert.match(p.prompt, /only add or modify text if explicitly requested/);
  assert.match(p.prompt, /ASPECT RATIO: 3:2\./, 'Chat 预览提示词应包含实际发送的 ASPECT RATIO 行');
});

test('composeProse & prepare: 角色参考图与通用垫图编号严格对齐，画风参考优先于预设画风', () => {
  const cast = [{name: '林听晚', aliases: [], look: 'long black hair', ref: '/user/images/huawaiyin-cast/lin.webp', useRef: true}];
  const shot = {
    title: '黄昏改图',
    aspect: 'auto',
    scene: 'Change the red umbrella to a yellow umbrella at sunset',
    people: [{name: '林听晚', act: 'holding an umbrella', at: 'center'}],
    refs: [
      {path: '/user/images/huawaiyin-ref/base.webp', role: 'edit', note: 'keep outfit'},
      {path: '/user/images/huawaiyin-ref/pose.webp', role: 'compose', note: ''},
      {path: '/user/images/huawaiyin-ref/style.webp', role: 'style', note: 'watercolor feel'},
    ],
  };
  const planned = planRefs(shot, cast);
  assert.deepEqual(planned.map(r => [r.kind, r.role || r.name]), [
    ['cast', '林听晚'],
    ['ref', 'edit'],
    ['ref', 'compose'],
    ['ref', 'style'],
  ]);

  const donghua = PROSE_STYLES.find(x => x.id === 'donghua3d');
  const noneStyle = PROSE_STYLES.find(x => x.id === 'none');

  const preview = prepare({engine: 'banana', conn: {via: 'gemini', model: 'gemini-nano-banana-3'}, shot, style: donghua, cast, aspect: 'auto'});
  assert.equal(preview.refs.length, 4);
  assert.match(preview.prompt, /ART STYLE.*image 4/);
  assert.ok(!preview.prompt.includes('Unreal Engine') && !preview.prompt.includes('3D'));
  assert.match(preview.prompt, /- Image 2 \(edit\):.*keep outfit/);
  assert.match(preview.prompt, /- Image 3 \(compose\):/);
  assert.match(preview.prompt, /- Image 4 \(style\):.*watercolor feel/);
  assert.match(preview.prompt, /EDIT INSTRUCTIONS \/ SCENE:/);
  assert.match(preview.prompt, /image 1 shows this person/);

  const editOnlyShot = {...shot, refs: [{path: '/user/images/huawaiyin-ref/base.webp', role: 'edit', note: ''}]};
  const editKeepOrig = composeProse({shot: editOnlyShot, style: noneStyle, cast, refs: planRefs(editOnlyShot, cast)});
  assert.match(editKeepOrig, /keep its original art style/);
  assert.ok(!/^ART STYLE/m.test(editKeepOrig));

  const editRestyle = composeProse({shot: editOnlyShot, style: donghua, cast, refs: planRefs(editOnlyShot, cast)});
  assert.match(editRestyle, /^ART STYLE/);
  assert.match(editRestyle, /rendered in the ART STYLE above/);
});

test('P1-8 & P1-9 & P2-6 & P2-12: 畸形 refs 报错、断网不二次 POST、needsGptReference 精准判断与三条传输验证', async () => {
  setupHost();
  const origFetch = globalThis.fetch;
  const origFileReader = globalThis.FileReader;
  globalThis.FileReader = class {
    readAsDataURL(blob) {
      blob.arrayBuffer().then(buf => {
        this.result = `data:${blob.type || 'image/png'};base64,${Buffer.from(buf).toString('base64')}`;
        this.onload?.();
      }, err => this.onerror?.(err));
    }
  };

  try {
    // P1-8: 畸形 shot.refs 全部拦截，绝不静默变纯文生图
    let fetchHits = 0;
    globalThis.fetch = async () => { fetchHits++; return new Response(TINY_PNG, {status: 200}); };
    await assert.rejects(() => refsOf({refs: [null]}, []), /参考图路径无效/);
    await assert.rejects(() => refsOf({refs: ['bad']}, []), /参考图路径无效/);
    await assert.rejects(() => refsOf({refs: {}}, []), /参考图配置格式无效/);
    await assert.rejects(() => refsOf({refs: [{path: '/api/settings/get', role: 'edit'}]}, []), /参考图路径无效/);
    assert.equal(fetchHits, 0);

    // 显式垫图 404 时，paint 必须在调用生图接口前报错中止
    const conn = connOf(app.s, 'banana');
    conn.url = 'https://gemini.test';
    conn.via = 'gemini';
    setKey(app.s, connSlot('banana', conn), 'GEMINI_KEY');
    let apiCalls = 0;
    globalThis.fetch = async url => {
      if (String(url).includes('generateContent')) { apiCalls++; return new Response('{}', {status: 200}); }
      return new Response('not found', {status: 404});
    };
    await assert.rejects(
      () => paint({shot: {title: '改图', aspect: 'auto', scene: 'make it night', refs: [{path: '/user/images/huawaiyin-ref/gone.webp', role: 'edit'}]}, engine: 'banana', style: 'none', cast: []}),
      /参考图加载失败.*已取消本次出图/,
    );
    assert.equal(apiCalls, 0);

    // P1-9: PG / Gemini / Chat 直连立即抛 TypeError 时，绝不自动通过 /proxy/ 二次 POST
    for (const cfg of [
      {engine: 'banana', conn: {via: 'gemini', url: 'https://gemini-drop.test', model: 'gemini-nano-banana-3', size: '1K'}},
      {engine: 'banana', conn: {via: 'chat', url: 'https://chat-drop.test/v1', model: 'banana-chat'}},
      {engine: 'gpt', conn: {via: 'images', url: 'https://pg-drop.test', model: 'pg:gemini-nano-banana-2.1'}},
    ]) {
      let postCount = 0;
      globalThis.fetch = async (url, init) => { if (init?.method === 'POST') postCount++; throw TypeError('Failed to fetch'); }; // 之后查原因用的 GET 不花钱，不算
      await assert.rejects(() => draw({...cfg, key: 'k', shot: {scene: 'cat'}, style: {}, cast: [], refs: []}));
      assert.equal(postCount, 1, `${cfg.engine}/${cfg.conn.via}/${cfg.conn.model} 网络异常后绝不能二次 POST`);
    }

    // P2-6: needsGptReference 否定句不误杀，明确改图指令能拦截
    let gptDirectHits = 0;
    globalThis.fetch = async () => { gptDirectHits++; return new Response(JSON.stringify({data: [{b64_json: TINY_PNG.toString('base64')}]}), {status: 200}); };
    await gptGenerate({fetch: globalThis.fetch, settings: {url: 'https://api.openai.com/v1', model: 'gpt-image-2', quality: 'auto'}, key: 'k', prompt: 'No attached image is needed, draw a sunny street.', size: '1024x1024', refs: []});
    assert.equal(gptDirectHits, 1);
    await assert.rejects(() => gptGenerate({fetch: globalThis.fetch, settings: {url: 'https://api.openai.com/v1', model: 'gpt-image-2', quality: 'auto'}, key: 'k', prompt: 'Edit image 1 to make the sky golden', size: '1024x1024', refs: []}), /缺少|没有可用的图片/);
    await assert.rejects(() => gptGenerate({fetch: globalThis.fetch, settings: {url: 'https://api.openai.com/v1', model: 'gpt-image-2', quality: 'auto'}, key: 'k', prompt: '把图1的红伞换成黄伞', size: '1024x1024', refs: []}), /缺少|没有可用的图片/);

    // 正常加载 1 张角色参考图 + 2 张通用垫图，校验 Gemini / Chat / GPT-Images 三条传输顺序及 Chat prompt 记录
    const pngA = Buffer.concat([TINY_PNG, Buffer.from('A')]);
    const pngB = Buffer.concat([TINY_PNG, Buffer.from('B')]);
    const pngC = Buffer.concat([TINY_PNG, Buffer.from('C')]);
    const cast = [{name: '林听晚', ref: '/user/images/huawaiyin-cast/lin.png', useRef: true}];
    const shot = {
      title: '多图参考',
      aspect: 'portrait',
      scene: 'Edit lighting and match style',
      people: [{name: '林听晚', act: 'smiling'}],
      refs: [
        {path: '/user/images/huawaiyin-ref/base.png', role: 'edit', note: 'keep pose'},
        {path: '/user/images/huawaiyin-ref/style.png', role: 'style', note: 'oil paint'},
      ],
    };
    globalThis.fetch = async url => {
      const u = String(url);
      if (u.endsWith('lin.png')) return new Response(pngA, {status: 200, headers: {'Content-Type': 'image/png'}});
      if (u.endsWith('base.png')) return new Response(pngB, {status: 200, headers: {'Content-Type': 'image/png'}});
      if (u.endsWith('style.png')) return new Response(pngC, {status: 200, headers: {'Content-Type': 'image/png'}});
      return new Response('', {status: 404});
    };
    const {refs} = await refsOf(shot, cast);
    assert.equal(refs.length, 3);
    assert.deepEqual(refs.map(r => r.image), [pngA.toString('base64'), pngB.toString('base64'), pngC.toString('base64')]);

    // Gemini 原生传输
    let geminiBody = null;
    globalThis.fetch = async (url, init) => {
      geminiBody = JSON.parse(init.body);
      return new Response(JSON.stringify({candidates: [{content: {parts: [{inlineData: {mimeType: 'image/png', data: TINY_PNG.toString('base64')}}]}}]}), {status: 200});
    };
    const gRes = await draw({engine: 'banana', conn: {via: 'gemini', url: 'https://gemini.test', model: 'gemini-nano-banana-3', size: '1K'}, key: 'k', shot, style: {}, cast, refs});
    assert.equal(geminiBody.contents[0].parts.length, 4);
    assert.deepEqual(geminiBody.contents[0].parts.slice(0, 3).map(p => p.inlineData.data), refs.map(r => r.image));
    assert.ok(gRes.blob instanceof Blob);

    // Chat 接口传输：验证返回 prompt 包含 ASPECT RATIO 行
    let chatBody = null;
    globalThis.fetch = async (url, init) => {
      chatBody = JSON.parse(init.body);
      return new Response(JSON.stringify({choices: [{message: {images: [{image_url: {url: 'data:image/png;base64,' + TINY_PNG.toString('base64')}}]}}]}), {status: 200});
    };
    const chatRes = await draw({engine: 'banana', conn: {via: 'chat', url: 'https://relay.test/v1', model: 'banana-chat'}, key: 'k', shot, style: {}, cast, refs});
    assert.equal(chatBody.messages[0].content[0].text, chatRes.prompt);
    assert.match(chatRes.prompt, /ASPECT RATIO: 2:3\./);

    // GPT /images/edits multipart 传输
    let gptUrl = '', gptFiles = [];
    globalThis.fetch = async (url, init) => {
      gptUrl = String(url);
      gptFiles = init.body.getAll('image[]');
      return new Response(JSON.stringify({data: [{b64_json: TINY_PNG.toString('base64')}]}), {status: 200});
    };
    await draw({engine: 'gpt', conn: {via: 'images', url: 'https://api.openai.com/v1', model: 'gpt-image-2', quality: 'auto'}, key: 'k', shot, style: {}, cast, refs});
    assert.equal(gptUrl, 'https://api.openai.com/v1/images/edits');
    assert.deepEqual(gptFiles.map(f => f.name), ['reference-1.png', 'reference-2.png', 'reference-3.png']);
  } finally {
    globalThis.fetch = origFetch;
    globalThis.FileReader = origFileReader;
  }
});

test('P1-3, P1-4, P1-7: 删除图片先清草稿再通知 UI；存图失败后修改底图重画绝不复用旧图', async () => {
  const host = setupHost();
  const origFetch = globalThis.fetch;
  const origFileReader = globalThis.FileReader;
  globalThis.FileReader = class {
    readAsDataURL(blob) {
      blob.arrayBuffer().then(buf => {
        this.result = `data:${blob.type || 'image/png'};base64,${Buffer.from(buf).toString('base64')}`;
        this.onload?.();
      }, err => this.onerror?.(err));
    }
  };

  try {
    // P1-3: 监听器触发时 app.s.draft.refs 已被清理
    const refPath = '/user/images/huawaiyin-ref/del-me.webp';
    app.s.draft.refs = [{path: refPath, role: 'edit', note: ''}];
    let refsLenInsideListener = -1;
    const off = on('picture-removed', () => { refsLenInsideListener = app.s.draft.refs.length; });
    globalThis.fetch = async () => new Response('{}', {status: 200});
    await removePicture(refPath);
    off();
    assert.equal(refsLenInsideListener, 0, 'picture-removed 回调执行时草稿垫图必须已清空');
    assert.equal(isPictureDeleted(refPath), true);

    // P1-4: appendManualShot 过滤已删除的参考图
    host.chat.push({name: '林听晚', is_user: false, mes: '正文', swipe_id: 0, swipe_info: [{extra: {}}], extra: {}});
    await appendManualShot(
      {title: '手工图', aspect: 'portrait', scene: 'rain', refs: [{path: refPath, role: 'edit'}]},
      {path: '/user/images/huawaiyin/out.webp', engine: 'banana', style: 'none'},
    );
    assert.equal(host.chat[0].extra.huawaiyin.shots[0].refs, undefined, '已删除的图片不得被重新写进聊天');

    // P1-7: 存图失败后修改底图与场景再重画，必须发新请求而不复用旧 premade
    const conn = connOf(app.s, 'banana');
    conn.url = 'https://gemini-retry.test';
    conn.via = 'gemini';
    setKey(app.s, connSlot('banana', conn), 'GEMINI_KEY');
    const shotObj = {id: 'shot-p17', title: '图', aspect: 'portrait', scene: 'first scene', engine: 'banana', style: 'none', refs: [{path: '/user/images/huawaiyin-ref/v1.png', role: 'edit', note: ''}], pics: [], sel: 0};
    host.chat[0].extra.huawaiyin.shots = [shotObj];
    host.chat[0].swipe_info[0].extra.huawaiyin = structuredClone(host.chat[0].extra.huawaiyin);

    let genCalls = 0, uploadShouldFail = true;
    globalThis.fetch = async url => {
      const u = String(url);
      if (u.startsWith('/user/images/')) return new Response(TINY_PNG, {status: 200, headers: {'Content-Type': 'image/png'}});
      if (u.includes('generateContent')) {
        genCalls++;
        return new Response(JSON.stringify({candidates: [{content: {parts: [{inlineData: {mimeType: 'image/png', data: TINY_PNG.toString('base64')}}]}}]}), {status: 200});
      }
      if (u === '/api/images/upload') {
        if (uploadShouldFail) return new Response('disk full', {status: 500});
        return new Response(JSON.stringify({path: `/user/images/huawaiyin/saved-${genCalls}.png`}), {status: 200});
      }
      return new Response('{}', {status: 200});
    };
    await assert.rejects(() => paintShot(host.chat[0], 'shot-p17', {engine: 'banana', style: 'none'}), /存不进酒馆/);
    assert.equal(genCalls, 1);
    assert.ok(jobs.get('shot-p17')?.made, '存图失败时应暂存 premade 供「重试存图」使用');
    assert.equal(jobs.get('shot-p17').made.refCount, 1, 'premade 应保留 refCount');

    // 修改场景与底图 -> changeShot 清除旧 premade，再次 paintShot 必须发第 2 次生图请求
    uploadShouldFail = false;
    changeShot(host.chat[0], 'shot-p17', {scene: 'second edited scene', refs: [{path: '/user/images/huawaiyin-ref/v2.png', role: 'edit', note: ''}]});
    assert.equal(jobs.get('shot-p17')?.made, undefined);
    const pic = await paintShot(host.chat[0], 'shot-p17', {engine: 'banana', style: 'none'});
    assert.equal(genCalls, 2, '修改后重画必须重新生成，绝不复用旧图');
    assert.match(pic.prompt, /second edited scene/);
    assert.equal(pic.refCount, 1);
  } finally {
    globalThis.fetch = origFetch;
    globalThis.FileReader = origFileReader;
  }
});

test('P2-1 & P2-2: ideaMessages 不输出易冲突的参考图序号，要求保留显式选中的角色', () => {
  const [sys, usr] = ideaMessages({
    idea: '把红伞换成黄伞',
    requiredCast: [{name: '林听晚'}],
    refs: [
      {path: '/user/images/huawaiyin-ref/1.webp', role: 'edit', note: '保留人物和衣服'},
      {path: '/user/images/huawaiyin-ref/2.webp', role: 'style', note: ''},
    ],
  });
  assert.match(sys.content, /不要在 scene 或 act 里手写 "image 1"/);
  assert.match(sys.content, /明确指定出场角色（林听晚）/);
  assert.match(usr.content, /【想画的画面】\n把红伞换成黄伞/);
  assert.match(usr.content, /- 改图底图（说明：保留人物和衣服）/);
  assert.match(usr.content, /- 画风参考/);
  assert.ok(!/1\. 改图底图/.test(usr.content), '不应把可漂移的数字序号传给提示词模型');
});

test('purgePictureFromChat: 清理已删图片时同步清除 shot.pics 与 shot.refs', () => {
  const host = setupHost();
  const refPath = '/user/images/huawaiyin-ref/base-clean.webp';
  const picPath = '/user/images/huawaiyin/out-clean.webp';
  const shot = {id: 's1', pics: [{path: picPath}], sel: 0, refs: [{path: refPath, role: 'edit', note: ''}]};
  host.chat.push({
    name: '林听晚',
    is_user: false,
    mes: '雨夜故事',
    swipe_id: 0,
    swipe_info: [{extra: {huawaiyin: {swipe: 0, shots: [structuredClone(shot)]}}}],
    extra: {huawaiyin: {swipe: 0, shots: [structuredClone(shot)]}},
  });
  purgePictureFromChat(refPath);
  assert.equal(host.chat[0].extra.huawaiyin.shots[0].refs.length, 0);
  assert.equal(host.chat[0].swipe_info[0].extra.huawaiyin.shots[0].refs.length, 0);
  purgePictureFromChat(picPath);
  assert.equal(host.chat[0].extra.huawaiyin.shots[0].pics.length, 0);
});
