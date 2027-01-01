'use strict';
// Produce both the standalone offline manual and a static download site.
// No credentials, upload, service configuration or production data involved.
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {version}=require('../package.json');
const root=path.resolve(__dirname,'..');
const manual=path.join(root,'manual');
const dist=path.join(root,'dist');
const downloads=path.join(dist,'downloads');
const pdf='shuangti-manual-v'+version+'.pdf';
const read=file=>fs.readFileSync(file,'utf8');
const hash=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const pdfPath=path.join(dist,pdf);
if(!fs.existsSync(pdfPath))throw Error('请先用 tests/manual-browser.cjs 生成 '+pdf);
const sums=path.join(downloads,'SHA256SUMS.txt');
const entries=read(sums).trim().split(/\r?\n/).filter(row=>!row.endsWith('  '+pdf));
const patch='shuangti-teacher-update-v'+version+'.stupdate';
const patchPath=path.join(downloads,patch);
const sha256=hash(patchPath);
if(entries.length!==7 || !entries.includes(sha256+'  '+patch))throw Error('需要本次构建的六个系统安装包和对应的教师端更新程序。');
const {history}=require('./history.cjs');
const feed={format:1,version,history:history.slice(0,12),teacher:{sha256,bytes:fs.statSync(patchPath).size}};
fs.copyFileSync(pdfPath,path.join(downloads,pdf));
entries.push(hash(pdfPath)+'  '+pdf);
fs.writeFileSync(sums,entries.sort().join('\n')+'\n');

const files=['index.html','home.html','download.html','home.css','manual.css','mark.svg',
  'history.js','guide.js','manual.js','home.js','release.js'];
const images=['home','terms','boards','profile','chapters','qa','assessment','tasks','lead','admin'];
for(const name of images) for(const palette of ['','-night'])files.push('images/'+name+palette+'.png');
for(const mode of ['manual','site']){
  const folder=path.join(dist,mode);
  const output=new Set([...files,'guide.html','.nojekyll','images']);
  if(mode==='site')output.add('updates.json');
  if(mode==='site')for(const route of ['guide','download']){
    output.add(route);
    output.add(route+'/index.html');
  }
  fs.mkdirSync(path.join(folder,'images'),{recursive:true});
  for(const rel of fs.readdirSync(folder,{recursive:true})){
    const local=String(rel).split(path.sep).join('/');
    if(!output.has(local)||fs.lstatSync(path.join(folder,rel)).isSymbolicLink()){
      throw Error('请为站点准备一个只包含发行资源的新目录。');
    }
  }
  for(const rel of files){
    const source=path.join(manual,rel);
    if(!fs.lstatSync(source).isFile()||fs.realpathSync(source)!==source)throw Error('无效的手册文件 '+rel);
    fs.copyFileSync(source,path.join(folder,rel));
  }
  execFileSync(process.execPath,[path.join(root,'tests','manual-release.cjs'),folder,'--require-images',
    '--downloads',downloads,...(mode==='site'?['--online']:[])],{stdio:'inherit'});
  if(mode==='site'){
    fs.writeFileSync(path.join(folder,'.nojekyll'),'');
    fs.writeFileSync(path.join(folder,'updates.json'),JSON.stringify(feed,null,2)+'\n');
  }
}
