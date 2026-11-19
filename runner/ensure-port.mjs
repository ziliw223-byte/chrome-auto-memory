// runner/ensure-port.mjs —— 端口按需拉起（2026-10-16 作者令「所有端口任务时打开、空闲关闭」）
//
//  用法：node runner/ensure-port.mjs <port> [port...]   探活 + DOWN 自动按 START 规格拉起 + 等就绪
//  也支持 import { ensurePort, closePorts } from './ensure-port.mjs'
//  规格真源 = account.mjs START（端口→profile/headless/start URL）；B 端口自动映射 .b- profile，
//  B profile 目录不存在时**自动克隆 A profile**（去 Singleton 锁与缓存；登录态随拷贝带过去，阶段3 人工登 B 后即为 B 态）。
//  纪律：Chrome 只由本文件拉起（禁手搓）；拉不起 → 非 0 退出原文呈报，禁换路子硬救。
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as chromeCtl from './chrome-ctl.mjs'; // 2026-10-23 方案A：Chrome 生命周期本地/远端分流（CHROME_AGENT 未设=本地零变化）
import { customerMode } from './account-params.mjs'; // 2026-11-09 客户机空 profile 兜底（无 account.json=作者机零扰动）
import { loadMachine, resolveL4Ports } from './machine.mjs'; // 2026-11-11 三客户机创量口白名单闸（作者令「多余的创量口完全删掉」）

const { startSpecFor, B_OFFSET, START, PROFILE_SEED } = await import('./account.mjs');

// 2026-11-11 作者令「三个客户机多余的创量口完全删掉」（留 9225 主口+9236 池2；删 9226/9237-9239/9292-9297）：
//   customerMode 下创量口（profile 含 mobgi）白名单=machine.json assets.A.ports（缺省=BUILTIN L4 池），
//   白名单外一律拒绝拉起（防残留配置/手滑把已删口再拉起来）；非客户机（作者机/执行机）零变化。
let _clWL = null;
const clWhitelist = () => {
  if (_clWL === null) {
    const m = loadMachine();
    _clWL = new Set(resolveL4Ports('A', { machine: m && !m.error ? m.machine : null }));
  }
  return _clWL;
};

export const probe = async (port, ms = 2500) => {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms);
    const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: ctl.signal });
    clearTimeout(t);
    return r.ok;
  } catch { return false; }
};

// 克隆 A profile → B profile（排除锁与大缓存，登录态/Cookies 保留；远端模式=经哑代理在代跑机上克隆）
const cloneProfile = (srcName, dstName) => chromeCtl.cloneProfile(srcName, dstName, 'strict');

export const ensurePort = async (port) => {
  const spec = startSpecFor(port);
  if (!spec) throw new Error(`无该端口启动规格: ${port}（account.mjs START 未覆盖）`);
  // 2026-11-11 作者令「三个客户机多余的创量口完全删掉」：customerMode 下创量口白名单闸（判在探活前——已删口连复用拉起也拒）
  if (customerMode() && String(spec.profile).includes('mobgi') && !clWhitelist().has(spec.port)) {
    throw new Error(`客户机创量口白名单外，拒绝拉起: ${spec.port}（2026-11-11 作者令已删多余创量口；白名单=[${[...clWhitelist()].join(', ')}]；要加口等作者指令改 machine.json assets.A.ports）`);
  }
  if (await probe(spec.port)) return { port: spec.port, status: 'up', profile: spec.profile };
  const profAbs = chromeCtl.profilePath(spec.profile); // 远端模式=CHROME_AGENT_ROOT 下路径（进 --user-data-dir）
  if (!(await chromeCtl.profileExists(spec.profile))) {
    // profile 缺失 → 分段处理（2026-10-20 三账号；2026-10-23 +D 四账号）：
    //   D 段（=A+120 可反推 A 者）：**恒建空 profile**——D=客户机全新登录态，禁带任何 A/B/C 残留会话（同 C 口径）；
    //     客户机（机器4）本就无 A 源，克隆路径在那台机器上不存在。
    //   C 段（=A+80）：**恒建空 profile**——C=全新登录态，禁带任何 A/B 残留会话（作者令 2026-10-20）；
    //     机器2（desktop-30evfln）本就无 A 源，克隆路径在那台机器上不存在。
    //   B 段（=A+40）：从同机 A profile 克隆（机器1 口径；A 源缺失照旧 throw=异常不静默建空）
    const dPort = spec.port - 120;
    const cPort = spec.port - 80;
    const bPort = spec.port - B_OFFSET;
    // 2026-10-21 一类档优先：9286=全新空 profile（新巨量账号首登，禁带二类 A 会话残留）、9287=从 9286 克隆
    //   （不能走 A+40/A+80 反推——9246/9206 均不在 START，会误判「无 A 源可克隆」而 throw）
    const seed = PROFILE_SEED[spec.port];
    if (seed === 'empty') {
      await chromeCtl.mkdirProfile(spec.profile);
    } else if (seed && START[seed]) {
      await cloneProfile(START[seed].profile, spec.profile);
    } else if (START[dPort]) {                                    // D 先判（防 9370−80=9290 一类B点众型碰撞，同 startSpecFor 序）
      await chromeCtl.mkdirProfile(spec.profile);
    } else if (START[cPort]) {
      await chromeCtl.mkdirProfile(spec.profile);
    } else if (START[bPort]) {
      await cloneProfile(START[bPort].profile, spec.profile);
    } else if (customerMode()) {
      // 2026-11-09 客户机兜底（三客户机实测）：全新机无任何 A 源可克隆 → 建空 profile（同 C/D 口径
      //   「客户机全新登录态，禁带 A/B/C 残留会话」）；登录态由客户在各口人工完成，禁克隆作者机。
      await chromeCtl.mkdirProfile(spec.profile);
    } else {
      throw new Error(`profile 缺失且无 A 源可克隆: ${spec.profile}`);
    }
  }
  // 形态档（2026-10-16）：ENSURE_FORM=headed 强制有头（登录救援/B 开窗）；ENSURE_FORM=headless 强制无头（登录完成后切回）；缺省按 START 规格
  const forced = process.env.ENSURE_FORM;
  const useHeadless = forced === 'headless' ? true : forced === 'headed' ? false : spec.form !== 'headed';
  // 2026-11-09 RCA 根治（C·NB 入库自愈重拉实锤：headed 档 Chrome 继承链缺 DISPLAY → "Missing X server or
  //   $DISPLAY" 秒退（SingletonLock 已写才死，现场像起了又消失）→ ensure 30s 拉起超时）：有头档补 DISPLAY
  //   缺省 :0（WSLg 口径，与 panel /api/port、nbIngest 补丁同源，收口到通用层；须在 args 组装前——下方
  //   软渲染参数按 process.env.DISPLAY 判定）。
  if (!useHeadless && !process.env.DISPLAY) process.env.DISPLAY = ':0';
  const args = [
    ...(useHeadless ? ['--headless=new'] : []),
    `--remote-debugging-port=${spec.port}`,
    `--user-data-dir=${profAbs}`,
    '--no-first-run', '--no-default-browser-check',
    '--window-size=1600,1000',
    // 2026-10-20 内存优化（作者令「all execute」三层方案·第1层）：
    //   限 renderer JS 堆与进程数、禁扩展/后台网络/组件更新、关图片渲染（全平台 API 主路不需要图）——
    //   每实例 ~400MB → ~250MB。ttclip(9231) 保留图片渲染（五阶段截图/上传素材可能依赖）。
    '--disable-dev-shm-usage',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-backgrounding-occluded-windows',
    '--disable-sync',
    '--disable-component-update',
    '--disable-client-side-phishing-detection',
    '--disable-default-apps',
    // 2026-11-11 与 tt5-pre NO_HTTPS_UPGRADE 同口径根治：ttclip.onefun.cc 是纯 http 站（443 实测超时），
    // Chrome 的 http→https 升级把请求改写成 https → 连不上 → ERR_BLOCKED_BY_CLIENT → 页签落
    // chrome-error://chromewebdata/ → 跑手读 localStorage 抛 Access denied → exit 2。
    // 本档由 ensure-port 拉起时同样中招（tt5-pre 自带该 flag、ensure-port 此前缺失）。
    // Chrome 对重复 --disable-features 取后者 → 必须并进同一条（9231 ttclip / 9226 创量同 tt5-pre LAUNCH 口径）。
    `--disable-features=Translate,OptimizationHints,MediaRouter${(spec.port === 9231 || spec.port === 9226 || spec.port === 9271) ? ',HttpsOnlyMode,HttpsFirstModeV2,HttpsUpgrades,HttpsUpgradesMobile,HttpsFirstMode,HttpsFirstBalancedModeAutoEnable,HttpsFirstModeForVariations,HttpsFirstBalancedMode' : ''}`,
    '--metrics-recording-only',
    '--no-pings', '--mute-audio',
    // 2026-11-03 作者问「会不会是渲染问题」→ dmesg 实锤：chrome **25 次 SIGILL**（`traps: chrome … fatal signal 4`，
    //   同一 RIP＝IMMEDIATE_CRASH 断言），崩溃时刻与跑手**开 NB-40 标签后 5-8s** 一一对齐 ⇒ renderer 创建即崩：
    //   target 还在 → /json 照常报 title=投放管理，evaluate 却永久超时（NB-10 标签不崩）＝NB-40 腿 ping 不通的根因。
    //   首嫌疑=全局 128MB V8 堆上限（投放管理页是重 React 应用，加载期分配峰值易顶破 → V8 断言 abort）
    //   → **9249 单口放宽 512MB**，其余口维持 128MB（内存优化令不动）；单一变量，`--renderer-process-limit=2` 本次不改。
    // 2026-11-08 第七阶段（清理素材诊断）：9288 也放宽 512MB——素材抽屉/投放管理重 React 页，128MB 堆顶爆=SIGILL 断言崩（9286 实锤 dmesg fatal signal 4，作者令换 9288+512MB 方案A）。
    // 2026-11-09 C·NB 入库根治：9368（鹏市新 NB 巨量口，DPA 库详情同款重 React 页）同步放宽 512MB——
    //   实锤 dmesg fatal signal 4（19:33 SIGILL）+ 目标页 renderer evaluate 永久超时 → ocean-add Page.enable 30s send-timeout 整段入库卡死。
    ...(spec.port === 9249 || spec.port === 9288 || spec.port === 9368 ? ['--js-flags=--max-old-space-size=512'] : ['--js-flags=--max-old-space-size=128']),
    '--renderer-process-limit=2',
    ...(spec.port === 9231 || spec.port === 9271 || spec.port === 9250 || spec.port === 9233 || spec.port === 9286 || !useHeadless ? [] : ['--blink-settings=imagesEnabled=false']), // 9250 九州/9233 边锋/9286 一类A巨量：登录页有验证码/滑块图，须保留图片渲染（2026-10-21 作者报「渲染有问题无法过滑块」→ 9233 入豁免；9286 随 2026-10-22「A侧巨量拉有头」入豁免）；2026-10-23 作者报机器2 有头救援滑块仍渲不出（9312/9313/9314 不在写死名单内）→ 改 `!useHeadless` 全局豁免：有头=人工在场，滑块/二维码/验证码图必须保留，关图只留无头 API 主路档（治本，不再逐端口打补丁）
    // WSLg 有头档 GPU 合成不稳（2026-10-21 滑块渲不出的第二嫌疑）→ 有头时关 GPU 走软渲染（滑块是 canvas，软渲染稳）
    // 2026-10-23 滑块渲不出第三嫌疑实锤（9312 C 知乎有头救援）：只加 `--disable-gpu` → gpu 进程 `--use-gl=disabled`
    //   → **WebGL=NULL**（runner/tmp/webgl-probe.mjs 实测：C 9312=NULL vs A 9232/B 9272 无头=OK·SwiftShader）；
    //   知乎 `heifetz/chunks/zswsdid.*.js` 指纹块显式采 `webgl` 指纹并在该机抛 TypeError（x[H()][H()] is not a function）。
    //   处置：**合成仍走软渲染**（保住 10-21 稳定性），GL 走 ANGLE+SwiftShader 软件栈并放行软 WebGL
    //   （Chrome≥137 软件 WebGL 默认禁，须 `--enable-unsafe-swiftshader`），使有头档 WebGL 恢复可用。
    ...((!useHeadless && process.env.DISPLAY) ? ['--disable-gpu', '--disable-gpu-compositing', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : []),
    spec.url || 'about:blank',
  ];
  const childPid = await chromeCtl.launchChrome(spec.port, args); // 本地=spawn detached；远端=agent /start 原样 args
  for (let i = 0; i < 60; i++) {           // 等就绪 ≤30s
    await new Promise(r => setTimeout(r, 500));
    if (await probe(spec.port)) return { port: spec.port, status: 'started', profile: spec.profile, pid: childPid };
  }
  throw new Error(`拉起超时(30s): port=${spec.port} profile=${spec.profile} pid=${childPid}`);
};

// 关闭端口（idle sweep 用）：SIGTERM 监听进程 → 等 5s → 未退 SIGKILL 补刀 → 复验全清
// 2026-10-19 跨平台：macOS=lsof；win32=netstat -ano 解析 LISTENING 行取 PID（taskkill 不用，统一走 process.kill 语义）
// 2026-10-23 方案A：本地/远端分流收进 chrome-ctl（远端=agent /kill，PID 探测在代跑机上做）
export const closePort = (port) => chromeCtl.killPort(port);

// ── CLI ──
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const ports = process.argv.slice(2).filter(a => /^\d+$/.test(a)).map(Number);
  if (!ports.length) { console.log(JSON.stringify({ 错误: '缺端口参数 用法: node runner/ensure-port.mjs <port>...' })); process.exit(2); }
  try {
    const out = [];
    for (const p of ports) out.push(await ensurePort(p));
    console.log(JSON.stringify({ 结果: out }));
    process.exit(out.every(x => x.status) ? 0 : 1);
  } catch (e) {
    console.error(String(e && e.stack || e));
    process.exit(1);
  }
}
