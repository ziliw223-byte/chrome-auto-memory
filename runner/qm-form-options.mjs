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
  throw Error(typeof message === 'function' ? message() : message);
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

function promotionButton() {
  const buttons = [...document.querySelectorAll('.ant-table-tbody tr button, .ant-table-tbody tr a')]
    .filter(el => el.textContent.trim() === '推广' && !el.disabled &&
      el.getAttribute('aria-disabled') !== 'true' && el.getClientRects().length);
  for (const button of buttons) {
    button.scrollIntoView({block:'nearest',inline:'nearest'});
    const rect = (button.querySelector('span') || button).getBoundingClientRect();
    const y = rect.top + rect.height / 2;
    for (const fraction of [0.5, 0.25, 0.75]) {
      const x = rect.left + rect.width * fraction;
      if (!button.contains(document.elementFromPoint(x,y))) continue;
      const row = button.closest('tr'), cells = [...row.cells];
      const columns = [...(row.closest('table')?.tHead?.rows[0]?.cells || [])];
      const index = columns.findIndex(th => /^(?:书籍|作品|图书)ID$/i.test(th.textContent.replace(/\s/g,'')));
      const bookId = (cells[index]?.textContent || row.dataset.rowKey || '').trim();
      return {x,y,bookId:/^\d+$/.test(bookId) ? bookId : '', href:button.closest('a[href]')?.href || ''};
    }
  }
  return null;
}

async function openChapter(book, port, id, scope, library) {
  const targets = async () => (await book.send('Target.getTargets')).targetInfos.filter(t => t.type === 'page');
  const point = await until(() => book.ev('location.origin === '+JSON.stringify(library.origin)+' && ('+promotionButton.toString()+')()'),
    '当前小程序书库没有可点击的推广入口');
  const before = new Map((await targets()).map(t => [t.targetId,t.url]));
  const initial = before.get(id) || library.href;
  const opened = new Set([point.href].filter(Boolean));
  const onOpen = event => {
    const msg = JSON.parse(event.data);
    if (msg.method === 'Page.windowOpen' && msg.params?.url) opened.add(msg.params.url);
  };
  await book.send('Page.enable');
  book.ws.addEventListener('message', onOpen);
  const seenPaths = new Set();
  let changed = false;
  try {
    for (const type of ['mousePressed','mouseReleased']) {
      await book.send('Input.dispatchMouseEvent',{type,x:point.x,y:point.y,button:'left',clickCount:1});
    }
    return await until(async () => {
      const found = [];
      for (const tab of await targets()) {
        const same = tab.targetId === id;
        if ((!same && before.has(tab.targetId)) || (tab.openerId && tab.openerId !== id && !same)) continue;
        let u;
        try { u = new URL(tab.url); } catch { continue; }
        if (!same || u.href !== initial) changed = true;
        if (u.origin !== library.origin) continue;
        const hashRoute = u.hash.startsWith('#/') ? new URL(u.hash.slice(1),u.origin) : null;
        const route = hashRoute || u;
        if (!same || u.href !== initial) {
          const safePath = route.pathname.split('/').filter(Boolean).map(segment =>
            /^(?:backend|book-manage|book-content|link-manage|promotion-link|chapter-detail|index|book|chapters|detail|login)$/.test(segment) ? segment : '…');
          seenPaths.add('/'+safePath.join('/').slice(0,100));
        }
        const param = k => route.searchParams.get(k) ?? u.searchParams.get(k);
        if (['accountId','appId','projectId'].some(k => param(k) !== null && param(k) !== String(scope[k]))) continue;
        const bookId = param('bookId') || param('book_id');
        if (point.bookId && bookId && point.bookId !== bookId) continue;
        const linked = same || tab.openerId === id || opened.has(u.href) || (point.bookId && point.bookId === bookId);
        if (!linked || (same && u.href === initial)) continue;
        found.push(tab);
      }
      if (found.length > 1) throw Error('推广后出现多个匹配页面，无法唯一确认本次书籍的章节页');
      if (!found.length) return null;
      const target = found[0];
      const tab = await connectSessionPage(port,{targetId:target.targetId,host:library.hostname});
      try {
        const ready = await tab.ev('location.origin === '+JSON.stringify(library.origin)+
          " && [...document.querySelectorAll('.ant-table-tbody tr button,.ant-table-tbody tr a')].some(el=>el.textContent.trim()==='生成推广链接' && el.getClientRects().length)");
        return ready ? {...target, createdByClick:opened.has(target.url)} : null;
      } finally {tab.close();}
    }, () => changed ? '已看到页面变化，但未能确认本次书籍的章节页（'+([...seenPaths].join('、') || '未出现七猫业务路径')+'）' : '点击推广后未观察到新页面或原页跳转');
  } finally { book.ws.removeEventListener('message',onOpen); }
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

export async function readQmFormOptions(port, scope, anchor, verifiedTarget = anchor) {
  if (!anchor || !verifiedTarget || String(scope.accountId) !== verifiedTarget || !scope.appId || !scope.projectId) throw Error('七猫当前账号或小程序范围不符，请重新验证');
  const url = new URL('/backend/book-manage/book-content/index', QM_IDENTITY_ORIGIN);
  for (const key of ['appId','projectId','accountId']) url.searchParams.set(key, scope[key]);
  const control = 'http://127.0.0.1:' + port + '/json/';
  const created = await fetch(control + 'new?' + encodeURIComponent(url.href), {method:'PUT',signal:AbortSignal.timeout(5000)});
  if (!created.ok) throw Error('七猫候选页未能打开');
  const {id} = await created.json(), owned = new Set([id]);
  let book, detail;
  try {
    book = await connectSessionPage(port,{targetId:id});
    const atBook = expr => book.ev('location.origin === '+JSON.stringify(url.origin)+' && ('+expr+')');
    await until(() => atBook(clickNamed('.ant-tabs-tab-btn','全部书库')), '七猫未显示全部书库');
    const target = await openChapter(book, port, id, scope, url);
    if (target.openerId === id || target.createdByClick) owned.add(target.targetId);
    detail = await connectSessionPage(port,{targetId:target.targetId,host:url.hostname});
    const atDetail = expr => detail.ev('location.origin === '+JSON.stringify(url.origin)+' && ('+expr+')');
    const nativeLists = observeFormLists(detail);
    await detail.send('Network.enable');
    const tree = await detail.send('Page.getFrameTree');
    await detail.send('Page.reload',{});
    await until(async () => {
      const current = await detail.send('Page.getFrameTree');
      return current.frameTree.frame.loaderId !== tree.frameTree.frame.loaderId && new URL(current.frameTree.frame.url).origin === url.origin;
    }, '七猫章节页未完成刷新');
    await until(() => atDetail(clickNamed('.ant-table-tbody tr button, .ant-table-tbody tr a','生成推广链接')), '七猫未显示推广表单入口');
    const lists = await until(() => (nativeLists.callback && nativeLists.recharge) ? nativeLists : atDetail('('+formOptions.toString()+')()'), '七猫表单没有提供可核对的回传或充值候选');
    return {...lists,miniapp:[]};
  } finally {
    detail?.close(); book?.close();
    for (const target of owned) await fetch(control+'close/'+encodeURIComponent(target),{signal:AbortSignal.timeout(3000)}).catch(()=>{});
  }
}
