# Windows x64 内测包

在客户版分支的仓库根目录使用 Python 3、Go 1.24 和现有 Node 构建。脚本读取当前 `HEAD` 提交中的应用文件、启动器和试用说明，对入选路径执行项目私有文件检查，再嵌入官方 Windows x64 Node 二进制及其 LICENSE。程序与启动器均以普通用户权限运行。

```sh
curl -fL --output /tmp/node-v22.22.1-win-x64.zip https://nodejs.org/dist/v22.22.1/node-v22.22.1-win-x64.zip
python3 packaging/windows/build.py /tmp/node-v22.22.1-win-x64.zip "$HOME/Downloads"
```

在本机 WSL 中打包供 Windows 直接双击测试时，运行以下命令。每次成功构建都会更新同一份 `跑书工作台.exe`。如果旧版仍在运行，请先在 Windows 手动退出工作台。

```sh
python3 packaging/windows/build.py /tmp/node-v22.22.1-win-x64.zip "/mnt/c/Users/lenovo/Downloads/跑书工作台测试版" --exe-only
```

客户版在 `windows-customer` 开发，创作者版在 `main` 开发。双方需要同一修复时，按提交选取并分别验证。客户 ZIP 以产品名和提交短哈希命名，内嵌 EDITION 和 VERSION。

构建脚本按固定 SHA-256 校验 Node ZIP。测试机安装 Chrome，按包内试用说明人工启动。首次启动生成本机客户档案；已有档案保存在 LocalAppData。真实平台业务仍使用各跑手原有的配置和运行条件。此预览包没有附带素材制作工具、外部平台凭据或真实 Windows 验收结果。
