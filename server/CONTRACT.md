# 同步接口速查

Node.js 24，单机构、单进程、SQLite。教师与主控台同源，所有更改使用 JSON，采用 HttpOnly 会话 Cookie。不需要客户端回传用户身份。所有 id 是字符串，日期用 YYYY-MM-DD，时间戳用 ISO 8601 形式。成功响应是 JSON，失败是 HTTP 4xx/5xx 与 `{error:中文说明,code:短码}`。未登录 401，角色越权 403，不可见资源 404，归属变更、只读历史期或版本冲突 409。

## 进入工作台

- GET `/api/health` 返回 `{app:'shuangti',demo}`。GET `/api/config` 返回 `{app:'shuangti',demo,accounts,roles,aiEnabled}`，其中 `roles` 为 `['assistant','lead','leader','admin']`。正式环境的 `accounts` 为空数组。仅演示模式包含 `accounts:[{username,name,role,password}]`。默认演示账号为 lu、gu（联席），zhou（主讲），lin（组长），admin（主控）。旧演示库中若 lin 已被占用，组长自动改用空闲账号，请以 `accounts` 为准。
- POST `/api/login` 传 `{username,password,role}`，POST `/api/activate` 传 `{username,code,password,role}`，POST `/api/password` 传 `{currentPassword,password}`，成功均返回 `{me}`。身份为 assistant、lead、leader、admin。激活与改密自动进入工作台并撤销旧会话。POST `/api/logout` 返回 `{ok:true}`。
- 使用 `X-Role: assistant`、`X-Role: lead`、`X-Role: leader` 或 `X-Role: admin` 指定当前会话。图片和事件流可用 `?role=assistant` 等。仅有一个有效会话时可以省略。身份须与该账号的会话一致。每种身份独立登录，有效期 12 小时，登出只清除当前身份。
- 账号是 2–48 个 ASCII 字母、数字、点、下划线、短横线或 @，不区分大小写。密码 10–128 个字符。邀请码单次使用，有效期 48 小时。
- GET `/api/state?termId=...` 返回 `{me,terms,term,users,classes,students,records,todos,tasks,messages,links,version}`。省略 termId 默认最近的开放学期。无学期时 term 为 null，其余业务数组为空。`me` 为当前账号。管理员看到全部用户，联席、主讲和组长仅看到相关人员与自己。`canContact` 指示老师在本期可以直接联系的人。管理员还可看到 `audit` 最近 120 条非私人操作。所有人只能看到自己的个人待办、私有链接。
- 仅组长额外获得 `assignment:{students,classes,users}`。开放学期的 `assignment.students` 是本期所有在读学生的精简名单，每人只含 `{id,code,name,classId,assistantId,epoch}`。`assignment.classes` 提供本期 `{id,name,leadId}`，`assignment.users` 提供本期主讲和所有已启用联席、组长的 `{id,name,role,active}`，包含组长本人，方便分给自己。封存或无学期时三组列表均为空。组长日常使用的顶层 `students`、`classes`、`records` 只来自自己当前负责的在读学生。原图、历史、答疑和分析权限也随归属实时变化。
- 老师发消息及主讲、组长发普通任务时，收件人从顶层 `users` 中筛选 `canContact:true`。主讲可以联系本班在读学生当前的负责老师和所有已启用组长。组长可以联系在本期开班的主讲、所有已启用联席和其他组长。联席可以联系所负责学生的主讲。在岗判断以 `active` 为准。
- 主控首页给 `/api/state` 加 `compact=1` 后，`recordCount` 仍是本期总条数，`records` 仅含最新四条，点入档案再取全量。仅当账号、学期、列表模式都未切换时，可在状态请求中附上当前 `knownUser`、`knownVersion` 和 `termId`，登录有效且版本一致时返回 `{unchanged:true}`。
- GET `/api/events` 以 SSE 发送 `{version}`，用 onmessage 触发上述 GET。初次建立连接和重连时也推送，每 20 秒发送一次当前版本。无权限或会话过期重拉状态可得到 401。实时事件不带业务正文。version 是当前账号的变更序号。私人待办仅刷新本人，任务、记录等只提醒相关账号，学期及名册变动通知所有人重新校对归属。重连后客户端拉取有权查看的最新状态，无需手动同步。

## 写入

新建用 POST `/api/资源名`，更新用 PATCH `/api/资源名/:id`，返回 `{单数资源名:对象}`。所有学期业务都传 termId。已封存学期只读。除明确说明外 id 均由服务端生成。单条班级、学生、记录、待办、任务、消息和链接的新增，可在 POST 请求头传 `Idempotency-Key`（8–100 位字母数字或 .:_-，不同内容使用不同键）。同一账号下的相同请求 24 小时内可重试。账号、学期、邀请码、批处理及备份接口不使用这个键。

| 资源 | 字段及约定 |
| --- | --- |
| users | 仅主控。新建 `{username,name,role}`，只可创建 assistant、lead、leader，不能直接更改身份。返回 `{user,code,expiresAt}`。PATCH 支持 `{active,name}`，停用立即撤销会话。POST `/api/users/:id/invite` 重新激活或重置口令，返回同新建。用户状态包括 `active,activated`。 |
| terms | 仅主控。`{year,season,phase,subject,archived}`。year 为整数，season 为春、暑、秋、寒之一，phase 可空，默认学科高中物理。PATCH `{archived:true}` 封存，false 恢复开放。 |
| classes | 仅主控。`{termId,name,leadId}`，允许 leadId 为空。 |
| students | 仅主控。`{termId,code,name,aliases:[],classId,assistantId,active}`，assistantId 可指定在岗的联席或组长，也可为空。PATCH 必须带当前 `epoch`，退出用 active:false。每次变更推进 epoch。附加 `nameAmbiguous,ambiguousNames` 标明同一学期重名及别名冲突。 |
| students/batch | 仅主控。POST `{termId,students:[{code,name,classId,assistantId,aliases?},…]}`，1–1500 条，返回 `{students}`。学号在同一学期内唯一。任意一行失败则整批回滚。 |
| students/transfer | 主控和组长可 POST `{termId,assistantId,students:[{id,epoch},…]}`，批量转交 1–1500 位在读学生。`assistantId` 是接手联席或组长的 id，显式传 `null` 取消分配。返回 `{students}`，组长仅收到精简字段。任一版本变动则整批回滚。原负责老师立即失去学生档案和相关任务的访问权。接手后，本班主讲或管理员下发的未完成任务随学生转移，已完成任务保留原回执。 |
| records | 仅本人负责且在读的学生，联席或组长新增 `{termId,studentId,epoch,type,title,body,date,lesson,stage,question,extra:{},image?}`。type 为 board、qa、assessment、correction、checkin、family、homework 或 note，image 为 PNG/JPEG/WebP/GIF 数据 URL，最多 10 MiB。输出带 `id,authorId,createdAt,version,fileId`，图片由 GET `/api/files/:fileId` 按当前归属读取。同生、同类型、同讲次、同环节、同题号且图片相同返回 `{record,duplicate:true}`，不会重复归档。PATCH 需 `{termId,epoch,version}` 及 title、body、extra 中要改的字段，保留原图原作者。 |
| todos | `{termId,text,due,done}`，due 可空。仅本人可见。DELETE `/api/todos/:id?termId=...`。 |
| tasks | POST `{termId,title,body,due,toId,studentId?,recordId?}`，due 可空。主讲、主控和组长可以发普通任务。传 `toId` 返回 `{task}`，改传 `toIds:[…]` 返回 `{tasks}`，每位接收人有独立任务。主控只能派给联席或组长。学生或记录关联任务限主讲和主控用 `toId` 单发给该生当前负责老师。收件人 PATCH `{termId,done,feedback}`，结果附带 `fromId,createdAt,completedAt`。 |
| messages | POST `{termId,title,body,toIds:[…]}`，主控可指定任意已启用老师，其他身份按 `canContact` 校验。返回 `{messages:[...]}`，每人独立 `{fromId,toId,createdAt,read}`，收件人 PATCH `{termId,read:true}`。 |
| links | POST `{termId,title,url,kind,toIds?}`，kind 为 feishu 或 web，URL 为 HTTP(S)。主控发给指定老师，空数组表示所有在用老师。其余老师省略 `toIds` 时仅本人可见。组长可指定 `toIds` 分发 `feishu` 链接，空数组表示本期全部可联系老师。接收者看不到其他接收人。仅发布人可 PATCH `{termId,active:false}` 撤回或修改自己的链接。 |

组长发普通任务、消息或飞书链接时，可传 `all:true` 并省略 `toId`、`toIds`，服务端按发送时的可联系人名单逐人投递。后续新增老师不会自动收到以前的群发。任务及消息单独传 `toIds:[]` 会被拒绝。批量定向发送时，只要有一个对象不可联系，整个请求都不会写入。

GET `/api/records/:id/history` 返回 `{record,versions}`，版本从新到旧排列。主讲只读，可见范围随责任班级即时变化。每条记录的 title 最多 200 字符，body 最多 12000 字符，extra 最多 64 KiB、16 层。`type:'assessment',stage:'三关'` 表示按周汇总，date 必须是周一，每生每周只能有一条，重复新增返回 409。

POST `/api/analyze` 传 `{termId,id,epoch?,version?}`，仅具备当前写权限的联席或组长可用。配置 AI 时返回 `{title,body,extra}` 草稿，不自动覆盖老师的修改。客户端确认后单独 PATCH records。

## 启动与恢复

```sh
node server/index.cjs --demo --data-dir ./data
node server/index.cjs --data-dir ./data
node server/index.cjs --reset-admin --data-dir ./data
node server/index.cjs --restore ./backup.sqlite --data-dir ./restored-data
```

- 以上每行是独立操作。在项目根目录运行，默认地址为 `http://127.0.0.1:4317/`。访问 `/admin/` 打开主控台，`/manual/` 打开说明书。`--demo` 仅限本机，演示数据在 `demo` 子目录，正式数据在 `production`。正式服务首次运行会向本机控制台输出管理员开通码，勿把首次启动日志公开或转发到群里。
- 编程入口 `require('./server/index.cjs').start({port:0,host:'127.0.0.1',dataDir,demo:false,publicDir,manualDir,refreshUnclaimed:true})` 返回 Promise，结果 `{url,server,close,initialInvite}`。`initialInvite` 为 `{username,code,expiresAt}` 或 null。`await close()` 关闭事件流和数据库。应用需要时才传 `refreshUnclaimed:true`，只续签从未激活、未主动重置、没有密码且仍可用的初始本机管理员。配置机构 HTTPS 地址时不续签。已经激活的账号即使后来重置密码也不会被自动续签。
- 管理员忘记密码时，由服务器维护人员停服后运行 `--reset-admin`，指向原数据目录。这会撤销管理员旧会话、旧密码和旧码，打印新的单次开通码。教师忘记密码，直接在主控台重新签发。
- 仅主控可用 GET `/api/backups` 查看 `{backups:[{name,size,createdAt},…]}` 或 POST `/api/backups` 创建 `{backup}`。接口只返回快照信息。正式服务在已有库启动时和每小时检查一次，当天尚无自动快照时生成一份，按 UTC 日期判断，自动保留最近 14 份。手动快照单独保留。未激活的初次启动跳过立即备份。
- 快照和原库含师生档案与图片，必须放在有访问控制的私有数据目录，另做异机备份。不要放入公开仓库、网页目录或分发包。恢复时选择可信快照和新的空白数据目录，保留原库。还原后另用新目录启动，核对账号、学期和图片后再切换。旧会话、未使用的开通码和重试缓存不会恢复。

## 机构部署

- 只运行一个同步服务进程。教师端和主控台共用 HTTPS 根域名，请由机构反向代理终止 TLS，将 Node 监听限制在回环地址或可信私网。设置 `ST_PUBLIC_URL=https://school.example.org`，代理需保留原 Host。设置 `ST_DATA_DIR` 指向持久化私有目录。网页、接口、事件流及图片使用同一来源。勿把底层 HTTP 端口直接开放到公网。
- 代理关闭 `/api/events` 的响应缓冲，读超时长于 20 秒心跳。`/api/records` 请求体上限 15 MiB，图像解码后每张最多 10 MiB。登录及激活请求上限 16 KiB，其余写入一般为 2 MiB。配置代理时按需限制连接数、速率及请求体，避免记录请求正文、Cookie 和邀请码。
- 密码使用加盐 scrypt 派生，最多同时处理两次计算。会话令牌和邀请码在库中仅存摘要。Cookie 标有 HttpOnly、SameSite=Strict，机构 HTTPS 模式额外使用 Secure 和 __Host- 前缀。可对照 [OWASP 密码存储指南](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) 和 [会话管理指南](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) 检查部署配置。
- 正式服务仅在同时配置 `ST_AI_URL`、`ST_AI_KEY`、`ST_AI_MODEL` 时自动启用智能分析。配置前需核对服务商及机构的数据使用范围。默认不向分析服务发送资料。
