import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {anySignal, timeoutSignal} from '../src/core/signal.js';
import {checkDenied, withProxyHeaders, NO_PROXY_HERE} from '../src/core/proxy-url.js';
import {geminiRoot, catalog, draw} from '../src/engines.js';
import {TTSParameters} from '../src/core/parameters.js';
import * as P from '../src/core/parameters.js';
import {customHint} from '../src/core/custom-voice.js';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=';
const json = (o, status = 200) => new Response(JSON.stringify(o), {status, headers: {'content-type': 'application/json'}});
const PICTURE = {candidates: [{content: {parts: [{inlineData: {mimeType: 'image/png', data: PNG}}]}}]};
const DENIED = () => new Response('Endpoint authorization cancelled by user', {status: 500, headers: {'content-type': 'text/plain'}});
const KEY = 'huawaiyin.viaTavern.v1';
let store = new Map(), load = 0;
globalThis.localStorage = {getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k)};
/** 重新载入一遍 = 酒馆重启：内存里的都没了，只剩存下来的。 */
const restart = () => import('../src/tavern.js?restart=' + ++load);
/** 一个网页连不上的站点：直连一律 TypeError；经 /proxy/ 的交给 proxy。 */
function noCors(proxy, {open = false} = {}) {
  const sent = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url), method = init.method || 'GET';
    sent.push({u, method, headers: new Headers(init.headers), body: init.body});
    if (u.startsWith('/proxy/')) return proxy(decodeURIComponent(u.slice(7)), method, init);
    if (open) return open(u, method, init);
    throw TypeError('Failed to fetch');
  };
  return sent;
}
const post = (extra = {}) => ({method: 'POST', headers: {'Content-Type': 'application/json', Authorization: 'Bearer k'}, body: '{}', probe: 'https://relay.test/v1/models', ...extra});
const RELAYED = '/proxy/' + encodeURIComponent('https://relay.test/v1/images');
const posts = sent => sent.filter(x => x.method === 'POST');

test('旧系统没有 AbortSignal.any / timeout 时，停止和超时照样管用', async () => {
  const {any, timeout} = AbortSignal;
  try {
    AbortSignal.any = undefined; AbortSignal.timeout = undefined;
    const a = new AbortController(), b = new AbortController(), both = anySignal(a.signal, null, b.signal);
    assert.equal(both.aborted, false);
    b.abort(new DOMException('停', 'AbortError'));
    assert.equal(both.aborted, true); assert.equal(both.reason.message, '停');
    assert.equal(anySignal(undefined, a.signal), a.signal);
    assert.equal(anySignal(AbortSignal.abort('早就停了'), a.signal).reason, '早就停了');
    const late = timeoutSignal(5); await new Promise(r => setTimeout(r, 30));
    assert.equal(late.reason.name, 'TimeoutError');
  } finally { AbortSignal.any = any; AbortSignal.timeout = timeout; }
});

test('不让网页直连的中转：第一次出图不重发、说清楚，下一次走转发；重启后第一张就直接走转发', async () => {
  store = new Map();
  let {reach} = await restart();
  const sent = noCors((u, m) => json(m === 'GET' ? {data: []} : {ok: 1}));
  await assert.rejects(() => reach('https://relay.test/v1/images', post()), e => /已经改成经酒馆转发/.test(e.message) && /没有自动重发，再试一次就好/.test(e.message) && e.explained);
  assert.equal(posts(sent).length, 1, '出图请求只发过一次');
  assert.deepEqual(JSON.parse(store.get(KEY)), ['relay.test']);
  sent.length = 0;
  assert.equal((await reach('https://relay.test/v1/images', post())).status, 200);
  assert.deepEqual(sent.map(x => x.method + ' ' + x.u), ['POST ' + RELAYED]);
  ({reach} = await restart()); sent.length = 0;
  assert.equal((await reach('https://relay.test/v1/images', post())).status, 200);
  assert.deepEqual(sent.map(x => x.method + ' ' + x.u), ['POST ' + RELAYED]);
});

test('读取模型会重新试直连：接口后来允许直连了就不再绕酒馆；酒馆关了转发也会改回直连', async () => {
  store = new Map([[KEY, '["relay.test"]']]);
  let {reach} = await restart();
  let sent = noCors(() => json({}), {open: async () => json({data: []})});
  await reach('https://relay.test/v1/models', {headers: {Authorization: 'Bearer k'}, recheck: true});
  assert.deepEqual(sent.map(x => x.u), ['https://relay.test/v1/models']);
  assert.deepEqual(JSON.parse(store.get(KEY)), []);

  store = new Map([[KEY, '["relay.test"]']]);
  ({reach} = await restart());
  sent = noCors(() => new Response('CORS proxy is disabled. Enable it in config.yaml', {status: 404}), {open: async () => json({ok: 1})});
  assert.equal((await reach('https://relay.test/v1/images', post())).status, 200);
  assert.deepEqual(posts(sent).map(x => x.u), [RELAYED, 'https://relay.test/v1/images'], '转发没开 = 没送出去，可以直连');
  assert.deepEqual(JSON.parse(store.get(KEY)), []);
});

test('出图没回音时，按实际情况说原因，都不重发', async () => {
  const cases = [
    [() => json({data: []}), {open: async (u, m) => { if (m === 'POST') throw TypeError('x'); return json({}); }}, /连得上，但这次的回答没有收到/],
    [() => new Response('bad gateway', {status: 502}), {}, /连不上 relay\.test：请检查地址和网络/],
    [() => new Response('CORS proxy is disabled', {status: 404}), {}, /enableCorsProxy 改成 true/],
    [() => json({error: 'Unsupported endpoint: /proxy/https://relay.test'}, 404), {}, /没有转发功能（TauriTavern 要更新到 2\.5\.0/],
    [() => json({}, 401), {}, /被拒绝了（401）：请检查密钥/],
    [DENIED, {}, /选了取消/],
  ];
  for (const [proxy, more, said] of cases) {
    store = new Map(); const {reach} = await restart(), sent = noCors(proxy, more);
    await assert.rejects(() => reach('https://relay.test/v1/images', post()), said);
    assert.equal(posts(sent).length, 1, String(said)); assert.equal(store.get(KEY), undefined, String(said));
  }
  // 酒馆开了密码登录：转发带不了密钥，读模型和出图都说同一句
  const origin = globalThis.location; globalThis.location = {origin: 'http://tavern.test', hostname: 'tavern.test', protocol: 'http:'};
  try {
    store = new Map(); const {reach} = await restart();
    noCors(() => json({}, 401), {open: async u => { if (u.endsWith('/favicon.ico')) return new Response('', {status: 401}); throw TypeError('x'); }});
    await assert.rejects(() => reach('https://relay.test/v1/images', post()), /开了密码登录/);
    await assert.rejects(() => reach('https://relay.test/v1/models', {headers: {Authorization: 'Bearer k'}}), /开了密码登录/);
  } finally { globalThis.location = origin; }
  store = new Map(); const {reach} = await restart(), sent = noCors(() => json({}));
  await assert.rejects(() => reach('https://relay.test/v1/images/edits', post({body: new FormData()})), /按文件上传，酒馆的转发带不了/);
  assert.ok(!sent.some(x => x.u.startsWith('/proxy/')));
});

test('几张图同时碰壁只查一次；等着的时候点停止马上停', async () => {
  store = new Map(); const {reach} = await restart(); let open; const gate = new Promise(r => open = r);
  const sent = noCors(async () => { await gate; return json({}); });
  const stop = new AbortController(), three = [1, 2, 3].map(n => reach('https://relay.test/v1/images', post(n === 3 ? {signal: stop.signal} : {})).catch(e => e));
  await new Promise(r => setTimeout(r, 20)); stop.abort();
  assert.equal((await three[2]).name, 'AbortError'); open();
  for (const e of await Promise.all(three.slice(0, 2))) assert.match(e.message, /再试一次就好/);
  assert.equal(sent.filter(x => x.u.startsWith('/proxy/')).length, 1);
});

test('/proxy/ 开头的地址：Banana 也收；问号后面的不丢', async () => {
  assert.equal(geminiRoot('/proxy/https://relay.test/v1beta/'), '/proxy/https://relay.test');
  assert.equal(geminiRoot('https://relay.test/gemini/v1'), 'https://relay.test/gemini');
  for (const bad of ['relay.test', '/proxy/relay.test', 'ftp://x.test', '']) assert.throws(() => geminiRoot(bad), /要以 https:\/\/ 开头/);
  const conn = {via: 'gemini', url: '/proxy/https://generativelanguage.googleapis.com', model: 'gemini-nano-banana-3', size: '1K'};
  const sent = noCors((u, m) => json(m === 'GET' ? {models: [{name: 'models/gemini-nano-banana-3'}]} : PICTURE));
  assert.match((await catalog({engine: 'banana', conn, key: 'k'})).note, /连上了/);
  assert.equal(sent[0].u, '/proxy/' + encodeURIComponent('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000'));
  assert.equal(sent[0].headers.get('x-goog-api-key'), 'k');
  const {blob} = await draw({engine: 'banana', conn, key: 'k', shot: {scene: 'cat'}, style: {}, cast: [], refs: []});
  assert.ok(blob.size > 0);
  assert.equal(sent.at(-1).u, '/proxy/https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-3:generateContent');
});

test('GPT：接口连不上的原因照原样说出来', async () => {
  store = new Map();
  const sent = noCors((u, m) => json(m === 'GET' ? {data: []} : {data: [{b64_json: PNG}]}));
  const job = {engine: 'gpt', conn: {via: 'images', url: 'https://gpt-relay.test/v1', model: 'gpt-image-2'}, key: 'k', shot: {scene: 'cat'}, style: {}, cast: [], refs: []};
  await assert.rejects(() => draw(job), /gpt-relay\.test 不让网页直接访问，已经改成经酒馆转发/);
  assert.equal(posts(sent).length, 1);
  assert.ok((await draw(job)).blob.size > 0);
});

test('TauriTavern 授权窗口点了取消：说人话，不再弹第二次', async () => {
  await assert.rejects(() => checkDenied(DENIED()), e => e.denied && /点「信任并连接」/.test(e.message));
  const fine = json({error: 'x'}, 500); assert.equal(await checkDenied(fine), fine); assert.equal(await fine.text(), '{"error":"x"}');
  const send = withProxyHeaders(async () => DENIED(), () => ({}));
  await assert.rejects(() => send('/proxy/https://a.test/v1'), /选了取消/);
  await assert.rejects(() => send('/api/backends/chat-completions/generate', {method: 'POST'}), /选了取消/);
  // 酒馆自己的聊天接口：读模型回 {cancelled: true}，生成则是没人停它自己停了
  await assert.rejects(() => withProxyHeaders(async () => json({cancelled: true, data: []}), () => ({}))('/api/backends/chat-completions/status', {method: 'POST'}), /选了取消/);
  const broke = withProxyHeaders(async () => { throw new DOMException('aborted', 'AbortError'); }, () => ({}));
  await assert.rejects(() => broke('/api/backends/chat-completions/generate', {method: 'POST'}), /选了取消/);
  await assert.rejects(() => broke('/api/backends/chat-completions/generate', {method: 'POST', signal: AbortSignal.abort()}), e => e.name === 'AbortError', '自己停的还是「停止」');
  for (const engine of ['comfy', 'sdwebui']) {
    const sent = noCors(DENIED, {open: async u => { if (u.startsWith('/api/sd/')) return DENIED(); throw TypeError('x'); }});
    await assert.rejects(() => catalog({engine, conn: {url: 'http://192.168.1.9:8188'}, key: ''}), /选了取消/, engine);
    const asked = sent.filter(x => x.u.startsWith('/api/sd/') || x.u.startsWith('/proxy/'));
    assert.equal(asked.length, 1, engine + ' 只弹一次窗');
  }
});

test('提示文字：不再说 TauriTavern 没有转发', () => {
  const texts = [NO_PROXY_HERE, ...Object.values(P).filter(v => typeof v === 'string')];
  for (const t of texts.filter(t => /TauriTavern/.test(t))) assert.match(t, /2\.5\.0/, t);
  const bundle = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  for (const old of ['这类 App 酒馆现在没有', '这类手机酒馆 App 没有这个功能', 'TauriTavern 现在还没有', '例如 TauriTavern']) assert.ok(!bundle.includes(old), old);
  assert.equal(customHint(P.CUSTOM_NO_PROXY), '');
  assert.ok(TTSParameters);
});
