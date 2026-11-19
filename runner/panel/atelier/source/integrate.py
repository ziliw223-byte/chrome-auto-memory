#!/usr/bin/env python3
"""Apply the approved design to current HTML; preserve business scripts byte for byte.

Produces an isolated review copy by default. --apply is an explicit local source mutation;
remote transfers are intentionally outside this tool and require the repository sync guard.
"""
from pathlib import Path
import argparse, re, json, hashlib, shutil, datetime

ROOT=Path(__file__).resolve().parent.parent
PAGES={
 'home':('工作总览','把书单、内容与投放，放在同一个有序的空间。','The editing room'),
 'jz1':('书单出参','准备书单，生成推广参数，再交接到策略编排。','From books to parameters'),
 'l4':('策略编排','接收推广参数，核对配置，再生成策略。','A considered next step'),
 'l5':('视频素材','组织书单与生成参数，查看下载、上传与运行结果。','From text to motion'),
 'l6':('图文素材','整理图文单元，按工作流上传并建立素材组。','A place for every frame'),
 'l7':('链接抓文本','从章节链接提取正文，保存为有书名的文本文件。','Every story begins here'),
 'scql':('素材清理','先扫描诊断，再核对清理范围与执行结果。','Make room for the next'),
 'l1params':('投放参数','核对各平台参数，预览差异，再保存配置。','The details matter'),
 'ctrl':('设备总控','查看执行设备、工作窗口与端口状态。','An orderly workspace'),
 'cust-watch':('客户看板','Mac 专用管理端：查看各机进度、调度书单与结果记录。','The whole picture'),
 'first':('命名码工具','生成命名码，预览并整理输出。','Names, with intention'),
 'second':('九州交接工具','保留原有交接格式与本地整理功能。','A well prepared handoff'),
 'third':('派发格式存档','旧版 V3 格式工具留档；当前生产流程使用书单出参与策略编排。','From the archive'),
 'fourth':('文档转文本','把 Word 与文本文件整理成需要的名称和格式。','Words, in good order'),
 'fifth':('文本检索','检索资源包，整理命中内容并导出。','Find the right words'),
 'sixth':('音轨提取','从视频提取音轨，预览并导出音频文件。','Listen to the story'),
}
ICONS={
 'home':'<path d="m3 10 9-7 9 7v10H3zM9 20v-7h6v7"/>',
 'jz1':'<path d="M12 5v16M3 4h5a5 5 0 0 1 4 2 5 5 0 0 1 4-2h5v16h-5a5 5 0 0 0-4 2 5 5 0 0 0-4-2H3z"/>',
 'l4':'<path d="m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5"/>',
 'l5':'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m10 9 5 3-5 3z"/>',
 'l6':'<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8" cy="8" r="1.5"/><path d="m3 17 5-5 4 4 4-6 5 7"/>',
 'l7':'<path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2"/>',
 'scql':'<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6"/>',
 'l1params':'<path d="M3 6h18M3 12h18M3 18h18"/><circle cx="8" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="10" cy="18" r="2"/>',
 'ctrl':'<rect x="3" y="3" width="18" height="13" rx="2"/><path d="M8 21h8M12 16v5"/>',
 'cust-watch':'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
 'tool':'<path d="M14 6a4 4 0 0 0-5 5L3 17a3 3 0 0 0 4 4l6-6a4 4 0 0 0 5-5l-3 3-4-4z"/>',
 'help':'<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 0 1 5 0c0 2-2.5 2-2.5 4M12 17h.01"/>',
}
def svg(key):return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+ICONS.get(key,ICONS['tool'])+'</svg>'
MARK='<svg class="suite-mark" viewBox="0 0 40 40" fill="currentColor" aria-hidden="true"><path d="M5 8h30v4H5zM5 18h15L9 32H4l11-10H5zM23 18h12v4h-7l8 10h-6l-9-12z"/></svg>'
BRAND='<a class="suite-brand" href="home.html">'+MARK+'<span><b>一分传媒</b><small>Yifen studio</small></span></a>'
def link(name,current):
 title=PAGES[name][0];tag={'jz1':'L1','l4':'L4','l5':'L5','l6':'L6','l7':'L7'}.get(name,'')
 return f'<a class="suite-link" href="{name}.html"'+(' aria-current="page"' if name==current else '')+f'>{svg(name)}<span>{title}</span>'+ (f'<small>{tag}</small>' if tag else '')+'</a>'
def account_link():
 return '<a class="suite-link" href="jz1.html?view=accounts" data-suite-account-link><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3"/><path d="M3 20v-3a6 6 0 0 1 12 0v3M16 4a3 3 0 0 1 0 6M18 14a5 5 0 0 1 3 4v2"/></svg><span>投放账户</span><small>本机</small></a>'
def nav(name):
 groups=[('工作空间',['home']),('内容与投放',['jz1','l4','l5','l6','l7']),('管理与设置',['l1params','scql','ctrl'])]
 if name=='cust-watch':groups[-1][1].append('cust-watch')
 links=''.join(f'<div class="suite-group">{title}</div><nav class="suite-links" aria-label="{title}">'+''.join((account_link() if x=='l1params' else '')+link(x,name) for x in names)+'</nav>' for title,names in groups)
 tools=['first','second','third','fourth','fifth','sixth']
 return f'<a class="suite-skip" href="#suite-workspace">跳到工作区</a><div class="suite-mobile">{BRAND}<button type="button" data-suite-menu aria-controls="suite-navigation" aria-expanded="false">菜单</button></div><button class="suite-nav-shade" aria-label="关闭菜单" hidden></button><aside class="suite-nav" id="suite-navigation" aria-label="工作台导航">{BRAND}{links}<details class="suite-tools"'+(' open' if name in tools else '')+'><summary>本地工具与存档</summary><nav class="suite-links" aria-label="本地工具与存档">'+''.join(link(x,name) for x in tools)+'</nav></details><a class="suite-design-link" href="atelier/index.html">设计图册 ↗</a><div class="suite-colophon">给我一本书，<br>还你一份未来。<small>一分，恰好的分寸。</small></div></aside>'
def header(name):
 title,desc,en=PAGES[name]
 return f'<div class="suite-top"><span>工作台 / <strong>{title}</strong></span><div class="suite-top-actions"><a href="home.html">工作总览</a><button type="button" class="suite-help-button" data-suite-help aria-label="查看{title}操作指引">{svg("help")}</button></div></div><div class="suite-heading" id="suite-workspace" tabindex="-1"><div><h1>{title}</h1><p>{desc}</p></div><em lang="en">{en}</em></div>'
def footer(name):
 text={
  'jz1':['输入书名或平台支持的书籍 ID，点击备书。','核对平台、链和账号；只有确认后才开始真实建链。','查看结果仓，成功项目可送往 L4。失败行保留供核对。'],
  'l4':['从 L1 接收参数，或使用本机允许的输入方式。','核对平台、链、账号与四键；可先按页面选项预演。','真存策略前勾选确认；运行期间通过原有控制暂停或收工。'],
  'ctrl':['先查看设备与端口当前状态。','拉起、关闭等操作作用于目标执行设备，请核对设备名称。','有在途任务时遵循现有护栏，不中断运行中的作业。'],
  'cust-watch':['查看快照更新时间，离线与过期状态会显示在原看板中。','展开调度区，先检查分配预览，再按原确认流程启动。','结果记录、CSV 切换和画像入队沿用现有功能。'],
 }.get(name,['按页面说明准备输入与配置。','核对预览、确认项与目标，再执行页面提供的操作。','查看原有结果区与错误提示；需要时展开页面使用说明。'])
 return '<footer class="suite-footer"><span>一分传媒 · 纸本编辑室</span><span>有序创作，从容向前。</span></footer></div><dialog class="suite-dialog" aria-labelledby="suite-help-title"><div class="suite-dialog-head"><h2 id="suite-help-title">'+PAGES[name][0]+' · 操作指引</h2><button type="button" data-suite-close aria-label="关闭操作指引">关闭</button></div><div class="suite-dialog-body"><ol>'+''.join('<li>'+x+'</li>' for x in text)+'</ol><p>具体选项、执行权限和失败处理以本页现有业务提示为准。</p></div></dialog>'
def home_content():
 blocks='<div class="suite-home-intro"><p>让每一本书，<br>都有清晰的下一步。</p><a href="jz1.html">准备一份书单 →</a></div><div class="suite-directory">'
 for title,names in [('内容与投放',['jz1','l4','l5','l6','l7']),('管理与设置',['l1params','scql','ctrl'])]:
  blocks+=f'<h2>{title}</h2>'
  for n in names:
   if n=='l1params':blocks+='<a href="jz1.html?view=accounts"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3"/><path d="M3 20v-3a6 6 0 0 1 12 0v3M16 4a3 3 0 0 1 0 6M18 14a5 5 0 0 1 3 4v2"/></svg><div><b>投放账户</b><p>管理常规与 NB 账户档、平台登录和投放账户池。</p></div><small>↗</small></a>'
   blocks+=f'<a href="{n}.html">{svg(n)}<div><b>{PAGES[n][0]}</b><p>{PAGES[n][1]}</p></div><small>↗</small></a>'
 return blocks+'</div>'
SCRIPT_RE=re.compile(r'''<script\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)</script\s*>''',re.I)
def is_decorative(tag):return 'data-suite-showcase-loader' in tag or '//AXON-JS-START' in tag or bool(re.match(r'<script\b[^\n]*\bsrc="assets/three\.min\.js"',tag))
def scripts(s):return [m[0] for m in SCRIPT_RE.finditer(s) if not is_decorative(m[0])]
def transform(s,name,css,js,panel):
 assert 'SUITE-DESIGN-START' not in s,'Already integrated; rebuild from the original backup or remove the exact prior generated blocks.'
 original_scripts=scripts(s)
 s=SCRIPT_RE.sub(lambda m:'' if is_decorative(m[0]) else m[0],s)
 # Strip only original presentation styles from the redesigned jz1/L4 candidate.
 # All controls, IDs, business script bytes, and template strings remain untouched.
 s=re.sub(r'<title>[\s\S]*?</title>',f'<title>{PAGES[name][0]} / 一分传媒</title>',s,count=1,flags=re.I)
 def embed_style(m):
  href=re.search(r'href="([^"]+)"',m[0]);p=panel/href[1] if href else None
  if p and not re.match(r'https?:|//',href[1]):
   assert p.is_file(),f'Missing stylesheet: {p}'
   return '<style data-suite-base-style>\n'+p.read_text()+'\n</style>'
  return m[0]
 s=re.sub(r'<link\b[^>]*rel="stylesheet"[^>]*>',embed_style,s)
 s=re.sub(r'<video\b[^>]*class="rimvid"[^>]*>[\s\S]*?</video>','',s)
 if name in ['jz1','l4']:
  folio=(ROOT/'source/folio.svg').read_text().strip()
  heading='参数将在这里归档' if name=='jz1' else '策略结果将在这里归档'
  note='左侧备书并生成参数后，可逐格复制，或送往 L4。' if name=='jz1' else '从 L1 接收参数，或按本机允许的输入方式准备任务。'
  s=re.sub(r'(<div\b[^>]*id="storeEmpty"[^>]*>)[\s\S]*?</div>',lambda m:m[1]+folio+'<strong>'+heading+'</strong><span>'+note+'</span></div>',s,count=1)
  s=s.replace('<span class="st">仓 库</span>','<h2 class="st">'+('参数仓库' if name=='jz1' else '策略仓库')+'</h2>',1)
  if 'class="pane-heading"' not in s:
   subtitle='从书单开始，逐本生成参数' if name=='jz1' else '接收参数，核对后生成策略'
   s=re.sub(r'<details class="guide">[\s\S]*?</details>',lambda m:'<div class="pane-heading"><div><h2>准备任务</h2><p>'+subtitle+'</p></div>'+m[0]+'</div>',s,count=1)
  if 'for="books"' not in s:s=s.replace('<textarea id="books"','<label class="field-label" for="books">书单草稿<span>一行一本，可直接粘贴书名</span></label><textarea id="books"',1)
 s=s.replace('</head>','<!-- SUITE-DESIGN-START -->\n<style data-suite-version="1">\n'+css+'\n</style>\n<!-- SUITE-DESIGN-END -->\n</head>',1)
 body=re.search(r'<body\b[^>]*>',s,re.I);assert body
 tag=body.group(0)
 if 'class=' in tag:tag=re.sub(r'class="([^"]*)"',lambda m:'class="'+m[1]+' atelier page-'+name+'"',tag,count=1)
 else:tag=tag[:-1]+f' class="atelier page-{name}">'
 s=s[:body.start()]+tag+nav(name)+'<div class="suite-app">'+header(name)+s[body.end():]
 if name=='home':
  # Existing local tools remain available in a collapsed archive, with their labels intact.
  assert '<div class="grid">' in s
  s=s.replace('<div class="grid">',home_content()+'<details class="suite-home-legacy"><summary>本地工具与旧版入口</summary><div class="grid">',1)
  s=s.replace('<div class="footer-note">','</details><div class="footer-note">',1)
 close=s.rfind('</body>');assert close!=-1
 s=s[:close]+footer(name)+'\n<script data-suite-controller>\n'+js+'\n</script>\n<script src="atelier/assets/showcase-trigger.js" data-suite-showcase-loader defer></script>\n'+s[close:]
 kept=[x for x in scripts(s) if 'data-suite-controller' not in x]
 assert kept==original_scripts,'Business scripts changed'
 return s
def main():
 ap=argparse.ArgumentParser();ap.add_argument('--panel',required=True,type=Path);ap.add_argument('--output',type=Path,default=ROOT/'site');ap.add_argument('--backup',type=Path,default=ROOT/'original');ap.add_argument('--apply',action='store_true');args=ap.parse_args()
 css=(ROOT/'source/suite.css').read_text();js=(ROOT/'source/suite.js').read_text()
 target=args.panel if args.apply else args.output
 target.mkdir(parents=True,exist_ok=True)
 stamp=datetime.datetime.now().strftime('%Y%m%d-%H%M%S')
 backup=(args.panel/'backups'/('paper-suite-'+stamp)) if args.apply else args.backup
 backup.mkdir(parents=True,exist_ok=True)
 report=[]
 actual={p.stem for p in args.panel.glob('*.html')}
 assert actual==set(PAGES),f'Page inventory changed: extra={actual-set(PAGES)}, missing={set(PAGES)-actual}'
 for name in PAGES:
  p=args.panel/(name+'.html');raw=p.read_bytes();s=raw.decode();md5=hashlib.md5(raw).hexdigest()
  result=transform(s,name,css,js,args.panel)
  if not (backup/p.name).exists():(backup/p.name).write_bytes(raw)
  # Re-read immediately before whole-file writes: parallel editors must not be overwritten.
  assert hashlib.md5(p.read_bytes()).hexdigest()==md5,f'Concurrent change: {p}'
  dest=target/p.name
  if args.apply:assert dest.read_bytes()==raw
  dest.write_text(result)
  report.append({'page':p.name,'source_md5':md5,'output_sha256':hashlib.sha256(result.encode()).hexdigest(),'original_scripts_unchanged':True,'script_count':len(scripts(s))})
 (ROOT/'integration-report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2))
 print(json.dumps({'pages':len(report),'output':str(target),'backup':str(backup),'business_scripts':'byte-identical'},ensure_ascii=False))
if __name__=='__main__':main()
