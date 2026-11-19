"""Guarded, window-scoped source/media sync; never includes node_modules."""
from pathlib import Path
import subprocess,sys
ROOT=Path(__file__).resolve().parents[3]
REL='promo/panel-ink-press'
PEER='lenovo@100.124.192.63'
KEY=str(Path.home()/'.ssh/wsl_runner_ed25519')
GUARD=str(Path.home()/'.opencode/skills/sync-overwrite-guard/scripts/sync-guard.mjs')
def run(args,**kw):return subprocess.run(args,check=True,cwd=ROOT,**kw)
mode=sys.argv[1]
if mode=='pull-capture':
 result=subprocess.check_output(['ssh','-i',KEY,PEER,f'cd ~/chrome-auto-memory && find {REL}/public/textures-v3 -type f; echo {REL}/src/layout-v3.json'],text=True)
 files=sorted(x for x in result.splitlines() if not Path(x).name.startswith('._'))
else:
 files=sorted(str(p.relative_to(ROOT)) for p in (ROOT/REL).rglob('*') if p.name!='layout.json' and p.is_file() and not any(x in p.parts for x in ['node_modules','out','textures','textures-v2']))
direction='pull' if mode=='pull-capture' else 'push'
res=run(['node',GUARD,'check','--peer','m1','--dir',direction,'--files',','.join(files)],capture_output=True,text=True)
print(res.stdout.splitlines()[-1],flush=True)
archive='/tmp/panel-ink-transfer-'+direction+'.tgz'
if direction=='push':
 run(['/usr/bin/tar','--no-xattrs','-czf',archive,*files])
 run(['scp','-i',KEY,archive,PEER+':'+archive])
 run(['ssh','-i',KEY,PEER,f'cd ~/chrome-auto-memory && tar -xzf {archive}'])
else:
 run(['ssh','-i',KEY,PEER,f'cd ~/chrome-auto-memory && tar -czf {archive} '+' '.join(files)])
 run(['scp','-i',KEY,PEER+':'+archive,archive])
 run(['tar','-xzf',archive])
res=run(['node',GUARD,'mark','--peer','m1','--files',','.join(files)],capture_output=True,text=True)
print(res.stdout.splitlines()[-1],flush=True)
