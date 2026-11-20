export function materialBookTitle(name) {
  const raw = String(name ?? '').trim();
  const prefix = /^(?:A[\p{Script=Han}]{1,3}\d{0,2}|dxm\d+|(?:\d+-)?(?:retop|top)|(?:AIGC-)?adx|[\p{Script=Han}]{1,4}组)\s*-\s*/iu;
  const boundary = /\s*-\s*(?:X[\p{Script=Han}]{1,4}\d{1,2}|(?:\d{4}|\d{6})(?:\s*\(\d+\))?|图文(?:新)?|滚屏|漫剧AIGC|解压AIGC|解压|衍生)(?=\s*(?:-|$))/iu;
  const prefixed = prefix.test(raw);
  let body = raw.replace(prefix, '');
  if (/^(?:A[\p{Script=Han}]{1,3}|dxm\d+)\s*-/iu.test(raw)) {
    body = body.replace(/^\d{1,2}\s*-\s*|^0[1-9](?=[\p{Script=Han}《])/u, '');
    if (/^dxm/iu.test(raw)) body = body.replace(/^1(?=[\p{Script=Han}《])/u, '');
  }
  const end = body.search(boundary);
  if (!prefixed && end < 0) return '';
  const title = (end < 0 ? body : body.slice(0, end)).trim().replace(/^《(.+)》$/u, '$1');
  return /\p{Script=Han}/u.test(title) && !/-\d{5,}\s*$/u.test(title) ? title : '';
}

export const followPlatforms = { 九州:'jz', 点众:'dz', 七猫:'qm', 知乎:'zh', 番茄:'fq', 边锋:'sw', 掌阅:'ga', 凤凰网:'fh', 宜阅:'yy' };
const seriesPlatform = series => String(series ?? '').trim().split(/[-－]/u).at(-2)?.trim();
export function followPlatform(series) {
  const name = seriesPlatform(series);
  return Object.hasOwn(followPlatforms, name) ? name : '';
}

