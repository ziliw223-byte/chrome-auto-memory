// 常量真源 —— 与 runner/panel/jz1.html、l4.html 逐字对齐（改这里=改两页共用口径）
export const PLAT_NAMES = { jz: '九州', dz: '点众', qm: '七猫', zh: '知乎', fq: '番茄', sw: '边锋' }
export const PLAT_KEYS = Object.keys(PLAT_NAMES)
export const CHAIN_L1 = { std: '常规', nb: 'NB' }
export const CHAIN_L4 = { std: '常规·智擎', nb: 'NB·旧版' }
export const KEY_ORDER = ['命名码', '推广链接', '启动页面', '启动参数'] // 出参四键（六平台同）
export const L4_INBOX_KEY = 'l4-inbox' // jz1/l4 打包互传的 localStorage 键（与旧页互通）

/* 系统性失败判定（策略：系统性 → 同平台剩余行标已跳过；个体 → 同平台继续）
   jz 退出码：2 用法错 / 3 SSO·接口异常(含401) / 4 书未命中·模板未命中·身份串档 / 5 回查未命中 / 6 非法响应
   其余平台：2 连接异常 / 3 未登录 / 4 模板未命中 / 5 无此书 / 6 回查·创建失败 / 8 节点越界 */
export function isSystemicL1 (pk, res) {
  if (res.timeout) return true // 超时被杀 = 系统性
  const code = res.exitCode
  if (code === 2 || code === 3) return true // 连接/登录/用法类
  if (pk === 'jz') {
    if (code === 4) return !/书未命中/.test(res.stderrTail || '') // 书未命中=个体；模板/身份=系统性
    return code === 6 // 非法响应=系统性；5 回查未命中=个体
  }
  return code === 4 // 模板未命中/字段缺失=系统性；5/6/8 等=个体
}

export const fmtSec = ms => (ms ? (ms / 1000).toFixed(1) + 's' : '')
