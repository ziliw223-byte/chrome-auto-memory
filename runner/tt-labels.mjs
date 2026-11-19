// runner/tt-labels.mjs — 纯函数：txt 文件名 → 素材 label 参数（tt-run5 / tt-api5 共用，UI路与API路永远同参）
// 2026-10-23 作者令「优化视频质量」：解压/滚屏音乐、滚屏背景图参数不再恒默认，从文件名取；未得到的参数缺省=默认值
//
// 词表真值（2026-10-23 9231 只读枚举）：
//   音乐(解压=滚屏): L0 男频|女频 → L1 现代|年代|古代 → L2 虐(终)|虐爽(终)|爽 → L3 仅「爽」有: 悬疑紧张|轻松活泼
//   滚屏背景图:     L0 男频|女频 → L1 现代|年代|古代 → L2 虐|爽（无「虐爽」选项）
//
// 作者拍板（2026-10-23 四项）：
//   ① 有「虐爽」取虐爽，没有虐爽选项（背景图）就取虐
//   ② 背景图也联动
//   ③ 氛围(L3)仅文件名明示 悬疑紧张/轻松活泼 才换，否则缺省轻松活泼；虐/虐爽路径无 L3、忽略氛围
//   ④ 「-」切段后精确段匹配（非子串，防标题误命中）；任一层未得 → 该层缺省
// 2026-10-24 作者批「逗号分段」：txt 出现新格式「书名-01-女频，现代，虐文」（全角逗号分段、无X作者码），
//   旧「-」单分隔致整段「女频，现代，虐文」精确匹配不中→8本全落缺省（古代错标现代）；切段改 [-，,] 三分隔

const DEFAULTS = {
  channel: '女频',
  era: '现代',
  musicMood: '爽',    // 音乐缺省情绪（=现固定值）
  imageMood: '虐',    // 背景图缺省情绪（=现固定值，独立于音乐缺省）
  vibe: '轻松活泼',   // 氛围缺省（=现固定值）
};

const CHANNELS = ['女频', '男频'];
const ERAS = ['现代', '年代', '古代'];
// 时代别名（2026-10-24 作者批「集成爆文检索」）：爆文文件名用「现代言情/古代言情/年代言情」等题材词，非精确段 → 别名映射
// 精确 ERAS 命中优先；别名未中（民国/未来/无段）→ 缺省现代（作者拍板）
const ERA_ALIASES = {
  '现代言情': '现代', '都市言情': '现代', '校园言情': '现代', '都市': '现代', '校园': '现代',
  '古代言情': '古代', '古风': '古代',
  '年代言情': '年代', '年代言': '年代',
  '民国言情': '现代', '民国': '现代',   // 平台无民国时代 → 缺省现代（作者拍板）
  '未来': '现代', '科幻': '现代',
};
const VIBES = ['悬疑紧张', '轻松活泼'];
// 文件名精确情绪段 → [音乐取值, 背景图取值]（虐爽列首：优先级）
// 2026-11-10 作者令「改」：补**裸「虐」→[虐,虐]**——平台音乐 L3 实测有裸虐档（tt-combo-probe 24 路径含 虐），
//   原裸虐段不命中任何键 → 落缺省（音乐变爽）=错参；文件名路与文件夹画像路同改（作者明令，两路同规则）。
//   VOCAB 由本表键自动生成 → 裸虐命名的画像目录同步可识别（与 虐文 同参，二者等价）。
// 2026-11-11 补单字「爽」（海燕机「女频  古代  爽」画像文件夹实锤）：原只有 '爽文'，单字 '爽' 命中不了 →
//   moodKey 落空 → 走 DEFAULTS → 背景图被赋成「虐」（日志实锤：音乐=…爽… 背景图=…虐）。
//   规则第6行明写背景图有「爽」选项，单字/双字同义同映射；连写式 WRITTEN 本就含 '爽'，此处补齐防双口径。
const MOOD_MAP = { '虐爽': ['虐爽', '虐'], '虐文': ['虐', '虐'], '虐': ['虐', '虐'], '爽文': ['爽', '爽'], '爽': ['爽', '爽'] };

// 2026-11-10 项7「文件夹即画像」：词表导出给 tt-fold.mjs 判定「目录名是否画像」——
// 唯一词表真源在本文件，禁在别处复写字典（双口径=假阴性，2026-11-10 两案教训）
export const VOCAB = new Set([...CHANNELS, ...ERAS, ...Object.keys(ERA_ALIASES), ...Object.keys(MOOD_MAP), ...VIBES]);

/**
 * @param {string} txtBaseName  txt 原文件名（可带 .txt / (N) 副本后缀 /【OLD】前缀）
 * @returns {{deco_music_label:string, back_video_label:string, scro_music_label:string, back_image_label:string}}
 *          —— 恰好 4 键，可直接作 multipart 载荷（勿加额外键，防误传）
 */
export function parseLabels(txtBaseName) {
  const stem = String(txtBaseName)
    .replace(/\.txt$/i, '')
    .replace(/\s*\(\d+\)\s*$/, '');            // 本地副本后缀 (N) 剥掉，否则情绪段不精确命中
  const segs = stem.split(/[-，,]/).map(s => s.trim()).filter(Boolean);   // 2026-10-24 作者批：全角/半角逗号同为段分隔（新格式「女频，现代，虐文」）

  const channel = segs.find(s => CHANNELS.includes(s)) || DEFAULTS.channel;
  // 时代：精确段优先 → 别名 → 缺省（爆文集成 2026-10-24）
  const eraHit = segs.find(s => ERAS.includes(s))
    || segs.find(s => Object.prototype.hasOwnProperty.call(ERA_ALIASES, s));
  const era = eraHit ? (ERAS.includes(eraHit) ? eraHit : ERA_ALIASES[eraHit]) : DEFAULTS.era;

  const moodKey = Object.keys(MOOD_MAP).find(k => segs.includes(k));
  const [musicMood, imageMood] = moodKey ? MOOD_MAP[moodKey] : [DEFAULTS.musicMood, DEFAULTS.imageMood];
  // 氛围：仅音乐情绪=爽 才有 L3，且仅文件名明示才换
  const vibeSeg = segs.find(s => VIBES.includes(s));
  const vibe = (musicMood === '爽' && vibeSeg) ? vibeSeg : DEFAULTS.vibe;

  const music = [channel, era, musicMood, ...(musicMood === '爽' ? [vibe] : [])].join(',');
  const image = [channel, era, imageMood].join(',');

  return {
    deco_music_label: music,
    back_video_label: '通用',       // 解压切片固定通用（作者令不动）
    scro_music_label: music,
    back_image_label: image,
  };
}
