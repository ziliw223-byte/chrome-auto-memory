// 宜阅平台「生成推广链接」一体化脚本（内容管理页 /content/list）
// 用法：替换下方 PARAMS 后整段作为 evaluate_script 的 function 执行
// 每步校验，失败立即返回 FAIL@步骤号；stopBeforeConfirm=true 时填完表单即停，不点确定
// 2026-09-27 实测通过（媒体=头条/按-章节付费/金额4）
async () => {
  const PARAMS = {
    rowMatch: '捉奸捉到白月光_20260921', // 目标行书名（模糊匹配）
    media: '头条',                        // 媒体：头条 / adq
    payType: '按-章节付费',               // 按-字数付费 / 按-章节付费
    amount: '4',                          // 每章付费金额（字数付费时字段可能不同）
    remark: '',                           // 备注，可空
    stopBeforeConfirm: true               // true=填完即停；false=直接点确定
  };
  const log = [];
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const fire = el => { for (const t of ['pointerdown','mousedown','pointerup','mouseup','click']) el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window })); };
  const getDlg = () => [...document.querySelectorAll('.el-overlay-dialog')].find(d => d.innerText.includes('推广链接备注'));

  const row = [...document.querySelectorAll('.el-table__body-wrapper tbody tr')]
    .find(tr => tr.innerText.includes(PARAMS.rowMatch));
  if (!row) return 'FAIL@0: 找不到行 ' + PARAMS.rowMatch + '（检查搜索条件）';
  log.push('0.行确认');

  const btn = [...row.querySelectorAll('button, a, span')].find(el => el.textContent.trim() === '生成推广链接');
  if (!btn) return 'FAIL@1: 找不到生成推广链接按钮';
  fire(btn.closest('button') || btn);
  await sleep(1200);
  let dlg = getDlg();
  if (!dlg) return 'FAIL@1: 弹窗未出现（注意需完整鼠标事件序列）';
  log.push('1.弹窗打开');

  const select = dlg.querySelector('.el-select');
  if (!select) return 'FAIL@2: 无媒体下拉';
  fire(select.querySelector('.el-select__wrapper') || select);
  await sleep(700);
  const opt = [...document.querySelectorAll('.el-select-dropdown__item, [role="option"]')].filter(o => o.offsetParent !== null).find(o => o.textContent.trim() === PARAMS.media);
  if (!opt) return 'FAIL@2: 下拉无选项 ' + PARAMS.media;
  opt.click();
  await sleep(600);
  dlg = getDlg();
  if (!dlg || !dlg.innerText.includes(PARAMS.media)) return 'FAIL@2: 媒体未选中';
  log.push('2.媒体=' + PARAMS.media);

  const payType = [...dlg.querySelectorAll('label, .el-radio, .el-radio-button, span')].find(el => el.textContent && el.textContent.trim() === PARAMS.payType);
  if (!payType) return 'FAIL@3: 无付费类型 ' + PARAMS.payType;
  (payType.closest('label') || payType).click();
  await sleep(600);
  dlg = getDlg();
  log.push('3.付费类型=' + PARAMS.payType);

  if (PARAMS.payType.includes('章节')) {
    // ⚠️ 必须按 .el-form-item 的 label 精确定位！用内层文本匹配 div 会抓到最外层容器，
    // 其第一个 input 是媒体的 .el-select__input（过滤输入框），误填会污染下拉（空面板+不收起）
    const item = [...dlg.querySelectorAll('.el-form-item')].find(x => (x.querySelector('.el-form-item__label') || {}).textContent?.includes('每章付费金额'));
    const input = item ? (item.querySelector('.el-input__inner') || item.querySelector('input')) : null;
    if (!input) return 'FAIL@4: 无金额输入框';
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, PARAMS.amount);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(300);
    if (input.value !== PARAMS.amount) return 'FAIL@4: 金额填入异常=' + input.value;
    log.push('4.金额=' + PARAMS.amount);
  }

  if (PARAMS.remark) {
    const rm = [...dlg.querySelectorAll('textarea, input')].find(i => (i.placeholder || '').includes('备注')) || dlg.querySelector('textarea');
    if (rm) {
      const proto = rm.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(rm, PARAMS.remark);
      rm.dispatchEvent(new Event('input', { bubbles: true }));
      log.push('5.备注已填');
    }
  }

  if (PARAMS.stopBeforeConfirm) return JSON.stringify({ success: true, stopped: '未点确定', log, 弹窗: dlg.innerText.replace(/\n+/g, ' | ').slice(0, 200) });

  const ok = [...dlg.querySelectorAll('button')].find(b => b.textContent.replace(/\s/g, '') === '确定');
  if (!ok) return 'FAIL@6: 找不到确定按钮';
  ok.click();
  await sleep(1500);
  const msg = [...document.querySelectorAll('.el-message, .el-notification')].map(m => m.innerText.trim()).join(';');
  return JSON.stringify({ success: true, log, 提交反馈: msg || '（无提示，需人工/脚本确认结果）' });
}
