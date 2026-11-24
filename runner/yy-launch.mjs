// 微链路使用宜阅「复制链接」返回的小程序路径，并校验实际推广 ID。
export function yyWechatLaunch(data, linkId) {
  const url = typeof data?.miniprogram_path === 'string' ? data.miniprogram_path : '';
  const match = /^(pages\/[^\s?]+)\?([^\r\n\0]+)$/.exec(url);
  const ids = match ? new URLSearchParams(match[2]).getAll('link_id') : [];
  if (!match || ids.length !== 1 || ids[0] !== String(linkId)) {
    return { page: '', params: '', url: '', error: '微信小程序 miniprogram_path 缺失、格式异常或 link_id 不符' };
  }
  return { page: match[1], params: match[2], url, error: '' };
}

// 宜阅「复制链接」：仅消费抖音内容库字段；可序列化注入页内通道。
export function yyDouyinLaunch(data, linkId) {
  const empty = error => ({ page: '', params: '', url: '', error });
  if (typeof data?.dy_start_path !== 'string' || !data.dy_start_path.trim() ||
      typeof data?.dy_start_params !== 'string' || !data.dy_start_params.trim()) {
    return empty('抖音内容库 dy_start_path/dy_start_params 缺失');
  }
  const page = data.dy_start_path, params = data.dy_start_params;
  if (!/^pages\/[^\s?]+$/.test(page) || /[\r\n\0]/.test(params)) return empty('抖音内容库启动页面/参数格式异常');
  const ids = [...params.matchAll(/(?:^|[?&])link_id=(\d+)(?=&|$)/g)];
  if (ids.some(m => m[1] !== String(linkId))) return empty('抖音内容库启动参数 link_id 串链，已丢弃');
  return { page, params, url: page + '?' + params, error: '' };
}
