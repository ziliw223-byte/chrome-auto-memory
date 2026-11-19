# 一分传媒 · Ink Press 宣传片

成片：`out/yifen-panel-ink-press.mp4`。1920×1080 / 30fps / 75秒 / H.264 + AAC / 原生音效，无背景音乐或配音。

主题：让每一本书，都有清晰的下一步。

`BRIEF.md`：产品范围、分镜与设计决策。`src/timeline.ts`：唯一时间线与音效钉点。`src/Film.tsx`：镜头实现。`src/workbench.ts`：可编辑多轨清单。`public/textures-v3` 与 `src/layout-v3.json`：真实页面2x截图、4x主角、元素切片与坐标；参数和设备画面隐藏内部配置，示例状态不表示真实运行结果。`public/fonts`：Noto Serif/Sans SC 字体子集（OFL）。`public/audio/sfx`：CC0 音效及来源、许可、峰值分析与SHA256。旧 `textures` / `textures-v2` 为采集初稿保留，不参与成片。

来源：[video-shotcraft](https://github.com/Vincentwei1021/video-shotcraft)，2026-11-16 安装。Ink Press 模板运动语法，经目标产品的品牌色、中文字体与真实页面适配。PageCam 源自该模板；Apache-2.0 许可见 `THIRD-PARTY-LICENSE.txt`。

制作：14个真实 panel 页面；所有业务 API 在独立截图上下文中拦截，未触发建链/策略/上传/清理。书名仅为显式「演示书名」本地草稿。没有业绩数字、平台ID或真实账户凭据。L7 正文是标注为“演示文本”的虚构示例。历史 V3/网关及手工九州交接未作为现行功能宣传。

渲染仅机器1 WSL：Node25 + Remotion4.0.484 + Chrome155 + swiftshader（ANGLE 在该 WSL 环境截图失败）。隔离依赖位于 `/tmp/panel-ink-render/node_modules`，不与生产业务环境共享。单并发，未停止或重启任何业务服务。对片尾 impact 素材做波形相关性分析，实测峰值偏移约 +1.42 帧；成片峰值 -2.88dBFS，无削波。未主观试听。

重渲：执行机本目录 `node node_modules/@remotion/cli/remotion-cli.js render src/index.ts PanelInkPress out/yifen-panel-ink-press.mp4 --browser-executable=/usr/bin/google-chrome --gl=swiftshader --concurrency=1 --crf=18`。Mac不执行浏览器或跑手。

工作台：`node ~/.codex/skills/video-shotcraft/workbench/scripts/open.mjs <本工程目录> --no-open`；浏览器访问 `http://localhost:5198/?import=project`。时间/图层可调，三张字卡文案可逐项编辑。工程可进一步导出剪映。
