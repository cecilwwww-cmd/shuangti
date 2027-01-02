"""Verify installers against the source and the pinned, offline upstream cache."""
import argparse
import io
import gzip
import hashlib
import json
from pathlib import Path
import struct
from zipfile import ZipFile
import package as build


def require(condition, msg):
    if not condition:
        raise ValueError(msg)


def architecture(program, platform):
    if platform=='windows-x64':
        require(program[:2]==b'MZ','Expected a Windows PE')
        start=struct.unpack_from('<I',program,60)[0]
        require(program[start:start+4]==b'PE\x00\x00','Invalid PE signature')
        require(struct.unpack_from('<H',program,start+4)[0]==0x8664,'Expected x86-64')
    else:
        magic,cpu,subtype,kind=struct.unpack_from('<IIII',program)
        require(magic==0xfeedfacf and kind==2,'Expected an executable Mach-O 64')
        target=0x100000c if platform=='macos-arm64' else 0x1000007
        require(cpu==target,'Unexpected Mac processor architecture')


def check(file, edition, platform, base, runtime, cp, assistant):
    teacher=edition=='teacher'
    app_id='.obsidian/plugins/copilot/'
    plugin=build.PLUGIN
    root=build.EDITIONS[edition]+'/'
    expected={
        '00 从这里开始.md':build.note(edition),
        '.obsidian/community-plugins.json':build.metadata(['shuangti-sync']+(['copilot'] if teacher else [])),
        '.obsidian/app.json':build.metadata({'readableLineLength':True,'showInlineTitle':False}),
        '.obsidian/workspace.json':build.metadata(build.workspace()),
        plugin+'flavor.json':build.metadata({'edition':edition,'platform':platform}),
        **{plugin+k:v for k,v in base.items()},
        **{plugin+'runtime/'+k:v for k,v in runtime.items()},
    }
    if teacher:
        expected.update({app_id+k:v for k,v in cp.items()})
        expected.update({plugin+'runtime/'+k:v for k,v in assistant.items()})
    else:
        m=json.loads(base['manifest.json'])
        m['name']=build.EDITIONS[edition]
        expected[plugin+'manifest.json']=build.metadata(m)
        expected[plugin+'program.json']=build.program_index({**base,'manifest.json':expected[plugin+'manifest.json']})
    with ZipFile(file) as archive:
        names=archive.namelist()
        require(len(names)==len(set(names)) and set(names)=={root+p for p in expected},'Unexpected file list')
        for rel,source in expected.items():
            name=root+rel
            info=archive.getinfo(name)
            executable=rel.removeprefix(plugin+'runtime/') in {'node','node.exe','opencode','opencode.exe'}
            mode=0o100755 if executable else 0o100644
            require(info.file_size==len(source) and info.external_attr>>16==mode,'Wrong size or file mode')
            if executable:
                architecture(source,platform)
                with archive.open(info) as stream:
                    require(hashlib.file_digest(stream,'sha256').digest()==hashlib.sha256(source).digest(),
                            'Executable content mismatch')
            else:
                require(archive.read(info)==source,'Content mismatch')
        if teacher:
            with ZipFile(io.BytesIO(archive.read(root+app_id+'source.zip'))) as upstream:
                require(upstream.testzip() is None,'Copilot source is corrupt')
        print('OK',file.name, len(names),'entries',flush=True)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--runtime-cache',type=Path,default=build.ROOT/'.cache')
    parser.add_argument('--opencode-cache',type=Path,default=build.OPENCODE_CACHE)
    parser.add_argument('--out',type=Path,default=build.ROOT/'dist/downloads')
    args=parser.parse_args()
    cache=args.runtime_cache
    base=build.common_files()
    cp=build.copilot(cache,True)
    filenames=set()
    for platform in build.PLATFORMS:
        runtime=build.runtime(platform,cache,True)
        assistant=build.opencode(platform,args.opencode_cache,True,base)
        for edition in build.EDITIONS:
            file=args.out/f'shuangti-{edition}-{platform}-v{build.VERSION}.zip'
            check(file,edition,platform,base,runtime,cp,assistant)
            filenames.add(file.name)
        del assistant
    for edition in build.EDITIONS:
        name=build.patch_filename(edition)
        filenames.add(name)
        require((args.out/name).stat().st_size<=24*build.MIB,f'Compressed {edition} update too large')
        with gzip.open(args.out/name,'rb') as stream:
            payload=stream.read(48*build.MIB+1)
        require(len(payload)<=48*build.MIB and payload==build.patch_content(base,edition),f'Invalid {edition} program update')
        envelope=json.loads(payload)
        require(('edition' not in envelope if edition=='teacher' else envelope.get('edition')=='control'),
                f'Unexpected edition in {name}')
    manual=f'shuangti-manual-v{build.VERSION}.pdf'
    if (args.out/manual).exists():
        filenames.add(manual)
        pdf=(args.out/manual).read_bytes()
        require(pdf.startswith(b'%PDF-') and b'file:///' not in pdf,'Invalid PDF or local link')
    items=(args.out/'SHA256SUMS.txt').read_text('utf8').splitlines()
    require(sorted(items)==sorted(build.digest(args.out/name)+'  '+name for name in filenames),'Checksums')
    require({item.name for item in args.out.iterdir()}==filenames|{'SHA256SUMS.txt'},'Unexpected distribution file')
    print('Verified',len(filenames),'assets and checksums')


if __name__=='__main__':
    main()
