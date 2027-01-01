import test from 'node:test';
import assert from 'node:assert/strict';
import {castShot} from '../src/compose.js';
import {prepare} from '../src/engines.js';
import {PROSE_STYLES, TAG_STYLES} from '../src/styles.js';

const c = {id: 'a', name: '沈砚', aliases: [], sex: 'male', look: 'a tall man with long black hair', tags: '1boy, long hair, black hair', negative: 'beard', ref: null, useRef: false, voice: null, cards: []};
const d3 = PROSE_STYLES.find(x => x.id === 'donghua3d'), edit = {kind: 'ref', role: 'edit', note: '', path: '', image: 'x', type: 'image/jpeg', w: 1200, h: 800};
test('角色参考图：照外貌画，句子引擎带上外貌、性别和补充', () => {
  const shot = castShot(c, {note: '穿白衬衫，全身'}), p = prepare({engine: 'banana', conn: {}, shot, style: d3, cast: [c], refs: []});
  assert.equal(p.aspect, 'portrait'); assert.match(p.prompt, /one male character/); assert.match(p.prompt, /a tall man with long black hair/); assert.match(p.prompt, /穿白衬衫，全身/); assert.match(p.prompt, /exactly 1 person/); assert.doesNotMatch(p.prompt, /REFERENCE IMAGES/);
});
test('角色参考图：照外貌画，tag 引擎带上外貌 tag 和负面', () => {
  const style = TAG_STYLES[0], conn = {portrait: [832, 1216]};
  const p = prepare({engine: 'nai', conn, shot: castShot(c), style, cast: [c]}); assert.match(p.prompt, /solo, upper body/); assert.equal(p.characters.length, 1); assert.match(p.characters[0].prompt, /1boy, long hair/); assert.equal(p.characters[0].negative, 'beard');
  const s = prepare({engine: 'sdwebui', conn, shot: castShot(c, {note: 'white coat'}), style, cast: [c]}); assert.match(s.prompt, /white coat/); assert.match(s.prompt, /black hair/); assert.doesNotMatch(s.prompt, /\bshirt\b/);
});
test('角色参考图：垫图重画照底图的画幅和人，不掺文字外貌', () => {
  const p = prepare({engine: 'gpt', conn: {}, shot: castShot(c, {base: true, note: '换成白衬衫'}), style: d3, cast: [c], refs: [edit]});
  assert.equal(p.aspect, 'landscape'); assert.match(p.prompt, /3D donghua/); assert.match(p.prompt, /Image 1 \(edit\)/); assert.match(p.prompt, /same person/); assert.match(p.prompt, /换成白衬衫/); assert.doesNotMatch(p.prompt, /a tall man with long black hair/);
});
test('角色参考图：没选画风时只改写明的地方', () => {
  const p = prepare({engine: 'banana', conn: {}, shot: castShot(c, {base: true, note: '换成白衬衫', styled: false}), style: PROSE_STYLES.find(x => x.id === 'none'), cast: [c], refs: [edit]});
  assert.match(p.prompt, /Change only this in image 1/); assert.match(p.prompt, /keep its original art style/); assert.doesNotMatch(p.prompt, /ART STYLE/);
});
