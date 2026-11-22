/* Product presentation only. No requests, account data or persistent storage. */
(() => {
 if(window.top!==window.self||!document.querySelector('.suite-app')||document.body.classList.contains('page-cust-watch'))return;
 const script=document.currentScript;
 if(!script?.src||document.querySelector('.suite-showcase-dialog'))return;
 const navigation=performance.getEntriesByType('navigation')[0];
 let internal=false;
 try{const from=new URL(document.referrer),workRoot=new URL('../../',script.src).pathname;internal=from.origin===location.origin&&from.pathname.startsWith(workRoot)}catch{}
 // Refresh always presents it. A direct first visit does too; normal work-page navigation stays direct.
 if(navigation?.type!=='reload'&&internal)return;
 const css=document.createElement('style');css.textContent=`
 .suite-showcase-dialog{margin:auto;width:min(1440px,calc(100vw - 32px));height:calc(100dvh - 32px);max-width:none;max-height:none;padding:0;border:1px solid #cbd3c2;border-radius:12px;background:#f5f4ef;color:#26382c;box-shadow:0 28px 80px -28px #14251ccc;overflow:hidden}
 .suite-showcase-dialog::backdrop{background:#182b22b8}
 .suite-showcase-dialog[open]{display:flex;flex-direction:column}
 .suite-showcase-head{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:12px 20px;background:#0c3038;color:#fffefa;font:13px/1.7 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif}
 .suite-showcase-head span{font-size:12px;color:#e2ead8}.suite-showcase-head strong{font-weight:500}
 .suite-showcase-head button{flex:none;min-height:40px;border:1px solid #bdcbae;border-radius:6px;background:#fffefa;color:#294f3d;padding:8px 16px;font:13px/1.6 inherit;cursor:pointer}
 .suite-showcase-head button:focus-visible{outline:2px solid #fffefa;outline-offset:3px}
 .suite-showcase-dialog iframe{display:block;width:100%;min-height:0;flex:1;border:0;background:#f5f4ef}
 @media(max-width:600px){.suite-showcase-dialog{width:100vw;height:100dvh;margin:0;border:0;border-radius:0}.suite-showcase-head{padding:10px 12px;gap:12px}.suite-showcase-head span{display:none}.suite-showcase-head button{min-height:44px;padding-inline:12px}}
 @media(prefers-reduced-motion:no-preference){.suite-showcase-dialog[open]{animation:suite-showcase-enter 180ms cubic-bezier(.23,1,.32,1)}@keyframes suite-showcase-enter{from{opacity:.7;transform:translateY(8px)}to{opacity:1;transform:none}}}
 `;document.head.append(css);
 const dialog=document.createElement('dialog');dialog.className='suite-showcase-dialog';dialog.setAttribute('aria-labelledby','suite-showcase-title');
 const head=document.createElement('div');head.className='suite-showcase-head';head.innerHTML='<div><strong id="suite-showcase-title">兰宇科技 · 产品展版</strong><span>　了解工作台，再从容开始</span></div>';
 const close=document.createElement('button');close.type='button';close.textContent='进入工作台';close.setAttribute('aria-label','关闭产品展版，进入工作台');head.append(close);
 const frame=document.createElement('iframe');frame.title='兰宇科技产品设计展版';frame.allow='autoplay; fullscreen';frame.src=new URL('../index.html?showcase=1',script.src).href;
 dialog.append(head,frame);document.body.append(dialog);
 close.addEventListener('click',()=>dialog.close());dialog.addEventListener('cancel',event=>{event.preventDefault();dialog.close()});dialog.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();dialog.close()}});dialog.addEventListener('close',()=>{frame.src='about:blank';dialog.remove()},{once:true});
 dialog.showModal();close.focus();
})();
