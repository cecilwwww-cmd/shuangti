"""Build Obsidian vault archives from named program files and pinned upstream archives.
Python 3.11+. No reading from an installed vault, a home folder or a production data directory.
"""
from pathlib import Path
import argparse
import gzip
import base64
import hashlib
import json
import subprocess
import tarfile
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
VERSION = json.loads((ROOT/'package.json').read_text('utf8'))['version']
NODE = 'v24.15.0'
COPILOT = '4.1.1'
PLATFORMS = {
    'windows-x64': ('win-x64.zip','cc5149eabd53779ce1e7bdc5401643622d0c7e6800ade18928a767e940bb0e62'),
    'macos-arm64': ('darwin-arm64.tar.gz','372331b969779ab5d15b949884fc6eaf88d5afe87bde8ba881d6400b9100ffc4'),
    'macos-x64': ('darwin-x64.tar.gz','ffd5ee293467927f3ee731a553eb88fd1f48cf74eebc2d74a6babe4af228673b'),
}
COPILOT_HASHES = {
    'main.js':'d6f88a23c01f76d07cc91183781449a42420e6367be4df0bdc4a1ab05bc1d61e',
    'styles.css':'93e94151631486f28b383cd4bd8bf5f325c07e2cce410b6bd18b696a05f0733b',
    'manifest.json':'3dc8882cbc0a2fe6940e1de9304aa7cf023bbaabd6b92cfb7d62402879d2692e',
    'source.zip':'2e708c03cf529903c2bfe4dfcb70b0bd0533254aed8565b57bc7f1624f026b00',
}
EDITIONS = {'teacher':'双提教师端', 'control':'双提主控台'}
PLUGIN = '.obsidian/plugins/shuangti-sync/'
SUFFIXES = {'server':{'.cjs'}, 'public':{'.css','.js','.svg','.woff2','.txt','.html'},
            'manual':{'.html','.js','.css','.svg','.png'}}
SHOTS = {'home','terms','boards','profile','chapters','qa','assessment','tasks','lead','admin'}

def digest(file):
    with file.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()

def pinned(url, file, expected, offline):
    if not file.exists():
        if offline:
            raise FileNotFoundError(f'离线缓存缺少 {file.name}')
        file.parent.mkdir(parents=True,exist_ok=True)
        request=urllib.request.Request(url,headers={'User-Agent':'shuangti-package/'+VERSION})
        with urllib.request.urlopen(request,timeout=90) as r:
            raw=r.read(180*1024*1024)
        if hashlib.sha256(raw).hexdigest()!=expected:
            raise ValueError(f'下载校验失败 {file.name}')
        with file.open('xb') as f:
            f.write(raw)
    if file.is_symlink() or digest(file)!=expected:
        raise ValueError(f'缓存校验失败 {file.name}')
    return file

def runtime(platform,cache,offline):
    suffix,sha=PLATFORMS[platform]
    filename=f'node-{NODE}-{suffix}'
    raw=pinned('https://nodejs.org/dist/'+NODE+'/'+filename,cache/filename,sha,offline)
    if platform=='windows-x64':
        prefix=filename.removesuffix('.zip')+'/'
        with zipfile.ZipFile(raw) as z:
            return {k:z.read(prefix+k) for k in ('node.exe','LICENSE')}
    prefix=filename.removesuffix('.tar.gz')+'/'
    with tarfile.open(raw,'r:gz') as z:
        return {k.split('/')[-1]:z.extractfile(prefix+k).read() for k in ('bin/node','LICENSE')}

def copilot(cache,offline):
    assets={}
    for name,sha in COPILOT_HASHES.items():
        url=(f'https://codeload.github.com/logancyang/obsidian-copilot/zip/refs/tags/{COPILOT}' if name=='source.zip' else
             f'https://github.com/logancyang/obsidian-copilot/releases/download/{COPILOT}/{name}')
        cache_path=pinned(url,cache/'official-copilot'/name,sha,offline)
        assets[name]=cache_path.read_bytes()
        if name=='source.zip':
            with zipfile.ZipFile(cache_path) as src:
                assets['LICENSE']=src.read(f'obsidian-copilot-{COPILOT}/LICENSE')
    manifest=json.loads(assets['manifest.json'])
    if manifest.get('version')!=COPILOT or manifest.get('id')!='copilot':
        raise ValueError('Copilot manifest')
    return assets

def metadata(value):
    return (json.dumps(value,ensure_ascii=False,indent=2)+'\n').encode()

def note(edition):
    teacher=edition=='teacher'
    first=('确认仓库来源后，启用 **双提工作台** 和 **Copilot** 两个插件。\\n\\n'
           '1. **先试用**　选联席老师或主讲老师，点示例姓名，确认课程。里面的师生都是虚构的。\\n'
           '2. **进入机构**　点「连接机构」，填管理员给的 HTTPS 地址。选择身份，再用账号和一次性邀请码设置密码。\\n'
           '3. **开始上课**　联席拖入 ClassIn 文件夹或 ZIP，也可以粘贴企业微信截图。主讲只读学生档案，可以派任务和接收反馈。\\n\\n'
           '若不使用智能助手，可以停用 Copilot。AI 服务和代理程序需要自行配置，工作台不附带个人密钥。'
           if teacher else
           '确认仓库来源后，启用 **双提主控台** 插件。\\n\\n'
           '1. **本机试用**　首次打开会自动填入开通码，请设置管理员密码。本机正式库默认为空。\\n'
           '2. **配置课程**　先开学期，再邀请老师、建班、分配学生。转交沿用原学生档案。\\n'
           '3. **机构协作**　连接已部署的统一 HTTPS 服务，所有老师使用同一地址。'
           '本机联调可在命令面板选择「复制本机联调地址」，让同一台电脑上的教师端连接。\\n\\n'
           '本机服务随 Obsidian 启停。机构长期使用请部署独立服务，备份时保留整个私有资料目录。')
    cmd='打开双提工作台' if teacher else '打开双提主控台'
    text=(f'# {EDITIONS[edition]}\\n\\n{first}\\n\\n'
          f'若没有自动打开，请按 Ctrl / ⌘ + P，搜索「{cmd}」。\\n\\n'
          '在工作台左下角设置里可以查看使用说明、切换米色、海蓝或夜间外观、回看历史学期。\\n\\n'
          +('收到新版提醒后，保存工作并点 **更新**，工作台会自动重新载入。首次从 beta.1 升级时，请先关闭旧库，在新版选择身份页点「软件更新 → 升级旧仓库」，选中原文件夹。\\n\\n' if teacher else '')+
          '**请从下载页转发全新安装包。** 使用后的仓库可能含私人资料，请勿分发。\\n\\n'
          f'[使用手册](https://cecilwwww-cmd.github.io/shuangti/guide/) · [下载与更新](https://cecilwwww-cmd.github.io/shuangti/download/) · v{VERSION}\\n')
    return text.replace('\\n','\n').encode()

def workspace():
    def leaf(key,kind,**state):
        return dict(id=key,type='leaf',state=dict(type=kind,state=state))
    return {'main':{'id':'main','type':'split','direction':'vertical','children':[
          {'id':'welcome','type':'tabs','children':[leaf('start','markdown',file='00 从这里开始.md',mode='preview')]}]},
          'left':{'id':'left','type':'split','direction':'horizontal','width':230,'collapsed':True,
                  'children':[{'id':'tree','type':'tabs','children':[leaf('files','file-explorer')]}]},
          'right':{'id':'right','type':'split','direction':'horizontal','width':414,'collapsed':True,'children':[]},
          'active':'start','lastOpenFiles':[]}

def common_files():
    result={f:(ROOT/'plugin'/f).read_bytes() for f in ['manifest.json','main.js','styles.css','start.cjs','updates.cjs','upgrade.cjs']}
    result.update({f:(ROOT/f).read_bytes() for f in ['LICENSE','THIRD_PARTY.md']})
    if json.loads(result['manifest.json'])['version']!=VERSION:
        raise ValueError('package and plugin versions differ')
    # A local experiment or stray file with an allowed suffix must not travel
    # with a distribution built from a checkout.
    tracked=None
    if (ROOT/'.git').exists():
        paths=subprocess.check_output(['git','ls-files','-z'],cwd=ROOT)
        tracked=set(paths.decode('utf8').split(chr(0)))
    for folder,exts in SUFFIXES.items():
        for p in sorted((ROOT/folder).rglob('*')):
            rel=p.relative_to(ROOT)
            if p.is_symlink() or not p.resolve().is_relative_to((ROOT/folder).resolve()):
                raise ValueError('Unexpected path')
            if p.is_dir() or p.suffix not in exts:
                continue
            if any(x.startswith('.') or '.local.' in x for x in rel.parts) or 'node_modules' in rel.parts:
                raise ValueError('Unexpected file '+str(rel))
            if tracked is not None and rel.as_posix() not in tracked:
                raise ValueError('Untracked distribution file in '+folder)
            if p.suffix=='.png' and (p.stem.removesuffix('-night') not in SHOTS or p.parent!=ROOT/'manual/images'):
                raise ValueError('Not an approved demo screenshot '+str(rel))
            result[rel.as_posix()]=p.read_bytes()
    if not all('manual/images/'+x+suffix+'.png' in result for x in SHOTS for suffix in ('','-night')):
        raise ValueError('Manual screenshots are missing')
    result['program.json']=program_index(result)
    return result

def program_index(files):
    return metadata({'version':VERSION, 'files':{
        k:hashlib.sha256(v).hexdigest() for k,v in sorted(files.items()) if k!='program.json'
    }})

def patch_filename():
    return f'shuangti-teacher-update-v{VERSION}.stupdate'

def teacher_patch(base):
    # The envelope contains the same allowlisted first-party program as the teacher ZIP.
    # No vault, engine, user configuration, Copilot, attachments or database is accepted.
    payload={'format':1, 'version':VERSION, 'runtime':NODE,
             'files':{k:base64.b64encode(v).decode('ascii') for k,v in sorted(base.items())}}
    raw=json.dumps(payload,ensure_ascii=True,separators=(',',':')).encode('utf-8')
    data=gzip.compress(raw,compresslevel=9,mtime=0)
    if len(raw)>48*1024*1024 or len(data)>24*1024*1024:
        raise ValueError('Teacher update exceeds client limits')
    return data

def write_zip(file,edition,platform,base,engine,addon):
    tree={
      '00 从这里开始.md':note(edition),
      '.obsidian/community-plugins.json':metadata(['shuangti-sync']+(['copilot'] if edition=='teacher' else [])),
      '.obsidian/app.json':metadata({'readableLineLength':True,'showInlineTitle':False}),
      '.obsidian/workspace.json':metadata(workspace()),
      PLUGIN+'flavor.json':metadata({'edition':edition,'platform':platform}),
    }
    tree.update({PLUGIN+k:v for k,v in base.items()})
    tree.update({PLUGIN+'runtime/'+k:v for k,v in engine.items()})
    if edition=='teacher':
        tree.update({'.obsidian/plugins/copilot/'+k:v for k,v in addon.items()})
    else:
        manifest=json.loads(tree[PLUGIN+'manifest.json'])
        manifest['name']='双提主控台'
        tree[PLUGIN+'manifest.json']=metadata(manifest)
        tree[PLUGIN+'program.json']=program_index({**base,'manifest.json':tree[PLUGIN+'manifest.json']})
    prefix=EDITIONS[edition]+'/'
    with zipfile.ZipFile(file,'w') as out:
        for name,blob in sorted(tree.items()):
            entry=zipfile.ZipInfo(prefix+name,(2026,12,31,0,0,0))
            entry.create_system=3
            entry.external_attr=(0o100755 if name.endswith(('/node','/node.exe')) else 0o100644)<<16
            stored=name.endswith(('.zip','.woff2','.png'))
            out.writestr(entry,blob,compress_type=zipfile.ZIP_STORED if stored else zipfile.ZIP_DEFLATED,compresslevel=None if stored else 6)
    with zipfile.ZipFile(file) as out:
        if out.testzip() or len(out.namelist())!=len(tree):
            raise ValueError('Zip integrity check failed')
        for name in engine:
            info=out.getinfo(prefix+PLUGIN+'runtime/'+name)
            if name=='node' and not ((info.external_attr>>16)&0o111):
                raise ValueError('Missing executable mode')
    print(f'OK  {file.name}  {file.stat().st_size/1048576:.1f} MiB',flush=True)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--runtime-cache',type=Path,default=ROOT/'.cache')
    parser.add_argument('--out',type=Path,default=ROOT/'dist/downloads')
    parser.add_argument('--offline',action='store_true')
    parser.add_argument('--platform',choices=list(PLATFORMS))
    args=parser.parse_args()
    cache=args.runtime_cache
    dest=args.out
    dest.mkdir(parents=True,exist_ok=True)
    base=common_files()
    addon=copilot(cache,args.offline)
    checks=[]
    for platform in [args.platform] if args.platform else PLATFORMS:
        engine=runtime(platform,cache,args.offline)
        for edition in EDITIONS:
            file=dest/f'shuangti-{edition}-{platform}-v{VERSION}.zip'
            write_zip(file,edition,platform,base,engine,addon)
            checks.append(digest(file)+'  '+file.name+'\n')
    patch=dest/patch_filename()
    patch.write_bytes(teacher_patch(base))
    print('OK ',patch.name,flush=True)
    checks.append(digest(patch)+'  '+patch.name+'\n')
    (dest/'SHA256SUMS.txt').write_text(''.join(sorted(checks)),encoding='utf8',newline='\n')

if __name__=='__main__':
    main()
