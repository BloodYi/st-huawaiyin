// 悬浮球点开时的小樱星之魔法阵：十二宫星环、交错十二角星、日月与星翼双徽、核心双五芒星、樱花瓣星光。纯 SVG，只动 transform 和 opacity，手机也能满帧跑。
import {h} from './kit.js';

const s = (tag, props, ...kids) => h(tag, {svg: true, ...props}, ...kids);
const ray = (r, deg) => { const a = (deg - 90) * Math.PI / 180; return [+(r * Math.cos(a)).toFixed(2), +(r * Math.sin(a)).toFixed(2)]; };
const layer = (cls, ...kids) => h('svg', {class: 'ring ' + cls, viewBox: '-200 -200 400 400', 'aria-hidden': 'true'}, ...kids);
const circle = (r, w, more = {}) => s('circle', {r, fill: 'none', stroke: 'currentColor', 'stroke-width': w, ...more});
/** 同一条线画两遍：宽而淡的当光晕，细而亮的当线。比 SVG filter 省得多。 */
const glow = (r, w, more = {}) => [circle(r, w * 4.5, {opacity: .16, ...more}), circle(r, w, more)];
const glowPath = (d, w, more = {}) => [
  s('path', {d, fill: 'none', stroke: 'currentColor', 'stroke-width': w * 4, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', opacity: .16, ...more}),
  s('path', {d, fill: 'none', stroke: 'currentColor', 'stroke-width': w, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', ...more}),
];

const polyPath = (pts) => 'M' + pts.map(p => p.join(' ')).join('L') + 'Z';
const pentagramPath = (r, rot = 0) => polyPath([0, 2, 4, 1, 3].map(i => ray(r, i * 72 + rot)));
const squarePath = (r, rot = 0) => polyPath([0, 90, 180, 270].map(a => ray(r, a + rot)));
const star5Path = (R, r, rot = 0) => polyPath(Array.from({length: 10}, (_, k) => ray(k % 2 ? r : R, k * 36 + rot)));

const SPARK4 = 'M0-10C1.3-2.6 2.6-1.3 10 0 2.6 1.3 1.3 2.6 0 10-1.3 2.6-2.6 1.3-10 0-2.6-1.3-1.3-2.6 0-10z';
const PETAL = 'M0-1.2C3.6-3 4.8-7.4 2.4-10.2L0-8.1L-2.4-10.2C-4.8-7.4-3.6-3 0-1.2Z';
/** 西方黄道十二宫矢量符号（不依赖系统字体，全平台锐利一致）。 */
const ZODIAC = [
  'M-4.6-2.2C-4.6-5.2-1-5.2 0-1.4C1-5.2 4.6-5.2 4.6-2.2M0-1.4V5',
  'M-4.4-4.8C-2.8-2 2.8-2 4.4-4.8M0-1.4A3.3 3.3 0 1 0 0 5.2A3.3 3.3 0 1 0 0-1.4',
  'M-4.6-4.4Q0-3 4.6-4.4M-4.6 4.4Q0 3 4.6 4.4M-2-3.7V3.7M2-3.7V3.7',
  'M-3.6-1.8A1.7 1.7 0 1 0-3.6 1.6A1.7 1.7 0 1 0-3.6-1.8M-3.6-1.8C-.8-4.5 3.2-3.8 4.6-1.4M3.6 1.8A1.7 1.7 0 1 0 3.6-1.6A1.7 1.7 0 1 0 3.6 1.8M3.6 1.8C.8 4.5-3.2 3.8-4.6 1.4',
  'M-3.6 2.8A1.7 1.7 0 1 0-3.6-.6A1.7 1.7 0 1 0-3.6 2.8M-2.2.8C-2.2-3.4 1-4.8 2.4-2.4C3.8 0 1.4 3.2 3.4 4.2C4.3 4.7 4.9 3.8 4.7 2.8',
  'M-4.8-3.4V3.4M-4.8-1.6C-4.8-3.8-2.4-3.8-2.4-1.4V3.4M-2.4-1.6C-2.4-3.8 0-3.8 0-1.4V3.4M0-1.6C0-3.8 2.6-3.8 2.6-1.4C2.6 1 1.4 3-.4 4.8M2 1.2C4.2 0 4.8 2 2 4.4',
  'M-4.8 3.6H4.8M-4.8 1H-2.1A2.3 2.3 0 1 1 2.1 1H4.8',
  'M-4.8-3.4V3.4M-4.8-1.6C-4.8-3.8-2.4-3.8-2.4-1.4V3.4M-2.4-1.6C-2.4-3.8 0-3.8 0-1.4V3.4M0-1.6C0-3.8 2.4-3.8 2.4-1.4V2.1C2.4 3.8 4.2 3.8 4.9 2.4M3.4 2.1L5 2.4L4.5 4',
  'M-3.8 3.8L3.8-3.8M.5-3.8H3.8V-.5M-2.4-.4L.4 2.4',
  'M-4.8-3.4L-2.4 2.8L0-3.4C.5-1 1.4 2.4 3.6 2.4A1.9 1.9 0 1 0 3.6-1.4C1.9-1.4 1.4 1 1.9 3.4C2.1 4.6 1 5.2-.2 4.8',
  'M-4.8-1.2L-2.9-2.8L-1-1.2L.9-2.8L2.8-1.2L4.7-2.8M-4.8 2.2L-2.9.6L-1 2.2L.9.6L2.8 2.2L4.7.6',
  'M-4-4.2C-1-1.8-1 1.8-4 4.2M4-4.2C1-1.8 1 1.8 4 4.2M-4.5 0H4.5',
];

const sakuraBlossom = (scale = 1, more = {}) => s('g', {transform: `scale(${scale})`, ...more},
  Array.from({length: 5}, (_, i) => s('path', {d: PETAL, fill: 'currentColor', 'fill-opacity': .24, stroke: 'currentColor', 'stroke-width': 1.05, 'stroke-linejoin': 'round', transform: `rotate(${i * 72})`})),
  s('circle', {r: 1.6, fill: 'currentColor'}));

/** 1. 最外双环 + 60 刻度 + 黄道十二宫星环 */
const zodiac = () => layer('zodiac',
  glow(195, 1.7), circle(189, .9, {opacity: .8}), glow(166, 1.5), circle(161, .8, {opacity: .65}),
  Array.from({length: 60}, (_, i) => s('line', {x1: 0, y1: -195, x2: 0, y2: i % 5 ? -191.5 : -189, stroke: 'currentColor', 'stroke-width': i % 5 ? .9 : 1.5, opacity: i % 5 ? .55 : 1, transform: `rotate(${i * 6})`})),
  Array.from({length: 12}, (_, i) => s('g', {transform: `rotate(${i * 30})`},
    s('line', {x1: 0, y1: -189, x2: 0, y2: -166, stroke: 'currentColor', 'stroke-width': 1.1, opacity: .75}),
    s('path', {d: SPARK4, fill: 'currentColor', transform: 'translate(0,-166) scale(.38)'}))),
  ZODIAC.map((d, i) => s('g', {transform: `rotate(${i * 30 + 15}) translate(0,-177.5)`},
    s('path', {d, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.35, 'stroke-linecap': 'round', 'stroke-linejoin': 'round'}))));

/** 2. 交错十二角星（三组正方旋转 30°）+ 星点饰带 */
const lattice = () => layer('lattice',
  [0, 30, 60].map(rot => glowPath(squarePath(160, rot), 1.45)),
  Array.from({length: 12}, (_, i) => { const [x, y] = ray(160, i * 30); return s('path', {d: SPARK4, fill: 'currentColor', transform: `translate(${x},${y}) scale(.45)`}); }),
  glow(136, 1.3), circle(147, .9, {'stroke-dasharray': '2 7', opacity: .75}));

/** 3. 太阳（左）、新月（右）、星翼双徽（上下） */
const sunEmblem = () => s('g', {transform: 'translate(-136,0)'},
  s('circle', {r: 22, fill: '#3a132f', stroke: 'currentColor', 'stroke-width': 1.8}),
  circle(19.5, .8, {opacity: .65}),
  Array.from({length: 8}, (_, i) => s('path', {d: 'M-1.9-10.5L0-18.8L1.9-10.5Z', fill: 'currentColor', transform: `rotate(${i * 45})`})),
  Array.from({length: 8}, (_, i) => s('path', {d: 'M0-10.5Q1.8-13.5 0-16.5', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.1, 'stroke-linecap': 'round', transform: `rotate(${i * 45 + 22.5})`})),
  s('circle', {r: 9.2, fill: 'currentColor', 'fill-opacity': .24, stroke: 'currentColor', 'stroke-width': 1.5}),
  circle(4.8, 1));

const moonEmblem = () => s('g', {transform: 'translate(136,0)'},
  s('circle', {r: 22, fill: '#3a132f', stroke: 'currentColor', 'stroke-width': 1.8}),
  circle(19.5, .8, {opacity: .65}),
  s('path', {d: 'M-7.46-10.65A13 13 0 1 1-7.46 10.65A11.2 11.2 0 1 0-7.46-10.65Z', fill: 'currentColor', 'fill-opacity': .32, stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linejoin': 'round'}),
  s('path', {d: SPARK4, fill: 'currentColor', transform: 'translate(-4.5,0) scale(.34)'}),
  s('path', {d: SPARK4, fill: 'currentColor', transform: 'translate(-8.2,-4.4) scale(.22)'}),
  s('path', {d: SPARK4, fill: 'currentColor', transform: 'translate(-7.6,4.8) scale(.2)'}));

const wingStar = (y, flip = 1) => s('g', {transform: `translate(0,${y}) scale(1,${flip})`},
  [-1, 1].map(dir => s('path', {
    d: 'M15 0C22-7 31-8 37-3C32 1 28 2 23 1.5C28 4 32 4.5 34 3.5C29 7 23 7 15 3.5Z',
    fill: 'currentColor', 'fill-opacity': .2, stroke: 'currentColor', 'stroke-width': 1.25, 'stroke-linejoin': 'round',
    transform: `scale(${dir},1)`,
  })),
  s('circle', {r: 15, fill: '#3a132f', stroke: 'currentColor', 'stroke-width': 1.6}),
  s('path', {d: star5Path(10.5, 4.3), fill: 'currentColor', 'fill-opacity': .3, stroke: 'currentColor', 'stroke-width': 1.25, 'stroke-linejoin': 'round'}));

const celestial = () => layer('celestial',
  circle(124, 1.05, {opacity: .8}),
  sunEmblem(), moonEmblem(), wingStar(-136, 1), wingStar(136, -1),
  [45, 135, 225, 315].map(deg => {
    const [x, y] = ray(136, deg);
    return s('g', {class: 'accent', transform: `translate(${x},${y})`},
      s('circle', {r: 10, fill: '#3a132f', stroke: 'currentColor', 'stroke-width': 1.2}),
      sakuraBlossom(.78));
  }));

/** 4. 小樱核心双五芒星（正五芒星 + 樱粉倒五芒星 + 内五边形星核） */
const pentagram = () => {
  const rIn = 44.69; // 117 * sin(18°) / sin(54°)，与正五芒星内交点严丝合缝
  const innerPentagon = polyPath(Array.from({length: 5}, (_, i) => ray(rIn, i * 72 + 36)));
  return layer('pentagram',
    glow(118, 2), circle(111, .95, {opacity: .75}),
    s('g', {class: 'counter'}, glowPath(pentagramPath(112, 180), 1.45)),
    s('path', {d: innerPentagon, fill: 'currentColor', 'fill-opacity': .14, stroke: 'currentColor', 'stroke-width': 1.4}),
    glowPath(pentagramPath(117, 0), 2.3),
    Array.from({length: 5}, (_, i) => {
      const [x, y] = ray(117, i * 72), [ix, iy] = ray(rIn, i * 72 + 36);
      return [
        s('circle', {cx: x, cy: y, r: 3.4, fill: 'currentColor'}),
        s('circle', {cx: ix, cy: iy, r: 2.1, fill: 'currentColor', opacity: .85}),
      ];
    }),
    glow(rIn, 1.3), circle(36, .95, {opacity: .7}),
    s('path', {d: star5Path(21, 8.6), fill: 'currentColor', 'fill-opacity': .22, stroke: 'currentColor', 'stroke-width': 1.3}));
};

/** 5. 外围飘散樱花瓣与星芒环（落在 22.5°+45°×k 的空隙里，与日月星翼和四角樱花徽错开不遮挡） */
const blossoms = () => layer('blossoms',
  Array.from({length: 8}, (_, i) => {
    const deg = i * 45 + 22.5, [x, y] = ray(150, deg);
    return i % 2
      ? s('g', {transform: `translate(${x},${y}) rotate(${deg + 35}) scale(.92)`},
          s('path', {d: PETAL, fill: 'currentColor', 'fill-opacity': .32, stroke: 'currentColor', 'stroke-width': 1.15, 'stroke-linejoin': 'round'}))
      : s('path', {d: SPARK4, fill: 'currentColor', transform: `translate(${x},${y}) scale(.68)`});
  }));

/** 悬浮球忙的时候绕着小樱转的迷你星之魔法阵。 */
export const halo = () => h('svg', {class: 'halo', viewBox: '-50 -50 100 100', 'aria-hidden': 'true'},
  circle(47, 1.6), circle(41.5, 1, {opacity: .75}),
  s('path', {d: pentagramPath(41.5, 0), fill: 'none', stroke: 'currentColor', 'stroke-width': 1.25, 'stroke-linejoin': 'round', opacity: .85}),
  Array.from({length: 10}, (_, i) => {
    const [x, y] = ray(44.2, i * 36);
    return i % 2
      ? s('circle', {cx: x, cy: y, r: 1.3, fill: 'currentColor', opacity: .85})
      : s('path', {d: SPARK4, fill: 'currentColor', transform: `translate(${x},${y}) scale(.28)`});
  }));

const OPEN = 760, END = 1320; // 多久后面板出来、整个演完
const calm = () => globalThis.matchMedia?.('(prefers-reduced-motion:reduce)').matches;
let running = null;
/** 从 at 放出小樱星之魔法阵，飞到屏幕中间，然后叫 then。点一下或按任意键就跳过。一定会叫一次 then。 */
export function cast(root, at, face, then) {
  if (running) return running();
  if (calm() || document.hidden || !Element.prototype.animate) return then();
  const size = Math.min(innerWidth * .98, innerHeight * .8, 720), dx = at.x - innerWidth / 2, dy = at.y - innerHeight / 2;
  const rings = [zodiac(), lattice(), celestial(), pentagram(), blossoms()], girl = h('img', {src: face, alt: '', draggable: 'false'}), flash = h('div', {class: 'flash'}), dim = h('div', {class: 'dim'});
  const sparks = Array.from({length: innerWidth < 760 ? 16 : 24}, (_, i) => h('svg', {class: 'spark' + (i % 2 ? ' petal' : ''), viewBox: '-12 -12 24 24', 'aria-hidden': 'true'}, s('path', {d: i % 2 ? PETAL : SPARK4, fill: 'currentColor'})));
  const wheel = h('div', {class: 'wheel', style: `width:${size}px;height:${size}px`}, flash, rings, sparks, girl), box = h('div', {class: 'magic', 'aria-hidden': 'true'}, dim, wheel);
  root.append(box);
  const play = (el, frames, o) => el.animate(frames, {duration: END, fill: 'both', easing: 'linear', ...o});
  play(dim, [{opacity: 0}, {opacity: 1, offset: .25}, {opacity: 1, offset: .58}, {opacity: 0}]);
  play(wheel, [{transform: `translate(${dx}px,${dy}px) scale(.08)`, easing: 'cubic-bezier(.2,.9,.25,1)'}, {transform: 'translate(0,0) scale(1)', offset: .44}, {transform: 'translate(0,0) scale(1.03)', offset: .58, easing: 'ease-in'}, {transform: 'translate(0,0) scale(1.5)'}]);
  rings.forEach((el, i) => {
    const turn = [120, -150, 90, -180, 140][i], from = i * .045;
    play(el, [{transform: `rotate(${-turn}deg) scale(.4)`, easing: 'cubic-bezier(.15,.85,.3,1)'}, {transform: 'rotate(0deg) scale(1)', offset: .5}, {transform: `rotate(${turn * .3}deg) scale(${i === 3 ? 1.55 : 1})`}]);
    play(el, [{opacity: 0}, {opacity: 0, offset: from}, {opacity: 1, offset: from + .14}, {opacity: 1, offset: .58}, {opacity: 0, offset: .95}, {opacity: 0}]);
  });
  play(girl, [{transform: 'translate(-50%,-50%) scale(1.5) rotate(0deg)', easing: 'cubic-bezier(.3,1.4,.5,1)'}, {transform: 'translate(-50%,-50%) scale(1) rotate(-7deg)', offset: .36, easing: 'ease-in-out'}, {transform: 'translate(-50%,-56%) scale(1.06) rotate(5deg)', offset: .5}, {transform: 'translate(-50%,-50%) scale(.9) rotate(0deg)', offset: .58}, {transform: 'translate(-50%,-50%) scale(1.5) rotate(0deg)'}]);
  play(girl, [{opacity: 1}, {opacity: 1, offset: .56}, {opacity: 0, offset: .7}, {opacity: 0}]);
  play(flash, [{opacity: 0, transform: 'scale(.2)'}, {opacity: .28, transform: 'scale(.6)', offset: .3}, {opacity: 1, transform: 'scale(1)', offset: .58}, {opacity: 0, transform: 'scale(1.6)'}]);
  sparks.forEach((el, i) => {
    const deg = i * 360 / sparks.length + Math.random() * 14, [x, y] = ray(size * (.34 + Math.random() * .26), deg), [x0, y0] = ray(size * .12, deg - 40), k = .55 + Math.random() * .95;
    play(el, [{transform: `translate(${x0}px,${y0}px) scale(0) rotate(0deg)`, opacity: 0}, {transform: `translate(${x * .8}px,${y * .8}px) scale(${k}) rotate(110deg)`, opacity: 1, offset: .5}, {transform: `translate(${x * 1.25}px,${y * 1.25}px) scale(0) rotate(240deg)`, opacity: 0}], {delay: i % 5 * 26, duration: END - 140});
  });
  // 用定时器收尾，不等动画事件：切到后台时动画会停，面板不能跟着不出来。
  let opened = false, done = false;
  const open = () => { if (opened) return; opened = true; box.style.pointerEvents = 'none'; then(); };
  const finish = () => { if (done) return; done = true; running = null; clearTimeout(t1); clearTimeout(t2); document.removeEventListener('keydown', key, true); box.remove(); open(); };
  const key = e => { if (opened || ['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return; e.preventDefault(); e.stopImmediatePropagation(); finish(); };
  const t1 = setTimeout(open, OPEN), t2 = setTimeout(finish, END);
  box.addEventListener('click', finish); document.addEventListener('keydown', key, true); running = finish;
}
