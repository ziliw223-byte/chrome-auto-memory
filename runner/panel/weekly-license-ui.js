(() => {
  const dialog=document.createElement('dialog');
  dialog.setAttribute('aria-labelledby','license-heading');
  dialog.style.cssText='width:min(24rem,86vw);padding:1.5rem;border:1px solid #9caeae;border-radius:12px;color:#173337;background:#fff';
  dialog.innerHTML='<h2 id="license-heading">工作台授权</h2><p role="status"></p><form><label>系统正在升级，如要使用请输入管理员密码：<input type="password" autocomplete="off" maxlength="32" required></label> <button>解锁</button></form><p><button type="button" data-retry>重试联网</button></p><button type="button" data-desktop-exit>退出工作台</button>';
  document.body.append(dialog);
  const form=dialog.querySelector('form'),input=form.querySelector('input'),message=dialog.querySelector('[role=status]');
  dialog.addEventListener('cancel',e=>e.preventDefault());
  const format=t=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'medium',timeStyle:'medium',hour12:false}).format(t);
  const messages={early:'尚未到开放时间',ended:'本轮年度授权已结束，请联系管理员。',offline:'无法联网获取授权时间，请检查网络后重试。'};
  let current=0;
  async function check(action='status',password) {
    const seq=++current;
    let data;
    try {
      const r=await fetch('/api/license/'+action,action==='status'?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password})});
      data=await r.json();
    } catch {data={state:'offline'};}
    if(seq!==current)return;
    if(data.state==='open') {
      dialog.close();
      if(document.body.hasAttribute('data-license-locked')) location.reload();
      return;
    }
    if(!dialog.open) {
      const pause=document.getElementById('btnPause');
      if(pause && !pause.disabled && !pause.textContent.includes('继续')) pause.click();
      dialog.showModal();
    }
    form.hidden=data.state!=='password';
    const text=data.state==='password' ? '' : messages[data.state]||'请重试授权验证';
    message.textContent=data.error || (data.state==='early'?text+'，北京时间 '+format(data.until):text);
    message.hidden=!message.textContent;
  }
  form.addEventListener('submit',e=>{e.preventDefault();const value=input.value.trim();input.value='';check('unlock',value);});
  dialog.querySelector('[data-retry]').onclick=()=>check('retry');
  const buttons = [dialog.querySelector('[data-desktop-exit]')];
  const help = document.querySelector('[data-suite-help]');
  if (!document.body.hasAttribute('data-license-locked') && window === window.top) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '退出工作台';
    button.style.cssText = 'white-space:nowrap;padding:0.4rem 0.7rem;border:1px solid #c6cdbf;border-radius:6px;background:#fff;color:#284d39;cursor:pointer';
    if (help) help.after(button);
    else document.body.prepend(button);
    buttons.push(button);
  }
  const confirmation = document.createElement('dialog');
  confirmation.setAttribute('aria-labelledby','exit-title');
  confirmation.innerHTML = '<form method="dialog"><h2 id="exit-title">退出工作台？</h2><p>当前有任务正在运行，退出会中断任务。</p><button value="stay" autofocus>继续使用</button> <button value="exit">确认退出</button></form>';
  document.body.append(confirmation);
  async function exitDesktop(confirmed) {
    buttons.forEach(b => { b.disabled = true; });
    try {
      const pause = document.getElementById('btnPause');
      const response = await fetch('/api/desktop-exit', {
        method:'POST', headers:{'Content-Type':'application/json','X-Workbench-Action':'exit'},
        body:JSON.stringify({confirmed,pageBusy:Boolean(pause && !pause.hidden)})
      });
      const result = await response.json();
      if (response.status === 409 && result.busy) {
        confirmation.returnValue = 'stay';
        confirmation.showModal();
        confirmation.querySelector('[value="stay"]').focus();
        return;
      }
      if (!response.ok || !result.ok) throw Error(result.error || '退出失败');
      const page = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>工作台已退出</title><main style="max-width:36rem;margin:15vh auto;padding:1rem;font:18px system-ui;color:#284d39"><h1>工作台已退出</h1><p>可以关闭此页。</p></main></html>';
      location.replace(URL.createObjectURL(new Blob([page],{type:'text/html;charset=utf-8'})));
    } catch (error) {
      window.alert('未能确认退出工作台：' + error.message);
    } finally {
      buttons.forEach(b => { b.disabled = false; });
    }
  }
  confirmation.addEventListener('close', () => {
    if (confirmation.returnValue === 'exit') exitDesktop(true);
  });
  buttons.forEach(b => b.addEventListener('click', () => exitDesktop(false)));
  check();
  setInterval(()=>check(),5000);
  window.addEventListener('pageshow',()=>check());
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)check();});
})();
