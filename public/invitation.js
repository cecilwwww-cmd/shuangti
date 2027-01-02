import { ROLE } from './base.js';

const download='https://cecilwwww-cmd.github.io/shuangti/download/';
export const teacherRoles=config=>Array.isArray(config.roles)&&config.roles.includes('leader')?
  ['assistant','lead','leader']:['assistant','lead'];
const localHosts=['localhost','127.0.0.1','[::1]'];
const cloudPattern=/^(?:STC1-[A-Za-z0-9_-]{40,180}|STL1-[A-Za-z0-9_-]{280,2020})$/;
const invalidTarget='无法确认当前机构，请重新连接后再试。';
const invalidText='没有认出这份邀请。请只粘贴一位老师的完整邀请，或分项填写。';
const demoHeading='双提工作台 · 仅限本机体验';
const localHeading='双提工作台 · 仅限本机联调';
const heading='双提工作台 · 教师邀请';

function addressTarget(raw){
  let u;
  try {u=new URL(raw);}catch{}
  const local=u && localHosts.includes(u.hostname);
  if(!u || !/^https?:\/\/[^/?#\\\s]+\/?$/i.test(raw) || u.username || u.password ||
    (!local && u.protocol!=='https:'))throw new Error('邀请中的机构地址有误，请向管理员核对。');
  return {mode:local?'local':'https',address:u.origin,cloudCode:''};
}

// A desktop cloud connection also uses a loopback URL. Its identity is the
// connection code supplied by the running service, never the temporary port.
export function invitationTarget(config){
  if(config?.app!=='shuangti' || typeof config.demo!=='boolean')throw new Error(invalidTarget);
  if(config.demo)return {mode:'demo',address:'',cloudCode:''};
  if(config.accounts?.length)throw new Error(invalidTarget);
  if(config.cloudCode){
    if(!cloudPattern.test(config.cloudCode))throw new Error(invalidTarget);
    return {mode:'cloud',cloudCode:config.cloudCode,address:''};
  }
  return addressTarget(location.origin);
}

export function sameTarget(a,b){
  return a.mode===b.mode && a.address===b.address && a.cloudCode===b.cloudCode;
}

export function accountName(raw){
  const name=raw.trim().toLowerCase();
  if(!/^[a-z0-9_.@-]{2,48}$/.test(name))throw new Error('账号应为 2 至 48 位，可用字母、数字和 . _ @ -。');
  return name;
}

export function invitationCode(raw){
  const value=raw.replace(/\s/g,'').toUpperCase();
  if(!/^[0-9A-F]{30}$/.test(value))throw new Error('邀请码应为 30 位。要粘贴整条消息，请点「粘贴完整邀请」。');
  return value;
}

export function formatInvitation(target,{user,code,expiresAt}){
  const time=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',
    day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(new Date(expiresAt));
  const {mode,address,cloudCode}=target;
  return [
    mode==='demo'?demoHeading:mode==='local'?localHeading:heading,
    '官网下载：'+download,
    mode==='cloud'?'机构连接码：'+cloudCode:mode==='https'?'机构地址：'+address:
      mode==='local'?'本机地址：'+address:'',
    '身份：'+ROLE[user.role],
    '账号：'+user.username,
    '一次性邀请码：'+code,
    '有效期至：'+time+'（北京时间）',
    mode==='demo'?'此为示例账号，不能加入正式机构。':
      mode==='local'?'请在同一台电脑上打开本机地址，选择身份，点「首次注册或重置密码」。':
      '打开双提教师端，点「连接机构」，粘贴这条邀请，按提示设置密码。',
    '仅供本人使用，请勿转发。'
  ].filter(Boolean).join('\n');
}

// Parse only labelled fields. Do not infer a role, pick one of several codes,
// or follow links in a message. Support the first release's spaced labels too.
export function parseInvitation(text){
  if(typeof text!=='string' || text.length>4096)throw new Error(invalidText);
  const bad=()=>{throw new Error(invalidText);};
  let role,username,code,target,header,expires,official;
  for(const item of text.split(/\r\n?|\n/)){
    const line=item.trim();
    if(!line)continue;
    if(line===demoHeading || /仅供本机试用|此为示例账号/.test(line))throw new Error('这是一份本机体验邀请。请向管理员索取正式邀请。');
    if(line===heading || line===localHeading){
      if(header)bad();
      header=line;
      continue;
    }
    const oldRole=line.match(/^双提工作台\s*·\s*(联席老师|主讲老师|组长)$/);
    const field=line.match(/^(身份|账号|登录账号|一次性邀请码|邀请码|机构连接码|机构地址|本机地址|官网下载|有效期至)(?:\s*[:：]\s*|\s+)(.+)$/);
    if(oldRole || field?.[1]==='身份'){
      if(role)bad();
      const label=oldRole?.[1]||field[2];
      role=['联席','联席老师'].includes(label)?'assistant':['主讲','主讲老师'].includes(label)?'lead':label==='组长'?'leader':null;
      if(!role)bad();
    }else if(field?.[1]==='账号'||field?.[1]==='登录账号'){
      if(username)bad();
      username=accountName(field[2]);
    }else if(field?.[1]==='一次性邀请码'||field?.[1]==='邀请码'){
      if(code)bad();
      code=invitationCode(field[2]);
    }else if(field?.[1]==='机构连接码'){
      if(target || !cloudPattern.test(field[2]))bad();
      target={mode:'cloud',cloudCode:field[2],address:''};
    }else if(field?.[1]==='机构地址'||field?.[1]==='本机地址'||/^https?:\/\//i.test(line)){
      if(target)bad();
      target=addressTarget(field?.[2]||line);
      if(field && (field[1]==='本机地址')!==(target.mode==='local'))bad();
    }else if(field?.[1]==='官网下载'){
      if(official || field[2]!==download)bad();
      official=true;
    }else if(field?.[1]==='有效期至'){
      if(expires || !/^\d{4}[/-]\d{1,2}[/-]\d{1,2}\s+\d{1,2}:\d\d(?::\d\d)?(?:（北京时间）)?$/.test(field[2]))bad();
      expires=true;
    }else if(![
      '请在同一台电脑上打开本机地址，选择身份，点「首次注册或重置密码」。',
      '打开双提教师端，点「连接机构」，粘贴这条邀请，按提示设置密码。',
      '选择对应身份，点击「首次使用或重置密码」设置自己的密码。',
      '仅供本人使用，请勿转发。'
    ].includes(line))bad();
  }
  if(!role || !username || !code || !target)bad();
  if(header && (header===localHeading)!==(target.mode==='local'))bad();
  return {role,username,code,...target};
}

export function verifiedInvitation(text,target,role){
  const invitation=parseInvitation(text);
  if(invitation.mode==='local'&&target.mode!=='local')throw new Error('这是本机练习邀请，其他电脑无法使用。请管理员先连接机构，再发一份正式邀请。');
  if(!sameTarget(target,invitation))throw new Error('这份邀请与当前机构不符。请点「连接机构」，核对后重新连接。');
  if(role && invitation.role!==role)throw new Error('这份邀请属于'+ROLE[invitation.role]+'。请先切换身份。');
  return invitation;
}
