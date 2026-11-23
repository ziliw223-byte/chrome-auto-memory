// L8 reports roll over at midnight in Asia/Shanghai (UTC+8).
export function reportDayStart(time=Date.now()) {
  const offset=8*3600e3;
  return Math.floor((time+offset)/86400e3)*86400e3-offset;
}
