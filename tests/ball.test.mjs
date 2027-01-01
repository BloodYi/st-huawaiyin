import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {defaults, normalize} from '../src/settings.js';

test('悬浮球的图：只认酒馆里自己的图片，别的都退回小樱', () => {
  const pic = v => normalize({...defaults(), look: {theme: 'auto', ball: true, at: null, pic: v}}).look.pic;
  assert.equal(pic('/user/images/huawaiyin-ball/ball-1.webp'), '/user/images/huawaiyin-ball/ball-1.webp');
  for (const bad of ['https://example.com/a.png', '/api/x.png', '/user/images/../../a.png', '//evil/a.png', 3, null, undefined]) assert.equal(pic(bad), '');
});
test('旧设置没有 pic 也能用，深浅和位置不动', () => {
  const s = normalize({...defaults(), look: {theme: 'dark', ball: false, at: {x: 0, y: .3}}});
  assert.deepEqual(s.look, {theme: 'dark', ball: false, at: {x: 0, y: .3}, pic: ''});
});
test('两张悬浮球图都在包里，360×360 带透明通道且不大', () => {
  for (const f of ['ball.webp', 'ball-cast.webp']) {
    const buf = fs.readFileSync(new URL('../assets/' + f, import.meta.url));
    assert.ok(buf.length < 40000, f);
    assert.equal(buf.subarray(0, 4).toString('ascii'), 'RIFF', f);
    assert.equal(buf.subarray(8, 12).toString('ascii'), 'WEBP', f);
    assert.equal(buf.subarray(12, 16).toString('ascii'), 'VP8X', f);
    assert.ok((buf[20] & 0x10) !== 0, `${f} should have alpha`);
    const w = 1 + buf[24] + (buf[25] << 8) + (buf[26] << 16);
    const h = 1 + buf[27] + (buf[28] << 8) + (buf[29] << 16);
    assert.deepEqual([w, h], [360, 360], f);
  }
});
test('小樱星之魔法阵模块包含十二宫、交错十二角星、日月与双五芒星结构', () => {
  const src = fs.readFileSync(new URL('../src/ui/magic.js', import.meta.url), 'utf8');
  for (const token of ['ZODIAC', 'pentagramPath', 'sunEmblem', 'moonEmblem', 'wingStar', 'sakuraBlossom', 'export const halo', 'export function cast']) {
    assert.ok(src.includes(token), `magic.js missing ${token}`);
  }
});
