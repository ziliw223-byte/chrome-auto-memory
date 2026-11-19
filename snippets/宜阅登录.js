// 宜阅平台一步登录脚本（供 evaluate_script 使用，执行时替换 <用户名>/<密码>）
// 前提：当前页面是 /login。原理：原生 setter + input 事件适配 Vue 双向绑定，一次调用完成填表+点击。
// 2026-09-27 实测通过：提交后自动跳转 /data。
() => {
  const setVal = (el, v) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const u = document.querySelector('input[placeholder="用户名"]');
  const p = document.querySelector('input[placeholder="密码"]');
  if (!u || !p) return 'inputs not found';
  setVal(u, '<用户名>');
  setVal(p, '<密码>');
  const btn = [...document.querySelectorAll('button')].find(b => b.textContent.replace(/\s/g, '').includes('登录'));
  if (!btn) return 'button not found';
  btn.click();
  return 'submitted';
}
