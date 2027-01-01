import test from 'node:test';
import assert from 'node:assert/strict';
import {readSubscription} from '../src/core/novelai.js';
import {quotaLines} from '../src/ui/quota.js';
import {naiQuota} from '../src/engines.js';

const real = {tier: 3, active: true, expiresAt: 1798897017, usage: {percent: 12.5, isNegative: false, timeUntilNextPercent: 0}, trainingStepsLeft: {fixedTrainingStepsLeft: 497, purchasedTrainingSteps: 1200}, perks: {unlimitedImageGeneration: true}};
test('额度：档位、到期日、点数（赠送加购买）、V5 免费额度', () => {
  const rows = quotaLines(readSubscription(real)); assert.deepEqual(rows.map(r => r.slice(0, 2)), [['订阅', 'Opus'], ['点数 Anlas', '1,697'], ['V5 免费额度', '13%']]);
  assert.match(rows[0][2], /^到 20\d\d/); assert.ok(rows.every(r => !r[3]));
});
test('额度：V5 用完、加购过、订阅到期、没订阅都说清楚', () => {
  const v5 = usage => quotaLines(readSubscription({...real, usage})).at(-1);
  assert.deepEqual(v5({percent: 1}).slice(2), ['用完了，V5 出图会扣点数', true]); assert.equal(v5({percent: 40, isNegative: true})[3], true);
  assert.deepEqual(v5({percent: 0, purchasedPercent: 20}).slice(1), ['0% + 加购 20%', '', false]);
  assert.deepEqual(quotaLines(readSubscription({tier: 3, active: false, trainingStepsLeft: {}})), [['订阅', 'Opus', '已经到期', true], ['点数 Anlas', '0', '', false]]);
  assert.deepEqual(quotaLines(readSubscription({tier: 0, active: false}))[0], ['订阅', '未订阅', '', true]);
});
test('额度：中转不提供查询给 null；密钥不对照样报错', async () => {
  globalThis.SillyTavern = {getContext: () => ({getRequestHeaders: () => ({})})}; const keep = globalThis.fetch, conn = {url: 'https://relay.example'};
  try {
    globalThis.fetch = async () => new Response('no', {status: 404}); assert.equal(await naiQuota({conn, key: 'k'}), null);
    globalThis.fetch = async () => new Response('{"message":"bad"}', {status: 401}); await assert.rejects(naiQuota({conn, key: 'k'}), e => e.status === 401 || /密钥/.test(e.message));
    globalThis.fetch = async () => Response.json(real); assert.equal((await naiQuota({conn, key: 'k'})).anlas, 1697);
  } finally { globalThis.fetch = keep; }
});
