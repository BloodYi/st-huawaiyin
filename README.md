# 画外音

给 SillyTavern / Luker 的正文配图、配音。用 Banana、GPT、NovelAI、ComfyUI 或 SD WebUI 出图，台词旁边点一下就能听。

![正文里的配图和声波](docs/chat.webp)

## 安装

酒馆里打开「扩展 → 安装扩展」，粘贴这个地址，装完刷新页面：

```text
https://github.com/BloodYi/st-huawaiyin
```

打开面板有三种办法：点页面边上的悬浮球「小樱」，她会放出小樱的魔法阵再打开面板，点一下屏幕可以跳过；点输入框左边的魔棒菜单，选「画外音」；输入 `/画外音`。

## 第一次用

1. 打开「接口」，在 Banana、GPT、NovelAI、ComfyUI、SD WebUI 里挑一个，填地址和密钥，选模型，点「用它出图」。
2. 还在「接口」里，点「提示词模型」。默认用酒馆现在连着的模型来写提示词，也可以另填一个接口，单独选模型。
3. 打开「画风」，点一张喜欢的。
4. 回到聊天，点楼层右上角的场记板按钮，选配图。插件会读这一楼，挑出值得画的画面，把图放到对应的段落旁边。

要听台词，在「接口」里填一家配音的密钥，再到「配音」里打开开关。

自动配图、自动念台词默认都是关的，打开前不会自己花钱。

## 五个出图入口

| 入口 | 填什么 | 说明 |
| --- | --- | --- |
| Banana | 地址、API Key、模型 | 三种接法：Gemini 原生（Google 官方或兼容中转）、聊天接口、生图接口 |
| GPT | 地址、API Key、模型 | OpenAI 的生图接口，或在聊天接口里出图的中转 |
| NovelAI | 密钥（`pst-` 开头），地址留空就是官方 | 支持 V4.5 和 V5，多角色分开写提示词，可填画师串；默认限制在 Opus 不花点数的尺寸和步数里；填好密钥会显示剩余点数和 V5 免费额度 |
| ComfyUI | 地址 | 由酒馆去连，所以要填酒馆那台机器能打开的地址；可导入自己的工作流 |
| SD WebUI | 地址 | 启动参数要加 `--api` |

每个入口都能存多组接口，随时切换。

![接口页](docs/link.webp)

### 提示词

写提示词的规则有两套，分开存，都能改：

- **句子**：给 Banana 和 GPT。
- **tag**：给 NovelAI、ComfyUI 和 SD WebUI。用 NovelAI 的写法，发给 ComfyUI 和 SD WebUI 时会自动换成它们的权重写法。

「角色」里记下每个人的外貌，之后的图都照着画。点「从设定里读」，可以让模型从角色卡、你的人设和世界书里一次把人读出来：先勾要读哪些（群聊会列出每个成员的卡，全局世界书默认不勾），读完给你看名单，勾了才会写进去。已经有的人只换外貌，音色和参考图不动。点开一个人，在「参考图」里可以直接「画一张」，照写好的外貌出半身像；也可以「垫图重画」，拿一张现成的图当底，换成选的画风，比如把 2D 的图改成 3D，人、姿势和构图都留着（只有 Banana 和 GPT 能垫图）。画好的直接就是参考图，不满意再点一次，前面画的还能点回去。Banana 和 GPT 除了角色参考图，也支持在「出图」页或楼层卡片「改画面」里上传最多 4 张垫图 / 图生图参考（改图底图、构图参考、画风参考、综合参考），画廊与楼层大图也可一键「拿去改图」。

![出图页](docs/draw.webp)

## 画风

Banana 和 GPT 共用 17 种，NovelAI 另有 11 种。也可以新建、复制内置的来改、导入导出。

![全部内置画风](docs/styles.webp)

### 准不准

每种画风都用同样的两个场景真实出图，一张雨夜共伞，一张庭院拔剑。再让一个不知道答案的识图模型从全部画风里认，这张是哪一种，并逐项核对画面内容。

| 用什么画 | 画风认对 | 内容对上 |
| --- | --- | --- |
| Banana（gemini-nano-banana-3） | 31 / 34 | 268 / 272 |
| GPT（通过 Codex 出图） | 15 / 17 | 135 / 136 |
| NovelAI V4.5 Full | 21 / 22 | 161 / 176 |
| NovelAI V5 Full（只抽查了 3 种） | 3 / 3 | 24 / 24 |

- 认错的几张都落在相近的画风上，比如「3D 乙游 CG」被认成「3D 国漫」，「国风水墨」被认成「水彩绘本」。
- NovelAI 少对上的 15 项都出在「铅笔素描」和「黑白漫画」：这两种会故意去掉颜色，所以「红伞」这类按颜色核对的项算不上。
- GPT 每种大多只画了一张；「2D 厚涂」和「90 年代赛璐璐」改过提示词后没有在 GPT 上复测。
- NovelAI 的水墨改了四版仍然常被认成素描，没有收录。
- ComfyUI 和 SD WebUI 的效果主要看底模，所以没有内置画风。可以自己建，也能直接用 NovelAI 的那一套。

每种画风的逐张结果在 [style-check.json](style-check.json)，面板里点画风的「⋯ → 看写法和测试结果」也能看到。

## 配音

支持 Fish Audio、MiniMax、ElevenLabs、小米 MiMo、豆包语音，也能接自己的接口。念过的句子会存在浏览器里，再点不重复花钱。

![配音页](docs/voice.webp)

怎么知道一句话是谁说的，有三种办法：

| 办法 | 多花请求吗 | 特点 |
| --- | --- | --- |
| 直接读引号 | 不花 | 整楼都用角色卡那个人的音色，语气平稳 |
| 回复后再认 | 每楼一次 | 提示词模型认出说话人和语气，还能翻译成别的语言来念 |
| 写正文时标好 | 不花 | 写正文的模型顺手在台词后面加标记，读者看不见 |

点声波播放，长按有菜单。楼层顶上的「全部播放」从头念到尾。也可以输入 `/连播`。

### 豆包语音

在「接口 → 豆包语音」填火山控制台的 API Key，选模型，再从控制台音色库复制音色 ID。旧版控制台要填 App ID，并把 Access Token 填在密钥处。

豆包的服务器不让网页直接访问，要经过一次转发，二选一：

**一、用酒馆的转发。** 在酒馆的 `config.yaml` 里把 `enableCorsProxy` 改成 `true`，重启酒馆。「接口地址」保持默认。

**二、自己搭一个中转。** 用 Cloudflare Workers 免费就能搭：

1. 新建一个 Worker，把下面的代码整个换进去，点「部署」。
2. `workers.dev` 在国内常常打不开，给 Worker 绑一个自己的域名。
3. 「接口地址」填 `https://你的域名/api/v3/tts/unidirectional`。

```js
const ORIGIN = '*';
const HOST = 'https://openspeech.bytedance.com';
const PASS = ['content-type', 'x-api-key', 'x-api-app-id', 'x-api-access-key', 'x-api-resource-id', 'x-api-request-id'];

const open = headers => {
  headers.set('Access-Control-Allow-Origin', ORIGIN);
  headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  headers.set('Access-Control-Allow-Headers', PASS.join(', '));
  return headers;
};

export default {
  async fetch(req) {
    const {pathname} = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, {status: 204, headers: open(new Headers())});
    if (req.method !== 'POST' || !pathname.startsWith('/api/v3/tts/')) return new Response('not found', {status: 404, headers: open(new Headers())});
    const headers = new Headers(PASS.filter(k => req.headers.has(k)).map(k => [k, req.headers.get(k)]));
    const res = await fetch(HOST + pathname, {method: 'POST', headers, body: req.body, duplex: 'half'});
    return new Response(res.body, {status: res.status, headers: open(new Headers(res.headers))});
  },
};
```

中转不保存密钥。只想让自己的酒馆用，就把 `ORIGIN` 改成酒馆的地址，例如 `https://st.example.com`。

## 手机

同一套界面，换成底部标签。深浅色可以跟随酒馆，也可以固定。

## 悬浮球

可以拖到屏幕两边。后台在写提示词或出图时，她身边会有一圈小魔法阵在转。「设置 → 外观」里能换成自己的图，也能关掉。手机或电脑开了「减少动态效果」时，不放魔法阵，直接打开面板。

![手机界面](docs/phone.webp)

## 从 PG 小手机搬过来

装过 [st-iphonie-pg-banana](https://github.com/BloodYi/st-iphonie-pg-banana) 的话，「角色」页右上角会多一个「从小手机导入」，能搬来角色、音色、配音接口和它的密钥，不会改动小手机。出图接口要重新填一次。两个插件可以同时装，但别让两边都自动配图或配音，不然会重复花钱。

## 数据放在哪

- **密钥**：默认只留在当前浏览器，不进导出文件。「设置 → 密钥跟着酒馆走」打开后换设备也能用，但会明文写进酒馆的 `settings.json`。
- **图片**：存在酒馆的用户图片文件夹里。
- **配图和台词记录**：跟着聊天存，不改正文。
- **发出去的内容**：只发给你填的接口。没有统计，也没有别的服务器。

## 哪些测过，哪些没有

在 SillyTavern 1.20.2 和 Luker 2.11.0-beta.1 上测过，电脑和手机尺寸都有。

- **真实接口跑过**：Banana 出图、文字模型写提示词和标台词、NovelAI 的 28 步出图请求。
- **只用模拟接口跑过**：GPT 官方 API Key、ComfyUI、SD WebUI、全部六种配音接口。请求格式照官方文档写，真实使用时如果报错，欢迎带上报错原话提 issue。

## 开发

```bash
npm install
npm test        # 单元测试
npm run build   # src/ 打包成 index.js
```

改 `src/` 之后要重新打包，酒馆加载的是根目录的 `index.js`。

## 来源和许可

- 做之前看过这些插件的思路，没有使用它们的代码和预设：[st-chatu8 智绘姬](https://github.com/damoshen123/st-chatu8)、Meow-Text-to-Image、ST-BaiBai-Image、ST-ImageProviderExtensions、SillyTavern-ComfyUI-Lora-TextToImage、st-novelai-imagegen。
- `src/vendor/fflate.js` 是 [fflate](https://github.com/101arrowz/fflate)（MIT），许可全文在 `src/vendor/fflate-license.txt`。
- 标题字体是[得意黑](https://github.com/atelier-anchor/smiley-sans)的子集（SIL OFL 1.1），许可全文在 `assets/title-license.txt`。
- 画风示例图都是测试时用 AI 生成的虚构人物。悬浮球默认形象为百变小樱（木之本樱）Q 版样式，点开时附带小樱的星之魔法阵。
