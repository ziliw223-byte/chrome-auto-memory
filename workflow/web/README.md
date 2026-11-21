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

在同一画布上添加推广设置和所需的平台。将书单和推广设置分别连到各平台，在节点内选择本机账号或手填并完成登录、配置参数。按需连接入库、策略、归档与跟投。执行控制台调用本机 Panel，执行可能在对应平台产生真实写入。画布保存在本页内存中。
