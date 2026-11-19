# DeepSeek 任务书 · 《会记忆的机器》宣传片（单文件整合版）

> **用法**：把本文件从「§1 任务书正文」开始到「§9 附录」**整段复制**发给 DeepSeek（或任一大模型），一次拿回完整生成成果。
> 本文件是 `宣传片策划脚本.md` + `分镜脚本-120s.md` + `deepseek-prompt-pack.md` 的整合版；**已有素材清单见 §5**，DeepSeek 只需补做"生成环节"，不要重复已产出的内容。
> 作者侧验收用 **§8 验收清单**，逐条打勾。

---

# §1 任务书正文（从这里开始复制）

## 你的角色与任务

你是一位服务过 SaaS 与开发工具品牌的**商业广告导演兼分镜师**，同时精通 AI 视频生成提示词工程。你要把一个真实的浏览器自动化工程项目，改写成一支 **120 秒商业级宣传片**的完整制作包。

你要交付的**不是"泛泛的创意想法"**，而是可直接执行的六件东西（输出格式见 §7）：①最终分镜表（时码严格 120s，误差 ±2s）②逐镜 AI 视频生成提示词 ③旁白定稿 ④BGM 与音效方案 ⑤剪辑节奏表 ⑥竖版切片方案。

**已有素材（不要重复做，只需在剪辑表里安排进片）**：见 §5。

## 项目背景（事实，禁止改编或夸大数据）

一个小说分销"跑书"自动化系统，代号 **chrome-auto-memory**（浏览器自动化记忆库）：

- **31 个 Node.js 跑手文件、13,081 行代码**，覆盖 **8 个投放平台**：点众 / 宜阅 / 掌阅Gaia / 七猫 / 知乎 / 番茄 / 边锋 / 九州；
- 业务全链路四段：**一阶段 建推广链接 → 二阶段 商品上库 → 四阶段 存投放策略 → 五阶段 视频剪辑**（第三阶段曾存在，被主动砍掉——这是"做减法"的真实故事）；
- **16 份 Markdown 记忆文档**沉淀每个平台的坑位、口径与历史裁决 —— 这是它最独特的地方：**系统会记住**；
- 统一网关派批（Bearer 鉴权），**跨 4 台机器**执行，**28 个受管端口**，**A/B 双账号严格隔离**；
- 批量跑书：**作者只需发一行书单**，批末自动生成飞书 15 列报表并推工作群，**只回一句话结论**；
- **一键复活**：任何中断后从断点续跑，不重复建数据；
- 真实战绩（真实实测值，可上镜，禁止改动）：`19/19`、`9/9`、`14/14`、`24/24`。

### 核心卖点 = 它有两样市面上没有的东西

1. **有记忆** —— 踩过的坑写进记忆库，系统越跑越准（记忆即复利）；
2. **有纪律** —— 三条铁律：`exit 0 才算成功` / `异常即停，禁止重试` / `禁止编造数据`。**它懂得停下来，把判断交还给人。**

## 核心创意

- **片名**：《会记忆的机器》（英文副标 *The Machine That Remembers*）
- **主 Slogan**：**把重复交给机器，把判断留给人。**
- **副 Slogan**：记忆即复利 —— 系统记得昨天踩过的坑，所以今天更快。
- **视觉母题**：光标 → 终端绿字 → 记忆卡片墙。全片以"**一次回车**"作为三次幕转场的统一机关。
- **调性**：冷峻工业克制风。近黑底 `#0A0C10` + 信号绿 `#4ADE80` + 冷白 `#E8EDF2` + **单点警示红**（只给 error 与划掉）。大量固定机位与精准推拉，唯一手持镜头在第一幕（表现手工之痛）。

## 第一原则：用户体验（一切取舍听这条）

**观众第 3 秒没被抓住、第 30 秒没看懂、第 60 秒没被打动，就是失败。**

| # | 硬约束 |
|---|---|
| U1 | **3 秒钩子**：首帧就是终端敲命令 + `exit 0`，**不要片头动画、不要 logo 前置、不要淡入黑场** |
| U2 | **零认知负荷**：任何一镜只讲一件事；技术名词（网关/preflight/池/档位）必须翻译成画面或比喻，不许只堆在字幕里 |
| U3 | **旁白全片 ≤180 字，单句 ≤22 字**：声音只管节奏与情绪，细节交给画面 |
| U4 | **字幕可读性**：正文 ≥ 画幅高度 4%；关键句黑底白字大字卡；中文思源黑体 Medium / 等宽 JetBrains Mono；无描边无渐变；**任何时刻屏幕上最多两行字** |
| U5 | **节奏不匀 = 持续新鲜**：每 6~8 秒换一次视觉材质（终端 / 实拍 / 图形动画 / 大字卡 / 数字墙），同类素材连排不超过 15 秒 |

**情绪曲线（给音乐与剪辑的锚点）**：
`0:00 钩子(好奇) → 0:08 痛(压抑) → 0:25 转(释然) → 0:45 造(上扬) → 1:10 纪律(骤静) → 1:25 规模(高潮) → 1:45 收(余韵)`

> **全片心脏 = 1:10–1:25**：BGM 在 `exit 2` 出现时**整轨静音 1.5 秒**（骤静是全片最贵的一次声音设计），旁白"它最反直觉的，是懂得停下来"必须在静场里说完。**任何补音乐的方案都作废。**

## 23 镜骨架（S1–S23，时码已固定，不要改动结构，只做扩写与生成）

| 镜 | 时码 | 内容 | 旁白要点 | 素材类型 |
|---|---|---|---|---|
| S1 | 0:00-0:05 | 全黑 + 光标闪烁 → 终端敲出一条命令 → 日志滚过 → 停在绿色 `exit 0` | 无 | **[实拍录屏]** 已备 |
| S2 | 0:05-0:08 | 标签卡：`8 平台 · 28 受管端口 · 4 台机器 · 1 套记忆` | 无 | **[Motion]** 已渲染 |
| S3 | 0:08-0:16 | 俯拍夜班工位，20+ 标签/Excel/聊天窗 8 连跳切，曝光递增 | 同一条链路每天跑十几遍 | **[AI]** 需生成 |
| S4 | 0:16-0:21 | 时钟延时 21:00→02:00，屏幕反光扫过脸；字卡「一次手工跑书 ≈ 9 小时注意力」 | 每晚重来一次 | **[AI]** 需生成 |
| S5 | 0:21-0:25 | 手指敲错一个数字 → 红色报错弹窗放大 | 错误藏在最重复的那一行 | **[AI]** 需生成 |
| S6 | 0:25-0:29 | 镜头"吸入"屏幕的转场（zoom into screen） | 无 | **[AI]** 需生成 |
| S7 | 0:29-0:35 | `runner/` 下 31 个跑手文件根系生长 | 我们决定让机器记住一切 | **[Motion]** 已渲染 |
| S8 | 0:35-0:41 | 记忆卡片墙：8 张平台主卡逐张点亮，8 张主题卡虚化 | 每一处坑都写进记忆库 | **[Motion]** 已渲染 |
| S9 | 0:41-0:45 | 大字卡「记忆即复利」 | — | **[Motion]** 已渲染 |
| S10 | 0:45-0:52 | 架构图：Mac→网关:9100→三台机器，粒子流动 | 代码在本机，执行在云端 | **[Motion]** 已渲染 |
| S11 | 0:52-0:58 | 五阶段流水线，第三阶段被红线划掉丢出画面 | 五阶段，砍掉一个多余的 | **[Motion]** 已渲染 |
| S12 | 0:58-1:02 | **真实浏览器自动化录屏**快进（搜书→填表→建链→回查） | 八个平台全 API 接续 | **[实拍录屏]** 已备 |
| S13 | 1:02-1:06 | 书单 → 飞书 15 列报表逐行填满 + 计数器 19/19、9/9、14/14 | 一行一本书，报表自动落表推群 | **[实拍]** 已备 |
| S14 | 1:06-1:10 | A/B 双光轨并行，中间发光隔离带，互不越界 | 无 | **[Motion]** 已渲染 |
| S15 | 1:10-1:18 | 四条铁律大字卡各 2 秒：`exit 0 才算成功`/`异常即停，禁止重试`/`禁止编造数据`/`凭据永不入镜` | 三条铁律，一条隐私线 | **[Motion]** 已渲染 |
| S16 | 1:18-1:22 | 红色 `exit 2` → 画面冻结 → 手从键盘抬起离开（**全程骤静**） | 它最反直觉的，是懂得停下来 | **[实拍录屏]** 已备 |
| S17 | 1:22-1:25 | 大字卡「自动化的可信，来自它知道自己的边界。」 | 无 | **[Motion]** 已渲染 |
| S18 | 1:25-1:33 | 数字墙：31 跑手 / 13,081 行 / 16 记忆 / 8 平台 / 28 端口 / 4 机器 / 15 报表列 / 2×2 | 一个月，长成一套系统 | **[Motion]** 已渲染 |
| S19 | 1:33-1:39 | 骤黑 → 一行命令 → 进度条从 63% 接着走 | 断了也能从断点接着跑 | **[实拍录屏]** 已备 |
| S20 | 1:39-1:45 | 飞书群消息弹出：一句话结论 + 表格 URL | 跑完只留一句话和一张表 | **[实拍录屏]** 已备 |
| S21 | 1:45-1:50 | 夜间办公室，多屏微光，无人操作，一杯热茶 | 最好的自动化是人感觉不到它，却随时能接管 | **[AI]** 需生成 |
| S22 | 1:50-1:56 | 主 Slogan 落版 | 无 | **[Motion]** 已渲染 |
| S23 | 1:56-2:00 | 仓库卡片落版 + 二维码位 | 无 | **[Motion]** 已渲染 |

## 已有素材清单（你的剪辑表必须直接引用，不要重做）

| 类别 | 内容 | 位置 |
|---|---|---|
| Motion 视频 ×11 | S2/S7/S8/S9/S10/S11/S14/S15/S17/S18/S22/S23 已渲染成 1920×1080@30fps mp4 | `promo/remotion/out/` |
| 旁白音频 ×14 | 全部生成完毕（中文男声纪录片腔） | `promo/audio/nar-S03.mp3 … nar-S21.mp3` |
| 旁白真源 | 178 字，单句 ≤22（已脚本校验） | `promo/tools/narration.txt` |
| 实拍录屏说明 | 终端/浏览器/飞书镜头的录制方法与零写入档位 | `promo/素材清单与工具链.md` §2 |
| 逐镜英文提示词 | 23 镜 AI 生成提示词（本文件 §9 附录同步收录） | `promo/deepseek-prompt-pack.md` §3 |

**你（DeepSeek）的主要工作**：补做 S3/S4/S5/S6/S21 的 AI 生成短片提示词与成品、出 BGM、出完整剪辑节奏表与合成方案、校对与扩写全部文案。

## 输出格式要求（严格按此结构输出）

1. **最终分镜表**：镜号 / 时码 / 景别·运镜 / 画面描述 / 旁白 / 字幕·卡片 / 声音 / 素材类型（引用已有素材时注明文件名）
2. **逐镜 AI 生成提示词**：中英对照，英文格式
   `[shot type] [subject action], [environment/material], [lighting], [lens: ___], [camera movement], [color palette: near-black, signal green, cold white, single red accent], cinematic, film grain, realistic texture`
   并统一附负向词：`watermark, gibberish text, readable fake UI text, extra fingers, deformed hands, neon rainbow, blue-purple tech gradient, over-saturated HDR, 3D rotating letters`
3. **旁白定稿**：与 `narration.txt` 一致，如需改动必须重新声明总字数 ≤180
4. **BGM 提示词 + 音效表**：见 §9-3，补每记音效的落点时码
5. **剪辑节奏表**：逐镜进出点、转场方式、音乐拍点对齐（88bpm）
6. **15s 竖版切片方案**：9:16，首帧即终端、保留骤静、每屏最多一行字

## 约束与负面清单（违反即整稿作废）

1. **凭据红线**：任何真实账号/密码/Token/Cookie 不得出现；**FG 号、策略 ID 必须打码或用占位**；端口号可保留。
2. **数据红线**：`31 / 13,081 / 16 / 8 / 28 / 4 / 15 / 19/19 / 9/9 / 14/14 / 24/24` 是真实实测值，**不许编新数字、不许修改原值**。
3. **叙事红线**：**不许吹"完全无人化"** —— 系统哲学是"异常即停问人"，必须保留人还在场的镜头（S21 的热茶即为此设计）。
4. **真人红线**：不出现真人正脸特写，只拍手、背影、屏幕反光。
5. **视觉负面清单**：不要蓝紫科技渐变、发光地球粒子、三维旋转大字、水印、乱码文字、畸形手、过度 HDR；不要"赋能/闭环/抓手"类空话文案。
6. **骤静规则**：1:18–1:25 BGM 整轨静音 1.5 秒，旁白落在静场内。

---

# §2 验收清单（作者逐条打勾，任一不满足 = 退回重做）

| # | 检查项 | 达标 |
|---|---|---|
| A1 | 首帧 3 秒内出现终端 + `exit 0`，无片头、无 logo 前置 | ☐ |
| A2 | 总时长 120s ±2s（竖版 15s ±1s） | ☐ |
| A3 | 23 镜时码骨架未被改动（镜可扩写，时码锚点不动） | ☐ |
| A4 | 旁白总字数 ≤180，单句 ≤22，无技术黑话堆砌 | ☐ |
| A5 | 1:18–1:25 骤静完整保留，且旁白在此静场内 | ☐ |
| A6 | 每 6~8 秒换一次视觉材质，无同类素材连排 >15s | ☐ |
| A7 | 任何时刻屏幕字幕 ≤2 行，正文 ≥ 画幅 4% | ☐ |
| B1 | 无凭据/账号/Token；FG 与策略 ID 已打码 | ☐ |
| B2 | 数字与实测值一致，无编造战绩 | ☐ |
| B3 | 未出现"完全无人化"表述，人仍在场（热茶镜头在） | ☐ |
| B4 | 无真人正脸特写 | ☐ |
| C1 | 已有素材（11 支 Motion + 14 句旁白）被引用，未重复生成 | ☐ |
| C2 | 逐镜提示词含统一负向词，调性与色彩规范一致 | ☐ |
| C3 | 60s 精剪版与 15s 竖版方案齐备（如要求） | ☐ |

---

# §3 附录（随任务书一并发给 DeepSeek）

## 3.1 旁白全文（178 字，唯一录制真源）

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

## 3.2 BGM 提示词（Suno 直投）

```
minimal electronic pulse, 88bpm, sparse piano notes over dark ambient pad,
industrial texture, hopeful ending, no vocals
```

**音效骨架**（落点按分镜时码）：
- 机械键盘击打（S1，5 击对齐打字动画）
- 低频 hit ×N（每张大字卡落定：S9/S15 四条/S22 首尾同音色呼应）
- 数据 tick（S13/S18 计数器）
- 刺啦错误音（S5）
- whoosh 吸气音（S6）
- 消息提示音 ×1（S20）
- 电力恢复 bloom（S19）
- **骤静**：1:18–1:25 整轨静音，只留房间底噪一轨

## 3.3 逐镜英文 AI 提示词（23 镜，直投视频生成模型）

> 生成顺序建议：先补 S3/S4/S5/S6/S21（唯一缺口），其余已有素材镜只在缺档时按此重生成。

| 镜 | 时长 | 英文提示词 |
|---|---|---|
| S1 | 5s | Extreme close-up of a dark computer screen, a single block cursor blinking twice, then monospace command line typing out one command, final line highlighting bright signal green, near-black background #0A0C10, static camera with 4% slow push-in, macro lens, cold white text glow, cinematic, subtle film grain |
| S3 | 8s | Overhead 45-degree shot of a night desk workstation, multiple monitors overflowing with browser tabs, hands switching between windows rapidly, 8 fast jump cuts with slight overexposure on each cut, handheld unstable, single warm practical lamp against cold screen light, film grain, tense mood |
| S4 | 5s | Time-lapse close-up of a wall clock, hands spinning from evening to early morning, cold monitor light sweeping across a desk and the lower edge of a face, shallow depth of field, 50mm lens, lonely industrial mood, static camera |
| S5 | 4s | Close-up of fingers typing on a mechanical keyboard, then fast push into the screen as a red error dialog box fills the frame, red accent against near-black UI, macro lens, harsh specular light, tension, film grain |
| S6 | 4s | Zoom-into-screen transition, camera rushing forward into the pixels of a monitor with motion blur, screen content dissolving into abstract dark space, black to black transition, heavy speed lines |
| S21 | 5s | Wide crane-out of a night office, a row of monitors glowing in the dark with no one operating them, a steaming cup of tea in the foreground, extremely slow pull-back, teal-black ambience, cinematic anamorphic wide, quiet hopeful mood, film grain |
| （其余镜） | — | 见 `promo/deepseek-prompt-pack.md` §3 完整 23 镜表，或按 §1 调性自行扩写 |

---

# §4 项目侧联系人交付说明（此节不要发给 DeepSeek）

- 单文件投喂：§1 + §2 + §3.1~3.3
- DeepSeek 回稿后用 §2 清单验收，不达标条目原文打回
- 制作件真源：`promo/remotion/`（可改数字与文案后重渲）、`promo/tools/narration.txt`（旁白唯一真源）
- 实拍录屏与打码：`promo/素材清单与工具链.md`
