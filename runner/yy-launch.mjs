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
