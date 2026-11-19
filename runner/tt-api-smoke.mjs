#!/usr/bin/env node
// ttclip 视频剪辑 纯 API 只读冒烟（2026-10-22 立项：双平台抓包 → 零点击零写入纯API测试）
// 用法: node25 runner/tt-api-smoke.mjs   （TT_PORT 覆盖端口，缺省 9231）
// 契约: 抓包 runner/tmp/tt-net-20261021-home.json / tt-net-20261021-list.json（2026-10-21）
//       GET /v1/user/userInfo?requestType=pc（登录态，code===200）
//       GET /v1/clip/clip_video_list?page=1&limit=…&task_name=&task_type=&status=&start_time=&end_time=&requestType=pc
// 通道: 9231 页面同源 fetch（带会话 cookie + Authorization=admin-pro-token + V 头，抓包定稿）；零 UI 点击、零导航、零写入
// 退出码: 0 全过；2 接口异常或断言失败；3 登录失效（页面停 #/login 或 userInfo 不过）
const PORT = process.env.TT_PORT || '9231';

const pages = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).filter(x => x.type === 'page');
const t = pages.find(p => (p.url || '').includes('ttclip.onefun.cc')) || pages[0];
if (!t) { console.error(`${PORT} 无 ttclip 页面`); process.exit(2); }
if ((t.url || '').includes('/login')) { console.error('ttclip 登录失效（页面停 #/login），人工登录后再跑'); process.exit(3); }

const ws = new WebSocket(t.webSocketDebuggerUrl);
let id = 0; const pend = new Map();
await new Promise(r => { ws.onopen = r; });
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
const send = (m, p = {}) => new Promise(r => { const i = ++id; pend.set(i, r); setTimeout(() => { if (pend.has(i)) { pend.delete(i); r({ __timeout: true }); } }, 20000); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
const ev = async js => { const r = await send('Runtime.evaluate', { expression: js, awaitPromise: true, returnByValue: true }); return r.result?.result?.value; };

const fetchJson = url => ev(`(async () => {
  try {
    // 鉴权头（2026-10-22 抓包定稿）：Authorization=localStorage admin-pro-token（裸 token 无 Bearer）+ V
    const headers = { 'V': '1.0.2', 'Accept': 'application/json, text/plain, */*' };
    const tok = localStorage.getItem('admin-pro-token') || '';
    if (tok) headers['Authorization'] = tok;
    const r = await fetch(${JSON.stringify(url)}, { credentials: 'include', headers });
    const t = await r.text();
    return JSON.stringify({ http: r.status, body: (() => { try { return JSON.parse(t); } catch (e) { return t.slice(0, 400); } })() });
  } catch (e) { return JSON.stringify({ err: String(e) }); }
})()`);

console.error('── ttclip 纯API只读冒烟（零点击零写入）──');
const results = [];
const check = (name, pass, note) => {
  results.push({ name, pass: !!pass, note });
  console.error(`  ${pass ? '✅' : '❌'} ${name}${note ? ' — ' + note : ''}`);
};

// 1. 登录态
const raw1 = await fetchJson('/v1/user/userInfo?requestType=pc');
let j1 = {}; try { j1 = JSON.parse(raw1 || '{}'); } catch {}
const b1 = j1.body || {};
check('登录态 userInfo', b1.code === 200 && !!b1.data, b1.code === 200 ? `user=${b1.data?.username || '?'}` : `http=${j1.http} code=${b1.code ?? b1.err}`);
if (b1.code !== 200) { console.error('登录态不过，判定 exit 3'); console.log(JSON.stringify({ platform: 'tt', ok: false, results })); process.exit(3); }

// 2. 生成视频列表可读
const raw2 = await fetchJson('/v1/clip/clip_video_list?page=1&limit=10&task_name=&task_type=&status=&start_time=&end_time=&requestType=pc');
let j2 = {}; try { j2 = JSON.parse(raw2 || '{}'); } catch {}
const b2 = j2.body || {};
check('生成视频列表可读', b2.code === 200 && typeof b2.data?.total === 'number', b2.code === 200 ? `total=${b2.data?.total} 首条=${(b2.data?.list?.[0]?.task_name || '').slice(0, 24)}` : `http=${j2.http} code=${b2.code ?? b2.err}`);

const ok = results.every(x => x.pass);
console.error(ok ? '✅ ttclip纯API冒烟 2/2 全过（零点击零写入）' : `❌ 冒烟未过 ${results.filter(x => x.pass).length}/${results.length}`);
console.log(JSON.stringify({ platform: 'tt', ok, results }));
process.exit(ok ? 0 : 2);
