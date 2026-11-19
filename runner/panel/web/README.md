# 跑书工作台 · 网页版（BOOKRUN CONSOLE）

基于 `runner/panel/jz1.html`（一阶段出参）与 `runner/panel/l4.html`（L4 出策略）重写的 React 版本：
**React 19 + Vite 8 + Tailwind CSS 4 + Framer Motion + Lucide**，暗色仪表美学，PC 端核心宽度 1700px。

## 访问

构建产物由 `panel.mjs` 同源静态服务（无需改 panel 代码）：

```
http://127.0.0.1:19223/web/dist/index.html        # 总览
http://127.0.0.1:19223/web/dist/index.html#/l1    # 一阶段 · 参数出片
http://127.0.0.1:19223/web/dist/index.html#/l4    # L4 · 出策略
```

- 接口与旧页**完全同契约**：`POST /api/jz1`、`POST /api/l4`、`GET /api/l4/state`、`GET /api/l1params`、`GET /api/ping`
- 「送L4 / 整仓送L4」仍走 `localStorage['l4-inbox']`（同键同结构）——**与旧页 jz1.html / l4.html 双向互通**
- 写操作双闸、失败禁重试、组合分配即扣等口径与旧页逐条对齐（见各页「使用说明」）

## 开发

```bash
cd runner/panel/web
npm install
npm run dev      # Vite dev（/api 代理到本机 panel 19223）
npm run build    # 产出 dist/（panel 直接可服务）
```

## 目录

```
web/
├── index.html            # 入口（内联 SVG favicon）
├── vite.config.js        # base './' + /api 代理
├── src/
│   ├── main.jsx          # 字体（@fontsource 自托管，离线可用）+ 挂载
│   ├── App.jsx           # hash 路由（#/ / #/l1 / #/l4）+ 页面过渡
│   ├── styles.css        # @theme 设计令牌 + 面板/按键/表格实体质感
│   ├── lib/              # api（HTTP 薄封装）/ constants（与旧页同口径）/ inbox
│   ├── components/       # ui 原语（药丸组/拨杆/仓库行/复制…）+ Nav
│   └── pages/            # Home / L1 / L4
└── dist/                 # 构建产物（双端同步，勿在执行机重构建）
```

## 纪律

- 执行机与 Mac 均**只读测试**：跑手执行仍由 panel 双闸控制（`L1_PROBE_ALLOW=1` + 勾确认），本前端不绕过任何闸
- 改源码后须 `npm run build`，并按 `three-device-sync` 把 `dist/` 与源码一并同步双端（`node_modules` 不同步）
