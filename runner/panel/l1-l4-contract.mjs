// Shared by the manual handoff and the automatic follow queue.
export function isWholePromotionLink(link) {
  return typeof link === 'string' && /^pages\/[^\s?]+(?:\?[^\s]+)?$/u.test(link);
}

export function l4ContractFields(contract, platform, route) {
  const { 启动页面: page, 启动参数: params, 命名码: nc } = contract || {};
  const key = contract?.槽位键 ?? contract?.槽位;
  const slot = platform === 'dz' && /^[AB]$/.test(String(key)) ? key : '';
  if (route === 'wechat') {
    const link = String(contract?.推广链接 || '').trim();
    return { promoteLink: isWholePromotionLink(link) ? link : '', nc: String(nc || ''), slot };
  }
  return {
    page: String(page || ''),
    params: String(params || ''),
    nc: String(nc || ''),
    slot,
  };
}

export function normalizedFollowTitle(value) {
  return String(value ?? '').replace(/[\u3000\uff01-\uff5e]/gu, char =>
    char === '\u3000' ? ' ' : String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .trim().replace(/^《(.+)》$/u, '$1').trim().replace(/\s+/gu, ' ');
}

export function followContract(response, { book, bookId, platform, account, contextDigest }) {
  const run = response?.results?.[0];
  const rejected = reason => ({ reason });
  if (!run?.ok) return rejected(run?.note || response?.note || response?.error ||
    (run?.timeout ? 'L1 执行超时' : Number.isInteger(run?.exitCode) ? 'L1 跑手退出码 ' + run.exitCode : 'L1 执行结果缺失'));
  if (run.accSetContext?.executionDigest !== contextDigest) return rejected('L1 回执的账户档配置与预检不一致');
  const contracts = Array.isArray(run.contract) ? run.contract : [run.contract].filter(Boolean);
  const title = normalizedFollowTitle(book);
  const matches = contracts.filter(contract => {
    if (!contract || (contract.账号 && contract.账号 !== account)) return false;
    const id = String(contract.书籍id ?? contract.书籍ID ?? contract.bookId ?? '');
    const returnedTitle = normalizedFollowTitle(contract.书名 ?? contract.bookName);
    if (bookId && id) return id === String(bookId);
    if (!title) return false;
    if (returnedTitle === title) return true;
    return returnedTitle.startsWith(title) && /^[\s_－-]*[0-9]+$/u.test(returnedTitle.slice(title.length));
  });
  if (!matches.length) {
    const returned = contracts.map(contract => contract?.书名 ?? contract?.bookName).filter(Boolean).join('、');
    return rejected(returned ? `书籍身份待核对：L8《${book}》，L1《${returned}》` : 'L1 缺少可核验的书籍身份');
  }
  if (matches.length !== 1) return rejected(platform === 'dz' ? '点众返回多个槽位，无法唯一选择，请核对' : 'L1 返回多条匹配契约，请核对');
  const [contract] = matches;
  const fields = l4ContractFields(contract, platform);
  if (!fields.page || !fields.nc || !Object.hasOwn(contract, '启动参数')) return rejected('L1 契约缺启动页面、启动参数或命名码');
  const contractBook = String(contract.书名 ?? contract.bookName ?? '').trim();
  return { book: contractBook || book, fields, context: run.accSetContext };
}
