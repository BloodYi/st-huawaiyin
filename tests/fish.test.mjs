import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults, normalize, setKey} from '../src/settings.js';
import {loadVoiceKeys, providers, speech, speechRequest} from '../src/voice.js';
import {TTSParameters as P, setFishCompat} from '../src/core/parameters.js';

const store = new Map();
globalThis.localStorage = {getItem: k => store.get(k) ?? null, setItem: (k, v) => { store.set(k, String(v)); }, removeItem: k => { store.delete(k); }};
globalThis.SillyTavern = {getContext: () => ({getRequestHeaders: () => ({})})};
const SPEAK = 'https://api.fish.audio/compat/v1/audio/speech', LIST = 'https://api.fish.audio/compat/v1/models';
const host = model => {
  const s = normalize({...defaults(), scope: 'fish-' + model}); s.voice.conns.fish.model = model; s.voice.fallback.female = {engine: 'fish', voice: 'v1', name: '女声'};
  setKey(s, 'voice:fish', 'FK'); loadVoiceKeys(s); return s;
};
const line = text => ({who: '林听晚', sex: 'female', text, say: text, mood: ''});
const mp3 = () => new Response(new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0]), {headers: {'Content-Type': 'audio/mpeg'}});
/** 换掉 fetch，记下问过哪些地址。 */
const net = async (answer, run) => {
  const keep = globalThis.fetch, asked = []; providers.catalogRead = null;
  globalThis.fetch = async (url, init) => { asked.push(String(url)); return answer(String(url), init); };
  try { await run(asked); } finally { globalThis.fetch = keep; providers.catalogRead = null; }
};

test('Fish：能选的每个模型都直连，不借酒馆转发，也不用先读名单', async () => {
  for (const model of P.catalogs.fish.models) {
    const s = host(model), r = speechRequest(s, line('你好'), {engine: 'fish', voice: 'v1'});
    assert.equal(r.url, SPEAK, model); assert.ok(!r.viaTavern, model); assert.equal(r.body.model, 'fish-audio/' + model);
    await net(() => mp3(), async asked => { await speech(s, line('你好')); assert.deepEqual(asked, [SPEAK], model); });
  }
});
test('Fish：名单里没有的模型先读官方名单，读到能直连就直连', async () => {
  const s = host('s9-pro');
  await net(url => url === LIST ? Response.json({data: [...P.catalogs.fish.models, 's9-pro'].map(id => ({id: 'fish-audio/' + id}))}) : mp3(), async asked => {
    await speech(s, line('甲')); await speech(s, line('乙')); assert.deepEqual(asked, [LIST, SPEAK, SPEAK]);
  });
  setFishCompat(P.catalogs.fish.models);
});
test('Fish：名单读不到就照旧借酒馆转发，转发关着会说清楚', async () => {
  const s = host('s9-pro'), proxy = '/proxy/' + encodeURIComponent('https://api.fish.audio/v1/tts');
  await net(url => { if (url === LIST) throw TypeError('offline'); return url === proxy ? new Response('CORS proxy is disabled. Enable it in config.yaml', {status: 404}) : mp3(); }, async asked => {
    await assert.rejects(speech(s, line('甲')), /enableCorsProxy/); assert.deepEqual(asked, [LIST, proxy]);
  });
});
test('Fish：读名单时点了停止，就不再发出要花钱的请求', async () => {
  const s = host('s9-pro'), stop = new AbortController();
  await net(url => { stop.abort(); return url === LIST ? Response.json({data: [{id: 'fish-audio/s9-pro'}]}) : mp3(); }, async asked => {
    await assert.rejects(speech(s, line('丙'), {signal: stop.signal}), {name: 'AbortError'}); assert.deepEqual(asked, [LIST]);
  });
  setFishCompat(P.catalogs.fish.models);
});
