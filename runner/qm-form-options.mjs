// Read the option lists from Qimao's own promotion form. Never submit the form.
import {connectSessionPage} from './browser-session-state.mjs';
import {QM_IDENTITY_ORIGIN} from './qm-identity.mjs';

async function until(read, message) {
  const end = Date.now() + 18000;
  do {
    const result = await read();
    if (result) return result;
    await new Promise(resolve => setTimeout(resolve, 250));
  } while (Date.now() < end);
  throw Error(message);
}

function clickNamed(selector, label) {
  return `(() => {
    const node = [...document.querySelectorAll(${JSON.stringify(selector)})]
      .find(el => el.textContent.trim() === ${JSON.stringify(label)} && el.getClientRects().length);
    if (!node) return false;
    node.click();
    return true;
  })()`;
}

// Ant Design Vue provides option IDs alongside their labels on the form control.
// Reading the bound list also includes entries outside the virtualized viewport.
function formOptions() {
  const modal = [...document.querySelectorAll('.ant-modal')].find(el =>
    el.getClientRects().length && el.querySelector('.ant-modal-title')?.textContent.includes('生成推广链接'));
  function options(id) {
    const input = modal?.querySelector('#' + id);
    for (let vm = input?.__vueParentComponent; vm; vm = vm.parent) {
      const items = vm.props?.options;
      if (!Array.isArray(items)) continue;
      if (!items.length || !items.every(x => x && typeof x.label === 'string' && x.label.trim() &&
        (typeof x.value === 'string' && x.value || Number.isSafeInteger(x.value)))) return null;
      return items.map(x => ({名:x.label, id:String(x.value)}));
    }
    return null;
  }
  const callback = options('form_item_postback_rule_id'), recharge = options('form_item_panel_group_id');
  return callback && recharge ? {callback,recharge} : null;
}

// Production Vue builds may omit component metadata. Use the two option lists
// loaded by this form itself when their public labels/IDs are available.
function observeFormLists(ctx) {
  const lists = {}, pending = new Map();
  const paths = new Map([
    ['/api/charge-configure/panel-group/select-data','recharge'],
    ['/api/postback/rule/select-data','callback']
  ]);
  const listener = async event => {
    try {
      const {method,params} = JSON.parse(event.data);
      if (method === 'Network.responseReceived') {
        const url = new URL(params.response.url), field = paths.get(url.pathname);
        if (url.origin === QM_IDENTITY_ORIGIN && field && params.response.status === 200 &&
            (field !== 'callback' || url.searchParams.get('media_id') === '1')) pending.set(params.requestId, field);
      }
      if (method !== 'Network.loadingFinished' || !pending.has(params.requestId)) return;
      const field = pending.get(params.requestId); pending.delete(params.requestId);
      const packet = await ctx.send('Network.getResponseBody',{requestId:params.requestId});
      const data = JSON.parse(packet.base64Encoded ? Buffer.from(packet.body,'base64').toString() : packet.body);
      const rows = data.data?.data ?? data.data;
      if (Number(data.code) === 200 && Array.isArray(rows) && rows.every(row =>
        typeof row?.label === 'string' && (typeof row.value === 'string' || Number.isSafeInteger(row.value)))) {
        lists[field] = rows.map(row => ({名:row.label,id:String(row.value)}));
      }
    } catch { /* The rendered controls remain available if the response body expired. */ }
  };
  ctx.ws.addEventListener('message',listener);
  return lists;
}

export async function readQmFormOptions(port, scope, anchor) {
  if (!anchor || String(scope.accountId) !== anchor || !scope.appId || !scope.projectId) throw Error('七猫当前账号或小程序范围不符，请重新验证');
  const url = new URL('/backend/book-manage/book-content/index', QM_IDENTITY_ORIGIN);
  for (const key of ['appId','projectId','accountId']) url.searchParams.set(key, scope[key]);
  const control = 'http://127.0.0.1:' + port + '/json/';
  const created = await fetch(control + 'new?' + encodeURIComponent(url.href), {method:'PUT',signal:AbortSignal.timeout(5000)});
  if (!created.ok) throw Error('七猫候选页未能打开');
  const {id} = await created.json(), owned = new Set([id]);
  let book, detail;
  const chapterPage = raw => {
    try {const u = new URL(raw); return u.origin === url.origin && u.pathname.includes('chapter-detail');} catch {return false;}
  };
  try {
    book = await connectSessionPage(port,{targetId:id});
    const atBook = expr => book.ev('location.origin === '+JSON.stringify(url.origin)+' && ('+expr+')');
    await until(() => atBook(clickNamed('.ant-tabs-tab-btn','全部书库')), '七猫未显示全部书库');
    await until(() => atBook(clickNamed('.ant-table-tbody tr button, .ant-table-tbody tr a','推广')), '当前小程序书库没有可用于查看推广选项的书');
    const target = await until(async () => {
      const {targetInfos} = await book.send('Target.getTargets');
      return targetInfos.find(t => t.type === 'page' && (t.openerId === id || t.targetId === id) && chapterPage(t.url));
    }, '七猫未打开章节明细页');
    owned.add(target.targetId);
    detail = await connectSessionPage(port,{targetId:target.targetId,host:url.hostname});
    const atDetail = expr => detail.ev('location.origin === '+JSON.stringify(url.origin)+' && ('+expr+')');
    const nativeLists = observeFormLists(detail);
    await detail.send('Network.enable');
    const tree = await detail.send('Page.getFrameTree');
    await detail.send('Page.reload',{});
    await until(async () => {
      const current = await detail.send('Page.getFrameTree');
      return current.frameTree.frame.loaderId !== tree.frameTree.frame.loaderId && chapterPage(current.frameTree.frame.url);
    }, '七猫章节页未完成刷新');
    await until(() => atDetail(clickNamed('.ant-table-tbody tr button, .ant-table-tbody tr a','生成推广链接')), '七猫未显示推广表单入口');
    const lists = await until(() => (nativeLists.callback && nativeLists.recharge) ? nativeLists : atDetail('('+formOptions.toString()+')()'), '七猫表单没有提供可核对的回传或充值候选');
    return {...lists,miniapp:[]};
  } finally {
    detail?.close(); book?.close();
    for (const target of owned) await fetch(control+'close/'+encodeURIComponent(target),{signal:AbortSignal.timeout(3000)}).catch(()=>{});
  }
}
