(() => {
  const dialog=document.createElement('dialog');
  dialog.setAttribute('aria-labelledby','license-heading');
  dialog.style.cssText='width:min(24rem,86vw);padding:1.5rem;border:1px solid #9caeae;border-radius:12px;color:#173337;background:#fff';
  dialog.innerHTML='<h2 id="license-heading">工作台授权</h2><p role="status"></p><form><label>系统正在升级，如要使用请输入管理员密码：<input type="password" autocomplete="off" maxlength="32" required></label> <button>解锁</button></form><p><button type="button" data-retry>重试联网</button></p><small>如需退出，请再次双击工作台并选择退出。</small>';
  document.body.append(dialog);
  const form=dialog.querySelector('form'),input=form.querySelector('input'),message=dialog.querySelector('[role=status]');
  dialog.addEventListener('cancel',e=>e.preventDefault());
  const format=t=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',dateStyle:'medium',timeStyle:'medium',hour12:false}).format(t);
  const messages={early:'尚未到开放时间',ended:'本轮 364 天授权已结束，请联系管理员。',offline:'无法联网获取授权时间，请检查网络后重试。'};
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
    const text=data.state==='password' ? '第 '+data.period+' / 52 期，有效至北京时间 '+format(data.until) : messages[data.state]||'请重试授权验证';
    message.textContent=data.error || (data.state==='early'?text+'，北京时间 '+format(data.until):text);
  }
  form.addEventListener('submit',e=>{e.preventDefault();const value=input.value.trim();input.value='';check('unlock',value);});
  dialog.querySelector('[data-retry]').onclick=()=>check('retry');
  check();
  setInterval(()=>check(),5000);
  window.addEventListener('pageshow',()=>check());
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)check();});
})();
