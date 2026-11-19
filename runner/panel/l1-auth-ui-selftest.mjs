#!/usr/bin/env node
// runner/panel/l1-auth-ui-selftest.mjs —— 指示灯映射/档位闸/登录分流 纯函数自检（T1 逻辑面 + T2/T10 前端面）
//
// 覆盖：GREEN 只认后端双条件（VALID && can_run=true）、六红态显示登录、redis_error 禁用登录、
//       未选档（''/旧占位）= 平台闸关闭、auto/manual 接口分流。
// 用法: node runner/panel/l1-auth-ui-selftest.mjs   → 末行单 JSON {ok,pass,fail}
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ui = require('./l1-auth-ui.js');

let pass = 0, fail = 0;
const ok = (c, name) => { if (c) { pass++; console.log('  ✓ ' + name); } else { fail++; console.error('  ✗ ' + name); } };

// ── 绿灯：只认后端双条件 ─────────────────────────────────────────────
{
  const l = ui.lampOf({ auth_status: 'VALID', can_run: true });
  ok(l.color === 'green' && l.showLogin === false && l.state === 'GREEN', '绿：VALID && can_run=true → green + 隐藏登录');
  const def = ui.lampOf({ auth_status: 'VALID', can_run: false });
  ok(def.color === 'red' && def.showLogin === true, '防御：VALID 但 can_run=false → 仍红（双条件缺一不绿）');
}

// ── 六红态：显示登录；redis_error 禁用 ───────────────────────────────
{
  for (const st of ['EXPIRED', 'LOGOUT', 'KICKED', 'REVOKED', 'LOCKED', 'REDIS_ERROR']) {
    const l = ui.lampOf({ auth_status: st, can_run: false, reason: st.toLowerCase() });
    ok(l.color === 'red' && l.showLogin === true && l.state === 'RED', `${st} → 红 + 显示「登录」`);
  }
  const re = ui.lampOf({ auth_status: 'REDIS_ERROR', can_run: false, reason: 'redis_error' });
  ok(re.loginDisabled === true && re.tip === '认证服务异常', 'redis_error → 登录入口显示但禁用 + 提示「认证服务异常」（禁误放行）');
  const lk = ui.lampOf({ auth_status: 'LOCKED', can_run: false, reason: 'locked' });
  ok(lk.loginDisabled === false && lk.tip === '账号被锁定', 'locked → 可点登录 + tooltip「账号被锁定」');
  const ac = ui.lampOf({ auth_status: 'EXPIRED', can_run: false, reason: 'account-changed' });
  ok(ac.color === 'red' && ac.showLogin === true && ac.tip === '平台账号已变更，请重新登录', 'account-changed → 红 + 登录 + tooltip「平台账号已变更，请重新登录」');
  const tc = ui.lampOf({ auth_status: 'EXPIRED', can_run: false, reason: 'tier-changed' });
  ok(tc.color === 'red' && tc.tip === '档位配置已变更，请重新登录', 'tier-changed → 红 + tooltip「档位配置已变更，请重新登录」');
  const rm = ui.lampOf({ auth_status: 'EXPIRED', can_run: false, reason: 'receipt-mismatch' });
  ok(rm.color === 'red' && rm.tip === '登录账号与档配置不符，请重新登录', 'receipt-mismatch → 红 + 对应 tooltip（第二层）');
  const env = ui.lampOf({ auth_status: 'EXPIRED', can_run: false, reason: 'no-token', last_login_error: { code: 'login-env-not-ready', detail: '端口 9290 仍不可达' } });
  ok(env.color === 'red' && env.showLogin === true && env.tip === '认证环境未就绪（Chrome 调试端口），可重试',
    'login-env-not-ready 现场 → 红 + tooltip「认证环境未就绪…可重试」（不误导成账号问题）');
  const envGreen = ui.lampOf({ auth_status: 'VALID', can_run: true, last_login_error: { code: 'login-env-not-ready' } });
  ok(envGreen.color === 'green' && envGreen.tip === '', '已绿时不被旧失败现场覆盖（绿优先）');
  const ko = ui.lampOf({ auth_status: 'KICKED', can_run: false, reason: 'kicked' });
  ok(ko.tip.includes('别处登录'), 'kicked → tooltip 说明单端踢出');
  const nul = ui.lampOf(null);
  ok(nul.color === 'red' && nul.showLogin === true && nul.loginDisabled === true, '无响应 → 保守红 + 登录禁用（fail-closed）');
}

// ── T1 逻辑面：档位闸 ────────────────────────────────────────────────
{
  ok(ui.tierGate('').picked === false, 'T1: 未选档（placeholder 空值）→ 平台灰禁闸关');
  ok(ui.tierGate('sel:').picked === false, 'T1: 旧占位 sel: 也算未选（防御旧口径）');
  const a = ui.tierGate('std:bid-1');
  ok(a.picked && a.chain === 'std' && a.setId === 'bid-1', 'T1: 选 std:bid-1 → 闸开 + 解析链/档id');
  const b = ui.tierGate('nb:');
  ok(b.picked && b.chain === 'nb' && b.setId === '', 'T1: 显式「现行为」档 nb: → 闸开（set 空=该链无自建档）');
}

// ── 登录方式分流 ─────────────────────────────────────────────────────
{
  ok(ui.loginEndpoint('auto') === '/api/l1/auth/auto-login', '分流：auto → auto-login');
  ok(ui.loginEndpoint('manual') === '/api/l1/auth/manual-login', '分流：manual → manual-login');
  ok(ui.loginEndpoint('nope') === null, '分流：未知 mode → null（不猜接口）');
}

const okAll = fail === 0 && pass >= 18;
console.log(JSON.stringify({ ok: okAll, pass, fail, suite: 'L1-auth-ui(T1逻辑+灯位映射)' }));
process.exit(okAll ? 0 : 1);
