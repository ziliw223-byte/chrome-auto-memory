// runner/tt-fold.mjs — 纯函数：text/ 画像文件夹名 → 素材 label 参数（2026-11-10 作者令「文件夹即画像」P1）
//
// 策划 v4 终版语法（作者 2026-11-10 拍板）：
//   <情绪模版>[-<氛围>]   分段式：女频-现代-虐爽  ｜ 连写式（同义）：女频现代虐爽 ｜ 氛围仅音乐情绪=爽 可写：悬疑紧张/轻松活泼
//   一个情绪段决定三处（与 txt 文件名 label 同一套语义，只是来源换目录名）：
//     解压音乐 = 滚屏音乐（作者令「解压和滚屏是一样的模版，没有单独模版」→ 同值）
//     滚屏背景图 = 同频/时代 + 情绪自动 虐爽→虐（沿 tt-labels 2026-10-23 已拍板规则①②）
//   不进名字（作者令「自由值不硬编码」/「只有双的一种可能性」）：
//     任务类型恒「解压+滚屏」BOTH ｜ 解压/滚屏条数=面板自由值 0-10 现填 ｜ 解压切片恒「通用」｜ 公共素材=平台默认勾
//   背景图独立覆盖段：语法位保留、P1 未实现（YAGNI；需要时明令再加）
//
// 判定：至少命中一个词表段才算画像；否则返回 null = 普通目录 → 调用方走「txt 文件名 label」老路（零回归）。
// 优先级（P1 接线，调用方按此取值）：文件夹画像 > txt 文件名 label 段 > 代码缺省。
// 词表唯一真源 = tt-labels.mjs（本文件禁复写字典——2026-11-10 两案教训：双口径必出假阴性）。
import { parseLabels, VOCAB } from './tt-labels.mjs';

// 连写整名兜底（作者示例即连写形态）：女频现代虐爽 / 女频古代爽文悬疑紧张 …；中一分段式未命中才试
// 2026-11-10 二扩（作者令「选了爽文就会出现悬疑紧张和轻松活泼，爽文文件夹都要再衍生一个」）：
//   情绪段补 爽文|虐文（与分段式词表 MOOD_MAP 同集），氛围段保持可选 → 爽系连写名（含爽文+氛围）全部可识别
const WRITTEN = /^(男频|女频)(现代|年代|古代)(虐爽|虐文|爽文|虐|爽)(悬疑紧张|轻松活泼)?$/;

/**
 * @param {string} dirName 画像文件夹名（不含路径；调用方用 path.basename）
 * @returns {null|{name:string, labels:{deco_music_label,scro_music_label,back_video_label,back_image_label}}}
 *          null=非画像目录（普通目录/系统 _ 目录/未命中词表）
 */
export function parseFolder(dirName) {
  const base = String(dirName || '').trim().replace(/[\\/]+$/, '');
  if (!base || base.startsWith('_')) return null;                 // _ 开头=系统内部目录（_l5选/_A/_B/_l5），非画像
  // 2026-11-10 三扩·客户手拼容错（三机实踩）：① 去全部空白（文海燕机 11 个「女频  现代  爽」带空格分段名）
  //   ② 去括号注释（谢雨洁机把表格备注整段拷进名：女频古代爽文(要背景=爽才建这个)）→ 归一后再判词表/连写
  const flat = base.replace(/\s+/g, '').replace(/[（(][^）)]*[）)]/g, '');
  if (!flat) return null;
  let norm = flat;
  const segs = flat.split(/[-，,]/).map(s => s.trim()).filter(Boolean);
  if (!segs.some(s => VOCAB.has(s))) {                            // 分段式未命中 → 尝试连写整名归一
    const m = flat.match(WRITTEN);
    if (!m) return null;                                          // 都不中 → 普通目录（禁猜、不禁用老路）
    norm = [m[1], m[2], m[3], ...(m[4] ? [m[4]] : [])].join('-');  // 归一成分段式，再交唯一解析真源 parseLabels
  }
  return { name: base, labels: parseLabels(norm) };   // 归一名 → 4 键（与文件名路同形同真源，勿加额外键——tt-run5/tt-api5 载荷契约）
}
