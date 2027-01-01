// 把 src 打成一个 index.js：酒馆只认仓库根目录的文件，合成一个也不会新旧混着加载。
import fs from 'node:fs';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const {build} = createRequire(import.meta.url)(process.env.ESBUILD || 'esbuild');
const root = new URL('..', import.meta.url), {version} = JSON.parse(fs.readFileSync(new URL('manifest.json', root)));
const r = await build({entryPoints: [fileURLToPath(new URL('src/index.js', root))], outfile: fileURLToPath(new URL('index.js', root)), bundle: true, format: 'esm', target: 'es2022', charset: 'utf8', minify: true, legalComments: 'none', define: {__VERSION__: JSON.stringify(version)}, banner: {js: `/* 画外音 ${version} · 源码在 src/，别直接改这个文件 */`}, metafile: true});
console.log((fs.statSync(new URL('index.js', root)).size / 1024).toFixed(0) + ' KB', r.warnings.length, '个警告');
