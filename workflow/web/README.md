# 工作流画布

在仓库根目录安装并构建。

```sh
npm ci --prefix workflow/web
npm run build --prefix workflow/web
```

Vite 把静态产物写到 `runner/panel/flow/`。使用现有 Panel 的启动方式，首次部署路由后重启 Panel 并打开 `http://127.0.0.1:19223/flow`。如果 Panel 运行在自定义端口，沿用原端口及环境变量。后续仅重新构建前端时，刷新窗口即可。

也可以独立使用 Vite 开发，访问终端所示服务的 `/flow/`。

```sh
npm run dev --prefix workflow/web
```

`src/catalog.ts` 定义业务端口，`src/presets/` 存放内置连线，`src/canvas/` 渲染业务节点。控制台通过 `src/execution/preview.ts` 预演依赖顺序、并发和队列进度，不创建推广链接、商品或广告。画布修改当前保留在页面内存中。
