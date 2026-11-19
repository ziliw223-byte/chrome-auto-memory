// runner/panel/l1-auth-ui.js —— L1 登录指示灯/登录入口/档位闸 纯映射（浏览器 <script> 与 node 自检双用）
//
// 2026-11-19 作者定稿前端状态映射（唯一真源，禁止在 jz1.html 里再写第二套判绿逻辑）：
//   GREEN = auth_status === 'VALID' && can_run === true          （后端双条件，缺一不绿；禁 EXISTS/本地缓存推绿）
//   RED   = 其余一切状态（EXPIRED/LOGOUT/KICKED/REVOKED/LOCKED/REDIS_ERROR/无响应）
//   · 红灯 → 显示「登录」入口（位于红点下方）；绿灯 → 隐藏登录入口
//   · reason=redis_error（认证服务异常）→ 登录入口**显示但禁用**，点击提示「认证服务异常」，禁止误放行
//   · 档位未选 → 平台全灰禁、零请求（tierGate）
(function (g, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  g.L1AuthUI = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const TIP = {
    expired: '登录已过期',
    'no-token': '未登录',
    logout: '已退出登录',
    kicked: '已在别处登录（单端已踢出）',
    revoked: '登录态已批量失效',
    locked: '账号被锁定',
    redis_error: '认证服务异常',
    'bad-signature': '登录凭证无效',
    'missing-claim': '登录凭证不完整（已拒绝）',
    'platform-mismatch': '平台与登录态不符（已拒绝）',
    'account-mismatch': '账号与登录态不符（已拒绝）',
    'bad-claim': '登录凭证无效（已拒绝）',
    'not-yet-valid': '登录凭证时间未到（已拒绝）',
    'session-mismatch': '登录态不一致（已拒绝）',
    'account-changed': '平台账号已变更，请重新登录',
    'tier-changed': '档位配置已变更，请重新登录',
    'receipt-mismatch': '登录账号与档配置不符，请重新登录',
    'unknown-status': '登录态未知（已拒绝）',
    'bad-param': '参数非法',
  };
  const RED_STATES = ['EXPIRED', 'LOGOUT', 'KICKED', 'REVOKED', 'LOCKED', 'REDIS_ERROR'];

  function lampOf(resp) {
    if (!resp || typeof resp !== 'object') {                  // 无响应=保守红 + 登录禁用（fail-closed）
      return { color: 'red', showLogin: true, loginDisabled: true, tip: TIP.redis_error, state: 'RED' };
    }
    const green = resp.auth_status === 'VALID' && resp.can_run === true;
    if (green) return { color: 'green', showLogin: false, loginDisabled: false, tip: '', state: 'GREEN' };
    const reason = String(resp.reason || '');
    const le = resp.last_login_error;   // 2026-11-19 作者令⑤：环境未就绪原因映射到灯 tooltip
    const envTip = (!green && le && le.code === 'login-env-not-ready') ? '认证环境未就绪（Chrome 调试端口），可重试' : '';
    return {
      color: 'red',
      showLogin: true,
      loginDisabled: reason === 'redis_error' || resp.auth_status === 'REDIS_ERROR',
      tip: envTip || TIP[reason] || TIP[resp.auth_status] || resp.auth_status || '',
      state: 'RED',
    };
  }

  // 档位闸：chainSel 取值 → 是否已选档（'' / 旧占位 'sel:' = 未选 → 平台全灰禁、零请求）
  function tierGate(value) {
    const v = String(value || '');
    const picked = /^(std|nb):/.test(v) && v !== 'sel:';
    const i = v.indexOf(':');
    return { picked, chain: picked && i > 0 ? v.slice(0, i) : '', setId: picked && i >= 0 ? v.slice(i + 1) : '' };
  }

  // 登录方式分流 → 接口路径
  function loginEndpoint(login_mode) {
    if (login_mode === 'auto') return '/api/l1/auth/auto-login';
    if (login_mode === 'manual') return '/api/l1/auth/manual-login';
    return null;
  }

  return { TIP, RED_STATES, lampOf, tierGate, loginEndpoint };
});
