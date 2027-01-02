#!/usr/bin/env bash
# Install only the teacher listener, alongside the existing Shuangti service.
set -Eeuo pipefail
umask 077
export LC_ALL=C PATH=/usr/sbin:/usr/bin:/sbin:/bin
unset NODE_OPTIONS NODE_PATH LD_PRELOAD
die(){ printf '%s\n' "$1" >&2; exit 1; }
[[ $EUID == 0 ]] || die '请在自己的腾讯云管理员终端执行。'
[[ $# -eq 2 ]] || die '需要从已核验的机构连接信息提供服务器 IPv4 和 SSH 主机公钥指纹。'
host=$1
pin=$2
src=$(cd -- "$(dirname -- "$0")" && pwd -P)
unit=shuangti-teacher.service
dir=/opt/shuangti/teacher
conf=/etc/shuangti-teacher
node=/opt/shuangti/current/bin/node
system=/etc/systemd/system/$unit
signer=/etc/ssh/ssh_host_ed25519_key
[[ -x $node && -f "$signer.pub" && -f $signer ]] || die '请在原来的机构服务器上开通。'
[[ $(ssh-keygen -lf "$signer.pub" -E sha256 | awk '{print $2}') == "$pin" ]] || die '服务器身份与本机记录不一致，已停止。'
"$node" -e 'const a=process.argv[1];if(!require("net").isIPv4(a)||/^(0|127)\./.test(a)||Number(process.versions.node.split(".")[0])<24)process.exit(1)' "$host" || die '需要有效的机构公网 IPv4 和 Node 24。'
for bin in ss systemctl openssl curl ssh-keygen flock sha256sum systemd-analyze; do
  command -v "$bin" >/dev/null || die '原机缺少运行组件。'
done
exec 9>/run/lock/shuangti-teacher-install.lock
flock -n 9 || die '正在开通，请勿重复执行。'
systemctl is-active --quiet shuangti.service || die '原双提服务未启动，未改动任何教学数据。'
curl --noproxy '*' -fsS --max-time 10 http://127.0.0.1:4317/api/config | "$node" -e '
const c=JSON.parse(require("fs").readFileSync(0,"utf8"));
if(c.app!=="shuangti"||c.demo!==false||c.accounts?.length!==0||!["leader","assistant","lead","admin"].every(r=>c.roles?.includes(r)))process.exit(1)
' || die '请先核对现有双提机构服务，需正式版 v2.1.0。'
for file in gateway.cjs service.cjs "$unit"; do
  [[ -f "$src/$file" && ! -L "$src/$file" ]] || die '文件不完整。'
done
"$node" --check "$src/gateway.cjs"
"$node" --check "$src/service.cjs"
if [[ -e $system || -L $system ]]; then
  if [[ ! -L $system ]] && cmp -s "$src/$unit" "$system" &&
     cmp -s "$src/gateway.cjs" "$dir/current/gateway.cjs" && cmp -s "$src/service.cjs" "$dir/current/service.cjs" &&
     systemctl is-active --quiet "$unit" && openssl x509 -in "$conf/current/server.crt" -checkend 86400 -noout >/dev/null &&
     "$node" -e 'const cert=new(require("crypto").X509Certificate)(require("fs").readFileSync(process.argv[1])); if(!cert.checkIP(process.argv[2]))process.exit(1)' "$conf/current/server.crt" "$host"; then
    echo 'ST-TEACHER-READY';exit 0
  fi
  die '已有教师服务配置，已保留。请先检查现有版本和状态。'
fi
[[ ! -e /lib/systemd/system/$unit && ! -e /usr/lib/systemd/system/$unit && ! -e /run/systemd/system/$unit ]] || die '同名服务已存在。'
[[ ! -e $dir && ! -L $dir && ! -e $conf && ! -L $conf ]] || die '发现原配置，未覆盖。'
[[ -z $(ss -H -ltn 'sport = :443') ]] || die 'TCP 443 已被使用，未停止原服务。'
[[ $(stat -c '%u' /opt/shuangti) == 0 && ! -L /opt/shuangti ]] || die '安装目录权限不符。'
echo '1/3 已核对服务器与现有机构服务'
stage=$(mktemp -d /run/shuangti-teacher-XXXXXXXX)
created_app=0 created_config=0 created_unit=0 installed=0
finish(){
  rc=$?
  trap - EXIT
  set +e
  if (( !installed )); then
    if (( created_unit )); then
      systemctl disable --now "$unit" >/dev/null 2>&1
      rm -f -- "$system"
      systemctl daemon-reload >/dev/null 2>&1
    fi
    if (( created_app )); then
      rm -f -- "$dir/current/gateway.cjs" "$dir/current/service.cjs"
      rmdir "$dir/current" "$dir" 2>/dev/null
    fi
    if (( created_config )); then
      rm -f -- "$conf/current/server.crt" "$conf/current/server.key" "$conf/current/server.sig"
      rmdir "$conf/current" "$conf" 2>/dev/null
    fi
    echo '教师入口未完成，原机构服务及数据库未改动。' >&2
  fi
  rm -f -- "$stage/server.crt" "$stage/server.key" "$stage/digest" "$stage/digest.sig" "$stage/allowed"
  rmdir "$stage" 2>/dev/null
  exit "$rc"
}
trap finish EXIT
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc -sha256 -days 825 \
  -keyout "$stage/server.key" -out "$stage/server.crt" -subj '/CN=Shuangti Teacher' \
  -addext "subjectAltName=IP:$host" -addext 'basicConstraints=critical,CA:FALSE' \
  -addext 'keyUsage=critical,digitalSignature' -addext 'extendedKeyUsage=serverAuth'
openssl x509 -in "$stage/server.crt" -outform DER | sha256sum | awk '{printf "%s",$1}' >"$stage/digest"
[[ $(wc -c <"$stage/digest") == 64 ]]
# The OpenSSH host key never leaves this system and is not copied to the service.
ssh-keygen -q -Y sign -f "$signer" -n shuangti-sync-tls-v1 -O hashalg=sha512 "$stage/digest"
awk '{print "shuangti "$1" "$2}' "$signer.pub" >"$stage/allowed"
ssh-keygen -q -Y verify -f "$stage/allowed" -I shuangti -n shuangti-sync-tls-v1 -s "$stage/digest.sig" <"$stage/digest"
mkdir -m 0755 "$dir"; created_app=1
mkdir -m 0755 "$dir/current"
mkdir -m 0700 "$conf"; created_config=1
mkdir -m 0700 "$conf/current"
install -o root -g root -m 0644 "$src/service.cjs" "$src/gateway.cjs" "$dir/current/"
install -o root -g root -m 0600 "$stage/server.crt" "$stage/server.key" "$conf/current/"
install -o root -g root -m 0600 "$stage/digest.sig" "$conf/current/server.sig"
systemd-analyze verify "$src/$unit"
echo '2/3 已核对服务证书，准备启动独立教师入口'
install -o root -g root -m 0644 "$src/$unit" "$system"; created_unit=1
systemctl daemon-reload
systemctl enable --now "$unit"
for i in {1..12}; do
  if systemctl is-active --quiet "$unit" && [[ -n $(ss -H -ltn 'sport = :443') ]];then break;fi
  sleep 1
done
# Local business-level check. No credential, invitation or user record involved.
"$node" - "$host" "$conf/current/server.crt" <<'NODE'
const fs=require('node:fs'),tls=require('node:tls'),https=require('node:https');
const [host,crt]=process.argv.slice(2),alpn='shuangti-teacher/1',ca=fs.readFileSync(crt);
const timer=setTimeout(()=>process.exit(1),12000);
https.get({hostname:'127.0.0.1',port:443,headers:{host,origin:'https://'+host},
  path:'/api/config',minVersion:'TLSv1.3',agent:false,ca,ALPNProtocols:[alpn],rejectUnauthorized:true,
  checkServerIdentity:(_,cert)=>tls.checkServerIdentity(host,cert)
},res=>{
  if(res.statusCode!==200||res.socket.alpnProtocol!==alpn)process.exit(1);
  let body='';res.on('data',b=>{body+=b;if(body.length>32768)process.exit(1)});
  res.on('end',()=>{
    const cfg=JSON.parse(body);
    if(cfg.demo!==false||cfg.app!=='shuangti'||!cfg.roles.includes('leader')||cfg.roles.includes('admin'))process.exit(1);
    clearTimeout(timer);
  });
}).on('error',()=>process.exit(1));
NODE
systemctl is-active --quiet "$unit"
systemctl is-active --quiet shuangti.service
installed=1
echo '3/3 本机教师登录入口已就绪，原机构服务正常。'
echo 'ST-TEACHER-READY'
