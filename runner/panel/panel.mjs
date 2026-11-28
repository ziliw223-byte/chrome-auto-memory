#!/usr/bin/env node
import { candidateCache } from '../l8-candidate-cache.mjs';
import { DEFAULT_FOLLOW_INTERVAL_SECONDS, NO_APPEND_PROJECT, openAutoFollow, planAutoFollow } from '../l8-auto-follow.mjs';
import { followContract, isWholePromotionLink } from './l1-l4-contract.mjs';
import { openOceanLibraryForSession } from '../ocean-scope-guard.mjs';
import { poolBadges } from '../l8-pool-badges.mjs';
import { followMaterialBook } from './l8-material-title.mjs';
// 跑书工作台 · 零依赖本地服务（Node ≥ 22）
// 用法：node runner/panel/panel.mjs [端口=19223]
// 安全：只绑 127.0.0.1；/api/run 仅接受白名单脚本（platforms.js 内 script 字段）；
//       spawn 参数数组执行（无 shell 拼接）；写操作闸：confirmReal=false 时强制降级 DRY/去 --confirm；
//       /api/jz1（一阶段出参·七平台：九州/点众/七猫/知乎/番茄/边锋/掌阅〔2026-11-09〕）默认关，须执行机 L1_PROBE_ALLOW=1 + confirmReal=true 双闸；
//       /api/l4（L4 出策略·「商品×抖音号」组合分配 + 真存策略，2026-11-04 A、2026-11-04（二）加 B）同双闸（2026-11-16 作者令⑥：零写入预演 dry 已删，恒须 confirmReal=true）。
import { eligibleAwemes } from '../aweme-axis.mjs';
import { showLoginTab } from '../login-window-tab.mjs';
import { desktopExitHandler } from './desktop-exit.mjs';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import { materialNameMatches } from '../cl-carousel.mjs';
import { acquireLease, acquireLeases, releaseLease, ownsLease, leaseActive, leasePrefixActive } from '../operation-lease.mjs';
import { cleanupOwnedSessions } from '../owned-session-cleanup.mjs';
import { openSessionStore } from '../verified-session-store.mjs';
import { automaticSession, sessionReferences } from '../account-session-policy.mjs';
import { createSessionRuntime } from '../account-session-runtime.mjs';
import { loadAutomaticTicket, verifyAutomaticTicket } from '../automatic-l1-ticket.mjs';
import { captureFhTicket, checkSavedFhTicket } from '../fh-ticket.mjs';
import { captureZhTicket, loadZhTicket, removeZhTicket, verifyZhTicket } from '../zh-ticket.mjs';
import { yySnapshotAuth, verifyYyTicket } from '../yy-runtime-config.mjs';
import { captureBrowserState, connectSessionBrowser, connectSessionPage, readBrowserSnapshot, writeBrowserSnapshot } from '../browser-session-state.mjs';
import {testJzSession,jzSessionKey,jzSessionFile,verifyJzSessionTicket} from '../jz-session.mjs';
import { beginAccsetDiagnostic, diagnosticReason, diagnosticStage } from '../accset-diagnostics.mjs';
import { sendResponseOnce } from '../http-response-once.mjs';
import path from 'node:path';
import { manualReplayTasks, confirmedReplayRound, mediaIds, selectedPool, readPoolHistory, mediaHistory, readMediaRecords, planMediaTargets, covers } from '../l8-media-pool.mjs';
import { receiptBook, findFollowProjects, remainingProjects, appendJournal } from '../l8-project-material.mjs';
import { appendFollowMaterials } from '../l8-ad-assets.mjs';
import { createMaterialBatchRecovery, createMaterialBatchSession, isMaterialLoginExpired, listMaterialOrganizations, openProjectApi } from '../l8-project-api.mjs';
import { orangeScope, orangeCoordinator, listSeedSites, readSeedTask, seedSiteReader, startSeedSiteSync } from '../cl-orange-landing.mjs';
import { openClHttp } from '../cl-http.mjs';
import os from 'node:os';   // 2026-11-05 B 方案：本机身份自动判 L4 服务集（见 L4_ACCS）
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createHash, randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { parseSaveState } from '../l4-save-state.mjs';
// ── 2026-11-19 L1 登录缓存状态判定（真源 runner/l1-auth.mjs；平台维贯穿 + fail-closed）────
import { checkAuth, issueToken, logoutSession, parseBearer, storeHealth, setPending, getPending, tierFingerprint, classifyLoginError, setLoginErr, getLoginErr, clearLoginErr, LOGIN_MODE, L1_LOGIN_SUPPORT } from '../l1-auth.mjs';
import { RedisDown } from '../redis-client.mjs';
import { l4CustomerMessage, l4Diagnostic } from '../l4-diagnostics.mjs';
import { scheduleError, parseSubmitState, submitState as makeSubmitState } from '../l4-submit-state.mjs';
import { directSubmitJournal, legacyDirectSubmissions } from '../l4-submit-journal.mjs';
import { openRecoveryStore, recoveryAction, isProvenPreSubmitFailure } from '../l4-recovery-store.mjs';
import { deliveryAwemeSelection, resolveL4LedgerScope } from '../l4-ledger-scope.mjs';
import { computePublicSourceBuild } from '../public-source-build.mjs';
import { setStrategyVariant } from '../acc-set-strategy.mjs';
import { poolInstance, poolStorageKey, makeRunContext, deliveryCidEntry, cleanL1BusinessEnv, assertL4Context, assertExecutionContext } from '../acc-set-context.mjs';
import * as chromeCtl from '../chrome-ctl.mjs';
import { findOwnedSessionProcess } from '../login-session-process.mjs';
import { ncBook, ncWithEdan, clStrategyName } from '../nc.mjs'; // 2026-11-04 L4 页：命名码 B 段校验 + 策略名回显（纯函数，无副作用）
import { parseFolder } from '../tt-fold.mjs'; // 2026-11-10 项7 文件夹即画像（P1b）：画像解析唯一真源（与跑手同一函数，禁前端复写词表）
import { readQueue, writeQueue, enqueue, nextGroup, markStatus, settleRunning, gateOnFailure, gateReset, gateResume, summarize, HARD_PAUSE_CODES } from '../l5-queue.mjs'; // 2026-11-10 项8 队列化（P2，作者拍板四点）：追加入队/查重/自动接续/根因全停闸
import { readFreeQueue, writeFreeQueue, enqueueFree, nextFreeGroup, nextFreeUnit, markFree, markSubmitted, freeHasWork, freeGateOn, freeGateClear, freeGateResume, freeFailReason, reconcileFreeQueue, summarizeFree, freeSig } from '../l5-free-queue.mjs'; // 2026-11-12 free 批量书单队列（spec docs/superpowers/specs/2026-11-12-L5-free批量书单队列-design.md）；两段式提速（spec 2026-11-12-L5-free两段式提交提速）
import { loadMachine, resolveAccounts, resolveAsset, resolveL4Ports, resolveRole } from '../machine.mjs'; // 2026-01-08 PACKAGE-DESIGN T2：机器档案供数（缺档案=原行为）；2026-11-10 作者令 1+2：resolveRole=机器性质（customer/executor）供 AI 认机
import { checkLocalAccountArchives } from '../account-compat.mjs';
import { customerMode, apNode, AP_FILE, AP_KEYS, apReload } from '../account-params.mjs'; // 2026-11-09 客户机 L4 接线（作者拍板「走推荐」）：客户 NB 走智擎 cl-run4、模板名走 clTplOf（禁用作者写死值）；apNode=账号名称/小程序名客户化（2026-11-09）；AP_FILE/AP_KEYS/apReload=2026-11-13 客户机配置自服务写路径
import { l1DeployValidate, l1DeployEffective, l1Reload } from '../l1-params.mjs'; // 2026-11-13 L1 配置自服务：deploy 段校验（与 --selftest 同源 DEPLOY_SCHEMA）+ effective（页面 placeholder 真源）；l1Reload=panel 直写文件后弃缓存防 stale
import { bSetsList, bSetOf, accSetsSave, platformLoginConfigured, systemLoginConfigured, B_BUILTIN, ACC_SET_PLATS, setName, validateBSet, validatePlats, validateClTpl, validatePool, validatePoolDraft, validateUnique, credDraftRead, validateSysCred, accSetsSupported, accSetPlatforms, accSetConfiguredPlatforms, accSetTemplatePlatforms, whoamiGate, assertAccSetRevision } from '../acc-sets.mjs'; // 账户档与退休身份元数据
import { probe as paramsProbe, probeMiniapp as paramsProbeMiniapp, probeAcct as paramsProbeAcct } from '../params-probe.mjs'; // 2026-11-14 v2 探针层（作者令1）：8 平台 *_LIST_TPL 零写入枚举档聚合（供选择而非填写 + 单平台刷新）；v3 加小程序枚举 probeMiniapp；v4 加点众账号枚举 probeAcct（账号捆绑带出小程序）
import { readState, writeState, readEvents, deriveStatus, lockInfo, DEFAULT_DIR, STATE_PATH, PAUSE_FLAG, SHELF_PATH, readShelf, writeShelf, mergeShelf, bookTitle, upsertShelfFails, estimateDisk, DL_ROOT } from '../l5-status.mjs'; // 2026-11-09 L5 素材上传流水线接入（源自桌面副本 11111 快照）；2026-11-10 项2/5 同步补 PAUSE_FLAG/bookTitle/upsertShelfFails
import { FREE_PLATFORMS, FREE_MUSIC_PRESETS, FREE_IMAGE_PRESETS, isMusicPreset, isImagePreset } from '../tt-free-lib.mjs'; // 2026-11-11 L5 平台免费内容（词表真源，禁前端复写）
import { buildIndex, query as bwQuery, loadCache as bwLoadCache, saveCache as bwSaveCache } from '../bw-index.mjs'; // 爆文库索引（L5 找书）
import * as L6S from '../l6-status.mjs';   // L6 图文素材上传面板（2026-11-07 立项，2026-11-09 接入）
import { ensurePort, ensureSession } from '../l6-ensure9251.mjs';   // 9251 自行拉起+会话保活（2026-11-09 作者批）
import { SESSION_SCHEMA, sessionReusable, sessionResultReady, probeSessionVersion } from '../probe-session-guard.mjs'; // 2026-11-17 RCA：测试登录会话版本闸——sessionVersion=跑手源码现读 hash，补丁变化即旧会话失效（主代理供模块）

const require = createRequire(import.meta.url);
const CFG = require('./platforms.js');

const PANEL_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(PANEL_DIR, '..', '..');
const L8_MANUAL_PORT = 9240;
let l8Manual = { phase: 'idle', running: false, note: '' };
const l8MaterialChecksFile = path.join(PROJECT_ROOT, 'runner', 'tmp', 'l8-material-checks.json');
function l8MaterialChecks() {
  try {
    const rows = JSON.parse(fs.readFileSync(l8MaterialChecksFile, 'utf8'));
    return Array.isArray(rows) ? rows : [];
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('[l8] 素材核验记录读取失败');
    return [];
  }
}
function recordL8MaterialCheck(scope, found) {
  const rows = l8MaterialChecks();
  const index = rows.findIndex(row => Object.keys(scope).every(field => row[field] === scope[field]));
  if (found && index === -1) return;
  if (found) rows.splice(index, 1);
  else if (index === -1) rows.push(scope);
  else return;
  const tmp = l8MaterialChecksFile + '.write-' + randomUUID();
  try {
    fs.writeFileSync(tmp, JSON.stringify(rows), { mode: 0o600 });
    fs.renameSync(tmp, l8MaterialChecksFile);
  } finally { fs.rmSync(tmp, { force: true }); }
}


async function runL8Manual(lease, { automatic = false, candidateOnly = true } = {}) {
  const port = L8_MANUAL_PORT;
  const set = (phase, note, running = true) => {
    l8Manual = { phase, running, note, port, ...(running ? {} : { finishedAt: Date.now() }) };
  };
  try {
    const status = await portForm(port);
    if (status.up && !(await findOwnedSessionProcess({ profilePath: chromeCtl.profilePath('.central-profile'), port }))) {
      throw new Error('9240 已被其他进程占用，请先核对设备总控');
    }
    if (!status.up || status.form !== 'headed') {
      const started = await portOp(port, 'headed', lease);
      if (!started.ok) throw new Error(started.note || 'L8 专用浏览器无法启动');
    }
    set('checking', '正在检查小说后台登录状态…');
    const exit = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [path.join(PROJECT_ROOT, 'runner', 'l8-fetch.mjs')], {
        cwd: PROJECT_ROOT,
        env: { ...process.env, CENTRAL_PORT: String(port), L8_MANUAL_LOGIN: automatic ? '0' : '1', L8_CANDIDATE_ONLY: candidateOnly ? '1' : '0' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let buffer = '', timedOut = false;
      child.stderr.resume();
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', chunk => {
        const lines = (buffer + chunk).split('\n');
        buffer = lines.pop();
        for (const line of lines) {
          if (line === '[l8-phase] waiting-login') set('waiting-login', '请在打开的小说后台窗口完成登录，成功后会自动抓取。');
          if (line === '[l8-phase] collecting') set('collecting', candidateOnly ? '正在查询起量候选…' : '正在读取全量素材消耗统计…');
        }
      });
      const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, (automatic ? 2 : 15) * 60 * 1000);
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('close', code => { clearTimeout(timer); resolve({ code, timedOut }); });
    });
    if (exit.timedOut) throw new Error('采集超时，请检查小说后台后再试');
    if (exit.code !== 0) throw new Error(exit.code === 3 ? '登录未就绪，请在专用窗口登录后再试' : `本轮未完成（退出码 ${exit.code ?? '未知'}），请查看采集提示`);
    set('done', candidateOnly ? '起量素材已更新。' : '全量统计已更新。', false);
  } catch (error) {
    set('failed', String(error.message || error).slice(0, 220), false);
  }
}
const PORT = +(process.argv[2] || 19223);
const PANEL_BUILD_INFO = computePublicSourceBuild(PROJECT_ROOT); // immutable startup snapshot, never a live disk hash
const PANEL_BUILD = PANEL_BUILD_INFO.build;
let accsetOperations = 0;
// 监听地址：缺省仅本机（安全）；执行机常驻段以 PANEL_BIND=0.0.0.0 拉起 → Tailscale 网内可远程访问（2026-11-03 作者令「看到常驻端口」）
const HOST = process.env.PANEL_BIND || '127.0.0.1';

// 2026-11-12 RCA F6：panel.log 全局时间戳前缀（ISO UTC，与台账 ts 对齐）——R1 实证 panel.log 无时间戳致
//   「关口行 vs 台账逐行对齐」物理不可做。下游已 grep 核对无按行解析器（docs/memories 均人工阅读特征）；
//   [portop]/[pageop] 自带时间戳 → 双时间戳无害。
const _origLog = console.log, _origErr = console.error;
console.log = (...a) => _origLog(new Date().toISOString(), ...a);
console.error = (...a) => _origErr(new Date().toISOString(), ...a);

// 白名单：platforms.js 声明的脚本（相对项目根）
const WHITELIST = new Set(CFG.PLATFORMS.map(p => p.script));
// 允许出现的 env 键
const ENV_KEYS = new Set(['ATLAS_DIR', 'GAIA_PHASE1_ONLY', 'GAIA_SUBMIT', 'GAIA_NO_WAIT', 'GAIA_TEST',
  'OCEAN_START_CH', 'OCEAN_BIAO', 'OCEAN_GENDER', 'OCEAN_NAME', 'DRY', 'ALLOW_DUP', 'SKIP_CHECK', 'UI',
  'VERIFY', 'REMARK_PREFIX', 'OCEAN_PORT', 'API', 'FORCE', 'KEEP_SHOTS']);

let current = null; // 当前子进程（兼容旧引用）
let l6Starting = false;   // L6「开流→起编排」窗口标记：防并发双开（2026-11-09；l6child 只在 spawn 后才置位，中间有空窗）
const live = new Set(); // 当前子进程集（2026-11-09 多路并行：可多个并发，/api/stop 全杀）
// 2026-11-09 仓库进度条：在跑 runId → 进度快照（jz1 页 2s 轮询 /api/jz1/progress 渲染每本进度条）
//   进度真源=跑手 stderr 的 [stage] <key> 标记（7 个 L1 跑手统一 6 键）；纯只读展示，不影响执行/判定/写入
const runProgress = new Map();
// 2026-11-16 作者令①：L1 登录缓存条——单飞作业位（同一时刻只跑一个登录作业）+ 平台互斥占位
//   （refresh/probe 在途的平台禁与 runL1 同平台并发，runL1 同理拒收；真源=POST /api/l1/logins、/api/l1/loginrefresh）
const L1C = { active: false, plats: new Set() };
const L1_MANUAL = new Set();   // 2026-11-19 manual 登录单飞（平台维）：同平台同时只允许一个 manual 登录 watcher
// 账户档登录测试会话：同一平台/槽的同一组账密复用已验证的 scratch 端口；更换账号时关闭旧会话。
const LOGIN_TEST_SESSIONS = openSessionStore(path.join(PROJECT_ROOT, 'runner/tmp/accset-session-receipts-v1.json'), {
  legacyFile: path.join(PROJECT_ROOT, 'runner/tmp/verified-login-sessions.json'),
  onRejected: count => console.warn(`[panel] 已保留 ${count} 条无法恢复的会话回执，相关账户需重新测试登录`),
});
const LOGIN_TEST_ACTIVE = new Set();
const LOGIN_TEST_USES = new Map();
// All start/mutation entry points share a short account gate and persistent active-work lease.
const ACCOUNT_WORK = new AsyncLocalStorage();
async function withAccountWork(account, kind, action, { exclusive = false } = {}) {
  if (ACCOUNT_WORK.getStore()) { if (ACCOUNT_WORK.getStore().account !== account) throw new Error('cross-account-work-denied'); return action(); }
  const gate = acquireLease('accset:' + account, { purpose: kind + '-start' });
  if (!gate) return { ok: false, error: 'accset-busy', note: '本账号配置正在变更，本次未启动' };
  let work;
  try {
    if (exclusive && (leasePrefixActive('work:' + account + ':') || leasePrefixActive('l1:' + account + ':'))) {
      return { ok: false, error: 'work-busy', note: '本账号存在建链、入库、策略或缓存作业，本次未重置' };
    }
    work = acquireLease('work:' + account + ':' + randomUUID(), { purpose: kind });
  }
  finally { if (!exclusive || !work) releaseLease(gate); }
  if (!work) return { ok: false, error: 'work-lease-failed' };
  const scope = { account, kind, releases: [], ports: new Map() };
  try { return await ACCOUNT_WORK.run(scope, action); }
  finally { for (const release of scope.releases.reverse()) { try { await release(); } catch {} } releaseLease(work); if (exclusive) releaseLease(gate); }
}
function holdWorkPort(port, existing = null, scopeOverride = null) {
  const scope = scopeOverride || ACCOUNT_WORK.getStore();
  if (!scope) throw new Error('work-scope-required');
  if (scope.ports.has(+port)) return scope.ports.get(+port);
  const lease = existing && ownsLease(existing) ? existing : acquireLease('port:' + Number(port), { purpose: scope.kind });
  if (!lease) throw new Error('port-busy：端口被另一操作持有，本次未执行');
  scope.ports.set(+port, lease);
  if (lease !== existing) scope.releases.push(() => releaseLease(lease));
  return lease;
}
async function selectedSession(platform, account, credentials, slot = '', scopeOverride = null, bid = '', onAuthentication = null) {
  const user = String(credentials?.account || '').trim(), password = String(credentials?.password || '');
  if (!user || !password) return { ok: false, error: 'login-test-required', note: platform + '缺完整档凭据，请先测试登录' };
  const key = await resolveLoginTestKey(platform, slot, user, password, account, bid);
  let record = LOGIN_TEST_SESSIONS.get(key);
  const selectedScope = scopeOverride || ACCOUNT_WORK.getStore();
  const materialSession = platform === '创量' && selectedScope?.kind === 'l4-material';
  const useLiveMaterialSession = materialSession && record && await loginTestAlive(record.port);
  let qimaoIdentityChecked = false;
  if (record && automaticSession(platform) && !useLiveMaterialSession) {
    const old = record;
    const lane = selectedScope?.kind === 'l4' ? String(selectedScope.l4Lane || 'main') : 'main';
    try {
      record = await ACCOUNT_SESSIONS.load(key, {account:user,password}, selectedScope, {
        lane, restoreOnly:selectedScope?.kind==='l1'||materialSession, onAuthentication
      });
      qimaoIdentityChecked = platform === '七猫' && selectedScope?.kind === 'l1' && record.plat === platform && record.mode === 'automatic';
      retireLegacyAutomatic(key, old, selectedScope);
    } catch (e) {
      console.error(`[accsets] selectedSession 拒绝 plat=${platform} acc=${account} lane=${lane} error=${e.message} stage=${e.stage||''} detail=${e.detail||''} exit=${Number.isInteger(e.exitCode)?e.exitCode:''} signal=${e.signal||''} timeout=${e.timeout===true}`);
      const step = {'snapshot-read':'读取会话快照','snapshot-restore':'恢复会话快照','identity-check':'核验会话身份'}[e.stage];
      const note = step && e.detail ? `${platform}${step}失败（${e.detail}）`
        : selectedScope?.kind === 'l1' ? `${platform}会话未就绪，请查看 Panel 日志`
        : '自动会话未就绪，未执行任务或切换在途账号';
      return { ok:false, error:e.message, note };
    }
  }
  if (record) record.loginAccount = user; // Credential-derived key binds the receipt; plaintext login names are not persisted.
  if (!record || record.servedAccount !== account || record.closing) return { ok: false, error: 'login-test-required', note: platform + '缺本账号已验证独立会话，未回落生产口' };
  // Reserve before the first await so cleanup cannot remove a session being verified.
  LOGIN_TEST_USES.set(key, (LOGIN_TEST_USES.get(key) || 0) + 1);
  const scope = scopeOverride || ACCOUNT_WORK.getStore();
  let held = true;
  const releaseUse = () => { if (!held) return; held = false; const n = (LOGIN_TEST_USES.get(key) || 1) - 1; if (n) LOGIN_TEST_USES.set(key,n); else LOGIN_TEST_USES.delete(key); };
  if (scope) scope.releases.push(releaseUse);
  const detachedFq = platform === '番茄' && !FQ_DOM && scope?.kind === 'l1';
  let verificationLease;
  try {
    if (detachedFq) {
      verificationLease = await reserveL1Port(scope, () => {
        const lease = acquireLease('port:' + record.port, { purpose: 'fq-session-read' });
        if (!lease) throw Error('port-busy：番茄登录窗口正被其他操作使用');
        return lease;
      });
    } else {
      await reserveL1Port(scope, () => holdWorkPort(record.port, null, scope));
    }
    if (!(await ownsLoginTestProcess(record))) return { ok: false, error: 'session-process-changed', needHuman: !automaticSession(platform), note: '登录窗口已关闭或会话进程已更换，请重新测试登录' };
    // The automatic loader just verified the native Qimao identity under this L1 worker lease.
    const verified = qimaoIdentityChecked ? { ok: true } : await verifiedLoginTestSession(record);
    if (!verified.ok && platform === '七猫' && scope?.kind === 'l1') {
      return { ok:false, error:verified.reason, port:record.port, needHuman:false,
        note:`七猫核验会话身份失败（${verified.detail || verified.reason}）` };
    }
    if (!verified.ok) return { ok: false, error: verified.reason, port:record.port, needHuman:!automaticSession(platform), note: '请在原有头窗口完成登录后重新测试；原窗口已保留，未更换端口' };
    let fqCookie;
    if (detachedFq) {
      try {
        const page = await connectSessionPage(record.port, { host: 'www.changdupingtai.com' });
        try {
          const { cookies } = await page.send('Network.getCookies', { urls: ['https://www.changdupingtai.com/novelsale/'] });
          fqCookie = cookies.map(({ name, value }) => [name, Buffer.from(value, 'utf8').toString('latin1')])
            .filter(([, value]) => !/[\x00-\x1F\x7F]/.test(value))
            .map(([name, value]) => name + '=' + value).join('; ');
        } finally { page.close(); }
      } catch {
        return { ok: false, error: 'fq-cookie-read-failed', needHuman: true, port: record.port };
      }
      if (!fqCookie) return { ok: false, error: 'fq-cookie-missing', needHuman: true, port: record.port };
    }
    return { ok: true, record, key, port: record.port, session: key.slice(0,16), lease: scope?.ports.get(record.port), fqCookie };
  } finally {
    if (verificationLease) releaseLease(verificationLease);
    if (!scope) releaseUse();
  }
}

const l4PortLeases = new Map();
const loginTestKey = (plat, slot, user, pass, account = '', legacyBid = '') => {
  const identity = [account, plat, slot || '', String(user).trim(), pass];
  if (legacyBid) identity.push(legacyBid);
  return createHash('sha256').update(identity.join('\0')).digest('hex');
};
function loginTestKeys(plat, slot, user, pass, account, bid, entries) {
  const keys = [loginTestKey(plat, slot, user, pass, account)];
  if (CUSTOMER_PANEL && !automaticSession(plat)) {
    const historicalBids = new Set([...entries.map(entry => entry.loginScope || entry.id), bid].filter(Boolean));
    for (const id of historicalBids) keys.push(loginTestKey(plat, slot, user, pass, account, id));
  }
  return keys;
}
function platformLoginScope(entry, plat) {
  return (plat === '知乎' && entry.zhLoginScope) || (plat === '九州' && entry.jzLoginScope) || entry.loginScope || entry.id;
}
async function resolveLoginTestKey(plat, slot, user, pass, account, bid) {
  const entries = CUSTOMER_PANEL && !automaticSession(plat) ? [...bSetsList(account, 'std'), ...bSetsList(account, 'nb')] : [];
  if (CUSTOMER_PANEL && plat === '知乎' && !bid && entries.some(entry => entry.zhLoginScope &&
      [entry.loginPlatforms?.知乎,entry.plats?.知乎].some(pair => pair?.account === user && pair.password === pass))) throw Error('请选择已保存的知乎投放账户');
  if (CUSTOMER_PANEL && !automaticSession(plat) && /^(?:bid|nbid)-[1-9]\d*$/.test(bid)) {
    const owner = entries.find(entry => entry.id === bid);
    const scoped = loginTestKey(plat,slot,user,pass,account,owner ? platformLoginScope(owner,plat) : bid);
    if (plat === '知乎' && owner?.zhLoginScope) return scoped;
    if (owner?.loginScope && owner.loginScope !== bid) return scoped;
    if (LOGIN_TEST_SESSIONS.has(scoped)) return scoped;
    const legacy = loginTestKey(plat,slot,user,pass,account);
    if (LOGIN_TEST_SESSIONS.has(legacy)) {
      const owners = entries.filter(entry => {
        const system = {巨量:'ocean',创量:'cl'}[plat];
        const pair = system ? entry.loginSystems?.[system] || entry.sysCred?.[system]
          : entry.loginPlatforms?.[plat] || entry.plats?.[plat];
        return pair?.account === user && pair.password === pass;
      });
      if (owners.length === 1 && owners[0].id === bid) return legacy;
    }
    return scoped;
  }
  const keys = loginTestKeys(plat, slot, user, pass, account, bid, entries);
  if (keys.length === 1) return keys[0];
  let closedKey;
  for (const key of keys) {
    const record = LOGIN_TEST_SESSIONS.get(key);
    if (!record || record.closing || record.servedAccount !== account) continue;
    if (await loginTestAlive(record.port)) {
      if (await ownsLoginTestProcess(record)) return key;
    } else {
      closedKey ||= key;
    }
  }
  // Preserve the original profile binding and port when reopening a known closed receipt.
  return closedKey || keys[0];
}
const loginTestAlive = async port => { try { const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1200) }); return r.ok; } catch { return false; } };
async function loginTestProcess(record, diagnostic) {
  const windows = process.platform === 'win32';
  return findOwnedSessionProcess({ profilePath: chromeCtl.profilePath(record.profile), port: record.port },
    {diagnostic,preferListener:windows,timeoutMs:windows ? 20000 : 8000});
}
const ownsLoginTestProcess = async record => Number.isInteger(record.chromePid) && await loginTestProcess(record) === record.chromePid;
// 2026-11-17 RCA：会话版本=跑手源码 hash，**每次调用现读**（补丁变化即失效；禁缓存）
const getCurrentSessionVersion = () => probeSessionVersion(PROJECT_ROOT);
function matchesPlatformSessionAnchor(anchor, record) {
  // Zhihu's manual login receipt stores its native user_info identity in authFingerprint.
  const identity = record.plat === '知乎' ? record.authFingerprint : record.identity;
  return Boolean(anchor && identity && String(anchor) === String(identity));
}
async function verifiedLoginTestSession(session) {
  const version = getCurrentSessionVersion();
  const candidate=session?.mode==='human'?{...session,sessionVersion:version,createdAt:Date.now()}:session;
  if (!sessionReusable(candidate, version)) return { ok: false, reason: 'session-stale' };
  if (candidate.plat === '创量') {
    if (!candidate.authProof || !String(candidate.loginAccount || '').trim()) return { ok: false, reason: 'session-auth-proof-missing' };
    const result = await probeSpawn(path.join(PROJECT_ROOT, 'runner', 'cl-keepalive.mjs'), ['--check'], {
      ACCOUNT: candidate.servedAccount, CL_PORT: String(candidate.port),
      MOBGI_CHECK_ACCOUNT: String(candidate.loginAccount).trim(),
    }, 60000);
    let receipt;
    try { receipt = JSON.parse(String(result.stdout || '').trim().split('\n').at(-1)); } catch {}
    if (result.exitCode === 0 && !result.timeout && receipt?.runner === 'cl-keepalive' && receipt.ok === true && receipt.fresh === true) return { ok: true };
    const reason = receipt?.error;
    return { ok: false, reason: ['identity-mismatch','session-expired','business-page-missing','port-unavailable'].includes(reason) ? reason : 'session-check-failed' };
  }
  const { checkVerifiedSession } = await import('../probe-session-guard.mjs');
  return checkVerifiedSession(candidate, version);
}
const ACCOUNT_SESSIONS = createSessionRuntime({root:PROJECT_ROOT,chrome:chromeCtl,records:LOGIN_TEST_SESSIONS,version:getCurrentSessionVersion,verify:record=>verifiedLoginTestSession(record),spawn:probeSpawn});
function retireLegacyAutomatic(key,old,scope) {
  if(!old || !automaticSession(old.plat) || !String(old.profile||'').startsWith('credtest-') || !scope)return;
  scope.releases.push(async()=>{
    if((LOGIN_TEST_USES.get(key)||0)>0 || LOGIN_TEST_ACTIVE.has(old.profile) || [...LOGIN_TEST_SESSIONS.values()].some(r=>r.profile===old.profile))return;
    const lease=acquireLease('port:'+old.port,{purpose:'retire-old-auto-session'});if(!lease)return;
    try{if(await ownsLoginTestProcess(old)){await chromeCtl.killPort(old.port);if(!(await loginTestAlive(old.port)))removeLoginTestProfile(old.profile);}}finally{releaseLease(lease)}
  });
}
async function publishAutomaticLogin(key, worker, plat, account, slot, credentials, authenticated, ownerDraft = '') {
  const record = {
    servedAccount:account, plat, slot, port:worker.port, profile:worker.profile, chromePid:worker.chromePid,
    mode:'automatic', form:'headless', ...authenticated.receipt, sessionVersion:getCurrentSessionVersion(),
    createdAt:Date.now(), ownerDraft, loginAccount:credentials.account,
  };
  const checked = await verifiedLoginTestSession(record);
  if (!checked.ok) return checked;
  const snapshot = await ACCOUNT_SESSIONS.capture(worker);
  writeBrowserSnapshot(PROJECT_ROOT,key,{
    ...snapshot, key, platform:plat, servedAccount:account, sessionVersion:record.sessionVersion,
    identity:record.identity, authFingerprint:record.authFingerprint, createdAt:record.createdAt,
  });
  worker.loadedKey = key;
  LOGIN_TEST_SESSIONS.set(key,record);
  refreshSessionReferences(account);
  return checked;
}
function refreshSessionReferences(account) {
  const entries=bSetsList(account,'std').concat(bSetsList(account,'nb'));
  for (const [key, record] of LOGIN_TEST_SESSIONS) {
    if (record.servedAccount !== account) continue;
    record.savedReferences = entries.filter(entry => {
      if (CUSTOMER_PANEL && record.plat === '知乎') {
        const pair = entry.loginPlatforms?.知乎;
        if (pair?.account && pair.password && loginTestKey('知乎','',pair.account,pair.password,account,platformLoginScope(entry,'知乎')) === key) return true;
      }
      const keys = sessionReferences([entry], (plat, slot, user, pass, acc) => loginTestKey(plat, slot, user, pass, acc));
      if (keys.has(key) && !(CUSTOMER_PANEL && record.plat === '知乎' && entry.zhLoginScope)) return true;
      if (!CUSTOMER_PANEL || automaticSession(record.plat)) return false;
      return sessionReferences([entry], (plat, slot, user, pass, acc) =>
        loginTestKey(plat, slot, user, pass, acc, platformLoginScope(entry,plat))).has(key);
    }).map(entry => entry.id);
  }
  LOGIN_TEST_SESSIONS.flush();
}
function removeLoginTestProfile(profile) {
  if (!/^credtest-[\p{L}\p{N}_-]+$/u.test(String(profile || ''))) return false;
  const root = path.resolve(PROJECT_ROOT), abs = path.resolve(chromeCtl.profilePath(profile));
  if (!abs.startsWith(root + path.sep)) return false;
  try { fs.rmSync(abs, { recursive: true, force: true }); return true; } catch { return false; }
}
async function closeLoginTestSessions(plat, slot, exceptKey = '', ownerDraft = '') {
  for (const [key, s] of LOGIN_TEST_SESSIONS) {
    if (s.plat !== plat || String(s.slot || '') !== String(slot || '') || key === exceptKey) continue;
    if (!ownerDraft || s.ownerDraft !== ownerDraft || s.shared || s.savedReferences?.length || s.mode==='automatic' || s.closing || LOGIN_TEST_ACTIVE.has(s.profile) || (LOGIN_TEST_USES.get(key) || 0) > 0) continue;
    s.closing = true;
    let closed = false;
    try {
      if (!(await ownsLoginTestProcess(s))) throw new Error('测试会话进程所有权已变化，未关闭');
      const r = await chromeCtl.killPort(s.port);
      if (r.status === 'alive') throw new Error('Chrome 仍存活');
      if (!removeLoginTestProfile(s.profile)) throw new Error('测试profile删除失败');
      closed = true;
    } catch (e) { console.error(`[accsets] testlogin 旧会话关闭失败（${plat}）: ${String(e && e.message || e).slice(0, 120)}`); }
    s.closing = false;
    if (closed) LOGIN_TEST_SESSIONS.delete(key);
  }
}

// ── 2026-11-19 作者令「测试登录成功→自动加入有头常驻保活」（spec §3.1 B keepAlivePass）────────────
//   只巡 human 组（automatic 有 ACCOUNT_SESSIONS 自愈）；DOWN → 同 profile 有头重拉 → 复核。
//   复核真源 = verifiedLoginTestSession → checkVerifiedSession：表内平台身份核验；表外平台（现仅九州）
//   恒返 identity-verification-unsupported → 归「只拉不核」分支（禁手写平台枚举，随真源漂移自动正确）。
//   stale（回执早于本轮 panel 启动且从未确认过 UP）不盲复活；10min 冷却 / 连续 3 次放弃；
//   在用中（USES/ACTIVE/lease 取不到）绝不重拉且不计 miss；KEEPALIVE_MS=0 关闭。
const KEEPALIVE_MS = +(process.env.KEEPALIVE_MS ?? 5 * 60 * 1000);
const KA_COOLDOWN_MS = 10 * 60 * 1000;
const KA_MAX_MISS = 3;
const ka = { bootAt: Date.now(), miss: new Map(), seenAlive: new Set(), staleLogged: new Set(), giveupLogged: new Set() };
// 重拉首页 URL（launch 末参即开该页；须停在非 login 路径供复核找页——真源参照 login-heal ADAPTERS afterUrl / 各跑手业务页）
const KA_HOME = {
  '番茄': 'https://www.changdupingtai.com/novelsale/',
  '知乎': 'https://ecom.zhihu.com/vip-apps/out-distribution/home',
  '边锋': 'https://nds.sweetystory.com/works',
  '凤凰网': 'https://cp.yc.ifeng.com/cp/',
  '巨量': 'https://business.oceanengine.com/ebp/home',
  '九州': 'https://open.duanju.com/admind/login.html',
  '点众': 'https://admin.wqxsw.com/admin/bookshort/book/channelindex',
  '七猫': 'https://new-media-fx.qimao.com/backend/summary-data',
  '掌阅': 'https://gaia.zhangyue.com/promotion-config/promotion-link-list',
  '创量': 'https://cl.mobgi.com/promotion/ad/toutiao-oc/batch',
};
async function prepareVisibleBrowser(key, record) {
  if (record.form === 'headless' && await ownsLoginTestProcess(record)) {
    try {
      const ctx = record.plat === '巨量' ? await connectSessionBrowser(record.port) : await connectSessionPage(record.port);
      try {
        if (!(await ownsLoginTestProcess(record))) throw Error('session-process-changed');
        await ctx.send('Browser.close').catch(()=>{});
      } finally { ctx.close(); }
    } catch (error) {
      if (await loginTestAlive(record.port)) throw error;
    }
    for(let i=0;i<40 && await loginTestAlive(record.port);i++) await new Promise(r=>setTimeout(r,250));
    if(await loginTestAlive(record.port)) {
      if (record.plat === '掌阅') console.error('[session-worker-lock]', JSON.stringify({
        platform:'掌阅', stage:'visible-browser', reason:'debug-port-still-listening',
        port:record.port, recordedChromePid:record.chromePid ?? null, requesterPid:process.pid,
      }));
      throw Error('session-worker-busy');
    }
  }
  if (!(await loginTestAlive(record.port))) await reopenSavedBrowser(key,record,true);
}
async function reopenSavedBrowser(key, record, headed) {
  const home = kaHomeUrl(record);
  if (!home || !fs.existsSync(chromeCtl.profilePath(record.profile))) throw Error('session-profile-missing');
  if (await loginTestAlive(record.port)) throw Error('session-port-busy');
  await chromeCtl.launchChrome(record.port, [
    '--remote-debugging-address=127.0.0.1', '--remote-debugging-port='+record.port,
    '--user-data-dir='+chromeCtl.profilePath(record.profile), '--no-first-run',
    '--no-default-browser-check', ...(headed ? [] : ['--headless=new']), home
  ]);
  for (let i=0; i<40; i++) {
    if (await loginTestAlive(record.port)) {
      const pid = await loginTestProcess(record);
      if (!pid) throw Error('session-process-changed');
      Object.assign(record,{chromePid:pid,form:headed?'headed':'headless'});
      LOGIN_TEST_SESSIONS.set(key,record);
      return;
    }
    await new Promise(resolve=>setTimeout(resolve,250));
  }
  throw Error('session-port-unavailable');
}
function kaHomeUrl(record) {
  if (record.plat === '宜阅' && record.verifiedHost) return 'https://' + record.verifiedHost + '/data'; // yyPageAuth 要求 pathname==='/data'
  return KA_HOME[record.plat] || '';
}
// 复核需 record.loginAccount（回执不持久化该字段，selectedSession 每次从档凭据回填）；
// 巡检无档上下文 → 从 savedReferences 唯一命中档回填，取不到=不复核（归 noverify，不误报 login-lost）。
function keepaliveLoginAccount(record) {
  if (record.loginAccount) return record.loginAccount;
  const cands = new Set();
  for (const id of record.savedReferences || []) {
    const e = bSetOf(id, record.servedAccount);
    if (!e) continue;
    const node = record.plat === '点众' ? (e.plats?.点众?.slots?.[record.slot || 'A']) : (e.plats?.[record.plat]);
    if (node && node.account) cands.add(node.account);
  }
  return cands.size === 1 ? [...cands][0] : '';
}
const retiredPortSessions = new Set();
async function keepaliveOne(key, record) {
  if (LOGIN_TEST_SESSIONS.get(key) !== record || retiredPortSessions.has(key)) return;
  if (CUSTOMER_PANEL && ['知乎', '凤凰网'].includes(record.plat)) return;
  if (record.mode !== 'human' || record.closing || (CUSTOMER_PANEL && record.form === 'headless')) return;
  if ((LOGIN_TEST_USES.get(key) || 0) > 0 || LOGIN_TEST_ACTIVE.has(record.profile)) return; // 在用中绝不重拉
  if (await loginTestAlive(record.port)) { ka.seenAlive.add(key); ka.miss.delete(key); return; } // UP=零动作+清冷却
  if (record.createdAt < ka.bootAt && !ka.seenAlive.has(key)) { // panel 重启前已死的回执：不盲复活（cookie 落盘不可控）
    if (!ka.staleLogged.has(key)) { ka.staleLogged.add(key); console.log(`[keepalive] stale 回执不复活 ${record.plat}@${record.port}（panel 重启前已死；请重新测试登录）`); }
    return;
  }
  const m = ka.miss.get(key);
  if (m && m.n >= KA_MAX_MISS) {
    if (!ka.giveupLogged.has(key)) { ka.giveupLogged.add(key); console.log(`[keepalive] keepalive-giveup ${record.plat}@${record.port}（连续 ${KA_MAX_MISS} 次复活失败；回执保留待人工重测）`); }
    return;
  }
  if (m && Date.now() - m.at < KA_COOLDOWN_MS) return; // 10min 冷却
  const lease = acquireLease('port:' + record.port, { purpose: 'keepalive' });
  if (!lease) return; // 用户同刻在用 → 本轮放弃不计 miss，下轮再试
  if (LOGIN_TEST_SESSIONS.get(key) !== record || record.closing || retiredPortSessions.has(key)) { releaseLease(lease); return; }
  const miss = why => { const cur = ka.miss.get(key) || { n: 0, at: 0 }; ka.miss.set(key, { n: cur.n + 1, at: Date.now() }); console.error(`[keepalive] revive-failed ${record.plat}@${record.port}: ${why}`); };
  try {
    let port = record.port;
    // 同端口优先；被占（EADDRINUSE 等）→ 随机新口回写（spec §3.1 B 步骤4：占口禁判为重拉失败）
    try { const s = net.createServer(); await new Promise((res, rej) => { s.once('error', rej); s.listen(port, '127.0.0.1', res); }); await new Promise(r => s.close(r)); }
    catch { const s = net.createServer(); await new Promise((res, rej) => { s.once('error', rej); s.listen(0, '127.0.0.1', res); }); port = s.address().port; await new Promise(r => s.close(r)); }
    if (!process.env.DISPLAY) process.env.DISPLAY = ':0'; // 有头必带（WSLg）
    await chromeCtl.ensureProfileDir(record.profile);
    const url = kaHomeUrl(record);
    const args = [
      `--remote-debugging-port=${port}`, `--user-data-dir=${chromeCtl.profilePath(record.profile)}`,
      '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--window-size=1400,900',
      '--disable-gpu', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--renderer-process-limit=2',
      ...(url ? [url] : []),
    ];
    await chromeCtl.launchChrome(port, args); // 纪律：只经 chrome-ctl，禁手搓进程
    let ready = false;
    for (let i = 0; i < 60; i++) { if (await loginTestAlive(port)) { ready = true; break; } await new Promise(r => setTimeout(r, 500)); }
    if (!ready) return miss('relaunch-timeout-30s');
    const chromePid = await loginTestProcess({ profile: record.profile, port });
    if (!chromePid) return miss('relaunch-no-pid');
    const updated = { ...record, port, chromePid };
    const loginAccount = keepaliveLoginAccount(record);
    let auth = null;
    if (loginAccount) { updated.loginAccount = loginAccount; auth = await verifiedLoginTestSession(updated); }
    if (auth && !auth.ok && auth.reason !== 'identity-verification-unsupported') {
      LOGIN_TEST_SESSIONS.set(key, updated); // 窗口在：回写进程归属（否则下次误报 session-process-changed）
      console.log(`[keepalive] keepalive-login-lost ${record.plat}@${port}（窗口已保留有头可人工登录；${auth.reason}）`); // 不计 miss、不杀窗
      return;
    }
    LOGIN_TEST_SESSIONS.set(key, updated);
    ka.miss.delete(key); ka.giveupLogged.delete(key); ka.staleLogged.delete(key); ka.seenAlive.add(key);
    const noverify = !auth || auth.reason === 'identity-verification-unsupported'; // 表外平台（九州）/无可回填账号
    console.log(`[keepalive] keepalive-revived${noverify ? '-noverify' : ''} ${record.plat}@${port}`);
  } catch (e) { miss(String((e && e.message) || e).slice(0, 120)); }
  finally { releaseLease(lease); }
}
async function keepAlivePass() {
  for (const [key, record] of [...LOGIN_TEST_SESSIONS]) {
    try { await keepaliveOne(key, record); } catch (e) { console.error(`[keepalive] 单条异常 ${record.plat}@${record.port}: ${String((e && e.message) || e).slice(0, 160)}`); } // 单条异常不阻断巡检
  }
}
if (KEEPALIVE_MS > 0) {
  setTimeout(() => { keepAlivePass().catch(() => {}); }, 60000); // 首轮 60s
  setInterval(() => { keepAlivePass().catch(() => {}); }, KEEPALIVE_MS);
}

const L1C_STATE = path.join(PROJECT_ROOT, 'runner', 'tmp', 'l1-login-state.json'); // 状态档：键=<日期>|<账号>|<平台>
const l1cToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }; // 本地日界（toISOString 是 UTC，北京 08:00 才换日 → 改本地）
const l1cKey = (date, acc, plat) => `${date}|${acc}|${plat}`;
function l1cStateRead() { try { return JSON.parse(fs.readFileSync(L1C_STATE, 'utf8')); } catch { return {}; } }
function l1cStateWrite(o) { try { fs.mkdirSync(path.dirname(L1C_STATE), { recursive: true }); fs.writeFileSync(L1C_STATE, JSON.stringify(o, null, 1)); } catch (e) { console.error('[l1c] state-write-fail: ' + String(e && e.message || e)); } }
function l1cRunBusy(pkey) { // 该平台是否有 L1 在跑（runProgress 真源）或登录作业占位
  if(pkey==='fh' && fhL1Busy)return true;
  for (const p of runProgress.values()) if (p && p.platform === pkey) return true;
  return L1C.plats.has(pkey);
}
const STAGE_SEQ = { start: 1, login: 2, search: 3, prep: 4, create: 5, verify: 6 };
// 2026-11-10 L4 进度条（作者令「L4 模仿 L1 进度条式，能看见 L4 操作步骤，有助于优化」）：
//   进度真源=cl-run4 mark() 吐的 stderr [stage] <key>，13 段=其执行顺序；纯只读展示，不影响执行/判定/写入。
//   中文名由 panel 单源下发（l4.html 只管画，避免两处文案不同源）。
const L4_STAGES = [
  ['init', '初始化'], ['nav', '导航创编页'], ['list', '扫模板·同名查重'], ['detail', '详情'],
  ['mini', '小程序'], ['panel', '开抽屉'], ['product', '选商品'], ['accrotate', '账户轮换'],
  ['ies', 'ies账号'], ['risk', '风险校验'], ['payload', '拼载荷'], ['save', '保存策略'], ['verify', '回查'],
];
const L4_STAGE_SEQ = Object.fromEntries(L4_STAGES.map(([k], i) => [k, i + 1]));
const L4_STAGE_CN = Object.fromEntries(L4_STAGES);
const l4Requests = new Map();
const l4Prog = new Map();   // key=`${acc}|${book}|${platform}|${chain}` → 在跑快照（l4Run 注册 / finally 删除 / GET /api/l4/progress 只读）

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.map': 'application/json' };

// CORS（2026-11-07 总控页 ctrl.html 跨机调用）：只回放「与本 panel 同端口的源」与 file://（origin='null'），
// 其余源不给 CORS 头（Tailnet 外的网页读不到响应）；send 全量走此口，静态与 API 一律受此闸。
function corsOrigin(o) {
  if (!o) return '';
  if (o === 'null') return o;                                // file:// 打开的总控页
  try { return String(new URL(o).port) === String(PORT) ? o : ''; } catch { return ''; }
}
function send(res, code, body, type = 'text/plain; charset=utf-8') {
  const h = { 'Content-Type': type, 'Cache-Control': 'no-store' };
  const o = corsOrigin(res.corsOrigin);
  if (o) {
    h['Access-Control-Allow-Origin'] = o;
    h['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    h['Access-Control-Allow-Headers'] = 'Content-Type';
    h['Vary'] = 'Origin';
  }
  if (res.accsetDiagnostic) {
    let result; try { result = JSON.parse(String(body)); } catch { result = { ok: false, error: 'response-format-invalid' }; }
    res.accsetDiagnostic.finish(result, code);
    if (result && typeof result === 'object' && !Array.isArray(result)) body = JSON.stringify({ ...result, requestId: res.accsetDiagnostic.requestId });
  }
  return sendResponseOnce(res, code, h, body);
}

function safeEnv(env, confirmReal) {
  const out = {};
  for (const [k, v] of Object.entries(env || {})) {
    if (!ENV_KEYS.has(k)) continue;
    let val = String(v);
    if (k === 'ATLAS_DIR' && val.startsWith('~/')) val = path.join(process.env.HOME, val.slice(2));
    out[k] = val;
  }
  // 写操作闸：未授权 → 巨量强制 DRY；宜阅去 --confirm 由 argv 清理处理
  if (!confirmReal && !out.DRY && (out.OCEAN_START_CH !== undefined || out.OCEAN_BIAO !== undefined)) out.DRY = '1';
  return out;
}

function safeArgv(argv, confirmReal, script) {
  const out = [];
  for (const a of argv || []) {
    const s = String(a);
    if (s.length > 300 || /[\n\r\0]/.test(s)) throw new Error('非法参数');
    out.push(s);
  }
  if (!confirmReal && script.endsWith('run.mjs')) {
    const i = out.indexOf('--confirm');
    if (i >= 0) out.splice(i, 1);
  }
  return out;
}

function handleRun(req, res) {
  let raw = '';
  req.on('data', c => {
    raw += c;
    if (raw.length > 2e6) { req.destroy(); }
  });
  req.on('end', () => {
    let payload;
    try { payload = JSON.parse(raw); } catch { return send(res, 400, 'bad json'); }
    const jobs = Array.isArray(payload.jobs) ? payload.jobs.slice(0, 200) : [];
    const confirmReal = payload.confirmReal === true;

    res.writeHead(200, {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no'
    });
    const emit = (type, data) => res.write(JSON.stringify({ type, data }) + '\n');

    (async () => {
      emit('warn', `共 ${jobs.length} 条任务 · ${confirmReal ? '写操作真执行' : '预演模式（DRY/停手）'}`);
      for (let i = 0; i < jobs.length; i++) {
        if (res.writableEnded || res.destroyed) break;
        const j = jobs[i];
        // 白名单校验
        if (!j || typeof j.script !== 'string' || !WHITELIST.has(j.script)) {
          emit('error', `[${i + 1}] 非白名单脚本，已拒绝`);
          continue;
        }
        const abs = path.resolve(PROJECT_ROOT, j.script);
        if (!abs.startsWith(PROJECT_ROOT + path.sep) || !fs.existsSync(abs)) {
          emit('error', `[${i + 1}] 脚本不存在`);
          continue;
        }
        let argv, env;
        try {
          argv = safeArgv(j.argv, confirmReal, j.script);
          env = safeEnv(j.env, confirmReal);
        } catch (e) {
          emit('error', `[${i + 1}] 参数校验失败: ${e.message}`);
          continue;
        }
        // 2026-10-19 remark-apply.mjs 已物理删除 → 其预演特判随之移除，仅余 run.mjs
        if (!confirmReal && j.script.endsWith('runner/run.mjs')) {
          emit('warn', `[${i + 1}] 预演模式跳过（${j.script} 无 DRY 路径，run.mjs 默认真点确定）`);
          continue;
        }
        const label = `[${i + 1}/${jobs.length}] ${j.name || j.script}${j.book && j.book !== '—' ? '《' + j.book + '》' : ''}`;
        emit('start', label + ' → node ' + j.script + ' ' + argv.map(a => JSON.stringify(a)).join(' '));

        let child;
        const code = await new Promise(resolve => {
          child = spawn(process.execPath, [abs, ...argv], {
            cwd: PROJECT_ROOT,
            env: { ...process.env, ...env },
            stdio: ['ignore', 'pipe', 'pipe']
          });
          current = child; live.add(child);
          const onLine = (buf, isErr) => {
            buf.toString('utf8').split('\n').forEach(line => {
              if (line.trim()) emit(isErr ? 'stderr' : 'stdout', line);
            });
          };
          child.stdout.on('data', b => onLine(b, false));
          child.stderr.on('data', b => onLine(b, true));
          child.on('error', e => { emit('error', 'spawn 失败: ' + e.message); resolve(-1); });
          child.on('close', c => resolve(c ?? -1));
        });
        if (current === child) current = null; live.delete(child);
        if (code === 0) emit('ok', label + ' 完成');
        else emit('error', label + ' 退出码 ' + code);
      }
      emit('done', '全部任务结束');
      res.end();
    })().catch(e => {
      emit('error', '服务异常: ' + e.message);
      res.end();
    });
  });
}

// ═══════════════════ L1 三参数真源（runner/l1-params.json · 2026-11-02 作者令）═══════════════════
// 分离出 AB 账号的 小程序/回传设置/充值配置 → 数据文件 + 本工作台矩阵页批量改。
// 红线：本服务只写 l1-params.json（数据文件，非代码非凭据）；原子写 + 值域护栏；**2026-11-13 起各机各改·不跨机同步**（作者令豁免四端核对，sync-manifest 已排除本文件）。
const L1_PARAMS_FILE = path.join(PROJECT_ROOT, 'runner', 'l1-params.json');
function l1ParamsRead() {
  // 2026-11-13 L1 配置自服务：回包附本机身份（横幅）+ 本机服务集（矩阵账号渲染）；effective 仅作者机（客户机不消费 deploy，附了=误导）
  const _ident = { machine: os.hostname(), accs: L4_ACC() };
  // 2026-11-09 客户面板「小程序的名字对应起来」：客户机显示 **account.json l1 整棵**（与 l1-params.mjs platNode 同口径=跑手真源），
  //   miniapp 缺失/平台缺节点按 account.json MINIAPP[acc][plat] 补显（同 gaia-run1「l1Miniapp 缺回落 account.MINIAPP」口径，掌阅等无 l1 节点平台也显）；
  //   机器有 customer 但 account.json 未配 → 显式空 + 说明（禁漏作者值给客户看）；作者机（无 customer）= 原读 l1-params.json 零变化。
  const cust = (MACH.machine && MACH.machine.customer) || '';
  if (customerMode() || cust) {
    const l1 = customerMode() ? apNode('l1') : null;
    if (l1 && l1.platforms) {
      const plats = JSON.parse(JSON.stringify(l1.platforms));
      const mini = apNode('MINIAPP') || {};
      for (const [a, m] of Object.entries(mini)) {
        for (const [pn, name] of Object.entries(m || {})) {
          if (!name) continue;
          if (!plats[pn]) plats[pn] = { status: 'active' };
          if (!plats[pn][a]) plats[pn][a] = {};
          if (!plats[pn][a].miniapp) plats[pn][a].miniapp = String(name);
        }
      }
      return { ok: true, exists: true, source: 'account.json', params: { platforms: plats }, ap: apShow(), ..._ident };
    }
    return { ok: true, exists: false, source: 'account.json', params: null, note: '客户参数未配置（account.json 缺 l1.platforms）——setup-params 配好后此处显示客户小程序名', ..._ident };
  }
  try { l1Reload(); return { ok: true, exists: true, params: JSON.parse(fs.readFileSync(L1_PARAMS_FILE, 'utf8').replace(/^\uFEFF/, '')), ..._ident, effective: l1DeployEffective() }; }
  catch { return { ok: true, exists: false, params: null, note: 'l1-params.json 缺失（跑手回落硬编码缺省，行为零变化）', ..._ident, effective: l1DeployEffective() }; }
}
function l1ParamsValidate(p, needMeta = true) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return 'bad-root';
  if (needMeta && (!p.meta || typeof p.meta !== 'object')) return 'missing-meta'; // 客户 params={platforms} 无 meta（2026-11-13 分流传 false）
  const plats = p.platforms;
  if (!plats || typeof plats !== 'object' || Array.isArray(plats) || !Object.keys(plats).length) return 'missing-platforms';
  let err = null;
  const walk = (o, depth) => {
    if (err) return;
    if (depth > 9) { err = 'depth>9'; return; }
    if (o === null || typeof o === 'number' || typeof o === 'boolean') return;
    if (typeof o === 'string') { if (o.length > 8000) err = 'string too long'; return; } // 2026-11-13 抬限 300→8000：平台 note 手写增补已长至 1713 字（九州），旧 300 上限=整文件保存必败（页面 save 全程 validate-fail string too long，预存缺陷非本次引入；deploy 段另有 DEPLOY_SCHEMA ≤30 字更严闸）
    if (Array.isArray(o)) { if (o.length > 50) err = 'array too long'; else o.forEach(x => walk(x, depth + 1)); return; }
    if (typeof o === 'object') {
      for (const [k, v] of Object.entries(o)) {
        if (k === '__proto__' || k === 'constructor') { err = 'bad key: ' + k; return; }
        if (!/^[A-Za-z0-9一-龥_.\-+]{1,60}$/.test(k)) { err = 'bad key: ' + k; return; }
        walk(v, depth + 1);
        if (err) return;
      }
      return;
    }
    err = 'bad type: ' + typeof o;
  };
  walk(p, 0);
  if (err) return err;
  for (const [name, node] of Object.entries(plats)) {
    if (!node || typeof node !== 'object') return 'bad-platform: ' + name;
    if (node.status !== 'active' && node.status !== 'frozen') return 'bad-status: ' + name;
  }
  const dv = l1DeployValidate(p.deploy); // 2026-11-13 deploy 段域校验（键/类型/值域/空值，与 l1-params --selftest 同源 DEPLOY_SCHEMA）
  if (dv) return dv;
  return null;
}
function l1ParamsWrite(body) {
  // 2026-11-13 客户机 L1 配置自服务（设计 docs/superpowers/specs/2026-11-13-客户机L1配置自服务-design.md）：
  //   customerMode → 分流写 account.json（五步见 l1ApWrite；旧「一律拒写」废除，因写对文件=跑手立即消费，两源分裂不成立）；
  //   机器标记客户但档案未建 → 仍拒（先 setup-params 建档）；作者机路径一字不动。
  if (customerMode()) return l1ApWrite(body);
  if (MACH.machine && MACH.machine.customer) return { error: 'customer-mode-readonly', note: '机器标记客户但 runner/account.json 未建档——先跑 node runner/setup-params.mjs 建档，再用本页改配置' };
  const p = body && body.params;
  const err = l1ParamsValidate(p);
  if (err) return { error: 'validate-fail', detail: err };
  try {
    const tmp = L1_PARAMS_FILE + '.panel-tmp';
    fs.writeFileSync(tmp, JSON.stringify(p, null, ' '), { mode: 0o600 });
    fs.renameSync(tmp, L1_PARAMS_FILE);
    return { ok: true, note: '已写入本机 runner/l1-params.json（各机各改·不跨机同步，仅本机跑手下次执行生效）', platforms: Object.keys(p.platforms) };
  } catch (e) { return { error: 'write-fail', detail: String(e.message) }; }
}
// ── 客户机写路径（写 account.json · 2026-11-13 客户机 L1 配置自服务）────────────
// 页面可读写顶层键白名单（与 l1params.html 投放卡同单）；其余档案键（商品库/模板/抖音号/出价…）页面不碰、合并也不动。
const AP_SHOW = ['HOLDER', 'EDAN_DEFAULT', 'EDAN_A_KEEP', 'EDAN_B_T1_KEEP', 'EDAN_B_OVERRIDE', 'EDAN_C_OVERRIDE', 'EDAN_NB'];
function apShow() { // GET 附带：只给页面这 7 组
  const o = {};
  for (const k of AP_SHOW) { const v = apNode(k); if (v !== undefined) { try { o[k] = JSON.parse(JSON.stringify(v)); } catch { /* 坏值跳过（页面按缺显示） */ } } }
  return o;
}
function apToDeploy(ap) { // ap 形状 → deploy 形状：复用 l1DeployValidate 的 holder/edan 域规则（与 l1-params --selftest 同源）
  const notEmptyObj = v => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length > 0;
  const dep = {};
  if (ap.HOLDER && typeof ap.HOLDER === 'object') dep.holder = ap.HOLDER;
  const ed = {};
  if (ap.EDAN_NB !== undefined) ed.NB = ap.EDAN_NB;
  const def = (ap.EDAN_DEFAULT && typeof ap.EDAN_DEFAULT === 'object') ? ap.EDAN_DEFAULT : {};
  const spec = { A: { d: def.A, keep: ap.EDAN_A_KEEP }, B: { d: def.B, keep: ap.EDAN_B_T1_KEEP, over: ap.EDAN_B_OVERRIDE }, C: { d: def.C, over: ap.EDAN_C_OVERRIDE } };
  for (const [a, m] of Object.entries(spec)) {
    const n = {};
    if (m.d !== undefined) n.default = m.d;
    if (notEmptyObj(m.keep)) n.keep = m.keep;    // 空表 {}=合法（无例外）→ 不进校验副本；合并仍按 {} 落盘
    if (notEmptyObj(m.over)) n.override = m.over;
    if (Object.keys(n).length) ed[a] = n;
  }
  if (Object.keys(ed).length) dep.edan = ed;
  return dep;
}
function apValidate(ap) {
  if (!ap || typeof ap !== 'object' || Array.isArray(ap)) return 'ap: bad-root';
  for (const k of Object.keys(ap)) if (!AP_SHOW.includes(k)) return 'ap: bad-key ' + k;
  const e = l1DeployValidate(apToDeploy(ap));
  return e ? 'ap: ' + e : null;
}
function l1ApWrite(body) {
  const p = body && body.params;
  const ap = (body && body.ap && typeof body.ap === 'object' && !Array.isArray(body.ap)) ? body.ap : {};
  const verr = l1ParamsValidate(p, false); // 客户 params={platforms}（无 meta、无 deploy）
  if (verr) return { error: 'validate-fail', detail: verr };
  const aerr = apValidate(ap);
  if (aerr) return { error: 'validate-fail', detail: aerr };
  // ① 读盘最新（禁用缓存，写前重读纪律）
  let raw0;
  try { raw0 = fs.readFileSync(AP_FILE, 'utf8'); } catch (e) { return { error: 'account-unreadable', detail: 'account.json 读不到（未建档？先跑 setup-params）：' + String(e.message) }; }
  let before; try { before = JSON.parse(raw0.replace(/^\uFEFF/, '')); } catch { return { error: 'account-json-corrupt' }; }
  if (!before || typeof before !== 'object' || Array.isArray(before)) return { error: 'account-json-corrupt', detail: '根不是对象' };
  const merged = structuredClone(before);
  // ② 合并（只碰两处）：l1.platforms 整替 + ap 顶层键覆盖。HOLDER/EDAN_DEFAULT 子键合并（页面只带本机服务集账号，防丢其它账号键）；表整替；标量覆盖
  merged.l1 = (merged.l1 && typeof merged.l1 === 'object') ? merged.l1 : {};
  merged.l1.platforms = p.platforms;
  for (const [k, v] of Object.entries(ap)) {
    if ((k === 'HOLDER' || k === 'EDAN_DEFAULT') && v && typeof v === 'object' && !Array.isArray(v)) {
      const base = (merged[k] && typeof merged[k] === 'object' && !Array.isArray(merged[k])) ? merged[k] : {};
      merged[k] = { ...base, ...v };
    } else merged[k] = v;
  }
  // ②.5 回退 MINIAPP 补显（GET 为展示把 MINIAPP 名注入过 platforms；用户未改=原样回传 → 剥回不落盘，防 MINIAPP 改名被 l1 旧拷贝盖住）
  try {
    const mini = apNode('MINIAPP') || {};
    const rawPlats = (before.l1 && before.l1.platforms) || {};
    for (const [pn, node] of Object.entries(merged.l1.platforms)) {
      for (const [a, cell] of Object.entries(node || {})) {
        if (!cell || typeof cell !== 'object' || !cell.miniapp) continue;
        const rawCell = rawPlats[pn] && rawPlats[pn][a];
        const disp = mini[a] && mini[a][pn];
        if ((!rawCell || !rawCell.miniapp) && disp && cell.miniapp === String(disp)) {
          delete cell.miniapp;
          if (!Object.keys(cell).length) delete node[a];                 // 注入造出的空账号节点一并剥
        }
      }
      if (node && !Object.keys(node).length) delete merged.l1.platforms[pn]; // 注入造出的空平台节点一并剥
    }
  } catch { /* 剥离失败=保守保留（至多一次陈旧拷贝，不阻断写入） */ }
  // ③ 齐套闸（= setup-params --check 同口径：AP_KEYS 全在 + l1.platforms + 本机服务集账号的 HOLDER/EDAN_DEFAULT + EDAN_NB——缺=跑手 import 即停问 → 拒写指路）
  const miss = AP_KEYS.filter(k => !(k in merged));
  if (!merged.l1 || !merged.l1.platforms) miss.push('l1.platforms');
  const def = (merged.EDAN_DEFAULT && typeof merged.EDAN_DEFAULT === 'object') ? merged.EDAN_DEFAULT : {};
  const hold = (merged.HOLDER && typeof merged.HOLDER === 'object') ? merged.HOLDER : {};
  for (const acc of L4_ACC()) {
    if (!String(hold[acc] || '').trim()) miss.push(`HOLDER.${acc}`);
    if (!String(def[acc] || '').trim()) miss.push(`EDAN_DEFAULT.${acc}`);
  }
  if (!String(merged.EDAN_NB || '').trim()) miss.push('EDAN_NB');
  if (miss.length) return { error: 'ap-incomplete', detail: `写入后仍缺 ${miss.length} 项：${miss.slice(0, 8).join(',')}${miss.length > 8 ? '…' : ''}——先跑 node runner/setup-params.mjs --check 补齐（页面只能改 ${AP_SHOW.length} 组键）` };
  // ④ 备份 + 原子写 0600
  const ts = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  const bak = `${AP_FILE}.bak-${ts}`;
  try {
    fs.writeFileSync(bak, raw0, { mode: 0o600 });
    const tmp = AP_FILE + '.panel-tmp';
    fs.writeFileSync(tmp, JSON.stringify(merged, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(tmp, AP_FILE);
  } catch (e) { return { error: 'write-fail', detail: String(e.message) }; }
  apReload(); // 弃缓存（页面下一次 GET 即回显新值；跑手本就每进程新读）
  // ⑤ 留痕（runner/tmp 不同步）
  try {
    const diffs = [];
    for (const [k, v] of Object.entries(ap)) {
      const o = JSON.stringify(before[k] === undefined ? null : before[k]);
      const n = JSON.stringify(v);
      if (o !== n) diffs.push(`${k}: ${o.slice(0, 140)} → ${n.slice(0, 140)}`);
    }
    const bp = (before.l1 && before.l1.platforms) || {};
    const chg = Object.keys(p.platforms).filter(pn => JSON.stringify(bp[pn] || null) !== JSON.stringify(p.platforms[pn]));
    fs.appendFileSync(path.join(PROJECT_ROOT, 'runner', 'tmp', 'ap-edit.log'),
      `${new Date().toISOString()} ap=[${diffs.join(' | ')}] platforms改=[${chg.join(',')}] bak=${path.basename(bak)}\n`);
  } catch { /* 留痕失败不阻断（写入已成功） */ }
  return { ok: true, note: `已写入本机 account.json（备份 ${path.basename(bak)}；仅本机跑手下次执行生效）`, apKeys: Object.keys(ap) };
}
// 2026-11-09 RCA 根治：SIGTERM→SIGKILL→强制结单
// 三处杀点（探针 spawn / l1Spawn / portSpawn）共用：超时 → onTerm(置 killed=true) + SIGTERM
//   → termMs 内未 close → SIGKILL → killMs 内仍未 close → onForced 强制结单（回执带 forced:true）
//   close/error 时必须 esc.clear() 清掉全部升级定时器（含嵌套层）
function killEscalate(child, { termMs = 10000, killMs = 5000, onTerm, onForced } = {}) {
  const timers = [];
  const clear = () => { for (const t of timers) clearTimeout(t); timers.length = 0; };
  const arm = timeoutMs => {
    timers.push(setTimeout(() => {
      if (onTerm) onTerm();
      try { child.kill('SIGTERM'); } catch { /* 已退 */ }
      timers.push(setTimeout(() => {
        try { child.kill('SIGKILL'); } catch { /* 已退 */ }
        timers.push(setTimeout(() => { if (onForced) onForced(); }, killMs));
      }, termMs));
    }, timeoutMs));
  };
  return { arm, clear };
}
// L1 候选探针（只读 *_LIST_TPL / 零写入审计档；一次点击一次 spawn；失败原文回，不重试不改参）
// ⚠️ 在本机执行：端口不在本机（如 B 侧口在机器1）会失败——以跑手 exit4 ID/名漂移闸为最终防线
const L1_PROBES = {
  '点众': acc => (acc === 'C' ? null : ({ cmd: 'tmp/dz-acct-params-audit.mjs', args: [], env: { AUDIT_ONLY: acc === 'B' ? 'T1B' : 'A' } })),
  '七猫': acc => ({ cmd: 'qm-run1.mjs', args: [], env: { QM_LIST_TPL: '1', ACCOUNT: acc } }),
  '知乎': acc => ({ cmd: 'zh-api.mjs', args: [], env: { ZH_LIST_OPT: '1', ACCOUNT: acc } }),
  '番茄': acc => ({ cmd: 'fq-api.mjs', args: [], env: { FQ_LIST_TPL: '1', ACCOUNT: acc } }),
  '边锋': acc => ({ cmd: 'sw-api.mjs', args: [], env: { SW_LIST_TPL: '1', ACCOUNT: acc } }),
  '掌阅': acc => ({ cmd: 'gaia-run1.mjs', args: [acc === 'B' ? '9263' : acc === 'C' ? '9303' : '9223', 'gaia.zhangyue.com', ''], env: { GAIA_LIST_TPL: '1', ACCOUNT: acc } }), // 应用空串=走 l1-params 真源（2026-11-09 新表：A/B=墨影故事会、C=青檐小说；原写死 夏叶书楼/云华书局 作废）
  '九州': acc => ({ cmd: 'jz-api.mjs', args: ['(枚举档)'], env: { JZ_LIST_TPL: '1', ACCOUNT: acc } }),
  '凤凰网': acc => ({ cmd: 'fh-api.mjs', args: [], env: { FH_LIST_TPL: '1', ACCOUNT: acc } }), // 2026-11-12：零写入枚举 充值/回传 模板（真源 l1-params.json 凤凰网节点 + config-fh.json）
};
function runL1Probe(plat, acc) {
  // ⛔ Mac 禁执行跑手（红线）：探针默认关；仅执行机上 `L1_PROBE_ALLOW=1` 启动 panel 才放行
  if (process.env.L1_PROBE_ALLOW !== '1') {
    return Promise.resolve({ ok: false, error: 'probe-disabled', note: '本机 panel 未开探针（Mac 禁执行跑手）——在执行机以 L1_PROBE_ALLOW=1 启动 panel 才可用；改值仍可正常保存，错值由跑手 exit4 漂移闸兜底' });
  }
  const mk = L1_PROBES[plat];
  if (!mk) return Promise.resolve({ ok: false, error: 'probe-not-found', available: Object.keys(L1_PROBES) });
  if (!['A', 'B', 'C'].includes(acc)) return Promise.resolve({ ok: false, error: 'bad-account' });
  const spec = mk(acc);
  if (!spec) return Promise.resolve({ ok: false, error: 'probe-not-for-c', note: `平台「${plat}」的 C 账号枚举档未接（点众 AUDIT_ONLY 仅 A/B；掌阅 2026-11-09 已接 C）——C 参数核验走跑手本体` });
  const abs = path.join(PROJECT_ROOT, 'runner', spec.cmd);
  if (!fs.existsSync(abs)) return Promise.resolve({ ok: false, error: 'probe-script-missing', cmd: spec.cmd });
  return new Promise(resolve => {
    const t0 = Date.now();
    const child = spawn(process.execPath, [abs, ...spec.args], {
      cwd: path.join(PROJECT_ROOT, 'runner'),
      env: { ...process.env, PATH: `${process.env.HOME}/.local/node25/bin:${process.env.PATH}`, ...spec.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '', err = '', killed = false;
    child.stdout.on('data', b => { out += b; if (out.length > 2e5) out = out.slice(-120000); });
    child.stderr.on('data', b => { err += b; if (err.length > 2e5) err = err.slice(-120000); });
    // 2026-11-09 RCA 根治：SIGTERM→SIGKILL→强制结单
    const esc = killEscalate(child, {
      onTerm: () => { killed = true; },
      onForced: () => {
        err += '\n[panel] SIGKILL 后子进程仍未退出，强制结单';
        resolve({ ok: false, plat, acc, exitCode: null, timeout: true, forced: true, ms: Date.now() - t0, stdout: out.slice(-12000), stderr: err.slice(-12000) });
      },
    });
    esc.arm(240000);
    child.on('close', code => { esc.clear(); resolve({ ok: code === 0, plat, acc, exitCode: code, timeout: killed, ms: Date.now() - t0, stdout: out.slice(-12000), stderr: err.slice(-12000) }); });
    child.on('error', e => { esc.clear(); resolve({ ok: false, plat, acc, error: String(e.message) }); });
  });
}

// ═══════════════════ 一阶段出参 · 六平台（2026-11-03 作者令「填书名就吐参数」；同日「其余五个平台按这个模式接入」）═══════════════════
// 页面 runner/panel/jz1.html → POST /api/jz1（同义 /api/l1out）{platform, acc, books[], confirmReal}
//   → ensure-port（保活该平台端口，九州无浏览器跳过）→ spawn 对应跑手（账号 A/B·真建链）→ 契约解析 → 启动页面/启动参数拆段
// 平台规格：2026-11-17 作者令重新接入凤凰网/宜阅；宜阅恢复 A/B 常规账户池，NB 缺参数硬停。
//   jz=九州 jz-api（纯API）／dz=点众 dz-run1（V3 l1 同参：1-2+SKIP_OCEAN+SKIP_CL+API）／qm=七猫 qm-run1（+qm-link 补取推广链接）
//   zh=知乎 zh-api／fq=番茄 fq-api3 纯fetch（2026-11-10 切档，见 fq 条目）／sw=边锋 sw-api／ga=掌阅 gaia-run1（args=端口/页面/应用/书名，应用与三参数走 l1-params 真源）—— 账号一律 env ACCOUNT 透传（跑手/网关口径一致）
// 红线：① 默认关（Mac 禁执行跑手）——执行机 L1_PROBE_ALLOW=1 才放行，同 /api/l1probe；
//       ② 写操作闸 confirmReal!==true → confirm-required，绝不静默真写；
//       ③ 非 0 退出只回原文（exit + stderr 尾），不重试不换路（铁规 1），12h 防重窗由跑手自判；
//       ④ 契约=跑手 stdout JSON（整段或逐行），原样透传，仅在缺 启动页面/启动参数 时按推广链接首个 ? 补拆。
// 2026-11-10 作者令「番茄切档+带开关」：FQ_DOM=true → 番茄回 DOM 逃生档 fq-create1（独占浏览器口）；
//   缺省（不设 FQ_RUNNER 或其它值）→ fq-api3 真·纯 fetch 档（零浏览器零端口，jz1 番茄 3 路并行）。
const FQ_DOM = process.env.FQ_RUNNER === 'fq-create1';
const L1_PLATS = {
  jz: { name: '九州', runner: 'jz-api.mjs', pkey: null, timeout: 240000, env: a => ({ ACCOUNT: a }), idEnv: 'JZ_BOOK_UID' },
  dz: { name: '点众', runner: 'dz-run1.mjs', pkey: 'dz', timeout: 600000, env: a => ({ ACCOUNT: a, DZ_STAGES: '1-2', DZ_SKIP_OCEAN: '1', DZ_SKIP_CL: '1', DZ_API: '1' }), idEnv: 'DZ_BOOK_ID' },
  qm: { name: '七猫', runner: 'qm-run1.mjs', pkey: 'qm', timeout: 360000, env: a => ({ ACCOUNT: a }), link: 'qm-link.mjs', idEnv: 'QM_BOOK_ID' },
  zh: { name: '知乎', runner: 'zh-api.mjs', pkey: 'zh', timeout: 360000, env: a => ({ ACCOUNT: a }), idEnv: 'ZH_WORK_ID' },
  // 2026-11-10 作者令「番茄切档 + 带开关」：生产档 = fq-api3 真·纯 fetch（本地签名+profile cookie，零浏览器零端口，
  //   可入多路并行 → jz1 番茄 3 路并发闸）；逃生位 `FQ_RUNNER=fq-create1` → 回落 DOM 档（独占浏览器口，jz1 闸自动回 1）。
  //   切档真源=RULES.md §2 番茄行 + memories/番茄平台.md 2026-11-10 节。
  fq: FQ_DOM
    ? { name: '番茄', runner: 'fq-create1.mjs', pkey: 'fq', timeout: 600000, env: a => ({ ACCOUNT: a }), idEnv: 'FQ_BOOK_ID' } // DOM 逃生档：独占浏览器口（2026-11-10 开关回退位）
    : { name: '番茄', runner: 'fq-api3.mjs', pkey: null, timeout: 600000, env: a => ({ ACCOUNT: a }), idEnv: 'FQ_BOOK_ID' }, // 2026-11-10 真·纯 fetch 档（零口并行）；timeout 600s 不变（跑手 FQ_BUDGET_S=540s，原 360s→600s 加固保留）
  sw: { name: '边锋', runner: 'sw-api.mjs', pkey: 'sw', timeout: 360000, env: a => ({ ACCOUNT: a }), idEnv: null }, // 边锋搜书仅 keyword、ID 直选未接线 → 不收 ID（禁静默忽略，runL1 拒收）
  // 2026-11-09 掌阅入 jz1（作者「jz1 加入平台掌阅」+ 新表=抖音小程序 墨影故事会/回传卡50%W(3121)/充值按标号）：
  //   gaia-run1 argv=端口/页面match/应用搜索词/书名 → 用 args 定规格（应用空串=走 l1-params 真源 l1Miniapp，缺文件再回落 account.MINIAPP）；
  //   书籍ID 直选未接线（同边锋）→ idEnv: null，带 ID 拒收。
  ga: { name: '掌阅', runner: 'gaia-run1.mjs', pkey: 'gaia', timeout: 360000, env: a => ({ ACCOUNT: a }), args: (a, book) => [a === 'B' ? '9263' : a === 'C' ? '9303' : '9223', 'gaia.zhangyue.com', '', book], idEnv: null },
  // 2026-11-12 凤凰网入 jz1（作者「将凤凰网加进L1,L4网页，和其他平台一样」；⚠️ 冻结期件 skill=fh-l1-nosync-trial，禁四端同步）
  //   凤凰网接受本机各账号池；原配置默认口9298，自建池走已验证的独立会话
  //   契约七键同九州/边锋（命名码 P 段=凤凰网、NB 前缀由跑手加）· ID 直选=FH_BOOK_ID
  //   ⚠️ 本组三处已两次被另一窗口的整文件保存冲掉（13:47、15:02，其为 L5/L7 开发持旧底稿）→ 第 3 次补回（15:0x）。
  //   **另一窗口保存 panel.mjs 前必须先重新读取本文件**，否则凤凰接线会反复丢失（作者已知）。
  //   2026-11-12 free 批量窗口并集合并时原样保留（作者裁决「并集推机器1、Mac 不动」）；两段式提速轮次（同日）重建并集时同样保留。
  //   2026-11-13 第 4 次被 cid-1 双池窗口整文件覆盖 → 作者裁决「并集恢复」：本 fh 组补回，cid-1 改动原样保留。
  yy: { name: '宜阅', runner: 'yy-api.mjs', pkey: 'yiyue', timeout: 600000, env: a => ({ ACCOUNT: a, YY_PORT: a === 'B' ? '9263' : a === 'C' ? '9303' : '9223' }), args: (a, book) => [book, '--confirm'], idEnv: null }, // 2026-11-19 作者令「机器C回传充值配置加入」：C 口=9303（真源 account.mjs portsFor('yiyue','C')=A+80，同掌阅先例）
  fh: { name: '凤凰网', runner: 'fh-api.mjs', pkey: 'fh', timeout: 360000, env: a => ({ ACCOUNT: a, FH_SUBMIT: '1' }), idEnv: 'FH_BOOK_ID' }, // FH_SUBMIT=1 只在「我确认真建链」闸后才 spawn（runL1 confirm-required 先拦）
};
// 端口兜底表（真源 account.mjs portsFor；import 失败时的等价缺省，一类档）
const L1_PORT_FB = { yiyue: { A: [9223], B: [9263], C: [9303] }, dz: { A: [9228, 9229], B: [9290, 9291], C: [9308, 9309] }, qm: { A: [9230], B: [9270], C: [9310] }, zh: { A: [9232], B: [9272], C: [9312] }, fq: { A: [9234], B: [9274], C: [9314] }, sw: { A: [9233], B: [9233], C: [9313] }, ga: { A: [9223], B: [9263], C: [9303] }, fh: { A: [9298], B: [9298], C: [9298] } };
async function l1Ports(pkey, acc) {
  if (!pkey) return null;
  try { const AM = await import('../account.mjs'); const ps = AM.portsFor(pkey, acc, '1'); if (Array.isArray(ps) && ps.length) return ps; } catch { /* 走兜底 */ }
  return (L1_PORT_FB[pkey] || {})[acc] || null;
}
// ── 2026-11-14 v2 探针层（acc-sets 档管理；作者令1「探针回传充值供选择」+ 令8「保存前探针账户/模板」）────
//   纪律：探针恒零写入（*_LIST_TPL / acc-set-probe 只读）；失败原文呈报禁重试禁换路（铁规 1 同款）。
const ACC_SET_PKEY = { '点众': 'dz', '七猫': 'qm', '掌阅': 'ga', '知乎': 'zh', '番茄': 'fq', '边锋': 'sw', '九州': null, '凤凰网': 'fh', '宜阅': 'yiyue' }; // null=无浏览器口（九州纯 API／凤凰配置读）
const PORT_ENV_BY_PLAT = { '七猫': 'QM_PORT', '掌阅': 'GAIA_PORT', '知乎': 'ZH_PORT', '番茄': 'FQ_PORT', '边锋': 'SW_PORT', '凤凰网': 'FH_PORT', '宜阅': 'YY_PORT' };
function probeSpawn(file, argv, env, timeoutMs) { // 独立 spawn（不进 l1Spawn 的 current/live 急停语义，互不干扰）
  return new Promise(resolve => {
    const child = spawn(process.execPath, [file, ...argv], {
      cwd: PROJECT_ROOT, env: { ...process.env, PATH: process.platform === 'win32' ? process.env.PATH : `${process.env.HOME}/.local/node25/bin:${process.env.PATH}`, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '', err = '', timedOut = false;
    child.stdout.on('data', b => { out += b; if (out.length > 2e5) out = out.slice(-120000); });
    child.stderr.on('data', b => { err += b; if (err.length > 2e5) err = err.slice(-120000); });
    const tm = setTimeout(() => { timedOut = true; try { child.kill('SIGKILL'); } catch { /* 已死 */ } }, timeoutMs);
    child.on('close', (code, signal) => { clearTimeout(tm); resolve({ exitCode: code, signal, timeout: timedOut, stdout: out, stderr: err }); });
    child.on('error', e => { clearTimeout(tm); resolve({ exitCode: -1, stdout: out, stderr: err + '\n' + String(e && e.message || e) }); });
  });
}
async function ensurePortsUp(ports, env = {}, leases = new Map()) { // 探活（2.5s，ensure-port 同口径）→ 任一 DOWN 才 spawn ensure-port.mjs 拉起；env 透传（ENSURE_FORM=headed=登录类拉有头，2026-11-16）
  if (!Array.isArray(ports) || !ports.length) return null;
  for (const port of ports) {
    if (leaseActive('port:' + port) && !ownsLease(leases.get(+port))) return { error: 'port-busy', note: `端口 ${port} 正由其他操作使用` };
    if (env.ENSURE_FORM) {
      const state = await portForm(+port);
      if (state.up && state.form !== env.ENSURE_FORM) {
        const result = await portOp(+port, env.ENSURE_FORM, leases.get(+port));
        if (!result.ok) return { error: result.error || 'port-form-failed', note: result.note };
      }
    }
  }
  const up = await Promise.all(ports.map(p => (async () => {
    try {
      const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 2500);
      const r = await fetch(`http://127.0.0.1:${p}/json/version`, { signal: ctl.signal });
      clearTimeout(tm); return !!r.ok;
    } catch { return false; }
  })()));
  if (up.every(Boolean)) return null;
  const ep = path.join(PROJECT_ROOT, 'runner', 'ensure-port.mjs');
  if (!fs.existsSync(ep)) return { error: 'ensure-port-missing', ports };
  const e = await probeSpawn(ep, ports.map(String), env, 150000);
  return e.exitCode === 0 ? null : { error: 'ensure-port-failed', ports, exitCode: e.exitCode, note: String(e.stderr || '').slice(-600) };
}
// 新增账户池只在该组账密测试成功的独立会话中枚举，禁止接管生产口或以「已登录」代替身份验证。
const AF_LOGIN_PLATS = new Set(['点众', '七猫', '知乎', '番茄', '掌阅', '凤凰网', '宜阅', '边锋']);
const ACC_PROBE_BUSY = new Set();
const LOGIN_FAIL_NOTE = '账号或密码错误（或登录被验证挡住）——有头窗已关闭，请重新输入账号密码';
async function closeHeaded(ports, leases = new Map()) { // 关有头：涉事口 headed → headless 重拉（关不掉→down）；无头/已关=零动作
  const out = [];
  for (const p of (Array.isArray(ports) ? ports : [])) {
    if (!p) continue;
    try {
      const st = await portForm(Number(p));
      if (!(st && st.up)) { out.push(`${p}:已关`); continue; }
      if (st.form === 'headed') { const r = await portOp(Number(p), 'headless', leases.get(+p)); out.push(`${p}:${(r && r.ok) ? '已关有头' : String((r && r.note) || '关失败').slice(0, 40)}`); }
      else out.push(`${p}:本就无头`);
    } catch (e) { out.push(`${p}:关异常`); }
  }
  return out.join(' · ');
}
// Only wait before a runner starts. The existing owner always keeps its lease.
async function reserveL1Port(scope, reserve) {
  if (scope?.kind !== 'l1') return reserve();
  const deadline = Date.now() + 60000;
  while (true) {
    if (scope.cancelled?.()) throw Error('cancelled：等待端口期间请求已取消');
    try { return reserve(); }
    catch (error) {
      if (!String(error.message).startsWith('port-busy') || Date.now() >= deadline) throw error;
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
}
async function selectedAutomaticTicket(entry,platform,node,anchor,slot,recover) {
  const key = await resolveLoginTestKey(platform,slot,node.account,node.password,entry.acc,entry.id);
  const record = LOGIN_TEST_SESSIONS.get(key);
  if (!record || record.closing || record.servedAccount !== entry.acc || record.plat !== platform ||
      (record.slot || '') !== slot || !matchesPlatformSessionAnchor(anchor,record)) throw Error('login-test-required');
  const verify = () => verifyAutomaticTicket(loadAutomaticTicket(PROJECT_ROOT,key,platform,entry.acc,anchor),node.account);
  let identity;
  try { identity = await verify(); }
  catch (e) {
    if (!recover || !(e.code === 'ENOENT' || ['ticket-expired','ticket-owner-mismatch','dz-owner-mismatch'].includes(e.message))) throw e;
    await ACCOUNT_SESSIONS.load(key,node,ACCOUNT_WORK.getStore(),{force:true});
    identity = await verify();
  }
  return {key,identity,port:LOGIN_TEST_SESSIONS.get(key).port};
}

async function selectedZhTicket(entry,node,migrate) {
  const key = await resolveLoginTestKey('知乎','',node.account,node.password,entry.acc,entry.id);
  const record = LOGIN_TEST_SESSIONS.get(key);
  if (!record || record.closing || record.servedAccount !== entry.acc || record.plat !== '知乎' ||
      !matchesPlatformSessionAnchor(node.idAnchor,record)) throw Error('zh-ticket-login-required');
  try {
    await verifyZhTicket(loadZhTicket(PROJECT_ROOT,key,entry.acc,node.idAnchor));
  } catch (e) {
    if (e.code !== 'ENOENT' || !migrate) throw e;
    holdWorkPort(record.port);
    if (!(await loginTestAlive(record.port)) || !(await ownsLoginTestProcess(record))) throw Error('zh-ticket-login-required');
    await captureZhTicket(PROJECT_ROOT,key,record);
  }
  return key;
}

async function selectedFhTicket(entry, node, migrate) {
  const key = await resolveLoginTestKey('凤凰网', '', node.account, node.password, entry.acc, entry.id);
  const record = LOGIN_TEST_SESSIONS.get(key);
  if (!record || record.closing || record.mode !== 'human' || record.plat !== '凤凰网' ||
      record.servedAccount !== entry.acc || !matchesPlatformSessionAnchor(node.idAnchor, record)) throw Error('login-test-required');
  try {
    await checkSavedFhTicket(PROJECT_ROOT, key, entry.acc, node.idAnchor);
  } catch (e) {
    if (!migrate || !(e.code === 'ENOENT' || ['fh-ticket-expired', 'fh-ticket-mismatch'].includes(e.message))) throw e;
    holdWorkPort(record.port);
    if (!(await loginTestAlive(record.port))) {
      if (e.code !== 'ENOENT') throw e;
      await reopenSavedBrowser(key, record, false);
    }
    if (!(await ownsLoginTestProcess(record))) throw Error('session-process-changed');
    await captureFhTicket(PROJECT_ROOT, key, record);
  }
  return key;
}

async function selectedYyTicket(entry, node, recover) {
  const key = await resolveLoginTestKey('宜阅','',node.account,node.password,entry.acc,entry.id);
  const record = LOGIN_TEST_SESSIONS.get(key);
  if (!node.idAnchor || !record || record.closing || record.plat !== '宜阅' ||
      record.servedAccount !== entry.acc || String(record.identity) !== String(node.idAnchor)) throw Error('login-test-required');
  const verify = async () => {
    const auth = yySnapshotAuth(readBrowserSnapshot(PROJECT_ROOT,key),entry.acc,node.idAnchor);
    await verifyYyTicket(auth,node.idAnchor);
  };
  try { await verify(); }
  catch (e) {
    if (!recover || !(e.code === 'ENOENT' || ['yy-snapshot-mismatch','yy-ticket-missing','yy-ticket-expired','yy-identity-mismatch'].includes(e.message))) throw e;
    await ACCOUNT_SESSIONS.load(key,node,ACCOUNT_WORK.getStore(),{force:true});
    await verify();
  }
  return key;
}

async function selectedJzTicket(account,key,expectedAnchor = '') {
  const record=LOGIN_TEST_SESSIONS.get(String(key||''));
  if(!record || record.closing || record.servedAccount!==account || record.plat!=='九州') {
    throw Object.assign(Error('jz-login-test-required'),{needHuman:true});
  }
  let unavailable = false;
  const fetcher = async (...args) => {
    try {
      const response = await fetch(...args);
      unavailable = response.status === 408 || response.status === 429 || response.status >= 500;
      return response;
    } catch (error) { unavailable = true; throw error; }
  };
  try {
    const verified = await verifyJzSessionTicket({...record,key},PROJECT_ROOT,{fetcher,timeoutMs:4500});
    if (expectedAnchor && verified.identity.wechatAppId !== String(expectedAnchor)) throw Error('jz-ticket-invalid');
  } catch {
    throw Object.assign(Error(unavailable ? 'jz-ticket-check-unavailable' : 'jz-ticket-invalid'),
      {needHuman:!unavailable,port:record.port});
  }
  return {record,file:jzSessionFile(PROJECT_ROOT,key)};
}
// Cache status is derived only from saved account-set references, never arbitrary drafts.
async function l1cSavedJz(account) {
  const keys=new Set();
  for(const entry of bSetsList(account,'std').concat(bSetsList(account,'nb'))){
    if(entry.acc!==account)continue;
    const key=String(entry.plats?.九州?.sessionKey||'');if(key)keys.add(key);
  }
  if(!keys.size)return {ok:true,alive:false,needHuman:true,error:'jz-login-test-required',detail:'九州需先在账户档测试登录并保存；缓存检查不会另开扫码窗口'};
  if(keys.size!==1)return {ok:true,alive:false,needHuman:true,error:'session-selection-required',detail:'多个已保存九州会话，需在账户档明确选择；缓存检查不会猜选最近会话'};
  try {
    await selectedJzTicket(account,[...keys][0]);
    return {ok:true,alive:true,needHuman:false,ports:[],detail:'九州已保存票据和平台身份通过 HTTP 核验'};
  } catch (error) {
    const needHuman = error.needHuman === true;
    return {ok:true,alive:false,needHuman,error:error.message,detail:needHuman
      ? '请在所选账户档重新扫码' : '九州票据暂时无法核验'};
  }
}
async function accSetProbeLogin(plat, account, creds, ports) {
  if (process.env.L1_PROBE_ALLOW !== '1') return { ok: false, error: 'probe-disabled', note: '本机未开放跑手执行' };
  if (!AF_LOGIN_PLATS.has(plat)) return { ok: true, skipped: true, ports, note: `${plat}沿用扫码/验证码/IP免登方式` };
  const requestedSlot = plat === '点众' && /^[AB]$/.test(String(creds && creds.slot || '').toUpperCase()) ? String(creds.slot).toUpperCase() : '';
  const slots = plat === '点众' ? (requestedSlot ? [requestedSlot] : ['A', 'B']) : [''];
  const verified = [], sessions = [], identities = [];
  for (const slot of slots) {
    const c = slot ? ((creds.slots || {})[slot] || {}) : creds;
    const key = await resolveLoginTestKey(plat, slot, String(c.account || '').trim(), String(c.password || ''), account, creds.bid);
    let session = LOGIN_TEST_SESSIONS.get(key);
    if(session && automaticSession(plat)){const old=session;try{session=await ACCOUNT_SESSIONS.load(key,c,ACCOUNT_WORK.getStore());retireLegacyAutomatic(key,old,ACCOUNT_WORK.getStore());}catch(e){return {ok:false,error:e.message,note:'自动登录或恢复未通过，未读取候选'};}}
    if(session)holdWorkPort(session.port);
    if (session) session.loginAccount = String(c.account || '').trim();
    const alive = !!session && await loginTestAlive(session.port);
    // 2026-11-17 RCA：复用闸加 sessionReusable（sessionVersion=源码现读 hash）——版本过期=拒绝复用；
    //   存活但过期的现场不摘牌不 kill 不删 profile（防损坏现场），只回 session-stale 指路重测。
    if (!session || !alive || !(session.mode==='human'||sessionReusable(session, getCurrentSessionVersion()))) {
      console.log(`[accsets] candidate-session ${plat}${slot ? ':' + slot : ''}: ${!session ? 'receipt-missing' : !alive ? 'port-closed' : 'source-stale'}`);
      if (session && !alive && session.mode!=='human') LOGIN_TEST_SESSIONS.delete(key);
      if (session && alive) return { ok: false, error: 'session-stale', note: '先关闭旧测试会话并重新测试登录（旧会话版本与当前源码不一致，拒绝复用）' };
      return { ok: false, error: 'login-test-required', note: `${plat}${slot ? '槽' + slot : ''}的测试登录会话不存在或已关闭，请用当前账号密码重新测试登录后再刷新候选` };
    }
    if (!(await ownsLoginTestProcess(session))) return { ok: false, error: 'session-process-changed', note: '测试会话进程归属已变化；已保留填写内容，请重新测试登录' };
    const auth = await verifiedLoginTestSession(session);
    if (!auth.ok) return { ok: false, error: auth.reason, note: '测试登录会话未通过当前认证检查；不自动重登、不继续探针，请重新测试登录' };
    verified.push(session.port);
    identities.push(String((plat === '知乎' ? session.authFingerprint : session.identity) || ''));
    sessions.push(key.slice(0, 16));
  }
  return { ok: true, ports: verified, sessions, identities, note: `已在所填账号的测试登录会话中探针${plat === '点众' ? '（槽A/B独立）' : ''}` };
}
function selectedAppTypeEnv(platform, route) {
  if (route !== 'wechat' && route !== 'douyin') return {};
  const wechat = route === 'wechat';
  if (platform === '凤凰网') return { FH_APP_TYPE: wechat ? '微信' : '抖音' };
  if (platform === '番茄') return { FQ_APP_TYPE: wechat ? '12' : '8' };
  if (platform === '宜阅') return { YY_APP_TYPE: wechat ? '1' : '2' };
  const name = { 七猫: 'QM_PLATFORM', 知乎: 'ZH_ROUTE_APP_TYPE', 掌阅: 'GAIA_APP_TYPE' }[platform];
  return name ? { [name]: wechat ? '微信小程序' : '抖音小程序' } : {};
}
async function accSetProbePlat(plat, miniapp, account = 'B', opts = {}) {
 // 凤凰只读探针读取当前人工登录会话的实时表单选项，保留禁自动填登。
 // B 账号单平台候选探针（点众=双槽两口，其余=单口；九州/凤凰无口）
  // 2026-11-16 作者令「先选账号再选小程序，回传和充值必须在指定的账号中探针」：spawn 前拒（账号空）→ 不白跑枚举档；
  //   番茄 2026-11-17 作者令「人工登陆即可」→ 撤 whoami-pending 前拒，身份豁免由 whoamiGate 内处理
  // 2026-11-17 令⑨：点众账号行删除 → 账号改由槽提供，body.loginAccounts={A,B} 优先（顶层 loginAccount=槽推导值兜底）
  const accsIn = (opts.loginAccounts && typeof opts.loginAccounts === 'object') ? opts.loginAccounts : {};
  const loginAccount = String(opts.loginAccount || '').trim() || String(accsIn.A || accsIn.B || '').trim();
  const idAnchor = opts.idAnchor === undefined ? null : opts.idAnchor;
  if (plat !== '九州' && !loginAccount) return { ok: false, plat, error: 'account-required', note: '先选账号才能刷新候选（账号优先级大于小程序，作者令 2026-11-16）' };
  if (plat === '点众') {
    for (const s of ['A', 'B']) if (!String(accsIn[s] || '').trim() || !String((opts.loginPasswords || {})[s] || '')) return { ok: false, plat, error: 'credentials-required', note: `点众槽${s}必须先填写账号和密码，禁止沿用旧回传/充值配置` };
  } else if (plat !== '九州' && !String(opts.loginPassword || '')) {
    return { ok: false, plat, error: 'credentials-required', note: `${plat}必须先填写账号和密码，禁止沿用旧回传/充值配置` };
  }
  const pkey = ACC_SET_PKEY[plat];
  let ports = pkey && !AF_LOGIN_PLATS.has(plat) ? (await l1Ports(pkey, account)) : null;
  if (ports) { const er = await ensurePortsUp(ports); if (er) return { ok: false, plat, ...er }; }
  const slotCreds = {};
  for (const s of ['A', 'B']) {
    const a = String(((opts.loginAccounts || {})[s]) || '').trim();
    const w = String((opts.loginPasswords || {})[s] || '');
    if (a || w) slotCreds[s] = { account: a, password: w };
  }
  const lg0 = await accSetProbeLogin(plat, account, { account: loginAccount, password: String(opts.loginPassword || ''), bid: opts.bid, slots: slotCreds }, ports);
  if (!lg0.ok) return { ok: false, plat, ...lg0 };
  ports = lg0.ports;
  const fallbackSession = plat === '边锋' ? createHash('sha256').update(`${plat}|${account}|${loginAccount}`).digest('hex').slice(0, 16) : '';
  const one = async extra => {
    try { return { ok: true, c: await paramsProbe(plat, extra) }; }
    catch (e) { return { ok: false, e: String((e && e.message) || e) }; }
  };
  // 2026-11-14 v3（小程序先行令）：回传/充值候选按所选小程序分域（番茄 FQ_APP_NAME / 知乎 ZH_APP / 掌阅 GAIA_APP / 七猫 QM_APP）
  const mp = String(miniapp || '').trim();
  const mpEnv = selectedAppTypeEnv(plat, opts.route);
  if (mp) {
    if (plat === '番茄') mpEnv.FQ_APP_NAME = mp;
    else if (plat === '知乎') mpEnv.ZH_APP = mp;
    else if (plat === '掌阅') mpEnv.GAIA_APP = mp;
    else if (plat === '七猫') {
      mpEnv.QM_APP = mp;
      if (opts.qmSelection) mpEnv.QM_SELECTION = JSON.stringify(opts.qmSelection);
    }
    else if (plat === '宜阅') mpEnv.YY_APP = mp;
    else if (plat === '凤凰网') {mpEnv.FH_APP = mp;if(opts.fhScope)mpEnv.FH_SCOPE=JSON.stringify(opts.fhScope);const anchor=lg0.identities?.[0]||opts.idAnchor;if(anchor)mpEnv.FH_ID_ANCHOR=String(anchor);}
  }
  if (plat === '点众') { // 双槽：槽A=中短口 / 槽B=超短口（L1_PORT_FB 顺序 [9290,9291]）
    const slots = {}; const ancIn = (idAnchor && typeof idAnchor === 'object') ? idAnchor : {}; const ancOut = {};
    for (const [i, s] of ['A', 'B'].entries()) {
      const p = (ports || [])[i];
      if (!p) return { ok: false, plat, error: 'no-port', slot: s };
      const r = await one({ ACCOUNT: account, DZ_PORT: String(p), ...mpEnv });
      if (!r.ok) return { ok: false, plat, slot: s, error: 'probe-failed', note: r.e };
      slots[s] = r.c;
      // 每槽一核验一锚（锚模式）：身份=该口建链页隐藏位 admin_id；不符/读不到 → 拒探（禁猜放行）
      const g = whoamiGate('点众', String(accsIn[s] || loginAccount || ''), String((r.c && r.c.whoami) || ''), ancIn[s]);
      if (!g.ok) return { ok: false, plat, slot: s, ...g };
      ancOut[s] = g.anchor != null ? g.anchor : String(ancIn[s] || '');
    }
    return { ok: true, plat, shape: 'slots', slots, anchor: ancOut, prelogin: lg0.skipped ? String(lg0.note || '') : String(lg0.note || '登录段已跑') }; // 锚恒回传（客户端存草稿、随保存落档）；prelogin=登录段证据（回显给作者核「探在测试登录的账号内」）
  }
  const extra = { ACCOUNT: account, ...mpEnv, ...(fallbackSession ? { L1_PROBE_SESSION: fallbackSession } : {}), ...(lg0.sessions ? { L1_PROBE_SESSION: lg0.sessions[0], L1_LOGIN_ACCOUNT: loginAccount, L1_LOGIN_PASSWORD: String(opts.loginPassword || '') } : {}) };
  if (PORT_ENV_BY_PLAT[plat] && ports && ports[0]) extra[PORT_ENV_BY_PLAT[plat]] = String(ports[0]);
  if (plat === '七猫') extra.QM_ID_ANCHOR = String(lg0.identities?.[0] || '');
  if (plat === '知乎') extra.ZH_ID_ANCHOR = String(lg0.identities?.[0] || '');
  if (plat === '宜阅') extra.YY_ID_ANCHOR = String(lg0.identities?.[0] || idAnchor || '');
  if(plat==='九州'){try{const selected=await selectedJzTicket(account,opts.sessionKey);extra.JZ_SESSION_FILE=selected.file;extra.JZ_APP_NAME=mp;}catch(e){return {ok:false,error:e.message,needHuman:e.needHuman===true,port:e.port}}}
  // v3 硬闸（指令③）：候选按应用分域的四平台，未选小程序禁刷回传/充值（客户端门控的服务端兜底）
  if (!mp && ['番茄', '知乎', '掌阅', '七猫', '宜阅', '凤凰网'].includes(plat)) {
    return { ok: false, plat, error: 'miniapp-required', note: '先选小程序才能刷新回传/充值候选（候选按应用分域）——点「刷新小程序」选定后重试' };
  }
  const r = await one(extra);
  if (!r.ok) return { ok: false, plat, error: 'probe-failed', note: r.e };
  // 2026-11-16 账号核验（spawn 后带实读身份复核；边锋同源直比、其余锚模式、九州/凤凰豁免——真源 acc-sets.whoamiGate）
  const g = plat==='九州' ? {ok:!!r.c?.whoami,anchor:String(r.c?.whoami||'')} : whoamiGate(plat, loginAccount, String((r.c && r.c.whoami) || ''), idAnchor);
  if (!g.ok) return { ok: false, plat, ...g };
  return { ok: true, plat, shape: 'flat', ...r.c, ...(g.anchor != null ? { anchor: g.anchor } : {}), prelogin: lg0.skipped ? String(lg0.note || '') : String(lg0.note || '登录段已跑') };
}
async function accSetProbeMiniapp(plat, account = 'B', opts = {}) {
 // 凤凰小程序由已配置 B 分销会话的实时作用域确认，禁借静态候选冒充新账号。
 // v3 小程序候选探针（零写入；点众=L1 不绑且账号捆绑 → 探针层显式拒，走 probeAcct）
  // 2026-11-16 作者令「先选账号再选小程序」：spawn 前拒（账号空）→ 核验语义与 tpl 探针同口径；
  //   番茄 2026-11-17 作者令「人工登陆即可」→ 撤 whoami-pending 前拒，身份豁免由 whoamiGate 内处理
  const loginAccount = String(opts.loginAccount || '').trim();
  const idAnchor = opts.idAnchor === undefined ? null : opts.idAnchor;
  if (plat !== '九州' && !loginAccount) return { ok: false, plat, kind: 'miniapp', error: 'account-required', note: '先选账号才能刷新小程序候选（账号优先级大于小程序，作者令 2026-11-16）' };
  if (plat !== '九州' && !String(opts.loginPassword || '')) return { ok: false, plat, kind: 'miniapp', error: 'credentials-required', note: `${plat}必须先填写账号和密码，禁止沿用旧小程序配置` };
  const pkey = ACC_SET_PKEY[plat];
  let ports = pkey && !AF_LOGIN_PLATS.has(plat) ? (await l1Ports(pkey, account)) : null;
  if (ports) { const er = await ensurePortsUp(ports); if (er) return { ok: false, plat, ...er }; }
  const lg1 = await accSetProbeLogin(plat, account, { account: loginAccount, password: String(opts.loginPassword || ''), bid: opts.bid }, ports);
  if (!lg1.ok) return { ok: false, plat, kind: 'miniapp', ...lg1 };
  ports = lg1.ports;
  const extra = { ACCOUNT: account, ...selectedAppTypeEnv(plat, opts.route), ...(plat === '边锋' ? { L1_PROBE_SESSION: createHash('sha256').update(`${plat}|${account}|${loginAccount}`).digest('hex').slice(0, 16) } : {}), ...(lg1.sessions ? { L1_PROBE_SESSION: lg1.sessions[0], L1_LOGIN_ACCOUNT: loginAccount, L1_LOGIN_PASSWORD: String(opts.loginPassword || '') } : {}) };
  if (PORT_ENV_BY_PLAT[plat] && ports && ports[0]) extra[PORT_ENV_BY_PLAT[plat]] = String(ports[0]);
  if (plat === '七猫') extra.QM_ID_ANCHOR = String(lg1.identities?.[0] || '');
  if (plat === '知乎') extra.ZH_ID_ANCHOR = String(lg1.identities?.[0] || '');
  if (plat === '宜阅') extra.YY_ID_ANCHOR = String(lg1.identities?.[0] || idAnchor || '');
  if(plat==='九州'){try{const selected=await selectedJzTicket(account,opts.sessionKey);extra.JZ_SESSION_FILE=selected.file;}catch(e){return {ok:false,error:e.message,needHuman:e.needHuman===true,port:e.port}}}
  try {
    if(plat==='凤凰网' && (lg1.identities?.[0]||idAnchor))extra.FH_ID_ANCHOR=String(lg1.identities?.[0]||idAnchor);
    const rr = await paramsProbeMiniapp(plat, extra); // 2026-11-16 契约改 {cands, whoami}（旧数组形兼容）
    if (plat === '七猫' && extra.QM_PLATFORM && rr.appPlatform !== extra.QM_PLATFORM) {
      return { ok: false, plat, kind: 'miniapp', error: 'qm-app-platform-mismatch', note: `未核实七猫「${extra.QM_PLATFORM}」列表，已拦截本次候选` };
    }
    const cands = rr && rr.cands ? rr.cands : rr;
    const g = whoamiGate(plat, loginAccount, String((rr && rr.whoami) || ''), idAnchor);
    if (!g.ok) return { ok: false, plat, kind: 'miniapp', ...g };
    const appType = extra.GAIA_APP_TYPE;
    const miniapp = appType ? cands.filter(item => item.类型 === appType) : cands;
    if (plat === '凤凰网' && extra.FH_APP_TYPE === '微信' && !miniapp.length) {
      const groups = Array.isArray(rr.platformGroups) ? rr.platformGroups.filter(Boolean).join('、') : '';
      return { ok:false, plat, kind:'miniapp', error:'fh-wechat-apps-empty', note:'当前凤凰网账号没有可选的微信小程序' + (groups ? '。平台返回的分组：' + groups : '。平台未返回分组') };
    }
    return { ok: true, plat, kind: 'miniapp', miniapp, ...((rr.appPlatform || extra.FH_APP_TYPE || appType) && { appPlatform: rr.appPlatform || extra.FH_APP_TYPE || appType }), prelogin: lg1.note, ...(g.anchor != null ? { anchor: g.anchor } : {}) };
  } catch (e) {
    return { ok: false, plat, kind: 'miniapp', error: 'probe-failed', note: String((e && e.message) || e) };
  }
}
async function accSetProbeAcct(plat, account = 'B', opts = {}) { // 2026-11-14 点众令「账号和小程序捆绑」：绑定账号列表（账号→昵称→小程序），零写入
  if (plat !== '点众') return { ok: false, plat, kind: 'acct', error: 'acct-not-supported', note: '账号枚举仅点众接线（其余平台走 miniapp 候选）' };
  const slot = /^[AB]$/.test(String(opts.slot || '').toUpperCase()) ? String(opts.slot).toUpperCase() : '';
  if (!slot) return { ok: false, plat, kind: 'acct', error: 'slot-required', note: '点众小程序必须选择槽A或槽B分别刷新' };
  const loginAccounts = opts.loginAccounts || {};
  const loginPasswords = opts.loginPasswords || {};
  if (!String(loginAccounts[slot] || '').trim() || !String(loginPasswords[slot] || '')) return { ok: false, plat, kind: 'acct', error: 'credentials-required', note: `点众槽${slot}必须先填写账号和密码，禁止沿用旧小程序绑定` };
  const ports = null;
  const lg = await accSetProbeLogin(plat, account, { slot, account: loginAccounts[slot], password: loginPasswords[slot], slots: { [slot]: { account: loginAccounts[slot], password: loginPasswords[slot] } } }, ports);
  if (!lg.ok) return { ok: false, plat, kind: 'acct', ...lg };
  const p = lg.ports[0];
  try {
    const accounts = await paramsProbeAcct(plat, { ACCOUNT: account, ...(p ? { DZ_PORT: String(p) } : {}) });
    return { ok: true, plat, kind: 'acct', slot, accounts };
  } catch (e) {
    return { ok: false, plat, kind: 'acct', error: 'probe-failed', note: String((e && e.message) || e) };
  }
}
/** 2026-11-16 作者令「在保存档前输入巨量和创量账户密码，保存建链后可延用到L4建策略」：
 *  保存档前登录段——档 sysCred 两值齐才登（缺省/没填=零动作，老档逐字节现行为）：
 *    创量 cl → ensure 创量 B 口（L4_PORTS.B[0]=9265）→ spawn cl-keepalive（MOBGI_USER/PASS 所给账密：
 *      探活+按所给账号串行换票；所给账号≠端口锚定账号会被防串号闸拦=预期停问）；
 *    巨量 ocean → ensure 巨量 B 一类口（portsFor('ocean','B','1')=9287，headed 由 ensure 自补 DISPLAY）→
 *      spawn ocean-login（OCEAN_USER/PASS 覆盖位）。
 *  任一步 exit≠0 → {ok:false} 拒存（原文呈报禁换路，铁规 1 同款）；全过 → {ok:true, note}。
 *  凭据值只进子进程 env，不入日志、不入回包。 */
async function accSetPreLogin(e, leases = new Map()) {
  // Save validates explicitly tested scratch sessions. It never logs in or changes a production port.
  const sessions = {};
  for (const [key, platform] of [['cl','创量'], ['ocean','巨量']]) {
    if (key === 'ocean' && e.libIn === false) continue;
    const selected = await selectedSession(platform, e.acc, e.sysCred?.[key], '', leases._scope, e.id);
    if (!selected.ok) return { ...selected, stage: platform };
    sessions[key] = selected;
    leases.set(selected.port, selected.lease);
  }
  return { ok: true, sessions, note: '已复核独立测试会话；生产口未登录或切换' };
}
// ── 档分商品表（2026-11-16 v3 池三形态分表令）────────────────────────────────────
//   入库=是 && libId && std 链 → 保存时按档库重导商品表快照；L4 组合账按档分表+分账本（l4Run/state/reset 同源）。
//   台账/快照=各机各账（禁互推防串账）；换库=旧表旧账本 .bak-<ts> 后重导、账本重置。
const accSetLibFile = (acc, id) => path.join(PROJECT_ROOT, 'runner', 'assets', `accset-lib-${String(acc).toLowerCase()}-${id}.tsv`);

// L4 ledger scope helpers: shared state/reset contract, tested with injected ledger boundaries.
function l4LedgerScope(input, combo, advertiserIds, selectedEntry) {
  return resolveL4LedgerScope({ acc: input.acc || L4_ACC()[0] || '', chain: input.chain || 'std', set: input.set || '', advertiserIds }, {
    root: PROJECT_ROOT, servedAccounts: L4_ACC(), lookup: selectedEntry ? () => selectedEntry : input.cid ? (id, acc, chain) => deliveryCidEntry(bSetOf(id, acc, chain), input.cid) : bSetOf, comboFiles: combo.comboFiles, requireBindings:CUSTOMER_PANEL,
  });
}
const publicLedgerScope = scope => ({ acc: scope.acc, chain: scope.chain, set: scope.set, ...(scope.cid && {cid:scope.cid}) });
function publicComboStats(stats) {
  const result = {};
  for (const key of ['mode', '商品表行', '剔除已用', '可用商品', '抖音号数', '抖音号轴', '容量', '模板占用', '已分配', '运行中', '成功', '失败作废', '历史pending', '历史used', '已退回', '剩余']) {
    if (Object.hasOwn(stats, key)) result[key] = stats[key];
  }
  if (stats.next) result.next = { p: stats.next.p, d: stats.next.d };
  return result;
}
function l4LedgerMetadata(acc) {
  return { acc, accs: L4_ACC(), customer: (MACH.machine && MACH.machine.customer) || '', role: resolveRole({ machine: MACH.machine }),
    accLabels: accLabels(), accountSets: L4_ACC().filter(accSetsSupported),
    l4Routes: acc === 'B' && !customerMode() ? ['zy', 'legacy'] : ['zy'], maxConc: l4PoolSize(), fqMode: FQ_DOM ? 'dom' : 'fetch3' };
}
function l4LedgerState(input, combo, rotate) {
  let scope = l4LedgerScope(input, combo);
  const custom = scope.entry && !scope.entry.builtin;
  let accountPoolStatus = null;
  if (scope.accountPool.applicable) {
    const status = rotate.status(scope.acc, scope.accountPool.set || undefined, custom ? { poolRows: scope.entry.pool } : {});
    if (scope.combo.boundAxis) {
      const nextId = scope.accountPool.mode === 'reuse' ? status.nextCycleId : status.nextRotateId;
      scope = l4LedgerScope(input, combo, nextId ? [nextId] : []);
    }
    accountPoolStatus = { mode: scope.accountPool.mode, pool: status.pool, used: status.used,
      remaining: scope.accountPool.mode === 'reuse' ? null : status.remaining };
    if (Number.isFinite(status.next)) accountPoolStatus.next = status.next;
    if (Number.isFinite(status.allocated)) accountPoolStatus.allocated = status.allocated;
  }
  return { ok: true, ...l4LedgerMetadata(scope.acc), scope: publicLedgerScope(scope),
    ...publicComboStats(combo.stats(scope.combo)), accountPoolStatus,
    l4Routes: custom ? ['zy'] : l4LedgerMetadata(scope.acc).l4Routes,
    nbExclude: scope.chain === 'nb' && Array.isArray(scope.combo.exclude) ? scope.combo.exclude.slice() : [] };
}
function l4LedgerReset(input, combo, rotate) {
  const scope = l4LedgerScope(input, combo);
  const target = String(input.target || '');
  if (!['axis', 'account'].includes(target)) return { ok: false, error: 'bad-reset-target', note: '须明确选择 axis 或 account，本次未重置' };
  if (target === 'account' && !scope.accountPool.applicable) return { ok: false, error: 'account-reset-not-applicable', scope: publicLedgerScope(scope), note: '当前账号/链/档没有账户轮换账，本次未重置默认 NB 账户账' };
  const response = { ok: true, acc: scope.acc, chain: scope.chain, set: scope.set, scope: publicLedgerScope(scope), target, combo: [], accLedger: null };
  if (target === 'axis') {
    const reset = combo.resetAxis(scope.combo.ledger);
    const publicReset = { skipped: reset.skipped === true, backupCreated: !!reset.backup };
    if (reset.before) publicReset.before = { p: reset.before.p, d: reset.before.d };
    if (reset.after) publicReset.after = { p: reset.after.p, d: reset.after.d };
    response.combo.push(publicReset);
  } else {
    const reset = rotate.resetLedger(scope.acc, scope.accountPool.set || undefined);
    response.accLedger = { skipped: reset.skipped === true, backupCreated: !!reset.backup, clearedEntries: Number(reset.clearedEntries || 0) };
  }
  return response;
}
function l4LedgerFailure(error) {
  const code = String(error?.code || '');
  return { ok: false, error: /^[a-z][a-z0-9-]{0,79}$/.test(code) ? code : 'ledger-unavailable',
    note: '当前账号/链/档的账本或配置不可用；本次没有回落或重置其他账本' };
}
// End L4 ledger scope helpers.
function accSetStrategyPlatforms(entry) {
  return accSetConfiguredPlatforms(entry.plats, entry.acc, entry.chain);
}
async function accSetSaveProbes(e, leases = new Map(), tested = null, cidOnly = false, verifiedCid = null, diagnostic) { // 保存前门——不过不落盘
  diagnostic?.stage('delivery-session');
  const selected = tested?.sessions?.cl || await selectedSession('创量', e.acc, e.sysCred?.cl, '', leases._scope);
  if (!selected.ok) return selected;
  const clp = String(selected.port);
  const ep = null; // 通用 ensure-port（9265 经 port-40→START[9225] 克隆路；l6-ensure9251 只管 9225/9226/9251 不适用）
  if (ep) return { ok: false, error: ep.error || 'ensure-port-failed', note: `创量口 ${clp} 拉起失败：${String(ep.note || ep.stderrTail || '').slice(-500)}——停问作者，禁换路` };
  const ts = `${Date.now()}-${process.pid}`;
  const run = async (kind, payload, label) => {
    diagnostic?.stage({accounts:'delivery-accounts',tpls:'delivery-templates',products:'delivery-products',awemes:'delivery-awemes'}[kind]);
    const f = path.join(PROJECT_ROOT, 'runner', 'tmp', `acc-set-probe-${kind}-${ts}.json`);
    fs.writeFileSync(f, JSON.stringify(payload), { mode: 0o600 });
    const r = await probeSpawn(path.join(PROJECT_ROOT, 'runner', 'acc-set-probe.mjs'), [kind, f, clp], { ACCOUNT: e.acc }, 240000);
    try { fs.unlinkSync(f); } catch { /* 清理失败无害 */ }
    const result = r.exitCode === 0 ? {ok:true} : {ok:false,error:r.timeout ? 'operation-timeout' : 'probe-infra-failed',
      stage:label,exitCode:r.exitCode,note:String(r.stderr || '').slice(-800)};
    diagnostic?.child(r,result);
    if (!result.ok) return result;
    let j; try { j = JSON.parse(String(r.stdout || '').trim()); } catch { return { ok: false, error: 'probe-output-unparsable', stage: label, note: String(r.stdout || '').slice(-400) }; }
    return { ok: true, j };
  };
  // ②-a 账户探针 + 池三形态解析（只ID/只名称/名称,ID → resolved 完整两值，名称=advertiser_nick 自动正名）
  let accounts;
  if (verifiedCid) {
    e.pool = verifiedCid.pool;
    e.awemeBindings = verifiedCid.awemeBindings;
  } else {
    const a = await run('accounts', Array.isArray(e.pool) ? e.pool : [], 'accounts');
    if (!a.ok) return { ...a, note: `巨量账户探针失败(${a.stage} exit=${a.exitCode})：${a.note || ''}` };
    if (a.j.ambiguous && a.j.ambiguous.length) {
      return { ok: false, error: 'probe-ambiguous-accounts', ambiguous: a.j.ambiguous, note: `池内名称撞名（同名 >1 个账户）：${a.j.ambiguous.map(x => `${x.name}×${x.candidates.length}`).join('、')}——写「名称,广告ID」或只写 ID 指定，禁猜禁任取` };
    }
    if (a.j.missing && a.j.missing.length) return { ok: false, error: 'probe-missing-accounts', missing: a.j.missing, note: `池内 ${a.j.missing.length} 个账户在巨量不存在/不可见：${a.j.missing.slice(0, 10).join(',')}${a.j.missing.length > 10 ? '…' : ''}——停问作者修池，禁保存` };
    if (a.j.renamed && a.j.renamed.length) console.error(`[accsets] 池名称正名（以 advertiser_nick 为准）：${a.j.renamed.slice(0, 5).map(x => `${x.from}→${x.to}`).join('、')}${a.j.renamed.length > 5 ? '…' : ''}`);
    e.pool = a.j.resolved;   // 完整两值落盘（下游 cl-acc-rotate name/id 硬校验天然满足）
    const vp = validatePool(e.pool);
    if (vp) return { ok: false, error: 'acc-set-rejected', note: `池解析后严校验未过：${vp}` };
    accounts = a.j;
  }
  if (cidOnly) return verifyBindings(true);
  // ②-b 创量九平台模板已建（常规/NB同口径）
  const names = accSetStrategyPlatforms(e).map(p => String((e.clTpl || {})[p] || ''));
  const t = await run('tpls', names, 'tpls');
  if (!t.ok) return { ...t, note: `创量模板探针失败(${t.stage} exit=${t.exitCode})：${t.note || ''}` };
  if (t.j.missing && t.j.missing.length) return { ok: false, error: 'probe-missing-tpls', missing: t.j.missing, note: `创量未建策略模板：${t.j.missing.join('、')}——先在创量按「链+平台+面板」建好（如 ${names[0]}）再保存` };
  if (e.route === 'wechat') {
    const invalid = names.filter(name => !t.j.bindings?.some(binding => binding.requestedName === name && binding.wholePromotionLink === true));
    if (invalid.length) return { ok:false, error:'wechat-template-path-mode', note:'微链路模板须在创量将路径参数设置为「手动填写」和「按商品」：' + invalid.join('、') };
  }
  // ③ 商品库（2026-11-17 作者令⑦「是否入库都必填商品库ID + 保存档模板前探针创量账户确认该库是否存在」）：
  //    恒跑 products 探针（用已 prelogin 的创量账户/创量口）→ 0 行或库不存在 = 拒存并提示；std 链再写档分商品表（L4 轮换按档表），NB 只验不写（商品=入库书行 1:1）
  let lib = null;
  const libId = String(e.libId || '').trim();
  if (!libId) return { ok: false, error: 'lib-id-missing', note: '商品库ID 必填（2026-11-17 作者令⑦：入库=是/否都要）' };
  {
    const pr = await run('products', { libId }, 'products');
    if (!pr.ok) return { ...pr, note: `商品库探针失败(${pr.stage} exit=${pr.exitCode})：${pr.note || ''}` };
    if (!pr.j.rows || !pr.j.rows.length) return { ok: false, error: 'probe-lib-empty', note: `商品库ID ${libId} 不存在或商品 0 行——请核对创量商品库ID后重试（保存前必探，2026-11-17 作者令⑦）` };
    lib = { libId, total: pr.j.rows.length, rows: pr.j.rows };
  }
  const verified = verifiedCid
    ? {ok:true, count:eligibleAwemes(e.awemeBindings, e.pool.map(row => row.id)).length}
    : await verifyBindings(e.chain === 'std');
  if (!verified.ok) return verified;
  return { ok:true, accounts, tpls:t.j, lib, counts:{accounts:e.pool.length,products:lib.total,awemes:verified.count} };

  async function verifyBindings(requireCommon) {
    const bindings = {};
    const ids = e.pool.map(row => row.id);
    for (let i = 0; i < ids.length; i += 3) {
      const result = await run('awemes', ids.slice(i, i + 3), 'awemes');
      if (!result.ok) return { ...result, note:'抖音号绑定查询失败：' + result.note };
      Object.assign(bindings, result.j.bindings);
    }
    const count = requireCommon ? eligibleAwemes(bindings, ids).length :
      new Set(Object.values(bindings).flat().map(row => row.id)).size;
    if (!count) return { ok:false, error:'no-common-aweme', note:'所选广告账户没有共同绑定的抖音号，请核对投放账户池' };
    e.awemeBindings = bindings;
    return { ok:true, count };
  }
}
function l1Spawn(file, argv, env, timeout, onChunk) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [file, ...argv], {
      cwd: PROJECT_ROOT,
      env: cleanL1BusinessEnv({ ...process.env, PATH: `${process.env.HOME}/.local/node25/bin:${process.env.PATH}` }, env),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    current = child; live.add(child);
    let out = '', err = '', killed = false;
    child.stdout.on('data', b => { out += b; if (out.length > 2e5) out = out.slice(-120000); try { onChunk && onChunk('stdout', b); } catch { /* 进度回调不许影响主流程 */ } });
    child.stderr.on('data', b => { err += b; if (err.length > 2e5) err = err.slice(-120000); try { onChunk && onChunk('stderr', b); } catch { /* 进度回调不许影响主流程 */ } });
    // 2026-11-09 RCA 根治：SIGTERM→SIGKILL→强制结单
    const esc = killEscalate(child, {
      onTerm: () => { killed = true; },
      onForced: () => {
        err += '\n[panel] SIGKILL 后子进程仍未退出，强制结单';
        current = null; live.delete(child);
        resolve({ exitCode: null, timeout: true, forced: true, stdout: out, stderr: err });
      },
    });
    esc.arm(timeout);
    child.on('close', code => { esc.clear(); current = null; live.delete(child); resolve({ exitCode: code, timeout: killed, forced: false, stdout: out, stderr: err }); });
    child.on('error', e => { esc.clear(); current = null; live.delete(child); resolve({ exitCode: -1, timeout: false, forced: false, stdout: out, stderr: err + '\n' + String(e.message) }); });
  });
}
// 契约解析：括号配对提取 stdout 里全部顶层 {...} 段逐段解析（2026-11-03 修点众双槽输出：
//   点众双槽连跑=两段 pretty JSON，原「整段 parse + 逐行 parse」双双失败 → contract=null 误判失败；
//   括号扫描兼容 单行JSON（九州/知乎/番茄/边锋）/ 单段 pretty（七猫）/ 多段 pretty（点众）/ 日志混排）
// 返回：1 段=对象（向后兼容），>1 段=数组（点众双槽，逐槽出参），0 段=null
function pickContract(stdout) {
  const t = String(stdout || '').trim();
  if (!t) return null;
  const segs = [];
  let depth = 0, start = -1, inStr = false, esc = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') { if (depth === 0) start = i; depth++; }
    else if (ch === '}') { depth--; if (depth === 0 && start >= 0) { segs.push(t.slice(start, i + 1)); start = -1; } }
  }
  const hits = [];
  for (const s of segs) {
    try {
      const o = JSON.parse(s);
      // 2026-11-09 扩键（design §4.3 必改点）：入库契约键=书名/商品行ID/商品行名/复用（ocean-add emitIngest）——
      //   原白名单只认 L1 三键（命名码/推广ID/推广链接ID），不扩键=入库成功恒判失败
      if (o && typeof o === 'object' && !Array.isArray(o) && (o['命名码'] || o['推广ID'] || o['推广链接ID'] || o['商品行ID'] !== undefined)) hits.push(o);
    } catch { /* 非契约段（探针/杂讯 JSON）跳过 */ }
  }
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) return hits;
  return null;
}
// 启动页面/启动参数：缺失或空值则按推广链接首个 ? 补拆（已有非空值=原样，九州自出/点众 B 档列表直读）
// 2026-11-03 修：点众 A 档契约带 `启动页面:''`（A 列表无此两列，跑手直读为空）——原条件 `!== undefined`
//   把空串当已有值跳过拆分 → 网页出参两键空；改为「有非空值才跳过」，空串同样按推广链接补拆。
function injectSplit(c) {
  if (!c || !c['推广链接']) return c;
  const cur = c['启动页面'];
  if (cur !== undefined && String(cur).length > 0) return c;
  const s = String(c['推广链接']), i = s.indexOf('?');
  const page = i < 0 ? s : s.slice(0, i);
  const params = i < 0 ? '' : s.slice(i + 1);
  const out = {};
  for (const [k, v] of Object.entries(c)) {
    if (k === '启动页面' || k === '启动参数') continue; // 原键为空值 → 一律用拆分结果（否则空串会覆盖回写）
    out[k] = v;
    if (k === '推广链接') { out['启动页面'] = page; out['启动参数'] = params; }
  }
  return out;
}
// 2026-11-09 多路并行：探活+ensure-port 段进程内互斥（并发请求同刻触发 ensure 会互踩拉起），只串行这一小段
let ensureChain = Promise.resolve();
function ensureExclusive(fn) {
  const p = ensureChain.then(fn, fn);
  ensureChain = p.then(() => {}, () => {});
  return p;
}
// 宜阅旧跑手共享浏览器会话；跨页面请求也按平台串行，失败不会自动补跑。
const l1PlatformTails = new Map();
let l1StopGeneration = 0;
let fhL1Busy = false;
function runL1(platform, acc, books, confirmReal, chain, accSet, disconnected = () => false, instanceId, cidIds) {
  const generation = l1StopGeneration;
  const cancelled = () => disconnected() || generation !== l1StopGeneration;
  const run = async () => {
    const gate = acquireLease('accset:' + acc, { purpose: 'l1-start' });
    if (!gate) return { ok: false, error: 'accset-busy', note: '账户档正在保存，本次未启动建链' };
    let readLease;
    try { readLease = acquireLease('l1:' + acc + ':' + randomUUID(), { purpose: 'l1' }); } finally { releaseLease(gate); }
    if (!readLease) return { ok: false, error: 'l1-lease-failed' };
    try { return await withAccountWork(acc, 'l1', () => {
      ACCOUNT_WORK.getStore().cancelled = cancelled;
      return runL1Once(platform, acc, books, confirmReal, chain, accSet, instanceId, cidIds);
    }); } finally { releaseLease(readLease); }
  };
  const dispatch = async () => {
    if (cancelled()) return { ok:false, error:'cancelled', note:'等待执行期间请求已取消' };
    if (platform !== 'fh') return run();
    if (ACC_PROBE_BUSY.has('凤凰网')) return {ok:false,error:'probe-busy',note:'凤凰网正在登录或获取候选，请等待结束'};
    fhL1Busy = true;
    try { return await run(); } finally { fhL1Busy = false; }
  };
  // 番茄纯 fetch 的会话读取已有 ensureExclusive，取完即释放；建链本身可并行。
  if (platform === 'fq' && !FQ_DOM) return dispatch();
  // 掌阅和宜阅的内置档共用同一浏览器口；其余平台各自排队，跨页面也生效。
  const key = platform === 'yy' ? 'ga' : platform;
  const previous = l1PlatformTails.get(key) || Promise.resolve();
  const result = previous.then(dispatch);
  const tail = result.then(() => {}, () => {});
  l1PlatformTails.set(key, tail);
  return result.finally(() => {
    if (l1PlatformTails.get(key) === tail) l1PlatformTails.delete(key);
  });
}
function l1DeliveryCheck(entry, platform) {
  const platformName = Object.hasOwn(L1_PLATS, platform) ? L1_PLATS[platform].name : '';
  const binding = entry?.templateBindings?.[platformName];
  if (!platformName || !entry || entry.builtin || entry.pendingLibId !== undefined ||
      !/^\d{6,24}$/.test(String(entry.libId || '')) ||
      binding?.route !== 'zy' || !binding.strategyId || !entry.clTpl?.[platformName] ||
      binding.requestedName !== entry.clTpl[platformName] ||
      (entry.route === 'wechat' && binding.wholePromotionLink !== true)) {
    return {ok:false,error:'delivery-assets-unverified',note:'请先完成「策略模板与商品库校验」并保存，再生成参数'};
  }
  if (entry.libIn === false &&
      !fs.existsSync(accSetLibFile(entry.acc, poolStorageKey(entry)))) {
    return {ok:false,error:'delivery-assets-unverified',note:'排列组合缺少已校验的商品表，请重新完成「策略模板与商品库校验」'};
  }
  return {ok:true};
}

async function runL1Once(platform, acc, books, confirmReal, chain, accSet, instanceId, cidIds) {
  const ch = chain === 'nb' ? 'nb' : 'std'; // 2026-11-03 作者令 NB 并入本页：nb → env 注入 L1_CHAIN=nb（跑手据此 E段/充值/回传走 NB 档；缺省 std 零变化）
  // 2026-11-14 作者令清理：C·常规 cid-1/cid-2 选池闸与注入整体移除（C 回退 cid-1 原配置缺省）；
  //   accSet 形参保留——B 档行级池只认 L1 行载荷（2026-11-14 作者令「L1 绑池、L4 只选路」），B 门见下
  let l1Set = '';
  // 2026-11-14 B·投放账户档 v2（作者令八条改版；std 沿「必选无缺省」、NB 可选=原 spec 必选只对 B·常规）：
  //   B·std 必须显式给注册档（bid-1 原配置 / bid-N 自建档，链须 std）；缺/非法/链不符 → acc-set-required 早拒（零副作用）
  //   B·nb 可选：未选=现 NB 行为（不进档分支）；选了必须是注册 nbid-N（链须 nb）→ 注入跑手
  //   合法值经两处 env spread 透传（主跑手 + 七猫 qm-link 补跑）
  if (CUSTOMER_PANEL && !accSet) return { ok: false, error: 'acc-set-required', note: '请先创建并选择本机账户档' };
  if (accSetsSupported(acc) && ch === 'std' && (acc === 'B' || accSet)) {
    const s = String(accSet || '').trim();
    if (!bSetOf(s, acc, 'std')) {
      return { ok: false, error: 'acc-set-required', note: '常规建链接必须先选账户池 bid-1（原配置）或自建档 bid-N（无缺省）——请在 jz1「常规·账户池」选中后重发；新档在「档管理」里建' };
    }
    l1Set = s;
  }
  if (accSetsSupported(acc) && ch === 'nb') {
    const s = String(accSet || '').trim();
    if (s) {
      if (!bSetOf(s, acc, 'nb')) {
        return { ok: false, error: 'acc-set-required', note: 'NB 账户档须为注册的 nbid-N（或不选=现 NB 行为）——回 jz1「NB·账户档」组选中后重发；新档在「档管理」里建' };
      }
      l1Set = s;
    }
  }
  // 2026-11-09 C·NB 平台闸撤除（design §3）：七猫/番茄/九州 NB 充值值已到（l1-params.json + account.L1_NB_TPL.C）
  //   → 六平台全放（原「仅 点众/知乎/边锋」闸删除）；缺值/未接线由跑手层停问（l1NbTplOf 缺值、
  //   fq-create1 五值守卫=番茄 NB 第二批小改前的预期态），禁编造禁回落
  if (process.env.L1_PROBE_ALLOW !== '1') {
    return { ok: false, error: 'run-disabled', note: '本机 panel 未开放跑手执行（Mac 禁执行跑手红线）——在执行机以 L1_PROBE_ALLOW=1 启动 panel 才可用' };
  }
  // 2026-11-16 作者令①互斥闸：该平台登录缓存刷新/探活在途 → 拒收（禁与登录作业同平台并发）
  if (L1C.plats.has(platform)) return { ok: false, error: 'login-refresh-running', note: `平台「${L1_PLATS[platform] ? L1_PLATS[platform].name : platform}」正在登录缓存刷新，等它完成再跑 L1` };
  if (!confirmReal) return { ok: false, error: 'confirm-required', note: '真建链是写操作，需勾选「我确认真建链」后重发' };
  const selectedEntry = l1Set ? bSetOf(l1Set, acc, ch) : null;
  if (selectedEntry && !selectedEntry.builtin && poolInstance(selectedEntry) !== (instanceId || 'legacy:' + l1Set)) {
    return { ok:false, error:'acc-set-deleted', note:'原档位已删除，请重新选择账户档' };
  }
  if (windowsCustomer && !selectedEntry?.deliveryPreset) return { ok: false, error: 'delivery-preset-required', note: '请在投放账户中填写投手名称' };
  if (selectedEntry && !selectedEntry.builtin && L1_PLATS[platform] &&
      (!accSetConfiguredPlatforms(selectedEntry?.plats, acc, ch).includes(L1_PLATS[platform].name) ||
       !platformLoginConfigured(selectedEntry, L1_PLATS[platform].name))) {
    return { ok: false, error: 'platform-set-not-configured', note: `账户档 ${l1Set} 未配置 ${L1_PLATS[platform].name}` };
  }
  if (!L1_PLATS[platform]) return { ok: false, error: 'bad-platform', available: Object.keys(L1_PLATS) };
  if (windowsCustomer || CUSTOMER_PANEL) {
    const delivery = l1DeliveryCheck(selectedEntry, platform);
    if (!delivery.ok) return delivery;
  }
  if (platform === 'yy' && !['A', 'B'].includes(acc)) return { ok: false, error: 'platform-not-served', note: '宜阅只恢复已有 A/B 参数；本机账号尚未配置，禁借用其他账号' };
  if (platform === 'yy' && ch === 'nb') return { ok: false, error: 'platform-chain-not-configured', note: '宜阅 NB 回传/充值参数尚未配置，禁止回落常规链' };
  if (platform === 'yy' && l1Set && !bSetOf(l1Set, acc, ch)?.builtin) {
    const yn = bSetOf(l1Set, acc, 'std')?.plats?.宜阅;
    if (!yn || !yn.miniapp || !yn.callback?.id || !yn.recharge?.id) return { ok: false, error: 'platform-set-not-configured', note: '此账户池尚未配置宜阅；先测试登录、选择小程序和回传充值、保存后再建链' };
  }
  if (!['A', 'B', 'C'].includes(acc)) return { ok: false, error: 'bad-account', note: '账号只认 A / B / C（2026-11-08 机器C 转正令接 C）' };
  const spec = L1_PLATS[platform];
  const abs = path.join(PROJECT_ROOT, 'runner', spec.runner);
  if (!fs.existsSync(abs)) return { ok: false, error: 'script-missing', cmd: spec.runner };
  // 2026-11-09 书籍ID 直选预检：不支持 ID 的平台（边锋）带 ID → 拒收停问，禁静默忽略
  if (!spec.idEnv && books.some(b => String(b.id || '').trim())) return { ok: false, error: 'id-not-supported', platform, note: `${spec.name} 搜书仅支持书名（ID 直选未接线）——去掉书籍ID 或换平台后重发` };
  // 端口保活（ensure-port：探活+按需拉起；九州 pkey=null 跳过）——拉不起来=不带病跑跑手
  const activeCids = [];
  if (windowsCustomer || CUSTOMER_PANEL) {
    if (!Array.isArray(cidIds) || !cidIds.length || cidIds.some(id => typeof id !== 'string') || new Set(cidIds).size !== cidIds.length) {
      return { ok:false, error:'cid-required', note:'请至少选择一个已核验的 CID' };
    }
    const targets = selectedEntry?.route==='wechat' ? cidIds.filter(id=>id!==selectedEntry.orangeSeedCid) : cidIds;
    if (!targets.length) return {ok:false,error:'cid-target-required',note:'首投 CID 由 L4 自动使用，请选择复用橙子页的目标 CID'};
    for (const id of targets) {
      const entry = deliveryCidEntry(selectedEntry, id);
      if (!entry) return { ok:false, error:'cid-stale', note:'CID 不属于当前 BID 或登录账号已变更，请重新核验' };
      activeCids.push(makeRunContext(entry, { id:l1Set, acc, chain:ch, platform:spec.name }).public);
    }
  }
  const selectedContext = l1Set ? makeRunContext(selectedEntry, { id: l1Set, acc, chain: ch, platform: spec.name }) : null;
  let phoenixEnv = {}, selectedPorts = null;
  if (selectedContext) {
    const node = selectedContext.entry.plats[spec.name];
    if (platform === 'dz') {
      selectedPorts = [];
      for (const slot of ['A', 'B']) {
        const expected = String(node.slots?.[slot]?.idAnchor || node.idAnchor?.[slot] || '').trim();
        if (!/^\d+$/.test(expected)) return { ok: false, error: 'identity-anchor-required', note: `点众槽${slot}缺实读admin_id锚，请先测试登录并保存该槽配置` };
        if (CUSTOMER_PANEL && process.env.DZ_WRITE_UI !== '1') {
          try {
            const {key,port} = await selectedAutomaticTicket(selectedEntry,'点众',node.slots[slot],expected,slot,true);
            Object.assign(phoenixEnv,{['DZ_TICKET_'+slot]:key,['DZ_PORT_'+slot]:String(port),['DZ_VERIFIED_SESSION_'+slot]:key.slice(0,16),['DZ_ID_ANCHOR_'+slot]:expected});
            continue;
          } catch (e) { return {ok:false,error:e.message,note:'点众槽 '+slot+' 未通过账号和归属核验'}; }
        }
        const session = await selectedSession('点众', acc, node.slots?.[slot], slot);
        if (!session.ok) return session;
        if (String(session.record.identity || '') !== expected) return { ok: false, error: 'account-mismatch', note: `点众槽${slot}验证会话与本行档身份不符，未启动跑手` };
        selectedPorts.push(session.port);
        Object.assign(phoenixEnv, { ['DZ_PORT_' + slot]: String(session.port), ['DZ_VERIFIED_SESSION_' + slot]: session.session, ['DZ_ID_ANCHOR_' + slot]: expected });
      }
    } else if (platform === 'jz') {
      if (CUSTOMER_PANEL && node.sessionKey !== jzSessionKey(acc, platformLoginScope(selectedEntry,'九州'))) return { ok: false, error: 'jz-login-test-required', note: '请用本档测试九州登录并保存' };
      if (!node.idAnchor) return { ok: false, error: 'identity-anchor-required', note: '九州账户档缺已核验的身份锚，未启动建链' };
      let selected;try{selected=await selectedJzTicket(acc,node.sessionKey,node.idAnchor);}catch(e){return {ok:false,error:e.message,needHuman:e.needHuman===true,port:e.port}}
      phoenixEnv={JZ_SESSION_FILE:selected.file,JZ_APP_NAME:node.miniapp||''};
    } else if (platform === 'ga' && CUSTOMER_PANEL && process.env.GAIA_API !== '0' && process.env.GAIA_API_SUBMIT !== '0') {
      try {
        const {key,identity} = await selectedAutomaticTicket(selectedEntry,'掌阅',node,node.idAnchor,'',true);
        selectedPorts = [];
        phoenixEnv = { GAIA_TICKET_KEY:key,GAIA_TICKET_UID:identity,L1_PROBE_SESSION:key.slice(0,16) };
      } catch (e) { return {ok:false,error:e.message,note:'掌阅登录身份未通过核验'}; }
    } else if (platform === 'zh' && CUSTOMER_PANEL) {
      try {
        const key = await selectedZhTicket(selectedEntry,node,true);
        selectedPorts = [];
        phoenixEnv = { ZH_TICKET_KEY:key, ZH_ID_ANCHOR:String(node.idAnchor), L1_PROBE_SESSION:key.slice(0,16) };
      } catch (e) { return {ok:false,error:e.message,note:'知乎身份未核验通过，请检查当前档登录状态'}; }
    } else if (platform === 'fh' && CUSTOMER_PANEL) {
      try {
        const key = await selectedFhTicket(selectedEntry, node, true);
        selectedPorts = [];
        phoenixEnv = { FH_TICKET_KEY:key, L1_PROBE_SESSION:key.slice(0,16) };
      } catch (e) { return {ok:false,error:e.message,note:'凤凰网账户票据未通过核验'}; }
    } else if (platform === 'yy' && CUSTOMER_PANEL) {
      try {
        const key = await selectedYyTicket(selectedEntry,node,true);
        selectedPorts = [];
        phoenixEnv = { YY_TICKET_KEY:key, YY_VERIFIED_SESSION:'1', YY_ID_ANCHOR:String(node.idAnchor), L1_PROBE_SESSION:key.slice(0,16) };
      } catch (e) { return {ok:false,error:e.message,note:'宜阅登录身份未通过核验，未建链'}; }
    } else {
      const detachedFq = platform === 'fq' && !FQ_DOM;
      const select = () => selectedSession(spec.name, acc, node, '', null, l1Set);
      const session = detachedFq ? await ensureExclusive(select) : await select();
      if (!session.ok) return session;
      if (['qm', 'ga', 'zh', 'yy'].includes(platform) && !matchesPlatformSessionAnchor(node.idAnchor, session.record)) return { ok: false, error: 'account-mismatch', note: '所选档的实际身份锚与验证会话不符，请重新测试并保存；未启动建链' };
      if (platform === 'sw' && String(node.account || '').toLowerCase() !== String(session.record.identity || '').toLowerCase()) return { ok: false, error: 'account-mismatch', note: '边锋实际身份与所填账号不符，未启动建链' };
      selectedPorts = detachedFq ? [] : [session.port];
      const portKey = { qm:'QM_PORT', ga:'GAIA_PORT', zh:'ZH_PORT', fq:'FQ_PORT', sw:'SW_PORT', fh:'FH_PORT', yy:'YY_PORT' }[platform];
      if (!portKey) return { ok:false,error:'identity-verification-unsupported' };
      phoenixEnv = { [portKey]: String(session.port), L1_PROBE_SESSION: session.session, L1_LOGIN_ACCOUNT: node.account, L1_LOGIN_PASSWORD: node.password };
      if (detachedFq) {
        phoenixEnv = { L1_PROBE_SESSION: session.session, FQ_VERIFIED_COOKIE_B64: Buffer.from(session.fqCookie, 'latin1').toString('base64') };
      } else if (platform === 'fq') {
        phoenixEnv.FQ_PROFILE = chromeCtl.profilePath(session.record.profile);
      }
      if (platform === 'yy') Object.assign(phoenixEnv,{YY_VERIFIED_SESSION:'1',YY_ID_ANCHOR:String(node.idAnchor)});
      if (platform === 'qm') phoenixEnv.QM_ID_ANCHOR = String(node.idAnchor);
      if (platform === 'fh') Object.assign(phoenixEnv, { FH_APP: node.miniapp, FH_SCOPE: JSON.stringify(node.fhScope), FH_ID_ANCHOR: String(node.idAnchor || session.record.identity || '') });
    }
  }
  Object.assign(phoenixEnv, selectedAppTypeEnv(spec.name, selectedContext?.entry.route));
  const ports = selectedPorts || (selectedContext ? null : await l1Ports(spec.pkey, acc));
  for (const port of ports || []) await reserveL1Port(ACCOUNT_WORK.getStore(), () => holdWorkPort(port));
  if (ports && !selectedContext) {
    const er = await ensureExclusive(async () => {
    // 2026-11-05 提速（作者令「ensure-port 改只在 DOWN 时才跑」）：原每批固定 spawn 一次 ensure-port 子进程
    //   （node 启动 + import account.mjs + 逐口探活 ≈1~2s 白开销；端口已 UP 时纯浪费）。现先在本进程内探活，
    //   探活口径与 ensure-port.mjs `probe()` 逐字一致（GET /json/version、2.5s 超时）→ 全 UP 就直接跳过子进程。
    //   任一 DOWN → 照旧 spawn ensure-port 拉起并硬校验（拉不起来=不带病跑跑手，失败语义零变化）。
    const up = await Promise.all(ports.map(p => (async () => {
      try {
        const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 2500);
        const r = await fetch(`http://127.0.0.1:${p}/json/version`, { signal: ctl.signal });
        clearTimeout(tm); return !!r.ok;
      } catch { return false; }
    })()));
    if (!up.every(Boolean)) {
      const ep = path.join(PROJECT_ROOT, 'runner', 'ensure-port.mjs');
      if (fs.existsSync(ep)) {
        const e = await l1Spawn(ep, ports.map(String), {}, 150000);
        if (e.exitCode !== 0) return { ok: false, error: 'ensure-port-failed', ports, exitCode: e.exitCode, stderrTail: e.stderr.slice(-800) };
      }
    }
    return null;
    });
    if (er) return er;
  }
  const results = [];
  for (const book of books) {
    if (ACCOUNT_WORK.getStore()?.cancelled?.()) return { ok:false, error:'cancelled', note:'建链已取消', results };
    const t0 = Date.now();
    const bid = String(book.id || '').trim();
    // 每本锁定所选档；后续主跑手、补链和L4必须消费同一版本。
    const context = selectedContext;
    const contextEnv = { L1_CHAIN: ch, ...(l1Set ? { L1_ACC_SET: l1Set } : {}), ...(context ? { L1_ACC_SET_CONTEXT: context.encoded } : {}) };
    const argv = spec.args ? spec.args(acc, book.name) : [book.name]; // 2026-11-09 掌阅 argv 定规格（端口/页面/应用/书名）；其余平台单书名参零变化
    // 2026-11-09 仓库进度条：本本注册进度条目，onChunk 实时解析 stderr [stage] 标记 + 最新日志行（失败不许影响主流程）
    const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const prog = { runId, book: book.name || `ID:${bid}`, platform, acc, chain: ch, stage: 'start', stageSeq: 1, lastLog: '', lastLogAt: Date.now(), startAt: Date.now() };
    runProgress.set(runId, prog);
    let _pbuf = '';
    const r = await l1Spawn(abs, argv, {
      ...spec.env(acc),
      ...phoenixEnv,
      ...contextEnv, // 2026-11-13 C·cid-2：跑手经 l1Chain/edan/chanSfx 单点消费（spec §3）
      ...(bid && spec.idEnv ? { [spec.idEnv]: bid } : {}), // 2026-11-09 书籍ID 直选：env 注入跑手 ID 档（DZ_BOOK_ID/FQ_BOOK_ID/QM_BOOK_ID/ZH_WORK_ID/JZ_BOOK_UID）
    }, spec.timeout, (stream, b) => {
      if (stream !== 'stderr') return;
      _pbuf += String(b);
      const lines = _pbuf.split('\n'); _pbuf = lines.pop() || '';
      for (const ln of lines) {
        const m = /\[stage\]\s*([a-z]+)/.exec(ln);
        if (m && STAGE_SEQ[m[1]]) { prog.stage = m[1]; prog.stageSeq = STAGE_SEQ[m[1]]; }
        const t = ln.trim();
        if (t) prog.lastLog = t.slice(0, 160);
      }
      prog.lastLogAt = Date.now();
    });
    runProgress.delete(runId);   // 本本跑完出表（结果由 results 回执落仓）
    let contract = pickContract(r.stdout);
    let note = '';
    if (r.exitCode === 0 && contract && !Array.isArray(contract) && spec.link && contract['推广链接'] == null) {
      // 七猫 L1 契约只有推广链接ID → 补跑 qm-link 取 promoteUrl（取不到只留缺项不阻断）
      const lk = path.join(PROJECT_ROOT, 'runner', spec.link);
      if (fs.existsSync(lk)) {
        const lkName = String(contract['书名'] || book.name || '').trim() || book.name; // 2026-11-09 纯ID行档：书名跑手反查结果在契约「书名」键 → 补跑名用它
        const linkFg = String(contract['推广链接ID'] || '');
        if (context && !/^\d+$/.test(linkFg)) note = '缺推广链接ID，未回查推广链接';
        else {
          const linkArgs = context ? ['--pairs', JSON.stringify([{ bookName:lkName, fg:linkFg }])] : [lkName];
          const l = await l1Spawn(lk, linkArgs, { ...spec.env(acc), ...phoenixEnv, ...contextEnv }, 120000); // 2026-11-03 chain 透传 qm-link（读 nb handoff 分键）；2026-11-13 L1_ACC_SET 同步透传（漏=qm-link 读 cid-1 handoff 把旧推广链接塞进 cid-2 契约，spec §4.2 评审点）
          if (l.exitCode === 0) {
            try {
              const lo = JSON.parse(String(l.stdout).trim());
              const one = Array.isArray(lo) ? (lo.find(x => x && x.bookName === lkName) || lo[0]) : lo;
              if (one && one.promoteUrl && (!context || String(one.fg) === linkFg)) contract['推广链接'] = String(one.promoteUrl);
              else note = 'qm-link 未回 promoteUrl';
            } catch { note = 'qm-link 输出不可解析'; }
          } else note = `qm-link exit ${l.exitCode}（推广链接缺，其余参数照出）`;
        }
      }
    }
    const namingEdan = (windowsCustomer || CUSTOMER_PANEL) && selectedEntry && !selectedEntry.builtin
      ? selectedEntry.namingEdan ?? selectedEntry.edan : '';
    const completeContract = item => {
      const row = injectSplit(item);
      if (!namingEdan || typeof row?.命名码 !== 'string') return row;
      return { ...row, 命名码: ncWithEdan(row.命名码, namingEdan) };
    };
    contract = Array.isArray(contract) ? contract.map(completeContract) : completeContract(contract);
    const _c1 = Array.isArray(contract) ? contract[0] : contract;
    results.push({
      // 2026-11-09 纯ID行档：书名空 → 用跑手反查回传的契约「书名」键回填（仓/送L4 拿到真名）
      book: book.name || String((_c1 && (_c1['书名'] || _c1.bookName)) || '').trim(), bookId: bid || undefined, ok: r.exitCode === 0 && !!contract, exitCode: r.exitCode, timeout: r.timeout,
      ms: Date.now() - t0, contract, stderrTail: r.stderr.slice(-1500), note,
      accSetContext: context ? context.public : null,
      ...(activeCids.length && { cidContexts:activeCids }),
    });
    // 2026-11-09 作者令「全部继续跑完」（多路并行档）：失败不再中断后续本——逐本独立 exit 照旧呈报、禁自动重试不变；
    //   原「一本失败即停，后续本不跑」口径由本令取代（仅限 jz1 面板路；单本 CLI 跑手行为零变化）
  }
  return { ok: true, platform, platName: spec.name, acc, chain: ch, results };
}

// 2026-11-09 C·NB 入库段（docs/C账号-NB通道-设计.md §4）：jz1「送L4」前对 C·NB 行先跑巨量小说入库——
//   spawn 既有跑手 ocean-add.mjs（OCEAN_REUSE_ANY=1 全窗复用 + OCEAN_LIB_NAME 库名硬校验 + stdout 契约行），
//   panel 只 spawn+解析契约（不写巨量查询代码，跑手文件执行规则）。仅 acc=C；真写需 confirmReal。
//   契约 {书名/商品行ID/商品行名/复用} → 随送L4 载荷进 l4.html（L4 CL_PRODUCT_ID 直选=免疫撞名）。
// 2026-11-09 RCA 根治（C·NB 入库卡死风暴实锤：同书重复请求无闸 → 15 分钟叠 40+ ocean-add 进程互相抢
//   9368 单 tab 谁都跑不完）＋ 入库过程可视化：
//   ① 单飞闸：同「账号+书名」在途/排队中 → 回 already-running，绝不重复 spawn；
//   ② 全局串行队列：9368 单 tab 只能串行，逐本排队跑，回执带排队位次；
//   ③ /api/nb-ingest 改 NDJSON 流式响应（queued/step/log/done 逐条推）——jz1 按 step 渲染步骤进度卡，
//      用户实时看到 端口→连接→登录→库校验→查重→传图→建行→回查 的每一步，不再干等「巨量入库中…」。
const NB_ING = { jobs: new Map(), queue: [], running: false };
const NB_VRF = { running: false }; // 批查单飞闸（第二段「一起回查」，2026-11-09 两段式改版）
// 2026-11-13 作者裁决方案A（根治实锤：逐本串行书单「上本收尾→下本进队」仅隔 ~2ms，旧 setImmediate 立即关口
//   判据每本都成立 → 每本杀口、下本 ensure-port 重拉冷启动 → ocean-add 每本重新导航小说库页，11-10 验证戳
//   复用被整段抵消；三客户机 panel.log 逐本一条「批末空闲关口 → alive」、批末才 closed 为证）：
//   收尾不再立即关口，改挂**空闲宽限**（缺省 90s，NB_CLOSE_GRACE_S 覆盖秒数；0=恢复旧立即关口）；
//   宽限期内新任务进入 → nbCloseCancel 撤关复用热口；到期且仍空闲才真关（doClose 内三查照旧兜底）。
const NB_CLOSE = { timers: new Map() }; // port → Timeout（按口独立计时，A/C 双口互不干扰）
const NB_STEPS = { port: '端口就绪', spawn: '启动入库跑手', connected: '连接巨量浏览器', login: '登录/组织校验', 'lib-check': '商品库校验', 'dup-check': '同名查重', reuse: '复用已有商品行', upload: '上传商品图', save: '建商品行', verify: '回查落库', done: '完成' };
async function nbIngest(body, emit = () => {}) {
  return withAccountWork(String(body.acc || '').toUpperCase(), 'ingest', () => nbIngestOnce(body, emit));
}
async function nbIngestOnce(body, emit = () => {}) {
  const book = String(body.book || '').trim().replace(/^《|》$/g, '');
  const acc = String(body.acc || '').toUpperCase();
  if (!book || book.length > 100 || /[\n\r\0]/.test(book)) return { ok: false, error: 'bad-book', note: '缺书名/书名超长' };
  // 2026-11-17 作者令⑦「入库=是 → 有 L2 流程，按档开关全账号生效」：账号闸由「仅 A/C」放宽为本机服务集 A/B/C
  if (!['A', 'B', 'C'].includes(acc)) return { ok: false, error: 'ingest-acc-unsupported', note: '入库段只认本机服务账号 A/B/C（2026-11-17 起按档 libIn 开关放行，含 B）' };
  const platKey = String(body.platform || '');
  const platCN = L1_PLATS[platKey] ? L1_PLATS[platKey].name : '';
  if (!platCN) return { ok: false, error: 'bad-platform', note: '缺平台（版权方=平台名）' };
  const l1StartCh = String(body.startCh ?? '').trim();
  const useDefaultChapter = windowsCustomer && (!l1StartCh || /^0+$/.test(l1StartCh));
  const startCh = useDefaultChapter ? '5' : l1StartCh;
  const mark = String(body.mark ?? '').trim();
  if (!/^\d+$/.test(startCh) || !/[1-9]/.test(startCh) || !/^[12]$/.test(mark)) {
    return { ok: false, error: 'bad-ingest-args', note: 'L1「首个付费章/标号」无效：首个付费章须为正整数，标号须为 1 或 2' };
  }
  const gender = String(body.gender || '').trim();
  if (process.env.L1_PROBE_ALLOW !== '1') return { ok: false, error: 'run-disabled', note: '本机 panel 未开放跑手执行（Mac 禁执行跑手红线）——执行机以 L1_PROBE_ALLOW=1 启动 panel 才可用' };
  if (body.confirmReal !== true) return { ok: false, error: 'confirm-required', note: '入库是真写操作（巨量建商品行），需勾「我确认真建链」后重发；只想验参数用 dry' };
  // 2026-11-09 客户机 NB 入库接线（跨机借鉴谢雨洁机 assets 样例）；2026-11-10 作者令 A·NB 接入 → cfg 统一按
  //   请求账号取 L4_CFG[acc]（作者 A=内置新 NB 四件〔probe13 实证〕、客户 A=其 machine.json assets.A、C=C 零变化）
  // ── 2026-11-17 作者令⑦「按档开关」：行级档带 libId → 入库目标库=档库（OCEAN_LIB 覆盖、库名硬校验跳过=没名字可校）；
  //   组织号：NB 档→cfg.nbEbpId、常规档→cfg.ebpid（同 L4 CL_EBPID 口径）；无档/bid-1 → 走 machine.json NB 库=旧路径逐字节零变化 ──
  const accSet = String(body.accSet || '').trim();
  const bset = accSet ? deliveryCidEntry(bSetOf(accSet, acc), body.accSetContext?.cid) : null;
  if (!L4_ACC().includes(acc)) return { ok: false, error: 'account-not-served', note: `本机不服务账号 ${acc}` };
  if (accSet && !bset) return { ok: false, error: 'acc-set-stale', note: `账户档 ${accSet} 不存在或不属于账号 ${acc}，拒绝回落默认商品库` };
  try { assertExecutionContext(bset, body.accSetContext || null, { id: accSet, acc, chain: String(body.chain || 'nb'), platform: platCN }); }
  catch (e) { return { ok: false, error: 'acc-set-context-invalid', note: String(e.message || e) }; }
  const cfg = L4_CFG[acc] || L4_CFG['C'];
  if (!cfg) return { ok: false, error: 'cfg-missing', note: `machine.json 缺 ${acc} 账号资产——停问作者，禁猜值` };
  const setLib = (bset && !bset.builtin && String(bset.libId || '').trim()) ? String(bset.libId).trim() : '';
  const useCfgLib = !setLib;   // 无档库 → machine.json NB 库（旧路径）
  if (useCfgLib && (!cfg.nbLibId || !cfg.nbLibName)) return { ok: false, error: 'nb-lib-unset', note: 'machine.json 资产缺 nbLibId/nbLibName——停问作者，禁猜值' };
  const pageLibrary = windowsCustomer && bset?.route === 'wechat';
  if (pageLibrary && !setLib) return { ok:false, error:'manual-library-unset', note:'请先保存并校验微链路账户档的商品库 ID' };
  let ebpId = setLib ? (bset.chain === 'nb' ? cfg.nbEbpId : cfg.ebpid) : cfg.nbEbpId;
  if (!pageLibrary && !ebpId) return { ok: false, error: setLib ? 'ebpid-unset' : 'nb-ebpid-unset', note: `machine.json 资产缺${setLib ? '（档库组织）' : ' nbEbpId（NB 库组织号）'}——先跑 ocean-login 识别回填，禁猜` };
  if (!systemLoginConfigured(bset, 'ocean')) return { ok:false, error:'delivery-login-required', note:'巨量账号已变更，请在书单出参登录并保存投放设置' };
  const oceanSession = bset && !bset.builtin ? await selectedSession('巨量', acc, bset.sysCred?.ocean, '', null, bset.id) : null;
  if (oceanSession && !oceanSession.ok) return oceanSession;
  const isNbChain = bset ? bset.chain === 'nb' : true;   // 无档=旧 NB 通道（原行为）
  let nbPort = Number(cfg.nbPort) || 0;                  // C=鹏市新巨量口 9368（炫洋茂 9304 够不着 NB 库，2026-10-09 实证）；B=9287 本机一类巨量口
  if (!nbPort) {
    if (acc === 'C') nbPort = 9368;
    else { try { const AM = await import('../account.mjs'); nbPort = Number((AM.portsFor('ocean', acc, '1') || [])[0]) || 0; } catch { /* 走兜底 */ } }
    if (!nbPort) nbPort = 9286;
  }
  if (oceanSession) nbPort = oceanSession.port;
  if (pageLibrary) {
    try { ebpId = await openOceanLibraryForSession(oceanSession.port, setLib, { onRefresh: () => emit({ log:'巨量页面异常，刷新一次后重新核对组织和商品库' }) }); }
    catch (error) { return { ok:false, error:'library-auto-open-failed', note:error.message }; }
  }
  const portLease = holdWorkPort(nbPort);
  // 端口保活：NB 巨量口；拉不起来不带病跑
  if (useDefaultChapter) emit({ log:`L1 未返回首个付费章，本次入库使用默认第 ${startCh} 章` });
  emit({ step: 'port', note: `端口 ${nbPort} 保活` });
  const ep = path.join(PROJECT_ROOT, 'runner', 'ensure-port.mjs');
  if (!oceanSession && fs.existsSync(ep)) {
    // DISPLAY 补缺省 :0（照 /api/port 口径，panel 进程 env 常无 DISPLAY——headed 口冷启动缺它必炸，2026-11-09 实测）
    const e = await l1Spawn(ep, [String(nbPort)], { ACCOUNT: acc, DISPLAY: process.env.DISPLAY || ':0' }, 150000);
    if (e.exitCode !== 0) return { ok: false, error: 'ensure-port-failed', ports: [nbPort], exitCode: e.exitCode, stderrTail: String(e.stderr || '').slice(-800) };
  }
  const abs = path.join(PROJECT_ROOT, 'runner', 'ocean-add.mjs');
  if (!fs.existsSync(abs)) return { ok: false, error: 'script-missing', cmd: 'ocean-add.mjs' };
  const env = {
    ACCOUNT: acc, OCEAN_PLATFORM: platCN, OCEAN_PORT: String(nbPort),
    ...(oceanSession ? { OCEAN_USER: bset.sysCred.ocean.account, OCEAN_PASS: bset.sysCred.ocean.password, OCEAN_VERIFIED_SESSION: JSON.stringify(oceanSession.record), OCEAN_REQUIRE_LIB_ID: '1' } : {}),
    OCEAN_EBPID: String(ebpId), OCEAN_LIB: setLib || String(cfg.nbLibId),
    ...(useCfgLib ? { OCEAN_LIB_NAME: String(cfg.nbLibName) } : {}),   // 2026-11-17 令⑦：档库无库名可校 → 不注 OCEAN_LIB_NAME（OCEAN_LIB 显式给定即放行同口径）
    OCEAN_REUSE_ANY: '1', OCEAN_START_CH: startCh, OCEAN_BIAO: mark,
    OCEAN_PREPARED_LIBRARY: pageLibrary ? '1' : '0',
    // 2026-11-10 作者令：NB 充值档位=超超小（单章1/最大10/最小1/推荐4），ocean-add 按 OCEAN_PRICE_TIER 门控取值；
    // 2026-11-17 令⑦：常规档入库不注该位 → 走跑手缺省常规定价（NB 档/无档=旧通道照旧超超小）
    ...(isNbChain ? { OCEAN_PRICE_TIER: '超超小' } : {}),
    OCEAN_CHAPTER_PRICE: String(bset?.ingestPrices?.chapter ?? ''),
    OCEAN_MAX_PRICE: String(bset?.ingestPrices?.max ?? ''),
    OCEAN_MIN_PRICE: String(bset?.ingestPrices?.min ?? ''),
    OCEAN_SUGGEST_PRICE: String(bset?.ingestPrices?.suggest ?? ''),
    // 2026-11-09 两段式改版（docs/NB两段式-全量入库批回查-计划.md）：NB 通道恒带 SKIP_CHECK=1——
    //   新建档「保存+回详情断言」即完不逐本回查（契约 商品行ID=''），行 ID 由第二段 /api/nb-verify 整批回查回填；
    //   复用档（OCEAN_REUSE_ANY 全窗同名行）不受影响，仍即时吐行 ID。
    SKIP_CHECK: '1',
    ...(gender ? { OCEAN_GENDER: gender } : {}),
    ...(body.dry === true ? { DRY: '1' } : {}),
  };
  // 进度流：跑手 stderr 的 [stage] <key> 标记 → step 事件（ocean-add 2026-11-09 加 stage()）；
  //   其余 stderr 行节选为 log 事件（限流：每 chunk 至多 1 条、截 160 字），前端显示「最近日志」。
  emit({ step: 'spawn', note: `ocean-add.mjs《${book}》` });
  let _stageBuf = '';
  const onChunk = (stream, b) => {
    if (stream !== 'stderr') return;
    _stageBuf += String(b);
    const lines = _stageBuf.split('\n'); _stageBuf = lines.pop() || '';
    for (const ln of lines) {
      const m = /\[stage\]\s*([a-z-]+)/.exec(ln);
      if (m) emit({ step: m[1] });
    }
    const tail = String(b).split('\n').map(s => s.trim()).filter(Boolean).pop();
    if (tail) emit({ log: tail.replace(/^\[stage\]\s*/, '').slice(0, 160) });
  };
  const r = await l1Spawn(abs, [book], env, 420000, onChunk); // 含建行+60s 回查窗，上限 7min
  let contract = pickContract(r.stdout);
  if (Array.isArray(contract)) contract = contract.find(x => x && x['商品行ID'] !== undefined) || null;
  return {
    ok: r.exitCode === 0 && !!contract && contract['商品行ID'] !== undefined,
    book, acc, platform: platKey, platCN,
    contract: (contract && contract['商品行ID'] !== undefined) ? contract : null,
    ...(pageLibrary && r.exitCode === 0 && contract && { ebpid: String(ebpId) }),
    exitCode: r.exitCode, timeout: !!r.timeout,
    ...(env.OCEAN_PREPARED_LIBRARY === '1' && r.exitCode !== 0 && {
      note: String(r.stderr || '').split(/\r?\n/).filter(line => /巨量商品库详情页|API路径失败|已验证巨量会话失效/.test(line)).at(-1)?.slice(0, 240) || '未完成微链路入库，请核对巨量窗口和商品库',
    }),
    logTail: String(r.stdout || '').slice(-600),
    stderrTail: String(r.stderr || '').slice(-1200),
  };
}
// 串行泵：同刻只跑 1 个入库任务（9368 单 tab）；排队逐个跑，防进程风暴复燃
function nbPump() {
  if (NB_ING.running) return;
  const job = NB_ING.queue.shift();
  if (!job) return;
  NB_ING.running = true;
  nbIngest(job.body, job.emit).then(r => {
    job.emit({ done: true, ...r });
    console.log(`[nb-ingest] res ${job.key} ok=${r && r.ok} exit=${r && r.exitCode} ms=${Date.now() - job.t0}${r && r.error ? ' error=' + r.error : ''}`);
  }).catch(e => {
    job.emit({ done: true, ok: false, error: 'ingest-crash', note: String((e && e.message) || e) });
    console.error('[nb-ingest] crash ' + ((e && e.stack) || e));
  }).finally(() => {
    try { job.res.end(); } catch { /* 客户端已断 */ }
    NB_ING.jobs.delete(job.key);
    NB_ING.running = false;
    nbCloseIdle(String((job.body && job.body.acc) || '').toUpperCase());
    setTimeout(nbPump, 300);
  });
}

// 2026-11-11 作者令「NB 巨量口用完即关」（客户机 9286 / C·NB 9368，照 L5 9225/9231「成功即关」口径）：
//   NB 入库/批查收尾且 NB 队列已空 → 关 NB 巨量口释放 Chrome；下次入库/批查 ensure-port 自动重拉
//   （登录态在持久 profile 不丢）。客户机缺省关；执行机/作者机缺省保活（9286 有头便于人工看盘/过安全验证，
//   要开即关行为设 NB_AUTO_CLOSE=1）。逃生位 NB_KEEP_PORT=1 恒不关。
function nbPortOf(acc) {
  const cfg = L4_CFG[acc];
  return (cfg && Number(cfg.nbPort)) || (acc === 'C' ? 9368 : 9286);
}
// 撤关（2026-11-13 方案A）：新任务进入时调用，取消该口挂起的宽限定时 → 热口直接复用不杀不重拉
function nbCloseCancel(acc) {
  if (acc !== 'A' && acc !== 'C') return;
  const t = NB_CLOSE.timers.get(nbPortOf(acc));
  if (t) { clearTimeout(t); NB_CLOSE.timers.delete(nbPortOf(acc)); console.log(`[nb] 空闲宽限取消（新任务进队）port=${nbPortOf(acc)}`); }
}
function nbCloseIdle(acc) {
  if (acc !== 'A' && acc !== 'C') return;                                   // 非法 acc 的早退任务没拉过口，禁误关
  if (process.env.NB_KEEP_PORT === '1') return;
  const isCustomer = resolveRole({ machine: MACH.machine }) === 'customer';
  if (!isCustomer && process.env.NB_AUTO_CLOSE !== '1') return;
  const port = nbPortOf(acc);
  const graceS = Number(process.env.NB_CLOSE_GRACE_S ?? 90);                // 0=旧立即关口口径；缺省 90s（书单逐本间隔秒级，批内永不触发）
  const fire = async () => {
    NB_CLOSE.timers.delete(port);
    try {
      if (NB_ING.running || NB_ING.queue.length || NB_VRF.running) return;  // 关前再核一次防「刚进新活儿」竞态
      const lease = acquireLease('port:' + port, { purpose: 'nb-idle-close' });
      if (!lease) return;
      try {
        if (NB_ING.running || NB_ING.queue.length || NB_VRF.running || [...LOGIN_TEST_SESSIONS].some(([k,r]) => r.port === port && (LOGIN_TEST_USES.get(k) || 0))) return;
        const ctl = await import('../chrome-ctl.mjs');
        const r = await ctl.killPort(port);
        console.log(`[nb] 批末空闲关口 ${port} → ${(r && r.status) || 'done'}`);
      } finally { releaseLease(lease); }
    } catch (e) { console.error('[nb] 批末关口失败(不阻断): ' + ((e && e.message) || e)); }
  };
  const prev = NB_CLOSE.timers.get(port);
  if (prev) clearTimeout(prev);                                             // 重复收尾=刷新宽限窗（以最后一次收尾起算）
  if (!(graceS > 0)) { fire(); return; }                                    // NB_CLOSE_GRACE_S=0 → 逐字节旧口径（立即关）
  NB_CLOSE.timers.set(port, setTimeout(fire, graceS * 1000));
  console.log(`[nb] 收尾挂空闲宽限 ${graceS}s 后关口 ${port}（新任务进队即取消）`);
}

// ── 2026-11-09 两段式改版（docs/NB两段式-全量入库批回查-计划.md §2/§3）：第二段「一起回查」──
// 全量入库（第一段，SKIP_CHECK 档行 ID 延后）收齐后，整批一次 spawn ocean-verify NB 批查档按名回行 ID。
// 契约=跑手 stdout 单行汇总 {"在库":[{书名,商品行ID,商品行名}],"缺失":[书名…],"候选":{书名:[行ID…]}}；
// 有缺也 exit 0（缺失逐书由 jz1 裁决——成功的照送、失败集中呈报），仅连接/接口/库校验异常才非 0。
// 只读回查（不建行）→ 无需 confirmReal；范围/gate/cfg/端口与 nbIngest 同源。
async function nbVerify(body, emit = () => {}) {
  return withAccountWork(String(body.acc || '').toUpperCase(), 'verify', () => nbVerifyOnce(body, emit));
}
async function nbVerifyOnce(body, emit = () => {}) {
  const acc = String(body.acc || '').toUpperCase();
  // 2026-11-17 作者令⑦（同入库段）：账号闸放宽为本机服务集 A/B/C——批查按档库定位
  if (!['A', 'B', 'C'].includes(acc)) return { ok: false, error: 'ingest-acc-unsupported', note: '批查段只认本机服务账号 A/B/C（2026-11-17 起按档 libIn 开关放行，含 B）' };
  const entries = []; const seen = new Set();
  for (const it of (Array.isArray(body.books) ? body.books : [])) {
    const book = String((it && it.book) || '').trim().replace(/^《|》$/g, '');
    // 行名=商品行名（NB 行名=书名全称，ocean-add SHOP=BOOK 缺省）；批查按行名精确匹配
    const rowName = String((it && it.rowName) || book).trim();
    if (!book || !rowName || seen.has(rowName)) continue;
    seen.add(rowName); entries.push({ book, rowName });
  }
  if (!entries.length) return { ok: false, error: 'bad-books', note: '缺待查书单（行名清单为空）' };
  if (process.env.L1_PROBE_ALLOW !== '1') return { ok: false, error: 'run-disabled', note: '本机 panel 未开放跑手执行（Mac 禁执行跑手红线）' };
  const cfg = L4_CFG[acc] || L4_CFG['C'];   // 2026-11-10 同入库段：按请求账号取（A·NB 接入后统一 L4_CFG[acc]）
  // 2026-11-17 令⑦：行级档带 libId → 批查目标库=档库（与入库段同源同判据）；无档/bid-1 → machine.json NB 库=旧路径零变化
  const accSet = String(body.accSet || '').trim();
  const bset = accSet ? deliveryCidEntry(bSetOf(accSet, acc), body.accSetContext?.cid) : null;
  if (!L4_ACC().includes(acc)) return { ok: false, error: 'account-not-served', note: `本机不服务账号 ${acc}` };
  if (accSet && !bset) return { ok: false, error: 'acc-set-stale', note: `账户档 ${accSet} 不存在或不属于账号 ${acc}，拒绝回落默认商品库` };
  const verifyPlatform = String(body.accSetContext?.platform || '');
  try { assertExecutionContext(bset, body.accSetContext || null, { id: accSet, acc, chain: String(body.chain || 'nb'), platform: verifyPlatform }); }
  catch (e) { return { ok: false, error: 'acc-set-context-invalid', note: String(e.message || e) }; }
  const verifyPlatName = key => (L1_PLATS[String(key || '')] || {}).name || String(key || '');
  if (bset && !bset.builtin && (body.books || []).some(it => verifyPlatName(it.platform) !== verifyPlatform || !bset.plats?.[verifyPlatName(it.platform)])) {
    return { ok: false, error: 'acc-set-platform-mismatch', note: '批查书目平台不属于本行账户档，拒绝查询其他档商品库' };
  }
  const setLib = (bset && !bset.builtin && String(bset.libId || '').trim()) ? String(bset.libId).trim() : '';
  const useCfgLib = !setLib;
  if (useCfgLib && (!cfg || !cfg.nbLibId || !cfg.nbLibName)) return { ok: false, error: 'nb-lib-unset', note: 'machine.json 资产缺 nbLibId/nbLibName——停问作者，禁猜值' };
  const pageLibrary = windowsCustomer && bset?.route === 'wechat';
  if (pageLibrary && !setLib) return { ok:false, error:'manual-library-unset', note:'请先保存并校验微链路账户档的商品库 ID' };
  let ebpId = setLib ? (bset.chain === 'nb' ? (cfg && cfg.nbEbpId) : (cfg && cfg.ebpid)) : (cfg && cfg.nbEbpId);
  if (!pageLibrary && !ebpId) return { ok: false, error: setLib ? 'ebpid-unset' : 'nb-ebpid-unset', note: `machine.json 资产缺${setLib ? '（档库组织）' : ' nbEbpId（NB 库组织号）'}——先跑 ocean-login 识别回填，禁猜` };
  let nbPort = Number(cfg && cfg.nbPort) || 0;
  if (!nbPort) {
    if (acc === 'C') nbPort = 9368;
    else { try { const AM = await import('../account.mjs'); nbPort = Number((AM.portsFor('ocean', acc, '1') || [])[0]) || 0; } catch { /* 走兜底 */ } }
    if (!nbPort) nbPort = 9286;
  }
  if (!systemLoginConfigured(bset, 'ocean')) return { ok:false, error:'delivery-login-required', note:'巨量账号已变更，请在书单出参登录并保存投放设置' };
  const oceanSession = bset && !bset.builtin ? await selectedSession('巨量', acc, bset.sysCred?.ocean, '', null, bset.id) : null;
  if (oceanSession && !oceanSession.ok) return oceanSession;
  if (oceanSession) nbPort = oceanSession.port;
  if (pageLibrary) {
    const expectedOrg = String(body.ebpid || '');
    if (!/^\d+$/.test(expectedOrg)) return { ok:false, error:'ingest-organization-required', note:'缺少入库时核验的巨量组织 ID' };
    try { ebpId = await openOceanLibraryForSession(oceanSession.port, setLib, { expectedOrg, onRefresh: () => emit({ log:'巨量页面异常，刷新一次后重新核对组织和商品库' }) }); }
    catch (error) { return { ok:false, error:'library-auto-open-failed', note:error.message }; }
  }
  holdWorkPort(nbPort);
  emit({ step: 'port', note: `端口 ${nbPort} 保活` });
  const ep = path.join(PROJECT_ROOT, 'runner', 'ensure-port.mjs');
  if (!oceanSession && fs.existsSync(ep)) {
    const e = await l1Spawn(ep, [String(nbPort)], { ACCOUNT: acc, DISPLAY: process.env.DISPLAY || ':0' }, 150000);
    if (e.exitCode !== 0) return { ok: false, error: 'ensure-port-failed', ports: [nbPort], exitCode: e.exitCode, stderrTail: String(e.stderr || '').slice(-800) };
  }
  const abs = path.join(PROJECT_ROOT, 'runner', 'ocean-verify.mjs');
  if (!fs.existsSync(abs)) return { ok: false, error: 'script-missing', cmd: 'ocean-verify.mjs' };
  const env = { ACCOUNT: acc, OCEAN_PORT: String(nbPort), OCEAN_EBPID: String(ebpId), OCEAN_LIB: setLib || String(cfg.nbLibId), OCEAN_PREPARED_LIBRARY: pageLibrary ? '1' : '0', ...(oceanSession ? { OCEAN_USER: bset.sysCred.ocean.account, OCEAN_PASS: bset.sysCred.ocean.password, OCEAN_VERIFIED_SESSION: JSON.stringify(oceanSession.record), OCEAN_REQUIRE_LIB_ID: '1' } : {}) };   // 2026-11-17 令⑦：档库优先（批查与入库同库）
  emit({ step: 'spawn', note: `ocean-verify.mjs 批查 ${entries.length} 本` });
  const onChunk = (stream, b) => {
    if (stream !== 'stderr') return;
    const tail = String(b).split('\n').map(s => s.trim()).filter(Boolean).pop();
    if (tail) emit({ log: tail.replace(/^\[ocean-verify\]\s*/, '').slice(0, 160) });
  };
  const r = await l1Spawn(abs, entries.map(x => x.rowName), env, 300000, onChunk); // 含 UI 兜底翻页窗，上限 5min
  // 契约解析：取 stdout 里最后一个以 { 开头且含 "在库" 键的可解析行（唯一汇总 JSON 行）
  let contract = null;
  for (const ln of String(r.stdout || '').split('\n')) {
    const t = ln.trim();
    if (t.startsWith('{') && t.includes('"在库"')) { try { const o = JSON.parse(t); if (o && Array.isArray(o['在库'])) contract = o; } catch { /* 坏行跳过 */ } }
  }
  const results = entries.map(({ book, rowName }) => {
    const hit = contract && (contract['在库'] || []).find(x => x && x['书名'] === rowName);
    const cand = contract && contract['候选'] && contract['候选'][rowName];
    return hit
      ? { book, rowName, ok: true, productId: String(hit['商品行ID'] || ''), productName: String(hit['商品行名'] || rowName) }
      : { book, rowName, ok: false, ...(Array.isArray(cand) && cand.length ? { candidates: cand.map(String) } : {}) };
  });
  return {
    ok: r.exitCode === 0 && !!contract,
    acc, total: entries.length, results,
    missing: results.filter(x => !x.ok).map(x => x.book),
    exitCode: r.exitCode, timeout: !!r.timeout,
    logTail: String(r.stdout || '').slice(-600),
    stderrTail: String(r.stderr || '').slice(-1200),
  };
}

// 账号名称（2026-11-09 作者令「一阶段账号名称得改」）：客户机=account.json HOLDER/EDAN_DEFAULT/EDAN_NB（缺则 machine.json customer 兜底、E 段留空），
//   作者机=原硬编码缺省（A 抖小-汪自立／B 抖小-向子龙／C 抖大-王伟）恒等下发 = 页面零变化。jz1 用 ch（渠道前缀式）/name、l4 用 name。
const ACC_LABELS_DEF = { A: { name: '汪自立', edan: '抖大' }, B: { name: '向子龙', edan: '抖小' }, C: { name: '王伟', edan: '抖大' } };
function accLabels() {
  const cust = (MACH.machine && MACH.machine.customer) || '';
  const H = apNode('HOLDER') || {}; const E = apNode('EDAN_DEFAULT') || {}; const enb = apNode('EDAN_NB') || '抖超超小';
  const out = {};
  for (const a of ['A', 'B', 'C']) {
    const d = ACC_LABELS_DEF[a];
    const h = (H && H[a]) || (a === 'A' ? cust : '') || '';
    out[a] = h
      ? { name: h, edan: E[a] || '', edanNb: enb, ch: (E[a] ? E[a] + '-' : '') + h }
      : { name: d.name, edan: d.edan, edanNb: '抖超超小', ch: d.edan + '-' + d.name };
  }
  return out;
}

// ═══════════════════ L4 出策略 · 「商品 × 抖音号」排列组合（2026-11-04 作者令；页面 l4.html）═══════════════════
// POST /api/l4 {row:{book,page,params,platform,chain,nc}, acc, confirmReal, accSet?, route?}  → 单本串行执行（2026-11-16 dry 参数删除）
// GET  /api/l4/state?acc=A|B                                                   → combo.stats() 只读（已用/余量/next/轴）
// 平台键沿用 L1_PLATS（jz九州/dz点众/qm七猫/zh知乎/fq番茄/sw边锋/ga掌阅〔2026-11-09 入 jz1，L4 侧照常按 L1_PLATS 放行〕，宜阅 2026-11-17 恢复 L1）；账号 A/B（2026-11-04（二）加 B）。
// 链：std=智擎常规模板（A `常规<平台>`／B `常规-<平台>`，cl-run4，CL_VARIANT=常规 + CL_ZERO_RW=0 走回选行选号）
//     nb =旧版 NB 模板（A `NB<平台>`／B `NB-<平台>`，cl-std-nb，CL_COMBO_MODE=1：模板小程序只写 path + 按名换抖音号）
// 模板/商品/抖音号三者都是「实盘精确命中，未命中停问」，禁猜。
// 红线：① L1_PROBE_ALLOW=1 才放行（Mac 禁执行跑手）② 真跑恒须 confirmReal=true（2026-11-16 作者令⑥：预演档删除）
//       ③ 非 0 只回原文不重试不换路（铁规 1）④ alloc→spawn→commit/release 由 l4Chain 串行持有（防两请求互抢格子）
//       ⑤ **按机锁账号 L4_ACCS**（2026-11-04（二）方案甲）：组合账是本机文件，D 机误跑 B 会在 D 新建一本
//          B 账=串账 → 启动 env `L4_ACCS`（逗号分隔，缺省 'A'=D 机零变化；机器1 启动带 L4_ACCS=B），
//          请求 acc ∉ 本机清单 → 400 account-not-served（同网关 V3 跨机拒收口径，禁换路硬救）。
// 组合记账（作者拍板「分配即扣、成败都作废」＋保存前确定性失败退回该格）：
//   exit 0 / 7(已存仅回查未过) → commit ok（作废）｜exit 2/3/4/9 = 保存前确定性失败 → release 退回
//   其余非 0 / 超时被杀 / 结果未知 → commit fail（作废：宁可浪费一格，绝不复用）
// 2026-11-05 作者令 B 方案（根治「手工重启 panel 忘带 L4_ACCS → 机器1 服务集掉回 A → jz1 B 行送L4 全灰」）：
//   优先级 = env L4_ACCS（最高，显式覆盖）> 本机 hostname 自动判 > 缺省 'A'。
//   方案甲分机：D 机 hostname=pkc → 缺省 A；机器1 WSL hostname=LAPTOP-3OGTP57B → B；Mac 不跑 panel。
// 2026-01-08 PACKAGE-DESIGN T2：三机差异收敛为机器档案（runner/machine.mjs；设计真源 docs/PACKAGE-DESIGN.md §3）。
//   优先级 = env L4_ACCS/L4_PORTS（最高，显式覆盖）> machine.json > hostname 兜底 > 内置缺省（原硬编码迁至 machine.mjs BUILTIN_*）。
//   缺档案 = 与旧硬编码逐字段一致（三机零扰动）；客户机以 machine.json 配自己的账号/口池/资产。
const MACH = loadMachine();
const CUSTOMER_PANEL = resolveRole({ machine: MACH.machine }) === 'customer';
const windowsCustomer = process.env.YIFEN_EDITION === 'windows-customer';
const productFeatures = Object.freeze({
  desktopSetup: process.env.YIFEN_DESKTOP === '1',
  submitAds: true,
});
const accountArchiveReport = (inspectRegistry = true) => checkLocalAccountArchives({ machine: MACH, requireMachine: CUSTOMER_PANEL, inspectRegistry });
const L4_ACCS = resolveAccounts({ machine: MACH.machine }); // 本机服务的 L4 账号集（A/B/C）
const L4_ACC = () => (L4_ACCS.length ? L4_ACCS : ['A']);
const L4_CFG = {
  A: resolveAsset('A', { machine: MACH.machine }),
  B: resolveAsset('B', { machine: MACH.machine }),
  C: resolveAsset('C', { machine: MACH.machine }),
};
// 2026-11-06 作者令 L1「开5个（用的时候拉起不用关掉）」：每账号 5 口并行池——缺省口=原 L4 池口表（A 9225+9236-9239 / B 9265+9276-9279）// L4_PORTS 环境可覆盖（逗号分隔，作用于本机服务的账号）——2026-11-06 测试用：把僵口从池里摘掉
const L4_PORTS = {
  A: resolveL4Ports('A', { machine: MACH.machine }),
  B: resolveL4Ports('B', { machine: MACH.machine }),
  C: resolveL4Ports('C', { machine: MACH.machine }), // 缺省 C=A+80（memories/账号C平台参数.md：9305 创量 + 9316-9319 创量池）
};
// 2026-11-11 作者令「三个客户机多余的创量口完全删掉」（留 9225 主口+9236 池2；删 9226/9237-9239/9292-9297）：
//   素材/上传会话口原默认 9226（2026-11-09 L5 接入、11-10 目录树自动拉起）→ 客户机归一到白名单首口 9225（甲案：9226 删、素材改走 9225）。
//   CL_WL=null（作者机/执行机）→ clPort 原样透传，恒 9226 零变化；白名单=L4_PORTS（=machine.json assets.A.ports，同 L4 池）。
const CL_WL = customerMode() ? new Set(L4_PORTS.A) : null;
const clPort = (v) => { const p = String(v || '9226'); return CL_WL && !CL_WL.has(+p) ? String(L4_PORTS.A[0] || 9225) : p; };
const L4_POOL_FILE = path.join(PROJECT_ROOT, 'runner', 'tmp', '.l4-pool.json');
const L4_POOL_CAPACITY = Math.min(5, ...L4_ACC().map(acc => new Set(L4_PORTS[acc]).size));
const L4_DEFAULT_POOL_SIZE = Math.min(L4_POOL_CAPACITY, Math.max(1, Math.trunc(Number(process.env.L4_MAX) || 2)));
const validL4PoolSize = size => Number.isInteger(size) && size >= 1 && size <= L4_POOL_CAPACITY;
let l4ConfiguredPoolSize;
try {
  const { size } = JSON.parse(fs.readFileSync(L4_POOL_FILE, 'utf8'));
  if (validL4PoolSize(size)) l4ConfiguredPoolSize = size;
} catch (error) {
  if (error.code !== 'ENOENT') console.warn('[l4] 创量池设置无法读取，使用默认档位');
}
const l4PoolSize = () => l4ConfiguredPoolSize ?? L4_DEFAULT_POOL_SIZE;
function l4PoolState() {
  return { ok: true, size: l4PoolSize(), capacity: L4_POOL_CAPACITY, busy: l4Active > 0 };
}
function saveL4PoolSize(size) {
  const temp = L4_POOL_FILE + '.' + randomUUID();
  try {
    fs.mkdirSync(path.dirname(L4_POOL_FILE), { recursive: true });
    fs.writeFileSync(temp, JSON.stringify({ size }), { flag: 'wx', mode: 0o600 });
    fs.renameSync(temp, L4_POOL_FILE);
    l4ConfiguredPoolSize = size;
  } finally { fs.rmSync(temp, { force: true }); }
}
const l4Busy = new Set();                          // 在占用的口（只拉起不关闭）
const L4_TIMEOUT = 600000;             // 单本 10 分钟（同 jz1 点众档）
const L4_NC_RE = /^(NB)?【T(.+?)-B(.+?)-P(.+?)-PF(.+?)-E(.+?)-FG(.+)】$/;
let l4Chain = Promise.resolve();       // 串行闸
const l4PlatName = k => (L1_PLATS[k] || {}).name || k;

function l4Validate(row) {
  const book = String((row && row.book) || '').trim().replace(/^《|》$/g, '');
  if (!book) return { error: 'bad-book', note: '缺书名' };
  if (book.length > 100 || /[\n\r\0]/.test(book)) return { error: 'bad-book', note: '书名超 100 字或含换行' };
  const page = String((row && row.page) || '').trim();
  const params = String((row && row.params) || '').trim();
  const promoteLink = String(row?.promoteLink || '').trim();
  if (promoteLink && (!isWholePromotionLink(promoteLink) || page || params)) return { error: 'bad-launch', note: '微链路须传入一条完整的小程序推广链接' };
  if (!promoteLink && !page) return { error: 'bad-launch', note: '缺启动页面或完整推广链接' };
  if (!promoteLink && !/^pages\/[^\s?]+$/.test(page)) return { error: 'bad-launch', note: `启动页面须 pages/ 开头且不含空格/问号（收到「${page.slice(0, 40)}」）` };
  if (/[\n\r\0]/.test(params)) return { error: 'bad-launch', note: '启动参数含换行' };
  const platform = String((row && row.platform) || '');
  if (!L1_PLATS[platform]) return { error: 'bad-platform', note: `平台只认 ${Object.keys(L1_PLATS).join(' / ')}` };
  const slot = String(row?.slot || '').trim().toUpperCase();
  if (slot && (platform !== 'dz' || !['A', 'B'].includes(slot))) return { error: 'bad-slot', note: '槽位只接受点众 A/B；缺槽位沿旧行为，不推断' };
  const chain = row.chain === 'nb' ? 'nb' : 'std';
  const nc = String((row && row.nc) || '').trim();
  const m = nc.match(L4_NC_RE);
  if (!m) return { error: 'bad-nc', note: '命名码格式不符：[NB]【T主体-B书名-P平台-PF档-E量级-FG推广ID】（整段从一阶段出参粘贴）' };
  const hasNb = !!m[1];
  // 2026-11-04 实盘放宽：L1 的 NB 出参两种形态都真实存在——旧手写/旧批次带 `NB【`，现行 dz/qm 等批次
  //   **不带前缀、靠 E 段=抖超超小 标 NB**（D 机 11-04 handoff 实证；E 段 2026-11-05 改名，原抖汐）→ NB 链两种都放行（cl-std-nb NC_RE 本就容忍可选前缀）；
  //   反向仍严：常规链贴到 NB 专用码（带 NB【 前缀）直接拒。
  if (chain === 'std' && hasNb) return { error: 'bad-nc', note: '常规链的命名码不应带 NB 前缀（【…】）' };
  const platCN = l4PlatName(platform);
  if (m[4] !== platCN) return { error: 'bad-nc', note: `命名码 P 段「${m[4]}」≠ 所选平台「${platCN}」——防贴错命名码` };
  const b = ncBook(book);
  if (m[3] !== b) return { error: 'bad-nc', note: `命名码 B 段「${m[3]}」≠ 书名截断「${b}」——防贴错命名码` };
  if (!String(m[7] || '').trim()) return { error: 'bad-nc', note: '命名码缺 FG 段' };
  // 2026-11-17 L4 自动提交·选素材（设计 §9.1）：行级素材闸——matIds 数字数组（≤20）随行下发，
  //   有值=A 账号存策略后自动提交链带这些素材；无值=不跑提交链（现行为零变化）
  const matKind = row.matKind ?? 'ordinary';
  if (!['ordinary', 'carousel'].includes(matKind)) return { error: 'bad-material-kind' };
  let matIds = [], matNames = [];
  if (row.matIds != null) {
    if (!Array.isArray(row.matIds) || row.matIds.length > 20 || row.matIds.some(x => !Number.isInteger(Number(x)) || Number(x) <= 0)) {
      return { error: 'bad-matids', note: 'matIds 须为 1~20 个正整数 material_id 数组（l4「选素材」弹层产出）' };
    }
    matIds = row.matIds.map(Number);
    matNames = Array.isArray(row.matNames) ? row.matNames.map(x => String(x)).slice(0, matIds.length) : [];
  }
  if (row.l8Follow?.advertiserIds !== undefined) {
    try { mediaIds(row.l8Follow.advertiserIds); } catch { return {error:'bad-media-accounts'}; }
    if (row.l8Follow.platform!==platform || !row.l8Follow.book || chain!=='std') return {error:'bad-media-scope'};
  }
  // 2026-11-20 P2：图文组闸——matGroupIds 1~10 个正整数（组 id 空间独立于 material_id，禁混数组）+ matGroupNames 非空、与 ids 等长
  //   空数组=未选组（l4-queue 无组恒写 []）→ 跳过；matGroupNames 非空而 ids 空 → 拒
  let matGroupIds = [], matGroupNames = [];
  if (row.matGroupIds != null && Array.isArray(row.matGroupIds) && row.matGroupIds.length) {
    if (row.matGroupIds.length > 10 || row.matGroupIds.some(x => !Number.isInteger(Number(x)) || Number(x) <= 0)) {
      return { error: 'bad-matgroupids', note: 'matGroupIds 须为 1~10 个正整数组 id 数组（l4「选素材」弹层图文组勾选产出）' };
    }
    matGroupIds = row.matGroupIds.map(Number);
    if (!Array.isArray(row.matGroupNames) || row.matGroupNames.length !== matGroupIds.length) {
      return { error: 'bad-matgroupnames', note: 'matGroupNames 须与 matGroupIds 等长' };
    }
    if (row.matGroupNames.some(x => { const s = String(x ?? ''); return !s.trim() || s.length > 200 || /[\n\r\0]/.test(s); })) {
      return { error: 'bad-matgroupnames', note: 'matGroupNames 每项非空、≤200 字符且不含换行' };
    }
    matGroupNames = row.matGroupNames.map(x => String(x).trim());
  } else if (Array.isArray(row.matGroupNames) && row.matGroupNames.length) {
    return { error: 'bad-matgroupnames', note: 'matGroupNames 非空但 matGroupIds 缺失/为空——组名与组 id 须成对' };
  } else if (row.matGroupIds != null && (!Array.isArray(row.matGroupIds) || row.matGroupIds.length)) {
    return { error: 'bad-matgroupids', note: 'matGroupIds 须为数组（1~10 个正整数）' };
  }
  return {
    ok: true, v: {
      book, page, params, ...(promoteLink && { promoteLink }), platform, platCN, chain, slot, nc, fg: String(m[7]).trim(),
      // 2026-11-09：productId 三级来源——row.ingest（jz1 入库回执，design §3.2）> row.productId（手工）；
      //   productName 同理（C·NB 组合账记账用；商品=入库书行 1:1）
      productId: String((row && row.ingest && row.ingest.productId) || (row && row.productId) || '').trim(),
      productName: String((row && row.ingest && row.ingest.productName) || (row && row.productName) || '').trim(),
      ...((row.ingest?.ebpid || row.ingestEbpId) && { ingestEbpId: String(row.ingest?.ebpid || row.ingestEbpId).trim() }),
      matKind, matIds, matNames, l8Follow: row.l8Follow?.platform === platform && typeof row.l8Follow.book === 'string'
        ? { book: row.l8Follow.book.trim().slice(0, 100), platform, ...(row.l8Follow.advertiserIds ? {advertiserIds:mediaIds(row.l8Follow.advertiserIds),recordIds:row.l8Follow.recordIds} : {}) } : null,   // 2026-11-17 选素材闸产物（CL_MAT_IDS/CL_MAT_NAMES 注入源）
      matGroupIds, matGroupNames,
    }
  };
}

async function revalidateL4Rows(rows) {
  const productGroups = new Map();
  const results = rows.map(row => {
    try {
      const checked = l4Validate(row);
      if (checked.error) throw Error(checked.note || '行参数未通过校验');
      const v = checked.v, context = row.accSetContext;
      const meta = {id:row.accSet, acc:row.acc, chain:v.chain, platform:v.platCN};
      if (!context?.cid || !L4_ACC().includes(meta.acc)) throw Error('缺少本机投放账户或 CID，请回 L1 核对');
      if (row.clientRunId) {
        const previous = L4_RECOVERY.findClient(row.clientRunId);
        if (previous?.status !== 'settled' || previous.result?.error !== 'acc-set-context-changed' ||
            previous.result.saveState !== 'not-sent' || previous.orangeTarget || previous.resource || previous.prepared ||
            previous.input.row.nc !== v.nc || previous.input.opt.accSetContext?.executionDigest !== context.executionDigest)
          throw Error('已有执行记录，请先核对原回执');
      }
      const parent = bSetOf(meta.id,meta.acc,meta.chain);
      const entry = deliveryCidEntry(parent,context.cid);
      if (!entry) throw Error('原 CID 不存在或关联登录已变更，请先核对投放账户');
      const current = makeRunContext(entry,meta).public;
      if (current.digest !== context.digest || current.instanceId !== context.instanceId ||
          current.route !== context.route || current.miniapp !== context.miniapp ||
          context.id !== meta.id || context.acc !== meta.acc || context.chain !== meta.chain || context.platform !== meta.platform ||
          (current.route === 'wechat') !== Boolean(v.promoteLink))
        throw Error('L1 出参或档位身份已变更，请回 L1 重新出参');
      assertExecutionContext(entry,current,meta,{requireIngest:false});
      const binding = entry.templateBindings?.[v.platCN];
      if (!binding?.strategyId || binding.route !== 'zy' || (current.route === 'wechat' && binding.wholePromotionLink !== true))
        throw Error('当前档模板未通过校验，请先核对投放设置');
      if (!systemLoginConfigured(entry,'cl')) throw Error('请先核对创量登录');
      deliveryAwemeSelection(entry);
      const result = {ok:true,context:current};
      if (current.libIn && (!/^\d+$/.test(v.productId) ||
          (current.route === 'wechat' && !/^\d+$/.test(v.ingestEbpId)))) throw Error('缺少可核验的商品回执，请回 L1 核对商品');
      if (current.libIn && (current.libId !== context.libId || context.libIn !== true)) {
        const key = JSON.stringify([current.id,current.acc,current.chain,current.cid,current.platform,current.executionDigest,v.ingestEbpId]);
        if (!productGroups.has(key)) productGroups.set(key,[]);
        productGroups.get(key).push({v,result,context:current});
      }
      return result;
    } catch (error) { return {ok:false,note:error.message}; }
  });
  for (const group of productGroups.values()) {
    const {context,v} = group[0];
    const checked = await nbVerify({acc:context.acc,chain:context.chain,accSet:context.id,accSetContext:context,
      ebpid:v.ingestEbpId,books:group.map(({v})=>({book:v.book,rowName:v.productName || v.book,platform:v.platform}))})
      .catch(()=>null);
    const products = new Map((checked?.ok ? checked.results : []).map(row=>[row.rowName,row.productId]));
    for (const {v,result} of group) {
      if (products.get(v.productName || v.book) !== v.productId) {
        result.ok = false;
        result.note = checked?.ok ? '当前商品库未核验到原商品 ID，请回 L1 核对商品'
          : '商品库核验未完成，请核对巨量登录或商品库后在 L4 再核验';
        delete result.context;
      }
    }
  }
  return results;
}

async function l4Run(v, opt) {
  const confirmReal = opt.confirmReal === true; // 2026-11-16 作者令⑥：零写入预演（dry/CL_NO_SAVE/CL_DRY）UI+API 整体删除——只留真存单路
  const accRaw = String(opt.acc || '').toUpperCase();
  const acc = accRaw === 'B' || accRaw === 'C' ? accRaw : 'A';   // 2026-11-08 机器C 转正令：C 账号接入（页面按本机服务集单选）
  const cust = customerMode();                                    // 2026-11-09 客户机 L4 接线（account.json 存在=客户模式）
  if (!L4_ACC().includes(acc)) {
    return { ok: false, error: 'account-not-served', note: `本机 panel 不服务 L4 账号 ${acc}（本机 L4_ACCS=${L4_ACC().join(',')}）——A 在电脑D、B 在机器1、C 在机器C（方案甲），禁换路` };
  }
  // 2026-11-09 C·NB 解禁（design §5.1）：C·NB 改走智擎 cl-run4（CL_VARIANT=NB），原 c-nb-not-wired 拦截删除
  if (process.env.L1_PROBE_ALLOW !== '1') {
    return { ok: false, error: 'run-disabled', note: '本机 panel 未开放跑手执行（Mac 禁执行跑手红线）——在执行机以 L1_PROBE_ALLOW=1 启动 panel 才可用' };
  }
  if (!confirmReal) {
    return { ok: false, error: 'confirm-required', note: '保存策略与提交广告均为写操作，请先勾选「我确认执行」' };
  }
  const autoSubmit = opt.autoSubmit === true;
  if (!productFeatures.submitAds && (autoSubmit || opt.recoveryAction === 'submit-resume')) {
    return { ok: false, error: 'customer-strategy-only', note: '客户版 L4 仅支持生成和保存策略' };
  }
  if (opt.scheduledAt !== undefined && opt.recoveryAction !== 'reconcile') {
    const note = !autoSubmit ? '预约须开启直接提交广告' : scheduleError(opt.scheduledAt);
    if (note) return {ok:false,error:'schedule-invalid',note};
  }
  const materialCount = (Array.isArray(v.matIds) ? v.matIds.length : 0) + (Array.isArray(v.matGroupIds) ? v.matGroupIds.length : 0);   // 2026-11-20 P2：图文组计入素材闸
  const submitRefuse = (error, note) => { console.error('[l4submit] requested=true materialCount=' + materialCount + ' status=refused reason=' + error); return { ok: false, error, note, autoSubmit, materialCount }; };
  if (!opt.recoveryAction && autoSubmit && !materialCount) return submitRefuse('submit-materials-required', '已勾自动提交，但本行没有保存素材选择；未分配资源或保存策略');
  if (autoSubmit && ['cl-submit-api.mjs', 'cl-runtime-fixture.mjs', 'cfg2thin.mjs', 'l4-submit-state.mjs', 'l4-submit-journal.mjs'].some(file => !fs.existsSync(path.join(PROJECT_ROOT, 'runner', file)))) return submitRefuse('submit-dependency-missing', '本机自动提交依赖不完整；未分配资源或保存策略');
  if (autoSubmit && opt.route === 'legacy') return submitRefuse('submit-route-unsupported', '旧版跑手未接自动提交；未分配资源或保存策略');
  // 2026-11-14 作者令清理：C·NB/C·常规 cid-1/cid-2 选池闸与 CL_ACC_SET 注入整体移除（C 回退 cid-1 缺省）；
  //   accSet 提取保留——**L4 账户池删干净、池只认 L1 行载荷**（B 档门见下；L4 不设任何池选择位）
  const accSet = String(opt.accSet || '').trim();
  if (CUSTOMER_PANEL && !accSet) return { ok: false, error: 'acc-set-required', note: '请从 L1 发送已选择本机账户档的行' };
  // 2026-11-14 B·投放账户档 v2（std 必选无缺省 / NB 可选=原 spec 必选只对 B·常规）：行级 accSet（来自 L1 载荷）
  //   std 缺/非法/链不符 → acc-set-required 早拒（不碰端口/组合账/台账）；bid-1 合法=不注入账户（模板预绑现行为）
  //   nb 未选=现 NB 行为（旧版 cl-std-nb）；选了须为注册 nbid-N → 智擎 cl-run4 档池轮换（作者裁决）
  if (accSetsSupported(acc) && v.chain === 'std' && (acc === 'B' || accSet) && !bSetOf(accSet, acc, 'std')) {
    return { ok: false, error: 'acc-set-required', note: opt.accSetContext && accSet ? '原档位已删除，请重新选择账户档' : 'B·常规生成必须带本行 L1 所选账户池 accSet（bid-1 原配置 / bid-N 自建档，无缺省）——回 jz1 重新「生成参数」后送L4' };
  }
  const parentStd = (accSetsSupported(acc) && v.chain === 'std' && accSet) ? bSetOf(accSet, acc, 'std') : null;
  const parentNb = (accSetsSupported(acc) && v.chain === 'nb' && accSet) ? bSetOf(accSet, acc, 'nb') : null;
  const cid = opt.accSetContext?.cid;
  const bsetStd = cid ? deliveryCidEntry(parentStd, cid) : parentStd;
  const bsetNb = cid ? deliveryCidEntry(parentNb, cid) : parentNb;
  if ((cid || (parentStd || parentNb)?.cids?.length) && (!cid || !(bsetStd || bsetNb))) {
    return { ok:false, error:'cid-stale', note:'请重新从 L1 选择已核验的 CID' };
  }
  if (accSetsSupported(acc) && v.chain === 'nb' && accSet && !bsetNb) {
    return { ok: false, error: 'acc-set-required', note: opt.accSetContext ? '原档位已删除，请重新选择账户档' : 'B·NB 账户档须为注册的 nbid-N（或不选=现 NB 行为）——回 jz1 重新「生成参数」后送L4' };
  }
  if (windowsCustomer && !(bsetStd || bsetNb)?.deliveryPreset) return { ok: false, error: 'delivery-preset-required', note: '请从已填写投手名称的账户生成书单并送 L4' };
  let l4Context;
  try { l4Context = assertExecutionContext(bsetStd || bsetNb, opt.accSetContext || null, { id: accSet, acc, chain: v.chain, platform: v.platCN }, { requireIngest: false }); }
  catch (e) {
    const note = windowsCustomer && e.message.startsWith('本行商品库/账户池/模板配置已变更')
      ? '投放配置已变更，请在 L4 待发表格点「重新核验投放配置」' : e.message;
    return { ok:false,error:'acc-set-context-changed',note };
  }
  const selectedBinding = (bsetStd || bsetNb)?.builtin ? null : (bsetStd || bsetNb)?.templateBindings?.[v.platCN];
  if ((bsetStd || bsetNb) && !(bsetStd || bsetNb).builtin && (!selectedBinding || selectedBinding.route !== 'zy' || !selectedBinding.strategyId)) return { ok:false, error:'template-binding-required', note:'档模板缺已验证ID绑定，请重新保存账户档；未分配资源/启动跑手' };
  const selectedIngestSet = bsetStd || bsetNb;
  const wechat = selectedIngestSet?.route === 'wechat';
  const ing1to1 = !!(selectedIngestSet && !selectedIngestSet.builtin && selectedIngestSet.libIn !== false);
  if (wechat !== Boolean(v.promoteLink)) return { ok:false, error:'route-link-mismatch', note:'推广链接格式与账户链路不符，请从 L1 重新送入' };
  if (wechat && selectedBinding?.wholePromotionLink !== true) return { ok:false, error:'wechat-template-path-mode', note:'请重新校验微链路模板，路径参数须为「手动填写」和「按商品」' };
  if (!systemLoginConfigured(selectedIngestSet, 'cl')) return { ok:false, error:'delivery-login-required', note:'创量账号已变更，请在书单出参登录并保存投放设置' };
  if (wechat && ing1to1 && !/^\d+$/.test(v.ingestEbpId || '')) return {ok:false,error:'ingest-organization-required',note:'缺少微链路入库组织回执，请从书单出参重新送 L4'};
  if (ing1to1 && !String(v.productId || '').trim()) return { ok: false, error: 'ingest-receipt-required', note: '本档启用入库，缺本行商品ID，未分配端口或商品组合' };
  const combo = await import('../combo.mjs');
  // 2026-11-09 C·NB 走智擎 cl-run4（CL_VARIANT=NB），**不经 cl-std-nb**（design §5.1）
  // 2026-11-09 作者拍板「走推荐」（谢雨洁机接线）：**客户机 NB 同走智擎 cl-run4**——cl-std-nb 读的是
  //   account.mjs 写死的作者 CL_STD_NB（客户档案覆盖不了），客户机禁走；客户 NB 模板=CL_TPL 逐平台（clTplOf）
  // ✅ 2026-11-10 A 侧创量换新号（yifen7121）：**A·NB 也走 cl-run4**——旧 CL_STD_NB.A 标准版策略 10002515190
  //   属旧创量号（六月传媒-88）已不存在，新号 NB 模板=智擎 `NB<平台>`（47256-47268 实盘名）→ cl-std-nb 仅剩
  //   B 账号走（B 不换号，机器1 9265 旧号照旧）。
  // ⛔ 2026-11-14 作者令（L4 同步接上 L1）：**显式选路、废除隐式分派**——L4 页面 `route`（zy|legacy）直接决定跑手：
  //   legacy=cl-std-nb（标准版旧版面）、zy=cl-run4（智擎）；链（NB/常规）由 L1 行载荷给定。
  //   旧版可用性=仅 B（A 旧创量号已死、C/客户机未接旧版）→ 其它账号选旧版早拒 route-not-supported。
  const route = opt.route === 'legacy' ? 'legacy' : 'zy';   // 缺省智擎（与页面单选缺省一致）
  if (route === 'legacy' && (bsetStd || bsetNb) && !(bsetStd || bsetNb).builtin) return { ok: false, error: 'route-set-not-supported', note: '自建账户档仅支持智擎路；旧版尚未适配档池及模板验证，未启动跑手' };
  if (route === 'legacy' && !(acc === 'B' && !cust)) {
    return { ok: false, error: 'route-not-supported', note: '旧版路仅 B 账号可用（A 旧创量号已不存在、C/客户机未接旧版）——把「路」切回智擎再生成' };
  }
  const script = route === 'legacy' ? 'cl-std-nb.mjs' : 'cl-run4.mjs';
  const abs = path.join(PROJECT_ROOT, 'runner', script);
  if (!fs.existsSync(abs)) return { ok: false, error: 'script-missing', cmd: script };   // 分配前查，不白烧格子
  if (windowsCustomer && autoSubmit && !opt.recoveryAction) {
    try { deliveryAwemeSelection(selectedIngestSet); }
    catch (error) {
      if (error.code !== 'wechat-aweme-selection-required') throw error;
      return { ok:false, error:error.code, note:error.message, saveState:'not-sent', autoSubmit };
    }
  }
  if (opt.preflightOnly === true) return { ok: true, preflight: true };
  const cfg = L4_CFG[acc];
  let port = Number(opt.port) || cfg.port;   // 2026-11-06 L1 并行：闸分的口；单发请求=缺省口（零扰动）

  const customSet=bsetStd||bsetNb;
  let directSession;
  if (customSet && !customSet.builtin) {
    try { directSession=clSnapshotFor(customSet); }
    catch (error) { return {ok:false,error:'material-session-unavailable',note:error.message}; }
  }
  if (opt.materialOrgId && opt.recoveryAction !== 'reconcile') {
    try {
      if (!directSession || !/^\d+$/.test(opt.materialOrgId)) throw Error('素材组织或创量会话无效');
      const {post} = await openClHttp(directSession.snapshot, directSession.login);
      const candidates = await listMaterialOrganizations(post, opt.materialOrgId);
      if (!candidates.some(row => row.id === opt.materialOrgId)) throw Error('所选素材组织无上传权限，请重新加载组织列表');
    } catch (error) { return {ok:false,error:'material-org-invalid',note:error.message}; }
  }
  // 1) 端口保活（拉不起来=不带病跑；同样在分配前）
  const ep = path.join(PROJECT_ROOT, 'runner', 'ensure-port.mjs');
  if (!directSession && fs.existsSync(ep)) {
    const e = await l1Spawn(ep, [String(port)], { ENSURE_FORM: 'headless' }, 150000);
    if (e.exitCode !== 0) return { ok: false, error: 'ensure-port-failed', ports: [port], exitCode: e.exitCode, stderrTail: String(e.stderr || '').slice(-800) };
  }

  // 2) 组合分配（分配即扣；账本/商品表/号轴按账号×链分流；2026-11-16 预演档删除 → 恒真分配）
  //    ✅ 2026-11-08 作者令「同 A/B 商品×号格位」：C 也走组合账——商品表=assets/manju-lib-c.tsv（博建短剧/漫剧
  //    1288498409686803，~~31 行快照~~ **2026-11-12 作者令重导 118 行**（老 31 行保序 1..31 + 新 87 行追加
  //    32..118，容量 558→2124、剩余 32→1598；combo.mjs 缓存键已补 mtime，重导免重启即生效）；
  //    ⛔ 2026-11-09 作者令纠错：旧 646 行表=探错库炫洋茂-小说-微小ww 作废重导、
  //    台账同刻重置）× 号轴 DOUYIN_C18（新创量账户 18 号，探针实测序）；原「C 无组合账（单号时间秋2+商品按书行）」
  //    退化档作废（时间秋2 已不在新账户号池）。
  //    ✅ 2026-11-09 C·NB（design §5.5）：comboFiles(acc, chain) → NB 号轴账本 cl-combo-nb-c.json——
  //    商品=入库书行 1:1（v.productId 入库回执传入，不占商品格），只轮转号轴。
  const cfBase = combo.comboFiles(acc, v.chain);   // {account, ledger, libFile, axis[, noProductTable]}——alloc 与记账共用同一账本路径
  // 2026-11-16 v3 档分商品表：行级 accSet 非内置档 && std 链 && 有 libId → 商品表/账本按档分键（alloc/commit/release 三函数同参）；
  //   入库=是 ⇔ 有 libId；NB noProductTable 不适用（商品=入库书行 1:1）；无档/bid-1/入库=否=现表逐字节零变化；缺表 fail-loud。
  const _bsPre = bsetStd || bsetNb;
  const useSetLib = !!(_bsPre && !_bsPre.builtin && String(_bsPre.libId || '').trim());
  let plannedAdvertiser;
  const bindingsRequired = useSetLib && (CUSTOMER_PANEL || _bsPre.awemeBindings);
  if (bindingsRequired && v.chain === 'nb' && !_bsPre.cid && !opt.recoveryAction) {
    const rotation = await import('../cl-acc-rotate.mjs');
    const state = rotation.status(acc, accSet, {poolRows:_bsPre.pool});
    plannedAdvertiser = _bsPre.nbMode === 'reuse' ? state.nextCycleId : state.nextRotateId;
    if (!plannedAdvertiser) return {ok:false,error:'account-pool-empty',note:'当前档的 NB 广告账户池已用尽'};
  }
  const cf = useSetLib ? l4LedgerScope({acc,chain:v.chain,set:accSet}, combo,
    plannedAdvertiser ? [plannedAdvertiser] : opt.orangePlan?.advertisers || v.l8Follow?.advertiserIds, cid ? _bsPre : undefined).combo : cfBase;
  const recoveryRecord=opt.recoveryAction ? openRecoveryStore().read(opt.recoveryId) : null;
  const recoveringSaved=!!recoveryRecord;
  if(recoveringSaved && (route!=='zy'||(!recoveryRecord.prepared?.legacy&&(!recoveryRecord.resource||recoveryRecord.resource.ledger!==cf.ledger)))) return {ok:false,error:'recovery-scope-changed',saveState:recoveryRecord.result?.saveState||'unknown',strategyId:recoveryRecord.result?.strategyId||'',note:'恢复账本/路线不符，未重新保存或提交'};
  // 2026-11-17 令⑦ L4 商品口径（作者裁决「入库书行 1:1 直选、只轮抖音号」）：
  //   档 libIn=是 且行带入库回执 productId → 商品=入库书行 1:1（noProductTable 档：不读商品表、不占商品格、只轮抖音号轴）；
  //   档 libIn=否 → 商品×抖音号双轴轮换（读档库商品表）；无档/bid-1 → 现行为逐字节零变化。
  if (useSetLib && !ing1to1 && !fs.existsSync(cf.libFile)) {
    return { ok: false, error: 'acc-set-lib-missing', note: `档分商品表缺失（${path.basename(cf.libFile)}）——回「档管理」点「重导商品表」修复；禁回落现表禁带病跑` };
  }
  // 创量查重键由接口生成。本地按同一投放上下文关联已取证的商品×抖音号候选。
  const conflictOptions = autoSubmit && !windowsCustomer ? {
    conflictScope: createHash('sha256').update(JSON.stringify([
      acc, accSet, opt.accSetContext?.executionDigest, v.chain, v.platform, v.chain === 'nb' ? v.book : '',
    ])).digest('hex'),
    conflictProductId: (acc === 'C' || v.chain === 'nb') ? v.productId : '',
  } : {};
  const receiptProduct = ing1to1 || (!wechat && !!cf.noProductTable);
  const lookupComboProduct = windowsCustomer && !receiptProduct;
  let cb = recoveringSaved ? recoveryRecord.resource?.combo||null : null;
  if(!recoveringSaved) {
    try {
      cb = combo.alloc(v.book, v.chain, {
        ...cf, ...conflictOptions, ...(useSetLib || wechat ? { noProductTable: ing1to1 } : {}),
        ...(receiptProduct ? { noProductTable: true, productId: v.productId || '', productName: v.productName || v.book } : {}),
      });
    }
    catch (err) { return { ok: false, error: `combo-exit${err.exitCode || 4}`, note: String(err.message || err) }; }
  }

  if(opt.recoveryId&&!recoveringSaved) openRecoveryStore().resource(opt.recoveryId,{ledger:cf.ledger,combo:cb});

  // 3) 组装跑手 env/argv（模板名按账号分流：A=常规<平台>／B=常规-<平台>／C=CL_TPL.C 通用模板）
  const LINK = v.promoteLink || (v.params ? `${v.page}?${v.params}` : v.page);
  const isCNb = (acc === 'C' || acc === 'A' || cust) && v.chain === 'nb';   // 2026-11-09 客户机 NB 分库同 C 口径（machine assets nbLibId/nbLibName 供数）；2026-11-10 作者令 A·NB 接入库段 → A 并入分库口径（cfg.nbLibId=智擎版-汪自立-抖小）
  const base = {
    CL_LOOKUP_COMBO_PRODUCT: lookupComboProduct ? '1' : '0',
    CL_L4_ZERO_DEDUP: windowsCustomer ? '1' : '0',
    CL_MATERIAL_ORG_ID: opt.materialOrgId || '',
    CL_SCHEDULED_AT: opt.scheduledAt || '',
    CL_ORANGE_STAGE:opt.orangePlan?.stage || '',
    CL_ORANGE_PAGE:JSON.stringify(opt.orangePlan?.page || null),
    CL_FOLLOW_ADVERTISERS:opt.orangePlan ? JSON.stringify(opt.orangePlan.advertisers) : v.l8Follow?.advertiserIds ? JSON.stringify(v.l8Follow.advertiserIds) : '',
    CL_RECOVERY_ACTION:'',CL_RECOVERY_ID:'',CL_SUBMIT: '0', CL_SUBMIT_GO: '0', CL_MAT_KIND: v.matKind || 'ordinary', CL_MAT_GROUP_IDS:'', CL_MAT_GROUP_NAMES:'', CL_MAT_IDS: '', CL_MAT_NAMES: '', // Do not inherit a previous process-level submission intention.
    CL_HTTP_SESSION_KEY:directSession?.key || '', CL_HTTP_SESSION_VERSION:directSession?.snapshot.sessionVersion || '',
    ACCOUNT: acc, CL_LINK: LINK, CL_BOOK_FULL: v.book, CL_SAVE_NETRETRY: '0', // 网页版写请求未知态零运行内重发。
    CL_NAME_SUFFIX: (v.slot ? '-槽' + v.slot : '') + (cid ? '-' + accSet + '-' + cid : ''),
    // 2026-11-09 C·NB 库分流（design §5.3）：NB 商品查找库=鹏市新-王伟-超超小（nbLibId 3485980577367850），
    //   与常规的 博建短剧/漫剧（1288498409686803）分库；A/B 无 nbLibId 键零变化
    CL_LIB_ID: isCNb ? (cfg.nbLibId || cfg.libId) : cfg.libId,
    // 2026-11-09 作者「改成新给的」：C·NB 显示库名=鹏市新-王伟-超超小（cl-run4 [vars] 用）；A/B 无键零变化
    // ✅ 2026-11-10 作者令「要改」：std 显示库名也走 cfg.libName（A=勤乐短剧-汪自立，BUILTIN_L4_CFG.A）——
    //   原缺省回落 goodsLib() 旧名「微大-汪自立-智擎版-一类」误导日志；B/C 无 libName 键 → 空对象零变化。
    ...(isCNb ? { CL_LIB_NAME: String(cfg.nbLibName || '') } : (cfg.libName ? { CL_LIB_NAME: String(cfg.libName) } : {})),
    CL_PORT: String(port),                      // 2026-11-06：跑手按本口连 CDP（cl-run4/cl-std-nb 均认 CL_PORT）
  };
  // 2026-11-14 作者令清理：C 的 CL_ACC_SET 注入随 cid 定制移除（cl-acc-rotate 缺省 cid-1 池）；B 档注入见下
  // 2026-11-14 B·投放账户档 v2：两链行级档透传 CL_ACC_SET（std→STD_ROTATE 整池注入；nb→ROTATE 档池轮换）；bid-1=不进档分支现行为
  const bset = bsetStd || bsetNb;
  if (bset) base.CL_ACC_SET = accSet;
  if (bset && !bset.builtin) {
    const binding = bset.templateBindings?.[v.platCN];
    if (!binding || binding.route !== 'zy' || !binding.strategyId) return { ok: false, error: 'template-binding-required', note: '档模板缺已验证ID绑定，请重新保存账户档；未启动策略跑手' };
    base.CL_TEMPLATE_ID = String(binding.strategyId);
  }
  // 2026-11-16 作者令「保存建链后可延用到L4建策略」：档 sysCred.cl 两值齐 → 注 MOBGI_USER/MOBGI_PASS——
  //   池 loginInstance 与 cl-run4 clRelogin 均继承本 env → mobgi-login 按所给账密填登（值不入日志）；
  //   所给账号必须=端口锚定账号（保存前 keepalive 已拦过），故 id闸/串号闸口径零变化。
  if (bset && bset.sysCred && bset.sysCred.cl) {
    const _cu = String(bset.sysCred.cl.account || '').trim(), _cp = String(bset.sysCred.cl.password || '');
    if (_cu && _cp) { base.MOBGI_USER = _cu; base.MOBGI_PASS = _cp; }
  }
  // 商品库 ID（作者裁决3「LIB_ID=商品库，要入库必填」）：覆盖 CL_LIB_ID（与 L2 入库同源）；未带档=不注入=现值零变化
  if (bset && bset.libId) base.CL_LIB_ID = String(bset.libId); // 入库=否档无 libId → 不注 → 回落 cfg 现值（2026-11-14 入库开关=旧路径）
  // 2026-11-14 作者令「小程序从档里获取」：自建档激活 → 注 L1_ACC_SET+L1_CHAIN，cl-run4 经 l1Miniapp/edan 档分支
  //   吃档小程序/E段（bid-1 内置=跳过 → bSetActive 对 B_BUILTIN 返 null，逐字节现行为）；行链与档链已由门校验一致
  if (bset && !bset.builtin) { base.L1_ACC_SET = accSet; base.L1_CHAIN = v.chain; base.L1_ACC_SET_CONTEXT = l4Context.encoded; }
  if (cb) { base.CL_PRODUCT_ID = cb.productId; base.CL_PRODUCT_NAME = cb.productName; base.CL_DOUYIN = cb.douyin; }
  base.CL_BOUND_AWEME_ID = cb?.awemeId || '';
  base.CL_EXPECT_ADVERTISER = plannedAdvertiser || '';
  base.CL_EBPID = wechat && ing1to1 ? v.ingestEbpId : isCNb ? (cfg.nbEbpId || cfg.ebpid) : cfg.ebpid;
  // 2026-11-14 作者令清理：cid-2 CL_EBPID 覆盖随 cid 定制移除（组织恒走 cfg.ebpid 现值）
  // 2026-11-14 v2：原「B 档可选 ebpId 覆盖」撤销（作者裁决3 澄清字段=LIB_ID 商品库，ebpId 字段随 v1 废除；组织仍走 cfg.ebpid 现值）
  if (receiptProduct && (cid || acc === 'C' || isCNb) && v.productId) base.CL_PRODUCT_ID = v.productId;  // 客户版排列组合使用分配的商品 ID。
  // 直提使用本行已核验的素材。
  if (Array.isArray(v.matIds) && v.matIds.length) {
    base.CL_MAT_IDS = v.matIds.join(',');
    if (Array.isArray(v.matNames) && v.matNames.length) base.CL_MAT_NAMES = JSON.stringify(v.matNames); // JSON 数组防名字含逗号被切
    if (confirmReal && autoSubmit) { base.CL_SUBMIT = '1'; base.CL_SUBMIT_GO = '1'; base.L1_CHAIN = v.chain; base.CL_SUBMIT_PLATFORM = v.platform; base.CL_SUBMIT_BID = opt.accSet || 'bid-1'; }
  }
  // 2026-11-20 P2 图文组（铁规5：JSON 注入，禁 shell 字符串拼接；spawn 走参数数组 env 对象）
  if (Array.isArray(v.matGroupIds) && v.matGroupIds.length) {
    base.CL_MAT_GROUP_IDS = JSON.stringify(v.matGroupIds);
    if (Array.isArray(v.matGroupNames) && v.matGroupNames.length) base.CL_MAT_GROUP_NAMES = JSON.stringify(v.matGroupNames);
    if (confirmReal && autoSubmit) { base.CL_SUBMIT = '1'; base.CL_SUBMIT_GO = '1'; base.L1_CHAIN = v.chain; base.CL_SUBMIT_PLATFORM = v.platform; base.CL_SUBMIT_BID = opt.accSet || 'bid-1'; }
  }
  if(opt.recoveryId) base.CL_RECOVERY_ID=opt.recoveryId;
  if(recoveringSaved) base.CL_RECOVERY_ACTION=opt.recoveryAction;
  let tplName, env;
  if (route === 'legacy') {
    // ── 2026-11-14 旧版路（cl-std-nb，仅 B）：模板=档 clTpl[平台]（两路同源，作者令「模板名从 L1 拉到 L4」，如 NB番茄抖小）──
    //   NB 无档 → 回落 `NB-<平台>`（旧路径保留，等作者废除令）；std 必选档（上方 acc-set-required 门已拦无档）。
    const boundL = (bset && !bset.builtin && bset.clTpl) ? String(bset.clTpl[v.platCN] || '') : '';
    if (bset && !bset.builtin && !boundL) return { ok: false, error: 'acc-set-corrupt', note: `档 ${bset.id} 缺 clTpl.${v.platCN}——回「档管理」补齐后重发` };
    tplName = boundL || (v.chain === 'nb' ? `NB-${v.platCN}` : `常规-${v.platCN}`);
    env = { ...base, CL_COMBO_MODE: '1', CL_STD_STRATEGY_NAME: tplName, CL_STD_MODE: v.chain === 'nb' ? 'nobid' : 'regular' };
    const dmp = (bset && bset.plats && bset.plats[v.platCN] && bset.plats[v.platCN].miniapp) || '';
    if (dmp) env.CL_MINIAPP = dmp;   // 小程序从档（cl-std-nb 认 CL_MINIAPP=直通位）
  } else if (v.chain === 'std') {
    if (acc === 'C' || cust) {
      // C 不传 CL_STRATEGY/CL_ZERO_RW：cl-run4 缺省回落 account.clTplOf('常规')=CL_TPL.C（2026-11-08 起=`常规-{plat}`
      // 实盘逐平台 45285-45293，cl-run4 按命名码 P 段替换），ZERO_RW 判据 `acc∈{A,B}` 天然关 → 走全量选行选号（组合格位）。
      // 2026-11-09 客户机同走 clTplOf（CL_TPL.1.A=客户实盘模板名，禁用下方 A/B 作者写死名）；客户 acc=A
      //   → 显式 CL_ZERO_RW:'0' 关零改写档，与 A/B 同口径走组合格位（商品表×号轴）。
      const AM = await import('../account.mjs');
      const bound = bsetStd && !bsetStd.builtin ? String(bsetStd.clTpl?.[v.platCN] || '') : '';
      if (bsetStd && !bsetStd.builtin && !bound) return { ok: false, error: 'acc-set-corrupt', note: '所选档缺该平台创量模板，禁止回落' };
      tplName = bound || AM.clTplOf('常规', v.platCN, acc) || '常规-{plat}'; // 2026-11-09 修：显式传请求账号（panel 进程 acc() 缺省 A，曾误显示 A 档名）
      env = { ...base, CL_VARIANT: '常规', ...(cust ? { CL_ZERO_RW: '0' } : {}), ...(bound ? { CL_STRATEGY: bound } : {}) };
    } else {
      // 2026-11-14 v2 裁决7：B 自建档 → 策略模板=档绑定 clTpl[平台]（作者人工建于创量；缺=档数据损坏，停问禁回落默认模板）
      const bound = (bsetStd && !bsetStd.builtin && bsetStd.clTpl) ? String(bsetStd.clTpl[v.platCN] || '') : '';
      if (bsetStd && !bsetStd.builtin && !bound) return { ok: false, error: 'acc-set-corrupt', note: `档 ${bsetStd.id} 缺 clTpl.${v.platCN}——回「档管理」补齐后重发` };
      tplName = bound || (acc === 'B' ? `常规-${v.platCN}` : `常规${v.platCN}`);  // 实盘精确名（A 42676…42681／B 42683…42690 带连字符）
      env = { ...base, CL_VARIANT: '常规', CL_STRATEGY: tplName, CL_ZERO_RW: '0' }; // 0=关零改写档，走回选行选号
    }
  } else {
    // 智擎 NB（2026-11-14 显式选路：route=zy 且链=nb 进此；不再按 acc 隐式分派）
    if (acc === 'B' && !cust && !bsetNb) return { ok: false, error: 'acc-set-required', note: '智擎路 B·NB 须带本行 L1 所选档（nbid-N；档 clTpl=智擎 NB 模板）——回 jz1 选档后送L4；或把「路」切到旧版（原 NB 路径，无档可跑）' };
    // 2026-11-09 C·NB（design §5.2）：智擎 NB 模板 clTplOf('NB')=「NB-{plat}」（实盘 45276-45284，命名码 P 段
    //   精确命中）；CL_VARIANT=NB 一处联动（MODE=nobid/策略名 NB<平台><全称>/NB 30min 防重窗/nobid 面板），
    //   禁 CL_MODE+CL_STRATEGY 手工拼装。商品=CL_PRODUCT_ID 直选（入库回执行 ID）、号=组合轴 cb.douyin。
    //   2026-11-09 客户机 NB 同走本分支（作者拍板「走推荐」）：clTplOf('NB')=CL_TPL.1.A.NB=客户实盘模板名。
    // ✅ 2026-11-10 A·NB 并入本分支（换创量新号，见上方 script 注）：clTplOf('NB',plat,'A')=「NB<平台>」
    //   （新号 47256-47268）；A 的 combo 格位 cb 照旧经 base.CL_PRODUCT_ID/CL_DOUYIN 直传。
    const AM = await import('../account.mjs');
    // 2026-11-14 v2：B·NB 自建档（bsetNb）改走智擎 cl-run4（作者裁决「NB 沿轮换：一策略一账户」）——
    //   模板=档绑定 clTpl[平台]（作者人工建于智擎策略库，命名如 NB点众抖超超小）；CL_ACC_SET 供 cl-run4 ROTATE 档池 claim
    const boundNb = (bsetNb && bsetNb.clTpl) ? String(bsetNb.clTpl[v.platCN] || '') : '';
    if (bsetNb && !boundNb) return { ok: false, error: 'acc-set-corrupt', note: `档 ${bsetNb.id} 缺 clTpl.${v.platCN}——回「档管理」补齐后重发` };
    tplName = boundNb || AM.clTplOf('NB', v.platCN, acc) || 'NB-{plat}'; // 2026-11-09 修：同上，显式传请求账号
    env = { ...base, CL_VARIANT: 'NB', ...(bsetNb ? { CL_STRATEGY: tplName, CL_ACC_SET: accSet } : {}) };
  }
  if(opt.recoveryAction==='reconcile'){env.CL_SUBMIT='0';env.CL_SUBMIT_GO='0';if(recoveryRecord?.prepared?.direct)env.L1_CHAIN=v.chain;}
  const chainTag = `${v.chain === 'nb' ? 'NB' : '常规'}·${route === 'legacy' ? '旧版' : '智擎'}`; // 2026-11-14 四值（链×路）：常规·智擎/常规·旧版/NB·智擎/NB·旧版
  console.log(`[l4] ${acc} 口=${port} ${chainTag} ${v.platCN} 《${v.book}》 ${cb ? `格位(${cb.p},${cb.d}) 商品=${cb.productName} 号=${cb.douyin} ` : '（未分配格位）'}模板=${tplName}`);

  // 4) spawn（单本、非 0 即停不重试）
  // 2026-11-10 L4 进度条：spawn 前注册快照 + l1Spawn 补传 onChunk（第 5 参）实时解析 stderr [stage]；
  //   进度回调只做观测，任何异常吞掉绝不影响跑手执行与回执（同 jz1 仓库进度条口径）。
  const pkey = opt.recoveryId || `${acc}|${v.book}|${v.platform}|${v.chain}`;
  l4Prog.set(pkey, { clientRunId: opt.clientRunId || '', book: v.book, acc, chain: v.chain, platform: v.platform, platCN: v.platCN,
                     port, stage: 'init', stageSeq: 1, lastLog: '', lastLogAt: 0, startAt: Date.now() });
  let _pbuf = '';
  const onChunk = (stream, b) => {
    try {
      if (stream !== 'stderr') return;
      const prog = l4Prog.get(pkey); if (!prog) return;
      _pbuf += String(b);
      const lines = _pbuf.split('\n'); _pbuf = lines.pop() || '';   // 保留残行，防 chunk 边界把 [stage] 行劈成两半
      for (const ln of lines) {
        const m = /\[stage\]\s*([a-z]+)/.exec(ln);
        if (m && L4_STAGE_SEQ[m[1]]) { prog.stage = m[1]; prog.stageSeq = L4_STAGE_SEQ[m[1]]; continue; }
        const t = ln.trim(); if (t) { prog.lastLog = t.slice(0, 160); prog.lastLogAt = Date.now(); }
      }
    } catch { /* 进度解析失败绝不影响主流程 */ }
  };
  const t0 = Date.now();
  let r;
  try { r = await l1Spawn(abs, [v.nc], env, L4_TIMEOUT, onChunk); }
  finally { l4Prog.delete(pkey); }   // 收尾必删（成败/异常/超时被杀全覆盖）→ 无幽灵跑中行
  const ms = Date.now() - t0;
  const out = String(r.stdout || '');
  const receipt = parseSaveState(out);
  if(recoveringSaved && !['saved','verified'].includes(receipt.saveState)){receipt.saveState=recoveryRecord.result?.saveState||'saved';receipt.strategyId=recoveryRecord.result?.strategyId||'';receipt.canRelease=false;}
  const diagnostic = l4Diagnostic(r, receipt);
  const submitState = parseSubmitState(r, { requested: autoSubmit });
  const accepted = autoSubmit && submitState.status === 'accepted' && r.exitCode === 0;
  const finished = accepted || (r.exitCode === 0 && receipt.saveState === 'verified' && (!autoSubmit || submitState.status === 'verified'));
  if (accepted) diagnostic.reason = 'ok';
  else if (submitState.reason === 'duplicate-blocked') diagnostic.reason = 'duplicate-blocked';
  if (autoSubmit && receipt.saveState === 'verified' && submitState.status !== 'verified') diagnostic.reason = submitState.reason === 'receipt-missing' ? 'submit-receipt-missing' : 'submit-unverified';
  const sidM = out.match(/策略id=(\d+)/);
  const strategyId = receipt.strategyId || (sidM ? sidM[1] : '');
  // 2026-11-10 C·NB 账户轮换「媒体账户」列：跑手 stdout 吐 [rotacc] 精准账户名|ID（cl-run4 ROTATE 档，含预演档）→ 取名入回执
  const rotM = out.match(/^\[rotacc\]\s+(.+)$/m);
  const rotateAcc = rotM ? String(rotM[1]).split('|')[0].trim() : '';
  // ── L0 分段打点（2026-11-06 作者令提速计划）：抽跑手 stdout 的 [timing] 行（各段=累计 ms）──
  let timing = null;
  const tmM = out.match(/^\[timing\] (.+)$/m);
  if (tmM) { try { timing = JSON.parse(tmM[1]); } catch (e) { timing = { parseErr: String((e && e.message) || e).slice(0, 80) }; } }

  // 5) 组合记账（账本路径=分配时同一本，按账号分流；2026-11-16 预演档删除 → 恒真记账）
  let ledgerState = '', note = '';
  const saveState = receipt.saveState;
  if (cb && !r.timeout && !recoveringSaved && receipt.canRelease && receipt.stage === 'direct-submit' && submitState.projectConflicts?.length) {
    combo.recordProjectConflicts(cb.key, submitState.projectConflicts, { ledger: cf.ledger, ...conflictOptions });
    ledgerState = 'conflict';
    const ids = [...new Set(submitState.projectConflicts.flatMap(conflict => conflict.projectIds))];
    note = `创量查重冲突，已记录占用。项目 ID：${ids.join('、')}。本次广告提交请求未发出`;
  } else if (finished) {
    ledgerState = 'ok';
    if (cb && recoveringSaved) combo.recoverVerified(cb.key, strategyId, { ledger: cf.ledger, taskId: accepted ? submitState.taskId : '' });
    if (cb && !recoveringSaved) combo.commit(cb.key, 'ok', { ledger: cf.ledger, saveState, strategyId, stage: receipt.stage, taskId: accepted ? submitState.taskId : '' });
  } else if (receipt.canRelease && (!autoSubmit || receipt.stage !== 'direct-submit' || submitState.status === 'failed')) {
    ledgerState = cb ? 'released' : 'not-allocated';
    const rel = cb ? combo.release(cb.key, { ledger: cf.ledger, saveState: 'not-sent' }) : null;
    const action = autoSubmit ? '提交' : '保存';
    note = diagnostic.reason === 'template-project-naming-invalid' ? `创量模板「${tplName}」缺少可用的项目命名配置，请在创量核对该模板后重试`
      : submitState.reason === 'schedule-invalid' ? '预约时间已失效，请重新选择北京时间'
      : submitState.reason === 'duplicate-blocked' ? '本平台本 BID 同书同链已有提交，本行已拦截'
      : submitState.reason === 'unique-rejected' ? '创量提交前查重未通过，本行未发送广告提交请求，请在详情查看冲突项目'
      : `跑手未发出${action}请求（exit ${r.exitCode}）${cb ? (rel?.rewound ? '；组合已退回' : '；组合保守占用') : ''}`;
  } else {
    ledgerState = 'quarantined'; if(cb)combo.commit(cb.key, 'fail', { ledger: cf.ledger, saveState, strategyId, stage: receipt.stage });
    note = receipt.stage === 'direct-submit' || recoveryRecord?.prepared?.direct
      ? `提交待核对${submitState.taskId ? '，任务ID=' + submitState.taskId : ''}；资源保留占用（exit ${r.exitCode}）`
      : `保存事实=${saveState}，策略ID=${strategyId || '待核'}；资源保留占用，禁止自动重发或退款（exit ${r.exitCode}）`;
  }
  const customerMessage = finished ? '' : l4CustomerMessage({ stderr: r.stderr, template: tplName, timeout: r.timeout });
  if (customerMessage) note = [customerMessage, note].filter(Boolean).join(' ');
  // L0 落盘：每本一行 JSONL（含分段耗时）→ runner/tmp/l4-timing.jsonl（tmp 在禁同步清单内）
  const tRec = { at: new Date().toISOString(), acc, chain: v.chain, platform: v.platform, platCN: v.platCN, book: v.book, autoSubmit, materialCount, submitState, taskId: submitState.taskId, exit: r.exitCode, timeout: !!r.timeout, ms, port, ledger: ledgerState, note, timing, ...diagnostic };
  try { fs.appendFileSync(path.join(PROJECT_ROOT, 'runner', 'tmp', 'l4-timing.jsonl'), JSON.stringify(tRec) + '\n'); }
  catch (e) { console.error('[l4t] 落盘失败:', String((e && e.message) || e)); }
  console.log(`[l4t] ${acc} 口=${port} ${chainTag} ${v.platCN} 《${v.book}》 exit=${r.exitCode}${r.timeout ? '(超时)' : ''} ms=${ms} ledger=${ledgerState} ${timing ? JSON.stringify(timing) : '(跑手未吐[timing])'}`);
  console.log('[l4submit] requestId=' + diagnostic.requestId + ' requested=' + autoSubmit + ' materialCount=' + materialCount + ' status=' + submitState.status + ' reason=' + submitState.reason + ' taskId=' + submitState.taskId);
  if (diagnostic.reason !== 'ok') console.error('[l4diag] requestId=' + diagnostic.requestId + ' reason=' + diagnostic.reason + ' saveState=' + diagnostic.saveState + ' stage=' + diagnostic.stage + ' exit=' + (Number.isInteger(r.exitCode) ? r.exitCode : 'null'));
  // 2026-11-14 作者令清理：C cid-2 策略名加标随 cid 定制移除（基底恒 '常规'）
  // 2026-11-14 v2 裁决1（策略名前缀=档名）：B 自建档 → 变体键=档 name（与 cl-run4 BASE_NAME 同口径）；无档=旧口径
  const bsetReal = setStrategyVariant(bset);
  const nameVariant = bsetReal || '常规';
  const strategyName = v.chain === 'nb'
    ? clStrategyName('nobid', v.platCN, v.book, '', bsetReal || 'NB', v.slot ? '-槽' + v.slot : '')
    : clStrategyName('regular', v.platCN, v.book, '', nameVariant, v.slot ? '-槽' + v.slot : '');
  return {
    ok: finished, autoSubmit, materialCount, submitState, taskId: submitState.taskId, saveState, saveStage: receipt.stage, chain: v.chain, platform: v.platform, platName: v.platCN,
    book: v.book, template: tplName, strategyName, strategyId, rotateAcc,
    combo: cb ? { p: cb.p, d: cb.d, productId: cb.productId, productName: cb.productName, douyin: cb.douyin } : null,
    exitCode: r.exitCode, timeout: r.timeout, ms, port, timing, ledger: ledgerState, note, customerMessage, diagnosticId: diagnostic.requestId, reason: diagnostic.reason,
    logTail: String(r.stdout || '').slice(-900),      // 成功档也可回看跑手关键日志（模板/商品/号/启动两参落位）
    stderrTail: String(r.stderr || '').slice(-1500),
  };
}
// 2026-11-06 作者令 L1：原「绝对串行」→「按创量池档位并行」。并发闸 + 按账号从口池取空闲口，跑完释放。
//   口生命周期（2026-11-06 作者令改版「跑完一本书等待两分钟，如果有书继续跑，两分钟没书才关掉端口」）：
//   书来拉起 → 跑完保留 → 有书继续用 → 空闲 2 分钟才关口（L4_IDLE_MS 缺省 120000，0=不关）。记账 combo.alloc/commit/release 是同步原子写，
//   单进程内天然不互踩；release 对非末条走「保守占用」分支（runner/combo.mjs 本来就是为并发留的退路）。
let l4Active = 0; const l4Waiters = [];
function l4Gate(fn) {
  return new Promise((resolve, reject) => {
    const kick = () => {
      l4Active++;
      Promise.resolve().then(fn).then(resolve, reject).finally(() => {
        l4Active--;
        const next = l4Waiters.shift();
        if (next) next();
      });
    };
    if (l4Active < l4PoolSize()) kick(); else l4Waiters.push(kick);
  });
}
// 端口探活（2026-11-06 5 并发实测教训：浏览器 `/json` 应答但目标页僵死 → Page.enable 连 4s 都不回）
//   返回 'ok' | 'wedge'（在跑但 CDP 不应答）| 'down'（没监听）。纯只读：不拉起、不杀进程。
async function l4PortState(port) {
  try {
    const tabs = await (await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(1500) })).json();
    const pg = tabs.filter(t => t.type === 'page').pop();
    if (!pg) return 'down';
    const ws = new WebSocket(pg.webSocketDebuggerUrl);
    const ok = await new Promise(res => {
      let done = false;
      const fin = v => { if (!done) { done = true; try { ws.close(); } catch (e) {} res(v); } };
      ws.onopen = () => {
        ws.onmessage = e => { try { const m = JSON.parse(e.data); if (m.id === 1) fin(!m.error); } catch (e2) {} };
        ws.onerror = () => fin(false);
        ws.send(JSON.stringify({ id: 1, method: 'Page.enable' }));
      };
      ws.onerror = () => fin(false);
      setTimeout(() => fin(false), 4000);
    });
    return ok ? 'ok' : 'wedge';
  } catch (e) { return 'down'; }
}
// ── 端口生命周期（2026-11-06 作者令）：书发出命令 → 创量被拉起 → 跑完一本等待 2 分钟 →
//    有书继续跑（重置计时）→ 2 分钟没书才关口。空闲关口=SIGTERM（复用 ensure-port closePort），来书自动重拉。
const L4_IDLE_MS = Number(process.env.L4_IDLE_MS ?? 120000);   // 0 = 不关口（旧行为）
const l4IdleTimers = new Map();
function l4CancelIdle(port) { const t = l4IdleTimers.get(port); if (t) { clearTimeout(t); l4IdleTimers.delete(port); } }
// 2026-11-11 根治「L4 空闲关口掐死 L5 在用的共用创量口」（丹妮机实锤：批在途 cl-upload 上传中 → 口=9225 空闲 120s 无书被关
//   → connect ECONNREFUSED 127.0.0.1:9225 / checkMd5 失败: tab-rebuild-failed → 单件失败、整本判失败、keepalive exit 2/3 整批停）：
//   9225（客户机 L5 归一口）是 L4 跑书与 L5 cl-upload 共用的创量会话口；L5 批在途（state.port 命中且未终态）时该口禁关，
//   重新臂计时等批末（批末 l5AfterBatch 自会关 L5 口）。L5 未用该口 = 零变化。
function l5PortBusy(port) {
  try {
    const st = readState();
    if (!st || String(st.port) !== String(port)) return false;
    return !['done', 'failed', 'paused'].includes(String(st.phase || ''));
  } catch { return false; }
}
function l4ArmIdle(port) {
  if (!(L4_IDLE_MS > 0)) return;
  l4CancelIdle(port);
  l4IdleTimers.set(port, setTimeout(async () => {
    l4IdleTimers.delete(port);
    if (l4Busy.has(port)) return;          // 又在跑 → 不关（本跑的 finally 会重新臂计时）
    if (l5PortBusy(port)) { console.log(`[l4] 口=${port} L5 批在途占用 → 暂不关（重臂计时，批末自动关）`); l4ArmIdle(port); return; }
    const idleLease = acquireLease('port:' + port, { purpose: 'idle-close' });
    if (!idleLease) { l4ArmIdle(port); return; }
    try {
      const { closePort } = await import('../ensure-port.mjs');
      await closePort(port);
      console.log(`[l4] 口=${port} 空闲 ${Math.round(L4_IDLE_MS / 1000)}s 无书 → 已关闭（省内存；来书自动重拉）`);
    } catch (e) { console.log(`[l4] 口=${port} 空闲关闭失败：${String((e && e.message) || e).slice(0, 120)}`); }
    finally { releaseLease(idleLease); }
  }, L4_IDLE_MS));
}
// 僵口自愈（cdp-heal 同口径：杀实例 → 等 DOWN → ensure-port 重拉 → 就绪判定），成功即可用
async function l4HealPort(port) {
  try {
    const heal = await import('../cdp-heal.mjs');
    const r = await heal.hardRestartPort(port);
    if (!r || !r.ok) { console.log(`[l4] 口=${port} 自愈未过：${(r && r.msg) || ''}`); return false; }
    return (await l4PortState(port)) === 'ok';
  } catch (e) { console.log(`[l4] 口=${port} 自愈异常：${String((e && e.message) || e).slice(0, 120)}`); return false; }
}
// 端口分配（2026-11-06 二次重写，根治两个实锤 bug）：
//   ① 冷启旧逻辑只在「全池皆死」才拉新口 → 活着一个口就永远单口串行（D 机 9236-9239 从未拉起实证）；
//      改为：无热口可用就直接冷启一个空闲口（ensure-port 在 l4Run 里拉起）。
//   ② 旧「60s 无可用口 → no-healthy-port」把「排队等忙口」误判成故障 → 排队不设 60s 小灶（30min 防死锁兜底）；
//      只有「所有口探活失败且自愈失败」才 no-healthy-port 停问（禁硬抢口带病跑语义不变）。
//   优先级：热口(ok) > 冷口(down) 冷启 > 僵口(wedge) 杀掉重拉自愈。
//   ⚠ 竞态防线不变：占位必须发生在 await 探活**之前**（同日冒烟实锤两本同落 9265）。
async function l4TakePort(acc, virtual = false) {
  const ports = [...new Set(L4_PORTS[acc])];
  const pool = l4ConfiguredPoolSize === undefined ? ports : ports.slice(0, l4PoolSize());
  const hardStop = Date.now() + 30 * 60 * 1000;
  const failed = new Set();       // 本调用内探活+自愈都失败的口
  let waited = 0;
  for (;;) {
    const downs = [], wedges = [];
    for (const p of pool) {
      if (l4Busy.has(p) || failed.has(p)) continue;
      const lease = acquireLease('port:' + p, { purpose: 'l4' }); if (!lease) continue;
      l4PortLeases.set(p, lease);
      l4Busy.add(p);                                   // 同步占位（关键）→ await 期间别的并发任务不会再选它
      if(virtual)return p; // logical concurrency lane; custom sessions launch only their shared worker
      const st = await l4PortState(p);
      if (st === 'ok') { l4CancelIdle(p); return p; }
      l4Busy.delete(p); releaseLease(l4PortLeases.get(p)); l4PortLeases.delete(p);
      if (st === 'down') { downs.push(p); continue; }  // 冷口：第二波统一冷启（优先用热口）
      wedges.push(p);
    }
    // 第二波：无热口 → 冷启一个空闲冷口（2026-11-06 根治①：不再要求「全池皆死」）
    const cold = downs.find(p => !l4Busy.has(p) && !leaseActive('port:' + p));
    if (cold !== undefined) {
      const lease = acquireLease('port:' + cold, { purpose: 'l4' });
      if (!lease) continue;
      l4PortLeases.set(cold, lease); l4Busy.add(cold); l4CancelIdle(cold);
      console.log(`[l4] 口=${cold} 冷口未拉起 → 本次拉起使用（跑完 2 分钟无书自动关）`);
      return cold;
    }
    // 第三波：僵口 → 杀掉重拉自愈一次（cdp-heal 口径）；成功即用
    for (const p of wedges) {
      if (l4Busy.has(p)) continue;
      const lease = acquireLease('port:' + p, { purpose: 'l4-heal' }); if (!lease) continue;
      l4PortLeases.set(p, lease);
      console.log(`[l4] 口=${p} 探活=wedge（renderer 僵死）→ 杀实例重拉自愈…`);
      l4Busy.add(p);
      const healed = await l4HealPort(p);
      if (healed) { l4CancelIdle(p); return p; }
      l4Busy.delete(p); releaseLease(l4PortLeases.get(p)); l4PortLeases.delete(p); failed.add(p);
      console.log(`[l4] 口=${p} 自愈仍僵 → 本批不再用它`);
    }
    // 所有口都试过且全失败 → no-healthy-port（真停问语义）；否则=全在跑，排队等前一本跑完（正常排队，不是故障）
    if (!pool.some(p => !failed.has(p))) return null;
    if (Date.now() > hardStop) return null;
    if (waited++ % 30 === 0) console.log(`[l4] ${acc} 口池全在跑 → 排队等空闲口（正常排队）…`);
    await new Promise(r => setTimeout(r, 1000));
  }
}
async function l4RunGated(v, opt) {
  return withAccountWork(opt.acc, 'l4', () => l4RunGatedOnce(v, opt));
}
async function l4RunGatedOnce(v, opt) {
  const checked = await l4Run(v, { ...opt, preflightOnly: true });
  if (!checked.ok) return checked; // 失效档/不支持路先拒，避免选口阶段自愈启动Chrome。
  const entry=opt.accSet ? bSetOf(opt.accSet,opt.acc) : null;
  const port = await l4TakePort(opt.acc,!!entry&&!entry.builtin);
  if (!port) {
    console.log(`[l4] ${opt.acc} 无可用口（探活失败且自愈失败）→ no-healthy-port 停问`);
    return { ok: false, error: 'no-healthy-port', note: 'L4 口池没有可用端口（探活失败且自愈失败）——停问作者，禁硬抢口带病跑' };
  }
  try {
    for (;;) {
      const result = await l4Run(v, { ...opt, port });
      // Only a persisted checkUnique conflict proves this candidate was rejected before any write.
      // The allocator advances past that reservation and reports the occupying IDs on exhaustion.
      if (result.ledger !== 'conflict' || result.exitCode !== 6 || result.timeout ||
          result.saveState !== 'not-sent' || result.saveStage !== 'direct-submit' ||
          result.submitState?.reason !== 'unique-rejected' || opt.recoveryAction) return result;
    }
  }
  finally { l4Busy.delete(port); releaseLease(l4PortLeases.get(port)); l4PortLeases.delete(port); if(!entry||entry.builtin)l4ArmIdle(port); }   // 跑完臂 2 分钟空闲关口计时（作者令）
}

// Recovery permissions come only from this machine's durable record.
const L4_RECOVERY=openRecoveryStore();
const L4_RECOVERY_ACTIVE=new Set();
const l8Appends = appendJournal(path.join(PROJECT_ROOT,'runner','tmp','l8-project-appends'));
const l8StateFile = path.join(PROJECT_ROOT, 'runner', 'tmp', 'l8-state.json');
const l8AutoEnabled = () => !windowsCustomer && !CUSTOMER_PANEL && L4_ACC().includes('A') && process.env.L1_PROBE_ALLOW === '1';
function clSnapshotFor(entry) {
  const {account:login,password}=entry.sysCred.cl;
  const key=loginTestKey('创量','',login,password,entry.acc);
  const record=LOGIN_TEST_SESSIONS.get(key);
  if (!record || record.closing || record.plat!=='创量' || record.servedAccount!==entry.acc ||
      !sessionReusable(record,getCurrentSessionVersion())) throw Error('请在本档重新测试创量登录');
  let snapshot;
  try {snapshot=readBrowserSnapshot(PROJECT_ROOT,key);} catch {throw Error('本档缺创量登录快照，请重新测试登录');}
  if (snapshot.platform!=='创量' || snapshot.servedAccount!==entry.acc || snapshot.sessionVersion!==record.sessionVersion ||
      snapshot.identity!==record.identity || snapshot.authFingerprint!==record.authFingerprint) throw Error('本档创量快照与登录记录不符');
  return {key,snapshot,login};
}
const materialBatchSession = createMaterialBatchSession();
const materialBatchRecovery = createMaterialBatchRecovery();
async function runMaterialBatch(entry, batchId, search) {
  const credentials = {account:String(entry.sysCred?.cl?.account || '').trim(),password:String(entry.sysCred?.cl?.password || '')};
  if (!credentials.account || !credentials.password) throw Error('本档缺创量账号或密码，无法自动登录');
  const key = loginTestKey('创量','',credentials.account,credentials.password,entry.acc);
  const recover = failedSnapshot => materialBatchRecovery(entry.acc, key, batchId, async () => {
    // The HTTP search has no port dependency. Release the shared browser before handing off the snapshot.
    const scope = {account:entry.acc,kind:'l4-material-login',ports:new Map(),releases:[]};
    try {
      let current;
      try { current = clSnapshotFor(entry); } catch { /* Missing or stale receipt needs recovery. */ }
      if (current && (!failedSnapshot || current.snapshot.createdAt !== failedSnapshot.createdAt)) return current;
      const old = LOGIN_TEST_SESSIONS.get(key);
      if (old) {
        if (old.closing || old.plat !== '创量' || old.servedAccount !== entry.acc) throw Error('session-owner-mismatch');
        await ACCOUNT_SESSIONS.load(key,credentials,scope,{force:!!failedSnapshot});
        retireLegacyAutomatic(key,old,scope);
      } else {
        const worker = await ACCOUNT_SESSIONS.workerFor('创量',entry.acc,'',scope);
        worker.loadedKey = '';
        const auth = await ACCOUNT_SESSIONS.authenticate(worker,'创量',credentials,'');
        if (!auth.ok) throw Error(auth.error);
        const checked = await publishAutomaticLogin(key,worker,'创量',entry.acc,'',credentials,auth);
        if (!checked.ok) throw Error(checked.reason);
      }
      return clSnapshotFor(entry);
    } catch (error) {
      const reason = diagnosticReason({error:error.message});
      console.error(`[l4-material-login] acc=${entry.acc} bid=${entry.id} reason=${reason}`);
      throw Error(`本档创量自动登录失败（${reason}）`);
    } finally {
      for (const release of scope.releases.reverse()) {
        try { await release(); } catch { /* The existing worker reconciler checks retained workers. */ }
      }
    }
  });
  const run = async session => search(await materialBatchSession(entry.id,batchId,session));
  let session;
  try { session = clSnapshotFor(entry); }
  catch { return run(await recover()); }
  try { return await run(session); }
  catch (error) {
    if (!isMaterialLoginExpired(error)) throw error;
    const refreshed = await recover(session.snapshot);
    if (refreshed.snapshot.createdAt === session.snapshot.createdAt) throw error;
    return run(refreshed);
  }
}
async function l8ProjectApi(entry) {
  const {snapshot,login}=clSnapshotFor(entry);
  return openProjectApi(snapshot,login);
}
function followIdentity(target,name) {
  return {recordId:target.recordIds?.[name],selectedId:target.selectedIds?.[name]};
}
async function legacyFollowChoices(account,task,target) {
  const {contextDigest,reason}=l8FollowContext(account,target.tier,task.platformName);
  if (!contextDigest || contextDigest!==target.contextDigest) throw Error(reason || '账户档配置已变化');
  const api=await l8ProjectApi(bSetOf(target.tier,account,'std'));
  const choices=[];
  for (const name of target.names) {
    if (task.kinds?.[name]!=='carousel') continue;
    const result=await api.material(name,'carousel','follow',followIdentity(target,name));
    if (result.choice) choices.push(result.choice);
    else if (!result.ok) throw Error(result.note || '候选核验失败');
  }
  return choices;
}
async function checkFollowMaterial(api,scope,book,name,matKind,identity) {
  const result=matKind==='carousel' && identity ? await api.material(name,matKind,'follow',identity) : await api.material(name,matKind);
  if ((result.found && materialNameMatches(result.entry,name)) || result.exactLookupComplete===true) {
    recordL8MaterialCheck({book,name,account:scope.acc,tier:scope.accSet,chain:scope.chain,platform:L1_PLATS[scope.platform].name,
      ...(matKind==='carousel'?{matKind}:{})},result.found);
    result.l8MaterialMissing=!result.found;
  }
  return result;
}
function l8FollowContext(account, tier, platform) {
  const entry = bSetOf(tier, account, 'std');
  if (account !== 'A' || !entry || entry.builtin) return { reason: '自动跟投仅支持 A 账号常规自建档' };
  if (entry.libIn !== false) return { reason: '此档需要入库，请走手动流程' };
  const node = entry.plats?.[platform];
  if (platform === '九州' && (!node?.sessionKey || !node?.idAnchor)) return { reason: '九州缺少本档扫码会话或小程序身份锚' };
  if (platform === '点众' && !['A','B'].every(slot => /^\d+$/.test(String(node?.slots?.[slot]?.idAnchor || node?.idAnchor?.[slot] || '').trim()))) {
    return { reason: '点众缺少本档双槽身份锚' };
  }
  if (['七猫','知乎','宜阅'].includes(platform) && !node?.idAnchor) return { reason: `${platform} 缺少本档登录身份锚` };
  if (!entry.sysCred?.cl?.account || !entry.sysCred?.cl?.password ||
      !accSetConfiguredPlatforms(entry.plats, account, 'std').includes(platform) || !entry.clTpl?.[platform]) {
    return { reason: '此档未配齐该平台、创量账户或策略模板' };
  }
  try {
    const context = makeRunContext(entry,{acc:account,id:tier,chain:'std',platform}).public;
    return { context,contextDigest:context.executionDigest };
  } catch { return { reason:'账户档配置无法用于投放' }; }
}
function readL8Snapshot(file = l8StateFile) {
  try {
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (state.dadui === '3') return state;
    return {ok:false, hits:[], alert:state.ok === false ? state.alert : '请重新采集 C 大队素材'};
  }
  catch (error) {
    if (error.code !== 'ENOENT') throw Error('无法读取 L8 起量数据');
    return null;
  }
}
// A full pool replacement is recorded locally. Partial edits keep the existing history.
const poolCutoversFile = path.join(PROJECT_ROOT,'runner','tmp','l8-pool-cutovers.json');
const poolCutovers = fs.existsSync(poolCutoversFile) ? JSON.parse(fs.readFileSync(poolCutoversFile,'utf8')) : {};
function currentPoolRecord(account,tier,at) {
  const since = poolCutovers[account]?.[tier];
  return !since || !at || at >= since;
}
function liveMediaFacts(account,previous) {
  const appends=l8Appends.rows();
  for(const item of [...(previous?.reviewHolds||[]),...(previous?.tasks||[]).flatMap(t=>t.targets.map(target=>({...t,target})))]) {
    const t=item.target;
    if(t.status==='review')appends.push({account,tier:t.tier,platform:item.platform,book:item.book,
      advertiserIds:t.advertiserIds,status:'review',at:t.at,names:t.names});
  }
  return mediaHistory({account,records:readMediaRecords(),appends,history:readPoolHistory()});
}
const replayPreviews=new Map();
function previewReplay(tiers,intervalSeconds) {
  if(!Number.isInteger(intervalSeconds) || intervalSeconds<1 || intervalSeconds>86400)throw Error('跟投派发间隔须为 1 到 86400 秒的整数');
  const pools=Object.fromEntries(tiers.map(tier=>[tier,mediaIds(bSetOf(tier,'A','std')?.pool?.map(r=>r.id))]));
  const previous=L8_AUTO.view();
  const tasks=manualReplayTasks({records:readMediaRecords(),facts:liveMediaFacts('A',previous),pools,
    eligible:(tier,platform)=>l8FollowContext('A',tier,platform),checks:l8MaterialChecks(),missingBooks:previous?.missingBookKeys});
  const token=createHash('sha256').update(JSON.stringify([tiers,pools,intervalSeconds,tasks])).digest('hex');
  return {account:'A',manualReplay:true,tiers,pools,tasks,intervalSeconds,token};
}
function planForSelectedPool(tiers,snapshot,intervalSeconds=DEFAULT_FOLLOW_INTERVAL_SECONDS,{excludeRoundAttempts=false}={}) {
  if(snapshot?.ok!==true || !Array.isArray(snapshot.hits))throw Error('请先成功采集一轮 L8 起量素材');
  const previous=L8_AUTO.view();
  if(excludeRoundAttempts && previous && !previous.pools && previous.status==='running') return l8FollowPlan(tiers,snapshot,intervalSeconds,{excludeRoundAttempts});
  const pools=Object.fromEntries(tiers.map(tier=>[tier,mediaIds(bSetOf(tier,'A','std')?.pool?.map(r=>r.id))]));
  const params={hits:snapshot.hits,dadui:snapshot.dadui,account:'A',tiers,intervalSeconds,
    missingBookKeys:previous?.missingBookKeys,eligible:(tier,platform)=>l8FollowContext('A',tier,platform)};
  const result=planMediaTargets({basePlan:planAutoFollow,params,pools,facts:liveMediaFacts('A',previous),
    previous,refresh:excludeRoundAttempts,checks:l8MaterialChecks()});
  const token=createHash('sha256').update(JSON.stringify([tiers,pools,result,intervalSeconds])).digest('hex');
  return {...result,account:'A',tiers,pools,intervalSeconds,token,snapshotAt:Date.parse(snapshot.ts)||0};
}
function l8FollowPlan(tiers, snapshot = readL8Snapshot(), intervalSeconds, {excludeRoundAttempts = false} = {}) {
  if (snapshot?.ok !== true || !Array.isArray(snapshot.hits)) throw Error('请先成功采集一轮 L8 起量素材');
  const { hits } = snapshot;
  const previous = L8_AUTO.view();
  const accepted = new Map();
  const followedBooks = new Set();
  function markFollowed(account,tier,platform,book) {
    if (account === 'A' && tiers.includes(tier) && platform && book) followedBooks.add(JSON.stringify([platform,book]));
  }
  for (const row of l8Appends.rows()) {
    if (!currentPoolRecord(row.account,row.tier,row.at)) continue;
    if (poolCutovers[row.account]?.[row.tier] && ['accepted','review'].includes(row.status)) excludeMaterials(row.account,row.tier,row.platform,row.book,row.names || []);
    if (['accepted','review'].includes(row.status)) markFollowed(row.account,row.tier,row.platform,row.book);
  }
  for (const task of previous?.tasks || []) {
    for (const target of task.targets) {
      if (!currentPoolRecord(previous.account,target.tier,target.at || previous.snapshotAt)) continue;
      if (target.status === 'accepted') markFollowed(previous.account,target.tier,task.platform,task.book);
    }
  }
  function excludeMaterials(account,tier,platform,book,names) {
    const key = JSON.stringify([account,tier,platform,book]);
    if (!accepted.has(key)) accepted.set(key,new Set());
    for (const name of names) {
      if (typeof name === 'string' && name.trim()) accepted.get(key).add(name.trim());
    }
  }
  const dir = path.join(PROJECT_ROOT,'runner','tmp','l4-recovery');
  for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!/^[a-f0-9-]{36}[.]json$/.test(name)) continue;
    const record = L4_RECOVERY.read(name.slice(0,-5));
    const {row,opt} = record.input || {};
    if (!currentPoolRecord(opt?.acc,opt?.accSet,record.createdAt)) continue;
    const result = record.result || {};
    const submission = result.submitState || {};
    if (record.status === 'settled' && result.saveState === 'not-sent' && l8FollowResult(result).status === 'failed') continue;
    if (opt?.acc === 'A' && row && ['accepted','verified'].includes(submission.status)) {
      markFollowed(opt.acc,opt.accSet || 'bid-1',row.platform,receiptBook(row));
    }
    if (opt?.acc !== 'A' || !row?.matNames?.length ||
        !(['pending','accepted','verified','unknown'].includes(submission.status) ||
          (opt.autoSubmit && (record.status === 'running' || result.saveState === 'unknown')))) continue;
    if (['accepted','verified'].includes(submission.status) && !poolCutovers[opt.acc]?.[opt.accSet]) continue;
    excludeMaterials(opt.acc,opt.accSet || 'bid-1',row.platform,receiptBook(row),row.matNames);
  }
  if (excludeRoundAttempts) {
    for (const task of previous?.tasks || []) {
      for (const target of task.targets) {
        if (currentPoolRecord(previous.account,target.tier,target.at || previous.snapshotAt) && target.status !== 'queued') excludeMaterials(previous.account,target.tier,task.platform,task.book,target.names);
      }
    }
  }
  const reviews = [...(previous?.reviewHolds || []), ...(previous?.tasks || []).flatMap(task =>
    task.targets.filter(target=>target.status==='review').map(target=>({book:task.book,platform:task.platform,target})))];
  for (const {book,platform,target} of reviews) {
    const receipt = L4_RECOVERY.findClient('l8-l4-'+target.runId);
    if (!currentPoolRecord('A',target.tier,receipt?.createdAt || target.at)) continue;
    if (receipt?.status==='settled' && l8FollowResult(receipt.result,receipt.updatedAt).status==='failed') continue;
    excludeMaterials('A',target.tier,platform,book,target.checkedNames || target.names);
  }
  const plan = planAutoFollow({hits,poolSince:poolCutovers.A,forRefresh:excludeRoundAttempts,dadui:snapshot.dadui,account:'A',tiers,accepted,followedBooks,missingBookKeys:previous?.missingBookKeys,blockedMaterialKeys:previous?.blockedMaterialKeys,admittedRecordKeys:previous?.admittedRecordKeys,intervalSeconds,eligible:(tier,platform)=>l8FollowContext('A',tier,platform)});
  return {...plan,snapshotAt:Date.parse(snapshot.ts) || 0};
}
async function l8FollowPost(route,body) {
  const host = HOST === '0.0.0.0' ? '127.0.0.1' : HOST === '::' ? '[::1]' : HOST;
  const response = await fetch(`http://${host}:${PORT}${route}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  return response.json();
}
function l8FollowResult(result, at) {
  const submission = result?.submitState;
  const taskId = String(submission?.taskId || result?.taskId || '');
  if (['accepted','verified'].includes(submission?.status) && /^[1-9][0-9]*$/.test(taskId)) {
    return {status:'accepted',taskId,reason:'创量已受理',at};
  }
  if (result?.saveState === 'not-sent' && result.saveStage === 'init' && result.timeout === false &&
      ['released','not-allocated'].includes(result.ledger) && submission?.status === 'unknown' &&
      submission.reason === 'receipt-missing' && !taskId && !result.strategyId && !result.error) {
    return {status:'failed',reason:result.note,at};
  }
  const status = !result || ['pending','unknown','accepted','verified'].includes(submission?.status) ||
    result.timeout === true || result.saveState === 'unknown' || ['l4-crash','recovery-store-failed'].includes(result.error) ? 'review' : 'failed';
  return {status,reason:result?.note || result?.error || (status==='review'?'提交结果待核对':'创量未受理'),at};
}
async function executeL8Follow(account,task,target,stage) {
  if (target.dadui !== '3') return {status:'skipped',reason:'旧队列缺少 C 大队来源，请重新采集'};
  const {book,platform,platformName}=task;
  if (target.names.some(name=>followMaterialBook(name,task.seriesByName?.[name],platformName)!==book)) {
    return {status:'skipped',reason:'书籍身份待核对：素材解析书名已变化，请重新预览'};
  }
  const scope = {acc:account,chain:'std',platform,accSet:target.tier};
  const {context,contextDigest,reason}=l8FollowContext(account,target.tier,platformName);
  if (!context || contextDigest!==target.contextDigest) return {status:'failed',reason:reason || '预览后账户档配置有变更'};
  const entries=[],matIds=[],matNames=[];
  const matKind=task.kinds?.[target.names[0]] || 'ordinary';
  const append = await withAccountWork(account,'l4-material',async () => {
    const entry=bSetOf(target.tier,account,'std');
    assertExecutionContext(entry,context,{id:target.tier,acc:account,chain:'std',platform:platformName},{requireIngest:false});
    const binding=entry.templateBindings?.[platformName];
    if (binding?.route!=='zy' || !binding.strategyId) throw Error('缺本档 L4 智擎模板绑定');
    const api=await l8ProjectApi(entry);
    const materialChoices=[];
    for (const name of target.names) {
      const result=await checkFollowMaterial(api,scope,book,name,matKind,followIdentity(target,name));
      if (result.choice) { materialChoices.push(result.choice); continue; }
      if (!result.ok) return {status:'failed',reason:result.note || result.error || '素材核验失败'};
      if (!result.found) continue;
      for (const material of result.entries || [result.entry]) {
        const id=Number(material?.material_id);
        if (materialNameMatches(material,name) && Number.isSafeInteger(id) && id>0 && !matIds.includes(id)) {
          entries.push(material);matIds.push(id);matNames.push(name);
        }
      }
    }
    if (materialChoices.length) return {status:'failed',reason:'请选择与采集记录对应的创量图文 ID',materialChoices};
    if (!matIds.length) return {status:'failed',reason:'创意云未找到本书的跟投素材'};
    stage('projects',matNames);
    const ids=target.advertiserIds;
    const relevant=ids ? liveMediaFacts(account,null)(platform,book).filter(f=>ids.some(id=>covers(f,id))) : [];
    if (ids) {
      selectedPool(entry.pool,ids);
      if(target.mediaMode==='replay'){
        if(relevant.some(f=>!f.accepted) || !ids.every(id=>relevant.some(f=>f.accepted && !f.unknown && !f.unverifiedSubset && covers(f,id)))) {
          return {status:'skipped',reason:'历史受理记录或账户归属已变化，请重新预览复投'};
        }
        return null;
      }
      if(relevant.some(f=>f.unknown || f.unverifiedSubset || !f.accepted || f.names.some(n=>matNames.includes(n))) ||
         (target.mediaMode==='launch' && relevant.length))return {status:'skipped',reason:'账户投放记录已更新，请重新预览'};
    }
    const codes=relevant.map(f=>f.nc).filter(Boolean);
    let pendingSubmission=false;
    const dir=path.join(PROJECT_ROOT,'runner','tmp','l4-recovery');
    for (const name of !ids && fs.existsSync(dir)?fs.readdirSync(dir):[]) {
      if (!/^[a-f0-9-]{36}[.]json$/.test(name)) continue;
      const rec=L4_RECOVERY.read(name.slice(0,-5)), {row,opt}=rec.input || {};
      if (!currentPoolRecord(account,target.tier,rec.createdAt) || opt?.acc!==account || opt.accSet!==target.tier || row?.platform!==platform || !row.nc ||
          receiptBook(row)!==book) continue;
      if (['accepted','verified'].includes(rec.result?.submitState?.status)) codes.push(row.nc);
      else if (opt.autoSubmit && (rec.status==='running' || ['pending','unknown'].includes(rec.result?.submitState?.status))) pendingSubmission=true;
    }
    const day=new Date().toLocaleDateString('sv-SE',{timeZone:'Asia/Shanghai'});
    const matched=await findFollowProjects(api.query,{book,platformName,advertisers:ids || entry.pool.map(r=>r.id),codes,day});
    const history=l8Appends.rows().filter(row=>currentPoolRecord(row.account,row.tier,row.at));
    if (!matched.length) {
      const followed=ids ? target.mediaMode==='append' : codes.length || pendingSubmission || history.some(r=>r.account===account && r.tier===target.tier &&
        r.platform===platform && r.book===book && ['accepted','review'].includes(r.status));
      return followed ? {status:'failed',reason:NO_APPEND_PROJECT} : null;
    }
    const disabled=matched.filter(row=>row.status_first==='PROJECT_STATUS_DISABLE');
    const projects=matched.filter(row=>row.status_first==='PROJECT_STATUS_ENABLE');
    if (disabled.length) {
      stage('cleanup',matNames);
      try { await api.removeDisabled(disabled); }
      catch (error) { return {status:error.rejected?'failed':'review',reason:error.message}; }
      if (!projects.length) return {status:'skipped',reason:'已删除 '+disabled.length+' 个未启用项目，本档无启用项目可补素材'};
    }
    const detail=await api.strategy(binding.strategyId);
    if (!detail?.configAreaData || (detail.strategyName && detail.strategyName!==binding.name)) throw Error('本档 L4 模板已变更');
    const org=detail.configAreaData.advertiserId;
    const destinations=ids ? remainingProjects(projects,entries,String(org),history) : projects;
    if (!destinations.length) return {status:'skipped',reason:'这些项目已有同素材的追加记录'};
    return appendFollowMaterials({projects:destinations,entries,org,history,journal:l8Appends,
      record:{account,tier:target.tier,platform,book,runId:target.runId,...(ids?{advertiserIds:mediaIds(destinations.map(p=>p.advertiser_id))}:{})},
      submit:body=>api.submit(body,destinations),stage:()=>stage('append',matNames)});
  }).catch(error=>({status:target.stage==='append'?'review':'failed',reason:error.message}));
  if (append) return append.status ? append : {status:'failed',reason:append.note || append.error || '无法取得本档工作会话'};
  stage('l1',matNames);
  // Carry the actual selected names into the durable interruption record.
  const l1=await l8FollowPost('/api/jz1',{...scope,instanceId:context.instanceId,books:[book],confirmReal:true,clientRunId:'l8-l1-'+target.runId});
  const {book:contractBook,fields,context: runContext,reason: handoffReason}=followContract(l1,{book,platform,account,contextDigest});
  if (!fields) return {status:'failed',reason:handoffReason,
    ...(['account-mismatch','identity-anchor-required','login-test-required','session-stale','jz-login-test-required','jz-ticket-invalid'].includes(l1.error) ||
      (platform === 'qm' && l1.note?.startsWith('七猫核验会话身份失败')) ? {sessionError:l1.error} : {})};
  if (runContext.libIn !== false) return {status:'failed',reason:'此档需要入库，请走手动流程'};
  // L4 用生成命名码的契约书名校验，素材书名仍用作跟投去重键。
  const row={book:contractBook,...fields,platform,chain:'std',matKind,matIds,matNames,l8Follow:{book,platform,...(target.advertiserIds?{advertiserIds:target.advertiserIds,recordIds:target.recordIds}:{})}};
  stage('submit');
  const l4=await l8FollowPost('/api/l4',{...scope,row,route:'zy',accSetDigest:runContext.digest,accSetContext:runContext,
    confirmReal:true,autoSubmit:true,clientRunId:'l8-l4-'+target.runId});
  return l8FollowResult(l4,Date.now());
}
function readL8FollowUpdate(after, tiers, snapshot = readL8Snapshot()) {
  // A failed collection preserves the previous successful payload on disk.
  const ts = snapshot?.ok === true ? snapshot.ts : snapshot?.lastSuccessAt;
  const at = Date.parse(ts) || 0;
  if (at < after || !at || !Array.isArray(snapshot?.hits)) return null;
  return {at, plan:planForSelectedPool(tiers,{...snapshot,ok:true,ts},undefined,{excludeRoundAttempts:true})};
}
const candidateFile = path.join(PROJECT_ROOT,'runner','tmp','l8-candidates.json');
const candidates = candidateCache({
  read:()=>[readL8Snapshot(candidateFile),readL8Snapshot()],
  collect:async ()=>{
    const {runOnce} = await import('../l8-fetch.mjs');
    return runOnce({candidateOnly:true,direct:true,statePath:candidateFile});
  },
});
const L8_AUTO = openAutoFollow(path.join(PROJECT_ROOT,'runner','tmp','l8-auto-follow.json'),{
  poolCutovers,
  clearedSubmitBlock(account,task,target) {
    const record = L4_RECOVERY.findClient('l8-l4-'+target.runId);
    const row = record?.input?.row, opt = record?.input?.opt, result = record?.result;
    if (record?.status !== 'settled' || result?.saveState !== 'not-sent' || result.taskId ||
        result.submitState?.status !== 'failed' || result.submitState.reason !== 'duplicate-blocked' ||
        opt?.acc !== account || opt.accSet !== target.tier || row?.platform !== task.platform ||
        row.chain !== 'std' || record.createdAt < target.poolSince) return false;
    const journal = at => directSubmitJournal(account,row.book,row.chain,row.platform,target.tier,at).read();
    const old = journal(target.poolSince-1);
    return old?.status === 'accepted' && old.at < target.poolSince && !journal(Date.now());
  },
  enabled:l8AutoEnabled,execute:executeL8Follow,readUpdate:(after,tiers)=>readL8FollowUpdate(after,tiers,candidates.fresh()),
  needsSnapshot:()=>!candidates.fresh(),
  collect:()=>Promise.resolve(candidates.ensure()),reconcile:target=>{
    if (target.stage==='cleanup') return {status:'review',reason:'未启用项目批量删除结果待核对'};
    if (target.stage==='append') {
      const row=l8Appends.rows().find(item=>item.runId===target.runId);
      return row || {status:'review',reason:'补素材提交结果待核对'};
    }
    if (target.stage!=='submit') return {status:'failed',reason:'Panel 重启时中断，未进入 L4 提交'};
    const record=L4_RECOVERY.findClient('l8-l4-'+target.runId);
    if (record && L4_RECOVERY.view(record).running) return {running:true};
    if (target.status==='review' && record?.status!=='settled') return null;
    return l8FollowResult(record?.status==='settled' ? record.result : null,record?.status==='settled' ? record.updatedAt : Date.now());
  },
});

const orangeStore=openRecoveryStore(path.join(PROJECT_ROOT,'runner/tmp/orange-seeds'));
const ensureOrangeSeed=orangeCoordinator(orangeStore);
let orangeStopGeneration = 0;
function seedChoices(parent) {
  return (parent.cids || []).flatMap(group => {
    const entry = deliveryCidEntry(parent,group.id);
    if (!entry?.cidIdentity || entry.pool?.length !== 1) return [];
    const advertiser = String(entry.pool[0].id);
    return [{cid:group.id, name:group.name || '', advertiser, key:[group.id,entry.cidIdentity,advertiser].join('/')}];
  });
}

function readOrangeBookState(id) {
  try { return orangeStore.read(id); }
  catch (error) { if (error.code!=='ENOENT') throw error; return null; }
}
function orangeBookScope(parts,book,freshBatch) {
  if (freshBatch) {
    const id=orangeScope([...parts,book,'fresh-seed',freshBatch]);
    return {id,state:readOrangeBookState(id)};
  }
  const id=orangeScope([...parts,book]), state=readOrangeBookState(id);
  if (state) return {id,state};
  // Older releases keyed by link alone. Only adopt a verified same-book recovery record.
  const legacyId=orangeScope(parts), legacy=readOrangeBookState(legacyId);
  if (legacy) {
    const child=L4_RECOVERY.findClient('orange-seed-'+legacyId);
    if (child?.input.row.book===book) return {id:legacyId,state:legacy};
    if (!child && legacy.taskId) throw Error('旧首投任务缺少书名记录，请核对任务 '+legacy.taskId);
  }
  return {id,state:null};
}
async function runWithOrange(v,opt,record,retrySeed) {
  const existing = record.orangeTarget || opt.orangeSeedPlan;
  if (existing) {
    const result = await l4RunGated(v,{...opt,orangePlan:existing});
    if (existing.stage !== 'target' || result.error !== 'wechat-aweme-selection-required') return result;
    return { ...result, orangePageReady:true, note:`首投已受理 · 任务 ${existing.seedTaskId}。后续投放未提交。${result.note}` };
  }
  if (!opt.orangeWorkflow || !v.promoteLink || !opt.autoSubmit || opt.recoveryAction) return l4RunGated(v,opt);
  const checked = await l4Run(v,{...opt,preflightOnly:true});
  if (!checked.ok) return checked;
  const parent = bSetOf(opt.accSet,opt.acc,v.chain);
  const target = deliveryCidEntry(parent,opt.accSetContext?.cid);
  if (!target?.cid) return {ok:false,error:'cid-stale',note:'请在 L1 选择目标 CID 并重新送出'};
  let session;
  try { session=clSnapshotFor(target); } catch (error) { return {ok:false,error:'orange-session-unavailable',note:error.message}; }
  const {snapshot,login} = session;
  const {id,state:pinned}=orangeBookScope([opt.acc,poolInstance(parent),parent.id,v.chain,v.platform,login,v.promoteLink],v.book,opt.orangeFreshBatch);
  const seeds = seedChoices(parent);
  const seed = pinned?.seedKey || !opt.orangeFreshBatch
    ? seeds.find(choice=>choice.key===(pinned?.seedKey || opt.orangeSeedChoice))
    : seeds.find(choice=>choice.cid===parent.orangeSeedCid);
  if (!seed) return {ok:false,error:'orange-seed-invalid',note:'请在 L1 核对当前投放账户的橙子首投 CID'};
  const ids = mediaIds((v.l8Follow?.advertiserIds ? selectedPool(target.pool,v.l8Follow.advertiserIds) : target.pool).map(row=>row.id)).filter(id=>id!==seed.advertiser);
  const entry = deliveryCidEntry(parent,seed.cid);
  const childKey = 'orange-seed-'+id;
  const generation = orangeStopGeneration;
  const checkStop = () => { if (generation!==orangeStopGeneration) throw Error('已急停，可从原行恢复'); };
  let state, seedTaskId;
  try {
    const {get,post} = await openClHttp(snapshot,login);
    let seedTask;
    const readTask = taskId => seedTask ||= readSeedTask(post,taskId);
    const request=l4Requests.get(opt.clientRunId);
    if (request) request.state='orange-seed';
    state = await ensureOrangeSeed({id,seedKey:seed.key,promotionLink:v.promoteLink,needsPage:ids.length>0,
      list:options=>{checkStop();return listSeedSites(get,seed.advertiser,options);},
      read:seedSiteReader(get,post,seed.advertiser),
      checkStop,hourlySearch:true,searchKeyword:async taskId=>(await readTask(taskId)).keyword,
      startSync:taskId=>startSeedSiteSync(post,seed.advertiser,taskId,checkStop,readTask),
      syncStatus:batch_id=>post('/Toutiao/Tools/getTaskResult',{batch_id}),
      onDiagnostic:(event,detail)=>console.log('[orange-diag] '+JSON.stringify({
        event, seedTaskId, seedCid:seed.cid, seedAdvertiser:seed.advertiser, targetCid:target.cid, ...detail,
      })),
      onAttempt:(attempt,limit)=>{if(request) request.pageAttempt=attempt+'/'+limit;},
      onAccepted:taskId=>{seedTaskId=taskId;if(request) {request.state='orange-page';request.seedTaskId=taskId;}},
      submit:async(attemptKey,beginAttempt)=>{
        checkStop();
        const context = makeRunContext(entry,{acc:opt.acc,id:parent.id,chain:v.chain,platform:v.platCN}).public;
        const seedOpt = {...opt,accSetContext:context,accSetDigest:context.digest,orangeSeedPlan:{stage:'seed',advertisers:[seed.advertiser]}};
        const currentKey = attemptKey || childKey;
        const previous = L4_RECOVERY.findClient(currentKey);
        if (previous && previous.status!=='ready') {
          if (previous.result?.ok) return previous.result;
          const action = recoveryAction(previous.result);
          if (previous.prepared?.direct && (action==='reconcile' || previous.status==='running'))
            return recoverL4({recoveryId:previous.id,action:'reconcile',confirmReal:true});
          // A new row may start one fresh attempt after an earlier proven pre-submit failure.
          // Another row already waiting when that failure occurred shares its result.
          if (!retrySeed && previous.status==='settled' && isProvenPreSubmitFailure(previous.result) &&
              record.createdAt > previous.updatedAt) {
            const nextKey = childKey+'-'+record.id;
            await beginAttempt(nextKey);
            return durableL4Run(v,seedOpt,{clientRunId:nextKey});
          }
          if (retrySeed && action==='create-retry' && previous.status==='settled')
            return durableL4Run(v,seedOpt,{record:previous});
          return previous.result;
        }
        return durableL4Run(v,seedOpt,{clientRunId:currentKey,record:previous});
      }});
    checkStop();
  } catch (error) {
    return {ok:false,error:seedTaskId?'orange-page-pending':'orange-seed-pending',seedTaskId,
      autoSubmit:true,note:error.message,saveState:'not-sent'};
  }
  if (!ids.length) {
    return {ok:true,autoSubmit:true,taskId:state.taskId,submitState:makeSubmitState('accepted',{taskId:state.taskId,reason:'accepted'}),
      saveState:'not-sent',note:'首投已受理，任务 '+state.taskId+'；本行仅含首投账户'};
  }
  const plan = {stage:'target',advertisers:ids,page:state.page,seedTaskId:state.taskId};
  const fresh = L4_RECOVERY.read(record.id);
  fresh.orangeTarget=plan;
  L4_RECOVERY.write(fresh);
  const request = l4Requests.get(opt.clientRunId);
  if (request) request.state = 'orange-target-ready';
  const result=await l4RunGated(v,{...opt,orangePlan:plan});
  return {...result,orangePageReady:true,note:'首投任务 '+state.taskId+' · 橙子页 '+state.page.id+' · '+(result.note||'')};
}

function recoveryOptions(body,acc) {
  const materialOrgId = windowsCustomer && body.autoSubmit === true ? String(body.materialOrgId || '').trim() : '';
  const c=body.accSetContext;
  const publicContext=c ? Object.fromEntries(['id','acc','chain','platform','instanceId','cid','digest','executionDigest','route','libIn','libId','miniapp'].filter(k=>Object.hasOwn(c,k)).map(k=>[k,k==='libIn'?c[k]===true:String(c[k]??'').slice(0,200)])) : null;
  const orangeWorkflow = windowsCustomer && body.autoSubmit===true && c?.route==='wechat';
  const orangeFreshBatch = orangeWorkflow && typeof body.orangeFreshBatch === 'string' &&
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(body.orangeFreshBatch) ? body.orangeFreshBatch : '';
  return {acc,...(orangeWorkflow && {orangeWorkflow}),...(orangeFreshBatch && {orangeFreshBatch}),...(materialOrgId && {materialOrgId}),...(body.scheduledAt !== undefined ? {scheduledAt:body.scheduledAt} : {}),confirmReal:body.confirmReal===true,autoSubmit:body.autoSubmit===true,accSet:String(body.accSet||'').trim(),accSetDigest:String(body.accSetDigest||'').trim(),accSetContext:publicContext,route:body.route==='legacy'?'legacy':'zy'};
}
async function durableL4Run(v,opt,{clientRunId='',record=null,action='',retryGroups=null}={}) {
  let row=record;
  try {
    if(!row&&clientRunId)row=L4_RECOVERY.findClient(clientRunId);
    if(row&&!record)return {...row.result,ok:row.result?.ok===true,recovery:L4_RECOVERY.view(row),note:row.result?.note||'该请求已有执行记录，未重复派发'};
    if(!row)row=L4_RECOVERY.create({row:v,opt,clientRunId});
    const release=L4_RECOVERY.claim(row.id);L4_RECOVERY_ACTIVE.add(row.id);
    try {
      if (record && opt.scheduledAt && row.input.opt.scheduledAt !== opt.scheduledAt) {
        row=L4_RECOVERY.read(row.id);
        if (recoveryAction(row.result)!=='create-retry' || row.status!=='settled' ||
            !(row.result.error==='schedule-invalid' || row.result.submitState?.reason==='schedule-invalid')) {
          return {...row.result,recovery:L4_RECOVERY.view(row)};
        }
        row.input.opt.scheduledAt = opt.scheduledAt;
        L4_RECOVERY.write(row);
      }
      if (opt.orangeWorkflow && !opt.orangeFreshBatch && !opt.orangeSeedPlan && !opt.orangeSeedChoice && !row.prepared && !row.resource) {
        const parent=bSetOf(opt.accSet,opt.acc,v.chain);
        const seed=parent && seedChoices(parent).find(item=>item.cid===parent.orangeSeedCid);
        if (seed) {
          opt={...opt,orangeSeedChoice:seed.key};
          row.input.opt.orangeSeedChoice=seed.key;
          L4_RECOVERY.write(row);
        }
      }
      L4_RECOVERY.start(row,retryGroups);
      let result;
      try {
        const execution={...opt,recoveryId:row.id,clientRunId:row.clientRunId,...(action?{recoveryAction:action}:{})};
        result=opt.orangeWorkflow ? await runWithOrange(v,execution,row,!!record) : await l4RunGated(v,execution);
      }
      catch(error) {const persisted=L4_RECOVERY.read(row.id);result={...persisted.result,ok:false,error:'l4-crash',note:'执行异常，保存事实待核对',saveState:persisted.result?.saveState||'unknown',strategyId:persisted.result?.strategyId||'',autoSubmit:opt.autoSubmit};}
      if(!result.saveState&&!action)result={...result,saveState:'not-sent',autoSubmit:opt.autoSubmit};
      if(action&&!result.saveState)result={...L4_RECOVERY.read(row.id).result,...result,ok:false,autoSubmit:opt.autoSubmit};
      if (opt.scheduledAt) result.scheduledAt = opt.scheduledAt;
      row=L4_RECOVERY.read(row.id);L4_RECOVERY.settle(row,result);
      return {...result,recovery:L4_RECOVERY.view(row)};
    } finally {L4_RECOVERY_ACTIVE.delete(row.id);release();}
  } catch(error) {return {ok:false,error:'recovery-store-failed',note:'恢复事实未能持久化，未重复派发；请核对本机存储',saveState:'unknown',...(row?{recovery:L4_RECOVERY.view(row)}:{})};}
}
async function importLegacyL4(legacy) {
  const acc=String(legacy.acc||'');
  if(!L4_ACC().includes(acc)||legacy.route==='legacy'||!/^[0-9]+$/.test(String(legacy.strategyId||'')))return null;
  const checked=l4Validate(legacy.row||{});if(checked.error)return null;
  const selected=legacy.accSet?deliveryCidEntry(bSetOf(String(legacy.accSet),acc,checked.v.chain),legacy.accSetContext?.cid):null;
  try{assertExecutionContext(selected,legacy.accSetContext||null,{id:String(legacy.accSet||''),acc,chain:checked.v.chain,platform:checked.v.platCN},{requireIngest:false});}catch{return null;}
  let entries;try{entries=JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT,'runner/cl-strategy-ledger.json'),'utf8')).strategies;}catch{return null;}
  const matches=(entries||[]).filter(x=>String(x.strategyId)===String(legacy.strategyId)&&x.account===acc&&x.platform===checked.v.platCN&&[checked.v.nc,checked.v.nc+'<日期><时分秒><当日标号>'].includes(String(x.namingCode||'')));
  if(matches.length!==1)return null;
  const entry=matches[0],opt=recoveryOptions({...legacy,autoSubmit:legacy.autoSubmit===false?false:true},acc),record=L4_RECOVERY.create({row:checked.v,opt,clientRunId:''});
  record.prepared={legacy:true,strategyName:entry.strategyName,namingCode:entry.namingCode};
  record.result={ok:false,saveState:'saved',strategyId:String(entry.strategyId),autoSubmit:legacy.autoSubmit===false?false:true,submitState:{requested:legacy.autoSubmit===true,status:'unknown',reason:'receipt-missing',taskId:''}};
  L4_RECOVERY.write(record);return record;
}
async function reconcileLegacyDirectCollision(record) {
  const { row, opt } = record.input;
  const result = record.result;
  const readOnlyReceipt = (result.logTail || '').includes('[save-state] {"saveState":"not-sent","strategyId":"","stage":"init"}');
  if (!record.prepared?.direct || (result.saveState !== 'not-sent' && !readOnlyReceipt)) return null;
  const bid = opt.accSet || 'bid-1';
  const prior = legacyDirectSubmissions(opt.acc, row.book, row.chain, row.platform, L4_RECOVERY.read);
  const accepted = prior.filter(item => item.platform && item.fact.status === 'accepted' &&
    item.fact.taskId && item.fact.requestId !== record.id);
  const stderr = result.stderrTail || '';
  let legacy;
  if (result.submitState?.reason === 'submit-response-unknown' && stderr.includes('submit-journal-existing：')) {
    legacy = accepted.find(item => item.version === 1 && item.fact.taskId === result.submitState.taskId);
  } else if (result.submitState?.reason === 'duplicate-blocked' && stderr.includes('submit-duplicate-blocked：本平台同书同链已有提交')) {
    legacy = accepted.find(item => item.version === 2 && item.platform === row.platform);
  } else if (result.submitState?.reason === 'submit-response-unknown' && !result.submitState.taskId &&
      readOnlyReceipt && Date.now() - record.createdAt < 12 * 3600e3 &&
      !directSubmitJournal(opt.acc, row.book, row.chain, row.platform, bid, record.createdAt).read() &&
      prior.length === accepted.length) {
    // An earlier read-only reconciliation can replace the original failure tail.
    // Within the journal window, any send by this request would still have its write-ahead fact.
    legacy = accepted.find(item => item.fact.at <= record.createdAt);
  }
  if (!legacy) return null;
  const sameScope = legacy.platform === row.platform && legacy.bid === bid &&
    (row.chain !== 'std' || !currentPoolRecord(opt.acc,bid,record.createdAt) || currentPoolRecord(opt.acc,bid,legacy.fact.at));
  const combo = await import('../combo.mjs');
  const release = L4_RECOVERY.claim(record.id);
  try {
    const cb = record.resource?.combo;
    if (cb) {
      const outcome = combo.release(cb.key, { ledger: record.resource.ledger, saveState: 'not-sent', unsentDirectCombo: cb });
      if (!outcome.ok && outcome.reason !== 'not-assigned' && outcome.state !== 'released') {
        return { ...result, recovery: L4_RECOVERY.view(record), note: '已证明提交未发出，原格位状态仍待核对' };
      }
    }
    const corrected = {
      ...result, saveState: 'not-sent', taskId: '', ledger: cb ? 'released' : 'not-allocated',
      reason: sameScope ? 'duplicate-blocked' : 'legacy-bid-collision',
      submitState: makeSubmitState('failed', { reason: sameScope ? 'duplicate-blocked' : 'submit-failed' }),
      note: sameScope ? '本平台本 BID 已提交任务 ' + legacy.fact.taskId + '，本行无需再次提交'
        : '原请求未发出，已解除旧版防重误锁，可按原 BID 重试提交',
    };
    L4_RECOVERY.settle(record, corrected);
    return { ...corrected, recovery: L4_RECOVERY.view(record) };
  } finally { release(); }
}
async function recoverL4(body) {
  let record;
  try {record=body.recoveryId?L4_RECOVERY.read(body.recoveryId):L4_RECOVERY.findClient(String(body.clientRunId||''));}catch{}
  if(!record && body.action==='reconcile' && body.legacy && body.confirmReal===true) record=await importLegacyL4(body.legacy);
  if(!record)return {ok:false,error:'recovery-record-missing',saveState:'unknown',note:'本机没有此请求的保存证据，缺原始策略ID/配置指纹与提交写前事实，禁止按历史退出码重新创建'};
  if(!L4_ACC().includes(record.input.opt.acc))return {ok:false,error:'account-not-served',note:'恢复记录不属于本机服务账号'};
  if(body.confirmReal!==true)return {ok:false,error:'confirm-required',note:'请先勾选执行确认',recovery:L4_RECOVERY.view(record)};
  if(L4_RECOVERY_ACTIVE.has(record.id))return {ok:false,error:'recovery-busy',note:'原请求仍在执行，未重复派发',recovery:L4_RECOVERY.view(record)};
  if (record.status==='running' && record.input.opt.orangeWorkflow && !record.input.opt.orangeSeedPlan && !record.resource && !record.prepared) {
    let release;
    try { release=L4_RECOVERY.claim(record.id);L4_RECOVERY.settle(record,{ok:false,saveState:'not-sent',note:'首投进度已保留，本行可以继续'}); }
    catch {return {ok:false,error:'recovery-busy',note:'原请求仍在执行'};}
    finally {release?.();}
  }
  if(record.result?.ok)return {...record.result,recovery:L4_RECOVERY.view(record)};
  const requested=String(body.action||'reconcile');
  const expected=recoveryAction(record.result);
  if(requested==='reconcile' && expected==='create-retry' && record.status==='settled') {
    return {...record.result,ok:false,recovery:L4_RECOVERY.view(record)};
  }
  if (requested === 'reconcile' && record.status === 'settled') {
    const corrected = await reconcileLegacyDirectCollision(record);
    if (corrected) return corrected;
  }
  if(record.status==='running'&&!record.result?.strategyId&&!record.prepared)return {ok:false,error:'recovery-unresolved',saveState:record.result?.saveState||'unknown',note:'执行曾中断且缺精确策略ID，保持待核对，不重建',recovery:L4_RECOVERY.view(record)};
  if(requested==='reconcile'&&expected==='create-retry')return {...record.result,ok:false,recovery:L4_RECOVERY.view(record)};
  if(requested!==expected && !(requested==='reconcile'&&record.prepared))return {ok:false,error:'recovery-action-changed',note:'恢复权限已变化，请按最新状态操作',recovery:L4_RECOVERY.view(record)};
  const {row:original}=record.input;
  let opt=record.input.opt;
  if (body.scheduledAt !== undefined) {
    if (requested !== 'create-retry' || expected !== 'create-retry' || !opt.scheduledAt ||
        !(record.result?.error === 'schedule-invalid' || record.result?.submitState?.reason === 'schedule-invalid')) {
      return {ok:false,error:'schedule-change-denied',note:'仅未发出的过期预约可以重新选择时间',recovery:L4_RECOVERY.view(record)};
    }
    const note=scheduleError(body.scheduledAt);
    if (note) return {ok:false,error:'schedule-invalid',note,recovery:L4_RECOVERY.view(record)};
    opt={...opt,scheduledAt:body.scheduledAt};
  }
  let retryRow = original;
  if (requested !== 'reconcile' && opt.autoSubmit && original.matIds?.length && original.matKind == null) {
    // Older receipts omitted the material library. Recover it only from the original dispatch.
    const round = L8_AUTO.view();
    const task = round?.account === opt.acc && round.tasks.find(item =>
      item.platform === original.platform && item.book === original.l8Follow?.book &&
      item.targets.some(target => target.runId && 'l8-l4-'+target.runId === record.clientRunId &&
        target.tier === opt.accSet && target.contextDigest === opt.accSetContext?.executionDigest &&
        JSON.stringify(target.checkedNames) === JSON.stringify(original.matNames)));
    const kinds = new Set((original.matNames || []).map(name => task?.kinds?.[name]));
    const [kind] = kinds;
    if (original.matNames?.length !== original.matIds.length || kinds.size !== 1 || !['ordinary','carousel'].includes(kind)) {
      return {ok:false,error:'recovery-material-kind-unknown',note:'旧回执缺少可核验的素材类型，请核对原素材选择',recovery:L4_RECOVERY.view(record)};
    }
    retryRow = {...original, matKind:kind};
  }
  const restoreGroups = requested === 'create-retry' && opt.autoSubmit && record.status === 'settled'
    && record.result?.error === 'submit-materials-required' && record.result.saveState === 'not-sent'
    && !original.matIds?.length && !original.matGroupIds?.length && body.retryGroups?.ids?.length;
  const checked=l4Validate(restoreGroups ? {...retryRow,matGroupIds:body.retryGroups.ids,matGroupNames:body.retryGroups.names} : retryRow);
  if(checked.error)return {ok:false,error:checked.error,note:checked.note,recovery:L4_RECOVERY.view(record)};
  const v=checked.v;
  if(requested==='create-retry')return durableL4Run(v,{...opt,confirmReal:true},{record,retryGroups:restoreGroups ? {matGroupIds:v.matGroupIds,matGroupNames:v.matGroupNames} : null});
  if(!record.prepared)return {ok:false,error:'recovery-unresolved',saveState:record.result?.saveState||'unknown',note:'缺原始策略指纹或精确ID，仅保留待核对',recovery:L4_RECOVERY.view(record)};
  return durableL4Run(v,{...opt,confirmReal:true},{record,action:requested});
}

// ── 总控端口 API（2026-11-07 作者令「做一个总控html，只在 mac 上进行总控」；总控页=ctrl.html）──
//  GET  /api/ports?ports=9270,9265 → {ok,list:[{port,up,form}]}，form=headed|headless|down|unknown
//  POST /api/port {port,op}        → op=headed 有头／op=headless 无头（2026-11-07 补令）：异形态=先关再按档重拉；
//                                    op=down 关闭
// 语义：本 API 只管**本机**端口；跨机由总控页分别 fetch 两台 panel（PANEL_BIND=0.0.0.0 + 上方 CORS 闸）。
// 纪律：Chrome 只由 ensure-port 拉起（复用 ensure-port.mjs 的 ensure/closePort，禁手搓）；有头档补 DISPLAY=:0（WSLg 必需）。
const portOpBusy = new Set(); // 单口操作互斥（同口不并发拉/关）
function portSpawn(file, argv, env, timeout) { // 同 l1Spawn 族，但**不碰 current**（/api/stop 语义不被端口操作污染）
  return new Promise(resolve => {
    const child = spawn(process.execPath, [file, ...argv], {
      cwd: PROJECT_ROOT,
      env: { ...process.env, PATH: `${process.env.HOME}/.local/node25/bin:${process.env.PATH}`, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '', err = '', killed = false;
    const fullList = env?.CL_MAT_ALL_PAGES === '1';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', b => { out += b; if (!fullList && out.length > 1e5) out = out.slice(-60000); });
    child.stderr.on('data', b => { err += b; if (err.length > 1e5) err = err.slice(-60000); });
    // 2026-11-09 RCA 根治：SIGTERM→SIGKILL→强制结单
    const esc = killEscalate(child, {
      onTerm: () => { killed = true; },
      onForced: () => {
        err += '\n[panel] SIGKILL 后子进程仍未退出，强制结单';
        resolve({ exitCode: null, timeout: true, forced: true, stdout: out, stderr: err });
      },
    });
    esc.arm(timeout);
    child.on('close', code => { esc.clear(); resolve({ exitCode: code, timeout: killed, forced: false, stdout: out, stderr: err }); });
    child.on('error', e => { esc.clear(); resolve({ exitCode: -1, timeout: false, forced: false, stdout: out, stderr: err + '\n' + String(e.message) }); });
  });
}
async function portUp(port, ms = 1500) {
  try {
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), ms);
    const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: ctl.signal });
    clearTimeout(tm); return !!r.ok;
  } catch { return false; }
}
async function portForm(port) { // {port, up, form}——形态=主浏览器进程参数（--headless=new 判无头）；进程枚举走 psScan（跨平台）
  if (!(await portUp(port))) return { port, up: false, form: 'down' };
  const hits = await psScan(l => l.includes(`--remote-debugging-port=${port} `) && l.includes('--user-data-dir='));
  const line = hits.length ? hits[0].line : '';
  return { port, up: true, form: line ? (line.includes('--headless=new') ? 'headless' : 'headed') : 'unknown' };
}
async function portOp(port, op, existingLease = null) {
  if (portOpBusy.has(port)) return { ok: false, error: 'port-busy', port, note: '该口正在执行拉起/关闭，稍后重试' };
  if (live.size || current) return { ok: false, error: 'panel-running', port, note: '面板有跑手在跑（/api/run、jz1 或 L4 任务），等它完成再操作端口' };
  if (l4Busy.has(port)) return { ok: false, error: 'l4-busy', port, note: '该口有 L4 跑批在跑，禁关/禁重启（等跑完）' };
  if (l5PortBusy(port)) return { ok: false, error: 'l5-busy', port, note: '该口有 L5 作业在途，本次未更改端口' };
  const operationLease = ownsLease(existingLease) ? existingLease : acquireLease('port:' + port, { purpose: 'port-' + op });
  if (!operationLease) return { ok: false, error: 'port-busy', note: '该口由其他操作占用，未更改端口' };
  portOpBusy.add(port);
  try {
    const { closePort } = await import('../ensure-port.mjs');
    if (op === 'down') {
      await closePort(port);
      let st = await portForm(port);
      for (let i = 0; i < 10 && st.up; i++) { await new Promise(r => setTimeout(r, 500)); st = await portForm(port); }
      return { ok: !st.up, port, ...st, note: st.up ? '关闭未生效（可能有残留进程）' : '已关闭' };
    }
    if (op === 'headed' || op === 'headless') { // 拉起指定形态（2026-11-07 补令加 headless；两档统一「异形态先关再按档重拉」）
      const want = op;
      const wantTxt = want === 'headed' ? '有头' : '无头';
      let st = await portForm(port);
      if (st.up && st.form === want) return { ok: true, port, ...st, note: `已是${wantTxt}，未动` };
      if (st.up) { // 异形态实例 → 必须先关（ensure-port 见 UP 直接跳过、不改形态）
        await closePort(port);
        for (let i = 0; i < 16; i++) { st = await portForm(port); if (!st.up) break; await new Promise(r => setTimeout(r, 500)); }
        if (st.up) return { ok: false, port, ...st, note: `旧${st.form === 'headed' ? '有头' : '无头'}实例关闭超时，未拉新（防双开撞 profile 锁）` };
      }
      const ep = path.join(PROJECT_ROOT, 'runner', 'ensure-port.mjs');
      if (!fs.existsSync(ep)) return { ok: false, error: 'ensure-port-missing', port, note: ep };
      const e = await portSpawn(ep, [String(port)], { ENSURE_FORM: want, DISPLAY: process.env.DISPLAY || ':0' }, 75000);
      st = await portForm(port);
      if (e.exitCode !== 0 || !st.up) return { ok: false, port, ...st, exitCode: e.exitCode, note: (`ensure-port 拉起失败(exit ${e.exitCode})：` + e.stderr).slice(-600) };
      return { ok: st.form === want, port, ...st, note: st.form === want ? `已拉起·${wantTxt}` : `已拉起，但形态=${st.form}（预期 ${want}，请报作者核）` };
    }
    return { ok: false, error: 'bad-op', port, note: 'op 只认 headed / headless / down' };
  } catch (e) {
    return { ok: false, error: 'port-op-crash', port, note: String((e && e.stack) || e).slice(0, 500) };
  } finally { portOpBusy.delete(port); if (operationLease !== existingLease) releaseLease(operationLease); }
}

// ── 工作网页窗口 API（2026-11-07 作者澄清：「工作网页拉起」=在**那台机器的桌面**开有头窗口，不是 Mac 开标签）──
//  POST /api/page {page:'jz1'|'l4'|'nbwatch', op:'open'|'close'}   GET /api/pages → [{page,port,open,guard?}]（①区窗口灯轮询）
//  jz1 页 = 19224 + .panel-view-profile（与 boot-services 常驻窗同口同 profile）
//  L4  页 = 19227 + .panel-view-l4-profile（专用新口；19225=跑书管理端B、19226=Win 副本 panel 已占用）
//  nbwatch = NB 消耗监测窗：profile .nbwatch-headed、**无 CDP 调试口**（纯按 profile 识别），连带管
//     nbwatch-headed.mjs serve 的 60s 守护——只关窗不杀守护=60s 内必被巡检弹回 → close 先停守护再关窗、
//     open 先开窗再补守护（顺序防巡检与本操作双拉同 profile 撞出多余标签页）；
//     nbwatch.html 端口两机不同（M1 admin=19225 / D admin=19224）→ 运行时按 admin 进程端口+探活解析，禁写死。
//  ⛔ 识别/关闭一律**按 profile 找 Chrome 主进程**，禁走端口：D 机实测 19224 IPv4 被其它 node 应用占用
//     （Chrome 退到 [::1]；端口探活假 UP、killPort 会误杀该应用）——2026-11-07 实锤改判。
//  纪律：Chrome 只经 chrome-ctl launchChrome；headed 带 WSLg 软渲染参数 + DISPLAY 缺省 :0；⛔ Mac 禁拉 Chrome。
const PAGES = {
  jz1: { port: 19224, profile: '.panel-view-profile', url: 'http://127.0.0.1:19223/jz1.html', pos: '40,40' },
  l4: { port: 19227, profile: '.panel-view-l4-profile', url: 'http://127.0.0.1:19223/l4.html', pos: '440,120' },
  scql: { port: 19228, profile: '.panel-view-scql-profile', url: 'http://127.0.0.1:19223/scql.html', pos: '840,200' },
  nbwatch: { port: 0, profile: '.nbwatch-headed', url: null, pos: '0,0', size: '1680,1000', guard: true },
};

// 进程全扫（2026-01-08 Windows 原生适配）：posix=ps aux；win32=wmic CSV（Node,CommandLine,ProcessId——
//   CommandLine 含逗号被引号包裹，PID 取行尾末列不受影响）。pred 命中的行 → [{pid, line}]（PID 升序）。
// 2026-11-10 修（谢雨洁机实锤：/api/ports、/api/pages 间歇 000 挂死 >30s 而 /home.html 200 正常）：
//   根因=win32 走 PowerShell Get-CimInstance 全量枚举，该机 WmiPrvSE 慢/挂时子进程永不退出 → close 不触发、
//   promise 永不 settle → 该 API 永不响应；且形态灯/窗口灯 5s 轮询不断 spawn 新扫描、挂起实例越叠越多
//   （portForm 逐口各扫一次，一次 /api/ports=N 口=N 个 PowerShell 同刻起）。
//   修三刀：① 单飞（同刻并发调用共享同一次扫描）② 8s 超时杀子进程、按已收到的部分输出解析（拿不到=空命中，
//   灯降级 unknown，禁挂死）③ 1.5s 结果缓存（/api/ports 与 /api/pages 双轮询共用一次扫描）。三刀全逃生位零语义变化。
//   （win32 为何走 PS：2026-11-09 Win11 24H2 已移除 wmic 的兜底改版——原 wmic CSV 路作废，历史见当日条目。）
let _psScanRaw = null;                                   // 单飞：进行中的原始输出扫描（null=空闲）
let _psScanCache = { at: 0, out: '' };                    // 短缓存：原始输出按时间复用（pred 各调用方自滤）
const PS_SCAN_TIMEOUT_MS = 8000;                          // 超时杀：宁可降级 unknown，不许 API 挂死
function psScanRaw() {
  if (_psScanCache.out && Date.now() - _psScanCache.at < 1500) return Promise.resolve(_psScanCache.out);
  if (_psScanRaw) return _psScanRaw;
  _psScanRaw = new Promise(resolve => {
    const win = process.platform === 'win32';
    const ch = win
      ? spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "PID=$($_.ProcessId) $($_.CommandLine)" }'], { stdio: ['ignore', 'pipe', 'ignore'] })
      : spawn('ps', ['aux'], { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '', done = false;
    let to = null;
    const finish = kill => {
      if (done) return; done = true;
      if (to) clearTimeout(to);
      if (kill) { try { ch.kill(); } catch { /* 已退 */ } }
      _psScanCache = { at: Date.now(), out };
      _psScanRaw = null;
      resolve(out);
    };
    to = setTimeout(() => finish(true), PS_SCAN_TIMEOUT_MS);
    ch.stdout.on('data', b => { out += b; if (out.length > 5e6) finish(true); });
    ch.on('close', () => finish(false));
    ch.on('error', () => finish(false));
  });
  return _psScanRaw;
}
function psScan(pred) {
  const win = process.platform === 'win32';
  return psScanRaw().then(out => {
    const hits = [];
    for (const l of out.split('\n')) {
      if (!pred(l)) continue;
      const pid = win ? parseInt((l.match(/PID=(\d+)/) || [])[1] || '', 10) : parseInt(String(l).trim().split(/\s+/)[1], 10);
      if (Number.isFinite(pid)) hits.push({ pid, line: l });
    }
    return hits;
  });
}
// Unknown test instances may belong to another panel process. Startup never closes or deletes them.
// 按 profile 找 Chrome **主进程** pid（cmdline 含 --user-data-dir=<abs> 且无 --type=）；找不到=null
const pageDetect = profAbs => psScan(l => l.includes(`--user-data-dir=${profAbs}`) && !l.includes('--type=') && /\bchrome\b/i.test(l))
  .then(a => (a.length ? a[0].pid : null));
// nbwatch 守护（nbwatch-headed.mjs serve）pid 列表（含 sudo/bash 包装层）；无 → []
const guardDetect = () => psScan(l => l.includes('nbwatch-headed.mjs serve')).then(a => a.map(x => x.pid));

// 解析本机 nbwatch.html 地址：admin.mjs 进程端口优先，逐个探活 200 裁决；全挂回落 19224（admin 没起窗口自然显示连不上）
async function nbwatchUrl() {
  const ports = [];
  for (const x of await psScan(l => /admin\.mjs\s+\d{4,5}/.test(l))) {
    const m = x.line.match(/admin\.mjs\s+(\d{4,5})/);
    if (m && !ports.includes(m[1])) ports.push(m[1]);
  }
  for (const p of ports.concat(['19225', '19224'])) {
    try {
      const r = await fetch(`http://127.0.0.1:${p}/nbwatch.html`, { signal: AbortSignal.timeout(2500) });
      if (r.ok) return `http://127.0.0.1:${p}/nbwatch.html`;
    } catch { /* 试下一个 */ }
  }
  return 'http://127.0.0.1:19224/nbwatch.html';
}
// 停守护：SIGTERM 全层（root 包装层 EPERM 忽略=子进程退它自退）→ 等退净 ≤5s → SIGKILL 补刀；返回是否已退净
// ⚠️ guardDetect() 返回数字数组——禁写 `for (const {pid} of …)`（解构出 undefined、kill 抛错被吞=一个没杀，2026-11-07 实锤）
async function guardStop() {
  if (!(await guardDetect()).length) return false;
  for (const pid of await guardDetect()) { try { process.kill(pid, 'SIGTERM'); } catch { /* EPERM/已退 */ } }
  for (let i = 0; i < 10; i++) {
    await new Promise(r => setTimeout(r, 500));
    if (!(await guardDetect()).length) return true;
  }
  for (const pid of await guardDetect()) { try { process.kill(pid, 'SIGKILL'); } catch { /* 忽略 */ } }
  await new Promise(r => setTimeout(r, 800));
  return !(await guardDetect()).length;
}
// 拉守护（serve 模式；日志沿用 ~/nbwatch-headed.log 约定；DISPLAY 缺省 :0）
function guardStart(url) {
  const logFd = fs.openSync(path.join(os.homedir(), 'nbwatch-headed.log'), 'a');
  const child = spawn(process.execPath, [path.join(PROJECT_ROOT, 'runner', 'nbwatch-headed.mjs'), 'serve'], {
    detached: true,
    env: { ...process.env, NBWATCH_URL: url, DISPLAY: process.env.DISPLAY || ':0' },
    stdio: ['ignore', logFd, logFd],
  });
  child.unref();
  fs.closeSync(logFd);
  return child.pid;
}

const pageBusy = new Set(); // 同页操作互斥
async function pageOp(page, op) {
  const spec = PAGES[page];
  if (!spec) return { ok: false, error: 'bad-page', note: 'page 只认 jz1 / l4 / scql / nbwatch' };
  if (op !== 'open' && op !== 'close') return { ok: false, error: 'bad-op', note: 'op 只认 open / close' };
  if (pageBusy.has(page)) return { ok: false, error: 'page-busy', note: '该页窗口正在开/关，稍后重试' };
  if (process.platform === 'darwin') return { ok: false, error: 'mac-forbidden', note: 'Mac 禁本地拉起 Chrome（红线）——到执行机 panel 上操作' };
  pageBusy.add(page);
  try {
    const ctl = await import('../chrome-ctl.mjs');
    const profAbs = ctl.profilePath(spec.profile);
    const isNb = !!spec.guard;
    const pid = await pageDetect(profAbs);

    if (op === 'close') {
      // nbwatch：先停守护再关窗——否则 60s 巡检把窗弹回来=down 假失败；停不掉=如实报红（窗口会被弹回）
      const hadGuard = isNb ? await guardDetect() : [];
      const guardOk = hadGuard.length ? await guardStop() : true;
      const gNote = !hadGuard.length ? '' : (guardOk ? '守护已停+' : '守护未退净(报作者)+');
      const closedNote = isNb && hadGuard.length ? gNote + '窗口已关闭' : '窗口已关闭';
      if (!pid) {
        const note = isNb ? (hadGuard.length ? gNote + '（窗口本就没开）' : '窗口本来就没开') : '窗口本来就没开';
        return { ok: guardOk, page, port: spec.port, note };
      }
      try { process.kill(pid, 'SIGTERM'); } catch { /* 已退 */ }
      for (let i = 0; i < 20; i++) { // 等优雅退出 ≤10s
        await new Promise(r => setTimeout(r, 500));
        if (!(await pageDetect(profAbs))) return { ok: guardOk, page, port: spec.port, note: closedNote };
      }
      try { process.kill(pid, 'SIGKILL'); } catch { /* 已退 */ } // 补刀
      await new Promise(r => setTimeout(r, 1000));
      const still = await pageDetect(profAbs);
      return { ok: !still && guardOk, page, port: spec.port, note: still ? '关闭未生效（有残留进程，报作者）' : closedNote };
    }

    // ── open ──
    const url = spec.url || await nbwatchUrl();
    if (pid) {
      if (!isNb) return { ok: true, page, port: spec.port, note: '窗口已在（未重复开）' };
      if ((await guardDetect()).length) return { ok: true, page, port: spec.port, note: '窗口已在（守护在，未重复开）' };
      guardStart(url);
      return { ok: true, page, port: spec.port, note: '窗口已在，守护已补拉' };
    }
    // 窗口不在：nbwatch 先停掉在跑的守护（防 60s 巡检与本次双拉同 profile 撞出多余标签页），开窗确认后再补守护
    if (isNb && (await guardDetect()).length) await guardStop();
    await ctl.ensureProfileDir(spec.profile);
    if (!process.env.DISPLAY) process.env.DISPLAY = ':0'; // WSLg：panel 进程 env 常无 DISPLAY，缺了 headed 必静默退
    const args = [];
    if (spec.port) args.push(`--remote-debugging-port=${spec.port}`); // nbwatch 无调试口（port=0 → 不带该 flag）
    args.push(`--user-data-dir=${profAbs}`);
    if (isNb) args.push('--disable-session-crashed-bubble', '--hide-crash-restore-bubble'); // 关窗走 SIGKILL 时防恢复气泡
    args.push(
      '--no-first-run', '--no-default-browser-check', '--disable-extensions',
      `--window-size=${spec.size || '1440,940'}`, `--window-position=${spec.pos}`,
      '--disable-gpu', '--disable-gpu-compositing', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
      url,
    );
    await ctl.launchChrome(spec.port, args);
    for (let i = 0; i < 60; i++) {            // 等主进程出现 ≤30s
      await new Promise(r => setTimeout(r, 500));
      if (await pageDetect(profAbs)) {
        if (isNb) guardStart(url);
        return { ok: true, page, port: spec.port, note: isNb ? '守护+窗口已拉起' : '窗口已打开' };
      }
    }
    return { ok: false, page, port: spec.port, note: '窗口拉起超时(30s)——看桌面/panel.log' };
  } catch (e) {
    return { ok: false, error: 'page-crash', page, note: String((e && e.stack) || e).slice(0, 500) };
  } finally { pageBusy.delete(page); }
}

// ═══════════════════ 建议素材自动清理（SCQL·scql.html，2026-11-08 作者令）═══════════════════
// GET /api/scql/sessions 列出 L1 账户档的巨量会话状态。
// POST /api/scql {acc, chain, set, revision, targets, dry, delUnplayed, delStuck, confirmReal, conc?}
//   → spawn runner/s7-autoclean.mjs（NDJSON 事件流透传，供面板分阶段展示）
// GET/POST /api/s7conc（2026-11-08 作者令「并发池放入总控」）：清理并发池设置（1~8，缺省 4），
//   持久化 runner/tmp/.s7-conc.json（各机各存）；总控页 ctrl.html ①区「清理并发池」行读写；
//   /api/scql 派生 task.json 的 conc 字段（body.conc 显式给定优先），s7-autoclean 按它起项目并发池。
// 写闸同 /api/jz1：① L1_PROBE_ALLOW=1（Mac 禁执行跑手）② 真删须 confirmReal=true；DRY 预演免。
// 清理语义（真源 runner/s7-autoclean.mjs）：删「素材诊断」行（material_reject_reason_type==1）＋
//   「重复投放」行（material_label_text 含「高度重复」，2026-11-08 作者令所有项目一并清），type 3/2/1/4/15，
//   批量删→逐条删→删空保护边界按 delUnplayed（未投放整删）/delStuck（投放中整删）联动；失败即停不盲重试。
// 清理并发池设置（缺省 4；1~8 整数）——持久化 runner/tmp/.s7-conc.json（各机各存，tmp 禁同步）
const S7_CONC_FILE = path.join(PROJECT_ROOT, 'runner', 'tmp', '.s7-conc.json');
function s7ConcRead() {
  try { const v = Number(JSON.parse(fs.readFileSync(S7_CONC_FILE, 'utf8')).conc); if (Number.isInteger(v) && v >= 1 && v <= 8) return v; } catch { /* 无文件/坏文件→缺省 */ }
  return 4;
}
function s7ConcWrite(v) {
  try { fs.mkdirSync(path.dirname(S7_CONC_FILE), { recursive: true }); fs.writeFileSync(S7_CONC_FILE, JSON.stringify({ conc: v })); return true; } catch { return false; }
}
function scqlOceanCredentials(entry) {
  return entry?.loginSystems?.ocean || entry?.sysCred?.ocean;
}
function scqlSessionError(error) {
  if (String(error.message).startsWith('port-busy')) {
    return { ok: false, error: 'port-busy', note: '该巨量窗口正在使用，请等当前操作结束。' };
  }
  console.error('[scql]', error.message);
  return { ok: false, error: 'scql-unavailable', note: '素材清理暂不可用，请查看 Panel 日志。' };
}
async function scqlSessions() {
  const sets = [];
  for (const acc of L4_ACC().filter(accSetsSupported)) {
    for (const chain of ['std', 'nb']) {
      for (const entry of bSetsList(acc, chain)) {
        const pair = scqlOceanCredentials(entry);
        if (entry.builtin || !pair?.account || !pair?.password) continue;
        const session = await withAccountWork(acc, 'scql-status', () =>
          selectedSession('巨量', acc, pair, '', null, entry.id)).catch(scqlSessionError);
        sets.push({ acc, chain, set: entry.id, revision: entry.revision,
          label: `${acc} · ${setName(chain, entry.edan)} · ${entry.id}`,
          port: session.ok ? session.port : null, error: session.ok ? '' : session.error });
      }
    }
  }
  return { ok: true, sets };
}
async function scqlRun(body, res, targets, dry) {
  const { acc, chain, set, revision } = body;
  if (!L4_ACC().includes(acc) || !accSetsSupported(acc) || !['std', 'nb'].includes(chain) ||
      typeof set !== 'string' || !set || typeof revision !== 'string' || !revision) {
    return { ok: false, error: 'scql-set-required', note: '请选择 L1 投放账户档。' };
  }
  return withAccountWork(acc, 'scql', async () => {
    const entry = bSetOf(set, acc, chain);
    if (!entry || entry.builtin || entry.revision !== revision) {
      return { ok: false, error: 'scql-set-changed', note: '账户档已变更，请刷新巨量会话并重新选择。' };
    }
    const session = await selectedSession('巨量', acc, scqlOceanCredentials(entry), '', null, entry.id);
    if (!session.ok) {
      return { ok: false, error: session.error,
        note: `请在 L1 投放账户的 ${entry.id} 档重新登录巨量，并保留登录窗口。` };
    }
    if (res.destroyed) return;
    const abs = path.join(PROJECT_ROOT, 'runner', 's7-autoclean.mjs');
    if (!fs.existsSync(abs)) return { ok: false, error: 'script-missing' };
    const port = session.port;
    const cdp = `http://127.0.0.1:${port}/json`;
    const tf = path.join(PROJECT_ROOT, 'runner', 'tmp', `s7-task-${randomUUID()}.json`);
    let targetId;
    try {
      // Keep the business login tab untouched. Follow this exact target in the runner.
      const tab = await fetch(`${cdp}/new?about:blank`, { method: 'PUT', signal: AbortSignal.timeout(5000) });
      if (!tab.ok) throw new Error(`new tab HTTP ${tab.status}`);
      const { id } = await tab.json();
      if (typeof id !== 'string' || !id) throw new Error('missing CDP target ID');
      targetId = id;
      if (res.destroyed) return;
      const conc = Number(body.conc);
      const accountPool = Array.isArray(entry.pool) ? entry.pool.map(({ name, id }) => ({ name, id })) : [];
      fs.mkdirSync(path.dirname(tf), { recursive: true });
      fs.writeFileSync(tf, JSON.stringify({ port, targetId, dry, targets, accountPool,
        delUnplayed: body.delUnplayed !== false, delStuck: body.delStuck === true,
        conc: Number.isInteger(conc) && conc >= 1 && conc <= 8 ? conc : s7ConcRead() }), { mode: 0o600 });
      await scqlStream(res, abs, tf, { port, set, dry, count: targets.length });
    } finally {
      if (targetId) {
        try {
          const closed = await fetch(`${cdp}/close/${encodeURIComponent(targetId)}`, { signal: AbortSignal.timeout(3000) });
          if (!closed.ok && closed.status !== 404) console.warn('[scql] close tab HTTP', closed.status);
        } catch (error) { console.warn('[scql] close tab:', error.message); }
      }
      fs.rmSync(tf, { force: true });
    }
  }).catch(scqlSessionError);
}
async function scqlStream(res, abs, tf, { port, set, dry, count }) {
  res.writeHead(200, {
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no'
  });
  const emit = (type, data) => { if (!res.destroyed) res.write(JSON.stringify({ type, data }) + '\n'); };
  emit('warn', `SCQL ${dry ? 'DRY 预演（零写入）' : '★真删'} · ${set} · 目标 ${count} 个 · 端口 ${port}`);
  const child = spawn(process.execPath, [abs, tf], {
    cwd: PROJECT_ROOT,
    env: { ...process.env, PATH: `${process.env.HOME}/.local/node25/bin:${process.env.PATH}` },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  live.add(child);
  const stop = () => { child.kill('SIGTERM'); };
  res.once('close', stop);
  try {
    const read = (stream, consume) => {
      let pending = '';
      stream.setEncoding('utf8');
      stream.on('data', chunk => {
        const lines = (pending + chunk).split('\n');
        pending = lines.pop();
        for (const line of lines) if (line.trim()) consume(line.trim());
      });
      stream.on('end', () => { if (pending.trim()) consume(pending.trim()); });
    };
    read(child.stdout, line => {
      try { emit('ev', JSON.parse(line)); } catch { emit('stdout', line); }
    });
    read(child.stderr, line => emit('log', line));
    const result = await new Promise(resolve => {
      child.on('error', error => emit('error', '启动失败：' + error.message));
      child.once('close', (code, signal) => resolve({ code: code ?? -1, signal }));
    });
    emit('exit', result);
  } finally {
    res.off('close', stop);
    live.delete(child);
  }
}
function handleScql(req, res) {
  let raw = '';
  req.on('data', c => { raw += c; if (raw.length > 2e5) req.destroy(); });
  req.on('end', async () => {
    const reject = (error, note) => send(res, 400, JSON.stringify({ ok: false, error, note }), MIME['.json']);
    let body;
    try { body = JSON.parse(raw); } catch { return reject('bad-json'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return reject('bad-json');
    const targets = Array.isArray(body.targets) ? body.targets.map(s => String(s || '').trim()).filter(Boolean) : [];
    if (!targets.length || targets.length > 50) return reject('bad-targets', '每次输入 1 至 50 个账户。');
    if (targets.some(t => t.length > 120 || /[\n\r\0]/.test(t))) return reject('bad-target', '请检查账户行的格式。');
    if (process.env.L1_PROBE_ALLOW !== '1') return reject('run-disabled', '本机 Panel 未开放跑手执行。');
    const dry = body.dry !== false;
    if (!dry && body.confirmReal !== true) return reject('confirm-required', '真删须勾选「我确认真删」。');
    const result = await scqlRun(body, res, targets, dry);
    if (res.destroyed) return;
    if (res.headersSent) {
      if (result) res.write(JSON.stringify({ type: 'error', data: result.note || result.error }) + '\n');
      return res.end();
    }
    if (result) return reject(result.error, result.note);
  });
}

// ── L5 素材上传（2026-11-06 作者拍板「乙案」） ──
// ── 爆文索引（内存常驻：启动加载磁盘缓存秒开 + 后台重建原子替换 + 每10min刷新） ──
let BW_IDX = bwLoadCache();
let bwBuilding = false;
async function rebuildBwIndex() {
  if (bwBuilding) return;
  bwBuilding = true;
  try {
    const t = Date.now();
    const idx = buildIndex();
    if (idx.files.length) { BW_IDX = idx; bwSaveCache(idx); console.log(`[bw-index] 重建 ${idx.files.length} 条 ${Date.now() - t}ms`); }
  } catch (e) { console.error('[bw-index] 重建失败: ' + (e.message || e)); }
  finally { bwBuilding = false; }
}
setTimeout(rebuildBwIndex, 2000);                       // 启动 2s 后后台重建（有缓存则期间可检索）
setInterval(rebuildBwIndex, 10 * 60 * 1000);

function l5Search(url, res) {
  const q = (url.searchParams.get('q') || '').trim();
  const limit = Math.max(1, Math.min(10, +(url.searchParams.get('limit') || 3)));
  if (!q) return send(res, 400, JSON.stringify({ ok: false, error: 'q 为空' }), MIME['.json']);
  if (!BW_IDX) return send(res, 503, JSON.stringify({ ok: false, building: true, error: '索引构建中，稍候重试' }), MIME['.json']);
  send(res, 200, JSON.stringify({ ok: true, q, hits: bwQuery(BW_IDX, q, limit), total: BW_IDX.files.length, built_at: BW_IDX.built_at }), MIME['.json']);
}

// ── 创意云目录树（三级联动懒加载：specials → groups → dates；分 key 缓存于 cl-folders.json） ──
const FOLDERS_CACHE = path.join(PROJECT_ROOT, 'runner', 'tmp', 'cl-folders.json');
// 2026-11-10 根治「刷新了不准确」之二：原缓存无过期（只有 refresh=1 才重建）→ 不带参的读取可能拿到数天前的目录树。
// 分层时间戳 stamps（旧缓存文件无 stamps → stamp=0 → 超期 → 首次读自动重建一次，自愈）。
const FOLDERS_TTL_MS = Number(process.env.FOLDERS_TTL_MS || 10 * 60 * 1000);
function runFolders(args, timeoutMs = 25000, extraEnv = {}) {
  return new Promise(resolve => {
    let out = '', err = '';
    let p;
    try { p = spawn(NODE_L5, [path.join(PROJECT_ROOT, 'runner', 'cl-folders.mjs'), ...args], { cwd: PROJECT_ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...extraEnv } }); }
    catch (e) { return resolve({ ok: false, err: String(e.message || e) }); }
    p.stdout.on('data', b => { out += b; });
    p.stderr.on('data', b => { err += b; if (err.length > 8000) err = err.slice(-8000); });
    const tm = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} }, timeoutMs);
    p.on('error', e => { clearTimeout(tm); resolve({ ok: false, err: String(e.message || e) }); });
    p.on('close', code => {
      clearTimeout(tm);
      if (code === 0) { try { resolve(JSON.parse(String(out).trim().split('\n').pop())); } catch { resolve({ ok: false, err: '输出不可解析' }); } }
      else resolve({ ok: false, code, err: String(err).slice(-400) });
    });
  });
}
async function l5Folders(url, res) {
  const level = url.searchParams.get('level') || 'specials';
  const special = (url.searchParams.get('special') || '').trim();
  const group = (url.searchParams.get('group') || '').trim();
  const refresh = url.searchParams.get('refresh') === '1';
  if (!['specials', 'groups', 'dates'].includes(level)) return send(res, 400, JSON.stringify({ ok: false, error: 'level 须为 specials/groups/dates' }), MIME['.json']);
  if (level !== 'specials' && !special) return send(res, 400, JSON.stringify({ ok: false, error: '缺 special' }), MIME['.json']);
  if (level === 'dates' && !group) return send(res, 400, JSON.stringify({ ok: false, error: '缺 group' }), MIME['.json']);
  let cache = { specials: null, groups: {}, dates: {}, stamps: {} };
  try { cache = { ...cache, ...JSON.parse(fs.readFileSync(FOLDERS_CACHE, 'utf8')) }; } catch { /* 无缓存 */ }
  const gkey = `${special}||${group}`;
  const get = () => level === 'specials' ? cache.specials : level === 'groups' ? (cache.groups || {})[special] : (cache.dates || {})[gkey];
  const st = cache.stamps || {};
  const stamp = level === 'specials' ? (st.specials || 0) : level === 'groups' ? ((st.groups || {})[special] || 0) : ((st.dates || {})[gkey] || 0);
  let items = (refresh || Date.now() - stamp > FOLDERS_TTL_MS) ? null : get();   // 超 TTL 与 refresh=1 同路重建（TTL 过期重建失败仍走下方回旧数据路径）
  if (!items) {
    // 2026-11-10 客户机实测（丹妮机截图「[cl-folders] 端口 9226 DOWN」）：浏览目录树前自动拉起会话口+换票——
    // chrome-gc 每 30min 清非驻留口属设计行为（按需自拉自关），点↻ 即自愈；拉起失败不新增失败面，仍走原「回旧缓存/停报」路径
    // 2026-11-11 作者令删多余创量口：客户机 9226 已删 → clPort 归一到 9225；作者机/执行机仍 9226 零变化
    try {
      const ep = await ensurePort({ port: clPort('9226') });
      if (ep.ok) await ensureSession({ port: clPort('9226') });
    } catch { /* 自愈失败 → 由 runFolders 原失败路径兜底 */ }
    const args = level === 'specials' ? ['specials'] : level === 'groups' ? ['groups', special] : ['dates', special, group];
    // 2026-11-11 删多余创量口补口：cl-folders.mjs 缺省 CL_PORT=9226——客户机 9226 已删，须显式传归一后的口（作者机/执行机=9226 与缺省同值零变化）
    const j = await runFolders(args, 25000, { CL_PORT: clPort('9226') });
    if (!j?.ok) {
      const old = get();                                            // 重建失败 → 有旧数据则回旧（refresh 场景）
      if (old) return send(res, 200, JSON.stringify({ ok: true, level, items: old, stale: true, note: '刷新失败，回旧数据: ' + String(j?.err || '').slice(-160) }), MIME['.json']);
      return send(res, 503, JSON.stringify({ ok: false, error: `目录树读取失败（${j?.code === 3 ? '登录失效' : j?.code === 4 ? '层级未命中' : '端口DOWN/API异常'}）: ${String(j?.err || '').slice(-200)}，可选手输路径` }), MIME['.json']);
    }
    items = j.items || [];
    cache.stamps = { groups: {}, dates: {}, ...(cache.stamps || {}) };                 // 回写分层时间戳（TTL 判据）
    if (level === 'specials') { cache.specials = items; cache.built_at = new Date().toISOString(); cache.stamps.specials = Date.now(); }
    else if (level === 'groups') { cache.groups = { ...cache.groups, [special]: items }; cache.stamps.groups = { ...(cache.stamps.groups || {}), [special]: Date.now() }; }
    else { cache.dates = { ...cache.dates, [gkey]: items }; cache.stamps.dates = { ...(cache.stamps.dates || {}), [gkey]: Date.now() }; }
    try { fs.mkdirSync(path.dirname(FOLDERS_CACHE), { recursive: true }); const tmp = FOLDERS_CACHE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(cache)); fs.renameSync(tmp, FOLDERS_CACHE); } catch { /* 缓存写失败不影响 */ }
  }
  send(res, 200, JSON.stringify({ ok: true, level, items, count: items.length }));
}

const NODE_L5 = (() => {
  const cands = [process.env.L5_NODE, '/home/lenovo/.nvm/versions/node/v24.22.0/bin/node'].filter(Boolean);
  return cands.find(p => { try { fs.accessSync(p); return true; } catch { return false; } }) || process.execPath;
})();
const L5_DIR_OK = d => { try { return fs.statSync(d).isDirectory(); } catch { return false; } };
const normBook = b => { let s = String(b || '').trim(); if (!/\.txt$/i.test(s)) s += '.txt'; const i = s.toLowerCase().lastIndexOf('.txt'); return s.slice(0, i).trim() + '.txt'; };

function l5Books(url, res) {
  const dir = url.searchParams.get('dir') || DEFAULT_DIR;
  if (!L5_DIR_OK(dir)) return send(res, 400, JSON.stringify({ ok: false, error: `目录不存在: ${dir}` }), MIME['.json']);
  let books = [], ws = [];
  try {
    books = fs.readdirSync(dir).filter(f => /\.txt$/i.test(f)).map(f => ({ name: f, size: fs.statSync(path.join(dir, f)).size }));
    ws = books.map(b => b.name).filter(n => n !== n.trim() || n.replace(/\.txt$/i, '') !== n.replace(/\.txt$/i, '').trim());
  } catch (e) { return send(res, 500, JSON.stringify({ ok: false, error: String(e.message || e) }), MIME['.json']); }
  send(res, 200, JSON.stringify({ ok: true, dir, books, ws_names: ws }), MIME['.json']);
}

// ── 2026-11-10 项7 文件夹即画像（P1b）：列 dirRoot 下画像子目录 + 解析结果（真源=tt-fold；_ 系统目录与未命中目录不出列）──
function l5FoldList(url, res) {
  const root = url.searchParams.get('dir') || DEFAULT_DIR;
  if (!L5_DIR_OK(root)) return send(res, 400, JSON.stringify({ ok: false, error: `目录不存在: ${root}` }), MIME['.json']);
  const items = [];
  try {
    for (const e of fs.readdirSync(root, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const f = parseFolder(e.name);
      if (f) items.push({ name: e.name, full: path.join(root, e.name), labels: f.labels });
    }
  } catch (err) { return send(res, 500, JSON.stringify({ ok: false, error: String(err.message || err) }), MIME['.json']); }
  send(res, 200, JSON.stringify({ ok: true, dir: root, items }), MIME['.json']);
}

function l5Status(res) {
  const state = readState();
  const lock = lockInfo();
  const status = state ? deriveStatus(state, readEvents(state.run_id), Date.now(), !!l5child) : null;
  // 2026-11-10 项5：台账条目服务端补 title/status（历史条目无这两字段，渲染前统一算）
  const shelf = readShelf().map(e => (e && e.name ? { ...e, title: e.title || bookTitle(e.name), status: e.status || 'ok' } : e));
  // 2026-11-11 作者批「只改显示不动文件」：结果仓库显示前缀=客户名（machine.json customer），源 txt 不改名；
  //   前端对缺前缀的条目显示时自动补上（复制按钮同口径）
  const custPrefix = (MACH.machine && MACH.machine.customer) ? `${MACH.machine.customer}-` : '';
  send(res, 200, JSON.stringify({ ok: true, state, status, lock, shelf, deleted: readDeleted(), dirRoot: DEFAULT_DIR, prefix: custPrefix }), MIME['.json']);
}

// ── 重试续跑（2026-11-07 作者批：孤儿批次唯一入口；按服务端原参数重入 → tt5-orch 原生断点续跑，自动跳过已成功书，防重复提交） ──
function handleL5Resume(req, res) {
  // 2026-11-10 项6：可带 stages 扩阶段（并集只增不减；不带=按原阶段续跑）
  let raw = '';
  req.on('data', c => { raw += c; if (raw.length > 1e6) req.destroy(); });
  req.on('end', () => {
    let p = {}; try { p = JSON.parse(raw || '{}'); } catch { p = {}; }
    const state = readState();
    if (!state) return send(res, 400, JSON.stringify({ ok: false, error: '无批次状态，无法续跑' }), MIME['.json']);
    if (l5child) return send(res, 409, JSON.stringify({ ok: false, error: '已有 L5 任务在跑' }), MIME['.json']);
    const lock = lockInfo();
    if (lock.alive && lock.pid !== process.pid) return send(res, 409, JSON.stringify({ ok: false, error: `编排在跑（pid=${lock.pid}）` }), MIME['.json']);
    const prevST = state.stages || { gen: true, dl: true, up: true };
    const ask = (p.stages && typeof p.stages === 'object' && !Array.isArray(p.stages)) ? p.stages : null;
    const stages = ask ? {
      gen: (prevST.gen !== false) || ask.gen === true,
      dl: (prevST.dl !== false) || ask.dl === true,
      up: (prevST.up !== false) || ask.up === true,
    } : { gen: prevST.gen !== false, dl: prevST.dl !== false, up: prevST.up !== false };
    if (stages.up) stages.dl = true;
    // 2026-11-11 free 批续跑：按 state.free 重建 free 请求（free 批不走 txt 目录/书单语义）
    if (state.mode === 'free') {
      const f = state.free || {};
      const fErrs = [];
      if (!f.name || !f.platform || !f.book) fErrs.push('free 批状态缺字段（需重跑）');
      if (!isMusicPreset(f.music || '')) fErrs.push('free 批音乐组合缺失');
      if (!isImagePreset(f.image || '')) fErrs.push('free 批背景图组合缺失');
      if (!Number.isInteger(+state.deco) || !Number.isInteger(+state.scro)) fErrs.push('free 批条数非法');
      if (fErrs.length) return send(res, 400, JSON.stringify({ ok: false, error: fErrs.join('；') }), MIME['.json']);
      return streamL5Spawn(res, 'tt5-orch.mjs', {
        mode: 'free', date: String(state.date || ''), name: f.name, platform: f.platform, book: f.book,
        deco: +state.deco, scro: +state.scro, music: f.music, image: f.image,
        port: clPort(state.port), special: String(state.special || ''), group: String(state.group || ''), stages,
      });
    }
    const reqObj = {
      date: String(state.date || ''), dir: String(state.dir || DEFAULT_DIR),
      deco: +state.deco, scro: +state.scro, port: clPort(state.port),
      prefix: String(state.prefix || ''), special: String(state.special || ''), group: String(state.group || ''),
      books: Array.isArray(state.books) ? state.books : [], suffix: false, stages,
    };
    const errs = [];
    if (!reqObj.books.length) errs.push('批次书单为空');
    if (!L5_DIR_OK(reqObj.dir)) errs.push(`txt 目录不存在: ${reqObj.dir}`);
    if (!Number.isInteger(reqObj.deco) || reqObj.deco < 0 || reqObj.deco > 10) errs.push('解压个数非法');
    if (!Number.isInteger(reqObj.scro) || reqObj.scro < 0 || reqObj.scro > 10) errs.push('滚屏个数非法');
    if (errs.length) return send(res, 400, JSON.stringify({ ok: false, error: errs.join('；') }), MIME['.json']);
    try { fs.rmSync(PAUSE_FLAG, { force: true }); } catch {}   // 2026-11-11「继续」=解除暂停停车
    l5Intent = null;
    streamL5Spawn(res, 'tt5-orch.mjs', reqObj);
  });
}

// ── 结果仓库一行一删（2026-11-11 作者批「结果仓库支持一行一删除」）──
// 删除=台账记录移除 + 墓碑持久（防「批末入册/状态派生」把已删行复活）；不动平台素材、不动 text/成功文本/ 归档文件。
// 同书重新入队/重跑 → undelete 解除墓碑，新结果正常入册显示。全清台账=墓碑一并清（重新开始）。
const DELETED_PATH = path.join(path.dirname(SHELF_PATH), 'l5-shelf-deleted.json');
function readDeleted() { try { const j = JSON.parse(fs.readFileSync(DELETED_PATH, 'utf8')); return Array.isArray(j) ? j.map(String) : []; } catch { return []; } }
function writeDeleted(names) { try { fs.mkdirSync(path.dirname(DELETED_PATH), { recursive: true }); fs.writeFileSync(DELETED_PATH, JSON.stringify([...new Set(names.map(String))].slice(-500), null, 2)); return true; } catch { return false; } }
function undelete(names) { try { const set = new Set((names || []).map(String)); const d = readDeleted().filter(n => !set.has(n)); if (d.length !== readDeleted().length) writeDeleted(d); } catch {} }

// ── 清空（2026-11-07 作者批：运行监控=清空批次表 / 结果仓库=一键清空台账；互不影响；只归档不真删） ──
function handleL5Clear(req, res) {
  let raw = '';
  req.on('data', c => { raw += c; if (raw.length > 1e6) req.destroy(); });
  req.on('end', () => {
    let p; try { p = JSON.parse(raw || '{}'); } catch { return send(res, 400, JSON.stringify({ ok: false, error: 'bad json' }), MIME['.json']); }
    if (p.confirm !== true) return send(res, 400, JSON.stringify({ ok: false, error: '需 confirm:true（已过二次确认）' }), MIME['.json']);
    const target = String(p.target || '');
    if (!['monitor', 'shelf'].includes(target)) return send(res, 400, JSON.stringify({ ok: false, error: 'target 须为 monitor/shelf' }), MIME['.json']);
    // 2026-11-11 一行一删：target=shelf + names=[…] → 只删指定行（加墓碑防复活）；不受运行中限制（墓碑兜底），不做整库备份
    const names = Array.isArray(p.names) ? [...new Set(p.names.map(String).filter(Boolean))] : [];
    if (target === 'shelf' && names.length) {
      const shelf = readShelf();
      const set = new Set(names);
      const kept = shelf.filter(e => !(e && set.has(e.name)));
      const removed = shelf.length - kept.length;
      writeDeleted([...readDeleted(), ...names]);
      if (removed && !writeShelf(kept)) return send(res, 500, JSON.stringify({ ok: false, error: '台账写入失败' }), MIME['.json']);
      return send(res, 200, JSON.stringify({ ok: true, target, removed, left: kept.length }), MIME['.json']);
    }
    if (l5child) return send(res, 409, JSON.stringify({ ok: false, error: 'L5 任务运行中，禁止清空' }), MIME['.json']);
    const lock = lockInfo();
    if (lock.alive && lock.pid !== process.pid) return send(res, 409, JSON.stringify({ ok: false, error: `编排在跑（pid=${lock.pid}），禁止清空` }), MIME['.json']);
    const ts = new Date().toISOString().replace(/[:.]/g, '-');

    if (target === 'monitor') {
      const state = readState();
      if (!state) return send(res, 200, JSON.stringify({ ok: true, target, note: '无批次状态，无需清空' }), MIME['.json']);
      let status = null;
      try { status = deriveStatus(state, readEvents(state.run_id), Date.now(), !!l5child); } catch (e) { return send(res, 500, JSON.stringify({ ok: false, error: '状态解析失败: ' + String(e.message || e) }), MIME['.json']); }
      const delSet = new Set(readDeleted());                        // 2026-11-11 一行一删墓碑：已删行不随批末入册复活
      const results = (status.results || []).filter(r => r && !delSet.has(r.name)).map(r => ({ ...r, mode: state.mode }));   // 2026-11-12 结果仓库来源角标（free/txt）
      const shelf0 = mergeShelf(readShelf(), results);              // 批次成果并入台账 → 结果仓库不清空
      // 项8：本批条目盖画像章（队列 L2 查重判「同画像已成功」用；只补缺不覆盖既有 fold）
      { const fl = l5FoldLabel(state.dir); const nm = new Set(state.books || []); for (const e of shelf0) if (e && nm.has(e.name) && !e.fold) e.fold = fl; }
      // 2026-11-10 项5：失败书一并入册持久（同名已有成功记录则不覆盖成功）
      const failed = (status.books || []).filter(b => b.stage === '失败' && !delSet.has(b.name)).map(b => ({ name: b.name, title: b.title, err: b.err, fail_stage: b.fail_stage, mode: state.mode }));
      const shelf = upsertShelfFails(shelf0, failed);
      if (!writeShelf(shelf)) return send(res, 500, JSON.stringify({ ok: false, error: '台账写入失败' }), MIME['.json']);
      const bak = STATE_PATH.replace(/\.json$/, `-${ts}.json`);
      try { fs.renameSync(STATE_PATH, bak); }
      catch (e) { return send(res, 500, JSON.stringify({ ok: false, error: '批次状态归档失败: ' + String(e.message || e) }), MIME['.json']); }
      return send(res, 200, JSON.stringify({ ok: true, target, archived: path.basename(bak), shelf_count: shelf.length, results_archived: results.length, failed_archived: failed.length }), MIME['.json']);
    }

    // shelf：一键清空台账（覆盖式备份一份 .bak；墓碑一并清=重新开始）
    const shelf = readShelf();
    if (!shelf.length) return send(res, 200, JSON.stringify({ ok: true, target, note: '台账已空' }), MIME['.json']);
    try { fs.copyFileSync(SHELF_PATH, SHELF_PATH.replace(/\.json$/, '.bak.json')); } catch { /* 备份失败不阻断清空 */ }
    writeDeleted([]);
    if (!writeShelf([])) return send(res, 500, JSON.stringify({ ok: false, error: '台账清空失败' }), MIME['.json']);
    return send(res, 200, JSON.stringify({ ok: true, target, cleared: shelf.length, backup: path.basename(SHELF_PATH.replace(/\.json$/, '.bak.json')) }), MIME['.json']);
  });
}

// 执行前磁盘容量预估（2026-11-09 作者令「每次执行前预估，容量不足提醒用户」）
function l5Estimate(url, res) {
  const books = Math.max(0, +(url.searchParams.get('books') || 0));
  const per = Math.max(0, +(url.searchParams.get('per') || 0));
  const dir = (url.searchParams.get('dir') || '').trim() || DL_ROOT;
  try { send(res, 200, JSON.stringify({ ok: true, est: estimateDisk(books, per, dir) }), MIME['.json']); }
  catch (e) { send(res, 500, JSON.stringify({ ok: false, error: String(e.message || e) }), MIME['.json']); }
}

function l5Log(url, res) {
  const state = readState();
  const n = Math.min(1000, Math.max(1, +(url.searchParams.get('tail') || 300)));
  const runId = url.searchParams.get('run') || state?.run_id || '';
  const events = readEvents(runId).slice(-n);
  send(res, 200, JSON.stringify({ ok: true, run_id: runId, events }), MIME['.json']);
}

let l5child = null;
let l5Intent = null;           // 2026-11-11 暂停/停止 win32 根治（丹妮机实锤）：Windows SIGTERM=硬杀、编排信号处理器不执行 → 面板记用户意图，在批末结算兜底落 paused/stopped 语义
let L5_SETTLING = false;      // 2026-11-11 根治「假跑」：批末 800ms 结算窗内 l5child 已空，对账闸须在此窗内让位，防把真在结算的条目误判成假跑
// res=null → 自动接续模式（无 HTTP 流，日志走 console；l5child 照管 → /api/l5/status 正确显示在跑）
function streamL5Spawn(res, script, reqObj, extraEnv = {}) {   // 2026-11-12 两段式：extraEnv 注入子进程 env（gen 段 L5_SUBMIT_ONLY=1）
  if (l5child) { if (res) return send(res, 409, JSON.stringify({ ok: false, error: '已有 L5 任务在跑，请先停止或等待结束' }), MIME['.json']); return false; }
  const lock = lockInfo();
  if (lock.alive && lock.pid !== process.pid) { if (res) return send(res, 409, JSON.stringify({ ok: false, error: `L5 锁被 pid=${lock.pid} 持有` }), MIME['.json']); return false; }
  undelete([...(Array.isArray(reqObj && reqObj.books) ? reqObj.books : []), ...(reqObj && reqObj.book ? [reqObj.book] : [])]);   // 2026-11-11 重跑/重试解除一行一删墓碑（新结果正常入册显示）
  // 2026-11-11 根治「续跑批永不结算」（丹妮机实锤：续跑不走 l5KickNext、队列行不在 running → 批末结算认领不到 → 成果不入册/行滞留）：
  //   本次跑书单的 queued/failed 队列行就地置 running，批末正常结算 done/failed（只对编排主跑手，dry/工具子进程不动队列）
  // 2026-11-12 free 批量：free spawn 不得碰 txt 队列（free 书名无 .txt 后缀，norm 后可能与 txt 队列同名书撞行 → 误置 running）
  if (script === 'tt5-orch.mjs' && !(reqObj && reqObj.mode === 'free')) {
    try {
      const q = readQueue();
      const norm = s => String(s || '').trim().replace(/\.txt$/i, '');
      const books = new Set([...(Array.isArray(reqObj && reqObj.books) ? reqObj.books : []), ...(reqObj && reqObj.book ? [reqObj.book] : [])].map(norm));
      const dir = reqObj && reqObj.dir ? String(reqObj.dir) : '';
      const n = markStatus(q, q.entries.filter(e => (!dir || e.dir === dir) && books.has(norm(e.book)) && (e.status === 'queued' || e.status === 'failed')).map(e => e.id), 'running');
      if (n) writeQueue(q);
    } catch {}
  }
  const reqPath = path.join(PROJECT_ROOT, 'runner', 'tmp', `l5-req-${Date.now()}.json`);
  try { fs.mkdirSync(path.dirname(reqPath), { recursive: true }); fs.writeFileSync(reqPath, JSON.stringify(reqObj)); }
  catch (e) { if (res) return send(res, 500, JSON.stringify({ ok: false, error: String(e.message || e) }), MIME['.json']); return false; }

  let emit;
  if (res) {
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    emit = o => { try { res.write(JSON.stringify(o) + '\n'); } catch {} };
  } else {
    emit = o => { try { console.log(`[l5-queue] ${JSON.stringify(o)}`); } catch {} };   // 项8：自动接续批次的日志
  }
  const child = spawn(NODE_L5, [path.join(PROJECT_ROOT, 'runner', script), '--req', reqPath], { cwd: PROJECT_ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...extraEnv } });
  l5child = child;
  l5Intent = null;   // 2026-11-11 新批生命周期开始 → 清上一批残留的暂停/停止意图，防串读误判停车
  emit({ type: 'start', data: `node ${script} --req ${path.basename(reqPath)}` });
  let tailBuf = '';   // 2026-11-12 free 熔停归因用：留末段输出（spec §4 http400 桶判据），仅内存环形不落盘
  const pump = (buf, type) => buf.toString('utf8').split('\n').forEach(l => {
    if (!l.trim()) return;
    tailBuf = (tailBuf + '\n' + l).slice(-4000);
    try { const o = JSON.parse(l); if (o.type) emit(o); else emit({ type, data: l }); }
    catch { emit({ type, data: l }); }
  });
  child.stdout.on('data', b => pump(b, 'stdout'));
  child.stderr.on('data', b => pump(b, 'stderr'));
  child.on('error', e => { emit({ type: 'error', data: { stage: 'spawn', code: -1, tail: String(e.message || e) } }); l5child = null; if (res) res.end(); });
  child.on('close', code => {
    l5child = null;
    L5_SETTLING = true;                                              // 进入结算窗：对账闸让位（结算完在下方 finally 复位）
    emit({ type: 'exit', data: code });
    emit({ type: 'done', data: { ok: code === 0, exit: code } });
    if (res) res.end();
    // 2026-11-12 RCA F6′：emit 分叉根治——HTTP 触发(res≠null)时子进程 stdout/exit 只写流、不落 panel.log
    //   （free 批 3 本 exit:null、pre 失败在 panel.log 物理 0 痕实证）→ 无条件补一行（配 F6 时间戳可与台账对齐）
    try { console.log(`[l5] child close: ${script} code=${code} req=${path.basename(reqPath)}`); } catch {}
    // 2026-11-12 RCA 根治「批末入册被下一本抢跑」（free 补跑实锤：编排器流结束 ~300ms 即投下一本 → 下一本 state 覆写 →
    //   800ms 后 l5AfterBatch 读到下一本的空 state → 上一本成果/失败静默丢失）。关闭瞬间先快照 state，afterBatch 用快照。
    let stateSnap = null; try { stateSnap = readState(); } catch {}
    try { fs.rmSync(reqPath, { force: true }); } catch {}
    // ── 项8 批末钩子：结算队列条目 + 失败闸 + 自动接续下一群（用户停止/暂停/全停则不接）──
    const intent = l5Intent; l5Intent = null;   // 2026-11-11 win32 兜底：硬杀批的暂停/停止意图由面板落语义（见 l5AfterBatch）
    setTimeout(() => { try { l5AfterBatch({ intent, stateSnap, code, tail: tailBuf }); } catch (e2) { try { console.log('[l5-queue] afterBatch err ' + (e2.message || e2)); } catch {} } finally { L5_SETTLING = false; } }, 800);
  });
  if (res) res.on('close', () => { /* 客户端断开不杀任务：状态由 /api/l5/status 轮询兜底 */ });
  return true;
}

// ═══ 项8 队列（P2，作者拍板四点 2026-11-10）═══
const l5FoldLabel = dir => { const b = path.basename(String(dir || '').replace(/[\\/]+$/, '')); const f = parseFolder(b); return f ? f.name : ''; };

// ══════════ 2026-11-12 free 批量书单队列（spec docs/superpowers/specs/2026-11-12-L5-free批量书单队列-design.md）══════════

// 批末成果入册 helper（txt/free 共用；逻辑=原 l5AfterBatch 内联段原样搬出）
function l5ShelfMerge(state, st, rows) {
  try {
    const delSet = new Set(readDeleted());   // 2026-11-11 一行一删墓碑：已删行不随批末入册复活
    if (st) writeShelf(upsertShelfFails(mergeShelf(readShelf(), (st.results || []).filter(r => r && !delSet.has(r.name)).map(r => ({ ...r, mode: state.mode }))), rows.filter(r => r && r.stage === '失败' && !delSet.has(r.name)).map(r => ({ ...r, mode: state.mode }))));   // 2026-11-12 来源角标
  } catch {}
}

// 批末空闲关口 helper（txt/free 共用）：批真正结束（child 关 + 外部锁放 + **两队列全空**）才关 L5 双口
//   2026-11-12 补查 free 队列：free 排队中关口杀口 = RCA F1 同族（下一本 pre 后 ECONNREFUSED 连环 exit2）
function l5PortsCloseIfIdle(state) {
  const busyQ = q => (q.entries || []).some(e => e.status === 'queued' || e.status === 'running' || e.status === 'submitted');   // 两段式：submitted 也算活（防提交完关口杀口、收尾段又拉起）
  const lkGuard = lockInfo();
  const busyGuard = !!l5child || (lkGuard.alive && lkGuard.pid !== process.pid);
  if (process.env.L5_KEEP_PORTS === '1' || busyGuard || busyQ(readQueue()) || busyQ(readFreeQueue())) return;
  const ports = [...new Set([+(process.env.CL_TTCLIP_PORT || 9231), (state && +state.port) || 9225])];
  setImmediate(async () => {
    try {
      const ctl = await import('../chrome-ctl.mjs');
      for (const p of ports) {
        if (l5child) break;   // F1 贴身复核①：下一本书已 spawn → 不杀（亚秒残余竞态记录在案）
        const lkIn = lockInfo();
        if (lkIn.alive && lkIn.pid !== process.pid) break;   // F1 贴身复核②：外部编排持锁 → 不杀
        if (busyQ(readQueue()) || busyQ(readFreeQueue())) break;   // F1 贴身复核③：任一队列有活 → 不杀
        const r = await ctl.killPort(p);
        try { console.log(`[l5] 批末空闲关口 ${p} → ${r.status}`); } catch {}
      }
    } catch (e) { try { console.log('[l5] 批末关口失败(不阻断): ' + (e.message || e)); } catch {} }
  });
}

// free 进度回写：runner/tmp/l5-free-progress.json → 既有 GET /api/l5/free/progress → 面板 freeProg 进度条
//   分母=当前参数签名段（spec §3）；字段沿用 free-orch 口径 {total,done,ok,fail,remaining,current}
function l5FreeWriteProgress(fq, sig, current) {
  try {
    const seg = (fq.entries || []).filter(e => !sig || e.sig === sig);
    const ok = seg.filter(e => e.status === 'done').length;
    const fail = seg.filter(e => e.status === 'failed').length;
    const sub = seg.filter(e => e.status === 'submitted').length;   // 两段式：已提交待收尾
    // remaining=queued+submitted（提交段期间进度条走字不卡 0/N，spec §3.3）；分母只统计本签名段（spec §3.3）
    const obj = { batch: 'panel-free', total: seg.length, done: ok + fail, ok, fail, submitted: sub, remaining: seg.filter(e => e.status === 'queued' || e.status === 'submitted').length, current: current || '', updatedAt: new Date().toISOString() };
    const pp = path.join(PROJECT_ROOT, 'runner', 'tmp', 'l5-free-progress.json');
    fs.mkdirSync(path.dirname(pp), { recursive: true });
    fs.writeFileSync(pp, JSON.stringify(obj));
  } catch {}
}

// 接续总闸：**先 txt 后 free**（free 不抢主链路；两队列各自 gate/停车语义自拦）
function l5KickAny() {
  try { if (l5KickNext()) return true; } catch {}
  try { return !!l5FreeKickNext(); } catch { return false; }
}

// free 驱动（两段式，spec 2026-11-12-L5-free两段式提交提速 §3.3）：**有 queued 先提交，queued 空了再收尾**
//   gen 段：stages={gen,¬dl,¬up} 硬编码（段级覆盖快照）+ L5_SUBMIT_ONLY=1 → 提交即退，渲染交云端并行
//   fin 段：写回 gen 段 state 快照 → stages={¬gen,dl,up} → resume+already 跳过重提 → 轮询/下载/上传
//   同刻恒 1 本 spawn（单锁纪律不变）
function l5FreeKickNext() {
  try {
    if (fs.existsSync(PAUSE_FLAG)) return false;
    if (l5child || L5_SETTLING) return false;
    const lock = lockInfo();
    if (lock.alive && lock.pid !== process.pid) return false;
    const fq = readFreeQueue();
    if (fq.gate.paused) return false;
    const u = nextFreeUnit(fq);   // queued 优先；空了取最老 submitted（selector 双段，spec §3.2 点名坑已堵）
    if (!u) return false;
    const book = u.book;
    const { errs, v } = freeNormalize({ ...(u.params || {}), book });   // 快照兜底复核（入队已校验，防脏快照直跑）
    if (errs.length) { markFree(fq, [u.id], 'failed', { err: '入队参数非法: ' + errs.join('/') }); writeFreeQueue(fq); return false; }
    let stages, extraEnv = {};
    if (u.phase === 'gen') {
      stages = { gen: true, dl: false, up: false };   // 段级硬编码（恒全链语义；入队快照 stages 被覆盖，spec §3.3）
      extraEnv = { L5_SUBMIT_ONLY: '1' };
    } else {
      // fin 段：写回 gen 段 state 快照（resume 依赖 run_id/books/halves/submit phase）
      if (!u.snap) { markFree(fq, [u.id], 'failed', { err: '缺 state 快照（gen 段未正常落盘）→ 无法收尾，请重试失败项（将重新提交）' }); writeFreeQueue(fq); return false; }
      try { fs.writeFileSync(STATE_PATH, u.snap); } catch (e) { markFree(fq, [u.id], 'failed', { err: 'state 快照写回失败: ' + String(e.message || e) }); writeFreeQueue(fq); return false; }
      stages = { gen: false, dl: true, up: true };
    }
    const reqObj = { mode: 'free', date: v.date, name: v.name, platform: v.platform, book, music: v.music, image: v.image, deco: v.deco, scro: v.scro, port: clPort((u.params || {}).port), special: v.special, group: v.group, stages, ...(v.bookId ? { bookId: v.bookId } : {}) };
    if (!streamL5Spawn(null, 'tt5-orch.mjs', reqObj, extraEnv)) return false;
    markFree(fq, [u.id], 'running', { phase: u.phase });
    writeFreeQueue(fq);
    l5FreeWriteProgress(fq, u.sig, book);
    try { console.log(u.phase === 'gen'
      ? `[l5-freeq] 提交《${book}》（gen 段·提交即退） · 待提交/收尾 ${fq.entries.filter(e => e.status === 'queued' || e.status === 'submitted').length} · platform=${v.platform}`
      : `[l5-freeq] 收尾《${book}》（fin 段·轮询下载上传） · 剩余 ${fq.entries.filter(e => e.status === 'queued' || e.status === 'submitted').length} · platform=${v.platform}`); } catch {}
    return true;
  } catch (e) { try { console.error('[l5-freeq] kick 失败: ' + String((e && e.message) || e)); } catch {} return false; }
}

// free 对账：无主 running（panel 重启/子进程句柄丢失）→ 按段退队断点续跑；返回退队条数
// 两段式（spec §3.3 死锁根治）：退队数 n=0 但队列有活（如全部 submitted 待收尾）也必须调度 kick，
//   否则重启后收尾段永不启动（fqHas 判定已在 l5TryKickAfterReconcile 统一走 freeHasWork）
function l5FreeReconcile() {
  if (l5child || L5_SETTLING) return 0;
  const lock = lockInfo();
  if (lock.alive && lock.pid !== process.pid) return 0;
  const fq = readFreeQueue();
  const n = reconcileFreeQueue(fq, {});
  if (n) {
    writeFreeQueue(fq);
    try { console.warn(`[l5-freeq] 对账：${n} 条无主 running 退队（gen→重提 / fin→回submitted续收尾）`); } catch {}
  }
  if (n || freeHasWork(fq)) setTimeout(() => { try { l5TryKickAfterReconcile(); } catch {} }, 1200);   // 退队即调度（否则等下一个 60s 轮）；停车/全停态由该函数自拦
  return n;
}

// free 批末结算（两段式，spec §3.3）：**按 entry.phase 分流** ——
//   gen 段 exit0 → submitted + 存 state 快照（不入册/不计成功/不清熔停，书还没跑完）
//   fin 段 exit0 → done + 入册 + 清熔停（现行为）；任一段 exit≠0 → failed + 熔停三分桶（现行为）
//   停车：gen 段退 queued（重提由 tt-free1 reused 兜底）、fin 段退 submitted（保 snap 重新收尾）
function l5FreeAfterBatch({ intent, stateSnap, code, tail } = {}) {
  const state = stateSnap;
  const intentPaused = intent === 'pause' || (state && state.phase === 'paused') || fs.existsSync(PAUSE_FLAG);
  const stopped = intent === 'stop' || !!(state && state.error && state.error.stage === 'stopped');
  const fq = readFreeQueue();
  const running = fq.entries.filter(e => e.status === 'running');
  const genOnlyRun = running.length > 0 && running.every(e => e.phase === 'gen');   // ⚠️ 必须在结算前捕获：markFree/markSubmitted 会删 phase
  let changed = false;
  if (intentPaused || stopped) {
    // 用户停车分段退队（两段式）：gen→queued（清 snap 重提）、fin→submitted（保 snap 再收尾）
    for (const e of running) { markFree(fq, [e.id], e.phase === 'fin' ? 'submitted' : 'queued'); changed = true; }
    // 2026-11-12 T3 实测根治：free 分支原不写停车状态 → 60s 对账轮 l5TryKickAfterReconcile 认不出停车 →
    //   停止后 ~1 分钟队列被自动接续（违反「用户停车=不接续」）。补写与 txt win32 writeback 同形的状态语义。
    try {
      if (state) {
        if (intentPaused && state.phase !== 'paused') { state.phase = 'paused'; state.error = null; state.ended_at = new Date().toISOString(); writeState(state); }
        else if (stopped && !(state.error && state.error.stage === 'stopped')) { state.phase = 'failed'; state.error = { stage: 'stopped', code: 143, tail: '面板停止（用户点击停止）', at: new Date().toISOString() }; state.ended_at = new Date().toISOString(); writeState(state); }
      }
    } catch {}
  } else if (running.length) {
    const ent = running[0];
    const now = new Date().toISOString();
    const isGen = ent.phase === 'gen';
    if (+code === 0) {
      if (isGen) {
        // gen 段成功：转 submitted + snap（state 快照=close 瞬间真值，fin 段 spawn 前写回供 resume）
        markSubmitted(fq, ent.id, state ? JSON.stringify(state) : null);
        try { console.log(`[l5-freeq] submitted《${ent.book}》（gen 段提交成功，待收尾）`); } catch {}
      } else {
        markFree(fq, [ent.id], 'done', { done_at: now });
        freeGateClear(fq);   // 成功断链：三分桶清零
        try { console.log(`[l5-freeq] done《${ent.book}》`); } catch {}
      }
    } else {
      const tailLine = String(tail || '').split('\n').filter(Boolean).slice(-3).join(' | ').slice(-300);
      markFree(fq, [ent.id], 'failed', { exit: code == null ? null : +code, err: `exit${code}: ${tailLine}`, done_at: now });
      // 2026-11-14 作者令②：硬根因码 exit3/7/-1 不再「立即全停」→ 计入分桶（同类连挂 3 本才熔停）＝纳入自动解除、放宽熔断
      const hardReason = { 3: 'exit3', 7: 'exit7', '-1': 'exitm1' }[+code];
      if (hardReason) freeGateOn(fq, hardReason);
      else { const r = freeFailReason(code, tail); if (r) freeGateOn(fq, r); }
      try { console.log(`[l5-freeq] fail《${ent.book}》(${isGen ? 'gen' : 'fin'} 段) exit=${code} buckets=${JSON.stringify(fq.gate.buckets)}${fq.gate.paused ? ' PAUSED:' + fq.gate.note : ''}`); } catch {}
    }
    changed = true;
  }
  if (changed) writeFreeQueue(fq);
  try { l5FreeWriteProgress(fq, running[0] ? running[0].sig : null, ''); } catch {}
  // 成果入册：仅 fin 段批（gen 段 state 停在 submit 无结果可入；两段式 spec §3.3）；停车退队批照旧入册（已回查的书不该丢）
  const shouldMerge = !genOnlyRun;
  if (shouldMerge) try {
    if (state) {
      const st = deriveStatus(state, readEvents(state.run_id), Date.now(), false);
      const rows = (st && (st.books || st.results)) || [];
      if (st) l5ShelfMerge(state, st, rows);
    }
  } catch {}
  l5PortsCloseIfIdle(state);
  if (!intentPaused && !stopped) setTimeout(() => { try { l5KickAny(); } catch {} }, 1700);   // 先 txt 后 free
}

// ── free 批量入队端点（整单校验一次报全，任一非法 0 条入队；spec §6）──
function handleL5FreeEnqueue(req, res) {
  let raw = '';
  req.on('data', c => { raw += c; if (raw.length > 1e6) req.destroy(); });
  req.on('end', () => {
    let p; try { p = JSON.parse(raw || '{}'); } catch { return send(res, 400, JSON.stringify({ ok: false, error: 'bad json' }), MIME['.json']); }
    const books = (Array.isArray(p.books) ? p.books : []).map(s => String(s || '').trim()).filter(Boolean);
    const { errs, v } = freeNormalize(p, { needBook: false });
    if (!books.length) errs.push('书单为空');
    if (books.length > 500) errs.push('书单超过 500 本');
    for (const b of books) if (b.length > 60) errs.push(`书名超 60 字: ${b.slice(0, 16)}…`);
    if (v.stages.gen !== true) errs.push('批量两段式必须勾选「生成」阶段（第一段需提交；下载/上传由收尾段自动接管）');   // 两段式 spec §3.3 段级恒全链
    if (errs.length) return send(res, 400, JSON.stringify({ ok: false, error: errs.join('；') }), MIME['.json']);
    const params = { date: v.date, name: v.name, platform: v.platform, music: v.music, image: v.image, deco: v.deco, scro: v.scro, special: v.special, group: v.group, stages: v.stages, port: String(p.port || ''), ...(v.bookId ? { bookId: v.bookId } : {}) };
    const fq = readFreeQueue();
    const results = books.map(book => enqueueFree(fq, { book, params }));   // 同参同书在队=dup；历史 done=skip
    writeFreeQueue(fq);
    send(res, 200, JSON.stringify({ ok: true, results, summary: summarizeFree(fq) }));
    if (!l5child) setTimeout(() => { try { l5KickAny(); } catch {} }, 600);   // 空闲入队 → 立即开跑（先 txt 后 free）
  });
}

// free 队列状态（徽标数据源；/api/l5/queue 是 txt 的，禁复用）
function l5FreeQueueStatus(res) {
  try { l5FreeReconcile(); } catch {}
  send(res, 200, JSON.stringify({ ok: true, ...summarizeFree(readFreeQueue()) }), MIME['.json']);
}

// free 队列控制：resume=解除全停 / retryFailed=失败项重回队+清熔停计数 / drop=删排队行 / kick=手动接续一次
function handleL5FreeQueueCtl(req, res) {
  let raw = '';
  req.on('data', c => { raw += c; if (raw.length > 1e6) req.destroy(); });
  req.on('end', () => {
    let p; try { p = JSON.parse(raw || '{}'); } catch { p = {}; }
    const action = String(p.action || '');
    if (!['resume', 'retryFailed', 'kick', 'drop'].includes(action)) return send(res, 400, JSON.stringify({ ok: false, error: 'action 须 resume/retryFailed/kick/drop' }), MIME['.json']);
    const fq = readFreeQueue();
    let note = '';
    if (action === 'resume') { freeGateResume(fq); note = '已解除全停（free 熔停计数清零）'; }
    else if (action === 'retryFailed') {
      let n = 0, nFin = 0;
      // 两段式（spec §3.2）：failed 带 snap（fin 段败）→ 直接回 submitted 收尾不重提；无 snap（gen 段败）→ 回 queued 重提
      for (const e of fq.entries) if (e.status === 'failed') {
        if (e.snap) { e.status = 'submitted'; nFin++; } else { e.status = 'queued'; n++; }
        delete e.err; delete e.done_at; delete e.exit; delete e.phase;
      }
      freeGateClear(fq);
      note = `失败项重回队列：重提 ${n} 条 · 直接收尾 ${nFin} 条（熔停计数清零）`;   // 手动重试=清计数，防解除后立刻二次熔停（spec §4）
    } else if (action === 'drop') {
      const ids = Array.isArray(p.ids) ? p.ids.map(String) : [];
      const before = fq.entries.length;
      fq.entries = fq.entries.filter(e => !(ids.includes(e.id) && e.status === 'queued'));
      note = `已移除排队条目 ${before - fq.entries.length} 条（仅排队中可删）`;
    }
    if (action !== 'drop') { try { fs.rmSync(PAUSE_FLAG, { force: true }); } catch {} }   // 继续类操作=解除暂停停车（与 txt ctl 同义）
    writeFreeQueue(fq);
    const kicked = !!l5KickAny();
    send(res, 200, JSON.stringify({ ok: true, action, note, kicked, summary: summarizeFree(fq) }), MIME['.json']);
  });
}

// 批末：结算 running 条目 → 台账盖画像章 → 失败闸 → 允许则自动接续
function l5AfterBatch(opt = {}) {
  // 2026-11-12 竞态根治：优先用 close 瞬间快照的 state（防 800ms 窗内被下一本覆写）；无快照（老路径）回落实时读
  const state = (opt && opt.stateSnap) || readState();
  // 2026-11-12 free 批量（spec docs/superpowers/specs/2026-11-12-L5-free批量书单队列-design.md）：
  //   free 批走独立结算分支（一本一 spawn → 退出码判 done/failed、熔停三分桶、free 队列接续）；成果入册/关口/接续共用下方 helper
  if (state && state.mode === 'free') { l5FreeAfterBatch({ ...opt, stateSnap: state }); return; }
  const q = readQueue();
  // 2026-11-11 暂停/停止 win32 根治（丹妮机实锤：按「暂停」→ 硬杀后 phase=paused 落不下 → 批末误判普通结束 → 自动接续继续跑书）：
  //   面板按意图/标记兜底判定「用户停车」，停车=不计数、不接续；暂停批剩余 running 退排队（绿态断点续跑）
  const intent = opt.intent || null;
  const paused = intent === 'pause' || (state && state.phase === 'paused') || fs.existsSync(PAUSE_FLAG);
  const stopped = intent === 'stop' || !!(state && state.error && state.error.stage === 'stopped');
  let changed = false, rows = [], st = null;
  if (state) {
    try { st = deriveStatus(state, readEvents(state.run_id), Date.now(), false); rows = st.books || st.results || []; } catch {}
    const s = settleRunning(q, state.dir, rows, { failUnmatched: !paused });   // 2026-11-11 假跑根治②：匹配不到行的 running 条目判失败，不再静默永卡（暂停批例外=退排队）
    if (s.done || s.failed) changed = true;
    if (paused) {
      const ids = q.entries.filter(e => e.status === 'running' && e.dir === state.dir).map(e => e.id);
      if (ids.length) { markStatus(q, ids, 'queued'); changed = true; }
    }
    // win32 兜底：编排被硬杀没机会落的状态语义，由面板补写（与 tt5-orch SIGTERM 处理器同形）
    try {
      if (paused && state.phase !== 'paused') { state.phase = 'paused'; state.error = null; state.ended_at = new Date().toISOString(); writeState(state); }
      else if (stopped && !(state.error && state.error.stage === 'stopped')) { state.phase = 'failed'; state.error = { stage: 'stopped', code: 143, tail: '面板停止（用户点击停止）', at: new Date().toISOString() }; state.ended_at = new Date().toISOString(); writeState(state); }
    } catch {}
    // 2026-11-11 根治「批次成果不入册」（雨洁机实锤：队列自动接续 1.7s 后开下一批、「运行监控清空」永远没机会点
    // → 成功书从结果仓库消失）：批末即把成果并入台账（对齐 l6-orch 批末入册＋「清空」语义；mergeShelf 按名去重幂等；
    //   停止/暂停批同样入册——已回查入库的书不该丢）；失败书一并入册（upsertShelfFails 同名成功不覆盖）
    // 2026-11-12 抽成 helper 供 free 分支共用（逻辑逐字节不变）
    l5ShelfMerge(state, st, rows);
    // 台账盖画像章（L2 跨画像判定用；只补缺不覆盖）
    try {
      const names = new Set(state.books || []);
      const shelf = readShelf(); let sc = false;
      for (const e of shelf) if (e && names.has(e.name) && !e.fold) { e.fold = l5FoldLabel(state.dir); sc = true; }
      if (sc) writeShelf(shelf);
    } catch {}
    const err = state.error, phase = state.phase;
    const failedRows = rows.filter(r => r && r.stage === '失败');
    if (paused || stopped) {
      // 作者主动停止/暂停 → 不计数、不自动接续（队列保留）
    } else if (phase === 'failed' && err) {
      const hard = HARD_PAUSE_CODES.has(+err.code) || /换票后仍失效|锁被|已有运行中的/.test(String(err.tail || ''));
      const n = Math.max(1, failedRows.length);
      // 2026-11-11 修 key 误导（xdn 实锤：硬根因 keepalive:3 却报 book:download）：硬根因 key 恒取错误段，便于排障对号
      const key = (!hard && failedRows.length)
        ? `book:${[...new Set(failedRows.map(r => r.fail_stage || 'unknown'))].sort().join('/')}`
        : `${err.stage || 'err'}:${err.code}`;
      gateOnFailure(q, key, n, hard); changed = true;
    } else if (phase === 'done') {
      if (failedRows.length) gateOnFailure(q, `book:${[...new Set(failedRows.map(r => r.fail_stage || 'unknown'))].sort().join('/')}`, failedRows.length, false);
      else gateReset(q);                       // 全成断链
      changed = true;
    }
  }
  if (changed) writeQueue(q);
  // 2026-11-11 作者令「9225 创量口 / 9231 ttclip 口 成功即关」：批末收尾且队列无排队/在跑 → 关 L5 双口释放 Chrome
  //   （下批 tt5-pre 准备段自动拉起；创量会话随实例销毁 → 换票自愈已验）。连续批不关（队列还有活儿=免反复拉起）；
  //   L5_KEEP_PORTS=1 逃生保活；关前再核一次队列防「刚进新活儿」竞态。
  // 2026-11-12 RCA F1 根治（freebatch-20261112-0311-e22d 实锤）：free 单本提交不入队 → 队列恒空 → guard 恒放行 →
  //   每本结束 0.8s 后必杀 9231+9225，下一本 pre 通过后 T+2s ECONNREFUSED 连环 exit2（xyj/wyh 1.5h 白烧 140 本）。
  //   现增查「在跑批」：l5child 活 或 外部锁 pid 活 → 不杀（批真正结束=child 关+锁放+队列空 才照旧成功即关）。
  // 2026-11-12 抽成 helper 供 free 分支共用，并补查 **free 队列**（free 排队中关口杀口 = F1 同族事故）。
  l5PortsCloseIfIdle(state);
  // 2026-11-11 停车根治：用户暂停/停止/全停/暂停标记未清（未点「继续」）一律不接续
  // 2026-11-12 free 批量：接续改 l5KickAny（先 txt 后 free；txt 自身 gate.paused 由 l5KickNext 内部拦，free 独立闸不被 txt 拖死）
  if (!paused && !stopped && !fs.existsSync(PAUSE_FLAG)) setTimeout(() => { try { l5KickAny(); } catch {} }, 1700);
}

// 取下一群自动开跑（FIFO；全停/在跑/锁占用 → 不动）
function l5KickNext() {
  if (fs.existsSync(PAUSE_FLAG)) return false;   // 2026-11-11 停车根治：暂停标记在=停在原地，直到「继续」清标记
  if (l5child) return false;
  const lock = lockInfo();
  if (lock.alive && lock.pid !== process.pid) return false;
  const q = readQueue();
  if (q.gate.paused) return false;
  let g = nextGroup(q), hops = 0;
  while (g && !L5_DIR_OK(g.dir) && hops++ < 5) { markStatus(q, g.ids, 'failed', { err: `目录不存在: ${g.dir}` }); writeQueue(q); g = nextGroup(q); }
  if (!g) return false;
  const p = g.params || {};
  const stg = (p.stages && typeof p.stages === 'object' && !Array.isArray(p.stages)) ? p.stages : {};
  const stages = { gen: stg.gen !== false, dl: stg.dl !== false, up: stg.up !== false };
  if (stages.up) stages.dl = true;
  const reqObj = {
    date: String(p.date || ''), dir: g.dir, deco: Number(p.deco), scro: Number(p.scro),
    port: clPort(p.port), prefix: String(p.prefix || ''), special: String(p.special || ''), group: String(p.group || ''),
    books: g.books, suffix: false, stages,
  };
  const errs = [];
  if (!/^\d{1,2}\.\d{1,2}$|^\d{4}-\d{1,2}-\d{1,2}$/.test(reqObj.date)) errs.push('日期格式');
  if (!Number.isInteger(reqObj.deco) || reqObj.deco < 0 || reqObj.deco > 10) errs.push('解压个数 0-10');
  if (!Number.isInteger(reqObj.scro) || reqObj.scro < 0 || reqObj.scro > 10) errs.push('滚屏个数 0-10');
  if (!reqObj.prefix || !/^[\w一-龥-]{1,30}$/.test(reqObj.prefix)) errs.push('前缀非法');
  if (!reqObj.books.length) errs.push('书单为空');
  if (errs.length) { markStatus(q, g.ids, 'failed', { err: '入队参数非法: ' + errs.join('/') }); writeQueue(q); return false; }
  if (!streamL5Spawn(null, 'tt5-orch.mjs', reqObj)) return false;
  markStatus(q, g.ids, 'running'); writeQueue(q);
  try { console.log(`[l5-queue] 自动接续开跑：${g.books.length} 本 · 画像=${g.fold || '根目录'} · date=${reqObj.date}`); } catch {}
  return true;
}

// 2026-11-11 根治「假跑」①：running 条目但本进程无在跑子进程、锁也不活 → 该批早已结束/进程丢失/panel 重启，
// 永远不会再有结算（丹妮机实锤：条目 11-10 19:59 标 running，批末 21:10 已写失败闸但条目漏结算，卡 25h+ 显示在跑）。
// 判失败不自动补跑（红线：禁 resume 自动补跑），作者可重新入队；对账只在「确认无人在跑」时执行。
function l5ReconcileOrphans() {
  if (l5child || L5_SETTLING) return false;
  const lock = lockInfo();
  if (lock.alive && lock.pid !== process.pid) return false;                  // 别的进程持锁在跑 = 真跑，让位
  const q = readQueue();
  let orphans = q.entries.filter(e => e.status === 'running');
  if (!orphans.length) { l5TryKickAfterReconcile(); return false; }   // 2026-11-11 空闲自愈：无 running 但有排队 → 放行接续（停车态仍拦）
  // 2026-11-11 根治「panel 重启后成功批被假跑误杀 + 成果不入册」（丹妮机实锤 15:12：在途批跑完无人结算 → 下次对账判死）：
  //   对账先按 state 结果行认领——真跑完但漏结算的书正常 done+入册；剩余 running 才按假跑判死（暂停态退排队断点续跑）
  const state = readState();
  let rows = [], st = null;
  if (state) { try { st = deriveStatus(state, readEvents(state.run_id), Date.now(), false); rows = st.books || st.results || []; } catch {} }
  const paused = fs.existsSync(PAUSE_FLAG) || !!(state && state.phase === 'paused');
  if (state) {
    const s = settleRunning(q, state.dir, rows, { failUnmatched: false });
    if (s.done || s.failed) {
      try {
        const delSet = new Set(readDeleted());
        if (st) writeShelf(upsertShelfFails(mergeShelf(readShelf(), (st.results || []).filter(r => r && !delSet.has(r.name)).map(r => ({ ...r, mode: state.mode }))), (rows || []).filter(r => r && r.stage === '失败' && !delSet.has(r.name)).map(r => ({ ...r, mode: state.mode }))));   // 2026-11-12 来源角标
      } catch {}
      writeQueue(q);
    }
    orphans = q.entries.filter(e => e.status === 'running');
  }
  if (!orphans.length) { l5TryKickAfterReconcile(); return true; }
  if (paused) {
    markStatus(q, orphans.map(e => e.id), 'queued');
    writeQueue(q);
    try { console.warn(`[l5-queue] 对账：暂停态 ${orphans.length} 条 running 退回排队（断点续跑）`); } catch {}
  } else {
    // 2026-11-11 修（丹妮机实锤：面板 15:06-17:11 被反复重启 12+ 次，每次对账把在跑书整批「假跑判死」——12/8/4/11 条连环误杀，
    //   书实际在孤儿批里照跑甚至已跑成；判死后「失败书禁重复入队」闸又挡重跑 → 用户观感「失败一本 → 全都不跑了」）：
    //   假跑不再判失败，统一退排队断点续跑（L5 全链幂等：提交同名跳过/上传秒传/下载跳过已有），由 l5TryKickAfterReconcile 自动接续；
    //   真跑完的书已被上方 settleRunning 认领入册，退排队的续跑一轮即补齐。作者可随时「停止/暂停」拦停。
    markStatus(q, orphans.map(e => e.id), 'queued');
    writeQueue(q);
    try { console.warn(`[l5-queue] 对账假跑 ${orphans.length} 条退回排队（断点续跑）: ${orphans.map(e => e.book).join('、')}`); } catch {}
  }
  l5TryKickAfterReconcile();
  return true;
}

// 2026-11-11 对账收尾后放行自动接续（用户暂停/停止/全停=仍停车；空闲自愈=无在跑且有排队也接续）
let l5KickPending = false;
function l5TryKickAfterReconcile() {
  try {
    if (l5KickPending) return;
    if (fs.existsSync(PAUSE_FLAG)) return;
    const st = readState();
    if (st && st.phase === 'paused') return;
    if (st && st.error && st.error.stage === 'stopped') return;
    const q = readQueue();
    const fqHas = freeHasWork(readFreeQueue());   // 两段式：queued|running|submitted 全算有活（只判 queued = 全部 submitted 后重启死锁，spec §3.3 ⛔）
    if (q.gate.paused && !fqHas) return;   // txt 全停只拦 txt（free 独立闸，2026-11-12 spec §3）
    if (!q.entries.some(e => e.status === 'queued') && !fqHas) return;
    l5KickPending = true;
    setTimeout(() => { l5KickPending = false; try { l5KickAny(); } catch {} }, 1200);   // 2026-11-12 先 txt 后 free
  } catch {}
}

function l5QueueStatus(res) { l5ReconcileOrphans(); send(res, 200, JSON.stringify({ ok: true, ...summarize(readQueue()) }), MIME['.json']); }

// ── 项8 公共判定（单本入队 / 一键全画像入队 共用，禁写两份=双口径）──
function l5PmErrors(pm, { needBooks = true } = {}) {
  const errs = [];
  if (needBooks) { /* books 长度由调用方各自校验 */ }
  if (!/^\d{1,2}\.\d{1,2}$|^\d{4}-\d{1,2}-\d{1,2}$/.test(String(pm.date || ''))) errs.push('日期格式非法（入队快照）');
  if (!Number.isInteger(+pm.deco) || +pm.deco < 0 || +pm.deco > 10) errs.push('解压个数须 0-10（入队快照）');
  if (!Number.isInteger(+pm.scro) || +pm.scro < 0 || +pm.scro > 10) errs.push('滚屏个数须 0-10（入队快照）');
  if (!String(pm.prefix || '') || !/^[\w一-龥-]{1,30}$/.test(String(pm.prefix || ''))) errs.push('前缀非法（入队快照）');
  // 2026-11-11 根治「前缀命名空间污染」：客户机前缀必须以客户名开头（丹妮实锤「子龙-20261109-」旧快照入队 → 平台任务名脏）
  { const cust = (MACH.machine && MACH.machine.customer) || ''; if (cust && String(pm.prefix || '') && !String(pm.prefix).startsWith(cust)) errs.push(`前缀须以「${cust}-」开头（客户机禁用其它命名空间）`); }
  if (String(pm.special || '').length > 40 || String(pm.group || '').length > 40) errs.push('上传路径层级名超 40 字');
  return errs;
}
function l5PmOf(pm0) {
  const pm = (pm0 && typeof pm0 === 'object') ? pm0 : {};
  return { date: String(pm.date), deco: +pm.deco, scro: +pm.scro, port: clPort(pm.port), prefix: String(pm.prefix || ''), special: String(pm.special || ''), group: String(pm.group || ''), stages: pm.stages && typeof pm.stages === 'object' ? pm.stages : { gen: true, dl: true, up: true } };
}
// 三层查重 + 文件存在性；返回 null=可入队（调用方 enqueue）
function l5BookVerdict({ book, dir, fold, params, shelf, runningBooks, q }) {
  if (runningBooks && runningBooks.has(book)) return { book, result: 'running', note: '正在本批运行，无需追加' };
  const s = (shelf || []).find(x => x && x.name === book);
  if (s && s.status !== 'fail') {
    if (!s.fold) return { book, result: 'done', note: '台账已成功（历史条目无画像标记）→ 默认跳过' };
    if (s.fold === fold) return { book, result: 'done', note: '台账同画像已成功 → 默认跳过' };
    // 跨画像 → 放行（同书不同画像=不同素材变体）
  }
  const h = (q.entries || []).find(e => e.dir === dir && e.book === book && e.status === 'done' && (e.params || {}).date === params.date);
  if (h) return { book, result: 'done', note: '队列历史同画像同日期已成功 → 默认跳过' };
  try { if (!fs.existsSync(path.join(dir, book))) return { book, result: 'no-file', note: `目录无此 txt（可先「爆文找书」转码）: ${book}` }; }
  catch { return { book, result: 'no-file', note: `目录不可读: ${book}` }; }
  return null;
}
const l5RunningBooksOf = (dir, state) => (l5child && state && state.dir === dir) ? new Set(state.books || []) : new Set();

// 追加入队（作者拍板①：运行中只放书单+画像，其余参数由前端随表单快照带入存档）
function handleL5Enqueue(req, res) {
  let raw = '';
  req.on('data', c => { raw += c; if (raw.length > 1e6) req.destroy(); });
  req.on('end', () => {
    let p; try { p = JSON.parse(raw || '{}'); } catch { return send(res, 400, JSON.stringify({ ok: false, error: 'bad json' }), MIME['.json']); }
    const books = [...new Set((Array.isArray(p.books) ? p.books : []).map(normBook).filter(Boolean))];
    const dir = p.fold ? path.resolve(String(p.fold)) : DEFAULT_DIR;
    const params = l5PmOf(p.params);
    const errs = l5PmErrors(params);
    if (!books.length) errs.push('书单为空');
    if (books.length > 500) errs.push('书单超过 500 本');
    if (!L5_DIR_OK(dir)) errs.push(`txt 目录不存在: ${dir}`);
    if (errs.length) return send(res, 400, JSON.stringify({ ok: false, error: errs.join('；') }), MIME['.json']);

    const fold = l5FoldLabel(dir);
    const shelf = readShelf();
    const state = readState();
    const runningBooks = l5RunningBooksOf(dir, state);
    const q = readQueue();
    const results = books.map(book => {
      const v = l5BookVerdict({ book, dir, fold, params, shelf, runningBooks, q });
      return v || enqueue(q, { book, dir, fold, params });
    });
    writeQueue(q);
    send(res, 200, JSON.stringify({ ok: true, results, summary: summarize(q) }), MIME['.json']);
    if (!l5child) setTimeout(() => { try { l5KickAny(); } catch {} }, 600);   // 空闲入队 → 立即开跑（作者拍板④；2026-11-12 先 txt 后 free）
  });
}

// 一键全画像入队（2026-11-10 作者问「一键上6个文件夹自动匹配里面的txt自动识别画像」→ 支持）：
// 扫 root（缺省 text 根）下全部**画像子目录**（parseFolder 命中）→ 逐目录取 .txt → 复用同一套三层查重入队。
// dry=true 只扫描出报表，不写队列不接续（零副作用冒烟位）。
function handleL5EnqueueAll(req, res) {
  let raw = '';
  req.on('data', c => { raw += c; if (raw.length > 1e6) req.destroy(); });
  req.on('end', () => {
    let p; try { p = JSON.parse(raw || '{}'); } catch { return send(res, 400, JSON.stringify({ ok: false, error: 'bad json' }), MIME['.json']); }
    const params = l5PmOf(p.params);
    const errs = l5PmErrors(params);
    const root = p.root ? path.resolve(String(p.root)) : DEFAULT_DIR;
    if (!L5_DIR_OK(root)) errs.push(`目录不存在: ${root}`);
    if (errs.length) return send(res, 400, JSON.stringify({ ok: false, error: errs.join('；') }), MIME['.json']);
    const dry = p.dry === true;

    const shelf = readShelf();
    const state = readState();
    const q = readQueue();
    const groups = [];
    let dirs = [];
    try { dirs = fs.readdirSync(root, { withFileTypes: true }).filter(e => e.isDirectory() && parseFolder(e.name)).map(e => path.join(root, e.name)); }
    catch (e) { return send(res, 500, JSON.stringify({ ok: false, error: String(e.message || e) }), MIME['.json']); }
    dirs.sort();
    for (const dir of dirs) {
      const fold = l5FoldLabel(dir);
      let books = [];
      try { books = fs.readdirSync(dir).filter(f => /\.txt$/i.test(f)).map(normBook).filter(Boolean); } catch { books = []; }
      const runningBooks = l5RunningBooksOf(dir, state);
      const tally = { queued: 0, dup: 0, done: 0, running: 0, 'no-file': 0 };
      for (const book of books) {
        const v = l5BookVerdict({ book, dir, fold, params, shelf, runningBooks, q });
        if (v) { tally[v.result] = (tally[v.result] || 0) + 1; continue; }
        if (dry) { tally.queued++; continue; }          // dry：只报可入队数，不真入
        const r = enqueue(q, { book, dir, fold, params });
        tally[r.result] = (tally[r.result] || 0) + 1;
      }
      groups.push({ fold, dir, total: books.length, ...tally });
    }
    if (!dry) writeQueue(q);
    send(res, 200, JSON.stringify({ ok: true, dry, root, groups, scanned: groups.length, summary: summarize(q) }), MIME['.json']);
    if (!dry && !l5child) setTimeout(() => { try { l5KickAny(); } catch {} }, 600);
  });
}

// 队列控制：resume=解除全停 / retryFailed=失败项重回队 / kick=手动触发一次接续
function handleL5QueueCtl(req, res) {
  let raw = '';
  req.on('data', c => { raw += c; if (raw.length > 1e6) req.destroy(); });
  req.on('end', () => {
    let p; try { p = JSON.parse(raw || '{}'); } catch { p = {}; }
    const action = String(p.action || '');
    if (!['resume', 'retryFailed', 'kick', 'drop'].includes(action)) return send(res, 400, JSON.stringify({ ok: false, error: 'action 须 resume/retryFailed/kick/drop' }), MIME['.json']);
    const q = readQueue();
    let note = '';
    if (action === 'resume') { gateResume(q); note = '已解除全停'; }
    else if (action === 'retryFailed') { let n = 0; for (const e of q.entries) if (e.status === 'failed') { e.status = 'queued'; delete e.err; delete e.done_at; n++; } note = `失败项重回队列 ${n} 条`; }   // 2026-11-11 清 done_at：退回排队=重新开始，防「排队行残留完成时间」（丹妮机实锤）
    else if (action === 'drop') {
      // 2026-11-11 队列一行一删（配合「失败书禁重复入队」根治：入错/重复的排队行可撤）；仅 queued 可删，running/done/failed 不动
      const ids = Array.isArray(p.ids) ? p.ids.map(String) : [];
      const before = q.entries.length;
      q.entries = q.entries.filter(e => !(ids.includes(e.id) && e.status === 'queued'));
      note = `已移除排队条目 ${before - q.entries.length} 条（仅排队中可删）`;
    }
    if (action !== 'drop') { try { fs.rmSync(PAUSE_FLAG, { force: true }); } catch {} }   // 2026-11-11 显式「继续类」操作=解除暂停停车（防残留暂停标记卡死自动接续）
    writeQueue(q);
    const kicked = !!l5KickAny();   // resume/retryFailed 后空闲即接续（作者拍板④；2026-11-12 先 txt 后 free）
    send(res, 200, JSON.stringify({ ok: true, action, note, kicked, summary: summarize(q) }), MIME['.json']);
  });
}

function handleL5Run(req, res) {
  let raw = '';
  req.on('data', c => { raw += c; if (raw.length > 1e6) req.destroy(); });
  req.on('end', () => {
    let p; try { p = JSON.parse(raw || '{}'); } catch { return send(res, 400, JSON.stringify({ ok: false, error: 'bad json' }), MIME['.json']); }
    if (p.confirm !== true) return send(res, 400, JSON.stringify({ ok: false, error: '需 confirm:true（已过二次确认）' }), MIME['.json']);
    const date = String(p.date || '').trim();
    const dir = path.resolve(String(p.dir || DEFAULT_DIR));
    const deco = Number(p.deco), scro = Number(p.scro);
    const prefix = String(p.prefix || '').trim();
    const special = String(p.special || '').trim();   // 2026-11-06 上传路径可改：空=跑手缺省
    const group = String(p.group || '').trim();
    const books = [...new Set((Array.isArray(p.books) ? p.books : []).map(normBook).filter(Boolean))];
    const errs = [];
    // 2026-11-10 项6：阶段三勾选（缺省全选=全链零回归；勾上传必带下载；至少选一项）
    const stgRaw = (p.stages && typeof p.stages === 'object' && !Array.isArray(p.stages)) ? p.stages : {};
    const stages = { gen: stgRaw.gen !== false, dl: stgRaw.dl !== false, up: stgRaw.up !== false };
    if (stages.up) stages.dl = true;
    if (!stages.gen && !stages.dl && !stages.up) errs.push('阶段至少选一项（生成/下载/上传）');
    if (!/^\d{1,2}\.\d{1,2}$|^\d{4}-\d{1,2}-\d{1,2}$/.test(date)) errs.push('日期须为 11.6 或 2026-11-06 格式');
    if (!L5_DIR_OK(dir)) errs.push(`txt 目录不存在: ${dir}`);
    if (!Number.isInteger(deco) || deco < 0 || deco > 10) errs.push('解压个数须为 0-10 整数');
    if (!Number.isInteger(scro) || scro < 0 || scro > 10) errs.push('滚屏个数须为 0-10 整数');
    if (!prefix || !/^[\w一-龥-]{1,30}$/.test(prefix)) errs.push('前缀非法（1-30 位 中文/字母/数字/-/_）');
    // 2026-11-11 根治「前缀命名空间污染」（同入队快照口径）
    { const cust = (MACH.machine && MACH.machine.customer) || ''; if (cust && prefix && !prefix.startsWith(cust)) errs.push(`前缀须以「${cust}-」开头（客户机禁用其它命名空间）`); }
    if (special.length > 40) errs.push('上传路径特殊层名超 40 字');
    if (group.length > 40) errs.push('上传路径组名超 40 字');
    if (!books.length) errs.push('书单为空');
    if (books.length > 500) errs.push('书单超过 500 本');
    if (errs.length) return send(res, 400, JSON.stringify({ ok: false, error: errs.join('；') }), MIME['.json']);
    streamL5Spawn(res, 'tt5-orch.mjs', { date, dir, deco, scro, port: clPort(p.port), prefix, special, group, books, suffix: p.suffix === true, stages });
  });
}

// ═══ L5 平台免费内容（2026-11-11 设计 docs/superpowers/specs/2026-11-11-L5平台免费内容面板-design.md）═══
// GET /api/l5/free/presets → {platforms, music, image}（词表真源=tt-free-lib，前端禁复写）
function l5FreePresets(res) {
  send(res, 200, JSON.stringify({
    ok: true,
    platforms: FREE_PLATFORMS,
    music: FREE_MUSIC_PRESETS.map(a => a.join(',')),
    image: FREE_IMAGE_PRESETS.map(a => a.join(',')),
  }), MIME['.json']);
}

// ── free 参数归一+校验（**单本提交与批量入队共用一套，禁写两份=双口径**；2026-11-12 spec §6）──
// needBook=false 时跳过单本 book 校验（批量入队的书名逐本另行校验）
function freeNormalize(p0, { needBook = true } = {}) {
  const p = (p0 && typeof p0 === 'object') ? p0 : {};
  const date = String(p.date || '').trim();
  const name = String(p.name || '').trim().replace(/[-\s]+$/, '');   // 主体名尾部 -/空白 归一（与 tt-free1 同口径）
  const platform = String(p.platform || '').trim();
  const book = String(p.book || '').trim();
  const music = String(p.music || '').trim();
  const image = String(p.image || '').trim();
  const deco = Number(p.deco), scro = Number(p.scro);
  const special = String(p.special || '').trim();
  const group = String(p.group || '').trim();
  const bookId = String(p.bookId || '').trim();   // 2026-11-12 同名多本钉选（透传 tt-free1 TT_FREE_BOOK_ID；空=按名搜索缺省）
  const errs = [];
  const stgRaw = (p.stages && typeof p.stages === 'object' && !Array.isArray(p.stages)) ? p.stages : {};
  const stages = { gen: stgRaw.gen !== false, dl: stgRaw.dl !== false, up: stgRaw.up !== false };
  if (stages.up) stages.dl = true;
  if (!stages.gen && !stages.dl && !stages.up) errs.push('阶段至少选一项（生成/下载/上传）');
  if (!/^\d{1,2}\.\d{1,2}$|^\d{4}-\d{1,2}-\d{1,2}$/.test(date)) errs.push('日期须为 11.6 或 2026-11-06 格式');
  if (!name || name.length > 20) errs.push('名称（主体名）须 1-20 字');
  if (needBook && (!book || book.length > 60)) errs.push('书名须 1-60 字');
  if (!FREE_PLATFORMS.some(x => x.id === platform)) errs.push(`平台须为: ${FREE_PLATFORMS.map(x => x.id).join('/')}`);
  if (!isMusicPreset(music)) errs.push('音乐组合非预设值');
  if (!isImagePreset(image)) errs.push('滚屏背景图组合非预设值');
  if (!Number.isInteger(deco) || deco < 0 || deco > 10) errs.push('解压个数须为 0-10 整数');
  if (!Number.isInteger(scro) || scro < 0 || scro > 10) errs.push('滚屏个数须为 0-10 整数');
  // 主体名同享「命名空间」纪律（2026-11-11 前缀命名空间污染根治同源）：客户机主体名须以客户名开头
  { const cust = (MACH.machine && MACH.machine.customer) || ''; if (cust && name && !name.startsWith(cust)) errs.push(`名称须以「${cust}」开头（客户机禁用其它命名空间）`); }
  if (special.length > 40) errs.push('上传路径特殊层名超 40 字');
  if (group.length > 40) errs.push('上传路径组名超 40 字');
  if (bookId && !/^\d{5,30}$/.test(bookId)) errs.push('bookId 须为 5-30 位纯数字');
  return { errs, v: { date, name, platform, book, music, image, deco, scro, special, group, bookId, stages } };
}

// POST /api/l5/free {confirm, date, name, platform, book, deco, scro, music, image, special, group, stages}
// 单本提交 → tt5-orch mode=free（tt-free1 API 提交 → tt-api5 轮询/下载 → cl-upload）
// 2026-11-12：校验抽到 freeNormalize（与批量入队同源）；本端点行为/回执逐字节不变（外部 free-orch 编排依赖其流式回执）
function handleL5Free(req, res) {
  let raw = '';
  req.on('data', c => { raw += c; if (raw.length > 1e6) req.destroy(); });
  req.on('end', () => {
    let p; try { p = JSON.parse(raw || '{}'); } catch { return send(res, 400, JSON.stringify({ ok: false, error: 'bad json' }), MIME['.json']); }
    if (p.confirm !== true) return send(res, 400, JSON.stringify({ ok: false, error: '需 confirm:true（已过二次确认）' }), MIME['.json']);
    const { errs, v } = freeNormalize(p);
    if (errs.length) return send(res, 400, JSON.stringify({ ok: false, error: errs.join('；') }), MIME['.json']);
    streamL5Spawn(res, 'tt5-orch.mjs', { mode: 'free', date: v.date, name: v.name, platform: v.platform, book: v.book, deco: v.deco, scro: v.scro, music: v.music, image: v.image, port: clPort(p.port), special: v.special, group: v.group, stages: v.stages, ...(v.bookId ? { bookId: v.bookId } : {}) });
  });
}

function handleL5Retry(req, res) {
  let raw = '';
  req.on('data', c => { raw += c; if (raw.length > 1e6) req.destroy(); });
  req.on('end', () => {
    let p; try { p = JSON.parse(raw || '{}'); } catch { return send(res, 400, JSON.stringify({ ok: false, error: 'bad json' }), MIME['.json']); }
    const book = normBook(p.book);
    if (!book || book === '.txt') return send(res, 400, JSON.stringify({ ok: false, error: '缺少 book' }), MIME['.json']);
    streamL5Spawn(res, 'tt5-retry.mjs', { book });
  });
}

// 爆文找书：书单 → bw-find.mjs 匹配爆文库（docx→txt 转进 text/）；dry=预览零写入
// 退出码: 0 全命中 / 7 有未命中（命中部分已复制，业务正常态）/ 2,3 参数或目录错
function handleL5Find(req, res) {
  let raw = '';
  req.on('data', c => { raw += c; if (raw.length > 1e6) req.destroy(); });
  req.on('end', () => {
    let p; try { p = JSON.parse(raw || '{}'); } catch { return send(res, 400, JSON.stringify({ ok: false, error: 'bad json' }), MIME['.json']); }
    const books = [...new Set((Array.isArray(p.books) ? p.books : []).map(s => String(s || '').trim()).filter(Boolean))];
    if (!books.length) return send(res, 400, JSON.stringify({ ok: false, error: '书单为空' }), MIME['.json']);
    if (books.length > 500) return send(res, 400, JSON.stringify({ ok: false, error: '超过 500 本' }), MIME['.json']);
    const dry = p.dry !== false;
    const listPath = path.join(PROJECT_ROOT, 'runner', 'tmp', `l5-find-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.txt`);
    try { fs.mkdirSync(path.dirname(listPath), { recursive: true }); fs.writeFileSync(listPath, books.join('\n'), 'utf8'); }
    catch (e) { return send(res, 500, JSON.stringify({ ok: false, error: String(e.message || e) }), MIME['.json']); }
    const args = [path.join(PROJECT_ROOT, 'runner', 'bw-find.mjs'), listPath];
    if (dry) args.push('--dry');
    const child = spawn(NODE_L5, args, { cwd: PROJECT_ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', errBuf = '';
    child.stdout.on('data', b => { out += b; });
    child.stderr.on('data', b => { errBuf += b; if (errBuf.length > 40000) errBuf = errBuf.slice(-40000); });
    const tm = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 240000);
    child.on('error', e => {
      clearTimeout(tm); try { fs.rmSync(listPath, { force: true }); } catch {}
      send(res, 500, JSON.stringify({ ok: false, error: String(e.message || e) }), MIME['.json']);
    });
    child.on('close', code => {
      clearTimeout(tm); try { fs.rmSync(listPath, { force: true }); } catch {}
      const line = out.trim().split('\n').filter(Boolean).pop();
      let summary = null; try { summary = JSON.parse(line); } catch {}
      if (!summary) return send(res, 500, JSON.stringify({ ok: false, exit: code, error: 'bw-find 无报表输出', log: errBuf.slice(-1500) }), MIME['.json']);
      send(res, 200, JSON.stringify({ ok: true, exit: code, dry, summary, log: errBuf.slice(-4000) }), MIME['.json']);
    });
  });
}

function handleL5Stop(res) {
  l5Intent = 'stop';   // 2026-11-11 win32 兜底：硬杀后编排落不了 err=stopped，面板按意图补（见 l5AfterBatch）
  try { fs.rmSync(PAUSE_FLAG, { force: true }); } catch {}   // 2026-11-10 项2：普通「停止」先清暂停标记，绝不误判为暂停
  if (l5child) { try { l5child.kill('SIGTERM'); } catch {} return send(res, 200, JSON.stringify({ ok: true, note: '已发送停止信号' }), MIME['.json']); }
  // 面板重启后 l5child 丢失但编排仍在跑 → 按锁 pid 降级停止
  const lock = lockInfo();
  if (lock.alive && lock.pid !== process.pid) {
    try { process.kill(lock.pid, 'SIGTERM'); return send(res, 200, JSON.stringify({ ok: true, note: `已向在途编排 pid=${lock.pid} 发送停止信号` }), MIME['.json']); } catch {}
  }
  l5Intent = null;   // 无在途可停 → 意图作废，防下次批末误判停车
  send(res, 200, JSON.stringify({ ok: true, note: '无在途 L5 子进程' }), MIME['.json']);
}

// ── 2026-11-10 项2 暂停键：写暂停标记 → 与停止同一条 SIGTERM 链；编排读标记落 phase=paused（绿态可续）
// 在途子任务立即中断（安全性由既有根治保证：提交在途书幂等跳过、下载 .part 原子、上传秒传续传、槽位 exit 释放）
function handleL5Pause(res) {
  if (!l5child && !lockInfo().alive) { try { fs.rmSync(PAUSE_FLAG, { force: true }); } catch {} return send(res, 200, JSON.stringify({ ok: true, note: '无在途 L5 子进程' }), MIME['.json']); }
  try { fs.writeFileSync(PAUSE_FLAG, JSON.stringify({ pid: process.pid, ts: Date.now() })); }
  catch (e) { return send(res, 500, JSON.stringify({ ok: false, error: '暂停标记写入失败: ' + String(e.message || e) }), MIME['.json']); }
  l5Intent = 'pause';   // 2026-11-11 win32 兜底：硬杀后编排落不了 phase=paused，面板按意图补（见 l5AfterBatch）
  if (l5child) { try { l5child.kill('SIGTERM'); } catch {} return send(res, 200, JSON.stringify({ ok: true, note: '已发送暂停信号（当前子任务中断，可随时继续）' }), MIME['.json']); }
  const lock = lockInfo();
  if (lock.alive && lock.pid !== process.pid) {
    try { process.kill(lock.pid, 'SIGTERM'); return send(res, 200, JSON.stringify({ ok: true, note: `已向在途编排 pid=${lock.pid} 发送暂停信号` }), MIME['.json']); } catch {}
  }
  try { fs.rmSync(PAUSE_FLAG, { force: true }); } catch {}
  l5Intent = null;   // 无在途可停 → 意图作废，防下次批末误判停车
  send(res, 200, JSON.stringify({ ok: true, note: '无在途 L5 子进程' }), MIME['.json']);
}

/* ═══════════════ L6 · 图文素材上传面板（2026-11-07 立项；契约镜像 /api/l5/*）═══════════════ */
const L6_PORT = process.env.L6_PORT || '9251';                       // 第六阶段专用有头口（CLAUDE.md 端口表）
const L6_CACHE = path.join(PROJECT_ROOT, 'runner', 'tmp', 'cl-folders-l6.json');
const L6_CATE_CACHE = path.join(PROJECT_ROOT, 'runner', 'tmp', 'cl-cate6.json');
const L6_LAST_SRC = path.join(PROJECT_ROOT, 'runner', 'tmp', 'l6-lastsrc.txt');
const L6_SRC_ROOT = process.env.L6_SRC_ROOT;   // 2026-11-10 win32 适配：真值由 l6-status 按平台取（机器1=WSL 路径、客户机=Windows 桌面），禁再写死
const j6 = (res, code, obj) => send(res, code, JSON.stringify(obj), MIME['.json']);

// 通用子进程（只读工具；stdout 末行 JSON 或裸串都收）
function runL6Script(script, args, env = {}, timeoutMs = 30000) {
  return new Promise(resolve => {
    let out = '', err = '';
    const abs = path.isAbsolute(script) ? script : path.join(PROJECT_ROOT, 'runner', script);
    let p;
    try { p = spawn(NODE_L5, [abs, ...args], { cwd: PROJECT_ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } }); }
    catch (e) { return resolve({ ok: false, err: String(e.message || e) }); }
    p.stdout.on('data', b => { out += b; });
    p.stderr.on('data', b => { err += b; if (err.length > 8000) err = err.slice(-8000); });
    const tm = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} }, timeoutMs);
    p.on('error', e => { clearTimeout(tm); resolve({ ok: false, err: String(e.message || e) }); });
    p.on('close', code => {
      clearTimeout(tm);
      const last = String(out).trim().split('\n').filter(Boolean).pop() || '';
      if (code === 0) { try { resolve({ ok: true, code, out, last, ...JSON.parse(last) }); } catch { resolve({ ok: true, code, out, last }); } }
      else resolve({ ok: false, code, out, last, err: String(err).slice(-600) });
    });
  });
}

// —— 创意云目录树（与 l5Folders 同构；独立缓存 + CL_PORT=9251） ——
async function l6Folders(url, res) {
  const level = url.searchParams.get('level') || 'specials';
  const special = (url.searchParams.get('special') || '').trim();
  const group = (url.searchParams.get('group') || '').trim();
  const refresh = url.searchParams.get('refresh') === '1';
  if (!['specials', 'groups', 'dates'].includes(level)) return j6(res, 400, { ok: false, error: 'level 须为 specials/groups/dates' });
  if (level !== 'specials' && !special) return j6(res, 400, { ok: false, error: '缺 special' });
  if (level === 'dates' && !group) return j6(res, 400, { ok: false, error: '缺 group' });
  let cache = { specials: null, groups: {}, dates: {}, stamps: {} };
  try { cache = { ...cache, ...JSON.parse(fs.readFileSync(L6_CACHE, 'utf8')) }; } catch { /* 无缓存 */ }
  const gkey = `${special}||${group}`;
  const get = () => level === 'specials' ? cache.specials : level === 'groups' ? (cache.groups || {})[special] : (cache.dates || {})[gkey];
  const st = cache.stamps || {};                                                        // 2026-11-10 同 L5 根治：分层 TTL（旧缓存无 stamps → 立即重建一次）
  const stamp = level === 'specials' ? (st.specials || 0) : level === 'groups' ? ((st.groups || {})[special] || 0) : ((st.dates || {})[gkey] || 0);
  let items = (refresh || Date.now() - stamp > FOLDERS_TTL_MS) ? null : get();
  if (!items) {
    // 2026-11-10 根治（镜像 L5 l5Folders 同日改动）：L6 目录树原不探不拉 → 9251 被 chrome-gc 清口/闲置掉线即报「读取失败」——
    // 浏览前自动拉起 9251+换票；自愈失败不新增失败面，仍走原「回旧缓存/停报」路径（禁猜禁硬救）
    try {
      const ep = await ensurePort({ port: L6_PORT });
      if (ep.ok) await ensureSession({ port: L6_PORT });
    } catch { /* 自愈失败 → 由 runFolders 原失败路径兜底 */ }
    const args = level === 'specials' ? ['specials'] : level === 'groups' ? ['groups', special] : ['dates', special, group];
    const r = await runFolders(args, 25000, { CL_PORT: L6_PORT });
    if (!r?.ok) {
      const old = get();
      if (old) return j6(res, 200, { ok: true, level, items: old, stale: true, note: '刷新失败，回旧数据: ' + String(r?.err || '').slice(-160) });
      return j6(res, 503, { ok: false, error: `目录树读取失败（${r?.code === 3 ? '登录失效' : r?.code === 4 ? '层级未命中' : '端口DOWN/API异常'}）: ${String(r?.err || '').slice(-200)}，可选手输路径` });
    }
    items = r.items || [];
    cache.stamps = { groups: {}, dates: {}, ...(cache.stamps || {}) };
    if (level === 'specials') { cache.specials = items; cache.built_at = new Date().toISOString(); cache.stamps.specials = Date.now(); }
    else if (level === 'groups') { cache.groups = { ...cache.groups, [special]: items }; cache.stamps.groups = { ...(cache.stamps.groups || {}), [special]: Date.now() }; }
    else { cache.dates = { ...cache.dates, [gkey]: items }; cache.stamps.dates = { ...(cache.stamps.dates || {}), [gkey]: Date.now() }; }
    try { fs.mkdirSync(path.dirname(L6_CACHE), { recursive: true }); const tmp = L6_CACHE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(cache)); fs.renameSync(tmp, L6_CACHE); } catch { /* 缓存写失败不影响 */ }
  }
  j6(res, 200, { ok: true, level, items, count: items.length });
}

// —— 建组目录（分类）：Toutiao/CarouselCate/list 只读 ——
async function l6Cate(url, res) {
  // 2026-11-10 根治（同 l6Folders）：建组目录读取前自动拉起 9251+换票，防闲置掉线必报「读取失败」；失败仍走原缓存/停报路径
  try {
    const ep = await ensurePort({ port: L6_PORT });
    if (ep.ok) await ensureSession({ port: L6_PORT });
  } catch { /* 自愈失败 → 由 runL6Script 原失败路径兜底 */ }
  const r = await runL6Script('cl-cate6.mjs', [], { CL_PORT: L6_PORT }, 15000);
  if (r.ok && Array.isArray(r.items)) {
    try { fs.writeFileSync(L6_CATE_CACHE, JSON.stringify({ items: r.items, at: Date.now() })); } catch { /* 缓存失败不影响 */ }
    return j6(res, 200, { ok: true, items: r.items, count: r.items.length });
  }
  try {   // 读取失败 → 回旧缓存
    const c = JSON.parse(fs.readFileSync(L6_CATE_CACHE, 'utf8'));
    if (Array.isArray(c?.items)) return j6(res, 200, { ok: true, items: c.items, count: c.items.length, stale: true, note: String(r.err || '').slice(-160) });
  } catch { /* 无缓存 */ }
  j6(res, 503, { ok: false, error: `建组目录读取失败（${r.code === 3 ? '登录失效' : '端口DOWN/API异常'}）: ${String(r.err || '').slice(-200)}` });
}

// —— 扫单元：含 jpg 的最深层目录 = 一个单元（一本书的一套文案） ——
function l6Scan(url, res) {
  const source = url.searchParams.get('dir') || L6_SRC_ROOT;
  if (!source) return j6(res, 400, { ok: false, error: '缺源目录，请拖入素材文件夹' });
  const dir = path.resolve(source);
  const dateISO = (url.searchParams.get('dateiso') || '').trim();
  if (!L5_DIR_OK(dir)) return j6(res, 400, { ok: false, error: `目录不存在: ${dir}` });
  const found = [];
  const collect = (d, depth) => {
    if (depth > 8) return;
    let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    let jpgs = 0; const subs = [];
    for (const e of ents) {
      if (e.isDirectory()) subs.push(path.join(d, e.name));
      else if (/\.jpg$/i.test(e.name)) jpgs++;
    }
    if (jpgs) found.push({ path: d, jpgs });
    for (const s of subs) collect(s, depth + 1);
  };
  collect(dir, 0);
  const leaves = found.filter(x => !found.some(y => y.path !== x.path && y.path.startsWith(x.path + path.sep)));
  const units = leaves.map(u => {
    const warns = [];
    let files = [];
    try { files = fs.readdirSync(u.path).filter(f => /\.jpg$/i.test(f)).sort(); } catch { /* 目录不可读 */ }
    const nums = files.map(f => { const m = /^(\d+)/.exec(f); return m ? parseInt(m[1], 10) : NaN; });
    const seqOk = files.length > 0 && nums.every((n, i) => n === i + 1);
    if (!seqOk) warns.push(`序号不连续（${nums.filter(n => !isNaN(n)).slice(0, 3).join(',')}… 共 ${files.length} 张）`);
    const bases = [...new Set(files.map(f => f.replace(/^\d+-/, '').replace(/\.jpg$/i, '')))];
    const name = bases[0] || '';
    if (bases.length > 1) warns.push(`${bases.length} 种文件名基准，取首张推导`);
    // 关键词=以「图文」为锚的区分段（图文 前两段 + 图文 + 其后），兼容 `-图文` 与 `-图文-新` 两种尾缀
    const kwOf = n => { const p = String(n).split('-'); const i = p.lastIndexOf('图文'); return i > 0 ? p.slice(Math.max(0, i - 2)).join('-') : p.slice(-3).join('-'); };
    const kw = kwOf(name);
    const dseg = /(?:^|-)(\d{6})(?:-|$)/.exec(name)?.[1] || '';
    // 日期段不作限制（2026-11-09 作者批「时间锁删掉」）：昨天素材可传今日目录，date_seg 仅透传展示，不再告警
    let mp3 = [];
    try { mp3 = fs.readdirSync(u.path).filter(f => /\.mp3$/i.test(f)); } catch { /* 忽略 */ }
    if (!mp3.length) warns.push('缺音频 mp3（建组将失败）');
    else if (mp3.length > 1) warns.push(`多个音频，取第一个：${mp3[0]}`);
    if (!files.length) warns.push('无 jpg');
    return {
      key: path.relative(dir, u.path) || path.basename(dir), path: u.path,
      jpgs: files.length, expect: files.length, seq_ok: seqOk,
      audio: mp3.length ? path.join(u.path, mp3[0]) : null,
      name, kw, date_seg: dseg, warns
    };
  }).sort((a, b) => a.key.localeCompare(b.key, 'zh'));
  if (units.length) { try { fs.writeFileSync(L6_LAST_SRC, dir); } catch { /* 上次目录仅作定位提示 */ } }
  j6(res, 200, { ok: true, dir, units, count: units.length });
}

// —— 拖入定位：浏览器拿不到绝对路径 → 按「文件夹名 + jpg 数」在根目录递归找 ——
function l6Locate(req, res) {
  let raw = '';
  req.on('data', c => { raw += c; if (raw.length > 1e6) req.destroy(); });
  req.on('end', async () => {
    let p;
    try { p = JSON.parse(raw); } catch { return j6(res, 400, { ok: false, error: 'bad json' }); }
    const name = String(p?.name || '').trim();
    if (!name || name === '.' || name === '..' || path.basename(name) !== name)
      return j6(res, 400, { ok: false, error: '缺文件夹名或名称无效' });
    try {
      let last = '';
      try { last = (await fs.promises.readFile(L6_LAST_SRC, 'utf8')).trim(); } catch { /* 首次定位 */ }
      const roots = [...new Set((p.root ? [p.root] : [last, last && path.dirname(last),
        ...(process.env.L6_LOCATE_ROOTS || '').split(path.delimiter), L6S.DESKTOP, L6_SRC_ROOT])
        .filter(Boolean).map(root => path.resolve(root)))];
      const samples = Array.isArray(p.sample) ? p.sample.slice(0, 8) : [];
      const deadline = Date.now() + 1500;
      const seen = new Set();
      let layer = roots;
      for (let depth = 0; depth <= 8 && layer.length; depth++) {
        const hits = [];
        const next = [];
        // 同层优先核对同名目录，避免先遍历桌面上无关的大目录。
        layer.sort((a, b) => Number(path.basename(b) === name) - Number(path.basename(a) === name));
        for (const dir of layer) {
          if (seen.has(dir)) continue;
          if (Date.now() > deadline || seen.size >= 20000) break;
          seen.add(dir);
          let entries;
          try { entries = await fs.promises.readdir(dir, { withFileTypes:true }); } catch { continue; }
          if (path.basename(dir) === name) {
            const files = [];
            let level = [entries];
            for (let n = 0; level.length && n <= 4; n++) {
              const children = [];
              for (const items of level) for (const e of items) {
                if (e.isFile() && /\.jpg$/i.test(e.name)) files.push(e.name);
                if (e.isDirectory() && n < 4) children.push(path.join(e.parentPath ?? e.path, e.name));
              }
              level = [];
              for (const child of children) {
                if (Date.now() > deadline) throw Error('定位超时，请将 L6_LOCATE_ROOTS 指向素材所在目录');
                level.push(await fs.promises.readdir(child, { withFileTypes:true }));
              }
            }
            if (files.length && (!p.jpgs || files.length === Number(p.jpgs)) && samples.every(f => files.includes(f)))
              hits.push({ path:dir, jpgs:files.length });
          }
          for (const e of entries) if (e.isDirectory()) next.push(path.join(dir, e.name));
          if (hits.length && path.basename(dir) !== name) break;
        }
        if (hits.length) return j6(res, 200, { ok:true, roots, hits, count:hits.length });
        if (Date.now() > deadline || seen.size >= 20000) throw Error('定位超时，请将 L6_LOCATE_ROOTS 指向素材所在目录');
        layer = next;
      }
      j6(res, 200, { ok:true, roots, hits:[], count:0 });
    } catch (error) { j6(res, 400, { ok:false, error:String(error.message || error) }); }
  });
}

// —— CL_KW 全库计数（只读预警，非阻断：步5.5 由跑手把关） ——
async function l6Kwcheck(url, res) {
  const kw = (url.searchParams.get('kw') || '').trim();
  if (!kw) return j6(res, 400, { ok: false, error: '缺 kw' });
  const r = await runL6Script('cl-kwcheck6.mjs', [kw], { CL_PORT: L6_PORT }, 20000);
  if (r.ok && r.count !== undefined) return j6(res, 200, { ok: true, kw: r.kw, count: r.count });
  j6(res, 503, { ok: false, error: `预检失败（${r.code === 3 ? '登录失效' : '端口/API异常'}）: ${String(r.err || '').slice(-200)}` });
}

// —— 状态 / 日志 / 停止 / 清空 ——
function l6Status(res) {
  const state = L6S.readState();
  const lock = L6S.lockInfo();
  const status = state ? L6S.deriveStatus(state) : null;
  j6(res, 200, { ok: true, status, shelf: L6S.readShelf(), lock, srcRoot: L6_SRC_ROOT });
}
function l6Log(url, res) {
  const n = +(url.searchParams.get('tail') || 300);
  j6(res, 200, { ok: true, events: L6S.readEvents(n) });
}
function handleL6Stop(res) {
  if (l6child) { try { l6child.kill('SIGTERM'); } catch {} return j6(res, 200, { ok: true, note: '已发送停止信号' }); }
  const lock = L6S.lockInfo();                                  // 面板重启后子进程句柄丢失 → 按锁 pid 降级停止
  if (lock.alive && lock.pid !== process.pid) {
    try { process.kill(lock.pid, 'SIGTERM'); return j6(res, 200, { ok: true, note: `已向在途编排 pid=${lock.pid} 发送停止信号` }); } catch {}
  }
  j6(res, 200, { ok: true, note: '无在途 L6 子进程' });
}
function handleL6Clear(req, res) {
  let raw = '';
  req.on('data', c => { raw += c; if (raw.length > 1e6) req.destroy(); });
  req.on('end', () => {
    let p = {}; try { p = JSON.parse(raw || '{}'); } catch { /* 空体=清运行表 */ }
    if (p.target === 'shelf') {
      if (l6child) return j6(res, 409, { ok: false, error: 'L6 任务运行中，禁止清空结果仓库' });
      const ts = new Date().toISOString().replace(/[:.]/g, '-');
      try { if (fs.existsSync(L6S.SHELF_PATH)) fs.renameSync(L6S.SHELF_PATH, L6S.SHELF_PATH.replace(/\.json$/, `-${ts}.json`)); } catch (e) { return j6(res, 500, { ok: false, error: String(e.message || e) }); }
      return j6(res, 200, { ok: true, note: '结果仓库已清空（已备份）' });
    }
    if (l6child) return j6(res, 409, { ok: false, error: 'L6 任务运行中，禁止清空' });
    const lock = L6S.lockInfo();
    if (lock.alive && lock.pid !== process.pid) return j6(res, 409, { ok: false, error: `L6 锁被 pid=${lock.pid} 持有` });
    j6(res, 200, L6S.clearRun());
  });
}

// —— 运行（NDJSON 流式；客户端断开不杀任务，状态由 /api/l6/status 轮询兜底） ——
let l6child = null;
// preEmit（2026-11-09 作者批）：调用方已 writeHead(NDJSON) 时传入 → 不重复写头，
// 内部 409/500 也改走 error+exit 事件（否则 j6 会二次 writeHead 抛错）。
function streamL6Spawn(res, reqObj, preEmit) {
  const opened = typeof preEmit === 'function';
  const fail = (code, error) => {
    l6Starting = false;
    if (opened) {
      try { preEmit({ type: 'error', data: { stage: 'spawn', code, tail: error } }); preEmit({ type: 'exit', data: code }); res.end(); } catch { /* 忽略 */ }
    } else j6(res, code, { ok: false, error });
  };
  if (l6child) return fail(409, '已有 L6 任务在跑，请先停止或等待结束');
  const lock = L6S.lockInfo();
  if (lock.alive && lock.pid !== process.pid) return fail(409, `L6 锁被 pid=${lock.pid} 持有`);
  const reqPath = path.join(PROJECT_ROOT, 'runner', 'tmp', `l6-req-${Date.now()}.json`);
  try { fs.mkdirSync(path.dirname(reqPath), { recursive: true }); fs.writeFileSync(reqPath, JSON.stringify(reqObj)); }
  catch (e) { return fail(500, String(e.message || e)); }

  if (!opened) res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
  const emit = opened ? preEmit : (o => { try { res.write(JSON.stringify(o) + '\n'); } catch {} });
  const child = spawn(NODE_L5, [path.join(PROJECT_ROOT, 'runner', 'l6-orch.mjs'), '--req', reqPath], { cwd: PROJECT_ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  l6child = child; l6Starting = false;
  emit({ type: 'start', data: `node l6-orch.mjs --req ${path.basename(reqPath)}` });
  const pump = (buf, type) => buf.toString('utf8').split('\n').forEach(l => {
    if (!l.trim()) return;
    try { const o = JSON.parse(l); if (o.type) emit(o); else emit({ type, data: l }); }
    catch { emit({ type, data: l }); }
  });
  child.stdout.on('data', b => pump(b, 'stdout'));
  child.stderr.on('data', b => pump(b, 'stderr'));
  child.on('error', e => { emit({ type: 'error', data: { stage: 'spawn', code: -1, tail: String(e.message || e) } }); l6child = null; res.end(); });
  child.on('close', code => {
    l6child = null;
    emit({ type: 'exit', data: code });
    emit({ type: 'done', data: { ok: code === 0, exit: code } });
    res.end();
    try { fs.rmSync(reqPath, { force: true }); } catch {}
  });
  res.on('close', () => { /* 断开不杀任务 */ });
}

async function handleL6Run(req, res) {
  let raw = '';
  req.on('data', c => { raw += c; if (raw.length > 1e6) req.destroy(); });
  req.on('end', async () => {
    try {
    let p; try { p = JSON.parse(raw || '{}'); } catch { return j6(res, 400, { ok: false, error: 'bad json' }); }
    if (p.confirm !== true) return j6(res, 400, { ok: false, error: '需 confirm:true（已过二次确认）' });
    const source = String(p.dir || '').trim() || L6_SRC_ROOT;
    if (!source) return j6(res, 400, { ok: false, error: '缺源目录，请拖入素材文件夹' });
    const dir = path.resolve(source);
    const dateDir = String(p.dateDir || '').trim();
    const dateISO = String(p.dateISO || '').trim();
    const special = String(p.special || '').trim();
    const group = String(p.group || '').trim();
    const cateId = String(p.cateId || '').trim();
    const cateName = String(p.cateName || '').trim();
    const timeoutMin = Number(p.timeoutMin || 20);
    const delLocal = p.delLocal === true;
    const rawUnits = Array.isArray(p.units) ? p.units : [];
    const errs = [];
    if (!L5_DIR_OK(dir)) errs.push(`源目录不存在: ${dir}`);
    if (!/^\d{1,2}\.\d{1,2}$/.test(dateDir)) errs.push('日期目录须为 11.7 格式（不补零）—— 目录树日期层或时间字段至少填一个');
    if (dateISO && !/^\d{4}-\d{2}-\d{2}$/.test(dateISO)) errs.push('日期须为 yyyy-mm-dd（可空：目录树选了日期文件夹即可）');   // 2026-11-09 口径B：时间字段可空
    if (!special || special.length > 40) errs.push('上传路径特殊层名缺失或超 40 字');
    if (!group || group.length > 40) errs.push('上传路径组名缺失或超 40 字');
    if (!/^\d+$/.test(cateId)) errs.push('建组目录（分类）ID 非法');
    if (!Number.isFinite(timeoutMin) || timeoutMin < 5 || timeoutMin > 120) errs.push('单单元超时须为 5-120 分钟');
    if (!rawUnits.length) errs.push('单元清单为空');
    if (rawUnits.length > 60) errs.push('单元超过 60 个');

    // 逐单元服务端复核（禁客户端编造：张数/音频以磁盘真值为准）
    const units = [];
    const noAudio = [];
    for (const u of rawUnits.slice(0, 60)) {
      const up = path.resolve(String(u.path || ''));
      // F1（2026-11-07 作者批）：改 path.relative 口径 —— 允许「源目录=单元目录本身」（拖单本书当源目录的场景，
      // 旧 up.startsWith(dir+sep) 对 up===dir 恒 false → 误杀越界；与扫描接口/纯脚本 l6-run.mjs 三方对齐）
      const rel = path.relative(dir, up);
      if (rel.startsWith('..') || path.isAbsolute(rel)) { errs.push(`单元路径越界（源目录 ${dir} 之外）: ${up}`); continue; }
      if (!L5_DIR_OK(up)) { errs.push(`单元目录不存在: ${up}`); continue; }
      let files = []; try { files = fs.readdirSync(up).filter(f => /\.jpg$/i.test(f)); } catch { /* 忽略 */ }
      if (!files.length) { errs.push(`单元内无 jpg: ${up}`); continue; }
      let mp3 = []; try { mp3 = fs.readdirSync(up).filter(f => /\.mp3$/i.test(f)); } catch { /* 忽略 */ }
      if (!mp3.length) noAudio.push(path.relative(dir, up) || up);
      const name = String(u.name || '').trim(), kw = String(u.kw || '').trim();
      if (!name || !kw) { errs.push(`单元缺名称/关键词: ${path.relative(dir, up)}`); continue; }
      units.push({ key: String(u.key || path.relative(dir, up) || path.basename(up)), path: up, name, kw, expect: files.length, audio: mp3.length ? path.join(up, mp3[0]) : null });
    }
    if (noAudio.length) errs.push(`以下单元缺 mp3（建组必失败，先补齐或取消勾选）: ${noAudio.join('、')}`);
    if (errs.length) return j6(res, 400, { ok: false, error: errs.join('；') });

    // 单飞：开流后到起编排之间的窗口，拒绝并发第二发（l6child 此刻还没置位）
    if (l6child || l6Starting) return j6(res, 409, { ok: false, error: '已有 L6 任务在跑/正在启动，请先停止或等待结束' });
    l6Starting = true;

    // ── Ask2（2026-11-09 作者批）：校验通过即开 NDJSON 流，把「拉起9251 → 换票 → 解析日期目录」逐步推给前端 ──
    //    此前这些是静默同步等待（最坏 ~4min 像卡死）；400/409 仍在开流前返回 JSON，前端 toast 不变。
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    const emit = o => { try { res.write(JSON.stringify(o) + '\n'); } catch {} };
    let spawned = false;                       // 起编排成功后，本函数不再收尾（收尾归 child close）
    const failStream = (stage, code, tail) => {
      l6Starting = false;
      emit({ type: 'error', data: { stage, code, tail } });
      emit({ type: 'exit', data: code });
      emit({ type: 'done', data: { ok: false, exit: code } });
      res.end();
    };

    emit({ type: 'log', data: `[前置] 校验通过 · 端口 ${L6_PORT} 探活…` });
    const ep = await ensurePort({ port: L6_PORT, log: m => emit({ type: 'log', data: m }) });
    if (!ep.ok) return failStream('port', 2, ep.tail);
    emit({ type: 'log', data: ep.launched ? `[前置] ✓ 9251 已自动拉起并就绪` : `[前置] ✓ 9251 已在运行` });

    emit({ type: 'log', data: `[前置] 会话保活 cl-keepalive…` });
    const es = await ensureSession({ port: L6_PORT, log: m => emit({ type: 'log', data: m }) });
    if (!es.ok) return failStream('login', es.code ?? 3, es.tail);
    emit({ type: 'log', data: es.healed ? `[前置] ✓ 会话已自愈续期` : `[前置] ✓ 会话新鲜` });

    emit({ type: 'log', data: `[前置] 解析日期目录 ${special} › ${group} › ${dateDir} …` });
    const r = await runL6Script('cl-getids.mjs', [dateDir], { CL_PORT: L6_PORT, CL_SPECIAL_NAME: special, CL_GROUP_NAME: group }, 60000);
    const ids = String(r.out || '').trim().split(',').map(s => parseInt(s, 10));
    if (!r.ok || ids.length !== 2 || !ids.every(Number.isFinite)) {
      return failStream('getids', r.code ?? 4,
        `日期目录「${dateDir}」解析失败（exit ${r.code ?? '—'}）: ${String(r.err || r.out || '').slice(-500)}（组名写错/日期目录不存在 → 列现有子目录，禁新建）`);
    }
    emit({ type: 'log', data: `[前置] ✓ 日期目录 OK special=${ids[0]} group=${ids[1]}` });

    const run_id = `l6-${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}`;
    spawned = true;
    streamL6Spawn(res, {
      run_id, dir, dateDir, dateISO, special, group, specialId: ids[0], groupId: ids[1],
      cateId: Number(cateId), cateName: cateName || '品精组', port: L6_PORT, timeoutMin, delLocal, dry: p.dry === true, skipUpload: p.skipUpload === true, units
    }, emit);
    } catch (e) {
      // 已开流 → 走 error 事件（j6 会二次 writeHead 抛错）；未开流 → 原 JSON 500
      if (res.headersSent) {
        l6Starting = false;
        try { res.write(JSON.stringify({ type: 'error', data: { stage: 'panel', code: 500, tail: String((e && e.message) || e) } }) + '\n'); res.end(); } catch { /* 忽略 */ }
      } else j6(res, 500, { ok: false, error: String((e && e.message) || e) });
    }
  });
}


// ═══════════ L5/L6 路由分发（2026-11-09 接入主工作台：单入口安全包装，命中返回 true；异常只回 500 不拖垮进程——2026-11-07 根治口径）═══════════
function l5l6Route(req, res, url) {
  try {
    if (req.method === 'GET' && url.pathname === '/api/l5/books') { l5Books(url, res); return true; }
    if (req.method === 'GET' && url.pathname === '/api/l5/foldlist') { l5FoldList(url, res); return true; }   // 项7 P1b：画像目录清单+解析
    if (req.method === 'GET' && url.pathname === '/api/l5/queue') { l5QueueStatus(res); return true; }        // 项8：队列状态+全停闸
    if (req.method === 'POST' && url.pathname === '/api/l5/enqueue') { handleL5Enqueue(req, res); return true; } // 项8：追加入队（三层查重）
    if (req.method === 'POST' && url.pathname === '/api/l5/enqueue-all') { handleL5EnqueueAll(req, res); return true; } // 项8b：一键全画像入队（作者 2026-11-10；dry=只扫不写）
    if (req.method === 'POST' && url.pathname === '/api/l5/queue') { handleL5QueueCtl(req, res); return true; }  // 项8：resume/retryFailed/kick
    if (req.method === 'GET' && url.pathname === '/api/l5/search') { l5Search(url, res); return true; }
    if (req.method === 'GET' && url.pathname === '/api/l5/folders') { l5Folders(url, res); return true; }
    if (req.method === 'GET' && url.pathname === '/api/l5/status') { l5Status(res); return true; }
    if (req.method === 'GET' && url.pathname === '/api/l5/estimate') { l5Estimate(url, res); return true; }
    if (req.method === 'GET' && url.pathname === '/api/l5/log') { l5Log(url, res); return true; }
    if (req.method === 'POST' && url.pathname === '/api/l5/run') { handleL5Run(req, res); return true; }
    if (req.method === 'GET' && url.pathname === '/api/l5/free/presets') { l5FreePresets(res); return true; }   // 2026-11-11 平台免费内容：词表枚举
    if (req.method === 'GET' && url.pathname === '/api/l5/free/queue') { l5FreeQueueStatus(res); return true; }   // 2026-11-12 free 批量队列状态（/api/l5/queue 是 txt 的，禁复用）
    if (req.method === 'POST' && url.pathname === '/api/l5/free/enqueue') { handleL5FreeEnqueue(req, res); return true; }   // 2026-11-12 free 批量入队（三层查重 queued/dup/skip）
    if (req.method === 'POST' && url.pathname === '/api/l5/free/queue') { handleL5FreeQueueCtl(req, res); return true; }   // 2026-11-12 free 队列控制：resume/retryFailed/kick/drop
    if (req.method === 'GET' && url.pathname === '/api/l5/free/progress') {   // 2026-11-12 免费批实时进度（编排器逐本回写 runner/tmp/l5-free-progress.json；404=无在跑批）
      const pp = path.join(PROJECT_ROOT, 'runner', 'tmp', 'l5-free-progress.json');
      try { if (!fs.existsSync(pp)) send(res, 404, JSON.stringify({ ok: false, error: 'no-progress' }), MIME['.json']); else send(res, 200, fs.readFileSync(pp), MIME['.json']); }
      catch (e) { send(res, 500, JSON.stringify({ ok: false, error: String(e.message || e) }), MIME['.json']); }
      return true; // route ownership is independent of send()'s return value
    }
    if (req.method === 'POST' && url.pathname === '/api/l5/free') { handleL5Free(req, res); return true; }       // 2026-11-11 平台免费内容：单本提交
    if (req.method === 'POST' && url.pathname === '/api/l5/retry') { handleL5Retry(req, res); return true; }
    if (req.method === 'POST' && url.pathname === '/api/l5/find') { handleL5Find(req, res); return true; }
    if (req.method === 'POST' && url.pathname === '/api/l5/stop') { try { console.log(`[l5] STOP 请求 from ${req.socket.remoteAddress}`); } catch {} handleL5Stop(res); return true; }   // 2026-11-12 RCA F8：入口留痕（原 stop/pause 零日志 → exit:null 杀手不可指认调用方）
    if (req.method === 'POST' && url.pathname === '/api/l5/pause') { try { console.log(`[l5] PAUSE 请求 from ${req.socket.remoteAddress}`); } catch {} handleL5Pause(res); return true; }
    if (req.method === 'POST' && url.pathname === '/api/l5/clear') { handleL5Clear(req, res); return true; }
    if (req.method === 'POST' && url.pathname === '/api/l5/resume') { handleL5Resume(req, res); return true; }
    if (req.method === 'GET' && url.pathname === '/api/l6/folders') { l6Folders(url, res); return true; }
    if (req.method === 'GET' && url.pathname === '/api/l6/cate') { l6Cate(url, res); return true; }
    if (req.method === 'GET' && url.pathname === '/api/l6/scan') { l6Scan(url, res); return true; }
    if (req.method === 'GET' && url.pathname === '/api/l6/kwcheck') { l6Kwcheck(url, res); return true; }
    if (req.method === 'GET' && url.pathname === '/api/l6/status') { l6Status(res); return true; }
    if (req.method === 'GET' && url.pathname === '/api/l6/log') { l6Log(url, res); return true; }
    if (req.method === 'POST' && url.pathname === '/api/l6/locate') { l6Locate(req, res); return true; }
    if (req.method === 'POST' && url.pathname === '/api/l6/run') { handleL6Run(req, res); return true; }
    if (req.method === 'POST' && url.pathname === '/api/l6/stop') { handleL6Stop(res); return true; }
    if (req.method === 'POST' && url.pathname === '/api/l6/clear') { handleL6Clear(req, res); return true; }
    return false;
  } catch (e) {
    console.error('[panel] L5/L6 请求处理异常: ' + ((e && e.stack) || e));
    try { if (!res.headersSent) send(res, 500, JSON.stringify({ ok: false, error: String((e && e.message) || e) }), MIME['.json']); else res.end(); } catch {}
    return true;
  }
}
/* ═══════════════ L7 · 免费章节链接书（2026-11-11 立项）═══════════════
   输入「链接 + 书名」→ 抓正文（<br/> 分行的纯文本页）→ 本机桌面「免费章节链接书」书名.txt。
   口径（作者 2026-11-11 拍板）：文件名=书名全称去《》；重名自动加序号 书名(2).txt；UTF-8 BOM+CRLF（客户机记事本不乱码）；
   三台客户机各自跑、落本机桌面。与跑书链路无关的独立小工具，不设 L1_PROBE_ALLOW 闸。 */
function l7Dir() {
  return path.join(process.env.USERPROFILE || os.homedir(), 'Desktop', '免费章节链接书');
}
function l7Name(book) {
  return String(book || '').replace(/[《》]/g, '').replace(/[\\/:*?"<>|]/g, '_').trim();
}
function l7PickPath(base) {
  const dir = l7Dir();
  fs.mkdirSync(dir, { recursive: true });            // 文件夹不存在自动建（客户机首跑免手工）
  let p = path.join(dir, base + '.txt');
  if (!fs.existsSync(p)) return p;
  for (let n = 2; n < 1000; n++) {                   // 重名加序号：书名(2).txt、书名(3).txt…
    p = path.join(dir, `${base}(${n}).txt`);
    if (!fs.existsSync(p)) return p;
  }
  return path.join(dir, `${base}(${Date.now()}).txt`);
}
/* ── L7 无关内容清洗（2026-11-12 作者令「这种与正文无关的不需要」；l7-zh-diag3 两本实测）──
   垃圾段结构跨本一致，且**解码前逐字干净**（第1本文件里的乱字=字体解码误伤垃圾行 → 清洗必须放解码前）：
     头：书名行 + `© 本内容版权为知乎及版权方所有，正在受版权保护中`（+无障碍等 UI 行）
     尾：`阅读完整内容可在知乎 APP 搜索` + `「<书名>」` + `手机浏览器扫上方二维码前往 知乎 App` + 2 行推荐书名（**各本不同**）
   四条规则：①硬锚点（阅读完整内容/二维码/知乎 App）命中即从该行起整段截掉，推荐尾巴随段消失；
            ②头部删到第一条像正文的行，③尾部删掉最后一条像正文的行之后的零散行（各限 8 行）；
            ④行级兜底：©版权/无障碍/展开全文/相关推荐 与书名重复行剔除。
   只删不改写；清洗后 <80 字 → 判失败不产文件（宁可报失败也不产垃圾）。*/
function l7CleanLines(lines, book) {
  const HARD = /阅读完整内容|二维码|前往\s*知乎|下载知乎|打开知乎|知乎\s*(APP|App)/;
  const JUNK = /^无障碍$|^©|展开全文|相关推荐|^\s*(点赞|评论|收藏|关注|分享)\s*[:：]?\s*$/;
  const hasPunct = l => /[。！？…；!?;]/.test(l);
  const isBodyHead = l => (l.length >= 12 && hasPunct(l)) || l.length >= 25 || /第[零一二三四五六七八九十百千万0-9]{1,6}[章节回]/.test(l);
  const isBodyTail = l => hasPunct(l);
  let out = (lines || []).map(s => String(s).trim()).filter(Boolean);
  const hi = out.findIndex(l => HARD.test(l));
  if (hi >= 0) out = out.slice(0, hi);                          // 硬锚点：尾部垃圾连同推荐书名整段截掉
  let n = 0; while (out.length && n < 8 && !isBodyHead(out[0])) { out.shift(); n++; }
  let m = 0; while (out.length && m < 8 && !isBodyTail(out[out.length - 1])) { out.pop(); m++; }
  const nm = (book || '').replace(/[《》]/g, '').trim();
  return out.filter(l => !JUNK.test(l) && !(nm && l === nm));
}
/* ── L7 章节号行剔除（2026-11-14 作者令「章节数字要清掉」；知乎/点众两路同口径，快路与渲染档共用）──
   实测形态（电脑D 桌面「免费章节链接书」192 本全量扫描）：整行只写章节号、不带标题——
     `1`…`15`、`01`…`11`、`2.`、`2、`（纯数字/带点顿号）｜`第1章`、`第 4 章`、`第四章`（第N章含空格与中文数字）。
   只整行剔除，行内出现的数字（价格/年龄等正文数字）一律不动；清洗后仍走下方 <80 字判失败闸。*/
function l7StripChapterLines(lines) {
  const CH = /^(?:\d{1,4}[.、．]?|第\s*[0-9一二三四五六七八九十百千]{1,6}\s*[章回节卷])$/;
  return (lines || []).filter(l => !CH.test(String(l).replace(/^\uFEFF/, '')));
}
async function l7Grab(it) {
  const url = String((it && it.url) || '').trim();
  const book = String((it && it.book) || '').trim();
  const forceRender = !!(it && it.render);                       // 调试位：强制走浏览器渲染档
  if (!url || !/^https?:\/\//i.test(url)) return { url, book, error: '链接须 http(s):// 开头' };
  const base = l7Name(book);
  if (!base) return { url, book, error: '书名为空（去掉《》后无内容）' };
  let lines = null, via = 'fetch', fastErr = '', dbg = null;
  if (!forceRender) {                                            // 快路：纯 fetch（免登录纯文本页，如 wqxsw）
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
      if (r.ok) {
        const html = await r.text();
        if (html.length > 5e6) return { url, book, error: '页面过大（>5MB），疑似不是正文页' };
        lines = html.split(/<br\s*\/?>/i).flatMap(s => s.split(/\r?\n/))
          .map(s => s.replace(/<[^>]*>/g, '').replace(/\u00a0/g, ' ').trim()).filter(s => s !== '');
        if (lines.length) lines = l7CleanLines(lines, book);     // 快路同口径清无关内容
        if (!lines.length) { lines = null; fastErr = '快路解析后无正文'; }
      } else {
        fastErr = `快路 HTTP ${r.status}`;
        if (![401, 403, 429].includes(r.status)) return { url, book, error: `抓取失败 HTTP ${r.status}` };
        // 401/403/429=反爬/要登录（如知乎付费专栏）→ 落渲染档兜底，不用快路错误直接判死
      }
    } catch (e) {
      fastErr = '快路网络错误: ' + ((e && e.message) || e);
    }
  }
  if (!lines) {                                                  // 渲染档：日常 Chrome 登录态 + 无头渲染取正文
    let rr = await l7RenderGrab(url);
    if (rr.error) return { url, book, error: (fastErr ? fastErr + '；' : '') + rr.error };
    // 先清无关内容再解码（raw 垃圾段逐字干净、解码会误伤它 → 顺序不能反，见 l7CleanLines 头注）
    if (rr.lines) rr.lines = l7CleanLines(rr.lines, book);
    // 字体反爬解码（2026-11-11 知乎盐选；真路线=字形轮廓比对，名字路线已证无效——字形名被重命名为调包字）：
    //   混淆字形轮廓=真字拷贝 → 光栅化 IoU 比对参考表（l7-fontref.json，思源黑体同源）还原「调包字→原字」。
    //   验证：视觉逐像素一致 + 恒等回归 800/800 + 置换还原 300/300（runner/tmp/l7-fontdec-calib.mjs）。
    if (rr.ff && rr.ff.length && rr.lines) {
      const decMap = await l7DecodeFonts(rr.ff);
      if (decMap && decMap.size) {
        const dec = rr.lines.map(l => [...l].map(ch => decMap.get(ch) || ch).join(''));
        const score = t => { let n = 0; for (const ch of t) if ('的了是我在和有不人'.includes(ch)) n++; return n / Math.max(1, t.length); };
        if (score(dec.join('')) > score(rr.lines.join(''))) { rr.lines = dec; rr.decoded = decMap.size; }
      }
    }
    lines = rr.lines;
    via = 'render';
    dbg = { src: rr.src, ncand: rr.ncand, decoded: rr.decoded || 0, ffN: rr.ffN, fontUrls: rr.fontUrls };
  }
  // 章节号行剔除（2026-11-14 作者令「章节数字要清掉」）：快路与渲染档在此汇合，一处生效两路
  lines = l7StripChapterLines(lines);
  if (!lines || lines.join('').length < 80) return { url, book, error: (fastErr ? fastErr + '；' : '') + '清洗后正文过短（疑为无关内容），未产文件' };
  const text = lines.join('\r\n\r\n') + '\r\n';   // 2026-11-14 作者令「每一行中间要空一行」：行间插空行
  const p = l7PickPath(base);
  fs.writeFileSync(p, '\ufeff' + text, 'utf8');      // BOM 防老记事本乱码
  return { url, book, file: path.basename(p), lines: lines.length, chars: text.length, via, dbg };
}

/* ── L7 浏览器渲染档（2026-11-11 作者拍板：知乎付费专栏等反爬/JS 页 → 用客户日常 Chrome 登录态渲染抓正文）──
   只读抓正文：复制日常 Chrome 登录数据（Local State + Cookies）→ 一次性 scratch profile（runner/tmp 禁同步、
   跑完即删，含登录数据不留存）→ 随机空闲口起无头 Chrome → CDP 取 innerText → 杀进程树。
   不碰日常浏览器本体、不占受管端口体系、无头实例即用即毁。 */
function l7DailyUserData() {
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Google', 'Chrome', 'User Data');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'Google', 'Chrome');
  return path.join(os.homedir(), '.config', 'google-chrome');
}
function l7KillTree(pid) {
  if (!pid) return;
  if (process.platform === 'win32') { try { spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch {} }
  else { try { process.kill(pid, 'SIGKILL'); } catch {} }
}
async function l7FreePort() {
  const net = await import('node:net');
  return new Promise((res, rej) => {
    const srv = net.createServer();
    srv.once('error', rej);
    srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => res(p)); });
  });
}
// 字体反爬解码表（2026-11-11 知乎盐选实锤，两代路线）：
//   ①名字路线【已证无效】：post 表 glyph name 被重命名为调包字（uniXXXX=调包字码位），拿不到原字。
//   ②轮廓路线【现行】：混淆字形轮廓=基础字体（思源黑体）真字拷贝 → l7-fontdec.mjs 光栅化 IoU 比对参考表。
//   多个字体（分段各一个）映射合并；冲突取先到。参考表 runner/assets/l7-fontref.json（l7-buildref.mjs 生成）。
let L7_REF_CACHE = null;
async function l7DecodeFonts(ffB64List) {
  const merged = new Map();
  try {
    const dec = await import('../l7-fontdec.mjs');
    if (!L7_REF_CACHE) {
      const refPath = path.join(PROJECT_ROOT, 'runner', 'assets', 'l7-fontref.json');
      L7_REF_CACHE = JSON.parse(fs.readFileSync(refPath, 'utf8'));
    }
    for (const b64 of ffB64List || []) {
      try {
        const m = dec.decodeFont(Buffer.from(b64, 'base64'), L7_REF_CACHE);
        for (const [k, v] of m) if (!merged.has(k)) merged.set(k, v);
      } catch (e) { console.log('[l7] 字体解码单件失败(不拦其余): ' + ((e && e.message) || e)); }
    }
    console.log(`[l7-fontdec] 字体 ${ffB64List.length} 个，轮廓还原映射 ${merged.size} 条`);
  } catch (e) {
    console.log('[l7-fontdec] 解码器不可用(照存乱字原文): ' + ((e && e.message) || e));
  }
  return merged;
}
// VSS 卷影拷贝（2026-11-11）：日常 Chrome 在跑时独占 Cookies，直读必 EBUSY → 管理员权建临时卷影快照、
//   从快照复制 Cookies 三件套 + Local State 到 scratch、删快照。快照是只读点位，不碰日常浏览器本体。
function l7VssCopy(ud, scratch, profName, cookiesRel) {
  return new Promise(res => {
    const ps = `
$ErrorActionPreference='Stop'
$ud = $env:L7_UD; $dst = $env:L7_DST; $prof = $env:L7_PROF; $rel = $env:L7_REL
$vol = (Split-Path $ud -Qualifier) + '\\'
$r = (Get-WmiObject -List Win32_ShadowCopy).Create($vol, 'ClientAccessible')
if ($r.ReturnValue -ne 0) { Write-Output ('VSSFAIL create=' + $r.ReturnValue); exit 1 }
$sc = Get-WmiObject Win32_ShadowCopy | Where-Object { $_.ID -eq $r.ShadowID }
$root = $sc.DeviceObject
try {
  $tail = $ud.Substring(2)   # 去盘符 'C:'
  $srcRoot = $root + $tail
  $srcBase = Join-Path (Join-Path $srcRoot $prof) $rel
  $dstBase = Join-Path (Join-Path $dst 'Default') $rel
  New-Item -ItemType Directory -Force -Path (Split-Path $dstBase -Parent) | Out-Null
  Copy-Item (Join-Path $srcRoot 'Local State') (Join-Path $dst 'Local State') -Force
  foreach ($f in @('','-wal','-journal')) {
    if (Test-Path ($srcBase + $f)) { Copy-Item ($srcBase + $f) ($dstBase + $f) -Force }
  }
  Write-Output 'VSSOK'
} catch {
  Write-Output ('VSSFAIL copy=' + $_.Exception.Message)
} finally {
  try { $sc.Delete() } catch {}
}`;
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
      env: { ...process.env, L7_UD: ud, L7_DST: scratch, L7_PROF: profName, L7_REL: cookiesRel },
      windowsHide: true,
    });
    let out = '', err = '';
    child.stdout.on('data', c => out += c);
    child.stderr.on('data', c => err += c);
    const to = setTimeout(() => { try { child.kill(); } catch {} res({ ok: false, error: 'VSS 超时(90s)' }); }, 90000);
    child.on('close', () => {
      clearTimeout(to);
      res({ ok: /VSSOK/.test(out), err: (out + ' ' + err).slice(-400) });
    });
  });
}
async function l7RenderGrab(url) {
  const { CHROME } = await import('../chrome-path.mjs');
  const scratch = path.join(PROJECT_ROOT, 'runner', 'tmp', 'l7-render-profile');
  const ud = l7DailyUserData();
  let cookiesSrc = null, cookiesProf = null, bestM = 0;
  try {
    const dirs = ['Default', ...fs.readdirSync(ud).filter(d => /^Profile /.test(d))];   // 多 profile 取最近用过的
    for (const d of dirs) {
      const pd = path.join(ud, d);
      // 双布局探测（2026-11-12 电脑D 实锤：Chrome 156/Linux 全 profile 无 Network/ 目录，cookies 落根级
      //   <prof>/Cookies；Win/mac/常规 Linux 落 <prof>/Network/Cookies）——两处都探，取最近用过的那一个。
      for (const f of [path.join(pd, 'Network', 'Cookies'), path.join(pd, 'Cookies')]) {
        try { const st = fs.statSync(f); if (st.mtimeMs > bestM) { bestM = st.mtimeMs; cookiesSrc = f; cookiesProf = pd; } } catch {}
      }
    }
  } catch {}
  const stateSrc = path.join(ud, 'Local State');
  if (!cookiesSrc || !fs.existsSync(stateSrc)) return { error: `未找到日常 Chrome 登录数据（${ud}），请先在本机 Chrome 登录目标站点` };
  // Windows 坑（2026-11-11 EBUSY 实锤）：日常 Chrome 在跑时**独占** Cookies（防 cookie 被偷），直读/CopyFile/robocopy 全被拒；
  //   双路：①直读（Chrome 没开时最快）→ ②VSS 卷影快照读（管理员权，快照一致性高，不碰日常浏览器本体）。
  const copyLive = async (src, dst, tries = 3) => {
    let last;
    for (let i = 0; i < tries; i++) {
      try { fs.writeFileSync(dst, fs.readFileSync(src)); return; }
      catch (e) { last = e; if (i < tries - 1) await new Promise(r => setTimeout(r, 400)); }
    }
    throw last;
  };
  const profName = cookiesProf ? path.basename(cookiesProf) : 'Default';                // 'Default' | 'Profile N'
  const cookiesRel = cookiesProf ? path.relative(cookiesProf, cookiesSrc) : path.join('Network', 'Cookies');   // 按源布局同构落 scratch
  let copied = false;
  try {
    fs.rmSync(scratch, { recursive: true, force: true });
    const dstCookies = path.join(scratch, 'Default', cookiesRel);                       // 渲染实例恒用 scratch 的 Default profile
    fs.mkdirSync(path.dirname(dstCookies), { recursive: true });
    fs.writeFileSync(path.join(scratch, 'Local State'), fs.readFileSync(stateSrc));
    await copyLive(cookiesSrc, dstCookies);
    for (const suf of ['-wal', '-journal']) {
      try { await copyLive(cookiesSrc + suf, dstCookies + suf, 2); } catch {}
    }
    copied = true;
  } catch (e) {
    console.log(`[l7] 直读登录数据失败(${e.code || e.message}) → 转 VSS 卷影拷贝`);
  }
  if (!copied) {                                               // ②VSS：管理员权卷影快照，绕开独占锁
    const v = await l7VssCopy(ud, scratch, profName, cookiesRel);
    if (!v.ok) return { error: `登录数据复制失败（直读被锁 + VSS 亦失败）：${v.error || v.err || ''}。可先完全关闭日常 Chrome 再试` };
  }

  const port = await l7FreePort();
  let child = null, ws = null;
  try {
    child = spawn(CHROME, [
      '--headless=new', `--user-data-dir=${scratch}`, `--remote-debugging-port=${port}`,
      '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--disable-extensions',
      '--disable-blink-features=AutomationControlled',                     // 反识别（2026-11-11 知乎风控）
      '--hide-scrollbars', '--mute-audio', 'about:blank',
    ], { stdio: 'ignore' });
    let tab = null;
    for (let i = 0; i < 40 && !tab; i++) {                       // ≤20s 等调试口就绪
      await new Promise(r => setTimeout(r, 500));
      try {
        const r = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) });
        tab = (await r.json()).find(t => t.type === 'page') || null;
      } catch {}
    }
    if (!tab) return { error: '渲染实例未就绪（Chrome 启动超时）' };
    ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((res, rej) => {
      ws.addEventListener('open', res);
      ws.addEventListener('error', () => rej(new Error('CDP 连接失败')));
    });
    let seq = 0; const pend = new Map(); const fontB64 = []; const fontUrls = [];
    ws.addEventListener('message', ev => {
      const m = JSON.parse(String(ev.data));
      if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
      if (m.method === 'Network.requestWillBeSent') {                  // 字体反爬解码素材：字体请求网络层截获
        const u = String((m.params.request && m.params.request.url) || '');
        const mm = u.match(/^data:font\/[^,]*,([A-Za-z0-9+/=]+)/i);
        if (mm && !fontB64.includes(mm[1])) fontB64.push(mm[1]);
        else if (/\.(woff2?|ttf|otf)(\?|$)/i.test(u) && !fontUrls.includes(u)) fontUrls.push(u);
      }
    });
    const cdp = (method, params = {}) => new Promise((res, rej) => {
      const id = ++seq;
      pend.set(id, m => m.error ? rej(new Error(m.error.message)) : res(m.result));
      ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => { if (pend.has(id)) { pend.delete(id); rej(new Error('CDP 超时: ' + method)); } }, 30000);
    });
    await cdp('Network.enable');
    await cdp('Page.enable');
    await cdp('Runtime.enable');
    // 反识别补丁（2026-11-11 知乎 account/unhuman 风控实锤）：抹 webdriver 痕迹，降低无头被拦概率
    await cdp('Page.addScriptToEvaluateOnNewDocument', {
      source: `Object.defineProperty(navigator,'webdriver',{get:()=>undefined});
        Object.defineProperty(navigator,'plugins',{get:()=>[1,2,3,4,5]});
        Object.defineProperty(navigator,'languages',{get:()=>['zh-CN','zh','en']});
        window.chrome = { runtime: {} };`,
    }).catch(() => {});
    // 取文在前（2026-11-11 实测：滚屏后懒加载会把最长容器让位给评论/推荐区，正文反而取不到——先取文再滚）
    const grabBody = () => cdp('Runtime.evaluate', {
      expression: `(() => {
        const sels = ['.Post-RichText', '.RichText', 'article', 'main', '.Post-Main', '.ColumnPage'];
        let best = '';
        for (const s of sels) for (const el of document.querySelectorAll(s)) { const t = el.innerText || ''; if (t.length > best.length) best = t; }
        if (best.trim().length < 100 && document.body) best = document.body.innerText || '';
        // 字体反爬自愈（2026-11-11 知乎盐选实锤）：DOM 文本可能是调包乱字，JS 数据层常存原文——
        //   多源候选按「常用字频率」择优（原文含 的/了/是/我/在 高频；调包文本不含）。
        const cands = [best];
        const st = window.__INITIAL_STATE__;
        if (st) {
          const seen = new Set();
          (function walk(o, d) {
            if (d > 6 || !o || typeof o !== 'object' || seen.has(o)) return;
            seen.add(o);
            for (const k in o) {
              const v = o[k];
              if (typeof v === 'string' && v.length > 200 && /\\p{Script=Han}/u.test(v)) cands.push(v);
              else walk(v, d + 1);
            }
          })(st, 0);
        }
        const score = t => { let n = 0; for (const ch of t) if ('的了是我在和有不人'.includes(ch)) n++; return n / Math.max(1, t.length); };
        cands.sort((a, b) => score(b) - score(a));
        // 字体反爬解码素材（2026-11-11）：抠 @font-face 的 src（含 data: 内联 base64），供 node 侧解 cmap 还原调包字
        const ff = [];
        try {
          for (const ss of document.styleSheets) {
            try { for (const r of ss.cssRules) { if (r instanceof CSSFontFaceRule) { const s = r.style.getPropertyValue('src') || ''; const m = s.match(/base64,([A-Za-z0-9+/=]+)/); if (m) ff.push(m[1]); } } } catch {}
          }
        } catch {}
        for (const el of document.querySelectorAll('style')) {
          const m = (el.textContent || '').match(/base64,([A-Za-z0-9+/=]{1000,})/g) || [];
          for (const x of m) ff.push(x.replace(/^base64,/, ''));
        }
        return { href: location.href, text: best, pick: cands[0] || best, ncand: cands.length, ff: ff.slice(0, 4) };
      })()`,
      returnByValue: true,
    });
    // 取文窗口 + 重试（2026-11-12 两次零写入探针实锤 l7-zh-diag2.mjs）：正文在页面完成时 0s 即已在
    //   DOM（4186 字），但知乎 market/付费专栏页约 1~2s 后被页面自身脚本跳到 about:blank → 必须立刻抓；
    //   旧「等 complete + 1.5s」与「等就绪」两种等法都只会取到空壳，即原「渲染完成但正文过短」真因。
    //   就绪判定 = href 合法(非 about:/chrome-error:) + body 正文 ≥150 字（>8s 后放宽到 ≥80，
    //   照顾短免费章）→ 立即取文；取空或页面先被跳走 → 重导航重试（≤3 次、30s/次），仍失败才判错。
    let ex = null, val = null;
    for (let att = 0; att < 3 && !ex; att++) {
      await cdp('Page.navigate', { url }).catch(() => {});
      const t0 = Date.now();
      while (Date.now() - t0 < 30000) {
        let ok = false;
        try {
          const rr = await cdp('Runtime.evaluate', { expression: `JSON.stringify({href:location.href,len:(document.body?document.body.innerText:0).length})`, returnByValue: true });
          const v0 = JSON.parse(rr.result.value || '{}');
          const n = v0.len || 0, el = Date.now() - t0;
          ok = !!v0.href && !/^(about:|chrome-error:)/i.test(v0.href) && (n >= 150 || (el > 8000 && n >= 80));
        } catch {}
        if (ok) {
          const e2 = await grabBody().catch(() => null);
          const v = e2 && e2.result && e2.result.value;
          if (v && String(v.text || '').trim().length >= 80 && !/^(about:|chrome-error:)/i.test(String(v.href || ''))) { ex = e2; val = v; break; }
        }
        await new Promise(r => setTimeout(r, 150));
      }
    }
    if (!ex) return { error: '渲染未取到正文（页面加载后即被跳转或持续空白），请稍后重试或换网络再试' };
    const href = String(val.href || ''), text = String(val.text || '');
    const pickRaw = String(val.pick || text);
    // 字体反爬解码素材（2026-11-11 知乎盐选）：混淆字体按段懒加载——取文后滚全页触发全部字体落网
    for (let i = 0; i < 15; i++) {
      await cdp('Runtime.evaluate', { expression: 'window.scrollBy(0, window.innerHeight*0.9)' }).catch(() => {});
      await new Promise(r => setTimeout(r, 600));
    }
    await new Promise(r => setTimeout(r, 1500));
    if (/\/signin|\/login|unhuman|captcha|verify/i.test(href)) return { error: `登录态失效或触发验证（页面跳到 ${href.slice(0, 80)}），请稍后重试或在日常 Chrome 重新登录该站点` };
    const lines = pickRaw.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    if (lines.join('').length < 80) return { error: '渲染完成但正文过短（疑似未登录或无权查看，如专栏未购买），请确认日常 Chrome 已登录且能正常打开该页' };
    return { lines, via: 'render', src: pickRaw === text ? 'dom' : 'state', ncand: val.ncand, ff: [...fontB64, ...(val.ff || [])].slice(0, 4), ffN: fontB64.length + (val.ff || []).length, fontUrls: fontUrls.slice(0, 4) };
  } catch (e) {
    return { error: '渲染失败: ' + ((e && e.message) || e) };
  } finally {
    try { if (ws) ws.close(); } catch {}
    l7KillTree(child && child.pid);
    try { fs.rmSync(scratch, { recursive: true, force: true }); } catch {}   // 含登录数据，用完即删
  }
}

let portCleanupRunning = false;
const portCleanupBusy = () => live.size || current || L1C.active || l4Active || l4Busy.size ||
  L4_RECOVERY_ACTIVE.size || accsetOperations || ACC_PROBE_BUSY.size || NB_ING.jobs.size || NB_VRF.running || L8_AUTO.inFlight();

function listeningPorts() {
  const command = 'Get-NetTCPConnection -State Listen -ErrorAction Stop | Select-Object LocalAddress,LocalPort,OwningProcess | ConvertTo-Json -Compress';
  return new Promise((resolve, reject) => execFile('powershell.exe', ['-NoProfile','-NonInteractive','-Command',command],
    {windowsHide:true,timeout:15000,maxBuffer:1024*1024}, (error, stdout) => {
      if (error) return reject(error);
      try { resolve([JSON.parse(stdout || '[]')].flat()); } catch (e) { reject(e); }
    }));
}
function portSessionReferences(key, record) {
  const account = record.servedAccount;
  const entries = [...bSetsList(account,'std'), ...bSetsList(account,'nb')];
  return entries.filter(entry => sessionReferences([entry], (plat, slot, user, pass, acc) =>
    loginTestKey(plat,slot,user,pass,acc,platformLoginScope(entry,plat))).has(key) ||
    sessionReferences([entry], loginTestKey).has(key)).map(entry => entry.id);
}
function sessionPortStatus(key, record, references) {
  if (record.port === PORT || record.port === +(process.env.L1_REDIS_PORT || 16379)) return '工作台服务';
  if ([...LOGIN_TEST_SESSIONS].some(([otherKey,other])=>otherKey!==key &&
      (other.port===record.port || other.profile===record.profile))) return '多个会话登记共用端口或浏览器';
  if (references.length) return '投放档引用';
  if (record.closing || LOGIN_TEST_USES.get(key) || LOGIN_TEST_ACTIVE.has(record.profile) ||
      ACC_PROBE_BUSY.has(record.plat) || leaseActive('port:' + record.port)) return '会话在用';
  if (!retiredPortSessions.has(key) && !(record.createdAt < ka.bootAt)) return '本次启动后的会话或草稿';
  if (record.shared || record.mode === 'automatic' || !String(record.profile || '').startsWith('credtest-')) return '受保护会话';
  return '';
}
async function scanPortCleanup(inventory) {
  const rows = [];
  const claimed = new Set();
  const add = async (record, references, kind, reason, verify) => {
    const matches = inventory.filter(item => item.LocalPort === record.port);
    for (const item of matches) claimed.add(item);
    const pid = record.chromePid;
    const conflicting = matches.some(item => item.OwningProcess !== pid);
    if (conflicting || (matches.length && !(await verify()))) reason = '进程归属无法确认';
    rows.push({port:record.port,pid,platform:record.plat || record.platform,references,kind,
      listening:matches.length > 0,reason:reason || '可回收',reclaimable:!reason});
  };
  for (const [key, record] of LOGIN_TEST_SESSIONS) {
    if (record.mode === 'automatic') continue;
    const references = portSessionReferences(key, record);
    await add(record,references,'session',sessionPortStatus(key,record,references),()=>ownsLoginTestProcess(record));
  }
  for (const worker of ACCOUNT_SESSIONS.workerRecords.values()) {
    if (!inventory.some(item => item.LocalPort === worker.port)) continue;
    const reason = ACCOUNT_SESSIONS.idleEligible(worker) && !leaseActive('port:' + worker.port) ? '' : '共享执行位尚未达到空闲回收条件';
    await add(worker,[],'worker',reason,()=>ACCOUNT_SESSIONS.owns(worker,{adopt:false}));
  }
  for (const item of inventory) {
    if (claimed.has(item)) continue;
    const service = item.LocalPort === PORT ? 'Panel' : item.LocalPort === +(process.env.L1_REDIS_PORT || 16379) ? '本机认证服务' : '';
    rows.push({port:item.LocalPort,pid:item.OwningProcess,address:item.LocalAddress,kind:service ? 'service' : 'external',
      platform:service,references:[],listening:true,reason:service ? '工作台服务' : '未登记或外部进程',reclaimable:false});
  }
  return rows.sort((a,b)=>a.port-b.port);
}
async function closeOwnedPort(record, verify) {
  if (!(await verify())) return false;
  const page = await connectSessionBrowser(record.port);
  try {
    if (!(await verify())) return false;
    await page.send('Browser.close').catch(()=>{});
  } finally { page.close(); }
  for (let n=0; n<20 && await loginTestAlive(record.port); n++) await new Promise(resolve=>setTimeout(resolve,200));
  return !(await listeningPorts()).some(item => item.LocalPort === record.port);
}
async function reclaimPort(row) {
  const choice = row.kind === 'session'
    ? [...LOGIN_TEST_SESSIONS].find(([,r])=>r.port===row.port && r.chromePid===row.pid)
    : [...ACCOUNT_SESSIONS.workerRecords.values()].find(r=>r.port===row.port && r.chromePid===row.pid);
  if (!choice || portCleanupBusy()) return '状态已变化';
  const [key, record] = row.kind === 'session' ? choice : [null,choice];
  if (key && sessionPortStatus(key,record,portSessionReferences(key,record))) return '会话状态已变化';
  const keys = ['port:' + row.port, key ? 'accset:' + record.servedAccount : 'session-worker:' + record.profile];
  const leases = acquireLeases(keys,{purpose:'port-cleanup'});
  if (!leases) return '端口或会话已占用';
  try {
    if (portCleanupBusy() || (key && (LOGIN_TEST_SESSIONS.get(key) !== record ||
        portSessionReferences(key,record).length || LOGIN_TEST_USES.get(key) || LOGIN_TEST_ACTIVE.has(record.profile))) ||
        (!key && !ACCOUNT_SESSIONS.idleEligible(record))) return '状态已变化';
    if (key) record.closing = true;
    const matches = (await listeningPorts()).filter(item=>item.LocalPort===row.port);
    if (matches.some(item=>item.OwningProcess!==row.pid)) return '进程归属已变化';
    const verify = async () => {
      const owned = key ? await ownsLoginTestProcess(record) : await ACCOUNT_SESSIONS.owns(record,{adopt:false});
      return owned && !portCleanupBusy() && (key ? !LOGIN_TEST_USES.get(key) &&
        !LOGIN_TEST_ACTIVE.has(record.profile) && !portSessionReferences(key,record).length
        : ACCOUNT_SESSIONS.idleEligible(record));
    };
    if (matches.length && !(await closeOwnedPort(record,verify)))
      return '未确认端口释放';
    if (key) {
      LOGIN_TEST_SESSIONS.delete(key);
      retiredPortSessions.delete(key);
      ka.seenAlive.delete(key);
      ka.miss.delete(key);
    } else ACCOUNT_SESSIONS.cancel(record.profile);
    console.log('[port-cleanup]', JSON.stringify({port:row.port,pid:row.pid,platform:row.platform}));
    return '';
  } finally {
    if (key && LOGIN_TEST_SESSIONS.get(key) === record) delete record.closing;
    for (const lease of leases) releaseLease(lease);
  }
}
const desktopStopFile = windowsCustomer && process.env.YIFEN_DESKTOP_STOP_FILE;
const handleDesktopExit = desktopStopFile && desktopExitHandler(PORT,
  () => portCleanupRunning || portCleanupBusy(),
  busy => fs.writeFileSync(desktopStopFile, busy ? 'busy' : 'idle', {flag:'wx', mode:0o600}));
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (handleDesktopExit && handleDesktopExit(req,res,url)) return;
  res.corsOrigin = String(req.headers.origin || ''); // 总控页跨机调用（CORS 闸见 send()）
  if (req.method === 'OPTIONS') return send(res, 204, ''); // 预检（POST application/json 先发 OPTIONS）
  if (req.method === 'GET' && url.pathname === '/platforms.js') {
    return send(res, 200, fs.readFileSync(path.join(PANEL_DIR, 'platforms.js')), MIME['.js']);
  }
  if (productFeatures.desktopSetup && url.pathname === '/api/desktop-setup') {
    import('./desktop-setup.mjs').then(m=>m.desktopSetup(req,res,L4_ACCS,PORT)).catch(()=>send(res,500,'本机参数服务不可用'));
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/ping') {
    return send(res, 200, JSON.stringify({ ok: true, port: PORT, build: PANEL_BUILD, desktopProtocol: windowsCustomer && productFeatures.desktopSetup ? 1 : 0, pid: process.pid, buildScope: PANEL_BUILD_INFO.buildScope, buildFiles: PANEL_BUILD_INFO.buildFiles, busy: { l1: live.size, l4: l4Busy.size, accsets: accsetOperations, l8Auto: Number(L8_AUTO.inFlight()) } }), MIME['.json']);
  }
  if (req.method === 'GET' && url.pathname === '/api/account-compat') {
    return send(res, 200, JSON.stringify(accountArchiveReport()), MIME['.json']);
  }
  if ((req.method === 'POST' && ['/api/run', '/api/jz1', '/api/l1out', '/api/l4', '/api/l4/schedule', '/api/l4/recover', '/api/l4/revalidate', '/api/l4/reset-axis', '/api/l1params', '/api/accsets'].includes(url.pathname)) ||
      (req.method === 'GET' && url.pathname === '/api/l1params')) {
    const { issues } = accountArchiveReport(false);
    if (issues.length) return send(res, 409, JSON.stringify({ ok: false, error: 'account-archives-not-ready', issues }), MIME['.json']);
  }
  if (l5l6Route(req, res, url)) return;   // 2026-11-09 L5/L6 素材流水线路由（单入口安全包装）
  if (req.method === 'POST' && url.pathname === '/api/run') return handleRun(req, res);
  if (req.method === 'POST' && url.pathname === '/api/stop') {
    orangeStopGeneration++;
    l1StopGeneration++;
    for (const c of live) { try { c.kill('SIGTERM'); } catch {} }   // 2026-11-09 多路并行：全杀（原单 current）
    live.clear();
    if (current) { try { current.kill('SIGTERM'); } catch {} current = null; }
    return send(res, 200, JSON.stringify({ ok: true }), MIME['.json']);
  }
  // L1 三参数真源：读 / 写 runner/l1-params.json（矩阵页）
  if (req.method === 'GET' && url.pathname === '/api/l1params') {
    return send(res, 200, JSON.stringify(l1ParamsRead()), MIME['.json']);
  }
  if (req.method === 'POST' && url.pathname === '/api/l1params') {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 2e6) req.destroy(); });
    req.on('end', () => {
      let body; try { body = JSON.parse(raw); } catch { return send(res, 400, JSON.stringify({ error: 'bad json' }), MIME['.json']); }
      return send(res, 200, JSON.stringify(l1ParamsWrite(body)), MIME['.json']);
    });
    return;
  }
  // 2026-11-14 B·常规投放账户档（作者令「L1网页用户自主增加投放账户」）：注册表读 / 写 runner/acc-sets.json
  //   GET=只读注册表（jz1 池单选条 + 档管理面板渲染）；POST op=save（建/改档，含 bid-1 原配置）|delete（指定档位，保留历史和台账）
  //   写路径真源 accSetsSave：写前重读磁盘最新 → 域校验（id/E段/尾标/策略名标/8平台形状/池≥50唯一）→ 原子写 → 弃缓存
  const wechatIngestEntries = () => L4_ACC().filter(accSetsSupported).flatMap(acc =>
    ['std','nb'].flatMap(chain=>bSetsList(acc,chain))).filter(entry=>!entry.builtin && entry.route==='wechat')
    .map(entry=>({id:entry.id,acc:entry.acc,name:entry.loginName || entry.name,revision:entry.revision,enabled:entry.libIn===true}));
  if (req.method === 'GET' && url.pathname === '/api/wechat-ingest-settings') {
    if (!windowsCustomer || !CUSTOMER_PANEL || !/^(?:localhost|127\.0\.0\.1):\d+$/.test(req.headers.host || ''))
      return send(res,404,'{}',MIME['.json']);
    try { return send(res,200,JSON.stringify({ok:true,entries:wechatIngestEntries()}),MIME['.json']); }
    catch { return send(res,500,JSON.stringify({ok:false,note:'无法读取投放档'}),MIME['.json']); }
  }
  if (req.method === 'GET' && url.pathname === '/api/accsets') {
    const account = String(url.searchParams.get('acc') || L4_ACC().find(accSetsSupported) || '');
    if (!accSetsSupported(account) || !L4_ACC().includes(account)) return send(res, 400, JSON.stringify({ ok: false, error: 'account-not-served' }), MIME['.json']);
    try {
      if (url.searchParams.get('view') === 'choices') {
        const choices = ['std','nb'].flatMap(chain => bSetsList(account, chain).map(entry => ({
          value: chain + ':' + entry.id, label: entry.loginName || entry.name || entry.id,
          operator: entry.deliveryPreset?.operatorName || ''
        })));
        res.setHeader('Cache-Control', 'no-store');
        return send(res, 200, JSON.stringify({ ok:true, choices }), MIME['.json']);
      }
      res.setHeader('Cache-Control', 'no-store');
      return send(res, 200, JSON.stringify({ ok: true, acc: account, plats: accSetPlatforms(account), templatePlats: accSetTemplatePlatforms(), builtin: B_BUILTIN, setNameHint: { std: '常规-<面板>', nb: 'NB-<面板>' }, sets: bSetsList(account, 'std'), nbSets: bSetsList(account, 'nb'), credDraft: credDraftRead(account), reservedIds: [], reservedSuffixes: [] }), MIME['.json']);
    } catch (error) { console.error('[accsets] read refused: ' + String(error?.code || 'registry-invalid')); return send(res, 200, JSON.stringify({ ok: false, error: 'acc-set-registry-invalid', note: '本机账户档损坏或不可读，未回落为空表' }), MIME['.json']); }
  }
  if (req.method === 'POST' && url.pathname === '/api/accsets') {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 2e6) req.destroy(); });
    req.on('end', async () => {
      let body; try { body = JSON.parse(raw); } catch { return send(res, 400, JSON.stringify({ error: 'bad json' }), MIME['.json']); }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return send(res, 400, JSON.stringify({ ok: false, error: 'bad-json' }), MIME['.json']);
      const account = String(body.entry?.acc || body.acc || L4_ACC().find(accSetsSupported) || '');
      const diagnostic = beginAccsetDiagnostic(PROJECT_ROOT, { account, op: body.op, plat: body.plat, slot: body.slot });
      res.accsetDiagnostic = diagnostic;
      if (!accSetsSupported(account) || !L4_ACC().includes(account)) return send(res, 400, JSON.stringify({ ok: false, error: 'account-not-served' }), MIME['.json']);
      const op = String(body.op || '');
      const probeLock = op === 'logout-zh' ? '知乎' : op === 'logout-jz' ? '九州' : ['probe', 'testlogin'].includes(op) ? String(body.plat || '') : '';
      if (probeLock === '凤凰网' && fhL1Busy) return send(res,200,JSON.stringify({ok:false,error:'l1-busy',note:'凤凰网正在建链，请等待本次完成后再测试登录或获取候选'}),MIME['.json']);
      if (probeLock && ACC_PROBE_BUSY.has(probeLock)) return send(res, 200, JSON.stringify({ ok: false, error: 'probe-busy', note: '该平台正在登录或探针，请等待本次结束' }), MIME['.json']);
      if (probeLock) ACC_PROBE_BUSY.add(probeLock);
      let mutationLeases = []; const portLeases = new Map(), sessionUses = [];
      const requestWork = { account, kind: 'accset-' + op, releases: [], ports: new Map() };
      let workReleasePromise, probeLockReleased = false;
      const releaseProbeLock = () => {
        if (!probeLockReleased) { probeLockReleased = true; if (probeLock) ACC_PROBE_BUSY.delete(probeLock); }
      };
      const drainWorkReleases = () => {
        if (!workReleasePromise) {
          const releases = requestWork.releases.splice(0).reverse();
          workReleasePromise = Promise.resolve().then(async () => {
            let failed = false;
            for (const release of releases) { try { await release(); } catch { failed = true; } }
            if (failed) throw new Error('session-release-failed');
          });
        }
        return workReleasePromise;
      };
      portLeases._scope = requestWork;
      const cleanupCandidates = [...LOGIN_TEST_SESSIONS].filter(([, record]) => body.ownerDraft && record.ownerDraft === body.ownerDraft);
      try {
        if (['save', 'save-credentials', 'save-platform', 'load-cid-awemes', 'save-cid', 'save-orange-seed', 'rename-cid', 'delete-cids', 'delete', 'renew-lib', 'logout-zh', 'logout-jz', 'set-wechat-ingest'].includes(op)) {
          const entryId = String(body.entry?.id || body.id || '');
          assertAccSetRevision(entryId, account, ['save', 'save-credentials', 'save-platform', 'load-cid-awemes', 'save-cid', 'save-orange-seed'].includes(op) ? body.entry?.revision : body.revision);
          if (live.size || current || l4Busy.size || L1C.active) throw new Error('panel-running：存在在途任务，本次未登录、未探针、未保存');
          const ports = []; // save/probe must not reserve or mutate production browser ports
          const acquired = acquireLeases(['accset:' + account, ...ports.filter(Boolean).map(p => 'port:' + p)], { purpose: 'accset-' + op });
          if (!acquired) throw new Error('port-busy：该账户档或生产端口由其他操作占用，本次未执行');
          mutationLeases = acquired; accsetOperations++;
          if (ports.some(p => l5PortBusy(+p))) throw new Error('l5-busy：相关生产端口有L5作业在途，本次未执行');
          if (leasePrefixActive('l1:' + account + ':') || leasePrefixActive('work:' + account + ':')) throw new Error('work-busy：该账户存在建链/入库/策略/缓存作业，本次未执行');
          for (const lease of acquired) if (lease.key.startsWith('port:')) { const p = Number(lease.key.slice(5)); portLeases.set(p, lease); l4CancelIdle(p); }
        }

        if (op === 'set-wechat-ingest') {
          if (!windowsCustomer || !CUSTOMER_PANEL || req.headers['x-workbench-session'] !== 'wechat-ingest' ||
              req.headers.origin !== 'http://' + req.headers.host || !/^(?:localhost|127\.0\.0\.1):\d+$/.test(req.headers.host || ''))
            return send(res,403,'{}',MIME['.json']);
          if (typeof body.enabled !== 'boolean') throw Error('请选择入库状态');
          accSetsSave({id:body.id,acc:account},{expectedRevision:body.revision,customer:true,wechatIngestEnabled:body.enabled});
          return send(res,200,JSON.stringify({ok:true,entries:wechatIngestEntries()}),MIME['.json']);
        }
        if (op === 'logout-jz') {
          if (!CUSTOMER_PANEL || req.headers['x-workbench-session'] !== 'logout' || req.headers.origin !== 'http://' + req.headers.host)
            return send(res,403,'{}',MIME['.json']);
          const entry = bSetOf(body.id,account);
          if (!entry || entry.builtin) throw Error('请先选择投放账户');
          const key = entry.plats?.九州?.sessionKey;
          const record = key && LOGIN_TEST_SESSIONS.get(key);
          if (record) {
            if (record.plat !== '九州' || record.servedAccount !== account) throw Error('九州会话归属不符');
            if (record.closing || LOGIN_TEST_USES.get(key) || LOGIN_TEST_ACTIVE.has(record.profile)) throw Error('九州会话正在使用，请稍后退出');
            holdWorkPort(record.port,null,requestWork);
          }
          accSetsSave(entry,{expectedRevision:body.revision,customer:true,logoutJz:true});
          if (record && !portSessionReferences(key,record).length) retiredPortSessions.add(key);
          return send(res,200,JSON.stringify({ok:true,sets:bSetsList(account,'std'),nbSets:bSetsList(account,'nb')}),MIME['.json']);
        }
        if (op === 'logout-zh') {
          if (!CUSTOMER_PANEL || req.headers['x-workbench-session'] !== 'logout' || req.headers.origin !== 'http://' + req.headers.host)
            return send(res,403,'{}',MIME['.json']);
          const entry = bSetOf(body.id,account);
          if (!entry || entry.builtin) throw Error('请先选择投放账户');
          const keys = new Set();
          for (const pair of [entry.loginPlatforms?.知乎, entry.plats?.知乎]) {
            if (pair?.account && pair.password) keys.add(await resolveLoginTestKey('知乎','',pair.account,pair.password,account,entry.id));
          }
          for (const key of keys) {
            const record = LOGIN_TEST_SESSIONS.get(key);
            if (!record) continue;
            if (record.plat !== '知乎' || record.servedAccount !== account) throw Error('知乎会话归属不符');
            if (record.closing || LOGIN_TEST_USES.get(key) || LOGIN_TEST_ACTIVE.has(record.profile)) throw Error('知乎会话正在使用，请稍后退出');
            holdWorkPort(record.port,null,requestWork);
          }
          accSetsSave(entry,{expectedRevision:body.revision,customer:true,logoutZh:true});
          let cleanupPending = false;
          try { refreshSessionReferences(account); } catch { cleanupPending = true; }
          for (const key of cleanupPending ? [] : keys) {
            const record = LOGIN_TEST_SESSIONS.get(key);
            if (!record || record.savedReferences?.length) continue;
            try {
              LOGIN_TEST_SESSIONS.delete(key);
              removeZhTicket(PROJECT_ROOT,key);
              if ([...LOGIN_TEST_SESSIONS.values()].some(other => other.profile === record.profile)) continue;
              if (await loginTestAlive(record.port)) {
                if (!(await ownsLoginTestProcess(record))) { cleanupPending = true; continue; }
                const page = await connectSessionPage(record.port);
                try {
                  if (!(await ownsLoginTestProcess(record))) { cleanupPending = true; continue; }
                  await page.send('Browser.close').catch(()=>{});
                } finally { page.close(); }
                for (let n=0; n<20 && await loginTestAlive(record.port); n++) await new Promise(resolve=>setTimeout(resolve,200));
                if (await loginTestAlive(record.port)) { cleanupPending = true; continue; }
              }
              if (!removeLoginTestProfile(record.profile)) cleanupPending = true;
            } catch { cleanupPending = true; }
          }
          return send(res,200,JSON.stringify({ok:true,cleanupPending,sets:bSetsList(account,'std'),nbSets:bSetsList(account,'nb')}),MIME['.json']);
        }
        if (op === 'rename-cid') {
          if (!(windowsCustomer || CUSTOMER_PANEL)) throw Error('此操作仅在客户版开放');
          if (typeof body.cid!=='string' || !body.cid) throw Error('请选择已有 CID');
          accSetsSave({id:body.id,acc:account,cidName:body.name},{renameCid:body.cid,customer:true,expectedRevision:body.revision});
          return send(res,200,JSON.stringify({ok:true,sets:bSetsList(account,'std'),nbSets:bSetsList(account,'nb')}),MIME['.json']);
        }
        if (op === 'delete-cids') {
          if (!(windowsCustomer || CUSTOMER_PANEL)) throw Error('此操作仅在客户版开放');
          if (!Array.isArray(body.cidIds)) throw Error('请选择要删除的 CID');
          accSetsSave({id:body.id, acc:account}, {deleteCids:body.cidIds, customer:true, expectedRevision:body.revision});
          return send(res, 200, JSON.stringify({ok:true, sets:bSetsList(account,'std'), nbSets:bSetsList(account,'nb')}), MIME['.json']);
        }
        if (op === 'load-cid-awemes' || op === 'save-cid' || op === 'save-orange-seed') {
          if (!(windowsCustomer || CUSTOMER_PANEL)) throw Error('此操作仅在客户版开放');
          let request = body.entry;
          const saved = bSetOf(request?.id, account);
          if (!saved || saved.builtin || !saved.loginSystems?.cl?.account || !saved.loginSystems?.ocean?.account) {
            throw Error('请先在投放账户保存巨量与创量账密');
          }
          const setOrangeSeed = op === 'save-orange-seed';
          if (op === 'load-cid-awemes' && saved.route !== 'wechat') throw Error('请先选择微链路投放账户');
          if (setOrangeSeed) {
            if (saved.route!=='wechat') throw Error('请先选择微链路投放账户');
            const input = String(body.value || '').trim();
            const group = seedChoices(saved).find(item=>item.cid===input || item.advertiser===input);
            if (group) {
              accSetsSave({id:saved.id,acc:account},{expectedRevision:request.revision,orangeSeedCid:group.cid,customer:true});
              return send(res,200,JSON.stringify({ok:true,sets:bSetsList(account,'std'),nbSets:bSetsList(account,'nb')}),MIME['.json']);
            }
            if (!/^\d{6,20}$/.test(input)) throw Error('请填本档已核验的单账户 CID，或一个媒体账户 ID');
            request = {...request,pool:[{id:input}]};
          }
          if (!Array.isArray(request.pool) || request.pool.some(row => typeof row?.id !== 'string' || !/^\d{6,20}$/.test(row.id))) {
            throw Error('请填写投放账户 ID，每行一个');
          }
          const error = validatePoolDraft(request.pool);
          if (error || request.pool.length > 50) throw Error(error || '每个 CID 最多 50 个投放账户');
          const candidate = { ...saved, libIn:true, pool:request.pool, sysCred:saved.loginSystems };
          diagnostic.stage('delivery-session');
          const login = await accSetPreLogin(candidate, portLeases);
          if (!login.ok) return send(res, 200, JSON.stringify(login), MIME['.json']);
          const probe = await accSetSaveProbes(candidate, portLeases, login, true, null, diagnostic);
          if (!probe.ok) return send(res, 200, JSON.stringify(probe), MIME['.json']);
          diagnostic.stage('save');
          if (op === 'load-cid-awemes') {
            const ids = candidate.pool.map(row=>row.id);
            const existing = saved.cids?.find(group=>group.pool.length===ids.length && group.pool.every(row=>ids.includes(row.id)));
            return send(res,200,JSON.stringify({ok:true,awemes:eligibleAwemes(candidate.awemeBindings,ids),
              selectedAwemeIds:existing?.selectedAwemeIds || []}),MIME['.json']);
          }
          accSetsSave({...candidate,cidName:request.cidName,selectedAwemeIds:request.selectedAwemeIds}, { expectedRevision:request.revision, cidOnly:true, setOrangeSeed, customer:true });
          return send(res, 200, JSON.stringify({ ok:true, sets:bSetsList(account,'std'), nbSets:bSetsList(account,'nb') }), MIME['.json']);
        }
        if (op === 'save-credentials') {
          const e = body.entry;
          if (!e || e.acc !== account) return send(res, 400, JSON.stringify({ ok: false, error: 'bad-entry' }), MIME['.json']);
          if (windowsCustomer && !e.deliveryPreset) throw Error('请填写投手名称');
          accSetsSave(e, { expectedRevision: e.revision, credentialsOnly: true, customer:windowsCustomer || CUSTOMER_PANEL });
          return send(res, 200, JSON.stringify({ ok: true, sets: bSetsList(account, 'std'), nbSets: bSetsList(account, 'nb') }), MIME['.json']);
        }
        if (op === 'save-platform') {
          const e = body.entry, platform = body.plat;
          if (!e || e.acc !== account || !accSetPlatforms(account, e.chain).includes(platform)) {
            return send(res, 400, JSON.stringify({ ok:false, error:'bad-entry' }), MIME['.json']);
          }
          if (CUSTOMER_PANEL && platform === '九州' && e.plats?.九州?.sessionKey !== jzSessionKey(account, platformLoginScope(bSetOf(e.id, account) || e,'九州'))) {
            return send(res, 400, JSON.stringify({ ok:false, error:'jz-login-test-required' }), MIME['.json']);
          }
          accSetsSave(e, { expectedRevision:e.revision, platformOnly:platform });
          refreshSessionReferences(account);
          return send(res, 200, JSON.stringify({ ok:true, saved:true, sets:bSetsList(account, 'std'), nbSets:bSetsList(account, 'nb') }), MIME['.json']);
        }
        if (op === 'save') {
          diagnostic.stage('save');
          const e = body.entry;
          if (!e || typeof e !== 'object' || Array.isArray(e)) return send(res, 200, JSON.stringify({ ok: false, error: 'bad-entry', note: '缺 entry 对象' }), MIME['.json']);
          const saved = bSetOf(e.id, account, e.chain);
          const customerDelivery = windowsCustomer || CUSTOMER_PANEL;
          if (e.route !== saved?.route || (saved?.route && e.libIn !== saved.libIn)) {
            throw Error('请先在投放账户保存链路和入库方式');
          }
          if (saved?.route) e.ingestPrices = saved.ingestPrices;
          const verifiedCid = customerDelivery && typeof body.cid === 'string' && body.cid ? deliveryCidEntry(saved, body.cid) : null;
          if (customerDelivery && !verifiedCid) {
            return send(res, 400, JSON.stringify({ok:false,error:'cid-required',note:'请先选择一个已核验的 CID'}), MIME['.json']);
          }
          if (verifiedCid) e.pool = verifiedCid.pool;
          // ① 域校验先行（纯函数秒级——坏形状不值得花分钟探针）
          const all = bSetsList(account, 'std').concat(bSetsList(account, 'nb')).filter(x => !x.builtin);
          const others = all.filter(x => x.id !== e.id).map(x => x.id);
          const ve = validateBSet(e, others) || validateUnique(e, all) ||
            validatePlats(e.plats, account, e.chain, true) ||
            validateClTpl(e.clTpl, account, e.chain, e.plats, true) || validatePoolDraft(e.pool) || validateSysCred(e.sysCred);
          if (ve) return send(res, 200, JSON.stringify({ ok: false, error: 'acc-set-rejected', note: ve }), MIME['.json']);
          // ①.5 2026-11-16 作者令「在保存档前输入巨量和创量账户密码」：所给凭据先登录（创量 9265 / 巨量 9287）——没填=零动作
          diagnostic.stage('auth');
          if (CUSTOMER_PANEL && e.plats?.九州?.sessionKey && e.plats.九州.sessionKey !== jzSessionKey(account, platformLoginScope(bSetOf(e.id, account) || e,'九州'))) {
            return send(res, 400, JSON.stringify({ ok: false, error: 'jz-login-test-required', note: '请用本档测试九州登录' }), MIME['.json']);
          }
          const intended = { ...e, loginSystems: saved?.loginSystems };
          if (!systemLoginConfigured(intended, 'cl') ||
              (e.libIn !== false && !systemLoginConfigured(intended, 'ocean'))) {
            return send(res, 400, JSON.stringify({ ok:false, error:'delivery-login-required', note:'请使用档内账密登录巨量或创量后再保存投放设置' }), MIME['.json']);
          }
          diagnostic.stage('delivery-session');
          const lg = await accSetPreLogin(e, portLeases);
          if (!lg.ok) {
            console.error('[accsets] prelogin 拒存 ' + JSON.stringify({ id: e.id, error: lg.error, stage: lg.stage || '', exitCode: lg.exitCode, note: String(lg.note || '').slice(0, 400) }));
            return send(res, 200, JSON.stringify({ ok: false, prelogin: true, ...lg }), MIME['.json']);
          }
          // ② 2026-11-14 作者令8：保存前双探针（巨量池账户存在 + 创量九平台策略模板已建）——不过不落盘；失败原文呈报禁换路
          diagnostic.stage('candidate');
          const pr = await accSetSaveProbes(e, portLeases, lg, false, verifiedCid, diagnostic);
          if (!pr.ok) {
            console.error('[accsets] probe 拒存 ' + JSON.stringify({ id: e.id, error: pr.error, prelogin: lg.skipped ? 'skip' : lg.note, missing: pr.missing || [], note: String(pr.note || '').slice(0, 400) }));
            return send(res, 200, JSON.stringify({ ok: false, probe: true, prelogin: lg.skipped ? null : lg.note, ...pr }), MIME['.json']);
          }
          if (pr.tpls) e.templateBindings = Object.fromEntries(accSetStrategyPlatforms(e).map(p => {
            const match = pr.tpls.bindings?.find(b => b.requestedName === e.clTpl[p]);
            if (!match || e.route === 'wechat') return [p, match];
            const { wholePromotionLink, ...binding } = match;
            return [p, binding];
          }));
          diagnostic.stage('save');
          const commitResult = accSetsSave(e, { expectedRevision: e.revision, products: pr.lib?.rows, restoreInstanceId: body.restoreInstanceId });
          refreshSessionReferences(account);
          let cleanup;
          try { cleanup = await cleanupOwnedSessions({ owner: body.ownerDraft, candidates: cleanupCandidates, sessions: LOGIN_TEST_SESSIONS, active: LOGIN_TEST_ACTIVE, busyPlatforms: ACC_PROBE_BUSY, inUse: LOGIN_TEST_USES, verify: ownsLoginTestProcess, close: port => chromeCtl.killPort(port), alive: loginTestAlive, remove: removeLoginTestProfile }); }
          catch { cleanup = { closed: 0, skipped: cleanupCandidates.length, failed: 1, complete: false }; }
          console.log(`[accsets] save id=${e.id} name=${e.name} pool=${Array.isArray(e.pool) ? e.pool.length : 0} prelogin=${lg.skipped ? 'skip' : lg.note} probe=账户池、模板和商品库已验证`);
          return send(res, 200, JSON.stringify({ ok: true, saved: true, commitCleanupPending: !!commitResult.commitCleanupPending, assetCounts:pr.counts, cleanup, sets: bSetsList(account, 'std'), nbSets: bSetsList(account, 'nb'), credDraft: credDraftRead(account), prelogin: lg.skipped ? null : lg.note }), MIME['.json']); // 2026-11-16：回包带登录段结果（jz1 展示；其余键同旧回包零破坏）
        } else if (op === 'delete') {
          const id = String(body.id || '').trim();
          if (!id) return send(res, 200, JSON.stringify({ ok: false, error: 'bad-id', note: '缺 id' }), MIME['.json']);
          accSetsSave(null, { deleteId: id, acc: account, expectedRevision: body.revision });
          refreshSessionReferences(account);
          console.log(`[accsets] delete id=${id}`);
        } else if (op === 'renew-lib') {
          // 2026-11-16 v3「重导商品表」按钮：按已存档 libId 重拉全量商品覆盖档分表（商品上新后手动刷新；combo mtime 缓存免重启即生效）
          const id2 = String(body.id || '').trim();
          const s2 = bSetOf(id2, account);
          if (!s2 || s2.builtin) return send(res, 200, JSON.stringify({ ok: false, error: 'bad-id', note: '档不存在/内置档无档分表' }), MIME['.json']);
          if (!String(s2.libId || '').trim()) return send(res, 200, JSON.stringify({ ok:false, error:'lib-id-missing' }), MIME['.json']);
          const renewedSession = await selectedSession('创量', account, s2.sysCred?.cl, '', requestWork);
          if (!renewedSession.ok) return send(res,200,JSON.stringify(renewedSession),MIME['.json']);
          const clp2 = String(renewedSession.port);
          const ts2 = `${Date.now()}-${process.pid}`;
          const f2 = path.join(PROJECT_ROOT, 'runner', 'tmp', `acc-set-probe-products-${ts2}.json`);
          fs.writeFileSync(f2, JSON.stringify({ libId: String(s2.libId).trim() }), { mode: 0o600 });
          const r2 = await probeSpawn(path.join(PROJECT_ROOT, 'runner', 'acc-set-probe.mjs'), ['products', f2, clp2], { ACCOUNT: account }, 240000);
          try { fs.unlinkSync(f2); } catch { /* 清理失败无害 */ }
          let j2 = null; try { j2 = JSON.parse(String(r2.stdout || '').trim()); } catch { /* 下方兜底报 */ }
          if (r2.exitCode !== 0 || !j2 || !Array.isArray(j2.rows)) return send(res, 200, JSON.stringify({ ok: false, error: 'renew-lib-failed', exitCode: r2.exitCode, note: String(r2.stderr || r2.stdout || '').slice(-400) }), MIME['.json']);
          if (!j2.rows.length) return send(res, 200, JSON.stringify({ ok: false, error: 'probe-lib-empty', note: `档库 ${s2.libId} 商品 0 行——拒写（fail-loud），请核商品库ID/入库是否完成` }), MIME['.json']);
          accSetsSave(s2, { expectedRevision: body.revision, products: j2.rows });
          const w2 = { total: j2.rows.length, file: accSetLibFile(account, poolStorageKey(s2)) };
          console.log(`[accsets] renew-lib ${id2} → ${w2.total} 行 ${path.basename(w2.file)}`);
          return send(res, 200, JSON.stringify({ ok: true, revision: bSetOf(id2, account).revision, lib: { libId: String(s2.libId).trim(), total: w2.total, file: path.basename(w2.file) } }), MIME['.json']);
        } else if (op === 'testlogin') {
          // 2026-11-16 作者令③「测试用户输入各平台账号后，是否真的登录，拉有头」：
          //   spawn cred-login-test.mjs —— **scratch 有头 Chrome（全新 profile=必然未登录态）真登录测**，
          //   不碰任何真口/真 profile/真会话；值经 env 传子进程（不落日志）；结果=子进程 stdout 末条 JSON。
          // 2026-11-16 v3 三项扩展：① sysCred「巨量/创量」分开探针（各测各·scratch 口跑登录跑手本体）
          //   ② 点众 --slot 中短A/超短B 分开测 ③ 九州只拉起有头登录窗口，用户手动登录，不采集或回填凭据。
          diagnostic.stage('auth');
          const plat = String(body.plat || '');
          const SYS_PLATS = ['巨量', '创量'];
          if (!accSetPlatforms(account).includes(plat) && !SYS_PLATS.includes(plat)) return send(res, 200, JSON.stringify({ ok: false, error: 'bad-plat' }), MIME['.json']);
          const bid = String(body.bid || '');
          if (CUSTOMER_PANEL && !automaticSession(plat) && !/^(?:bid|nbid)-[1-9]\d*$/.test(bid)) return send(res, 400, JSON.stringify({ok:false,error:'acc-set-required'}), MIME['.json']);
          // 规则3·换账号 clearSession：前移到九州判之前（2026-11-19 spec §3.3——原顺序九州提前 return，
          //   九州点「更换账号」会走 testJzSession 复用旧窗，与规则3相反；bid 闸仍在此前，clearSession 请求必须带 bid）
          if (body.clearSession === true) {
            await closeLoginTestSessions(plat, body.slot || '', '', body.ownerDraft);
            return send(res, 200, JSON.stringify({ ok: true, cleared: true, plat }), MIME['.json']);
          }
          if (plat === '九州') {
            const owner = String(body.ownerDraft || '');
            const scope = /^(?:bid|nbid)-[1-9]\d*$/.test(bid) ? bid : owner;
            const key = CUSTOMER_PANEL ? jzSessionKey(account, platformLoginScope(bSetOf(bid, account) || {id:bid},'九州')) : String(body.sessionKey || '') || jzSessionKey(account, scope);
            if(!body.ownerDraft || !/^[a-f0-9]{64}$/.test(key))return send(res,200,JSON.stringify({ok:false,error:'session-owner-required'}),MIME['.json']);
            const old=LOGIN_TEST_SESSIONS.get(key);if(old&&old.servedAccount!==account)return send(res,400,JSON.stringify({ok:false,error:'account-mismatch'}),MIME['.json']);
            if(old) {
              holdWorkPort(old.port,null,requestWork);
              if(CUSTOMER_PANEL) await prepareVisibleBrowser(key,old);
            }
            const result=await testJzSession({root:PROJECT_ROOT,account,key,owner:String(body.ownerDraft),records:LOGIN_TEST_SESSIONS,chrome:chromeCtl,spawn:probeSpawn,version:getCurrentSessionVersion(),reopenClosed:true,showExisting:showLoginTab});
            if (result.ok) refreshSessionReferences(account);
            return send(res,200,JSON.stringify(result),MIME['.json']);
          }
          const ltUser = String(body.account || '').trim(), ltPass = String(body.password || '');
          if (CUSTOMER_PANEL && body.fromConfig) return send(res, 400, JSON.stringify({ ok: false, error: 'local-account-required', note: '请填写本档的平台账号与密码' }), MIME['.json']);
          const ltFromCfg = !!body.fromConfig; // 2026-11-16：fromConfig=true → 子进程走 --from-config（账密自 config，值不经本口）
          const manualCl = windowsCustomer && plat === '创量' && !ltFromCfg && body.manual === true;
          const ltSlot = plat === '点众' && /^[AB]$/.test(String(body.slot || '').toUpperCase()) ? String(body.slot).toUpperCase() : ''; // 点众双槽：A=中短/B=超短
          if (!ltFromCfg && (!ltUser || !ltPass)) return send(res, 200, JSON.stringify({ ok: false, error: 'missing-creds', note: '账号与密码都填了才能测（或传 fromConfig:true 用 config 账密测）' }), MIME['.json']);
          const sessionKey = ltFromCfg ? '' : await resolveLoginTestKey(plat, ltSlot, ltUser, ltPass, account, bid);
          const headedQm = windowsCustomer && plat === '七猫' && !ltFromCfg;
          const manualDz = windowsCustomer && plat === '点众' && ltSlot === 'A' && !ltFromCfg;
          const openedLoginWindow = headedQm || manualDz;
          if(sessionKey && automaticSession(plat) && !manualCl && !openedLoginWindow) {
            const observeAuthentication=safe=>{diagnostic.stage(safe.stage);diagnostic.child(safe,{ok:safe.ok,error:safe.reason,stage:safe.stage,retained:safe.retained});};
            const worker=await ACCOUNT_SESSIONS.workerFor(plat,account,ltSlot,requestWork);
            let record=LOGIN_TEST_SESSIONS.get(sessionKey);
            if(record&&record.servedAccount!==account)throw Error('account-mismatch');
            worker.loadedKey='';
            if(record){try{const selected=await ACCOUNT_SESSIONS.load(sessionKey,{account:ltUser,password:ltPass},requestWork,{onAuthentication:observeAuthentication});retireLegacyAutomatic(sessionKey,record,requestWork);await drainWorkReleases();releaseProbeLock();return send(res,200,JSON.stringify({ok:true,plat,reused:true,test:{ok:true,retained:true,port:selected.port,form:'headless',detail:'共享执行口已加载本账号会话'}}),MIME['.json']);}catch(e){try{await drainWorkReleases()}catch{/* Logged by the request finalizer. */}releaseProbeLock();return send(res,200,JSON.stringify({ok:false,error:diagnosticReason({error:e.message}),stage:diagnosticStage({stage:e.stage,error:e.message}),exitCode:Number.isInteger(e.exitCode)?e.exitCode:null,signal:['SIGTERM','SIGKILL','SIGABRT','SIGSEGV','SIGINT'].includes(e.signal)?e.signal:'',timeout:e.timeout===true,note:'自动恢复或重登未通过，未重复发起登录'}),MIME['.json'])}}
            const authenticated=await ACCOUNT_SESSIONS.authenticate(worker,plat,{account:ltUser,password:ltPass},ltSlot,observeAuthentication);
            if(!authenticated.ok){
              let cleanupFailed=false;
              try{await drainWorkReleases()}catch{cleanupFailed=true;}
              releaseProbeLock();
              return send(res,200,JSON.stringify({ok:false,error:authenticated.error,stage:authenticated.stage,exitCode:authenticated.exitCode,signal:authenticated.signal,timeout:authenticated.timeout,note:cleanupFailed?'自动登录未通过，共享执行位清理失败':'自动登录未通过'}),MIME['.json']);
            }
            const parsed=authenticated.parsed;
            const checked=await publishAutomaticLogin(sessionKey,worker,plat,account,ltSlot,{account:ltUser,password:ltPass},authenticated,String(body.ownerDraft||''));
            if(!checked.ok)return send(res,200,JSON.stringify({ok:false,error:checked.reason}),MIME['.json']);
            await drainWorkReleases(); releaseProbeLock();
            return send(res,200,JSON.stringify({ok:true,plat,test:{...parsed,form:'headless'}}),MIME['.json']);
          }
          let reopenPort = 0;
          if (sessionKey && !manualCl && !openedLoginWindow) {
            const old = LOGIN_TEST_SESSIONS.get(sessionKey);
            if (old) old.loginAccount = ltUser;
            if (CUSTOMER_PANEL && old?.mode === 'human') {
              holdWorkPort(old.port,null,requestWork);
              await prepareVisibleBrowser(sessionKey,old);
            }
            const oldAlive = old && await loginTestAlive(old.port);
            if (CUSTOMER_PANEL && old && !oldAlive) reopenPort = old.port;
            if (oldAlive) {
              if (old.ownerDraft !== body.ownerDraft) old.shared = true;
              // 显式测试允许重新认证；版本变化不是账密错误。新会话验证成功前保留旧记录和现场。
              if (await ownsLoginTestProcess(old)) {
                if (old.mode === 'human') await showLoginTab(old.port, kaHomeUrl(old));
                holdWorkPort(old.port,null,requestWork);
                const renewed={...old,mode:'human',form:'headed',sessionVersion:getCurrentSessionVersion(),createdAt:Date.now(),loginAccount:ltUser};
                let auth = await verifiedLoginTestSession(renewed);
                if(!auth.ok){
                  const result=await probeSpawn(path.join(PROJECT_ROOT,'runner/cred-login-test.mjs'),[plat],{ACCOUNT:account,LOGIN_TEST_USER:ltUser,LOGIN_TEST_PASS:ltPass,LOGIN_TEST_KEEP:'1',LOGIN_TEST_PORT:String(old.port),LOGIN_TEST_PROFILE:old.profile,LOGIN_TEST_REVERIFY:'1',LOGIN_TEST_EXPECTED_ID:String(old.identity||'')},450000);
                  let parsed;for(const line of String(result.stdout||'').split(String.fromCharCode(10)).reverse()){try{parsed=JSON.parse(line);break}catch{}}
                  if(result.exitCode===0&&sessionResultReady(parsed,getCurrentSessionVersion())){if(old.identity&&String(parsed.whoami||'')!==String(old.identity))return send(res,200,JSON.stringify({ok:false,error:'account-mismatch',needHuman:true,port:old.port}),MIME['.json']);Object.assign(renewed,{authProof:parsed.authProof,authFingerprint:parsed.authFingerprint,verifiedHost:parsed.verifiedHost});auth=await verifiedLoginTestSession(renewed);}
                }
                if (auth.ok) {
                  if (CUSTOMER_PANEL && plat === '凤凰网') await captureFhTicket(PROJECT_ROOT,sessionKey,renewed);
                  if (CUSTOMER_PANEL && plat === '知乎') await captureZhTicket(PROJECT_ROOT,sessionKey,renewed);
                  LOGIN_TEST_SESSIONS.set(sessionKey,renewed);
                  return send(res, 200, JSON.stringify({ ok: true, plat, reused: true, test: { ok: true, reused: true, retained: true, port: old.port, form:'headed', detail: '原有头窗口登录身份已复核' } }), MIME['.json']);
                }
                return send(res,200,JSON.stringify({ok:false,error:auth.reason,needHuman:true,port:old.port,note:'请在原有头窗口完成登录后再次点击测试；没有新增端口'}),MIME['.json']);
              }
            }
          }
          // 每次新认证使用独立目录；不复用过期/共享/在用会话的 profile，也不预先关掉旧窗口。
          const profile = sessionKey ? `credtest-${plat}-${sessionKey.slice(0, 12)}-${randomUUID().replaceAll('-', '').slice(0, 12)}` : '';
          let allocatedPort=0;
          if(profile){const server=net.createServer();await new Promise((resolve,reject)=>{server.on('error',reject);server.listen(reopenPort,'127.0.0.1',resolve)});allocatedPort=server.address().port;await new Promise(resolve=>server.close(resolve));
            holdWorkPort(allocatedPort,null,requestWork);
            requestWork.releases.push(async()=>{if([...LOGIN_TEST_SESSIONS.values()].some(record=>record.profile===profile))return;const candidate={profile,port:allocatedPort};candidate.chromePid=await loginTestProcess(candidate);if(candidate.chromePid&&await ownsLoginTestProcess(candidate)){await chromeCtl.killPort(allocatedPort);if(!(await loginTestAlive(allocatedPort)))removeLoginTestProfile(profile);}});
          }
          const ltEnv = ltFromCfg
            ? { ACCOUNT: account }
            : { ACCOUNT: account, LOGIN_TEST_USER: ltUser, LOGIN_TEST_PASS: ltPass, LOGIN_TEST_KEEP: '1', ...(windowsCustomer && plat === '七猫' ? { LOGIN_TEST_QM_HEADED: '1' } : {}), ...(profile ? { LOGIN_TEST_PROFILE: profile, LOGIN_TEST_ALLOCATED_PORT:String(allocatedPort) } : {}) };
          if (profile) LOGIN_TEST_ACTIVE.add(profile);
          let lt;
          diagnostic.stage('spawn');
          try { lt = await probeSpawn(path.join(PROJECT_ROOT, 'runner', 'cred-login-test.mjs'), [plat, ...(ltFromCfg ? ['--from-config'] : []), ...(manualCl ? ['--manual-cl'] : []), ...(manualDz ? ['--manual-dz'] : []), ...(ltSlot ? ['--slot', ltSlot] : [])], ltEnv, 450000); }
          finally { if (profile) LOGIN_TEST_ACTIVE.delete(profile); }
          let parsed = null;
          for (const line of String(lt.stdout || '').split('\n').reverse()) { try { parsed = JSON.parse(line); break; } catch { /* 取最后一条 JSON 行 */ } }
          diagnostic.stage(diagnosticStage(parsed || {})); diagnostic.child(lt, parsed || { error: 'test-spawn-fail' });
          console.log(`[accsets] testlogin ${plat} → ${parsed && parsed.ok ? '✓ 登录成功' : '✗ 未过'} (exit=${lt.exitCode})`);
          // 规则2·失败→回收端口（spec §3.2，2026-11-19）：本次新分配口未发布且仍活 → 当场 kill+删 profile，不等请求收尾
          //   （requestWork.releases 是收尾兜底，本处是即时回收；两道幂等——第二次跑时口已 DOWN/已删自然跳过）。
          //   只碰本次 allocatedPort 且 LOGIN_TEST_SESSIONS 无该 profile 记录（=未发布）；旧口复用路（oldAlive 分支）不经过此段。
          const reclaimAllocated = async (why, published = false) => {
            try {
              if (!allocatedPort || !profile) return;
              if (!published && [...LOGIN_TEST_SESSIONS.values()].some(r => r.profile === profile)) return;
              if (!(await loginTestAlive(allocatedPort))) return;
              const candidate = { profile, port: allocatedPort, chromePid: await loginTestProcess({ profile, port: allocatedPort }) };
              if (!candidate.chromePid || !(await ownsLoginTestProcess(candidate))) return; // 归属不符=不是本次现场，不碰
              await chromeCtl.killPort(allocatedPort);
              if (!(await loginTestAlive(allocatedPort))) removeLoginTestProfile(profile);
              console.log(`[accsets] testlogin 失败回收 ${plat}@${allocatedPort}（${why}）`);
            } catch (e) { console.error(`[accsets] testlogin 失败回收异常（不改判）: ${String((e && e.message) || e).slice(0, 120)}`); }
          };
          if (!parsed) { await reclaimAllocated('test-spawn-fail'); return send(res, 200, JSON.stringify({ ok: false, error: 'test-spawn-fail', exitCode: lt.exitCode, note: String(lt.stderr || '').slice(-500) }), MIME['.json']); }
          const sessionReady = lt.exitCode === 0 && (!sessionKey || sessionResultReady(parsed, getCurrentSessionVersion())); // 2026-11-17 RCA：ok&&retained&&port>0&&sessionVersion 相等；!sessionKey（fromConfig）保持旧兼容
          if (parsed.ok && sessionReady && sessionKey && Number(parsed.port) > 0) {
            diagnostic.stage('publish');
            const record = { servedAccount: account, authProof: String(parsed.authProof || ''), authFingerprint: String(parsed.authFingerprint || ''), verifiedHost: String(parsed.verifiedHost || ''), ownerDraft: typeof body.ownerDraft === 'string' ? body.ownerDraft : '', mode:'human', form:'headed', plat, slot: ltSlot, port: Number(parsed.port), profile, identity: String(parsed.whoami || ''), sessionVersion: parsed.sessionVersion, createdAt: Date.now(), loginAccount: ltUser };
            const firstScan = {}, secondScan = {};
            record.chromePid = await loginTestProcess(record, firstScan);
            const confirmedPid = record.chromePid ? await loginTestProcess(record, secondScan) : null;
            if (!record.chromePid || confirmedPid !== record.chromePid) {
              const reason = !record.chromePid ? firstScan.reason
                : !confirmedPid ? secondScan.reason : 'pid-changed-between-scans';
              const ownership = {
                requestId:diagnostic.requestId, platform:plat, port:record.port, debugPortAlive:await loginTestAlive(record.port), reason,
                first:{...firstScan,pid:record.chromePid}, second:record.chromePid ? {...secondScan,pid:confirmedPid} : null,
              };
              console.error('[login-ownership] ' + JSON.stringify(ownership));
              await reclaimAllocated('process-changed');
              return send(res, 200, JSON.stringify({ok:false,error:'session-process-changed',
                note:`新测试会话进程归属未通过（${reason}，端口 ${record.port}，编号 ${diagnostic.requestId}）；未替换旧会话`,
                exitCode:lt.exitCode,ownership}), MIME['.json']);
            }
            const auth = await verifiedLoginTestSession(record);
            if (!auth.ok) { await reclaimAllocated('auth-recheck-failed'); return send(res, 200, JSON.stringify({ ok: false, error: auth.reason, note: '新测试会话认证复核未通过；未替换旧会话', exitCode: lt.exitCode }), MIME['.json']); }
            if (openedLoginWindow) {
              const previous = LOGIN_TEST_SESSIONS.get(sessionKey);
              if (previous?.identity && previous.identity !== record.identity) {
                await reclaimAllocated('account-mismatch');
                return send(res,200,JSON.stringify({ok:false,error:'account-mismatch'}),MIME['.json']);
              }
              const worker = {...record, platform:plat};
              const published = await publishAutomaticLogin(sessionKey,worker,plat,account,ltSlot,{account:ltUser},
                {receipt:{identity:record.identity,authProof:record.authProof,authFingerprint:record.authFingerprint,verifiedHost:record.verifiedHost}},
                record.ownerDraft);
              if (!published.ok) {
                await reclaimAllocated('auth-recheck-failed');
                return send(res,200,JSON.stringify({ok:false,error:published.reason}),MIME['.json']);
              }
              await reclaimAllocated('headed-login-complete', true);
              return send(res,200,JSON.stringify({ok:true,plat,test:{...parsed,form:'headless'}}),MIME['.json']);
            }
            if (manualCl) {
              const page = await connectSessionPage(record.port, {host:'cl.mobgi.com'});
              try {
                const snapshot = await captureBrowserState(page);
                writeBrowserSnapshot(PROJECT_ROOT, sessionKey, {...snapshot,key:sessionKey,platform:plat,servedAccount:account,sessionVersion:record.sessionVersion,identity:record.identity,authFingerprint:record.authFingerprint,createdAt:record.createdAt});
              } finally { page.close(); }
            }
            if (CUSTOMER_PANEL && plat === '凤凰网') await captureFhTicket(PROJECT_ROOT,sessionKey,record);
            if (CUSTOMER_PANEL && plat === '知乎') await captureZhTicket(PROJECT_ROOT,sessionKey,record);
            // 先验证新会话再清理本草稿独占旧会话；共享/在用/归属不明的现场由原护栏保留。
            await closeLoginTestSessions(plat, ltSlot, '', body.ownerDraft);
            LOGIN_TEST_SESSIONS.set(sessionKey, record);
            refreshSessionReferences(account);
            console.log(`[accsets] testlogin-published ${plat}${ltSlot ? ':' + ltSlot : ''}: durable-receipt-ready`);
          }
          if (parsed.ok && !sessionReady) {
            const error = lt.exitCode !== 0 ? 'test-exit-failed' : parsed.sessionVersion !== getCurrentSessionVersion() ? 'session-stale' : 'session-publish-failed';
            const note = error === 'test-exit-failed' ? '登录跑手未以成功状态退出，未发布新会话' : error === 'session-stale' ? '登录测试期间验证源码已更新，未发布新会话；请再次测试登录' : '登录测试会话保留契约不完整，未发布新会话；请再次测试登录';
            await reclaimAllocated(error);
            return send(res, 200, JSON.stringify({ ok: false, error, plat, note, exitCode: lt.exitCode }), MIME['.json']);
          }
          if (!(parsed.ok && sessionReady)) await reclaimAllocated('test-not-ok'); // 规则2：最终回执非成功且未发布 → 回收
          return send(res, 200, JSON.stringify({ ok: !!parsed.ok && sessionReady, plat, test: parsed, exitCode: lt.exitCode }), MIME['.json']);
        } else if (op === 'probe') {
          diagnostic.stage('candidate');
          // 2026-11-14 作者令1：单平台回传/充值候选探针（档管理「刷新」按钮；零写入 *_LIST_TPL）
          //   v3（小程序先行令）：kind=miniapp → 小程序候选（先选小程序）；kind=tpl（缺省）→ 回传/充值，带 miniapp 分域
          const plat = String(body.plat || '');
          if (!accSetPlatforms(account).includes(plat)) return send(res, 400, JSON.stringify({ error: 'bad-plat', plats: ACC_SET_PLATS }), MIME['.json']);
          const kind = body.kind === 'miniapp' ? 'miniapp' : body.kind === 'acct' ? 'acct' : 'tpl';
          const storedRoute = ['七猫', '凤凰网', '掌阅'].includes(plat) ? bSetOf(String(body.bid || ''), account)?.route : undefined;
          const probeOpts = { bid: body.bid, route: storedRoute || body.route, sessionKey:body.sessionKey, fhScope: body.fhScope, qmSelection: body.qmSelection, slot: body.slot, loginAccount: body.loginAccount, idAnchor: body.idAnchor, loginAccounts: body.loginAccounts, loginPassword: body.loginPassword, loginPasswords: body.loginPasswords }; // 点众小程序 A/B 分开刷新；其它探针零变化
          for (const [key, record] of LOGIN_TEST_SESSIONS) if (record.plat === plat) {
            LOGIN_TEST_USES.set(key, (LOGIN_TEST_USES.get(key) || 0) + 1); sessionUses.push(key);
            if (!CUSTOMER_PANEL && record.ownerDraft !== body.ownerDraft && !record.shared) { record.shared = true; LOGIN_TEST_SESSIONS.flush(); }
          }
          const r = await ACCOUNT_WORK.run(requestWork,()=>kind === 'miniapp' ? accSetProbeMiniapp(plat, account, probeOpts)
            : kind === 'acct' ? accSetProbeAcct(plat, account, probeOpts)
            : accSetProbePlat(plat, String(body.miniapp || ''), account, probeOpts));
          // A returned candidate result must be ready for the user's next refresh.
          await drainWorkReleases(); releaseProbeLock();
          return send(res, 200, JSON.stringify(r), MIME['.json']);
        } else {
          return send(res, 400, JSON.stringify({ error: 'bad-op', note: 'op 只认 save|delete|probe|testlogin|renew-lib' }), MIME['.json']);
        }
        return send(res, 200, JSON.stringify({ ok: true, sets: bSetsList(account, 'std'), nbSets: bSetsList(account, 'nb'), credDraft: credDraftRead(account) }), MIME['.json']);
      } catch (e) {
        if (e.poolChoices) return send(res, 200, JSON.stringify({ok:false, note:e.message, poolChoices:e.poolChoices}), MIME['.json']);
        const platform = typeof body.plat === 'string' && [...ACC_SET_PLATS,'巨量','创量'].includes(body.plat) ? body.plat : '';
        const slot = ['A','B'].includes(body.slot) ? body.slot : '';
        if (/^snapshot-(?:file-unsafe|permissions-timeout|permissions-unavailable)(?::[a-z-]+:[a-z-]+)?$/.test(e?.message || '')) {
          console.error('[session-snapshot] ' + JSON.stringify({requestId:diagnostic.requestId,platform,slot,reason:e.message}));
        }
        console.error('[accsets] operation-failed requestId=' + diagnostic.requestId + ' platform=' + platform + ' slot=' + slot + ' reason=' + diagnosticReason({ error: e?.message }));
        return send(res, 200, JSON.stringify({ ok: false, error: 'acc-set-rejected', note: String((e && e.message) || e) }), MIME['.json']);
      } finally {
        try { await drainWorkReleases(); } catch { console.error('[accsets] session-release-failed requestId=' + diagnostic.requestId); }
        releaseProbeLock();
        for (const key of sessionUses) { const count = (LOGIN_TEST_USES.get(key) || 1) - 1; if (count) LOGIN_TEST_USES.set(key, count); else LOGIN_TEST_USES.delete(key); }
        if (mutationLeases.length) accsetOperations--;
        for (const lease of mutationLeases.reverse()) releaseLease(lease);
        for (const p of portLeases.keys()) if ((L4_PORTS[account] || []).includes(p)) l4ArmIdle(p);
      }
    });
    return;
  }
  // L1 候选探针（只读枚举档）
  if (req.method === 'POST' && url.pathname === '/api/l1probe') {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 1e5) req.destroy(); });
    req.on('end', () => {
      let body; try { body = JSON.parse(raw); } catch { return send(res, 400, JSON.stringify({ error: 'bad json' }), MIME['.json']); }
      runL1Probe(String(body.plat || ''), String(body.acc || '')).then(r => send(res, 200, JSON.stringify(r), MIME['.json']));
    });
    return;
  }
  // ── 2026-11-16 作者令①②：L1 登录缓存条三 API（执行体=runner/l1-login.mjs <probe|refresh> <plat>）──
  // GET  /api/l1/loginstate     → 当日状态档（键=<日期>|<账号>|<平台>，jz1 每日首开/缓存条渲染）
  // POST /api/l1/logins         → NDJSON 流式逐平台探活（零业务写入；body {acc, plats[]}，plats 缺省=本机服务集八平台）
  // POST /api/l1/loginrefresh   → NDJSON 流式逐平台刷新（自动组静默重登续期；单飞 + 与 runL1 同平台互斥；
  //                               needHuman → portOp(port,'headed') 拉有头，jz 例外=其已自开扫码窗）
  if (req.method === 'GET' && url.pathname === '/api/l1/loginstate') {
    const date = l1cToday();
    const st = l1cStateRead();
    const out = {};
    for (const [k, v] of Object.entries(st)) if (k.startsWith(date + '|')) out[k.slice(date.length + 1)] = v; // 键剩 <账号>|<平台>
    return send(res, 200, JSON.stringify({ ok: true, date, states: out, active: L1C.active }), MIME['.json']);
  }
  if (req.method === 'POST' && (url.pathname === '/api/l1/logins' || url.pathname === '/api/l1/loginrefresh')) {
    if (CUSTOMER_PANEL) return send(res, 403, JSON.stringify({ ok: false, error: 'local-account-required', note: '请在账户池按档测试登录' }), MIME['.json']);
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 1e5) req.destroy(); });
    req.on('end', async () => {
      let body; try { body = JSON.parse(raw); } catch { return send(res, 400, JSON.stringify({ error: 'bad json' }), MIME['.json']); }
      if (process.env.L1_PROBE_ALLOW !== '1') return send(res, 400, JSON.stringify({ error: 'run-disabled', note: '本机 panel 未开放跑手执行（Mac 禁执行跑手红线）' }), MIME['.json']);
      if (L1C.active) return send(res, 400, JSON.stringify({ error: 'loginjob-busy', note: '已有登录作业在跑（单飞）——等它完成再点' }), MIME['.json']);
      const acc = ['A', 'B', 'C'].includes(String(body.acc)) ? String(body.acc) : 'B'; // 机器1 缺省账 B
      if (!L4_ACC().includes(acc)) return send(res,400,JSON.stringify({ok:false,error:'account-not-served'}),MIME['.json']);
      const mode = url.pathname.endsWith('loginrefresh') || body.mode === 'refresh' ? 'refresh' : 'probe';
      const ALL = ['jz', 'dz', 'qm', 'zh', 'fq', 'sw', 'ga', 'fh'];
      const plats = (Array.isArray(body.plats) && body.plats.length ? body.plats : ALL).map(String).filter(p => ALL.includes(p));
      if (!plats.length) return send(res, 400, JSON.stringify({ error: 'no-plats', note: 'plats 无有效平台键（可选 ' + ALL.join('/') + '）' }), MIME['.json']);
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache' });
      const line = o => { try { res.write(JSON.stringify(o) + '\n'); } catch { /* 客户端已断 */ } };
      L1C.active = true;
      const date = l1cToday();
      const st = l1cStateRead();
      console.log(`[l1c] ${new Date().toISOString()} start mode=${mode} acc=${acc} plats=${plats.join(',')}`);
      try {
        for (const p of plats) {
          if (l1cRunBusy(p)) { line({ pkey: p, mode, skipped: true, ok: false, alive: false, detail: '该平台有 L1 在跑，本次跳过（同平台互斥）' }); continue; }
          L1C.plats.add(p);
          line({ pkey: p, mode, phase: 'start' });
          const gate = acquireLease('accset:' + acc, { purpose: 'cache-start' });
          let cacheWork = null; const cachePorts = [];
          if (!gate) { L1C.plats.delete(p); line({ pkey:p,ok:false,error:'accset-busy' }); continue; }
          try { cacheWork = acquireLease('work:' + acc + ':' + randomUUID(), { purpose: 'cache-refresh' }); } finally { releaseLease(gate); }
          if (!cacheWork) { L1C.plats.delete(p); line({pkey:p,ok:false,error:'work-lease-failed'}); continue; }
          try {
            if(p==='jz'){
              const checked=await l1cSavedJz(acc);
              const rec={pkey:p,mode,exitCode:checked.alive?0:3,...checked};line(rec);
              st[l1cKey(date,acc,p)]={status:rec.alive?'alive':rec.needHuman?'needHuman':'dead',detail:rec.detail,at:Date.now()};l1cStateWrite(st);
              continue;
            }
            const portKeys = await l1Ports(L1_PLATS[p]?.pkey || (p === 'jz' ? 'jz' : p), acc);
            const reserved = acquireLeases((portKeys || []).map(port => 'port:' + port), { purpose: 'cache-refresh' });
            if (!reserved) throw new Error('port-busy：缓存刷新未抢占其他操作端口');
            cachePorts.push(...reserved);
            const r = await probeSpawn(path.join(PROJECT_ROOT, 'runner', 'l1-login.mjs'), [mode, p, '--acc', acc], { ACCOUNT: acc }, mode === 'refresh' ? 300000 : 180000);
            let j = null;
            const ls = String(r.stdout || '').trim().split('\n');
            for (let i = ls.length - 1; i >= 0 && !j; i--) { try { const x = JSON.parse(ls[i]); if (x && typeof x === 'object') j = x; } catch { /* 上溯末行契约 */ } }
            const rec = { pkey: p, mode, exitCode: r.exitCode, ok: !!(j && j.ok), alive: !!(j && j.alive), needHuman: !!(j && j.needHuman), na: !!(j && j.na), ports: (Array.isArray(j && j.ports) ? j.ports : []), detail: (j && j.detail) || '' };
            if (!j) { rec.ok = false; rec.detail = `l1-login 无契约输出（exit ${r.exitCode}）：` + String(r.stderr || '').slice(-300); }
            line(rec);
            st[l1cKey(date, acc, p)] = { status: rec.na ? 'na' : rec.alive ? 'alive' : rec.needHuman ? 'needHuman' : 'dead', detail: rec.detail, at: Date.now() };
            l1cStateWrite(st);
            console.log(`[l1c] ${p} mode=${mode} exit=${r.exitCode} alive=${rec.alive} needHuman=${rec.needHuman} ${String(rec.detail).slice(0, 120)}`);
            if (rec.needHuman && !rec.na && p !== 'jz') { // 需人工 → 拉有头（jz 已自开扫码窗，不重复拉）
              for (const port of rec.ports) {
                const pr = await portOp(Number(port), 'headed', cachePorts.find(lease => lease.key === 'port:' + Number(port)));
                line({ pkey: p, phase: 'headed', port: Number(port), ok: !!(pr && pr.ok), note: (pr && (pr.note || pr.error)) || '' });
              }
            }
          } catch (e) {
            line({ pkey: p, mode, ok: false, alive: false, detail: 'l1-login 执行异常: ' + String((e && e.message) || e).slice(0, 200) });
          } finally { for (const lease of cachePorts.reverse()) releaseLease(lease); releaseLease(cacheWork); L1C.plats.delete(p); }
        }
        line({ done: true, mode, acc, date });
      } finally {
        L1C.active = false; L1C.plats.clear();
        console.log(`[l1c] ${new Date().toISOString()} done mode=${mode} acc=${acc}`);
        try { res.end(); } catch { /* 已断 */ }
      }
    });
    return;
  }
  // ── 2026-11-19 作者令「L1 界面重构 + 登录缓存状态判定」：认证五接口（真源 runner/l1-auth.mjs）──
  //   所有请求必须带 platform（后端禁止只按 account_id 查询）；存储异常/只读 → 503 AUTH_BACKEND_UNAVAILABLE
  //   GET  /api/l1/auth/status?platform=&account_id=              → {auth_status,can_run,need_login,login_mode,reason,ttl_seconds}
  //   POST /api/l1/auth/auto-login   {platform,account_id}        → l1-login refresh 执行体 → 签发 token
  //   POST /api/l1/auth/manual-login {platform,account_id}        → 拉有头/九州指引 + pending 回执 + 有界 watcher
  //   GET  /api/l1/auth/pending?session_id=&platform=&account_id= → {done,token?}
  //   POST /api/l1/auth/logout       {platform,account_id}        → logout 短 TTL 墓碑（按 token 内 jti 定向）
  const l1AuthPlat = s => (Object.hasOwn(L1_PLATS, String(s || '')) ? String(s) : '');
  const l1AuthAcc = s => (['A', 'B', 'C'].includes(String(s || '')) ? String(s) : '');
  const l1AuthBearer = rq => { const h = String(rq.headers.authorization || ''); return h.startsWith('Bearer ') ? h.slice(7).trim() : ''; };
  const l1AuthBad = (code, note) => send(res, 400, JSON.stringify({ error: code, ...(note ? { note } : {}) }), MIME['.json']);
  const l1AuthDown = (platform, account_id, note) => send(res, 503, JSON.stringify({ platform, account_id, auth_status: 'REDIS_ERROR', can_run: false, need_login: true, reason: 'redis_error', ttl_seconds: 0, error: 'AUTH_BACKEND_UNAVAILABLE', ...(note ? { note } : {}) }), MIME['.json']);
  const l1AuthBody = (rq, cb) => { let raw = ''; rq.on('data', c => { raw += c; if (raw.length > 1e5) rq.destroy(); }); rq.on('end', () => cb(raw)); };
  const l1AuthLastJson = s => { const ls = String(s || '').trim().split('\n'); for (let i = ls.length - 1; i >= 0; i--) { try { const x = JSON.parse(ls[i]); if (x && typeof x === 'object') return x; } catch { /* 上溯末行契约 */ } } return null; };
  // ── 2026-11-19 作者令「第一层闭环」：档位解析 + 配置一致性校验 + 档指纹（单一真源）────────
  //   tier 形如 `std:bid-2` / `nb:nbid-1`；setId 空（"现行为"档）= 显式无档 → 无基准不比对
  //   校验：tier 缺→tier-required；链非法→tier-invalid；注册表无此档→tier-not-found（禁猜禁静默）
  //        节点凭据**半配**（只填账号或只填密码）→ incomplete（登录侧拒绝，status 侧按档配置变更拒绝）
  //   凭据源：两值齐 → credSource='tier'（登录用档凭据、覆盖 config）；无节点/两值全空 → 'config'（回落 runner config）
  //   指纹 fp = tierFingerprint(platform, 账号集合, 密码哈希集)（只进哈希，明文密码不落 Redis 不出本函数）
  const l1TierResolve = (account_id, tier, platform) => {
    const empty = { chain: '', setId: '', accounts: [], fp: '', incomplete: false, credSource: 'config' };
    try {
      const t = String(tier || ''), i = t.indexOf(':');
      if (i <= 0) return { ok: false, error: 'tier-required', note: '换档检测/登录必须带档位（如 std:bid-2）', ...empty };
      const chain = t.slice(0, i), setId = t.slice(i + 1);
      if (chain !== 'std' && chain !== 'nb') return { ok: false, error: 'tier-invalid', note: '档位链只认 std/nb', ...empty };
      if (!setId) return { ok: true, ...empty };                              // 显式无档（现行为）→ accounts/fp 空=不比对
      const set = (bSetsList(account_id, chain) || []).find(x => x && x.id === setId);
      if (!set) return { ok: false, error: 'tier-not-found', note: `档 ${t} 不在账号 ${account_id} 的 ${chain} 注册表（先在档管理确认，禁猜）`, ...empty, chain, setId };
      const name = L1_PLATS[platform] && L1_PLATS[platform].name;
      const node = name ? (set.plats || {})[name] : null;
      const accounts = new Set(), passwords = new Set();
      let incomplete = false, hasAny = false;
      const add = (a, pw) => {
        const acc = String(a == null ? '' : a).trim(), pass = String(pw == null ? '' : pw);
        if (!acc && !pass) return;
        hasAny = true;
        if (!acc || !pass) incomplete = true;                                 // 半配（只账号/只密码）= 配置不一致
        if (acc) accounts.add(acc);
        if (pass) passwords.add(pass);
      };
      if (node && typeof node === 'object') {
        add(node.account, node.password);
        if (node.slots && typeof node.slots === 'object') for (const sl of Object.values(node.slots)) if (sl && typeof sl === 'object') add(sl.account, sl.password);
      }
      const accs = [...accounts].sort(), pws = [...passwords];
      return { ok: true, chain, setId, accounts: accs, fp: tierFingerprint(platform, accs, pws), incomplete, credSource: hasAny ? 'tier' : 'config' };
    } catch (e) { return { ok: false, error: 'tier-resolve-failed', note: String((e && e.message) || e).slice(0, 160), ...empty }; }
  };
  // 第二层（2026-11-19 作者令「读回执比对做第二层」）：登录回执里的**实际登录账号**（platform+账号维度过滤；无账号信息=空，禁猜）
  const l1ReceiptAccounts = (platform, account_id) => {
    try {
      const name = L1_PLATS[platform] && L1_PLATS[platform].name;
      if (!name) return [];
      const out = new Set();
      for (const r of LOGIN_TEST_SESSIONS.values()) {
        if (!r || r.plat !== name || String(r.servedAccount || '') !== String(account_id)) continue;
        const a = String(r.loginAccount || '').trim();
        if (a) out.add(a);
      }
      return [...out].sort();
    } catch { return []; }        // 回执读取异常 → 第二层不判（第一层 + Redis 8 步照旧，fail-closed 不放松）
  };

  async function l1SavedSessionStatus(entry, platform, name, restore = false) {
    const system = ['cl','ocean'].includes(platform);
    const saved = entry.plats?.[name];
    const node = system ? entry.loginSystems?.[platform] || entry.sysCred?.[platform]
      : restore ? entry.loginPlatforms?.[name] || saved : saved;
    const invalid = reason => ({ auth_status: 'EXPIRED', can_run: false, reason });
    const ready = (auth_status, ports = []) => restore && auth_status === 'SAVED'
      ? {auth_status:'CHECK_ERROR',can_run:false,reason:'session-busy'}
      : {auth_status, can_run:true, ports};
    if (!node) return invalid('platform-set-not-configured');
    const matching = !system && platformLoginConfigured(entry, name);
    if (!restore && !matching) return invalid('platform-set-not-configured');
    if (platform === 'jz') {
      const key = saved?.sessionKey;
      const record = key && LOGIN_TEST_SESSIONS.get(key);
      if (!saved?.idAnchor || (CUSTOMER_PANEL && key !== jzSessionKey(entry.acc, platformLoginScope(entry,'九州'))) ||
          !record || record.closing || record.servedAccount !== entry.acc) return invalid('jz-login-test-required');
      try {
        await selectedJzTicket(entry.acc,key,saved.idAnchor);
        return ready('VALID');
      } catch (error) {
        if (error.needHuman) return invalid(error.message);
        return {auth_status:'CHECK_ERROR',can_run:false,reason:'jz-ticket-check-unavailable'};
      }
    }
    if (CUSTOMER_PANEL && matching && ['ga','dz'].includes(platform)) {
      try {
        for (const slot of platform === 'dz' ? ['A','B'] : ['']) {
          const creds = slot ? saved.slots[slot] : saved;
          await selectedAutomaticTicket(entry,name,creds,slot ? creds.idAnchor || saved.idAnchor?.[slot] : saved.idAnchor,slot,restore);
        }
        return ready('VALID');
      } catch (e) {
        if (e.code === 'ENOENT' || ['login-test-required','ticket-owner-mismatch','ticket-expired','dz-owner-mismatch','account-mismatch'].includes(e.message)) return invalid('login-test-required');
        return {auth_status:'CHECK_ERROR',can_run:false,reason:'session-check-failed'};
      }
    }
    if (platform === 'fh' && CUSTOMER_PANEL && matching) {
      try {
        await selectedFhTicket(entry, saved, restore);
        return ready('VALID');
      } catch (e) {
        if (e.code === 'ENOENT' || ['login-test-required', 'session-process-changed', 'fh-ticket-expired', 'fh-ticket-mismatch', 'session-profile-missing'].includes(e.message)) return invalid('login-test-required');
        return {auth_status:'CHECK_ERROR',can_run:false,reason:'session-check-failed'};
      }
    }
    if (platform === 'zh' && CUSTOMER_PANEL && saved?.idAnchor && matching) {
      try { await selectedZhTicket(entry,saved,restore); return ready('VALID'); }
      catch (e) {
        if (e.code === 'ENOENT' || ['zh-ticket-expired','zh-ticket-mismatch','zh-ticket-login-required'].includes(e.message)) return invalid('login-test-required');
        return {auth_status:'CHECK_ERROR',can_run:false,reason:'session-check-failed'};
      }
    }
    if (platform === 'yy' && CUSTOMER_PANEL && saved?.idAnchor && matching) {
      try { await selectedYyTicket(entry,saved,restore); return ready('VALID'); }
      catch (e) {
        if (e.code === 'ENOENT' || ['login-test-required','account-mismatch','yy-snapshot-mismatch','yy-ticket-missing','yy-ticket-expired','yy-identity-mismatch'].includes(e.message)) return invalid(e.message);
        return {auth_status:'CHECK_ERROR',can_run:false,reason:'session-check-failed'};
      }
    }
    const ports = [];
    let pending = false;
    for (const slot of platform === 'dz' ? ['A', 'B'] : ['']) {
      const credentials = slot ? node.slots?.[slot] : node;
      if (!credentials?.account || !credentials.password) return invalid('login-test-required');
      const key = await resolveLoginTestKey(name, slot, credentials.account, credentials.password, entry.acc, entry.id);
      const record = LOGIN_TEST_SESSIONS.get(key);
      if (!record || record.closing || record.servedAccount !== entry.acc || record.plat !== name) return invalid('login-test-required');
      const anchor = slot ? saved?.slots?.[slot]?.idAnchor || saved?.idAnchor?.[slot] : saved?.idAnchor;
      if (matching && (slot || ['qm', 'ga', 'zh', 'yy'].includes(platform)) && !matchesPlatformSessionAnchor(anchor, record)) return invalid('account-mismatch');
      if (restore && record.mode === 'automatic') {
        try {
          const restored = await ACCOUNT_SESSIONS.load(key, credentials, ACCOUNT_WORK.getStore(), {restoreOnly:true});
          ports.push(restored.port);
          continue;
        } catch (e) {
          const why = e.detail || e.message;
          if (/account-mismatch|identity-mismatch|session-expired|login-required|snapshot-file-missing/.test(why)) return invalid(why);
          return {auth_status:'CHECK_ERROR',can_run:false,reason:'session-check-failed'};
        }
      }
      if (record.mode === 'automatic') {
        try {
          const snapshot = readBrowserSnapshot(PROJECT_ROOT, key);
          if (snapshot.platform !== name || snapshot.servedAccount !== entry.acc || snapshot.identity !== record.identity) return invalid('account-mismatch');
        } catch { return invalid('login-test-required'); }
        const worker = ACCOUNT_SESSIONS.workerRecords.get(record.profile);
        if (!worker || worker.loadedKey !== key || worker.loading || worker.port !== record.port) { pending = true; continue; }
      }
      const lease = acquireLease('port:' + record.port, { purpose: 'l1-session-status' });
      if (!lease) { pending = true; continue; }
      try {
        if (restore && record.mode === 'human' && !(await loginTestAlive(record.port))) {
          await reopenSavedBrowser(key, record, false);
        }
        if (!(await ownsLoginTestProcess(record)) || !(await loginTestAlive(record.port))) {
          if (record.mode === 'automatic') { pending = true; continue; }
          return invalid('session-process-changed');
        }
        const auth = await verifiedLoginTestSession({ ...record, loginAccount: credentials.account });
        if (!auth.ok) return /check-failed|timeout|unavailable/.test(auth.reason)
          ? {auth_status:'CHECK_ERROR',can_run:false,reason:auth.reason} : invalid(auth.reason);
        ports.push(record.port);
      } finally { releaseLease(lease); }
    }
    return ready(pending ? 'SAVED' : 'VALID', ports);
  }

  if (CUSTOMER_PANEL && req.method === 'POST' && url.pathname === '/api/l1/auth/restore') {
    if (req.headers['x-workbench-session'] !== 'check' || req.headers.origin !== 'http://' + req.headers.host)
      return send(res, 403, '{}', MIME['.json']);
    const account = l1AuthAcc(url.searchParams.get('account_id'));
    const [chain, bid] = String(url.searchParams.get('tier') || '').split(':');
    const code = url.searchParams.get('platform');
    const name = ({ocean:'巨量',cl:'创量'})[code] || L1_PLATS[code]?.name;
    const entry = account && L4_ACC().includes(account) && ['std','nb'].includes(chain) && bSetOf(bid,account,chain);
    if (!entry || entry.builtin || typeof name !== 'string') return send(res,400,'{}',MIME['.json']);
    res.setHeader('Cache-Control','no-store');
    withAccountWork(account,'session-status',()=>l1SavedSessionStatus(entry,code,name,true))
      .then(status=>send(res,200,JSON.stringify(status.auth_status ? status : {auth_status:'CHECK_ERROR',can_run:false}),MIME['.json']))
      .catch(()=>send(res,503,JSON.stringify({auth_status:'CHECK_ERROR',can_run:false}),MIME['.json']));
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/l1/auth/status') {
    const platform = l1AuthPlat(url.searchParams.get('platform'));
    const account_id = l1AuthAcc(url.searchParams.get('account_id'));
    if (!platform) return l1AuthBad('platform-required', '所有认证接口必须带 platform（禁只按 account_id 查询）');
    if (!account_id) return l1AuthBad('account-required', 'account_id 只认 A/B/C');
    const tier = String(url.searchParams.get('tier') || '');   // 2026-11-19：带档查（换档重检；不带=只判 Redis 8 步+回执层）
    const tr = tier ? l1TierResolve(account_id, tier, platform) : { ok: true, accounts: [], fp: '' };
    if (tier && !tr.ok) return l1AuthBad(tr.error, tr.note);
    res.setHeader('Cache-Control', 'no-store');
    if (!L4_ACC().includes(account_id)) return l1AuthBad('account-not-served', '本机不服务该账号');
    const entry = tr.setId ? bSetOf(tr.setId, account_id, tr.chain) : null;
    if (entry && !entry.builtin) {
      return l1SavedSessionStatus(entry, platform, L1_PLATS[platform]?.name)
        .then(status => send(res, 200, JSON.stringify(status), MIME['.json']))
        .catch(() => send(res, 503, JSON.stringify({ auth_status: 'CHECK_ERROR', can_run: false, reason: 'session-check-failed' }), MIME['.json']));
    }
                    // 400 → 前端映射红（tier-changed 口径）
    if (tier && tr.incomplete) return l1AuthBad('cred-incomplete', '该平台账号/密码半配（只填一个），无法建立比对基准——请在档管理补齐或清空');
    checkAuth({ platform, account_id, token: l1AuthBearer(req), expectAccounts: tr.accounts, expectFp: tr.fp, receiptAccounts: l1ReceiptAccounts(platform, account_id) })
      .then(async r => {
        // 2026-11-19 作者令⑤：失败原因映射到认证状态——非绿时带最近一次登录失败现场（如 env-not-ready）
        let lasterr = null;
        if (r.auth_status && r.auth_status !== 'VALID') { const le = await getLoginErr(platform, account_id); if (le) lasterr = le; }
        return send(res, r.http || 200, JSON.stringify({
          platform, account_id,
          auth_status: r.auth_status, can_run: r.can_run === true, need_login: r.need_login === true,
          login_mode: LOGIN_MODE[platform] || 'auto',
          reason: r.reason === undefined ? null : r.reason,
          ttl_seconds: r.ttl_seconds || 0,
          ...(r.error ? { error: r.error } : {}),
          ...(lasterr ? { last_login_error: lasterr } : {}),
          checked_at: Math.floor(Date.now() / 1000),
        }), MIME['.json']);
      })
      .catch(e => l1AuthDown(platform, account_id, String((e && e.message) || e).slice(0, 120)));
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/l1/auth/auto-login') {
    l1AuthBody(req, async raw => {
      let body; try { body = JSON.parse(raw); } catch { return send(res, 400, JSON.stringify({ error: 'bad json' }), MIME['.json']); }
      const platform = l1AuthPlat(body.platform), account_id = l1AuthAcc(body.account_id);
      const tier = String(body.tier || '');   // 2026-11-19：登录时记录所选档的平台账号（换档比对依据）
      if (!platform) return l1AuthBad('platform-required', 'auto-login 必须带 platform');
      if (!account_id) return l1AuthBad('account-required', 'account_id 只认 A/B/C');
      // 第一层闭环入口（2026-11-19 作者令）：auto-login **执行前**先做档位配置一致性校验——tier 必给、注册表必有、凭据禁半配
      const tr = l1TierResolve(account_id, tier, platform);
      if (!tr.ok) return l1AuthBad(tr.error, tr.note);
      if (tr.incomplete) return l1AuthBad('cred-incomplete', '该平台账号/密码半配（只填一个）——请在档管理补齐或清空，禁静默回落 config');
      if (process.env.L1_PROBE_ALLOW !== '1') return l1AuthBad('run-disabled', '本机 panel 未开放跑手执行');
      if (LOGIN_MODE[platform] !== 'auto') return l1AuthBad('login-mode-manual', `${platform} 走有头手动登录，请用 manual-login`);
      if (!L1_LOGIN_SUPPORT.includes(platform)) return l1AuthBad('unsupported-platform', `${platform} 未接登录执行体（宜阅已放弃）`);
      const health = await storeHealth();
      if (!health.ok) return l1AuthDown(platform, account_id, health.error ? `存储不可达：${health.error}` : `存储只读（state=${health.state}），fail-closed 拒发 token`);
      if (L1C.active) return l1AuthBad('loginjob-busy', '已有登录作业在跑（单飞）');
      if (l1cRunBusy(platform)) return l1AuthBad('login-run-busy', '该平台有 L1/登录作业在跑');
      L1C.active = true;
      try {
        let r = null, j = null, alive = false, envNotReady = false, detail = '', attempts = 0;
        for (let attempt = 1; attempt <= 2; attempt++) {   // 2026-11-19 作者令：环境未就绪 → **自动重试一次**（禁直接退 2 让人工跑 ensure-port）
          attempts = attempt;
          r = await probeSpawn(path.join(PROJECT_ROOT, 'runner', 'l1-login.mjs'), ['refresh', platform, '--acc', account_id], { ACCOUNT: account_id }, 300000);
          j = l1AuthLastJson(r.stdout);
          alive = !!(j && j.alive);
          detail = (j && j.detail) || String(r.stderr || '').slice(-400);
          envNotReady = !alive && ((j && j.error === 'env-not-ready') || classifyLoginError(detail) === 'env-not-ready' || classifyLoginError(String(r.stderr || '')) === 'env-not-ready');
          if (alive || !envNotReady || attempt === 2) break;
          console.log(`[l1-auth] auto-login env-not-ready → 自动重试一次 ${platform}/${account_id}（attempt1: ${String(detail).slice(0, 160)}）`);
          await new Promise(res2 => setTimeout(res2, 1500));
        }
        if (!alive) {
          const errCode = envNotReady ? 'login-env-not-ready' : 'login-failed';
          try { await setLoginErr(platform, account_id, { code: errCode, detail, tier }); } catch { /* 现场写失败不改判 */ }
          console.log(`[l1-auth] auto-login fail ${platform}/${account_id} attempts=${attempts} error=${errCode} detail=${String(detail).slice(0, 160)}`);
          return send(res, 400, JSON.stringify({ ok: false, error: errCode, retryable: envNotReady, attempts, exit: r && r.exitCode, needHuman: !!(j && j.needHuman), detail }), MIME['.json']);
        }
        try { await clearLoginErr(platform, account_id); } catch { /* 登录成功清掉旧失败现场 */ }
        const issued = await issueToken({ platform, account_id, login_mode: 'auto', login_accounts: tr.accounts, tier, tier_fp: tr.fp });
        console.log(`[l1-auth] auto-login ok ${platform}/${account_id} ttl=${issued.ttl} attempts=${attempts}`);
        return send(res, 200, JSON.stringify({ ok: true, platform, account_id, token: issued.token, auth_status: 'VALID', can_run: true, ttl_seconds: issued.ttl, cred_source: tr.credSource, attempts, detail: (j && j.detail) || '' }), MIME['.json']);
      } catch (e) {
        if (e instanceof RedisDown) return l1AuthDown(platform, account_id, '签发期存储异常，未发 token');
        return send(res, 400, JSON.stringify({ ok: false, error: 'login-exec-error', detail: String((e && e.message) || e).slice(-400) }), MIME['.json']);
      } finally { L1C.active = false; }
    });
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/l1/auth/manual-login') {
    l1AuthBody(req, async raw => {
      let body; try { body = JSON.parse(raw); } catch { return send(res, 400, JSON.stringify({ error: 'bad json' }), MIME['.json']); }
      const platform = l1AuthPlat(body.platform), account_id = l1AuthAcc(body.account_id);
      const tier = String(body.tier || '');   // 2026-11-19：登录时记录所选档的平台账号（换档比对依据）
      if (!platform) return l1AuthBad('platform-required', 'manual-login 必须带 platform');
      if (!account_id) return l1AuthBad('account-required', 'account_id 只认 A/B/C');
      // 第一层闭环入口（2026-11-19 作者令）：manual-login 同样先过档位配置一致性校验
      const tr = l1TierResolve(account_id, tier, platform);
      if (!tr.ok) return l1AuthBad(tr.error, tr.note);
      if (tr.incomplete) return l1AuthBad('cred-incomplete', '该平台账号/密码半配（只填一个）——请在档管理补齐或清空，禁静默回落 config');
      if (process.env.L1_PROBE_ALLOW !== '1') return l1AuthBad('run-disabled', '本机 panel 未开放跑手执行');
      if (LOGIN_MODE[platform] !== 'manual') return l1AuthBad('login-mode-auto', `${platform} 是自动登录平台，请用 auto-login`);
      if (L1_MANUAL.has(platform)) return l1AuthBad('manual-login-busy', '该平台已有手动登录在进行');
      const health = await storeHealth();
      if (!health.ok) return l1AuthDown(platform, account_id, health.error ? `存储不可达：${health.error}` : `存储只读（state=${health.state}），fail-closed 拒发起`);
      const sid = 'sid-' + randomUUID();
      try { await setPending(platform, account_id, sid, { done: false, platform, account_id, opened: false }, 300); }
      catch (e) { return l1AuthDown(platform, account_id, 'pending 写入期存储异常'); }
      const zzz = ms => new Promise(r => setTimeout(r, ms));
      L1_MANUAL.add(platform);
      let note = '', opened = false;
      try {
        if (platform === 'jz') {
          note = '九州需在面板「档管理 → 测试登录」完成扫码并保存（本接口不另开窗口）；保存后本页会自动变绿';
        } else {
          const r = await probeSpawn(path.join(PROJECT_ROOT, 'runner', 'l1-login.mjs'), ['probe', platform, '--acc', account_id], { ACCOUNT: account_id }, 180000);
          const j = l1AuthLastJson(r.stdout);
          if (j && j.alive) {
            const issued = await issueToken({ platform, account_id, login_mode: 'manual', login_accounts: tr.accounts, tier, tier_fp: tr.fp });
            await setPending(platform, account_id, sid, { done: true, platform, account_id, token: issued.token, ttl_seconds: issued.ttl }, 300);
            opened = true;
            note = '该平台登录态本就有效，已直接签发';
          } else if (j && j.needHuman) {
            for (const port of (Array.isArray(j.ports) ? j.ports : [])) {
              const pr = await portOp(Number(port), 'headed', null);
              if (pr && pr.ok) opened = true;
            }
            note = (j.detail || '已开有头窗，请在窗口完成登录') + '（完成后本页自动轮询变绿）';
          } else {
            L1_MANUAL.delete(platform);
            return send(res, 400, JSON.stringify({ ok: false, error: 'login-probe-failed', exit: r.exitCode, detail: (j && j.detail) || String(r.stderr || '').slice(-400) }), MIME['.json']);
          }
        }
      } catch (e) {
        L1_MANUAL.delete(platform);
        if (e instanceof RedisDown) return l1AuthDown(platform, account_id, 'manual 登录期存储异常');
        return send(res, 400, JSON.stringify({ ok: false, error: 'login-probe-error', detail: String((e && e.message) || e).slice(-400) }), MIME['.json']);
      }
      // 有界 watcher（300s，与 pending TTL 同窗）：探到登录成功 → 签发 → pending done+token（前端据此再轮询 status）
      const deadline = Date.now() + 300000;
      (async () => {
        try {
          while (Date.now() < deadline) {
            await zzz(3000);
            let alive = false;
            if (platform === 'jz') {
              const c = await l1cSavedJz(account_id);
              alive = !!(c && c.ok && c.alive);
            } else {
              const r = await probeSpawn(path.join(PROJECT_ROOT, 'runner', 'l1-login.mjs'), ['probe', platform, '--acc', account_id], { ACCOUNT: account_id }, 180000);
              const j = l1AuthLastJson(r.stdout);
              alive = !!(j && j.alive);
            }
            if (alive) {
              const issued = await issueToken({ platform, account_id, login_mode: 'manual', login_accounts: tr.accounts, tier, tier_fp: tr.fp });
              await setPending(platform, account_id, sid, { done: true, platform, account_id, token: issued.token, ttl_seconds: issued.ttl }, 300);
              console.log(`[l1-auth] manual-login ok ${platform}/${account_id} sid=${sid}`);
              return;
            }
          }
          await setPending(platform, account_id, sid, { done: false, timeout: true, platform, account_id }, 300);
          console.log(`[l1-auth] manual-login timeout ${platform}/${account_id} sid=${sid}`);
        } catch (e) {
          console.error(`[l1-auth] manual watcher ${platform} 异常（不改判，pending 到期即红）: ${String((e && e.message) || e).slice(0, 160)}`);
        } finally { L1_MANUAL.delete(platform); }
      })();
      return send(res, 200, JSON.stringify({ ok: true, login_session_id: sid, platform, account_id, opened, expires_in: 300, cred_source: tr.credSource, note }), MIME['.json']);
    });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/l1/auth/pending') {
    const platform = l1AuthPlat(url.searchParams.get('platform'));
    const account_id = l1AuthAcc(url.searchParams.get('account_id'));
    const sid = String(url.searchParams.get('session_id') || '');
    if (!platform) return l1AuthBad('platform-required', 'pending 必须带 platform');
    if (!account_id) return l1AuthBad('account-required', 'account_id 只认 A/B/C');
    if (!sid) return l1AuthBad('session-id-required');
    getPending(platform, account_id, sid)
      .then(p => (p ? send(res, 200, JSON.stringify({ ok: true, platform, account_id, ...p }), MIME['.json'])
                    : send(res, 404, JSON.stringify({ ok: false, error: 'pending-not-found' }), MIME['.json'])))
      .catch(e => l1AuthDown(platform, account_id, String((e && e.message) || e).slice(0, 120)));
    return;
  }

  if (req.method === 'POST' && url.pathname === '/api/l1/auth/logout') {
    l1AuthBody(req, async raw => {
      let body; try { body = JSON.parse(raw); } catch { return send(res, 400, JSON.stringify({ error: 'bad json' }), MIME['.json']); }
      const platform = l1AuthPlat(body.platform), account_id = l1AuthAcc(body.account_id);
      if (!platform) return l1AuthBad('platform-required', 'logout 必须带 platform');
      if (!account_id) return l1AuthBad('account-required', 'account_id 只认 A/B/C');
      const claims = parseBearer(l1AuthBearer(req));
      if (!claims) return l1AuthBad('bad-bearer', '登出需带有效签名的 Bearer');
      if (claims.platform !== platform || String(claims.account_id) !== String(account_id)) return l1AuthBad('platform-mismatch', 'token 的 platform/account_id 与请求不符');
      try {
        await logoutSession({ platform, account_id, jti: String(claims.jti) });
        return send(res, 200, JSON.stringify({ ok: true, platform, account_id, auth_status: 'LOGOUT', can_run: false }), MIME['.json']);
      } catch (e) {
        if (e instanceof RedisDown) return l1AuthDown(platform, account_id, '登出期存储异常，未改状态');
        return send(res, 400, JSON.stringify({ ok: false, error: 'logout-failed', detail: String((e && e.message) || e).slice(0, 200) }), MIME['.json']);
      }
    });
    return;
  }
  // 2026-11-09 仓库进度条：在跑条目只读快照（jz1 页轮询；轻量纯内存，无副作用）
  if (req.method === 'GET' && url.pathname === '/api/jz1/progress') {
    return send(res, 200, JSON.stringify({ ok: true, runs: [...runProgress.values()] }), MIME['.json']);
  }
  // 一阶段出参·六平台（jz1.html：填书名 → 真建链 → 契约，启动页面/启动参数拆开）；/api/l1out 为同义别名
  if (req.method === 'POST' && (url.pathname === '/api/jz1' || url.pathname === '/api/l1out')) {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 1e5) req.destroy(); });
    req.on('end', () => {
      let body; try { body = JSON.parse(raw); } catch { return send(res, 400, JSON.stringify({ error: 'bad json' }), MIME['.json']); }
      // 2026-11-09 书籍ID 可选（jz1「书籍ID(可选)」列）：body.bookId（单本请求）或条目对象 {book,id}（多本各带各的）；
      //   ID 校验 [A-Za-z0-9_-]{1,64}（七猫/点众/番茄数字、知乎19位、九州uuid含中划线）；旧调用纯书名字符串=零变化
      if (body.deliveryChecks !== undefined) {
        if (!(windowsCustomer || CUSTOMER_PANEL) || !Array.isArray(body.deliveryChecks) || !body.deliveryChecks.length ||
            !L4_ACC().includes(body.acc)) return send(res, 400, JSON.stringify({ok:false,error:'bad-delivery-check'}), MIME['.json']);
        const checks = body.deliveryChecks.map(target => {
          const entry = bSetOf(String(target?.accSet || ''), body.acc, target?.chain === 'nb' ? 'nb' : 'std');
          const delivery = l1DeliveryCheck(entry, String(target?.platform || ''));
          if (!delivery.ok) return delivery;
          const ids = Array.isArray(target.cidIds) ? target.cidIds.filter(id => id !== entry.orangeSeedCid || entry.route !== 'wechat') : [];
          if (!ids.length || ids.some(id => typeof id !== 'string' || !id || !deliveryCidEntry(entry,id))) {
            return {ok:false,error:'cid-stale',note:'请选择有效的目标 CID，或重新核验投放账户组'};
          }
          return delivery;
        });
        return send(res, 200, JSON.stringify({ok:checks.every(check => check.ok),checks}), MIME['.json']);
      }
      const idOk = s => /^[A-Za-z0-9_-]{1,64}$/.test(s);
      const topId = String(body.bookId ?? '').trim();
      if (topId && !idOk(topId)) return send(res, 400, JSON.stringify({ error: 'bad-book-id' }), MIME['.json']);
      const books = [];
      for (const b of (Array.isArray(body.books) ? body.books : [])) {
        let s, bid = '';
        if (b && typeof b === 'object' && !Array.isArray(b)) {
          s = String(b.book ?? b.name ?? b.书名 ?? '').trim().replace(/^《|》$/g, '');
          bid = String(b.id ?? b.bookId ?? b.书籍ID ?? '').trim();
        } else {
          s = String(b ?? '').trim().replace(/^《|》$/g, '');
        }
        if (bid && !idOk(bid)) return send(res, 400, JSON.stringify({ error: 'bad-book-id', book: s.slice(0, 40) }), MIME['.json']);
        // 2026-11-09 纯ID行档（作者令「单行只输入id → 默认走id搜索」）：书名空但 ID 有 → 放行（跑手按 ID 反查书名）；名/ID 都空才丢
        if (!s && !bid) continue;
        if (s && (s.length > 100 || /[\n\r\0]/.test(s))) return send(res, 400, JSON.stringify({ error: 'bad-book', book: s.slice(0, 40) }), MIME['.json']);
        books.push({ name: s, id: bid });
      }
      if (!books.length) return send(res, 400, JSON.stringify({ error: 'no-books' }), MIME['.json']);
      if (books.length > 20) return send(res, 400, JSON.stringify({ error: 'too-many', max: 20 }), MIME['.json']);
      if (topId) {
        if (books.length > 1) return send(res, 400, JSON.stringify({ error: 'book-id-needs-single-book', note: '多本请用条目对象 {book,id} 各带各的 ID' }), MIME['.json']);
        if (!books[0].id) books[0].id = topId;
      }
      const acc = ['A', 'B', 'C'].includes(body.acc) ? body.acc : 'A'; // 缺省 A；A/B/C（2026-11-08 接 C），坏值走 runL1 bad-account 兜底
      const platform = String(body.platform || 'jz'); // 缺省九州（向后兼容旧调用）
      const chain = body.chain === 'nb' ? 'nb' : 'std'; // 2026-11-03 NB 并入 jz1：缺省 std（旧调用零变化）
      // 2026-11-09 RCA 根治（2e 请求级日志）：只记元数据/退出码/耗时，禁记凭据、config 内容、promoteUrl 全文、token
      const _bk = books.slice(0, 20).map(b => {
        const n = String(b.name || '').trim(), i = String(b.id || '').trim();
        return (n || i ? (n || `ID:${i}`) : '').slice(0, 40);
      }).filter(Boolean).join('|');
      const _t0 = Date.now();
      console.log(`[l1] req plat=${platform} acc=${acc} chain=${chain} books=${_bk}×${books.length} confirmReal=${body.confirmReal === true}`);
      runL1(platform, acc, books, body.confirmReal === true, chain, String(body.accSet || '').trim(), () => res.destroyed, body.instanceId, body.cidIds).then(r => { // 2026-11-13 C·cid-2：accSet 由 jz1 选池后随请求体传入（缺=acc-set-required 拦）
        const rs = Array.isArray(r && r.results) ? r.results : [];
        const _res = rs.length
          ? rs.map(x => `${String(x.book || '').slice(0, 20)}:exit=${x.exitCode}/ms=${x.ms}/timeout=${x.timeout ? 1 : 0}/ok=${x.ok ? 1 : 0}`).join(' | ')
          : `ok=${r && r.ok} error=${(r && r.error) || '-'}`;
        console.log(`[l1] res plat=${platform} acc=${acc} chain=${chain} ok=${r && r.ok} exit=[${rs.map(x => x.exitCode).join(',')}] ms=[${rs.map(x => x.ms).join(',')}] timeout=[${rs.map(x => (x.timeout ? 1 : 0)).join(',')}]${r && r.error ? ' error=' + r.error : ''} ${_res} total_ms=${Date.now() - _t0}`);
        // 2026-11-11 RCA 缺口①（追加行）：失败本 stderr 尾 2 行独立成行落日志（`[l1] fail … tail=`），只加日志不改判定
        for (const x of rs) {
          if (!(x && ((x.exitCode !== 0) || x.timeout))) continue;   // 只记失败本，成功本不打（防日志膨胀）
          const _tail = String(x.stderrTail || '').trim().split('\n').map(s => s.trim()).filter(Boolean).slice(-2)
            .join(' ⏎ ').replace(/[A-Za-z0-9+/_=%-]{20,}/g, '<略>').slice(0, 400);   // 尾 2 行；≥20 字符长 token 一律遮蔽；截 400 字
          console.log(`[l1] fail book=${String(x.book || '').slice(0, 30)} exit=${x.exitCode} timeout=${x.timeout ? 1 : 0} tail=${_tail || '(空)'}`);
        }
        // 2026-11-11 RCA 缺口①：失败结果（exitCode!==0 或 timeout）把 stderrTail 逐行落进 panel.log——
        //   此前 [l1] res 只记元数据，exit=null/-1 拿不到报错正文只能靠时间窗猜。只加打印，不改判定/重试/写入；
        //   成功（exitCode===0 且非 timeout）一个字都不打；每行前缀 [l1-err]，只留尾部 ≤12 行防日志膨胀。
        {
          const _bad = (rs.length ? rs : [r]).filter(x => x && (x.exitCode !== 0 || x.timeout));
          for (const b of _bad) {
            const _lines = String((b && b.stderrTail) || '').split(/\r?\n/).filter(l => l.trim()).slice(-12);
            for (const l of _lines) console.error(`[l1-err] ${l}`);
          }
        }
        send(res, 200, JSON.stringify(r), MIME['.json']);
      }).catch(e => {
        console.error('[l1] error ' + ((e && e.stack) || e));
        send(res, 200, JSON.stringify({ ok: false, error: 'l1-crash', note: String((e && e.message) || e) }), MIME['.json']);
      });
    });
    return;
  }
  // L4 出策略（l4.html：书名+启动两参+平台+命名码 → 组合分配 → 真存策略）；GET state=只读余量
  // 2026-11-09 C·NB 入库段（design §4）：jz1 送L4 前先入库 → 本端点 spawn ocean-add + 解析契约
  // 2026-11-09 RCA 根治＋可视化：NDJSON 流式响应（queued/step/log/done）+ 单飞闸 + 串行队列（见 nbIngest 节）
  if (req.method === 'POST' && url.pathname === '/api/nb-ingest') {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 1e5) req.destroy(); });
    req.on('end', () => {
      let body; try { body = JSON.parse(raw); } catch { return send(res, 400, JSON.stringify({ error: 'bad json' }), MIME['.json']); }
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
      const emit = evt => { try { res.write(JSON.stringify(evt) + '\n'); } catch { /* 客户端断开 */ } };
      const key = JSON.stringify([String(body.acc || '').toUpperCase(), String(body.book || '').trim().replace(/^《|》$/g, ''), body.platform, body.chain, body.accSet || '', body.accSetContext?.executionDigest || '', body.startCh, body.mark]);
      if (NB_ING.jobs.has(key)) {
        emit({ done: true, ok: false, error: 'already-running', note: '该书入库任务进行中/排队中——单飞闸未重复派发，等当前任务出结果再送' });
        console.log(`[nb-ingest] dup-blocked ${key}`); return res.end();
      }
      if (NB_ING.queue.length >= 20) {
        emit({ done: true, ok: false, error: 'queue-full', note: '入库队列已满（20），稍后再送' }); return res.end();
      }
      const job = { key, body, emit, res, t0: Date.now() };
      NB_ING.jobs.set(key, job);
      NB_ING.queue.push(job);
      nbCloseCancel(String(body.acc || '').toUpperCase()); // 2026-11-13 方案A：新任务进队即撤宽限关，热口复用
      const pos = NB_ING.queue.length + (NB_ING.running ? 1 : 0);
      console.log(`[nb-ingest] req ${key} queue=${NB_ING.queue.length} jobs=${NB_ING.jobs.size}`);
      if (NB_ING.running || NB_ING.queue.length > 1) emit({ queued: true, position: pos, note: `排队中（前面还有 ${Math.max(0, pos - 1)} 本）` });
      nbPump();
    });
    return;
  }
  // 2026-11-09 两段式改版（docs/NB两段式-全量入库批回查-计划.md）：第二段「一起回查」——
  // 全量入库收齐后整批一次回行 ID（只读回查无需 confirmReal）；NDJSON 流式（log/done），单飞闸 NB_VRF
  if (req.method === 'POST' && url.pathname === '/api/nb-verify') {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 1e5) req.destroy(); });
    req.on('end', () => {
      let body; try { body = JSON.parse(raw); } catch { return send(res, 400, JSON.stringify({ error: 'bad json' }), MIME['.json']); }
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
      const emit = evt => { try { res.write(JSON.stringify(evt) + '\n'); } catch { /* 客户端断开 */ } };
      if (NB_ING.running || NB_ING.queue.length) { emit({ done: true, ok: false, error: 'ingest-busy', note: '入库队列未跑完——先收齐第一段入库结果再批查' }); return res.end(); }
      if (NB_VRF.running) { emit({ done: true, ok: false, error: 'verify-running', note: '批查进行中——单飞闸未重复派发' }); return res.end(); }
      NB_VRF.running = true;
      nbCloseCancel(String(body.acc || '').toUpperCase()); // 2026-11-13 方案A：批查进队即撤宽限关
      console.log(`[nb-verify] req acc=${body.acc} books=${(body.books || []).length}`);
      nbVerify(body, emit).then(r => {
        emit({ done: true, ...r });
        console.log(`[nb-verify] res ok=${r && r.ok} total=${r && r.total} missing=${r && r.missing && r.missing.length} exit=${r && r.exitCode}${r && r.error ? ' error=' + r.error : ''}`);
      }).catch(e => {
        emit({ done: true, ok: false, error: 'verify-crash', note: String((e && e.message) || e) });
        console.error('[nb-verify] crash ' + ((e && e.stack) || e));
      }).finally(() => {
        try { res.end(); } catch { /* 客户端已断 */ }
        NB_VRF.running = false;
        nbCloseIdle(String(body.acc || '').toUpperCase());
      });
    });
    return;
  }
  // Reset only the explicit account/chain/set scope, under the account mutation gate.
  if (req.method === 'POST' && url.pathname === '/api/l4/reset-axis') {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 1e5) req.destroy(); });
    req.on('end', async () => {
      let body; try { body = JSON.parse(raw || '{}'); } catch { return send(res, 400, JSON.stringify({ ok: false, error: 'bad-json' }), MIME['.json']); }
      const acc = String(body.acc || L4_ACC()[0] || '').toUpperCase();
      if (!L4_ACC().includes(acc)) return send(res, 400, JSON.stringify({ ok: false, error: 'account-not-served' }), MIME['.json']);
      if (CUSTOMER_PANEL && !body.set) return send(res, 400, JSON.stringify({ ok: false, error: 'acc-set-required', note: '请先选择本机账户档' }), MIME['.json']);
      if (body.confirm !== true) return send(res, 400, JSON.stringify({ ok: false, error: 'confirm-required', note: '重置须明确确认当前账号/链/档' }), MIME['.json']);
      if (!['axis', 'account'].includes(String(body.target || ''))) return send(res, 400, JSON.stringify({ ok: false, error: 'bad-reset-target' }), MIME['.json']);
      if (process.env.L1_PROBE_ALLOW !== '1') return send(res, 400, JSON.stringify({ ok: false, error: 'run-disabled' }), MIME['.json']);
      if (l4Active > 0 || NB_ING.running || NB_ING.queue.length || NB_VRF.running) return send(res, 400, JSON.stringify({ ok: false, error: 'work-busy', note: '面板有在途策略/入库/批查，本次未重置' }), MIME['.json']);
      try {
        const result = await withAccountWork(acc, 'l4-reset', async () => {
          const [combo, rotate] = await Promise.all([import('../combo.mjs'), import('../cl-acc-rotate.mjs')]);
          return l4LedgerReset({ ...body, acc }, combo, rotate);
        }, { exclusive: true });
        console.log('[l4-reset] ' + JSON.stringify({ acc, chain: body.chain || 'std', set: body.set || '', target: body.target, ok: result.ok, error: result.error }));
        return send(res, 200, JSON.stringify(result), MIME['.json']);
      } catch (error) {
        console.error('[l4-reset] refused: ' + String(error?.code || error?.name || 'ledger-error'));
        return send(res, 200, JSON.stringify(l4LedgerFailure(error)), MIME['.json']);
      }
    });
    return;
  }
  // 2026-11-14 作者令清理：/api/l4/accpools（cid 双池状态展示）随 cid 定制整体移除——L4 不设池选择/池展示，池只认 L1 行载荷
  // 2026-11-10 L4 进度条：只读快照接口（l4.html 2s 轮询渲染跑中行走格进度条）——纯展示，不改任何状态
  if (req.method === 'GET' && url.pathname === '/api/l4/orange-seeds') {
    const sets = windowsCustomer ? L4_ACC().flatMap(acc=>['std','nb'].flatMap(chain=>
      bSetsList(acc,chain).filter(entry=>entry.route==='wechat').map(entry=>({
        acc,id:entry.id,instance:poolInstance(entry),seed:seedChoices(entry).find(item=>item.cid===entry.orangeSeedCid) || null
      })))) : [];
    return send(res,200,JSON.stringify({sets}),MIME['.json']);
  }
  if (req.method === 'GET' && url.pathname === '/api/l4/progress') {
    const accQ = String(url.searchParams.get('acc') || L4_ACC()[0] || 'A').toUpperCase();
    const acc = ['A', 'B', 'C'].includes(accQ) ? accQ : 'A';
    if (!L4_ACC().includes(acc)) return send(res, 400, JSON.stringify({ ok: false, error: 'account-not-served', note: `本机 panel 不服务 L4 账号 ${acc}` }), MIME['.json']);
    const now = Date.now();
    const rows = [...l4Prog.values()].filter(p => p.acc === acc).map(p => ({
      clientRunId: p.clientRunId, book: p.book, acc: p.acc, chain: p.chain, platform: p.platform, platCN: p.platCN, port: p.port,
      stage: p.stage, stageSeq: p.stageSeq, stageName: L4_STAGE_CN[p.stage] || p.stage,
      pct: Math.round((p.stageSeq || 1) / L4_STAGES.length * 100),
      lastLog: p.lastLog,
      elapsedMs: now - p.startAt,   // panel 侧算好下发：浏览器可能在另一台机器，前端自算秒数会吃跨机时钟差
    }));
    return send(res, 200, JSON.stringify({ ok: true, rows, requests: [...l4Requests.values()].filter(request => request.acc === acc) }), MIME['.json']);
  }
  if (url.pathname === '/api/l4/pool') {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'GET') return send(res, 200, JSON.stringify(l4PoolState()), MIME['.json']);
    if (req.method === 'POST') {
      let raw = '';
      req.on('data', chunk => { raw += chunk; if (raw.length > 1024) req.destroy(); });
      req.on('end', () => {
        let size;
        try { size = JSON.parse(raw)?.size; } catch { /* Invalid JSON is handled by the size check. */ }
        if (!validL4PoolSize(size)) return send(res, 400, JSON.stringify({ ok: false, note: `本机可选 1–${L4_POOL_CAPACITY} 档` }), MIME['.json']);
        if (l4Active || l4Waiters.length) return send(res, 409, JSON.stringify({ ...l4PoolState(), ok: false, note: '请在策略任务结束后调整创量池' }), MIME['.json']);
        try { saveL4PoolSize(size); } catch {
          return send(res, 500, JSON.stringify({ ok: false, note: '创量池设置保存失败' }), MIME['.json']);
        }
        return send(res, 200, JSON.stringify(l4PoolState()), MIME['.json']);
      });
      return;
    }
  }
  if (req.method === 'GET' && url.pathname === '/api/l4/state') {
    const input = { acc: String(url.searchParams.get('acc') || L4_ACC()[0] || '').toUpperCase(),
      chain: String(url.searchParams.get('chain') || 'std'), set: String(url.searchParams.get('set') || '').trim(), cid:String(url.searchParams.get('cid') || '') };
    if (!L4_ACC().includes(input.acc)) return send(res, 400, JSON.stringify({ ok: false, error: 'account-not-served', accs: L4_ACC() }), MIME['.json']);
    if (CUSTOMER_PANEL && !input.set) {
      try {
        const entries = ['std','nb'].flatMap(chain => bSetsList(input.acc, chain));
        const instances = Object.fromEntries(entries.map(entry => [entry.id, poolInstance(entry)]));
        const cidNames = Object.fromEntries(entries.map(entry=>[poolInstance(entry),
          Object.fromEntries((entry.cids || []).map(group=>[group.id,group.name || '']))]));
        const tierOperatorNames = Object.fromEntries(entries.filter(entry => entry.deliveryPreset?.operatorName)
          .map(entry => [entry.chain + ':' + entry.id, entry.deliveryPreset.operatorName]));
        return send(res, 200, JSON.stringify({ ok:true, ...l4LedgerMetadata(input.acc), instances, cidNames, tierOperatorNames, combo:false,
          note:'从 L1 送入带账户档的记录后查看组合与账户池余量' }), MIME['.json']);
      } catch (error) {
        return send(res, 200, JSON.stringify(l4LedgerFailure(error)), MIME['.json']);
      }
    }
    Promise.all([import('../combo.mjs'), import('../cl-acc-rotate.mjs')]).then(([combo, rotate]) => {
      try { return send(res, 200, JSON.stringify(l4LedgerState(input, combo, rotate)), MIME['.json']); }
      catch (error) {
        console.error('[l4-state] refused: ' + String(error?.code || error?.name || 'ledger-error'));
        return send(res, 200, JSON.stringify({ ...l4LedgerMetadata(input.acc), ...l4LedgerFailure(error) }), MIME['.json']);
      }
    }).catch(error => send(res, 200, JSON.stringify({ ...l4LedgerMetadata(input.acc), ...l4LedgerFailure(error) }), MIME['.json']));
    return;
  }
  // ── 2026-11-17 L4 选素材人工闸（设计 §9.1）：素材库检索/存在性核验（只读；spawn cl-matsearch.mjs → 页内 fetch）──
  //  POST /api/l4/mat-search {keyword, acc?}              → 候选行（id/名/时长/创建）——弹层双路①「按书名提示候选」
  //  POST /api/l4/mat-check  {name?, material_id?, acc?}  → 精确名/ID 核验 + 33 字段条目——双路②「用户给素材名」+入队
  if (req.method === 'POST' && (url.pathname === '/api/l4/mat-search' || url.pathname === '/api/l4/mat-check')) {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 2e4) req.destroy(); });
    req.on('end', async () => {
      let body; try { body = JSON.parse(raw); } catch { return send(res, 400, JSON.stringify({ ok: false, error: 'bad json' }), MIME['.json']); }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return send(res, 400, JSON.stringify({ ok: false, error: 'bad-json' }), MIME['.json']);
      const accM = body.acc == null ? L4_ACC()[0] : body.acc;
      if (body.matKind != null && !['ordinary', 'carousel'].includes(body.matKind)) {
        return send(res, 400, JSON.stringify({ ok: false, error: 'bad-material-kind' }), MIME['.json']);
      }
      const isSearch = url.pathname.endsWith('mat-search');
      const source = String(body.source || 'material');   // 2026-11-20 P2：material（普通素材，默认）/ group（L6 图文组）
      const mode = source === 'group' && isSearch ? 'group' : (isSearch ? 'search' : (body.material_id != null ? 'entry' : 'check'));
      const kw = String(isSearch ? body.keyword || '' : (mode === 'entry' ? body.material_id : body.name || '')).trim();
      const fail = (error, note) => ({ ok: false, error, note });
      const reply = (result, status = 200) => send(res, status, JSON.stringify(result), MIME['.json']);
      const batchId = body.materialBatchId;
      if (batchId != null && (!isSearch || body.allPages !== true || typeof batchId !== 'string' || !/^[a-f0-9-]{36}$/i.test(batchId))) {
        return reply(fail('bad-material-batch', '素材批次无效'), 400);
      }
      if (!kw || (mode === 'entry' && !/^\d+$/.test(kw))) return reply(fail('bad-keyword', isSearch ? '缺 keyword' : '缺 name（精确名）或 material_id（数字）'), 400);
      if (!L4_ACC().includes(accM)) return reply(fail('account-not-served', '本机不服务此 L4 账号'), 400);
      const script = path.join(PROJECT_ROOT, 'runner', 'cl-matsearch.mjs');
      if (!fs.existsSync(script)) return reply(fail('matsearch-not-shipped', '本机未下发选素材/自动提交件（runner/cl-matsearch.mjs）'));
      try {
        const result = await withAccountWork(accM, 'l4-material', async () => {
          const accSet = String(body.accSet || '').trim();
          const chain = String(body.chain || '');
          const platform = L1_PLATS[body.platform]?.name || '';
          const entry = accSet ? deliveryCidEntry(bSetOf(accSet, accM, chain || null), body.accSetContext?.cid) : null;
          if (accSet && !entry) return fail('acc-set-stale', '待发行的账户档已失效，请回 L1 核对后重新送出');
          try {
            assertExecutionContext(entry, body.accSetContext || null, { id: accSet, acc: accM, chain, platform }, { requireIngest: false });
          } catch (error) { return fail('acc-set-context-invalid', error.message); }
          const book=typeof body.l8FollowBook==='string'?body.l8FollowBook.trim():'';
          if (entry && !entry.builtin) {
            if (batchId) {
              const result = await runMaterialBatch(entry,batchId,api =>
                api.material(kw,body.matKind,mode,mode==='group' ? String(body.book || '') : kw,true));
              return body.matKind==='carousel' ? {...result,matKind:'carousel'} : result;
            }
            const api = await l8ProjectApi(entry);
            if (mode==='check' && book) {
              if (book.length>150) return fail('bad-book','跟投书名过长');
              return checkFollowMaterial(api,{acc:accM,accSet,chain,platform:body.platform},book,kw,body.matKind);
            }
            const carousel=body.matKind==='carousel';
            const name=carousel && mode==='entry'?String(body.name || '').trim():kw;
            const result=await api.material(name,body.matKind,mode,mode==='group' ? String(body.book || '') : kw,isSearch && body.allPages===true);
            return carousel?{...result,matKind:'carousel'}:result;
          }
          let port;
          {
            port = Number((L4_PORTS[accM] || L4_PORTS.A || [9225])[0]) || 9225;
            holdWorkPort(port);
            if (!(await portUp(port))) {
              const startup = await portSpawn(path.join(PROJECT_ROOT, 'runner', 'ensure-port.mjs'), [String(port)], { ENSURE_FORM: 'headless' }, 75000);
              if (startup.timeout || startup.exitCode !== 0 || !(await portUp(port))) {
                const profile = String(startup.stderr || '').match(/profile 缺失且无 A 源可克隆: ([.\w-]+)/)?.[1];
                return fail('material-port-unavailable', profile
                  ? `创意云端口 ${port} 缺少浏览器配置目录 ${profile}，本次未检索素材`
                  : `创意云端口 ${port} ${startup.timeout ? '启动超时' : '启动失败'}，本次未检索素材`);
              }
            }
            if (((accM === 'A' && port === 9225) || (accM === 'B' && port === 9265)) && !customerMode()) {
              const session = await portSpawn(path.join(PROJECT_ROOT, 'runner', 'cl-keepalive.mjs'), [], {
                ACCOUNT: accM, CL_PORT: String(port), MOBGI_USER: '', MOBGI_PASS: '',
              }, 215000);
              if (session.exitCode !== 0) return fail('material-session-unavailable', `创意云端口 ${port} 会话校验失败，本次未检索素材`);
            }
          }
          const carousel = body.matKind === 'carousel';
          const args = carousel
            ? [String(port), isSearch ? 'carousel-search' : 'carousel-check', isSearch ? kw : String(body.name || '').trim()]
            : mode === 'group' ? [String(port), mode, kw, String(body.book || '').trim()] : [String(port), mode, kw];
          if (carousel && mode === 'entry') args.push(kw);
          const r = await portSpawn(script, args, { CL_MAT_ALL_PAGES: isSearch && body.allPages===true ? '1' : '0' }, 90000);
          if (r.exitCode === 3) return fail('material-login-required', entry && !entry.builtin
            ? `创意云会话已失效，请在投放账户重新验证 ${entry.id} 的创量登录`
            : `创意云要求登录（端口 ${port}），本次未取得素材结果`);
          const line = String(r.stdout || '').trim().split('\n').filter(Boolean).pop() || '';
          let j = null; try { j = JSON.parse(line); } catch {}
          if (carousel && j?.ok) j.matKind = 'carousel';
          return r.exitCode === 0 && j ? j : fail('matsearch-failed', `exit=${r.exitCode} ${String(r.stderr || '').trim().slice(-200)}`);
        });
        return reply(result);
      } catch (error) {
        if (String(error.message).startsWith('port-busy')) return reply(fail('port-busy', '创量端口正在使用，请等当前操作完成'));
        return reply(fail('matsearch-crash', String(error.message || error)));
      }
    });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/l4/revalidate') {
    if (!windowsCustomer) return send(res,404,JSON.stringify({ok:false}),MIME['.json']);
    let raw = '';
    req.on('data', chunk => { raw += chunk; if (raw.length > 1e5) req.destroy(); });
    req.on('end', () => {
      let rows;
      try { rows = JSON.parse(raw)?.rows; } catch {}
      if (!Array.isArray(rows) || !rows.length || rows.length > 40)
        return send(res,400,JSON.stringify({ok:false,note:'每批请核验 1–40 行'}),MIME['.json']);
      revalidateL4Rows(rows).then(results=>send(res,200,JSON.stringify({ok:true,results}),MIME['.json']))
        .catch(()=>send(res,500,JSON.stringify({ok:false,note:'投放配置核验未完成'}),MIME['.json']));
    });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/l4/recover') {
    let raw='';req.on('data',c=>{raw+=c;if(raw.length>12000)req.destroy();});
    req.on('end',()=>{let body;try{body=JSON.parse(raw);}catch{return send(res,400,JSON.stringify({ok:false,error:'bad-json'}),MIME['.json']);}
      l4Gate(()=>recoverL4(body)).then(result=>send(res,200,JSON.stringify(result),MIME['.json'])).catch(()=>send(res,200,JSON.stringify({ok:false,error:'recovery-failed',note:'恢复未通过，原记录保留'}),MIME['.json']));});return;
  }
  if (req.method === 'POST' && url.pathname === '/api/l4/material-organizations') {
    const reply = (status, data) => send(res, status, JSON.stringify(data), MIME['.json']);
    if (!windowsCustomer) return reply(403, {ok:false,note:'当前版本未开放素材组织选择'});
    req.resume();
    (async () => {
      const entries = L4_ACC().flatMap(acc => ['std','nb'].flatMap(chain => bSetsList(acc, chain)));
      let lastError;
      for (const entry of entries) {
        if (entry.builtin) continue;
        const binding = Object.values(entry.templateBindings || {}).find(row => row?.route === 'zy' && row.strategyId);
        if (!binding) continue;
        try {
          const {snapshot,login} = clSnapshotFor(entry);
          const {post} = await openClHttp(snapshot, login);
          const detail = await post('/Toutiao/OcBatch/strategyDetail', {id:binding.strategyId});
          const cfg = detail?.configAreaData;
          if (!cfg) continue;
          const templateOrgId = String(cfg.creativeConfig?.ebpAdvertiserId || cfg.advertiserId || '');
          const organizations = await listMaterialOrganizations(post);
          if (organizations.length) return reply(200, {ok:true,organizations,templateOrgId});
          lastError = '已校验模板的创量账户没有可用于上传素材的组织';
        } catch (error) { lastError = error.message; }
      }
      return reply(400, {ok:false,note:lastError || '请先登录创量并保存已校验的投放模板'});
    })().catch(error => reply(400, {ok:false,note:error.message}));
    return;
  }
  if (req.method === 'POST' && ['/api/l4','/api/l4/schedule'].includes(url.pathname)) {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 1e5) req.destroy(); });
    req.on('end', () => {
      let body; try { body = JSON.parse(raw); } catch { return send(res, 400, JSON.stringify({ error: 'bad json' }), MIME['.json']); }
      if (url.pathname === '/api/l4' && body?.scheduledAt !== undefined) return send(res,400,JSON.stringify({error:'schedule-route-required'}),MIME['.json']);
      if (url.pathname === '/api/l4/schedule' && (typeof body?.scheduledAt !== 'string' || !body.scheduledAt || body.autoSubmit !== true)) {
        return send(res,400,JSON.stringify({error:'schedule-invalid',note:'预约须提供北京时间并确认提交广告'}),MIME['.json']);
      }
      if (!productFeatures.submitAds && body?.autoSubmit === true) return send(res, 403, JSON.stringify({ ok: false, error: 'customer-strategy-only' }), MIME['.json']);
      const acc = ['A', 'B', 'C'].includes(body.acc) ? body.acc : 'A'; // 2026-11-08 接 C（机器C L4_ACCS=C），坏值缺省 A
      if (!L4_ACC().includes(acc)) {
        return send(res, 400, JSON.stringify({ error: 'account-not-served', note: `本机 panel 不服务 L4 账号 ${acc}（L4_ACCS=${L4_ACC().join(',')}）——A 在电脑D、B 在机器1（方案甲），禁换路`, accs: L4_ACC() }), MIME['.json']);
      }
      // 2026-11-14 作者令①：l4 页 B 的手动行直接停用；2026-11-16 作者令⑦：A/C 手动行同步停（manual-row-disabled 扩到全账号）
      if (body.row && body.row.manual === true) {
        return send(res, 400, JSON.stringify({ error: 'manual-row-disabled', note: '2026-11-16 作者令⑦：手动行全账号停用——在 jz1 一阶段成功行点「送L4」（档/链/池/模板随行载荷来）' }), MIME['.json']);
      }
      const chk = l4Validate(body.row || {});
      if (chk.error) return send(res, 400, JSON.stringify({ error: chk.error, note: chk.note }), MIME['.json']);
      const clientRunId = String(body.clientRunId || '');
      if (clientRunId.startsWith('orange-seed-')) return send(res,400,JSON.stringify({error:'invalid-client-run-id'}),MIME['.json']);
      if (windowsCustomer && chk.v.promoteLink && body.autoSubmit===true && body.accSetContext?.route!=='wechat')
        return send(res,400,JSON.stringify({error:'orange-seed-required',note:'请从 L1 发送已绑定微链路投放账户的书目'}),MIME['.json']);
      const opt=recoveryOptions(body,acc);
      if (body.orangeFreshBatch !== undefined && (!opt.orangeFreshBatch || !chk.v.promoteLink))
        return send(res,400,JSON.stringify({error:'orange-fresh-batch-invalid',note:'仅支持本次微链路直接投放重新首投，请从 L4 重新发起'}),MIME['.json']);
      const request = { clientRunId, acc, state: 'queued' };
      const track = clientRunId && !l4Requests.has(clientRunId);
      if (track) l4Requests.set(clientRunId, request);
      l4Gate(() => {
        request.state = 'preparing';
        if(clientRunId.startsWith('l8-l4-')){
          const replayRound=confirmedReplayRound(L8_AUTO.view(),clientRunId,chk.v,opt);
          if(replayRound)opt.replayRound=replayRound;
        }
        return durableL4Run(chk.v, opt, { clientRunId });
      }).finally(() => { if (track) l4Requests.delete(clientRunId); })
        .then(r => send(res, 200, JSON.stringify(r), MIME['.json']))
        .catch(e => send(res, 200, JSON.stringify({ ok: false, error: 'l4-crash', note: String((e && e.message) || e) }), MIME['.json']));
    });
    return;
  }
  // ── 总控页（ctrl.html）：本机端口状态 / 拉有头 / 关闭（2026-11-07）──
  if (req.method === 'GET' && url.pathname === '/api/scql/sessions') {
    return scqlSessions().catch(scqlSessionError).then(result =>
      send(res, result.ok ? 200 : 500, JSON.stringify(result), MIME['.json']));
  }
  if (req.method === 'POST' && url.pathname === '/api/scql') return handleScql(req, res);
  // 清理并发池设置（总控页 ctrl.html ①区；纯设置读写，无执行语义不设 L1_PROBE_ALLOW 闸）
  if (req.method === 'GET' && url.pathname === '/api/s7conc') {
    return send(res, 200, JSON.stringify({ ok: true, conc: s7ConcRead() }), MIME['.json']);
  }
  if (req.method === 'POST' && url.pathname === '/api/s7conc') {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 1e4) req.destroy(); });
    req.on('end', () => {
      let body; try { body = JSON.parse(raw); } catch { return send(res, 400, JSON.stringify({ error: 'bad json' }), MIME['.json']); }
      const v = Number(body.conc);
      if (!Number.isInteger(v) || v < 1 || v > 8) return send(res, 400, JSON.stringify({ error: 'bad-conc', note: '并发池只认 1~8 整数' }), MIME['.json']);
      if (!s7ConcWrite(v)) return send(res, 400, JSON.stringify({ error: 'conc-write-fail' }), MIME['.json']);
      return send(res, 200, JSON.stringify({ ok: true, conc: v }), MIME['.json']);
    });
    return;
  }
  if (url.pathname === '/api/port-cleanup' &&
      !['127.0.0.1','localhost','[::1]'].some(host=>req.headers.host === host + ':' + PORT))
    return send(res,403,'{}',MIME['.json']);
  if (url.pathname === '/api/port-cleanup' && ['GET','POST'].includes(req.method)) {
    if (!CUSTOMER_PANEL || process.platform !== 'win32') return send(res,404,'{}',MIME['.json']);
    const reply = (status, result) => send(res,status,JSON.stringify(result),MIME['.json']);
    if (req.method === 'GET') {
      listeningPorts().then(scanPortCleanup).then(list=>reply(200,{ok:true,list}))
        .catch(()=>reply(500,{ok:false,note:'无法读取本机监听端口或会话登记'}));
      return;
    }
    if (req.headers['x-workbench-session'] !== 'port-cleanup' || req.headers.origin !== 'http://' + req.headers.host)
      return reply(403,{ok:false});
    let raw = '';
    req.on('data',chunk=>{raw += chunk; if(raw.length > 32000) req.destroy();});
    req.on('end',async()=>{
      if (portCleanupRunning || portCleanupBusy()) return reply(409,{ok:false,note:'有操作进行中，请稍后再清理'});
      portCleanupRunning = true;
      try {
        const selected = JSON.parse(raw);
        if (!Array.isArray(selected)) return reply(400,{ok:false,note:'清理清单无效'});
        const scan = await scanPortCleanup(await listeningPorts());
        const results = [];
        for (const row of scan) {
          if (!selected.some(item=>item?.port===row.port && item.pid===row.pid && item.kind===row.kind)) continue;
          let reason = row.reason;
          if (row.reclaimable) {
            try { reason = await reclaimPort(row); } catch { reason = '关闭或保存会话登记失败'; }
          }
          results.push({port:row.port,ok:!reason,reason});
        }
        for (const item of selected) {
          if (Number.isInteger(item?.port) && !results.some(result=>result.port===item.port))
            results.push({port:item.port,ok:false,reason:'会话已变化或已关闭'});
        }
        return reply(200,{ok:true,results});
      } catch { return reply(500,{ok:false,note:'无法核对本机监听端口或会话登记'}); }
      finally { portCleanupRunning = false; }
    });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/api/ports') {
    const ports = String(url.searchParams.get('ports') || '').split(',').map(s => s.trim())
      .filter(s => /^\d{4,5}$/.test(s)).map(Number)
      .filter(n => (n >= 9200 && n <= 9400) || (n >= 19200 && n <= 19300)) // 192xx=工作网页窗口口（jz1 19224 / l4 19227）
      .slice(0, 40);
    if (!ports.length) return send(res, 400, JSON.stringify({ error: 'bad-ports', note: 'ports=逗号分隔端口号（9200-9400 或 19200-19300，≤40 个）' }), MIME['.json']);
    Promise.all(ports.map(p => portForm(p).catch(e => ({ port: p, up: false, form: 'down', error: String((e && e.message) || e) }))))
      .then(list => send(res, 200, JSON.stringify({ ok: true, list }), MIME['.json']));
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/port') {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 1e4) req.destroy(); });
    req.on('end', () => {
      let body; try { body = JSON.parse(raw); } catch { return send(res, 400, JSON.stringify({ error: 'bad json' }), MIME['.json']); }
      const port = Number(body.port);
      if (!Number.isInteger(port) || port < 9200 || port > 9400) return send(res, 400, JSON.stringify({ error: 'bad-port' }), MIME['.json']);
      const op = String(body.op || '');
      portOp(port, op).then(r => {
        console.log(`[portop] ${new Date().toISOString()} port=${port} op=${op} ok=${r.ok} ${r.note || r.error || ''}`); // 逐笔留痕（panel.log）
        send(res, 200, JSON.stringify(r), MIME['.json']);
      });
    });
    return;
  }
  // 工作网页窗口（在该机桌面开/关有头窗；2026-11-07 作者澄清口径）
  if (req.method === 'POST' && url.pathname === '/api/page') {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 1e4) req.destroy(); });
    req.on('end', () => {
      let body; try { body = JSON.parse(raw); } catch { return send(res, 400, JSON.stringify({ error: 'bad json' }), MIME['.json']); }
      const pg = String(body.page || ''), ac = String(body.op || '');
      pageOp(pg, ac).then(r => {
        console.log(`[pageop] ${new Date().toISOString()} page=${pg} op=${ac} ok=${r.ok} ${r.note || r.error || ''}`); // 逐笔留痕（panel.log）
        send(res, 200, JSON.stringify(r), MIME['.json']);
      });
    });
    return;
  }
  // 窗口状态（①区灯轮询；按 profile 识别，不走端口——D 机 19224 IPv4 被占实锤；nbwatch 附守护态）
  if (req.method === 'GET' && url.pathname === '/api/pages') {
    import('../chrome-ctl.mjs').then(async ctl => {
      const list = await Promise.all(Object.keys(PAGES).map(async k => {
        const item = { page: k, port: PAGES[k].port, open: !!(await pageDetect(ctl.profilePath(PAGES[k].profile))) };
        if (PAGES[k].guard) item.guard = (await guardDetect()).length > 0;
        return item;
      }));
      send(res, 200, JSON.stringify({ ok: true, list }), MIME['.json']);
    }).catch(e => send(res, 200, JSON.stringify({ ok: false, error: String((e && e.message) || e) }), MIME['.json']));
    return;
  }
  // L7 免费章节链接书（2026-11-11）：GET 目标文件夹 / POST {items:[{url,book}]} 逐条抓取落 txt
  if (req.method === 'GET' && url.pathname === '/api/l7/info') {
    return send(res, 200, JSON.stringify({ ok: true, dir: l7Dir() }), MIME['.json']);
  }
  if (req.method === 'POST' && url.pathname === '/api/l7') {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 1e6) req.destroy(); });
    req.on('end', async () => {
      let body; try { body = JSON.parse(raw); } catch { return send(res, 400, JSON.stringify({ ok: false, error: 'bad json' }), MIME['.json']); }
      const items = Array.isArray(body && body.items) ? body.items.slice(0, 50) : [];
      const results = [];
      for (const it of items) results.push(await l7Grab(it));   // 顺序抓，避免并发打爆小站
      console.log(`[l7] ${new Date().toISOString()} 生成 ${results.filter(r => !r.error).length}/${items.length} → ${l7Dir()}`);
      return send(res, 200, JSON.stringify({ ok: true, results, dir: l7Dir() }), MIME['.json']);
    });
    return;
  }
  // L8 起量素材（2026-11-18 作者令「开始执行」）：GET 读轮询态+起量清单 / POST 立即采集一轮
  if (req.method === 'GET' && url.pathname === '/api/l8') {
    const pidFile = path.join(PROJECT_ROOT, 'runner', 'tmp', 'l8-poll.pid');
    let state = null;
    try { state = readL8Snapshot(); } catch { /* 保留采集进程和端口状态 */ }
    const candidate = l8AutoEnabled() ? candidates.latest() : null;
    if (candidate && (!state || Date.parse(candidate.ts) >= Date.parse(state.ok ? state.ts : state.lastSuccessAt) || !state.lastSuccessAt && !state.ok)) {
      const full = state?.date === candidate.date ? state : null;
      const fullAt = full && (Object.hasOwn(full,'fullStatsAt') ? full.fullStatsAt : full.ok ? full.ts : full.lastSuccessAt);
      state = {...candidate,fullStatsAt:fullAt,totalRows:full?.totalRows ?? null,unpriced:full?.unpriced || [],
        stats:{...full?.stats,hits:candidate.hits.length}, ...(state?.ok===false ? {ok:false,ts:state.ts,lastSuccessAt:candidate.ts,alert:state.alert} : {})};
    }
    let poller = { running: false };
    try {
      const pid = +fs.readFileSync(pidFile, 'utf8').trim();
      if (pid) { try { process.kill(pid, 0); poller = { running: true, pid }; } catch { poller = { running: false, pid, dead: true }; } }
    } catch { /* 无 pid 文件 */ }
    return send(res, 200, JSON.stringify({ ok: true, state, poller, manual: l8Manual, portBusy: leaseActive('port:' + L8_MANUAL_PORT), fullCollectionAvailable: true, candidateError:l8AutoEnabled() && candidates.error(), poolBadges: L4_ACC().flatMap(account => poolBadges([...(state?.hits || []), ...(state?.unpriced || [])],
      account, bSetsList(account,'std'), liveMediaFacts(account))), materialChecks: l8MaterialChecks().filter(row => L4_ACC().includes(row.account)) }), MIME['.json']);
  }
  if (url.pathname === '/api/l8/auto-follow') {
    const reply=(result,status=200)=>send(res,status,JSON.stringify(result),MIME['.json']);
    if (req.method==='GET') {
      const state=L8_AUTO.view();
      const result={ok:true,enabled:l8AutoEnabled(),state,intervalSeconds:state?.intervalSeconds ?? DEFAULT_FOLLOW_INTERVAL_SECONDS};
      if (result.enabled && url.searchParams.get('tiers')==='1') {
        try {
          result.tiers=bSetsList('A','std')
            .filter(entry=>!entry.builtin && entry.libIn===false && /^bid-[1-9][0-9]*$/.test(entry.id))
            .map(({id,name})=>({id,name}));
        } catch {
          result.tierError='无法读取 A 账号常规档，正在重试…';
        }
      }
      return reply(result);
    }
    if (req.method!=='POST') return reply({ok:false,error:'请求方法不支持'},405);
    if (!l8AutoEnabled()) return reply({ok:false,error:'本机未开放自动跟投'},403);
    const origin=req.headers.origin;
    if (origin && origin!==('http://'+req.headers.host)) return reply({ok:false,error:'只接受当前 Panel 页面操作'},403);
    if (!String(req.headers['content-type']||'').startsWith('application/json')) return reply({ok:false,error:'请求格式错误'},415);
    let raw='';
    req.on('data',chunk=>{raw+=chunk;if(raw.length>10000)req.destroy();});
    req.on('end',async ()=>{
      try {
        const body=JSON.parse(raw);
        if (body.action==='material-choices') return reply({ok:true,state:await L8_AUTO.loadChoices(body.roundId,body.runId,
          (account,task,target)=>withAccountWork(account,'l4-material',()=>legacyFollowChoices(account,task,target)))});
        if (body.action==='retry') return reply({ok:true,state:L8_AUTO.retry(body.roundId,body.runId,body.selectedIds)});
        if (['pause','continue','stop'].includes(body.action)) return reply({ok:true,state:L8_AUTO.control(body.action)});
        const tiers = Array.isArray(body.tiers) ? [...new Set(body.tiers)] : [];
        if (!tiers.length || tiers.length>10 || tiers.some(tier=>typeof tier!=='string'||!/^bid-[1-9][0-9]*$/.test(tier))) throw Error('请选择常规账户档');
        if(body.action==='preview-replay' || body.action==='start-replay'){
          const plan=previewReplay(tiers,body.intervalSeconds);
          if(body.action==='preview-replay'){
            const previewId=randomUUID();
            if(replayPreviews.size>=64)replayPreviews.delete(replayPreviews.keys().next().value);
            replayPreviews.set(previewId,plan.token);
            return reply({ok:true,plan:{...plan,previewId}});
          }
          if(body.confirmReal!==true || !replayPreviews.has(body.previewId) || replayPreviews.get(body.previewId)!==plan.token ||
            body.token!==plan.token || !Array.isArray(body.books) || !body.books.length)throw Error('请重新预览，勾选书籍并确认复投');
          const selected=new Set(body.books);
          plan.tasks=plan.tasks.filter(t=>selected.has(JSON.stringify([t.platform,t.book])));
          if(plan.tasks.length!==selected.size)throw Error('所选书籍已变化，请重新预览');
          const state=L8_AUTO.start(plan);
          replayPreviews.clear();
          return reply({ok:true,state});
        }
        const plan=planForSelectedPool(tiers, candidates.fresh() || await candidates.refresh(), body.intervalSeconds);
        if (body.action==='preview') return reply({ok:true,plan});
        if (body.action!=='start' || body.confirmReal!==true || body.token!==plan.token) throw Error('请重新预览并确认本轮真实投放');
        return reply({ok:true,state:L8_AUTO.start(plan)});
      } catch (error) { return reply({ok:false,error:error.message},400); }
    });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/l8/run') {
    if (l8AutoEnabled() && url.searchParams.get('scope') !== 'full') {
      return candidates.refresh().then(
        ()=>send(res,200,JSON.stringify({ok:true,started:true,manual:{running:false,note:'候选素材已更新'}}),MIME['.json']),
        error=>send(res,400,JSON.stringify({ok:false,note:error.message}),MIME['.json']),
      );
    }
    if (l8Manual.running) return send(res, 200, JSON.stringify({ ok: true, started: false, manual: l8Manual }), MIME['.json']);
    const pricePath = path.join(PROJECT_ROOT, 'runner', 'l8-price.json');
    try {
      const { price } = JSON.parse(fs.readFileSync(pricePath, 'utf8'));
      if (!price || typeof price !== 'object' || Array.isArray(price) || !Object.keys(price).length) throw new Error('price-invalid');
    } catch {
      return send(res, 400, JSON.stringify({ ok: false, note: '请检查本机客单价表 runner/l8-price.json 是否存在且格式正确' }), MIME['.json']);
    }
    const lease = acquireLease('port:' + L8_MANUAL_PORT, { purpose: 'l8-manual' });
    if (!lease) return send(res, 409, JSON.stringify({ ok: false, note: 'L8 浏览器正在使用，请等当前采集结束' }), MIME['.json']);
    l8Manual = { phase: 'opening', running: true, port: L8_MANUAL_PORT, note: '正在准备 L8 专用浏览器…' };
    const candidateOnly = url.searchParams.get('scope') !== 'full';
    void runL8Manual(lease, { candidateOnly }).finally(() => releaseLease(lease));
    return send(res, 200, JSON.stringify({ ok: true, started: true, manual: l8Manual }), MIME['.json']);
  }
  if (req.method === 'GET') {
    const customerPagesOnly = windowsCustomer || CUSTOMER_PANEL;
    const landingPage = customerPagesOnly ? 'jz1.html' : 'home.html';
    let name = url.pathname === '/' ? landingPage : url.pathname.replace(/^\/+/, '');
    try { name = decodeURIComponent(name); } catch { /* 保留原值 */ }
    const ext = path.extname(name).toLowerCase();
    if (customerPagesOnly && ['atelier/index.html', 'atelier/customer-showcase.html'].includes(name)) {
      return send(res, 200, fs.readFileSync(path.join(PANEL_DIR, 'atelier', 'customer-showcase.html')), MIME['.html']);
    }
    const customerControlPage = customerPagesOnly && process.platform === 'win32' && name === 'ctrl.html';
    if (customerControlPage) return send(res,200,fs.readFileSync(path.join(PANEL_DIR,'customer-ctrl.html')),MIME['.html']);
    const desktopSetupPage = productFeatures.desktopSetup && name === 'desktop-setup.html';
    if (customerPagesOnly && ext === '.html' && !desktopSetupPage && !['home.html', 'jz1.html', 'l4.html'].includes(name)) {
      return send(res, 200, fs.readFileSync(path.join(PANEL_DIR, 'customer-preview.html')), MIME['.html']);
    }
    const abs = path.resolve(PANEL_DIR, name || landingPage);
    const within = abs === PANEL_DIR || abs.startsWith(PANEL_DIR + path.sep);
    if (within && fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      let buf = fs.readFileSync(abs);
      if (productFeatures.desktopSetup && ['jz1.html','l1params.html'].includes(name)) {
        const menu='<nav class="suite-links" aria-label="管理与设置">';
        buf=Buffer.from(String(buf).replace(menu,menu+'<a href="desktop-setup.html">本机参数初始化</a>'));
      }
      if ((name === 'l4.html' || name === 'jz1.html') && CUSTOMER_PANEL) {
        buf = Buffer.from(String(buf).replace('<html lang="zh-CN">', '<html lang="zh-CN" data-customer-panel>'));
      }
      if (name === 'l4.html' && windowsCustomer) {
        buf = Buffer.from(String(buf).replace('<html lang="zh-CN"', '<html lang="zh-CN" data-l4-aweme-choice'));
      }
      if (name === 'l4.html' && !productFeatures.submitAds) {
        buf = Buffer.from(String(buf).replace('<html lang="zh-CN"', '<html lang="zh-CN" data-submit-disabled'));
      }
      return send(res, 200, buf, MIME[ext] || 'text/plain; charset=utf-8');
    }
    return send(res, 404, 'not found');
  }
  send(res, 404, 'not found');
});

// 2026-11-09 RCA 根治：启动单实例互斥锁（锁文件 runner/tmp/panel-<PORT>.lock；runner/tmp 在禁同步清单=按机隔离）
const PANEL_LOCK = path.join(PROJECT_ROOT, 'runner', 'tmp', `panel-${PORT}.lock`);
function panelLockRead() { try { return JSON.parse(fs.readFileSync(PANEL_LOCK, 'utf8')); } catch { return null; } }
function panelLockHeldByOther() {
  const held = panelLockRead();
  if (!held || typeof held.pid !== 'number' || !Number.isFinite(held.pid)) return false; // 锁缺失/损坏 = stale 覆盖续走
  if (held.pid === process.pid) return false;                                            // 自己 = 不拦
  try { process.kill(held.pid, 0); return true; } catch { return false; }                // pid 死 = stale 覆盖续走
}
if (panelLockHeldByOther()) {
  console.log(`panel 单实例互斥：已有实例 pid=${panelLockRead().pid} 在跑，本实例退出`);
  process.exit(0);
}
process.on('exit', () => {   // 只删自己 pid 的锁（别人的锁不碰）
  try { const held = panelLockRead(); if (held && held.pid === process.pid) fs.unlinkSync(PANEL_LOCK); } catch { /* 已删/无锁 */ }
});
// 2026-11-09 RCA 根治：listen 错误（EADDRINUSE 等）必须显式退出——原被 uncaughtException 吞掉 → 双实例互踩假活
server.on('error', e => {
  const code = (e && e.code) || 'unknown';
  if (code === 'EADDRINUSE') console.error(`[panel] EADDRINUSE：端口 ${PORT} 已被占用（另一实例在跑？单实例锁未拦住），本实例退出`);
  else console.error(`[panel] server listen error：${code} port=${PORT} ` + ((e && e.stack) || e));
  process.exit(1);
});
server.listen(PORT, HOST, () => {
  try {
    fs.mkdirSync(path.dirname(PANEL_LOCK), { recursive: true });
    fs.writeFileSync(PANEL_LOCK, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
  } catch (e) { console.error('[panel] 单实例锁写入失败：' + String((e && e.message) || e)); }
  const warmCandidates = () => {
    if (l8AutoEnabled()) Promise.resolve().then(()=>candidates.warm()).catch(()=>{ /* error available in L8 status */ });
  };
  warmCandidates();
  setInterval(warmCandidates, 15000);
  setInterval(() => L8_AUTO.tick().catch(error=>console.error('[l8-auto] '+error.message)), 1000);
  console.log(`跑书工作台 → http://${HOST}:${PORT}${HOST === '127.0.0.1' ? '（仅本机）' : '（全网绑定）'}`);
  // 2026-11-20 RCA：启动对账——外部脚本全杀全拉 Chrome 后 registry 的 chromePid 永久 stale（session-worker-owner-changed）→ 按 profile+port 精确命中采纳回写
  ACCOUNT_SESSIONS.reconcileWorkerOwners().catch(e => console.error('[sess-reconcile] reason=' + diagnosticReason({ error: e?.message })));
  // 2026-11-11 假跑根治①·启动即对账：panel 重启前若批在跑（子进程句柄丢失/锁已死），队列会永久卡 running=假跑 → 起动 5s 后清一次
  setTimeout(() => { try { if (l5ReconcileOrphans()) console.log('[l5-queue] 启动对账：无主 running 条目已收尾（成功认领入册/假跑清账）'); } catch (e) { console.error('[l5-queue] 启动对账失败：' + String((e && e.message) || e)); } }, 5000);
  // 2026-11-12 free 批量：启动对账补 free 分支（panel 重启把 free 条目卡 running → 退排队断点续跑；接续由 l5TryKickAfterReconcile 的 l5KickAny 放行）
  setTimeout(() => { try { const n = l5FreeReconcile(); if (n) console.log(`[l5-freeq] 启动对账：${n} 条无主 running 退排队（断点续跑）`); } catch (e) { console.error('[l5-freeq] 启动对账失败：' + String((e && e.message) || e)); } }, 5500);
  // 2026-11-11 根治「panel 重启后在途 run 无人结算」：60s 周期对账（成功书认领入册、假跑清账、必要时接续），与启动对账同一函数
  setInterval(() => { try { l5ReconcileOrphans(); l5FreeReconcile(); } catch {} }, 60000);
});

// 进程级兜底（2026-11-07 根治「刷新=无法访问」口径，随 L5/L6 接入一并引入）：记日志不退出
process.on('uncaughtException', e => { console.error('[panel] uncaughtException: ' + ((e && e.stack) || e)); });
process.on('unhandledRejection', e => { console.error('[panel] unhandledRejection: ' + ((e && e.stack) || e)); });
