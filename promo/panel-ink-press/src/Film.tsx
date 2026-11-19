import React from 'react';
import {AbsoluteFill,Audio,Img,Sequence,Easing,interpolate,staticFile,useCurrentFrame} from 'remotion';
import {PageCam,CamKey} from './PageCam';
import layout from './layout-v3.json';
import {SHOTS,TOTAL,TITLES,SFX} from './timeline';

const fontCSS = `@font-face{font-family:'Panel Song';src:url('${staticFile('fonts/song.ttf')}')}@font-face{font-family:'Panel Sans';src:url('${staticFile('fonts/sans.ttf')}')}`;

// Ink Press movement grammar adapted to the real paper-editorial panel.
export const C={paper:'#f5f4ef',surface:'#fffefa',ink:'#26382c',green:'#294f3d',muted:'#687365',line:'#b9c2b1',gold:'#b2a16c',dark:'#182c23'};
const serif='"Panel Song", "SimSun", serif';
const sans='"Panel Sans", "Microsoft YaHei", sans-serif';
const mono='ui-monospace, monospace';
const clamp={extrapolateLeft:'clamp',extrapolateRight:'clamp'} as const;
const ease=Easing.bezier(.3,0,.2,1);
const r=(f:number,a:number,b:number,e=ease)=>interpolate(f,[a,b],[0,1],{...clamp,easing:e});
const tex=(n:string)=>staticFile(`textures-v3/${n}`);
type Page=Exclude<keyof typeof layout,'pageW'>;

export const Mark:React.FC<{size?:number;color?:string}>=({size=80,color=C.gold})=><svg width={size} height={size} viewBox="0 0 40 40" fill={color}><path d="M5 8h30v4H5zM5 18h15L9 32H4l11-10H5zM23 18h12v4h-7l8 10h-6l-9-12z"/></svg>;
export const Paper:React.FC<{dark?:boolean}>=({dark=false})=><AbsoluteFill style={{backgroundColor:dark?C.dark:C.paper,backgroundImage:dark?'radial-gradient(ellipse at 60% 35%,#35523d88,transparent 65%)':'radial-gradient(ellipse at 45% 30%,#fffefa,transparent 75%)'}}><AbsoluteFill style={{backgroundImage:`url(${staticFile('textures-v3/grain.png')})`,opacity:dark?.05:.11,mixBlendMode:dark?'screen':'multiply'}}/></AbsoluteFill>;

const Label:React.FC<{text:string;dark?:boolean;right?:boolean}>=({text,dark=false,right=false})=><div style={{position:'absolute',top:64,...(right?{right:100}:{left:100}),fontFamily:sans,fontSize:32,letterSpacing:2,color:dark?'#c3cdbb':C.muted,display:'flex',alignItems:'center',gap:18}}><span style={{width:30,height:2,background:C.gold}}/>{text}</div>;
export const Caption:React.FC<{title:string;sub?:string;dark?:boolean;start?:number}>=({title,sub,dark=false,start=12})=>{
 const f=useCurrentFrame(),t=r(f,start,start+18);
 return <div style={{position:'absolute',zIndex:20,left:0,right:0,bottom:0,padding:'36px 100px 42px',background:dark?C.dark:C.paper,textAlign:'center',opacity:t,transform:`translateY(${18*(1-t)}px)`,color:dark?C.paper:C.ink}}><div style={{fontFamily:serif,fontSize:60,lineHeight:1.3,fontWeight:500}}>{title}</div>{sub&&<div style={{fontFamily:sans,fontSize:32,color:dark?'#c3cdbb':C.muted,marginTop:17}}>{sub}</div>}</div>;
};

export const TitleCard:React.FC<{line1:string;line2:string;accent:string;label:string;duration?:number}>=({line1,line2,accent,label,duration=90})=>{
 const f=useCurrentFrame();const out=1-r(f,duration-8,duration);const seg=(s:string)=>s.split(accent).flatMap((part,i,a)=>[<span key={`p${i}`}>{part}</span>,i<a.length-1?<em key={`a${i}`} style={{fontStyle:'normal',color:C.green}}>{accent}</em>:null]);
 return <AbsoluteFill style={{opacity:out}}><Paper/><Label text={label}/><div style={{position:'absolute',left:150,right:150,top:325,textAlign:'center',fontFamily:serif,fontSize:104,lineHeight:1.5,letterSpacing:-1,color:C.ink}}>{[line1,line2].map((line,i)=>{const t=r(f,4+i*5,13+i*5,Easing.bezier(.2,.75,.3,1));return <div key={i} style={{opacity:t,transform:`scale(${1.28-.28*t})`,filter:`blur(${7*(1-t)}px)`}}>{seg(line)}</div>;})}<div style={{width:220,height:5,background:C.gold,margin:'42px auto 0',transform:`scaleX(${r(f,16,34)})`}}/></div></AbsoluteFill>;
};

export const Opening:React.FC=()=>{
 const f=useCurrentFrame();const hero=layout.home.elements[0];
 const brandOut=r(f,76,83,Easing.bezier(.4,0,.5,1));
 const lift=r(f,132,142,Easing.bezier(.2,1.25,.3,1))*(1-r(f,188,206,Easing.bezier(.4,0,.3,1.05)));
 const keys:CamKey[]=[{frame:82,cx:960,cy:540,zoom:.82,rotY:0,rotX:0},{frame:114,cx:960,cy:540,zoom:.82,rotY:0,rotX:0},{frame:132,cx:hero.x+hero.w/2-25,cy:hero.y+hero.h/2,zoom:1.85,rotY:18,rotX:4,persp:1800},{frame:240,cx:hero.x+hero.w/2-25,cy:hero.y+hero.h/2,zoom:1.85,rotY:18,rotX:4,persp:1800}];
 return <AbsoluteFill><Paper/>{f>=82&&<div style={{position:'absolute',inset:0,opacity:r(f,82,90)}}><PageCam src="textures-v3/home-full.png" pageH={layout.home.pageH} keys={keys}>
  <div style={{position:'absolute',inset:0,background:'rgba(13,30,21,.80)',transform:'translateZ(1px)',opacity:r(f,98,120)}}/>
  <div style={{position:'absolute',left:hero.x,top:hero.y,width:hero.w,height:hero.h,background:C.paper,transform:'translateZ(2px)'}}/>
  <div style={{position:'absolute',left:hero.x,top:hero.y,width:hero.w,height:hero.h,transform:`translateZ(${3+55*lift}px) translateY(${-8*lift}px)`,boxShadow:`${-12*lift}px ${28*lift}px ${54*lift}px rgba(0,0,0,${.26*lift})`,overflow:'hidden',borderRadius:8,background:C.surface}}><Img src={tex('home-hero-4x.png')} style={{width:'100%',height:'100%'}}/>{f>=145&&f<180&&<svg style={{position:'absolute',inset:0,width:'100%',height:'100%',overflow:'hidden'}} viewBox={`0 0 ${hero.w} ${hero.h}`}><rect x="2" y="2" width={hero.w-4} height={hero.h-4} rx="8" fill="none" stroke={C.gold} strokeWidth="2" pathLength="1" strokeDasharray=".16 1" strokeDashoffset={-r(f,145,180)*2}/></svg>}</div>
 </PageCam><div style={{position:'absolute',top:620,left:170,color:C.paper,opacity:r(f,146,161),fontFamily:serif,fontSize:66,lineHeight:1.45}}>一本书的下一步，<br/><span style={{color:'#d6c58d'}}>从这里开始。</span></div></div>}
 {f<84&&<AbsoluteFill style={{opacity:1-brandOut,transform:`translateY(${-40*brandOut}px) scale(${1-.12*brandOut})`,justifyContent:'center',alignItems:'center'}}>
  <svg width="140" height="140" viewBox="0 0 140 140" style={{position:'absolute',top:270,opacity:1-r(f,24,34)}}><path d="M70 14V126" pathLength="100" stroke={C.gold} strokeWidth="2" strokeDasharray="100" strokeDashoffset={100*(1-r(f,0,9))}/><path d="M14 70H126" pathLength="100" stroke={C.gold} strokeWidth="2" strokeDasharray="100" strokeDashoffset={100*(1-r(f,8,18))}/></svg>
  <div style={{display:'flex',alignItems:'center',gap:32}}><div style={{opacity:r(f,10,22)}}><Mark size={112}/></div><div style={{fontFamily:serif,fontSize:144,color:C.ink,letterSpacing:9}}>{'一分传媒'.split('').map((ch,i)=>{const t=r(f,10+i*3,22+i*3);return <span key={ch} style={{display:'inline-block',opacity:t,transform:`scale(${1.6-.6*t})`,transformOrigin:'center bottom',filter:`blur(${6*(1-t)}px)`}}>{ch}</span>;})}</div></div>
  <div style={{marginTop:35,fontFamily:sans,fontSize:36,letterSpacing:8,color:C.muted}}>{'纸本编辑室 · 内容与投放工作台'.slice(0,Math.max(0,Math.floor((f-28)/.7)))}</div>
 </AbsoluteFill>}</AbsoluteFill>;
};

export const BookFlow:React.FC=()=>{
 const f=useCurrentFrame(),rows=layout.l1.elements;
 const keys:CamKey[]=[{frame:0,cx:610,cy:1000,zoom:1.5,rotY:-16,rotX:14},{frame:38,cx:630,cy:1000,zoom:1.35,rotY:14,rotX:8},{frame:68,cx:820,cy:890,zoom:1.1,rotY:0,rotX:0},{frame:110,cx:750,cy:1040,zoom:1.35,rotY:0,rotX:0},{frame:170,cx:740,cy:1060,zoom:1.35,rotY:0,rotX:0},{frame:224,cx:1070,cy:620,zoom:.83,rotY:0,rotX:0},{frame:270,cx:1070,cy:620,zoom:.83,rotY:0,rotX:0}];
 return <AbsoluteFill><Paper dark/><div style={{position:'absolute',inset:0,opacity:r(f,32,68)}}><PageCam src="textures-v3/l1-full.png" pageH={layout.l1.pageH} keys={keys}>
  {rows.map((b,i)=>{const cue=54+i*12-i*i;const t=r(f,cue,cue+12,Easing.bezier(.3,0,.2,1));const anticipation=r(f,26,36)*(1-r(f,36,42));const px=620-b.x,py=1000-b.y-i*5;return <React.Fragment key={i}><div style={{position:'absolute',left:b.x,top:b.y,width:b.w,height:b.h,background:'#fffefa'}}/><div style={{position:'absolute',left:b.x,top:b.y,width:b.w,height:b.h,opacity:1,transform:t>=1?'none':`translate3d(${px*(1-t)}px,${py*(1-t)+48*anticipation}px,${110*Math.sin(t*Math.PI)}px) rotate(${(-4+i*3)*(1-t)}deg) scale(${1+.06*Math.sin(t*Math.PI)})`,boxShadow:`0 ${32*(1-t)}px ${60*(1-t)}px #14201833`,borderRadius:6,overflow:'hidden'}}><Img src={tex(b.file)} style={{width:'100%',height:'100%'}}/></div></React.Fragment>;})}
 </PageCam></div>{f<58&&<div style={{position:'absolute',left:470,top:400,transform:`perspective(1800px) rotateY(${interpolate(f,[0,36],[-24,20],clamp)}deg) rotateX(14deg)`,opacity:1-r(f,38,58)}}>{rows.map((b,i)=><Img key={i} src={tex(b.file)} style={{position:'absolute',width:900,height:b.h*900/b.w,left:i*5,top:-i*14,boxShadow:'0 24px 50px #0007',borderRadius:8}}/>)}</div>}
 <Label text="L1 / 书单出参" dark={f<58}/><Caption title="从一份书单，到清晰的推广参数。" sub="多平台 · 常规 / NB · 参数仓库 · 送往 L4" dark={f<58} start={100}/><div style={{position:'absolute',right:100,top:68,fontFamily:sans,fontSize:28,color:C.muted,opacity:r(f,90,105)}}>演示书单 · 未执行业务</div></AbsoluteFill>;
};

export const Strategy:React.FC=()=>{
 const f=useCurrentFrame(),rows=layout.l4.elements;
 const focus=rows[0]??{x:274,y:760,w:677,h:83};
 return <AbsoluteFill><Paper/><PageCam src="textures-v3/l4-full.png" pageH={layout.l4.pageH} keys={[{frame:0,cx:950,cy:500,zoom:.94},{frame:55,cx:830,cy:Math.min(focus.y+100,850),zoom:1.12},{frame:125,cx:830,cy:Math.min(focus.y+100,850),zoom:1.12},{frame:175,cx:1070,cy:540,zoom:.86},{frame:210,cx:1070,cy:540,zoom:.86}]}>
 {rows.map((b,i)=>{const cue=[12,22,31][i]??39;const t=r(f,cue,cue+12,Easing.bezier(.5,0,.8,.75));const air=1-t;return <React.Fragment key={i}>{f<cue+14&&<div style={{position:'absolute',left:b.x-1,top:b.y,width:b.w+2,height:b.h,background:C.surface}}/>}{f>=cue&&f<cue+18&&<div style={{position:'absolute',left:b.x,top:b.y,width:b.w,height:b.h,transform:`perspective(900px) translateY(${-120*air}px) rotateX(${16*air}deg) scale(${1.06-.065*t})`,boxShadow:`0 ${30*air}px ${60*air}px #14201833`,backgroundImage:`url(${tex('l4-full.png')})`,backgroundSize:`1920px ${layout.l4.pageH}px`,backgroundPosition:`-${b.x}px -${b.y}px`,borderRadius:6,overflow:'hidden'}}/>}</React.Fragment>;})}
 </PageCam><Label text="L4 / 策略编排"/><Caption title="参数接得住，策略才有据可循。" sub="启动页面 · 启动参数 · 命名码 · 核对后生成策略"/><div style={{position:'absolute',right:100,top:68,fontFamily:sans,fontSize:28,color:C.muted}}>演示书单 · 未执行业务</div></AbsoluteFill>;
};

export const PageWindow:React.FC<{page:Page;title:string;sub:string;label:string;duration?:number;side?:number}>=({page,title,sub,label,duration=180,side=1})=>{
 const f=useCurrentFrame(),t=r(f,0,55),h=layout[page].pageH;
 const cy=Math.min(h/2,interpolate(t,[0,1],[550,720]));
 return <AbsoluteFill><Paper dark/><div style={{position:'absolute',left:200,top:150,width:1520,height:690,perspective:2400,opacity:r(f,0,14)}}><div style={{position:'absolute',inset:0,overflow:'hidden',borderRadius:12,background:C.paper,boxShadow:'0 40px 100px #0006',transform:`rotateY(${side*(-12+10*t)}deg) rotateX(${4-3*t}deg)`}}><div style={{position:'absolute',width:1920,height:h,zoom:.8,transform:`translateY(${440/.8-cy}px)`}}><Img src={tex(`${page}-full.png`)} style={{width:1920,height:h}}/></div></div></div><Label text={label} dark/><Caption title={title} sub={sub} dark start={28}/></AbsoluteFill>;
};
export const VideoScene:React.FC=()=><PageWindow page="l5" title="文字有了画面，素材有了去处。" sub="视频参数 · 下载与上传 · 运行进度" label="L5 / 视频素材"/>;

export const ImageScene:React.FC=()=>{
 const f=useCurrentFrame(),nodes=layout.l6.elements;
 return <AbsoluteFill><Paper/><PageCam src="textures-v3/l6-full.png" pageH={layout.l6.pageH} keys={[{frame:0,cx:1055,cy:440,zoom:.94},{frame:95,cx:1055,cy:500,zoom:.94},{frame:145,cx:1055,cy:720,zoom:.88},{frame:180,cx:1055,cy:720,zoom:.88}]}>
 {nodes.map((b,i)=>{const cue=18+i*12,t=r(f,cue,cue+22,Easing.bezier(.45,.05,.25,1.12));let press=0;for(let j=i+1;j<nodes.length;j++)press=Math.max(press,interpolate(f,[18+j*12,22+j*12,26+j*12],[0,6,0],clamp));return <React.Fragment key={i}>{f<cue+22&&<div style={{position:'absolute',left:b.x,top:b.y,width:b.w,height:b.h,background:C.surface}}/>}{t>0&&<Img src={tex(b.file)} style={{position:'absolute',left:b.x,top:b.y,width:b.w,height:b.h,transform:`translateY(${600*(1-t)+press}px) rotate(${(i%2?2:-2)*(1-t)}deg) scale(${1.06-.06*t})`,boxShadow:t<.99?'0 32px 64px #182c2322':'none'}}/>}</React.Fragment>;})}
 </PageCam><Label text="L6 / 图文素材"/><Caption title="每一组图文，都按单元归位。" sub="拖入目录 · 整理单元 · 上传与建组"/></AbsoluteFill>;
};
export const TextScene:React.FC=()=>{
 const f=useCurrentFrame();
 const paragraphs=['雨停以后，山间的小路泛着一层浅浅的光。','她把旧信收进书页，才发现有些答案一直都在。','远处的窗亮了起来，故事也有了新的开端。'];
 return <AbsoluteFill><Paper dark/><Label text="L7 / 链接抓文本" dark/>
  <div style={{position:'absolute',left:115,top:190,width:790,height:650,overflow:'hidden',borderRadius:8,boxShadow:'0 28px 70px #0006',transform:'perspective(2200px) rotateY(-8deg)'}}>
   <div style={{position:'absolute',width:1920,height:1080,zoom:.52,transform:'translate(-270px,-90px)'}}><Img src={tex('search-full.png')} style={{width:1920,height:1080}}/></div>
  </div>
  <div style={{position:'absolute',left:1010,top:190,width:760,height:650,padding:'46px 56px',background:C.paper,borderRadius:3,boxShadow:'0 30px 80px #0005',transform:`perspective(2200px) rotateY(${5-4*r(f,0,52)}deg) translateY(${18*(1-r(f,0,28))}px)`}}>
   <div style={{fontFamily:mono,fontSize:22,letterSpacing:3,color:C.muted}}>DEMO TEXT · UTF-8</div>
   <div style={{height:1,background:C.line,margin:'24px 0 36px'}}/>
   <div style={{fontFamily:serif,fontSize:56,lineHeight:1.55,color:C.ink}}>春山来信<span style={{fontFamily:sans,fontSize:25,color:C.gold,marginLeft:16}}>演示文本</span></div>
   {paragraphs.map((text,i)=>{const from=18+i*10,t=r(f,from,from+28);return <div key={i} style={{position:'relative',marginTop:24,fontFamily:serif,fontSize:31,lineHeight:1.9,color:C.ink}}><div>{text}</div><div style={{position:'absolute',inset:0,background:C.paper,transformOrigin:'right',transform:`scaleX(${1-t})`}}/></div>;})}
   <div style={{height:2,width:280,background:C.gold,marginTop:30,transform:`scaleX(${r(f,58,82)})`,transformOrigin:'left'}}/>
  </div>
  <Caption title="把章节链接，收成一份文本。" sub="按书名整理 · 本地保存 · UTF-8 文本" dark start={88}/>
 </AbsoluteFill>;
};

const admin=[{page:'accounts',label:'投放账户',sub:'常规与 NB 档 · 平台配置 · 账户池'},{page:'params',label:'投放参数',sub:'平台参数 · 差异预览 · 保存配置'},{page:'clean',label:'素材清理',sub:'先扫描诊断，再核对清理范围'},{page:'control',label:'设备总控',sub:'执行设备 · 工作窗口 · 端口状态'}] as const;
export const Management:React.FC=()=>{
 const f=useCurrentFrame(),i=Math.min(3,Math.floor(f/60)),s=admin[i],local=f-i*60,t=r(local,0,22);
 return <AbsoluteFill><Paper/><div style={{position:'absolute',left:100,top:200,width:580}}><div style={{fontFamily:mono,fontSize:64,color:C.gold}}>0{i+1}<span style={{fontSize:32,color:C.muted}}> / 04</span></div><div style={{fontFamily:serif,fontSize:98,color:C.ink,lineHeight:1.4,marginTop:28,opacity:t,transform:`translateY(${24*(1-t)}px)`}}>{s.label}</div><div style={{fontFamily:sans,fontSize:34,lineHeight:1.9,color:C.muted,marginTop:24,width:460}}>{s.sub}</div><div style={{display:'flex',gap:12,marginTop:60}}>{admin.map((_,j)=><span key={j} style={{width:j===i?100:28,height:3,background:j===i?C.green:C.line}}/>)}</div></div><div style={{position:'absolute',left:700,top:145,width:1140,height:740,overflow:'hidden',borderRadius:10,boxShadow:'0 24px 70px #182c2322',border:`1px solid ${C.line}`,transform:`perspective(2000px) rotateY(${-7+5*t}deg) translateX(${40*(1-t)}px)`,opacity:t}}><Img src={tex(`${s.page}-full.png`)} style={{width:1440,height:layout[s.page].pageH*.75,position:'absolute',left:-120,top:s.page==='control'?-100:0}}/></div><Label text="管理与设置 / 让每个环节可核对"/><div style={{position:'absolute',left:100,bottom:80,fontFamily:serif,fontSize:52,color:C.ink}}>配置与执行，放在同一张工作台上。</div></AbsoluteFill>;
};

const tools=[['naming','命名码工具','有一致的命名，才有顺畅的交接。'],['convert','文档转文本','让文档进入内容工作流。'],['search','文本检索','把需要的文本，找回来。'],['audio','音轨提取','让声音，也有单独的出口。']] as const;
export const Tools:React.FC=()=>{
 const f=useCurrentFrame();return <AbsoluteFill><Paper dark/><Label text="本地工具 / 把零散工作，一起收好" dark/><div style={{position:'absolute',left:130,top:170,width:1660,height:650,display:'grid',gridTemplateColumns:'1fr 1fr',gridTemplateRows:'1fr 1fr',gap:28}}>{tools.map(([page,label],i)=>{const t=r(f,8+i*7,28+i*7,Easing.bezier(.2,.9,.3,1));return <div key={page} style={{position:'relative',overflow:'hidden',borderRadius:10,background:C.surface,opacity:t,transform:`translateY(${50*(1-t)}px) rotate(${(i%2?1:-1)*(1-t)}deg)`,boxShadow:'0 22px 50px #0004'}}><Img src={tex(`${page}-full.png`)} style={{position:'absolute',width:950,height:layout[page].pageH*950/1920,left:-100,top:-40,opacity:.7}}/><div style={{position:'absolute',inset:0,background:'linear-gradient(transparent 10%,#fffefa 100%)'}}/><div style={{position:'absolute',left:38,bottom:32,fontFamily:serif,fontSize:52,color:C.ink}}>{label}</div></div>;})}</div><Caption title="细小的工作，也值得被认真安放。" dark start={60}/></AbsoluteFill>;
};

export const Outro:React.FC=()=>{
 const f=useCurrentFrame();const stage=1-r(f,185,212);const retreat=r(f,82,98);const settle=r(f,0,40,Easing.bezier(.3,0,.2,1));
 const els=layout.home.elements;const positions=[[300,160],[1120,130],[350,330],[1160,340],[760,100],[280,730],[1110,770],[240,880],[1140,910]];
 return <AbsoluteFill><Paper/>{stage>0&&<AbsoluteFill style={{opacity:stage}}><Paper dark/><div style={{position:'absolute',inset:0,transform:`perspective(1400px) rotateX(${4*(1-settle)}deg) scale(${1.06-.06*settle})`}}>{els.map((b,i)=>{const t=r(f,4+i*5,16+i*5,Easing.bezier(.34,1.4,.44,1));const [x,y]=positions[i];const dx=i%2?600:-600,dy=i<5?-350:350;return <div key={i} style={{position:'absolute',left:x,top:y,width:540,height:70,opacity:t*(1-.45*retreat),transform:`translate(${dx*(1-t)}px,${dy*(1-t)}px) rotate(${(i%2?4:-4)*(1-t/2)}deg) scale(${1.12-.12*t})`,overflow:'hidden',borderRadius:8,boxShadow:'0 20px 60px #0005'}}><Img src={tex(b.file)} style={{width:'100%',height:'100%'}}/></div>;})}</div><div style={{position:'absolute',inset:0,background:'radial-gradient(ellipse 45% 30% at 50% 50%,#35523dcc,transparent)'}}/>{Array.from({length:20},(_,i)=>{const x=(i*719+121)%1920,y=(i*311+230)%1080;return <div key={i} style={{position:'absolute',left:x,top:y-30*r(f,25,170),width:3+i%3,height:3+i%3,borderRadius:'50%',background:C.gold,opacity:.35*r(f,20+i*2,45+i*2)}}/>})}<div style={{position:'absolute',inset:0,display:'flex',alignItems:'center',justifyContent:'center',flexDirection:'column',opacity:r(f,80,94)}}><Mark size={95}/><div style={{fontFamily:serif,fontSize:134,letterSpacing:12,color:C.paper,marginTop:15}}>{'一分传媒'.split('').map((c,i)=>{const t=r(f,82+i*3,94+i*3);return <span key={c} style={{display:'inline-block',opacity:t,transform:`scale(${1.4-.4*t})`,filter:`blur(${6*(1-t)}px)`}}>{c}</span>;})}</div><div style={{height:3,width:240,background:C.gold,transform:`scaleX(${r(f,108,126)})`,marginTop:25}}/><div style={{fontFamily:sans,fontSize:36,color:'#c3cdbb',marginTop:30,opacity:r(f,120,136)}}>一张工作台，连起内容的每一步。</div></div></AbsoluteFill>}
 <div style={{position:'absolute',inset:0,opacity:r(f,202,224),display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',color:C.ink}}><div style={{display:'flex',alignItems:'center',gap:22}}><Mark size={68}/><span style={{fontFamily:sans,fontSize:42}}>一分传媒 · 纸本编辑室</span></div><div style={{fontFamily:serif,fontSize:116,lineHeight:1.5,textAlign:'center',marginTop:48}}>让每一本书，<br/>都有清晰的<span style={{color:C.green}}>下一步。</span></div><div style={{width:160,height:3,background:C.gold,marginTop:42}}/><div style={{fontFamily:sans,fontSize:36,color:C.muted,marginTop:32}}>有序创作，从容向前。</div></div></AbsoluteFill>;
};

export const COMPONENTS={open:Opening,title1:()=> <TitleCard {...TITLES.title1}/>,l1:BookFlow,l4:Strategy,title2:()=> <TitleCard {...TITLES.title2}/>,l5:VideoScene,l6:ImageScene,l7:TextScene,title3:()=> <TitleCard {...TITLES.title3}/>,management:Management,tools:Tools,outro:Outro};
export const Film:React.FC=()=> <AbsoluteFill style={{background:C.paper,fontFamily:sans}}><style>{fontCSS}</style>{Object.entries(SHOTS).map(([id,s])=>{const Component=COMPONENTS[id as keyof typeof COMPONENTS];return <Sequence key={id} from={s.from} durationInFrames={s.duration}><Component/></Sequence>;})}{SFX.map((s,i)=><Sequence key={i} from={s.from} durationInFrames={Math.min(s.duration,TOTAL-s.from)}><Audio src={staticFile(s.src)} volume={s.volume}/></Sequence>)}</AbsoluteFill>;
