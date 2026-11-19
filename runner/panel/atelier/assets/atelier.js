(() => {
 const reduced=matchMedia('(prefers-reduced-motion: reduce)');
 const localPreview=location.port==='19341';
 if(localPreview){document.querySelectorAll('a[href*="l1params.html"]').forEach(a=>a.href='connection.html');const stat=document.getElementById('comboStat');if(stat){const display=()=>{if(stat.textContent.includes('offline-preview'))stat.textContent='连接执行机后显示余量'};new MutationObserver(display).observe(stat,{childList:true,characterData:true,subtree:true});display()}}
 const dialog=document.querySelector('.story-dialog');
 document.querySelectorAll('[data-preview-label]').forEach(el=>{el.hidden=location.port!=='19341'});
 let keyboard=false;document.addEventListener('keydown',()=>{keyboard=true},{capture:true});document.addEventListener('pointerdown',()=>{keyboard=false},{capture:true});
 document.querySelectorAll('[data-open-story]').forEach(el=>el.addEventListener('click',()=>{const frame=dialog.querySelector('iframe');if(frame.getAttribute('src')==='about:blank')frame.src='story/index.html?embed=1';dialog.showModal()}));
 document.querySelector('[data-close-story]')?.addEventListener('click',()=>dialog.close());
 dialog?.addEventListener('click',e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close()}});
 dialog?.addEventListener('close',()=>{const frame=dialog.querySelector('iframe');frame.src='about:blank'});
 document.querySelectorAll('[data-focus-draft]').forEach(el=>el.addEventListener('click',()=>{document.querySelector('#books').focus();document.querySelector('#books').scrollIntoView({block:'center',behavior:reduced.matches?'instant':'smooth'})}));
 for(const id of ['qrows','strows','draftPrev']){
  const container=document.getElementById(id);if(!container)continue;
  const items=()=>[...container.children].filter(el=>!el.querySelector('.q-empty')&&!el.matches('.det'));
  let previous=items().length;
  new MutationObserver(()=>{const rows=items(),added=rows.length-previous;previous=rows.length;if(added<=0||reduced.matches||keyboard)return;for(const row of rows.slice(-added)){row.classList.add('motion-arrival');row.addEventListener('animationend',()=>row.classList.remove('motion-arrival'),{once:true})}}).observe(container,{childList:true});
 }
 const updateFlow=()=>{const q=Number(document.getElementById('qCount')?.textContent||0),store=Number(document.getElementById('storeCount')?.textContent||0);const i=store?2:q?1:0;document.querySelectorAll('.workflow-step').forEach((step,n)=>{step.classList.toggle('current',n===i);if(n===i)step.setAttribute('aria-current','step');else step.removeAttribute('aria-current')})};
 for(const id of ['qCount','storeCount']){const el=document.getElementById(id);if(el)new MutationObserver(updateFlow).observe(el,{childList:true,characterData:true,subtree:true})}updateFlow();
})();
