// L1 建链 30min 统一防重窗 —— 真源（2026-11-02 作者令）
//
// 口径（所有 L1 平台一致）：
//   同链名（std/nb 分键——链名含 E 段：std=微大/抖小、nb=抖超超小，NB 与常规互不相通）已有链：
//     · 最新一条距今 **<30min → 复用**（吐既有契约，零写入，绝不重复 POST）
//     · **≥30min → 重新建链**（旧链保留在平台，不删除）
//     · 时间**不可解析 → 保守复用**（防重复建链红线优先；宁可复用旧链，绝不盲目重建）
//
// 各平台时间字段（2026-11-02 零写入探针/文档实证）：
//   九州  = ad_id 头 10 位 Unix 秒（行无时间字段；ad_id=<Unix秒><4随机字母>，见 l1AdIdTsMs）
//   点众  = row.utime（"YYYY-MM-DD HH:mm:ss"；更新时间 ≥ 创建时间 → 判窗偏复用，安全方向）
//   边锋  = items[].createdAt
//   知乎  = row.created_at
//   七猫  = row.create_time（"YYYY-MM-DD HH:mm:ss"，2026-11-02 探针 l1-rowtime-qm-probe 实测）
//   宜阅  = row.created_at
//   掌阅  = row.created_at
//   番茄  = 本机 handoff 文件 mtime（fq-handoff-*.json，按链分键）
//
// 逃生位保留：JZ_FORCE=1（九州强制新建）/ FQ_REUSE=1（番茄强制回放）/ YY_RESUME=1（宜阅强制接管）/
//             GAIA_LOOKUP=1（掌阅查历史）/ DZ_FG_ONLY（点众只回查）—— 显式作者令优先于本窗。

export const L1_DUP_WIN_MS = 30 * 60_000;

// 任意时间表示 → epoch ms；解析不了返回 null
export function l1DupTsMs(v) {
  if (v == null) return null;
  const s = String(v).trim();
  if (!s) return null;
  if (/^\d{9,13}(\.\d+)?$/.test(s)) {            // 纯数字：unix 秒(10位) / 毫秒(13位)
    let n = Number(s);
    if (!isFinite(n) || n <= 0) return null;
    if (n < 1e12) n *= 1000;                     // 秒 → 毫秒
    return n > 4102444800000 ? null : n;         // >2100 年视为不可信
  }
  const t = Date.parse(s);                       // "YYYY-MM-DD HH:mm:ss" / ISO 均可
  return isFinite(t) ? t : null;
}

// 九州 ad_id = <Unix秒><4随机字母> → 建链时间 ms（行无独立时间字段）
export function l1AdIdTsMs(adId) {
  const m = /^(\d{10})/.exec(String(adId || ''));
  return m ? Number(m[1]) * 1000 : null;
}

// true = 复用（<30min 或时间不可解析→保守复用）；false = 重建（≥30min）
export function l1ShouldReuse(ts) {
  const ms = l1DupTsMs(ts);
  if (ms == null) return true;
  return (Date.now() - ms) < L1_DUP_WIN_MS;
}

// 日志用：距今小时数（保留 1 位）；不可解析返回 null
export function l1AgeH(ts) {
  const ms = l1DupTsMs(ts);
  return ms == null ? null : ((Date.now() - ms) / 3600e3);
}

// 日志用：决策一句话（供各跑手统一文案）
export function l1DecideMsg(label, ts) {
  const h = l1AgeH(ts);
  if (h == null) return `${label}：时间不可解析 → 保守复用（防重复建链）`;
  if (h < 0) return `${label}：创建时间在未来（${h.toFixed(1)}h）→ 保守复用`;
  return `${label}：${h.toFixed(1)}h ${l1ShouldReuse(ts) ? '<30min → 复用不重建' : '≥30min → 放行重建'}`;
}
