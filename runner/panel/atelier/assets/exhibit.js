(() => {
 const buttons=[...document.querySelectorAll('[data-page]')];
 const picker=document.getElementById('pagePicker'),frame=document.getElementById('pageFrame'),open=document.getElementById('openPage');
 const title=document.getElementById('pageTitle'),desc=document.getElementById('pageDescription'),windowTitle=document.getElementById('windowTitle');
 const groups=new Map();
 for(const button of buttons){const group=button.closest('[data-group]').dataset.group;if(!groups.has(group)){const element=document.createElement('optgroup');element.label=group;picker.append(element);groups.set(group,element)}const option=document.createElement('option');option.value=button.dataset.page;option.textContent=button.dataset.title;groups.get(group).append(option)}
 const showPage=(id,remember=true)=>{
  const button=buttons.find(x=>x.dataset.page===id)||buttons[0];buttons.forEach(x=>x.setAttribute('aria-pressed',String(x===button)));picker.value=button.dataset.page;
  title.textContent=button.dataset.title;desc.textContent=button.dataset.description;windowTitle.textContent=button.dataset.title+' / 一分传媒';open.href='../'+button.dataset.route;frame.title=button.dataset.title+'只读界面展示';frame.src=button.dataset.preview||'../'+button.dataset.route;
  const details=button.closest('details');if(details)details.open=true;
  if(remember){const url=new URL(location.href);url.searchParams.set('page',button.dataset.page);history.replaceState(null,'',url)}
 };
 buttons.forEach(button=>button.addEventListener('click',()=>showPage(button.dataset.page)));picker.addEventListener('change',()=>showPage(picker.value));
 document.querySelectorAll('[data-show-page]').forEach(button=>button.addEventListener('click',()=>{showPage(button.dataset.showPage);document.getElementById('catalog').scrollIntoView({block:'start'})}));
 for(const button of document.querySelectorAll('[data-device]'))button.addEventListener('click',()=>{document.getElementById('previewMat').toggleAttribute('data-phone',button.dataset.device==='phone');document.querySelectorAll('[data-device]').forEach(x=>x.setAttribute('aria-pressed',String(x===button)))});
 const sections=[...document.querySelectorAll('.motion details')],reduced=matchMedia('(prefers-reduced-motion:reduce)'),promotion=new URLSearchParams(location.search).get('showcase')==='1';
 const srcFor=iframe=>{const url=new URL(iframe.dataset.src||iframe.getAttribute('src'),location.href);url.searchParams.set('autoplay',promotion?'0':'1');return url.href};
 for(const details of sections){
  const demo=details.querySelector('iframe');if(!demo)continue;
  if(demo.dataset.src){demo.src=srcFor(demo);delete demo.dataset.src}
  details.open=true;
  details.addEventListener('toggle',()=>{if(details.open){if(demo.dataset.src){demo.src=demo.dataset.src;delete demo.dataset.src}}else if(demo.getAttribute('src')!=='about:blank'){demo.dataset.src=demo.src;demo.src='about:blank'}});
 }
 showPage(new URLSearchParams(location.search).get('page')||'home',false);
 if(!promotion||sections.length<3)return;
 document.body.classList.add('showcase-promotion');
 const bar=document.createElement('div');bar.className='showcase-tour-bar';bar.innerHTML='<span role="status" aria-live="polite">产品导览 · 先看四段操作视频</span><button type="button">暂停导览</button>';
 document.querySelector('main').prepend(bar);const label=bar.querySelector('span'),toggle=bar.querySelector('button');let active=!reduced.matches,step=0,timer,started=false;
 const names=['操作视频','书单到策略','分层动画'];
 const tell=(type)=>sections.forEach(section=>section.querySelector('iframe')?.contentWindow?.postMessage({type},location.origin));
 const go=(index)=>{
  clearTimeout(timer);
  if(!active||index>=sections.length){if(index>=sections.length){active=false;label.textContent='产品导览已完成，可继续浏览全部展版';toggle.textContent='重播导览'}return}
  step=index;started=true;sections.forEach((section,i)=>{if(i!==index)section.querySelector('iframe')?.contentWindow?.postMessage({type:'yf-showcase-pause'},location.origin)});label.textContent='产品导览 · '+names[index];sections[index].open=true;sections[index].scrollIntoView({block:'start',behavior:'instant'});
  const iframe=sections[index].querySelector('iframe');iframe.contentWindow?.postMessage({type:'yf-showcase-play'},location.origin);
  timer=setTimeout(()=>go(index+1),[62000,19000,14000][index]);
 };
 sections.forEach((section,index)=>section.querySelector('iframe').addEventListener('load',()=>{if(started&&active&&index===step){section.scrollIntoView({block:'start',behavior:'instant'});section.querySelector('iframe').contentWindow?.postMessage({type:'yf-showcase-play'},location.origin)}}));
 const pause=()=>{if(!active)return;active=false;clearTimeout(timer);tell('yf-showcase-pause');label.textContent='导览已暂停，可自由浏览展版';toggle.textContent='继续导览'};
 toggle.addEventListener('click',()=>{if(active)pause();else{active=true;toggle.textContent='暂停导览';go(step)}});
 window.addEventListener('message',event=>{
  if(event.origin!==location.origin||!event.data||!active)return;
  const sender=sections.findIndex(section=>section.querySelector('iframe')?.contentWindow===event.source);if(sender!==step)return;
  if(['yf-reels-ended','yf-story-ended','yf-drawing-ended'].includes(event.data.type))go(step+1);
  if(event.data.type==='yf-showcase-user-control')pause();
 });
 document.addEventListener('wheel',pause,{passive:true});document.addEventListener('touchstart',pause,{passive:true});document.addEventListener('keydown',event=>{if(['PageDown','PageUp','ArrowDown','ArrowUp','Home','End'].includes(event.key))pause()});
 if(active)timer=setTimeout(()=>go(0),1800);else{label.textContent='展版已全部展开，点击开始产品导览';toggle.textContent='开始导览'}
})();
