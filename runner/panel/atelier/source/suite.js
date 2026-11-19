/* Presentation only: no business requests, account state, or persistent storage. */
(() => {
 const body=document.body, app=document.querySelector('.suite-app'), nav=document.querySelector('.suite-nav');
 const toggle=document.querySelector('[data-suite-menu]'), shade=document.querySelector('.suite-nav-shade');
 const narrow=matchMedia('(max-width:767px)'), reduced=matchMedia('(prefers-reduced-motion:reduce)');
 const closeNav=(restore=true)=>{body.classList.remove('suite-nav-open');app.removeAttribute('inert');app.removeAttribute('aria-hidden');toggle?.setAttribute('aria-expanded','false');shade.hidden=true;nav.toggleAttribute('inert',narrow.matches);if(narrow.matches)nav.setAttribute('aria-hidden','true');else nav.removeAttribute('aria-hidden');if(restore)toggle?.focus()};
 const openNav=()=>{body.classList.add('suite-nav-open');nav.removeAttribute('inert');nav.removeAttribute('aria-hidden');app.setAttribute('inert','');app.setAttribute('aria-hidden','true');shade.hidden=false;toggle.setAttribute('aria-expanded','true');nav.getBoundingClientRect();(nav.querySelector('[aria-current=page]')||nav.querySelector('a')).focus()};
 toggle?.addEventListener('click',()=>body.classList.contains('suite-nav-open')?closeNav():openNav());
 shade.addEventListener('click',()=>closeNav());
 narrow.addEventListener('change',()=>closeNav(false));closeNav(false);
 document.addEventListener('keydown',e=>{body.dataset.keyboard='';if(!body.classList.contains('suite-nav-open'))return;if(e.key==='Escape'){e.preventDefault();closeNav()}if(e.key==='Tab'){const els=[...nav.querySelectorAll('a,button,summary')].filter(x=>x.getClientRects().length);const first=els[0],last=els.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}}},{capture:true});
 document.addEventListener('pointerdown',()=>delete body.dataset.keyboard,{capture:true});
 const originalHeader=app.querySelector('header'), status=originalHeader?.querySelector('.nav-status');
 if(status){status.querySelectorAll('a.nav-link').forEach(a=>a.hidden=true);app.querySelector('.suite-top-actions').prepend(status);originalHeader.hidden=true}
 const dialog=document.querySelector('.suite-dialog');
 document.querySelectorAll('[data-suite-help]').forEach(x=>x.addEventListener('click',()=>dialog.showModal()));
 dialog.querySelector('[data-suite-close]').addEventListener('click',()=>dialog.close());
 dialog.addEventListener('click',e=>{if(e.target!==dialog)return;const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close()});
 // Standalone watch service exposes only its own HTML. Other tools live on panel's port.
 if(body.classList.contains('page-cust-watch')&&location.port!=='19342'){
  document.querySelectorAll('.suite-nav a[href],.suite-top a[href],.suite-mobile a[href]').forEach(a=>{const href=a.getAttribute('href');if(href!=='cust-watch.html'&&!/^https?:/.test(href)&&/\.html(?:[?#]|$)/.test(href)){a.title='在机器1工作台打开';a.href=`http://100.124.192.63:19223/${href}`}});
 }
 // Customer watch belongs to the separate Mac service; shared pages expose no watch entry.
 if(location.port==='19342'){
  const notice=document.createElement('div');notice.className='suite-offline-notice';notice.textContent='隔离设计预览 · 未连接执行服务，真实任务写入已停用。';app.querySelector('.suite-heading').after(notice);
  for(const [id,text] of [['built-at','隔离预览 · 未连接看板服务'],['comboStat','连接执行机后显示余量'],['fileState','未连接参数服务']]){
   const el=document.getElementById(id);if(!el)continue;const update=()=>{if(/offline-preview|TypeError|读取失败|看板服务未运行/.test(el.textContent))el.textContent=text};new MutationObserver(update).observe(el,{childList:true,characterData:true,subtree:true});update();
  }
 }
 // Account workspace: present the existing editor without duplicating business logic.
 const accountView=body.classList.contains('page-jz1')&&new URLSearchParams(location.search).get('view')==='accounts';
 const accountIcon='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3"/><path d="M3 20v-3a6 6 0 0 1 12 0v3M16 4a3 3 0 0 1 0 6M18 14a5 5 0 0 1 3 4v2"/></svg>';
 if(body.classList.contains('page-jz1')||body.classList.contains('page-l1params')){
  if(!accountView){const quick=document.createElement('div');quick.className='suite-account-shortcut';quick.innerHTML='<a href="jz1.html?view=accounts">'+accountIcon+'投放账户 →</a><span>管理常规 / NB 账户档、平台配置与账户池</span>';app.querySelector('.suite-heading').after(quick)}
 }
 const manager=document.getElementById('accMgr');
 if(manager){
  manager.querySelector('summary').textContent='账户档与平台设置';
  manager.querySelector('.legend>.bar>.hint').textContent='常规与 NB 分开建档。先核对平台模板、小程序与回传充值，再填写账户池。各平台登录信息可选；填写完整后用于掉登重登。';
  document.getElementById('btnSetNew').textContent='新建账户档';
  const fields=document.querySelector('#accSetForm>.bar');
  if(fields&&!fields.classList.contains('suite-account-fields')){
   const nodes=[...fields.childNodes];let controls;fields.classList.add('suite-account-fields');
   nodes.forEach(node=>{
    if(node.nodeType===1&&node.classList.contains('acc-lab')){
     const field=document.createElement('div');field.className='suite-account-field';controls=document.createElement('div');controls.className='suite-field-controls';fields.append(field);field.append(node,controls);
    }else if(controls)controls.append(node);
   });
   fields.querySelectorAll('.suite-account-field').forEach((field,i)=>{const label=field.querySelector('.acc-lab');label.id='suite-account-label-'+i;field.querySelectorAll('input:not([type=radio]),select').forEach(input=>input.setAttribute('aria-labelledby',label.id))});
  }
  const labelDynamicFields=()=>{
   document.querySelectorAll('#afClTpls input[data-cltpl]').forEach(input=>input.setAttribute('aria-label',input.dataset.cltpl+'创量策略模板'));
   document.querySelectorAll('#afPlats input[data-cred]').forEach(input=>input.setAttribute('aria-label',input.dataset.cred+(input.dataset.k==='password'?'登录密码':'登录账号')));
   document.querySelector('#afPlats input[data-acct]')?.setAttribute('aria-label','点众登录账号');
   document.querySelectorAll('#afPlats select[data-mp]').forEach(input=>input.setAttribute('aria-label',input.dataset.mp+'小程序'));
   document.querySelectorAll('#afPlats .af-row').forEach(row=>{const name=row.querySelector('.k')?.textContent;const platform=row.closest('.af-plat')?.querySelector('.af-h')?.firstChild?.textContent?.trim();if(name&&platform)row.querySelectorAll('select:not([aria-label])').forEach(input=>input.setAttribute('aria-label',platform+' '+name))});
  };labelDynamicFields();
  for(const id of ['afClTpls','afPlats']){const el=document.getElementById(id);if(el)new MutationObserver(labelDynamicFields).observe(el,{childList:true,subtree:true})}
 }
 if(accountView&&manager){
  body.classList.add('suite-account-view');document.title='投放账户 / 一分传媒';
  app.querySelector('.suite-heading h1').textContent='投放账户';app.querySelector('.suite-heading p').textContent='配置常规与 NB 账户档，管理平台参数、登录信息和投放账户池。';app.querySelector('.suite-heading em').textContent='Ready for the next campaign';
  app.querySelector('.suite-top>span').innerHTML='工作台 / <strong>投放账户</strong>';
  nav.querySelectorAll('[aria-current]').forEach(a=>a.removeAttribute('aria-current'));nav.querySelector('[data-suite-account-link]')?.setAttribute('aria-current','page');
  const hub=document.createElement('section');hub.className='suite-account-hub';hub.setAttribute('aria-label','投放账户工作区');
  hub.innerHTML='<dl class="suite-account-capabilities"><div><dt>常规与 NB 账户档</dt><dd>分别维护面板、模板和商品库，投放时使用对应账户档。</dd></div><div><dt>平台配置与登录</dt><dd>选择小程序与回传充值配置，按需测试各平台登录。</dd></div><div><dt>投放账户池</dt><dd>常规使用整池；NB 可选择逐账户轮换或池内循环复用。</dd></div></dl><div class="suite-account-state" role="status" aria-live="polite">正在确认本机服务账号…</div><div class="suite-account-host"></div><div class="suite-account-notes"><h2>配置顺序</h2><ol><li>新建或编辑账户档，选择常规或 NB，并核对面板与商品库。</li><li>核对各平台模板、小程序与回传充值；填写登录信息后可按需测试登录。</li><li>整理投放账户池，NB 档选择轮换或复用；保存前沿用原有探针校验。</li></ol></div>';
  (app.querySelector('.suite-offline-notice')||app.querySelector('.suite-heading')).after(hub);hub.querySelector('.suite-account-host').append(manager);manager.open=true;
  const helpTitle=dialog.querySelector('h2');helpTitle.textContent='投放账户 · 操作指引';dialog.querySelector('.suite-dialog-body').innerHTML='<p>此工作区使用本机账号的账户档编辑器。新建、编辑、平台探针、登录测试、池设置和保存校验均沿用现有功能。</p><p>配置完成后，可从侧栏返回书单出参，选择对应账户档。</p>';
  app.querySelector('[data-suite-help]').setAttribute('aria-label','查看投放账户操作指引');
  const status=hub.querySelector('.suite-account-state'),previewMode=location.port==='19342';
  const syncAccountView=()=>{
   const known=typeof ACCS_KNOWN!=='undefined'&&ACCS_KNOWN;
   const account=document.querySelector('input[name=acc]:checked')?.value;
   const served=known&&L4_ACCS.includes(account);   // 2026-11-19 作者令：C 账号与 A/客户机同权（原 ['A','B'] 白名单删除，C 不再被判未服务）
   if(previewMode){if(manager.hidden)manager.hidden=false;status.textContent='隔离设计预览 · 账户数据未连接，保存、探针和登录测试不执行。';document.getElementById('accSetList').textContent='账户档列表将在连接执行机后显示。';return}
   if(manager.hidden===served)manager.hidden=!served;
   const text=served?'本机服务账号 '+account+' · 修改与保存沿用原有校验':known?'当前账号未接入账户档管理，请核对本机服务账号。':'正在确认本机服务账号；若长时间未显示，请检查执行机连接。';
   if(status.textContent!==text)status.textContent=text;
  };syncAccountView();
  new MutationObserver(syncAccountView).observe(document.getElementById('accWrap'),{childList:true,subtree:true});
  new MutationObserver(syncAccountView).observe(manager,{attributes:true,attributeFilter:['hidden']});
  document.addEventListener('change',e=>{if(e.target.matches('input[name=acc],input[name=chain]'))syncAccountView()});
 }

 // Tables keep their columns at narrow widths; the work area itself stays on screen.
 const tableSetup=()=>document.querySelectorAll('.suite-app table').forEach(table=>{
  if(table.closest('.suite-table-scroll,.tblwrap,.tbl-wrap,.tblbox,.table-scroll')||table.dataset.suiteFit)return;
  table.dataset.suiteFit='';const wrap=document.createElement('div');wrap.className='suite-table-scroll';wrap.tabIndex=0;wrap.setAttribute('role','region');wrap.setAttribute('aria-label',`${table.getAttribute('aria-label')||'数据表格'}，可横向滚动`);table.before(wrap);wrap.append(table);
 });tableSetup();
 const containers=[...document.querySelectorAll('#qrows,#strows,#draftPrev')];
 for(const el of containers){let count=el.children.length;new MutationObserver(()=>{const rows=[...el.children],added=rows.length-count;count=rows.length;if(added<=0||reduced.matches||body.hasAttribute('data-keyboard'))return;for(const row of rows.slice(-added)){if(row.querySelector('.q-empty'))continue;row.classList.add('suite-new-row');row.addEventListener('animationend',()=>row.classList.remove('suite-new-row'),{once:true})}}).observe(el,{childList:true})}
 // Hidden legacy background media must not keep downloading during daily work.
 document.querySelectorAll('.sky video').forEach(v=>{v.pause();v.removeAttribute('src');v.querySelectorAll('source').forEach(s=>s.removeAttribute('src'));v.load()});
})();
