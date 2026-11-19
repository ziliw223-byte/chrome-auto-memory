/* 跑书管理端 · 共用外壳（导航/请求/提示；零依赖） */
(function (root) {
  'use strict';
  var PAGES = [
    { id: 'index', href: 'index.html', label: '首页' },
    { id: 'run', href: 'run.html', label: '跑书' },
    { id: 'nbwatch', href: 'nbwatch.html', label: 'NB监测' },
    { id: 'stage5', href: 'stage5.html', label: '五阶段素材' },
    { id: 'settings', href: 'settings.html', label: '平台设置' },
    { id: 'params', href: 'params.html', label: '参数中心' },
    { id: 'batches', href: 'batches.html', label: '批次台账' },
    { id: 'ledger', href: 'ledger.html', label: '策略台账' },
    { id: 'instances', href: 'instances.html', label: '实例与日志' },
    { id: 'tools', href: 'tools.html', label: '工具台' }
  ];

  function shell(activeId, statusText) {
    var links = PAGES.map(function (p) {
      return '<a href="' + p.href + '"' + (p.id === activeId ? ' class="on"' : '') + '>' + p.label + '</a>';
    }).join('');
    document.body.insertAdjacentHTML('afterbegin',
      '<header><div class="nav">' +
      '<div class="spine"></div>' +
      '<a class="logo" href="index.html">跑书<em>管理端</em></a>' +
      '<nav class="menu">' + links + '</nav>' +
      '<div class="nav-status"><span id="gw-status"><span class="dot"></span>网关探测中…</span>' +
      '<button class="btn sm" id="__refresh" title="刷新本页数据">⟳ 刷新</button>' +
      (statusText ? '<span>' + statusText + '</span>' : '') + '</div>' +
      '</div></header>');
    document.getElementById('__refresh').onclick = doRefresh;
    refreshGwStatus();
    setInterval(refreshGwStatus, 20000);
  }

  // ── 手动刷新机制（2026-10-26 作者令「加入手动点击刷新」）─────────────
  // 各页调 APP.setRefresh(fn) 注册自己的刷新函数（可返回 Promise）；
  // 顶栏「⟳ 刷新」点一下 → 先刷顶栏网关态，再调该页 fn；未注册的页（工具台等）只刷顶栏。
  var _refreshFn = null;
  function setRefresh(fn) { _refreshFn = typeof fn === 'function' ? fn : null; }
  function doRefresh() {
    var btn = document.getElementById('__refresh');
    if (btn) { btn.disabled = true; btn.textContent = '⟳ 刷新中…'; }
    var done = function (msg) {
      if (btn) { btn.disabled = false; btn.textContent = '⟳ 刷新'; }
      toast(msg || '已刷新');
    };
    refreshGwStatus();
    if (!_refreshFn) { done('顶栏状态已刷新'); return; }
    try {
      var r = _refreshFn();
      if (r && typeof r.then === 'function') r.then(function () { done(); }).catch(function (e) {
        done('刷新出错');
        toast('刷新失败 ' + JSON.stringify((e && (e.data || e.message)) || e), true);
      });
      else done();
    } catch (e) {
      done('刷新出错');
      toast('刷新失败 ' + String((e && e.message) || e), true);
    }
  }

  function refreshGwStatus() {
    var el = document.getElementById('gw-status');
    if (!el) return;
    api('GET', '/api/health/all').then(function (r) {
      var a = r && r.a, b = r && r.b, c = r && r.c;
      var okA = !!(a && a.up), okB = !!(b && b.up), okC = !!(c && c.up);
      el.innerHTML =
        '<span class="dot ' + (okA ? 'ok' : 'bad') + '"></span>A机 ' + (okA ? 'up' : 'DOWN') +
        ' <span class="dot ' + (okB ? 'ok' : 'bad') + '"></span>B机 ' + (okB ? 'up' : 'DOWN') +
        ' <span class="dot ' + (okC ? 'ok' : 'bad') + '"></span>C机 ' + (okC ? (c && c.shared ? '同机B' : 'up') : 'DOWN') +
        (a && a.batch && !a.batch.settled ? ' · A在途 ' + a.batch.batchId : '') +
        (b && b.batch && !b.batch.settled && !(c && c.shared) ? ' · B在途 ' + b.batch.batchId : '') +
        (c && c.batch && !c.batch.settled && !c.shared ? ' · C在途 ' + c.batch.batchId : '');
    }).catch(function () {
      el.innerHTML = '<span class="dot bad"></span>管理端异常';
    });
  }

  // 请求：/api/gw/:side/... → 后端反代；其余直打本机
  function api(method, path, body) {
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      xhr.open(method, path, true);
      xhr.timeout = 31 * 60 * 1000;   // 2026-10-26 修：网关 batch-wait 单轮 1800s(30min) > 原 20min 前端会先超时
      if (body !== undefined && body !== null) xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.onload = function () {
        var data = null;
        try { data = JSON.parse(xhr.responseText); } catch (e) { data = xhr.responseText; }
        if (xhr.status >= 200 && xhr.status < 300) resolve(data);
        else reject({ status: xhr.status, data: data });
      };
      xhr.onerror = function () { reject({ status: 0, data: 'network-error' }); };
      xhr.ontimeout = function () { reject({ status: 0, data: 'timeout' }); };
      xhr.send(body !== undefined && body !== null ? JSON.stringify(body) : null);
    });
  }

  function toast(msg, isErr) {
    var el = document.getElementById('__toast');
    if (!el) {
      el = document.createElement('div');
      el.id = '__toast'; el.className = 'toast';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.className = 'toast show' + (isErr ? ' err' : '');
    clearTimeout(el.__t);
    el.__t = setTimeout(function () { el.className = 'toast' + (isErr ? ' err' : ''); }, isErr ? 6000 : 3000);
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  root.APP = { shell: shell, api: api, toast: toast, esc: esc, PAGES: PAGES, refreshGwStatus: refreshGwStatus, setRefresh: setRefresh };
})(window);
