/* 跑书管理端 · V3 平台命令表（唯一真源=AGENTS.md 平台命令表，前端解析书单用）
 * 与网关 validateL1Spec 口径一致：runner 必须存在于 runner/ 下、env 键大写。
 * 注意：账号端口/凭据/小程序等差异全部由网关注入（accEnv/GAIA_PORT），此处只放平台级固定规格。
 */
(function (root) {
  'use strict';
  var PLATFORMS = [
    { key: '点众',   runner: 'dz-run1.mjs',    args: ['{book}'], env: { DZ_STAGES: '1-2', DZ_SKIP_OCEAN: '1', DZ_SKIP_CL: '1', DZ_API: '1' } },
    { key: '宜阅',   runner: 'yy-api.mjs',     args: ['{book}', '--confirm'], env: {} },
    { key: '七猫',   runner: 'qm-run1.mjs',    args: ['{book}'], env: {} },
    { key: '掌阅',   runner: 'gaia-run1.mjs',  args: ['9223', 'gaia.zhangyue.com', '夏叶书楼', '{book}'], env: { GAIA_SUBMIT: '1' } },
    { key: '知乎',   runner: 'zh-api.mjs',     args: ['{book}'], env: {} },
    { key: '番茄',   runner: 'fq-create1.mjs', args: ['{book}'], env: {} },
    { key: '边锋',   runner: 'sw-api.mjs',     args: ['{book}'], env: {} },
    { key: '九州',   runner: 'jz-api.mjs',     args: ['{book}'], env: {} }
  ];
  // 别名 → 平台键（作者口语即规范）
  var ALIAS = {
    'gaia': '掌阅', '掌阅gaia': '掌阅', 'zhangyue': '掌阅',
    '知山海': '知乎', 'zhihu': '知乎',
    '常读': '番茄', 'fanqie': '番茄',
    '掌心': '边锋', '掌心故事': '边锋', 'sweetystory': '边锋',
    'qimao': '七猫', 'yiyue': '宜阅', 'dz': '点众', 'jz': '九州', 'ttclip': null
  };

  // 关键词归一（2026-10-24 作者令；网关 normClTag 同源口径）：
  //   NB+常规 / 常规+NB / 两条 → NB+常规+橙子（=拆 std+nb 两链）
  //   常规 / 只要常规 → 常规+橙子 ； 只要NB / NB一条 → NB
  //   橙子+常规 等价 常规+橙子（顺序自动归一）
  var TAG_CANON = ['常规+橙子', 'NB+常规+橙子', 'NB'];
  function normTag(raw) {
    var s = String(raw || '').replace(/\s/g, '');
    if (!s) return { ok: false, err: '缺关键词' };
    if (TAG_CANON.indexOf(s) >= 0) return { ok: true, tag: s };
    var noSpace = s.replace(/只要/g, '');
    if (noSpace === '常规') return { ok: true, tag: '常规+橙子' };
    if (noSpace === 'NB' || noSpace === 'NB一条') return { ok: true, tag: 'NB' };
    if (noSpace === '两条') return { ok: true, tag: 'NB+常规+橙子' };
    if (noSpace === 'NB+常规' || noSpace === '常规+NB') return { ok: true, tag: 'NB+常规+橙子' };
    if (/泛测|精测|新书|老书/.test(s)) return { ok: false, err: '旧词已作废（泛测/精测/新书/老书）' };
    if (/^二类$|^2$|^t2$/i.test(s)) return { ok: false, err: '档位字段已下线，不写档位' };
    return { ok: false, err: '认不出的关键词' };
  }

  function platOf(name) {
    var s = String(name || '').trim();
    for (var i = 0; i < PLATFORMS.length; i++) if (PLATFORMS[i].key === s) return PLATFORMS[i];
    var a = ALIAS[s.toLowerCase()] || ALIAS[s];
    if (a) for (var j = 0; j < PLATFORMS.length; j++) if (PLATFORMS[j].key === a) return PLATFORMS[j];
    return null;
  }

  // 书单行解析（一行一本书；对发/AB → 同书 A、B 两行）
  // 输入行例：《书名》 · 平台点众 · 账号B · NB+常规
  function parseLine(line, idx) {
    var raw = String(line || '').trim();
    if (!raw) return null;
    var m = raw.match(/《([^》]+)》/);
    var book = m ? m[1].trim() : '';
    var rec = { line: idx + 1, raw: raw, book: book, errs: [], warns: [] };
    if ((raw.match(/《/g) || []).length > 1) rec.warns.push('一行一本书：本行有多个《》，只取第一本');

    // 平台标签：必须是「· 分隔段 或 行首」+「平台X」（防书名里含「平台」二字被误吞）
    var pm = raw.match(/(?:^|[·・\s])平台([^\s·》]+)/);
    var plat = pm ? platOf(pm[1]) : null;
    if (!pm) rec.errs.push('缺平台标签（平台X）');
    else if (!plat) rec.errs.push('未识别平台「' + pm[1] + '」');
    rec.plat = plat ? plat.key : '';
    rec.l1 = plat ? { runner: plat.runner, args: plat.args.slice(), env: Object.assign({}, plat.env) } : null;

    if (!book) rec.errs.push('缺《》书名');

    // 阶段标签（史实口径，如实标注）：submit-batch 无 skipStage4/skipL2 入参（知乎平台.md:149），
    // 书单里的「阶段1-2」目前不改变执行范围（网关全链跑）。前端只识别并标注，不伪造跳过。
    rec.stageTag = /阶段\s*1\s*[-－~]\s*2(?![、4])/.test(raw) ? '1-2' : '全链';
    rec.fullChain = true;

    // 账号：AB/对发 = 同书两行；账号A|账号B = 单账号；缺省 A
    var accs = ['A'];
    if (/\bAB\b|对发/.test(raw) && !/账号\s*[AB]/.test(raw)) accs = ['A', 'B'];
    else {
      var am = raw.match(/账号\s*([ABCD])/);
      if (am) accs = [am[1]];
    }
    rec.accs = accs;

    // 关键词：行尾最后一个含 NB/常规/橙子/两条 的片段
    var segs = raw.split(/[·・]/).map(function (s) { return s.trim(); }).filter(Boolean);
    var tagRaw = '';
    for (var i = segs.length - 1; i >= 0; i--) {
      if (/NB|常规|橙子|两条|泛测|精测|新书|老书/.test(segs[i])) { tagRaw = segs[i]; break; }
    }
    var tg = normTag(tagRaw);
    if (!tg.ok) rec.errs.push('关键词：' + tg.err + (tagRaw ? '（"' + tagRaw + '」' : '（整行未标）'));
    rec.tag = tg.ok ? tg.tag : '';

    // 档位（已下线）：分隔段里显式写 二类/2/t2 → 报错（\b 对中文无效，改按段判）
    if (segs.some(function (s) { return /^(二类|2|t2)$/i.test(s); })) rec.errs.push('档位字段已下线（恒一类），请删除档位标签');

    // 平台外的未知平台词（宜阅 NB 未接线预警；边锋 2026-10-27 已接线不再预警）
    if (rec.tag && rec.tag.indexOf('NB') >= 0 && rec.plat === '宜阅') {
      rec.warns.push('宜阅 NB 未接线 → 网关会停问 l1:nb-tpl-not-wired（预期停问，非故障）');
    }
    return rec;
  }

  // 解析整份书单 → 展开为逐本记录（AB 对发展开两本）
  function parseBooklist(text) {
    var lines = String(text || '').split('\n');
    var recs = [];
    lines.forEach(function (ln, i) {
      var r = parseLine(ln, i);
      if (r) recs.push(r);
    });
    // 批内去重（同书同账号同链 = 重复行）
    var seen = {};
    recs.forEach(function (r) {
      r.dup = false;
      r.accs.forEach(function (a) {
        var k = r.book + '\u0000' + a + '\u0000' + (r.fullChain ? '4' : '12');
        if (seen[k]) r.dup = true; else seen[k] = 1;
      });
    });
    return recs;
  }

  // 展开为提交块 books[]（一书一账号一条；两链拆分由网关做，前端只预览）
  function expandBooks(recs, taskIdPrefix) {
    var out = [];
    var n = 0;
    recs.forEach(function (r) {
      if (r.errs.length || r.dup) return;
      r.accs.forEach(function (a) {
        n++;
        var tid = (taskIdPrefix || 't') + (n < 10 ? '0' + n : n);
        out.push({ taskId: tid, bookName: r.book, l1: r.l1, account: a, tag: r.tag, _fullChain: r.fullChain, _line: r.line });
      });
    });
    return out;
  }

  // 预览拆批：按账号分泳道 → A=网关a(A机) / B=网关b(机器1) / C=网关c(C机·机器2)
  // 2026-10-26 作者令「C 机独立跑 C 账号，网页端新增 C 的部分，不与 B 混」→ 三泳道各自独立 batchId(-A/-B/-C)
  function splitBySide(books) {
    var a = [], b = [], c = [];
    books.forEach(function (x) {
      (x.account === 'A' ? a : (x.account === 'C' ? c : b)).push(x);
    });
    return { a: a, b: b, c: c };
  }

  function newBatchId() {
    var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return 'batch-' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
  }

  root.CMDTABLE = {
    PLATFORMS: PLATFORMS, platOf: platOf, normTag: normTag,
    parseBooklist: parseBooklist, expandBooks: expandBooks, splitBySide: splitBySide, newBatchId: newBatchId
  };
})(window);
