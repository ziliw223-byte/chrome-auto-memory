/* 跑书工作台 · 平台配置（唯一真源）
 * 浏览器：<script src="platforms.js"> → window.PLATFORM_CONFIG
 * Node：  import platforms from './platforms.js'（CJS 互操作）
 * 新增平台 = 往 PLATFORMS 数组加一项，UI/提示词/执行自动派生。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PLATFORM_CONFIG = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var CASHIER_1 = '父-【中短大额】品精组专用';
  var CASHIER_2 = '父-【超短大额】品精组专用';

  var PLATFORMS = [
    {
      // 2026-11-12 凤凰网接入（作者令「将凤凰网加进L1,L4网页」；⚠️ 冻结期件 skill=fh-l1-nosync-trial，禁四端同步）
      //   独立分销号 717 cp.yc.ifeng.com「FH Admin」· 仅 B 账号（机器1）· 口 9298 · 缺省零写入（FH_SUBMIT=1 才真建链）
      id: 'fh',
      stage: '第一阶段',
      name: '凤凰网',
      desc: 'L1 建链 · 分销后台 FH Admin（缺省零写入；勾「真建链」才发 FH_SUBMIT=1）',
      script: 'runner/fh-api.mjs',
      once: false,
      needsBook: true,
      write: true,
      bookFields: [],
      options: [
        { key: 'chain', label: '链', type: 'select', def: 'std', choices: ['std', 'nb'] },
        { key: 'submit', label: '真建链（FH_SUBMIT=1）', type: 'check', def: false, note: '不勾=零写入：只搜书/验模板/12h查重/打印 payload，绝不 POST save.do' },
        { key: 'bookId', label: '书籍ID 直选（FH_BOOK_ID，可选）', type: 'text', def: '', ph: '留空=按书名搜；同名多本/搜不到时填平台书籍ID' }
      ],
      build: function (book, o) {
        var argv = [book.name, o.chain === 'nb' ? 'nb' : 'std'];
        var env = {};
        if (o.submit) env.FH_SUBMIT = '1';
        if (String(o.bookId || '').trim()) env.FH_BOOK_ID = String(o.bookId).trim();
        return { argv: argv, env: env };
      }
    },
    {
      id: 'yiyue',
      stage: '第一阶段',
      name: '宜阅',
      desc: '推广链接全链 · 读标号账本自动填',
      script: 'runner/run.mjs',
      once: false,
      needsBook: true,
      write: true,
      bookFields: [],
      options: [
        { key: 'confirm', label: '真执行（--confirm）', type: 'check', def: true, note: '不勾则跑手停在确认前（config.stopBeforeConfirm）' },
        { key: 'atlas', label: '图集子目录（ATLAS_DIR）', type: 'text', def: '', ph: '留空 = 宜阅图集顶层，如 9-29下午' }
      ],
      build: function (book, o) {
        var argv = [book.name];
        if (o.confirm) argv.push('--confirm');
        var env = {};
        if (o.atlas) env.ATLAS_DIR = '~/Desktop/宜阅图集/' + String(o.atlas).replace(/[\/\\]/g, '');
        return { argv: argv, env: env };
      }
    },
    {
      id: 'gaia',
      stage: '第一阶段',
      name: '掌阅 Gaia',
      desc: '换源建链 · 参数直传（不入账本）',
      script: 'runner/tmp/gaia-run1.mjs',
      once: false,
      needsBook: true,
      write: true,
      bookFields: ['payCh', 'biao', 'price'],
      options: [
        { key: 'port', label: '调试端口', type: 'select', def: '9223', choices: ['9223', '9227'] },
        { key: 'match', label: '页面 match', type: 'text', def: 'promotion-config/reseller-book-list' },
        { key: 'app', label: '应用', type: 'select', def: '夏叶书楼', choices: ['夏叶书楼', '云华书局微信小程序', '秋梦书楼'] },
        { key: 'strategy', label: '回传策略', type: 'text', def: '卡50%W' },
        { key: 'cashier1', label: '标号 1 → 收银台', type: 'text', def: CASHIER_1 },
        { key: 'cashier2', label: '标号 2 → 收银台', type: 'text', def: CASHIER_2 },
        { key: 'phase1', label: '只跑第一阶段（GAIA_PHASE1_ONLY=1）', type: 'check', def: false }
      ],
      build: function (book, o) {
        var cashier = String(book.biao) === '2' ? o.cashier2 : o.cashier1;
        var argv = [o.port, o.match, o.app, book.name, book.payCh, cashier, book.price || '4', o.strategy];
        var env = {};
        if (o.phase1) env.GAIA_PHASE1_ONLY = '1';
        return { argv: argv, env: env };
      }
    },
    {
      id: 'ocean',
      stage: '第二阶段',
      name: '巨量 · 小说入库',
      desc: 'API 直调全链 · 预检/上传/保存/回查',
      script: 'runner/ocean-add.mjs',
      once: false,
      needsBook: true,
      write: true,
      bookFields: ['payCh', 'biao'],
      options: [
        { key: 'gender', label: '频段', type: 'select', def: '女频', choices: ['女频', '男'] },
        { key: 'shopName', label: '商品库名（OCEAN_NAME）', type: 'text', def: '', ph: '留空 = 用书名' },
        { key: 'dry', label: 'DRY=1 冒烟不保存', type: 'check', def: false },
        { key: 'allowDup', label: 'ALLOW_DUP=1 重复放行', type: 'check', def: false },
        { key: 'skipCheck', label: 'SKIP_CHECK=1 回查延后', type: 'check', def: false },
        { key: 'ui', label: 'UI=1 强制 UI 旧路', type: 'check', def: false },
        { key: 'verify', label: 'VERIFY', type: 'select', def: '默认', choices: ['默认', 'none'] }
      ],
      build: function (book, o) {
        var env = { OCEAN_START_CH: String(book.payCh || ''), OCEAN_BIAO: String(book.biao || '') };
        if (o.gender === '男') env.OCEAN_GENDER = '男';
        if (o.shopName) env.OCEAN_NAME = o.shopName;
        if (o.dry) env.DRY = '1';
        if (o.allowDup) env.ALLOW_DUP = '1';
        if (o.skipCheck) env.SKIP_CHECK = '1';
        if (o.ui) env.UI = '1';
        if (o.verify === 'none') env.VERIFY = 'none';
        return { argv: [book.name], env: env };
      }
    },
    {
      id: 'remark',
      stage: '第三阶段',
      name: '巨量 · 账户备注',
      desc: '引擎号→备注前缀 · 映射文件批量',
      script: 'runner/remark-apply.mjs',
      once: true,
      needsBook: false,
      write: true,
      bookFields: [],
      options: [
        { key: 'file', label: '映射文件', type: 'text', def: '', ph: 'runner/tmp/remark-batch-*.txt（每行「引擎号 书名」）' },
        { key: 'prefix', label: '备注前缀（REMARK_PREFIX）', type: 'select', def: '无它科技-特C-', choices: ['无它科技-特B-', '无它科技-特C-', '无它科技-特A-'] },
        { key: 'port', label: '端口（OCEAN_PORT）', type: 'select', def: '9224', choices: ['9224', '9226', '9227'] },
        { key: 'api', label: 'API=1', type: 'check', def: true },
        { key: 'force', label: 'FORCE=1 覆盖非空异值', type: 'check', def: false },
        { key: 'verify', label: 'VERIFY', type: 'select', def: 'sample', choices: ['sample', 'full', 'none'] }
      ],
      build: function (book, o) {
        var env = { REMARK_PREFIX: o.prefix, OCEAN_PORT: String(o.port) };
        if (o.api) env.API = '1';
        if (o.force) env.FORCE = '1';
        if (o.verify) env.VERIFY = o.verify;
        return { argv: [o.file], env: env };
      }
    }
  ];

  // 通用执行开关（追加到每条命令 env）
  var GLOBAL_OPTIONS = [
    { key: 'confirmReal', label: '写操作真执行', type: 'check', def: false, note: '不勾 = 全部带 DRY/停手口径；执行按钮仅预演' }
  ];

  function buildCommand(p, book, o, g) {
    var r = p.build(book, o);
    var env = Object.assign({}, r.env);
    if (g && !g.confirmReal && p.id === 'yiyue') {
      var i = r.argv.indexOf('--confirm');
      if (i >= 0) r.argv.splice(i, 1);
    }
    if (g && !g.confirmReal && p.id === 'ocean' && !env.DRY) env.DRY = '1';
    return { argv: r.argv, env: env, script: p.script };
  }

  function commandToText(script, argv, env) {
    var parts = [];
    Object.keys(env || {}).forEach(function (k) { parts.push(k + '=' + JSON.stringify(String(env[k]))); });
    parts.push('node', script);
    argv.forEach(function (a) { parts.push(JSON.stringify(String(a))); });
    return parts.join(' ');
  }

  return { PLATFORMS: PLATFORMS, GLOBAL_OPTIONS: GLOBAL_OPTIONS, buildCommand: buildCommand, commandToText: commandToText };
});
