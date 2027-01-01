"""Build Obsidian vault archives from named program files and pinned upstream archives.
Python 3.11+. No reading from an installed vault, a home folder or a production data directory.
"""
from pathlib import Path
import argparse
import gzip
import base64
import hashlib
import json
import re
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
SHOTS = {'home','terms','boards','profile','chapters','qa','assessment','tasks','assignment','lead','admin'}
PLUGIN_FILES = ('manifest.json','main.js','styles.css','start.cjs','updates.cjs','upgrade.cjs')
ROOT_FILES = {*PLUGIN_FILES,'LICENSE','THIRD_PARTY.md','program.json'}
REQUIRED = ROOT_FILES | {'server/index.cjs','server/db.cjs','server/backup.cjs',
                         'public/index.html','public/main.js','manual/index.html'}
MIB = 1024 * 1024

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
           '1. **选择身份**　联席老师、主讲老师和组长共用教师端。想先试用，点「三人演练」即可同时打开组长、主讲和联席的虚拟班级。\\n'
           '2. **进入机构**　点「连接机构」，粘贴管理员发来的完整邀请。核对机构和身份，设置密码后点「激活并登录」。若提示登记新设备，请等管理员批准。已有账号可直接登录。\\n'
           '3. **开始上课**　联席拖入 ClassIn 文件夹或 ZIP，也可以粘贴企业微信截图。主讲只读学生档案，可以派任务和接收反馈。\\n\\n'
           '若不使用智能助手，可以停用 Copilot。AI 服务和代理程序需要自行配置，工作台不附带个人密钥。'
           if teacher else
           '确认仓库来源后，启用 **双提主控台** 插件。\\n\\n'
           '1. **本机试用**　首次打开会自动填入开通码，请设置管理员密码。本机正式库默认为空。\\n'
           '2. **配置课程**　先开学期，再邀请老师、建班、分配学生。转交沿用原学生档案。\\n'
           '3. **机构协作**　点「连接机构」，使用机构连接码或已部署服务的 HTTPS 地址。按提示登记设备，批准教师的新设备。'
           '本机联调可在命令面板选择「复制本机联调地址」，让同一台电脑上的教师端连接。\\n\\n'
           '本机服务随 Obsidian 启停。机构长期使用请部署独立服务，备份时保留整个私有资料目录。')
    cmd='打开双提工作台' if teacher else '打开双提主控台'
    text=(f'# {EDITIONS[edition]}\\n\\n{first}\\n\\n'
          f'若没有自动打开，请按 Ctrl / ⌘ + P，搜索「{cmd}」。\\n\\n'
          '在工作台左下角设置里可以查看使用说明、切换米色、海蓝或夜间外观、回看历史学期。\\n\\n'
          +('使用 v2.1.0-beta.2 或更新的教师端时，保存工作并点 **更新**。重新载入后，在原仓库登录即可。\\n\\n' if teacher else
            '旧主控台请先按下方步骤升级一次。从 v2.1.0 起，收到后续版本提醒时，先备份并保存工作，再点 **更新**。v2.1.0 机构服务可直接使用，beta.2 机构服务需另行升级到 v2.1.0 才能使用组长功能。\\n\\n')+
          f'**升级旧仓库**　先备份、保存工作并关闭旧仓库。在同一设备的新版{EDITIONS[edition]}中，打开「软件更新 → 升级旧仓库」，或按 Ctrl / ⌘ + P 搜索「升级旧仓库」。选择原文件夹，完成后回到原仓库使用。支持 v2.1.0-beta.1 起的同类仓库。\\n\\n'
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
    # A local experiment or stray file with an allowed suffix must not travel
    # with a distribution built from a checkout.
    tracked=None
    if (ROOT/'.git').exists():
        paths=subprocess.check_output(['git','ls-files','-z'],cwd=ROOT)
        tracked=set(paths.decode('utf8').split(chr(0)))
    def read(file):
        name=file.relative_to(ROOT).as_posix()
        if tracked is not None and name not in tracked:
            raise ValueError('Untracked distribution file '+name)
        if file.resolve()!=file or not file.is_file() or not 0<file.stat().st_size<=8*MIB:
            raise ValueError('Invalid distribution file '+name)
        return file.read_bytes()
    result={f:read(ROOT/'plugin'/f) for f in PLUGIN_FILES}
    result.update({f:read(ROOT/f) for f in ['LICENSE','THIRD_PARTY.md']})
    for folder,exts in SUFFIXES.items():
        for p in sorted((ROOT/folder).rglob('*')):
            rel=p.relative_to(ROOT)
            if p.is_symlink() or not p.resolve().is_relative_to((ROOT/folder).resolve()):
                raise ValueError('Unexpected path')
            if p.is_dir() or p.suffix not in exts:
                continue
            if any(x.startswith('.') or '.local.' in x for x in rel.parts) or 'node_modules' in rel.parts:
                raise ValueError('Unexpected file '+str(rel))
            if p.suffix=='.png' and (p.stem.removesuffix('-night') not in SHOTS or p.parent!=ROOT/'manual/images'):
                raise ValueError('Not an approved demo screenshot '+str(rel))
            result[rel.as_posix()]=read(p)
    if not all('manual/images/'+x+suffix+'.png' in result for x in SHOTS for suffix in ('','-night')):
        raise ValueError('Manual screenshots are missing')
    result['program.json']=program_index(result)
    validate_program(result)
    return result

def validate_program(files,edition='teacher'):
    """Match the published beta.2 allowlist before creating any ZIP or update."""
    if len(files)>1024 or not REQUIRED.issubset(files):
        raise ValueError('Missing program files or too many entries')
    seen={}
    for name,blob in files.items():
        parts=name.split('/')
        if (len(name)>200 or len(parts)>8 or not 0<len(blob)<=8*MIB or
                (name not in ROOT_FILES and Path(name).suffix not in SUFFIXES.get(parts[0],()))):
            raise ValueError('Incompatible update file '+name)
        for i,part in enumerate(parts):
            if (not re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9_.-]{0,94}',part) or part.endswith('.') or
                    re.match(r'(?:con|prn|nul|aux|com\d|lpt\d|node_modules|data|runtime)(?:\.|$)',part,re.I)):
                raise ValueError('Incompatible update path '+name)
            key='/'.join(parts[:i+1])
            entry=key+('/' if i<len(parts)-1 else '')
            if seen.setdefault(key.lower(),entry)!=entry:
                raise ValueError('Conflicting update path '+name)
    manifest=json.loads(files['manifest.json'])
    expected_name='双提工作台' if edition=='teacher' else EDITIONS[edition]
    if (manifest.get('id')!='shuangti-sync' or manifest.get('name')!=expected_name or
            manifest.get('version')!=VERSION or files['program.json']!=program_index(files)):
        raise ValueError(f'{edition} manifest or program index mismatch')
    if not re.search(r"^export\s+const\s+VERSION\s*=\s*['\"]"+re.escape(VERSION)+r"['\"]",
                     files['public/base.js'].decode(),re.M):
        raise ValueError('Client and package versions differ')
    for name,assignment in [('manual/release.js','window.ST_MANUAL'),('manual/history.js','window.ST_CHANGELOG')]:
        _,_,body=files[name].decode().partition(assignment)
        value=json.loads(body.strip().removeprefix('=').strip().removesuffix(';'))
        if (value[0] if isinstance(value,list) else value).get('version')!=VERSION:
            raise ValueError('Manual and package versions differ')
    if b'cloud.cjs' in files['main.js'] and 'server/cloud.cjs' not in files:
        raise ValueError('Missing server/cloud.cjs')

def program_index(files):
    return metadata({'version':VERSION, 'files':{
        k:hashlib.sha256(v).hexdigest() for k,v in sorted(files.items()) if k!='program.json'
    }})

def edition_files(base,edition):
    """The ZIP and its update must use the very same manifest and file inventory."""
    if edition not in EDITIONS:
        raise ValueError('Unknown edition')
    if edition=='teacher':
        return base
    manifest=json.loads(base['manifest.json'])
    manifest['name']=EDITIONS[edition]
    files={**base,'manifest.json':metadata(manifest)}
    files['program.json']=program_index(files)
    validate_program(files,edition)
    return files

def patch_filename(edition='teacher'):
    if edition not in EDITIONS:
        raise ValueError('Unknown edition')
    return f'shuangti-{edition}-update-v{VERSION}.stupdate'

def patch_content(base,edition='teacher'):
    # beta.2 understands the original teacher envelope without an edition field.
    # No vault, engine, user configuration, Copilot, attachments or database is accepted.
    files=edition_files(base,edition)
    payload={'format':1, 'version':VERSION, 'runtime':NODE}
    if edition=='control':
        payload['edition']=edition
    payload['files']={k:base64.b64encode(v).decode('ascii') for k,v in sorted(files.items())}
    return json.dumps(payload,ensure_ascii=True,separators=(',',':')).encode('utf-8')

def build_patch(base,edition):
    raw=patch_content(base,edition)
    data=gzip.compress(raw,compresslevel=9,mtime=0)
    if len(raw)>48*MIB or len(data)>24*MIB:
        raise ValueError(f'{edition} update exceeds client limits')
    return data

def write_zip(file,edition,platform,base,engine,addon):
    tree={
      '00 从这里开始.md':note(edition),
      '.obsidian/community-plugins.json':metadata(['shuangti-sync']+(['copilot'] if edition=='teacher' else [])),
      '.obsidian/app.json':metadata({'readableLineLength':True,'showInlineTitle':False}),
      '.obsidian/workspace.json':metadata(workspace()),
      PLUGIN+'flavor.json':metadata({'edition':edition,'platform':platform}),
    }
    tree.update({PLUGIN+k:v for k,v in edition_files(base,edition).items()})
    tree.update({PLUGIN+'runtime/'+k:v for k,v in engine.items()})
    if edition=='teacher':
        tree.update({'.obsidian/plugins/copilot/'+k:v for k,v in addon.items()})
    prefix=EDITIONS[edition]+'/'
    with zipfile.ZipFile(file,'w') as out:
        for name,blob in sorted(tree.items()):
            entry=zipfile.ZipInfo(prefix+name,(2027,1,2,0,0,0))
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
    updates={edition:build_patch(base,edition) for edition in EDITIONS}
    addon=copilot(cache,args.offline)
    checks=[]
    for platform in [args.platform] if args.platform else PLATFORMS:
        engine=runtime(platform,cache,args.offline)
        for edition in EDITIONS:
            file=dest/f'shuangti-{edition}-{platform}-v{VERSION}.zip'
            write_zip(file,edition,platform,base,engine,addon)
            checks.append(digest(file)+'  '+file.name+'\n')
    for edition,update in updates.items():
        patch=dest/patch_filename(edition)
        patch.write_bytes(update)
        print('OK ',patch.name,flush=True)
        checks.append(digest(patch)+'  '+patch.name+'\n')
    (dest/'SHA256SUMS.txt').write_text(''.join(sorted(checks)),encoding='utf8',newline='\n')

if __name__=='__main__':
    main()
