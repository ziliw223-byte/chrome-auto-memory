# DeepSeek 投喂包 · 三段式 Prompt（可整段复制）

> 用法：把「第一段」发给 DeepSeek → 拿回分镜表 → 追发「第二段」→ 追发「第三段」做约束收紧 → 导出即可直接投喂视频生成模型。
> 若你已把本目录的 `分镜脚本-120s.md` 交给模型，则只发「第二段」并附分镜表。
> §3 的 **Per-shot English Prompts** 是给视频生成模型（即梦/可灵/Vidu/Runway/Sora 等）的直投提示词，逐镜可用。

---

## 第一段 · 系统设定（Role + Project Brief）

```
你是一位服务过 SaaS 与开发工具品牌的商业广告导演兼分镜师。我要把一个"浏览器自动化记忆库"工程项目，改成一支 120 秒商业级宣传片的完整分镜脚本。

【项目背景】
一个小说分销"跑书"自动化系统，代号 chrome-auto-memory：
- 31 个 Node.js 跑手文件（13,081 行代码），覆盖 8 个投放平台：点众 / 宜阅 / 掌阅Gaia / 七猫 / 知乎 / 番茄 / 边锋 / 九州；
- 业务全链路四段：一阶段建推广链接 → 二阶段商品上库 → 四阶段存投放策略 → 五阶段视频剪辑（第三阶段曾存在，被主动砍掉）；
- 16 份 Markdown"记忆文档"沉淀每个平台的坑位、口径与历史裁决 —— 这是它最独特的地方：系统会记住；
- 统一网关派批（Bearer 鉴权），跨 4 台机器执行，28 个受管端口，A/B 双账号严格隔离；
- 批量跑书：作者只需发一行书单，批末自动生成飞书 15 列报表并推工作群，只回一句话结论；
- 一键复活：任何中断后从断点续跑，不重复建数据。

【核心卖点 = 用户体验】
它不吹"快"，它吹两件事：
1) 有记忆 —— 踩过的坑写进记忆库，系统越跑越准（记忆即复利）；
2) 有纪律 —— 三条铁律：exit 0 才算成功；异常即停禁止重试；禁止编造数据。它懂得停下来，把判断交还给人。

【第一原则：用户体验】
观众第 3 秒必须被抓住，第 30 秒必须看懂，第 60 秒必须被打动。
- 首帧就是终端敲命令 + exit 0，不要片头动画、不要 logo 前置；
- 全片旁白 ≤180 字，单句 ≤22 字，技术名词一律翻译成画面与比喻；
- 任意时刻屏幕最多两行字幕，正文不小于画幅高度 4%；
- 每 6~8 秒换一次视觉材质（终端 / 实拍 / 图形动画 / 大字卡 / 数字墙）。

【Slogan】
主：把重复交给机器，把判断留给人。
副：记忆即复利 —— 系统记得昨天踩过的坑，所以今天更快。

【基调】
冷峻工业克制风，近黑底 + 信号绿 + 冷白 + 单点警示红；大量固定机位与精准推拉，唯一手持镜头在表现"手工之痛"的第一幕。
禁止：蓝紫科技渐变、发光地球粒子、水印、"赋能/闭环/抓手"类空话、三维旋转大字、过度 HDR。

输出：Markdown 表格，列 = 镜号 / 时码 / 景别·运镜 / 画面描述 / 旁白 / 字幕·卡片 / 声音 / 素材类型。总时长严格 120 秒，误差 ±2 秒。
```

---

## 第二段 · 分镜细化（Retouch + 逐镜扩写）

```
基于 23 镜骨架逐镜扩写。骨架（时码固定，不要改动）：

序：S1 0:00-0:05 终端敲命令停在 exit 0｜S2 0:05-0:08 标签卡「8 平台 · 28 受管端口 · 4 台机器 · 1 套记忆」
痛：S3 0:08-0:16 俯拍工位 8 连跳切（20+标签/Excel/聊天窗）｜S4 0:16-0:21 时钟延时 21:00→02:00，字卡「一次手工跑书 ≈ 9 小时注意力」｜S5 0:21-0:25 敲错一个数字→红色报错弹窗
转：S6 0:25-0:29 镜头"吸入"屏幕转场｜S7 0:29-0:35 runner/ 下 31 个 .mjs 文件根系生长｜S8 0:35-0:41 记忆卡片墙，8 张平台主卡依次点亮（点众/宜阅/掌阅Gaia/七猫/知乎/番茄/边锋/九州）｜S9 0:41-0:45 大字卡「记忆即复利」
造：S10 0:45-0:52 轴测架构图，粒子流 Mac→网关:9100→三台机器｜S11 0:52-0:58 五阶段流水线，第三阶段被红线划掉丢出画面｜S12 0:58-1:02 真实浏览器自动化录屏快进，角标「真实录屏」｜S13 1:02-1:06 书单→飞书15列表格逐行填满+计数器 19/19、9/9、14/14｜S14 1:06-1:10 A/B 双光轨并行，中间发光隔离带
纪律：S15 1:10-1:18 四条铁律大字卡各 2 秒（exit 0 才算成功／异常即停，禁止重试／禁止编造数据／凭据永不入镜）｜S16 1:18-1:22 红色 exit 2 → 画面冻结 → 手从键盘抬起离开，旁白在静场中说｜S17 1:22-1:25 大字卡「自动化的可信，来自它知道自己的边界。」
规模：S18 1:25-1:33 数字墙计数器（31 跑手 / 13,081 行 / 16 记忆 / 8 平台 / 28 端口 / 4 机器 / 15 报表列 / 2 账号×2 档位）｜S19 1:33-1:39 骤黑→一行命令→进度条从 63% 续走，字卡「一键复活」｜S20 1:39-1:45 飞书群消息弹出「一句话结论 + 表格 URL」
尾：S21 1:45-1:50 夜间办公室多屏微光、无人操作、一杯热茶｜S22 1:50-1:56 落版主 Slogan｜S23 1:56-2:00 仓库卡片落版

每镜补齐四件事：
1. 运镜（推/拉/摇/移/固定/手持/延时）与转场方式，三次幕转场统一用"回车"机关；
2. 画面内文字的中英排版方案（中文思源黑体 Medium、等宽 JetBrains Mono，无描边无渐变）；
3. 旁白（该镜 ≤22 字，全片累计 ≤180 字，超字立刻删句不删画面）；
4. 一段英文视频生成提示词，格式见下方模板。

提示词模板：
[shot type] [subject action], [environment/material], [lighting], [lens: ___], [camera movement], [color palette: near-black, signal green, cold white, single red accent], cinematic, film grain, realistic texture. --no watermark, gibberish text, extra fingers, deformed hands, neon rainbow, blue-purple tech gradient
```

---

## 第三段 · 约束收紧（负面清单 + 音频）

```
最后按以下约束修订全稿：

1. 负面清单（画面上永远不出现）：任何真实凭据/账号/密码/Token；真实业务数字（FG 号、策略 ID、端口号可保留但 FG 必须打码或用示例占位）；真人正脸特写（只拍手、背影、屏幕反光）；虚构战绩（19/19、13,081 这类数字只许用我给的原值，不许编新数字）。
2. 不许吹"完全无人化、无需人工"——系统设计哲学是"异常即停问人"，必须保留人还在场的镜头（S21 有一杯热茶即为此设计）。
3. 骤静规则：1:18-1:25 BGM 整轨静音 1.5 秒，旁白"它懂得停下来"必须落在静场里，任何补音乐的方案都作废。
4. 音频规格：
   - BGM（Suno 提示词原样可用）：minimal electronic pulse, 88bpm, sparse piano notes over dark ambient pad, industrial texture, hopeful ending, no vocals
   - 旁白：中文男声，纪录片冷静腔（edge-tts zh-CN-YunjianNeural, rate +4%），全片 ≤180 字
   - 音效节拍：机械键盘击打对齐打字动画；每张大字卡落定一记低频 hit；数字墙用计数器 tick；S1 与 S22 使用同一音色首尾呼应
5. 交付两个版本：120s 主片（不加片头 logo）与 15s 竖版切片（首帧即终端、保留骤静、每屏最多一行字）。
6. 输出格式：先给最终分镜表，再给「逐镜英文提示词清单」，最后给「旁白全文（可直接录制的纯文本）」。
```

**旁白全文校对基准（唯一录制真源 = `tools/narration.txt`，共 178 字 ≤180 达标）**：

```
S03 同一条链路，每天要跑十几遍。
S05 错误，藏在最重复的那一行。
S07 我们决定，让机器记住一切。
S08 每一处坑，都写进记忆库。
S09 记忆即复利。
S10 代码在本机，执行在云端。
S12 八个平台，全 API 自动接续。
S13 一行一本书，报表自动落表推群。
S15 三条铁律，一条隐私线。
S16 它最反直觉的，是懂得停下来。
S18 一个月，长成一套系统。
S19 断了，也能从断点接着跑。
S20 跑完，只留一句话和一张表。
S21 人几乎感觉不到它，却随时能接管。   ← 可选句，删则 162 字
```

> 分镜表里的长句是"情绪稿"，**录制一律以本表/narration.txt 为准**；被删掉的信息（四步骤名、五阶段、"有记忆所以更快"）全部交给画面字幕承担，符合 U3「声音只管节奏与情绪」。

---

## §3 · Per-shot English Prompts（逐镜直投视频生成模型）

> 用法：一次投 1 条（3–10 秒短片生成），后接统一负向词。**实拍录屏镜（S1/S5/S12/S16/S19/S20）优先走真录素材，不用生成**，生成仅作缺素材时的备选。

**统一负向词（每次都要带）**：
`watermark, gibberish text, readable fake UI text, extra fingers, deformed hands, neon rainbow, blue-purple tech gradient, over-saturated HDR, 3D rotating letters`

| 镜 | 时长 | 英文提示词 |
|---|---|---|
| S1 | 5s | Extreme close-up of a dark computer screen, a single block cursor blinking twice, then monospace command line typing out one command, final line highlighting bright signal green, near-black background #0A0C10, static camera with 4% slow push-in, macro lens, cold white text glow, cinematic, subtle film grain, realistic CRT-LCD texture |
| S2 | 3s | Minimal black title card, one thin horizontal line of small white Chinese-style caption fading in word by word, ultra clean typography, flat graphic, static camera, cold white on near-black, editorial minimalism, no 3D |
| S3 | 8s | Overhead 45-degree shot of a night desk workstation, multiple monitors overflowing with browser tabs, hands switching between windows rapidly, 8 fast jump cuts with slight overexposure on each cut, handheld unstable, single warm practical lamp against cold screen light, film grain, tense mood, realistic cluttered desk |
| S4 | 5s | Time-lapse close-up of a wall clock, hands spinning from evening to early morning, cold monitor light sweeping across a desk and the lower edge of a face, shallow depth of field, 50mm lens, blue-white light on near-black room, lonely industrial mood, static camera |
| S5 | 4s | Close-up of fingers typing on a mechanical keyboard, then fast push into the screen as a red error dialog box fills the frame, red accent against near-black UI, macro lens, harsh specular light, tension, film grain |
| S6 | 4s | Zoom-into-screen transition, camera rushing forward into the pixels of a monitor with motion blur, screen content dissolving into abstract dark space, black to black transition, cinematic whoosh, heavy speed lines |
| S7 | 6s | Flat motion-graphic view, a file tree growing from a single dot into root-like branches, dozens of small code filenames lighting up one by one, thin line art on near-black, signal green highlights, precise geometric animation, editorial infographic style, static camera |
| S8 | 6s | Slow lateral tracking shot across a wall of glowing index cards in the dark, 8 cards illuminating brighter than the rest, soft green-white edge light, physical paper texture with subtle haze, library-archive atmosphere, cinematic depth, minimal graphic style |
| S9 | 4s | Full-frame black title card, large white bold Chinese-style characters slamming down with a 6% scale bounce, single signal green underline, flat typography, hard impact motion, static camera |
| S10 | 7s | Isometric technical architecture illustration, glowing data particles traveling along thin connector lines between four blocks: a laptop, a gateway node, and three server machines, cold white line art with signal green particle trails on near-black, clean infographic, subtle parallax, no 3D extrusion |
| S11 | 6s | Horizontal sliding infographic of a five-stage pipeline, five rectangular stage cards sliding past, the third card struck through by a red line and crumpled away out of frame, flat 2D line art, near-black background, single red accent, rhythmic motion |
| S12 | 4s | Screen recording style fast-forward of a browser automation flow, cursor jumping between form fields, fields filling automatically, a search hit highlighting with a thin green outline, result row appearing in a table, real UI capture look, 4x speed, cold white interface |
| S13 | 4s | Split composition, top half shows three plain list rows, bottom half a spreadsheet filling row by row with counters ticking upward, flat data-viz motion graphic, near-black + signal green, rhythmic tick animation, editorial layout |
| S14 | 4s | Top-down view of two parallel light trails running side by side with a glowing divider barrier between them, one green-white, one cold blue-white, particles flowing along both tracks without crossing, dark background, long exposure aesthetic, symmetric composition |
| S15 | 8s | Four black-and-white manifesto cards slamming down one after another, 2 seconds each, ultra bold sans-serif white type on pure black, hard impact scale animation, single low-frequency visual jolt per card, flat typography, static camera |
| S16 | 4s | Terminal screen with a red error exit code, image freezing abruptly, then cut to a hand lifting off a keyboard and leaving the frame, 1.5 second visual stillness, cold ambient light, no music feel, documentary realism, shallow depth |
| S17 | 3s | Full-frame static black card with one centered line of white text, completely still, no movement except a faint film grain, quiet and severe, flat typography |
| S18 | 8s | Grid of counter blocks filling cell by cell while big numbers roll up to final values, data wall motion graphic, near-black background, signal green and white numerals, monospace font, rhythmic ticking, editorial data visualization, slight camera drift |
| S19 | 6s | Screen abruptly cutting to black for a beat, then a single command line typing in, a progress bar resuming and advancing from 63 percent, dark UI with a single green progress fill, quick recovery motion, static screen capture look |
| S20 | 6s | Close-up of a phone screen showing a work-chat notification popping up: one short sentence conclusion and a link card, then a fast push into the message, clean flat UI, cold white text on dark app theme, one notification chime implied by motion |
| S21 | 5s | Wide crane-out of a night office, a row of monitors glowing in the dark with no one operating them, a steaming cup of tea in the foreground, extremely slow pull-back, teal-black ambience, cinematic anamorphic wide, quiet hopeful mood, film grain |
| S22 | 6s | Black screen, one line of bold white Chinese-style slogan resolving in, a small block cursor blinking once at the end of the line, then a tiny logo mark below, minimal brand end-card, static camera, cold white with a single green cursor |
| S23 | 4s | Minimal product credit card fading in: a small product name line and a square placeholder, near-black background, ultra clean flat typography, slow fade to black, editorial minimalism |
