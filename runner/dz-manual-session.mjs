// The customer assigns two independent browser profiles to the two Dianzhong roles.
import { readDzOwner } from './dz-owner.mjs';
import { readDzBindings } from './dz-authswitch.mjs';

export const dzLoginUrl = 'https://admin.wqxsw.com/admin/index/login';
export const dzHost = new URL(dzLoginUrl).hostname;

// Remember the submitted login name in this tab only; the password stays in the native form.
export const dzLoginObserver = '(' + function () {
  if (location.origin !== 'https://admin.wqxsw.com' || !/login/i.test(location.pathname)) return;
  function remember() {
    const field = document.querySelector('input[name=username]');
    if (field) sessionStorage.setItem('workbench.dz.login', field.value.trim());
  }
  for (const event of ['submit', 'click', 'change', 'keydown']) document.addEventListener(event, remember, true);
}.toString() + ')()';

export async function inspectDzSlot(page, { user, anchor, otherAnchor }) {
  const state = await page.ev("({origin:location.origin,path:location.pathname,user:sessionStorage.getItem('workbench.dz.login')})");
  if (state?.origin !== new URL(dzLoginUrl).origin || /login/i.test(state.path)) throw Error('请先在点众窗口完成登录');
  const { adminId } = await readDzOwner(page.ev);
  if (adminId === otherAnchor) throw Error('两个槽登录了同一个点众账号，请在本槽窗口切换账号');
  if (anchor && anchor !== adminId) throw Error('实际点众身份与本槽已确认的账号不一致，请切换账号');
  if ((!anchor || state.user) && state.user !== user) throw Error('请在本槽点众登录页使用已配置的账号登录');
  let binding;
  try { binding = (await readDzBindings(page.ev)).find(row => row.账号 === user); }
  catch { /* The native admin identity is verified independently of the optional binding lookup. */ }
  return { identity: adminId, account: user, nick: binding?.昵称 || '', miniapp: binding?.小程序 || '' };
}
