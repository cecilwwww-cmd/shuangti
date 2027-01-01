/* 文中【标签|页面/段落】用于生成本地目录链接。 */
(() => {
  'use strict'
  const pages = []
  const links = text => text.replace(/【([^|】]+)\|([a-z/-]+)】/g, '<a href="#$2">$1</a>')
  const chapter = (group, slug, title, lead, sections, words = '') =>
    pages.push({group, slug, title, lead: links(lead), sections, words})
  const section = (id, title, html, words = '') => ({id, title, html:links(html), words})
  const p = text => '<p>'+text+'</p>'
  const lines = rows => rows.map(line => '<li>'+line+'</li>').join('')
  const steps = (...rows) => '<ol class="steps">'+lines(rows)+'</ol>'
  const list = (...rows) => '<ul>'+lines(rows)+'</ul>'
  const note = (title, text) => '<div class="note"><strong>'+title+'</strong>'+p(text)+'</div>'
  const img = (name, desc) => '<figure data-image="'+name+'"><button type="button" class="photo" aria-label="放大截图，'+desc+'"><img alt="'+desc+'"></button><figcaption>'+desc+'</figcaption></figure>'
  const table = (head, ...rows) => '<div class="table-wrap"><table><thead><tr>'+head.map(x => '<th scope="col">'+x+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row => '<tr>'+row.map((x,i) => i ? '<td>'+x+'</td>' : '<th scope="row">'+x+'</th>').join('')+'</tr>').join('')+'</tbody></table></div>'
  const start = '开始使用'
  const teacher = '联席日常'
  const lead = '主讲协作'
  const shared = '通用功能'
  const admin = '机构管理'
  const help = '更新与帮助'
  chapter(start, 'intro', '双提工作台简介',
    p('联席把小黑板、答疑和测评归入学生档案，主讲就能看到自己班里的记录。两位老师连接同一套机构服务后，无需来回传文件或粘贴分享链接。') +
    img('home', '联席工作台里的个人待办和收到的任务'),
    [
      section('roles', '先找到自己的入口',
        table(['我的身份','打开后做什么','从这里开始'],
          ['联席老师','收小黑板、记答疑、完成主讲交代的任务。','【收小黑板|boards】'],
          ['主讲老师','看本班的档案和作答原图，给负责的联席发任务。','【查看本班学情|lead】'],
          ['管理员','开通账号、建立学期、调整学生和老师分工。','【开通机构服务|admin】']) +
        p('联席与主讲安装同一个教师端。学生新增、转交和退出由管理员在独立的主控台办理。')),
      section('choose','先体验，还是直接上课',
        p('想先试用，下载【教师端|install】，用自带的虚拟班级练习。准备正式上课，向管理员领取机构地址和账号，按【登录步骤|start】进入自己的班级。') +
        note('两种环境各自保存','本机体验只使用虚拟数据。正式使用前请确认机构、学期和班级，练习记录不会转入正式档案。')),
      section('find','快速查一项操作',
        p('按 <kbd>Ctrl</kbd> + <kbd>K</kbd>，Mac 上按 <kbd>⌘</kbd> + <kbd>K</kbd>，搜索“换学期”“忘记密码”或“任务”。点任意截图可放大查看。') +
        p('常用入口有【查往年档案|term/history】、【看未读消息|inbox】和【排查同步问题|trouble】。'))
    ],'软件介绍 使用指南 说明书 使用手册 双提工作台 教师端')
  chapter(start, 'install', '下载与安装',
    p('联席和主讲共用<strong>双提教师端</strong>。先装 <a href="https://obsidian.md/download" target="_blank" rel="noopener noreferrer">Obsidian 桌面版</a>，建议使用最新版（至少 1.11.4）。再按电脑系统下载下面的 ZIP。'),
    [
      section('download','选择电脑系统',
        '<div data-download></div>' +
        p('Mac 打开苹果菜单的「关于本机」。看到 Apple M 系列芯片就选 Apple 芯片版，看到 Intel 处理器就选 Intel 版。Mac 版尚未实机验证。若系统阻止运行，请先联系管理员核对来源。') +
        p('首次使用可直接【解压并打开|install/extract】。已安装旧版的老师请先看【更新步骤|update】，不要解压覆盖原来的仓库。'),
        '安装包 Windows 电脑 Win11 Win10 苹果 Mac M1 M2 M3 M4 x64 arm64 macOS'),
      section('extract','解压双提教师端',
        list('<strong>Windows</strong>　右键 ZIP，选择「全部解压」。','<strong>macOS</strong>　双击 ZIP 解压。请保留解压出的整个文件夹。') +
        p('找到「双提教师端」文件夹，打开后应能看到 <code>00 从这里开始.md</code>。同级还有一个可能看不见的 <code>.obsidian</code> 设置目录。不要只复制那篇笔记。')),
      section('open','在 Obsidian 里打开',
        steps('启动 Obsidian，选择「打开本地仓库」或「打开文件夹为仓库」。已在其他库中时，先从左下角仓库菜单打开仓库管理。','选择上一步的「双提教师端」文件夹。若多套了一层，就选能直接看到 <code>00 从这里开始.md</code> 的那一层。','教师包预设启用双提工作台和 Copilot。请先确认来源可信，再信任仓库。不用智能助手时可在第三方插件设置里关闭 Copilot，教学同步照常运行。') +
        note('打开后只看见笔记','Windows 按 <kbd>Ctrl</kbd> + <kbd>P</kbd>，Mac 按 <kbd>⌘</kbd> + <kbd>P</kbd>。搜索「打开双提工作台」。找不到命令时，检查是否选对仓库，以及工作台插件是否启用。')),
      section('after','首次使用',
        p('每台电脑的本机体验相互独立。跨电脑协作前，请让管理员发来同一个机构服务地址。【继续登录与激活|start】。') +
        p('负责部署的同事请另下载「双提主控台」，按【管理员说明|admin】操作。'))
    ],'Obsidian 如何打开 安装包 下载地址 下载链接 双击解压 启动 插件 打不开 文件夹 仓库')
  chapter(start, 'start', '登录与激活',
    p('首次使用准备三样东西。向管理员领取<strong>机构地址、个人账号和一次性邀请码</strong>。本版通过邀请开通，激活时自己设置密码，无需手机号和短信。'),
    [
      section('try','先用虚拟班级练习',
        p('打开本机体验，选教师身份。在登录页的「直接体验」旁点一位老师的名字，选课程后进入工作台。可以试着【收一次小黑板|boards】或【发一条任务|assign】。请勿放入真实学生资料。'),
        '试用 体验班 示例学生 虚拟老师 演示'),
      section('connect','连接所在机构',
        steps('在教师端登录页底部点「连接机构」。输入管理员给的 HTTPS 地址，例如 <code>https://school.example.org</code>。地址不带路径和参数，核对后点「前往登录」。','选择「联席老师」或「主讲老师」。登录后能查看的学生和班级由账号分工决定。')),
      section('activate','第一次使用邀请码',
        steps('在登录页点「首次使用或重置密码」，输入账号和个人邀请码。','设置 10 至 128 个字符的密码，再输一遍，点「激活并登录」。请不要把邀请码发到教师群里。','选年份、学期、期次和学科，确认进入工作台。带多个年级的老师可以在工作台切换班级。') +
        note('邀请码已经用过或超过 48 小时','已激活的账号直接用密码登录。若忘记密码或邀请码过期，请让管理员重新发放，再用新码设置密码。'),
        '首次登录 新人 注册 激活 注册码 手机号码 短信验证码 账号账密 邀请码过期 忘记密码 初始密码'),
      section('later','下次登录',
        p('选择同一身份，使用个人账号和密码登录。进入后先核对学期和班级。换了电脑也用相同的机构地址和账号，个人档案会按机构里的分工显示。') +
        p('没有看到学生？先按【名单排查步骤|trouble/empty】检查。用完公用电脑记得在设置里「退出登录」。'))
    ])
  chapter(start, 'term', '学期与历史档案',
    p('每个学期分别保存班级、学生、教学记录和任务。选错学期时，换回正确学期即可，不用重新收图或建立档案。') +
    img('terms','登录时确认年份、学期和学科，开设多期时再选期次'),
    [
      section('choose','确认本次课程',
        p('登录后按年份、春暑秋寒、期次和学科确认课程。机构开了几期寒假班，就选自己要看的那期。同一套讲义可以用在不同期，名单和成绩分别保留。') +
        p('本版先提供高中物理，未开课的学期按钮会变灰。先进入课程，再用班级筛选查看不同年级。')),
      section('history','回看往年或上一期',
        steps('点工作台左下角的设置，进入「课程与历史档案」。','选目标年份和学期。如果同一学期有多期，再核对期次和学科。','点「查看历史档案」，进入「学生档案」查阅。结束后从顶部「切换学期」返回当前课程。') +
        note('已封存的学期只读','封存后仍可查看有权限的档案。若确需补录，请先联系管理员核实学期和权限。'),
        '往年 去年 查历史 以前的档案 换学期 切换年份 季节 学年 学季 秋季 春季 寒假 暑期 历史查询 备案 学期归档'),
      section('example','同名班级怎样区分',
        p('例如同为高二物理 A 班，秋季与寒假一期可能由不同联席负责。先对年份、学期和期次，再核对班级和学号。不要把往期原图拖到本学期补录。'))
    ])
  chapter(teacher, 'boards', '收小黑板',
    p('从 ClassIn 导出这一讲的小黑板，保留文件夹或 ZIP。一次处理一个班、同一讲次和环节，后续找图更快。'),
    [
      section('add','整批拖入',
        steps('核对当前学期和班级，进「小黑板收集池」。','确认讲次和环节，如第 16 讲的课中练习。把文件夹、ZIP 或单张图片拖进收集区。','查看结果。匹配到本人负责学生的图片自动归档，其余先留在预览中。') +
        img('boards','在收集池确认班级、讲次和环节，再拖入文件夹或 ZIP'),
        'ClassIn 小黑板 图片 文件夹 压缩包 ZIP 自动归档 导入 导出 拖入'),
      section('unmatched','核对没匹配上的图片',
        p('遇到「仅预览」，先核对班级、姓名和学号。能确认是自己名下的学生，再从「选择本人学生」里选中该生，点「归档」。重名或名单外的图片不要凭顺序猜人。') +
        p('建议文件名保留学号和姓名，如 <code>A101_小禾.png</code>。遇到「未写入」，先确认连接与档案，再点「重试」。') +
        p('建议保留原始文件，直到在学生档案里看到完整图片。支持 JPG、PNG、WebP 和 GIF，每张不超过 10 MB，每批最多 1,500 张且不超过 300 MB。加密或分卷 ZIP 请先完整解压。')),
      section('again','重复拖入与订正',
        p('同一学生、同类记录、讲次、环节和题号都相同，重复拖入同一张原图只记一次。学生重新作答后，保留新的订正图，原作答仍可回看。') +
        p('看到原图后，按【查看与修正讲评|student/review】补充批改意见。'))
    ])
  chapter(teacher,'student','学生档案与讲评',
    p('从「学生档案」按姓名、编号或别名找学生。打开档案后先看班级和学号，再回看具体的学习记录。') +
    img('profile','在学生档案中对照原作答、讲评和答疑记录'),
    [
      section('review','查看与修正讲评',
        steps('进入「小黑板」，按讲次、环节找到图片，点「查看原记录」核对原图。','检查正解、作答和错因。要更正时点「编辑讲评」，改完点「保存修改」。','回到这条记录确认改动。主讲端可看到更新，原图保持不变。') +
        p('在原图上点右键可以复制图片。复制讲评中的一句话，先拖动选中，再用 <kbd>Ctrl</kbd> + <kbd>C</kbd> 或 <kbd>⌘</kbd> + <kbd>C</kbd>。机构已配置 AI 时也可以【生成讲评初稿|copilot/analysis】。'),
        'AI 智能分析 错因 改错 修改讲评 编辑作答 原图'),
      section('mistake','区分未答与缺图',
        p('确认学生确实没做，在「作答情况」选「未作答」，写出正解并清空作答栏。保存后显示「作答：无」，自动归入错题。单纯缺少图片时，先找原图或核对名单，别把缺图记成未作答。')),
      section('chapter','从章节回到讲义',
        p('在档案的「概览」点「章节」，可以从讲次查学习记录。详见【章节与错题|syllabus】。') +
        p('学生追问或发来订正时，继续【记录答疑与打卡|qa】。'))
    ])
  chapter(teacher, 'syllabus', '章节与错题',
    p('章节按已收录的双提讲义编排。查看哪本讲义、学生实际在哪个年级上课，两者可以不同。') +
    img('chapters','从「概览」打开章节，选讲义年级后查看讲次与页码'),
    [
      section('topic','按讲义的顺序回看',
        steps('在「概览」点「章节」，选要查的讲义年级。','点左侧章节，右侧按讲次列出内容与讲义页码。','展开「关联记录」，点具体记录回看学生当时的作答。')),
      section('count','为什么只看到几章',
        p('本版收录双提高一、高二物理的 2026 秋季讲义。该学期按讲次或知识点关联记录，跨年级按知识点匹配。其他学期可回看目录和页码。图中「受力与平衡」共有四讲，其中一讲关联了记录，所以显示 1 / 4。分数和掌握情况要结合原题判断。')),
      section('errors','查一次作答的错题',
        p('进「错题归档」，按讲次筛选，也可搜索知识点、作答或错因。点「看原图」对照题目，「看讲评」回到原记录核对。') +
        p('如果学生后来发来订正截图，按【答疑与打卡|qa】留存。'))
    ], '章节目录 教材 讲义 物理 双提 错题归档 错因 章节不全')
  chapter(teacher, 'qa', '答疑与打卡',
    p('只保留能说明问题的对话，例如题目、学生卡住的位置、老师给的提示和后续作答。') +
    img('qa','选好学生后，可以保留企微截图，也可以只写问题、提示和订正'),
    [
      section('capture','粘贴企业微信截图',
        steps('截取与本题有关的消息，避开无关学生、家长联系方式和群聊内容。','进「答疑与分析」，选答疑、语音打卡或错题订正，再选学生。按 <kbd>Ctrl</kbd> + <kbd>V</kbd> 或 <kbd>⌘</kbd> + <kbd>V</kbd> 粘贴一张截图。','补充讲次、题号和提示，点「保存到档案」。只有文字时可直接填写。'),
        '企微 企业微信 截图 粘贴 答疑与分析 订正 问答'),
      section('example','和原来那道题放在一起',
        p('学生发来订正时，选「错题订正」，展开「讲次、题号与补充说明」。在「关联记录」选择之前的小黑板或答疑，核对原题后保存。')),
      section('read','以后从哪里查看',
        p('打开「学生档案」，进入这名学生的「答疑与打卡」。找到本次记录，回看问题和截图。主讲也可以在自己负责的学生档案里查看。') +
        p('如果这是主讲布置的任务，请在【收到的任务|task】中反馈处理结果。'))
    ])
  chapter(teacher, 'assessment', '期末测评',
    p('先看本周日期、班级和学生，再按本次测评结果登记。原始作答和测评结论都应保留。') +
    img('assessment','每周分别登记三关与加测，右侧进度统计已通过的关数'),
    [
      section('record','收图与登记',
        steps('点「收测评原图」，或在「小黑板收集池」选择「期末测评」，按班级和学生归档。','打开「期末测评」，点对应格子修改。要一次登记七格，点这名学生右侧的「修改」，填完点「保存测评」。','从「学生档案」回看本次结果，对照原作答核实。')),
      section('pass','本周怎样算通过',
        p('周中和周末的同一关，只要有一次合格就算通过。例如第一关周中合格，第二关周末补过，第三关还没登记，进度就是 2 / 3。加测结果单独登记。')),
      section('miss','没有看到结果',
        p('确认打开的是同一期、同一个班级。未登记的测评不能据此认定学生未通过。原图或成绩缺失时，先向负责老师核实。') +
        p('往期结果请从【课程与历史档案|term/history】查看。'))
    ], '期末测评 测试 三关 合格 登记 测评成绩 过关')
  chapter(teacher,'task','个人待办与任务',
    p('自己写的事放在「个人待办」。主讲或管理员交办的事，出现在下方的「收到的任务」。两处独立记录进度。') +
    img('tasks','联席在个人待办下查看收到的任务'),
    [
      section('personal','记一条只给自己看的待办',
        p('在首页待办框写下内容，选日期后按回车。点铅笔修改或删除，勾选完成后到「已完成」查找。其他老师看不到你的个人待办。'),
        '代办 待办事项 提醒 新增待办'),
      section('reply','接收任务并反馈',
        steps('在「收到的任务」核对发起人、学生和截止日期。','核对原题或答疑记录。若要求留存订正图，把图片放回该生档案。','在「反馈给发起人」写下结果，点「提交反馈」。默认勾选「标记完成」，只想汇报进度时请先取消勾选。') +
        note('示例反馈','小禾能说明下滑趋势和静摩擦力的方向相反，已经独立改对第 4 题。订正原图已归档。'),
        '完成任务 反馈结果 任务回执 收到的任务 待处理'),
      section('different','只读了消息，还要做什么',
        p('已读代表看过消息。需要提交结果时，回到对应任务反馈。完成自己的待办也不会自动完成别人交办的任务。'))
    ])
  chapter(lead,'lead','查看本班学情',
    p('主讲登录后，工作台根据主控台的分工，列出本班联席和学生。联席保存的记录会同步过来，不需要接收码。') +
    img('lead','主讲查看本班联席与学生的学习情况'),
    [
      section('check','从班级找到原作答',
        steps('在「联席看板」按联席或班级找到学生。也可用顶部「查找学生」。','进入学生档案，打开「小黑板」或「答疑与打卡」。','查看原作答、老师讲评和后续订正。需要继续跟进时，给相应联席【发布任务|assign】。') +
        p('想了解全班同一道题的情况，在「学情总览」按讲次筛选，查看错题分布和班级学情。')),
      section('limits','主讲能改哪些内容',
        p('学生档案对主讲只读。可以查看自己班级里的学习记录，发消息、布置任务并看反馈。发现讲评需要更正时，联系负责联席。学生或班级分工有误时，联系管理员。'),
        '主讲只读 权限 无法删除 不能编辑 联席看板 我的班级'),
      section('new','班上换了联席',
        p('管理员调整分工后，再检查这名学生名下的负责联席。原记录仍带着原作者。若你这边没有更新，先看【同步检查清单|trouble/sync】。'))
    ])
  chapter(lead,'assign','布置任务与跟进',
    p('把一件需要回报结果的事发给具体联席。只需要告知时间或资料变化时，发【消息|inbox】即可。'),
    [
      section('task','给一名联席发任务',
        steps('在「我发的任务」点「发任务」。从错题或原记录发起时，点「叮嘱跟进」。','核对「接收联席」。按需关联学生，写清事项、要求和截止日期。','点「发送任务」，回到「我发的任务」确认。联席会在工作台的待办下方收到。'),
        '发任务 派任务 指派 发布任务 主讲消息 叮嘱跟进 指定联席'),
      section('example','一条任务怎么写',
        table(['填写项','示例'],['任务','请跟进小禾第 16 讲第 4 题。'],['要求','让学生独立判断摩擦力方向，收一张订正图，并简要写下是否需要继续辅导。'],['时间','下次上课前。'])),
      section('result','看处理结果',
        p('在「我发的任务」里查看完成状态和反馈。如果需要了解学生过程，到学生档案里核对原题与订正。'))
    ])
  chapter(shared,'settings','外观与账号设置',
    p('从工作台左下角的齿轮打开设置，可以切换外观和学期，也可以管理密码和提醒。'),
    [
      section('appearance','切换工作台外观',
        p('点左下角齿轮，在「外观」中选择米色、海蓝或夜间。首次打开默认使用米色背景和蓝色按钮。切换外观不会改变学生分工、课程或讲评。') +
        p('手册右上角的月亮和太阳会同时切换页面与示意图的明暗。工作台会单独记住你的选择。'),
        '皮肤 米色 海蓝 配色 主题 夜间模式 浅色 深色'),
      section('security','修改密码或退出',
        steps('进入「修改密码」，输入当前密码和两遍新密码，点「保存密码」。','在其他已登录的设备上，用新密码重新登录。','公用电脑上结束使用时点「退出登录」，不要只关掉窗口。') +
        p('忘记旧密码请让管理员【重发邀请码|people/reset】，然后在登录页点「首次使用或重置密码」。')),
      section('others','其他常见设置',
        p('【课程与历史档案|term/history】用于查往期记录。【桌面消息提醒|inbox/message】用于接收新的任务和通知。【连接机构|start/connect】用于进入正式工作台。【软件更新|update】可查看新版本并保留原仓库升级。'))
    ])
  chapter(shared,'inbox','消息与资料链接',
    p('消息用来告知变化，任务用来跟进结果，常用的飞书文档和网址则放在侧栏。'),
    [
      section('message','收发消息',
        steps('打开「消息」，在「收件箱」点未读消息查看或回复。','点「发消息」，选择接收人，填标题和内容。主讲选定班级后，接收人限本班联席。跨班发送先切换到「全部班级」。发出后到「已发送」核对。','如果这件事需要回报结果，主讲可另外【创建任务|assign】。') +
        note('推送范围','在设置里开启「桌面消息提醒」，工作台运行时可收到新消息和任务提醒。关掉工作台后，下次登录再看未读消息。本版不发短信或企业微信通知。'),
        '消息推送 新消息 小铃铛 未读 通知 指定老师 站内信'),
      section('links','找到分发的资料',
        p('管理员分发的资料会按名称显示在「飞书链接」或「网址链接」。点开后若要求登录飞书，请使用有该文档权限的账号。收到网址不代表已经获得原文档的访问权。') +
        p('自己添加的链接仅供个人使用。要让多位老师都在侧栏看到同一份资料，请管理员【统一分发|people/share】。')),
      section('notfound','收不到消息或找不到链接',
        p('核对机构、学期和当前账号。问发送人是否选中了你。网络中断时重新连接再检查，资料已停用时请向发布人要新链接。'))
    ])
  chapter(shared,'copilot','智能助手与 AI 讲评',
    p('教师端随附独立的 Copilot 4.1.1 插件。主控台不带此插件。两端都能直接登录和同步，老师使用智能助手时再单独连接所选服务。'),
    [
      section('chat','在 Obsidian 里打开 Copilot',
        steps('用 Obsidian 打开「双提教师端」。在第三方插件设置里确认 Copilot 已启用。','按所选服务的要求连接自己的账号，选择模型。包内没有私人账号、API 密钥或 OpenCode 引擎，按需自行配置。服务费用以提供方为准。','以联席身份进入工作台，点「智能助手」。若没有打开聊天栏，先核对插件是否在当前仓库启用。'),
        '智能助手 Copilot 聊天 连接 AI API'),
      section('analysis','生成图片讲评初稿',
        steps('先让管理员确认机构已接入图片分析。在收图时勾选「自动分析」，或在「编辑讲评」中点「生成 AI 初稿」。','对照原图检查学生作答与错因。编辑时可选「采用初稿」或「保留原稿」。采用会替换编辑区里尚未保存的文字。','修正有误的部分，点「保存修改」。AI 不可用时，可先归档原图，再写人工讲评。') +
        note('使用前先核对授权','输入到聊天里的文字、图片以及送去分析的原图，可能会由所选服务处理。请只使用机构允许提交的内容，不要发送无关个人资料、密码或密钥。')),
      section('difference','能聊天，为什么不能分析图片',
        p('Copilot 使用本机插件和个人配置。小黑板分析使用机构的独立接口。能打开助手只说明聊天入口可用，图片服务请向管理员确认。'))
    ])
  chapter(shared,'sync','跨电脑同步',
    p('同步需要两位老师连接同一个机构服务。仅仅解压同一个教师端 ZIP，或在不同电脑上打开本机体验，不会互通数据。'),
    [
      section('check','用一条任务测试同步',
        steps('管理员先建立一个练习班，安排一名主讲和一名联席。不要用真实学生资料做测试。','两台电脑连接同一机构，分别用主讲、联席账号打开同一学期。','主讲给该联席发一条练习任务。联席应能在待办下看到任务。','联席填写“练习已完成”并提交。主讲在已发任务中检查反馈，没有变化就看【故障排查|trouble/sync】。'),
        '联网 实时同步 同步失败 数据共享 多台电脑 服务地址 地址怎么填'),
      section('offline','网络断了怎么办',
        p('试用版需要联网连接机构才能保存。遇到中断，先保留原图和未提交的文字。恢复连接后检查档案是否已保存，确认没有再重试。不要连续点发送。') +
        note('看到记录或分工变化提示','请先核对最新记录和负责老师。若学生已经转交，请把未提交的补充交给新联席。系统不会自动合并离线修改。'),
        '断线 断网 离线 冲突 重连 保存失败'),
      section('private','哪些信息会共享',
        p('原图、讲评、答疑、测评按学生分工共享。任务反馈对相关人员可见。个人待办和私人链接只给本人使用。在公用电脑上离开前请退出账号。'))
    ])
  chapter(admin,'admin','开通机构服务',
    p('这一章给负责部署的管理员。教师只需【打开教师端|install/open】并使用机构发来的个人账号。'),
    [
      section('open','第一次打开主控台',
        steps('在【下载页|install/download】展开主控台下载项，选择对应系统，完整解压 ZIP。','用 Obsidian 打开「双提主控台」文件夹，核实来源后启用主控台插件。','第一次打开「开通主控台」时，本机自动填入管理员账号。记下账号并设置密码。本机资料库初始为空。') +
        p('同机试用时，在主控台的命令面板里搜「复制本机联调地址」，粘贴到教师端的「连接机构」。主控台要保持打开，重开后请重新复制地址。') +
        img('admin','管理员在主控台维护账号、学期与学生分工'),
        '主控台 管理员 初始管理员 初始化 安装服务端'),
      section('host','让不同电脑连到同一处',
        p('主控台默认只在本机运行。正式使用前，由机构技术人员在一台持续在线的设备部署同一套服务，配置受保护的 HTTPS 地址。管理员先验证可用，再把机构地址发给老师。') +
        p('请勿把个人电脑的本机地址、自己单独开的体验库或本机文件夹路径发给同事。老师不能用这些地址访问你的服务。')),
      section('order','建好第一组分工',
        p('先新建学期，再【邀请老师|people】、【创建班级与分配学生|roster】。用虚拟练习班【核对同步|sync/check】，确认权限后再录入正式资料。'))
    ])
  chapter(admin,'people','发账号与通知',
    p('建议给每位老师单独开通账号。选择身份决定该账号可做的事，班级和学生分工决定能看到的资料。'),
    [
      section('new','新老师入职',
        steps('进入主控台的「老师账号」，点「邀请老师」。填姓名、登录账号，选联席老师或主讲老师。','点「生成邀请码」后点「复制邀请」。确认包含正确机构地址、身份、账号和一次性邀请码，再私发给本人。关闭后无法再次查看。','老师按【首次激活|start/activate】设置密码。账号各学期通用，分工按学期另行安排。') +
        p('账号长度为 2 至 48 个字符，可用英文字母、数字、点、下划线、短横线和 @，不区分字母大小写。'),
        '新增老师 邀请教师 账号注册 启用老师 密码分配 账密'),
      section('reset','忘记密码或老师离职',
        p('核对老师身份后，在「老师账号」点该行的「管理」，选「重新签发邀请码」。旧密码、旧邀请码和原登录都会失效。请让老师用新码设置密码。') +
        p('老师离开时，先安排学生与任务交接，再点「停用账号」。各学期登录权限立即收回，原分工仍保留。若要「重新启用」，请先检查旧分工。'),
        '重置口令 邀请码过期 离职 停用账号'),
      section('share','发布消息与链接',
        p('到「消息推送」点「发消息」，可选指定同事或「全部联席」。要跟进处理结果，进「任务管理」点「发任务」。') +
        p('到「资料分发」点「分发链接」。选飞书或网址，填名称和地址，再确认接收人。选择所有老师时，之后新开通的账号也会收到。移除时，老师侧栏的入口一并移除。'))
    ])
  chapter(admin,'roster','学期、班级与学生分配',
    p('名单统一由主控台维护。教师端按分工显示，不需要每位老师再导入一份。'),
    [
      section('term','建立不同期次',
        steps('进「课程与学期」，点「新建学期」。选年份、季节和学科，寒假有多期时另填“一期”“二期”，点「创建并进入」。','进「班级与主讲」，点「新建班级」，指定主讲。','进「学生分配」，点「新增学生」或「批量加入」，确认班级、联席和学号。')),
      section('import','从表格一次加入多名学生',
        p('在表格按学号、姓名、别名排列，前两列必填。选中同一班、同一联席的学生行，复制到「粘贴名单」。保留学号开头的零。') +
        p('同一期内学号不能重复。若看到重复提示，请检查本次名单和「已退出」学生。修正后再提交。')),
      section('assign','插班、转交与退出',
        table(['发生的变化','管理员怎么做'],['插班','点「新增学生」，核对学号后指定联席。'],['更换联席','点「编辑与转交」，多人交接可多选后点「转交联席」。'],['暂时无人负责','选择「暂不分配」，人选确认后补分工。'],['学生退出','点「退出」，任课老师将看不到该档案。可在「已退出」里恢复。']) +
        p('转交后原图、讲评与作者仍保留。待处理的任务需单独核对，必要时重新安排。'),
        '增删学生 新增学生 删除学生 退班 退课 名单 转接 转交 换联席 主讲分配'),
      section('archive','学期结束后封存',
        p('教学记录和任务处理完后，先【创建快照|restore/keep】，再到「课程与学期」点「封存」。老师可从设置查阅有权限的历史记录。补录前请核对范围，再决定是否「重新开放」。') +
        note('封存和备份各有用途','封存限制继续修改，备份用于故障恢复。开新学期请新增学期，保留原学期的记录。'))
    ])
  chapter(admin,'deploy','为多台电脑部署',
    p('本节供负责服务器的同事使用。老师的安装步骤见【下载与安装|install】。一所机构使用一套正式服务，教师端和主控台都连接同一个地址。'),
    [
      section('host','准备机构服务',
        p('准备一台持续在线的主机，安装 Node.js 24.15 或更高的 24.x 版本，获取与客户端版本一致的源代码。数据目录要放在网页目录之外。以下命令均从项目根目录执行。') +
        p('在同一主机将机构 HTTPS 域名反向代理到 <code>127.0.0.1:4317</code>。保留 Host，关闭代理缓存与事件流缓冲，上传上限至少 16 MB，事件流超时长于 60 秒。不要把本机端口直接暴露给公网。')),
      section('launch','启动与开通',
        p('Windows PowerShell 示例。把示例域名和数据目录换成机构自己的地址与路径。') +
        '<pre><code>$env:ST_PUBLIC_URL = "https://school.example.org"\nnode server/index.cjs --data-dir "D:\\st-data"</code></pre>' +
        p('macOS 或 Linux 示例。') +
        '<pre><code>export ST_PUBLIC_URL="https://school.example.org"\nnode server/index.cjs --data-dir "$HOME/st-data"</code></pre>' +
        p('首次启动时在本机终端领取管理员账号和一次性邀请码。用主控台连接该机构地址，选首次使用，完成激活。技术人员可用 <code>/admin/</code> 核对管理入口，用 <code>/</code> 核对教师入口。服务停止后，老师将无法在线保存。')),
      section('password','管理员忘记密码',
        p('仅由获授权的服务器管理员操作。停服后对原数据目录重签管理员邀请码，原口令和登录会话会失效。') +
        '<pre><code>node server/index.cjs --reset-admin --data-dir "D:\\st-data"</code></pre>' +
        p('重新启动服务，使用刚签发的邀请码设置新密码。各期档案保留在原数据目录。'))
    ], '跨电脑 公网 多台电脑 HTTPS 反向代理 端口 4317 服务器搭建 连接机构')
  chapter(admin,'restore','留存与恢复快照',
    p('完整快照可以还原某个时间点的档案。还原会把整套数据带回快照时刻，不能用来只恢复一位学生。'),
    [
      section('keep','留存备份',
        p('在主控台打开「备份与操作记录」，点「创建快照」并核对时间。正式服务每天自动保留一份快照，最近 14 份滚动保存，手动快照需自行管理。') +
        p('自行部署时，备份在数据目录的 <code>production/backups/</code>。快照包含学生原图、档案和账号验证数据。另存到受控的离机位置，不能放进公开代码仓库、教师安装包或群文件。')),
      section('restore','先还原到新目录',
        p('停服，保留旧库。指定一个新的空目录和快照的完整路径。下面以 Windows 为例。') +
        '<pre><code>node server/index.cjs --restore "D:\\backup\\snapshot.sqlite" --data-dir "D:\\st-check"</code></pre>' +
        p('先在隔离环境中启动新目录，核对学期、班级、学生、原图和最近记录。严禁使用正式目录作为还原目标。') +
        '<pre><code>node server/index.cjs --data-dir "D:\\st-check"</code></pre>'),
      section('verify','恢复后的账号与记录',
        p('已激活账号使用快照当时的密码重新登录。原有会话及未用邀请码失效。重新核实停用人员与分工，补发必要的邀请码，确认后再让老师连接。') +
        p('如果只想查询上一个学期，无需还原数据库，直接【查看历史档案|term/history】。'))
    ], '备份快照 恢复数据库 还原档案 找回')
  chapter(help,'update','软件更新',
    p('联席和主讲使用同一个教师端。先保存工作，再根据当前版本升级。完整变化见【更新日志|changelog】。'),
    [
      section('changes','怎样收到提醒',
        p('从 v2.1.0-beta.2 起，教师端默认开启更新提醒。联网启动时检查一次，之后每隔 6 小时检查一次，断网后会重试。检查只读取公开版本信息，不上传教学资料。') +
        p('新功能、新板块和问题修复都会随版本一起通知，提醒最多显示 6 条。在设置里关闭提醒后，仍可主动检查。'),
        '自动更新 新功能 通知 检查更新'),
      section('teacher','从工作台更新教师端',
        steps('保存手头的工作，直接点提醒中的「更新」。也可以从左下角齿轮进入「软件更新」。','等待自动下载、校验和安装。工作台会自行重新载入。','重新登录原来的账号，查看最近的学生记录、原图和待办。') +
        p('更新只替换双提程序，保留笔记、Copilot 和个人设置。首次升级本机数据库时会先在 <code>.shuangti</code> 下创建备份。正式档案仍由机构保管。'),
        '升级 更新包 原数据 备份 新版本'),
      section('first','第一次从 beta.1 升级',
        p('同步试用版 v2.1.0-beta.1 没收到提醒时，按以下步骤手动升级一次。') +
        steps('保存并完全关闭旧仓库。按设备【下载教师端|install/download】，解压到<strong>新文件夹</strong>，勿覆盖旧仓库。','用 Obsidian【打开新教师端|install/open】，在选择身份页点「软件更新 → 升级旧仓库」。','选中已关闭的旧教师端文件夹。升级完成后，关闭新仓库，回到原来的仓库继续使用。') +
        note('直连 2.0 请单独保留','「升级旧仓库」仅适用于同步试用版 v2.1.0-beta.1 及之后的版本。直连 2.0 的笔记和图片需要另行迁移，请勿覆盖。'),
        '旧版本 旧版迁移 旧仓库 未收到 没有收到 下载 解压'),
      section('backup','机构服务由管理员更新',
        p('主控台会提示新版。机构服务需由技术人员另行升级。先核对兼容版本，通知老师暂停写入，保留原程序，备份数据目录并【验证快照|restore】。') +
        p('升级后先核对登录、名单、原图、任务和消息。遇到不一致时暂停写入，联系负责部署的同事。'),
        '备份数据 恢复数据 数据丢失 备案 历史记录'),
      section('release','从哪里拿新版',
        p('请使用机构发放的安装包，或从<a href="https://github.com/cecilwwww-cmd/shuangti/releases" rel="noopener noreferrer" target="_blank">版本发布页</a>按角色和系统下载对应的安装包。不要安装源代码压缩包。'))
    ])

  // 每个版本都有独立锚点。整册和打印保留所有条目，网页阅读时再启用折叠与筛选。
  const kinds = ['新增','调整','修复']
  const logText = text => String(text).replace(/[&<>【】]/g, c => '&#'+c.codePointAt(0)+';')
  const releases = (Array.isArray(window.ST_CHANGELOG) ? window.ST_CHANGELOG : []).filter(r =>
    r && /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(r.version) &&
    /^\d{4}-\d{2}-\d{2}$/.test(r.date) && Array.isArray(r.items))
  const filters = '<div class="log-tools"><div class="log-filters" role="group" aria-label="按更新类型筛选">' +
    ['全部', ...kinds].map(type=>'<button type="button" aria-pressed="'+(type==='全部')+'">'+type+'</button>').join('') +
    '</div><button class="log-toggle" type="button">全部展开</button></div><p class="log-status" role="status"></p>'
  const versions = releases.map(({version,date,items},i) => {
    const id = 'v'+version.replaceAll('.','-')
    const changes = items.filter(item => item && kinds.includes(item.type) && item.text)
    const counts = kinds.map(type => {
      const count = changes.filter(c=>c.type===type).length
      return count ? '<span data-kind="'+type+'">'+type+' '+count+'</span>' : ''
    }).join('')
    const rows = changes.map(({type,text}) =>
      '<li data-kind="'+type+'"><span>'+type+'</span><span>'+logText(text)+'</span></li>').join('')
    return section(id, 'v'+version,
      '<span class="log-meta"><time datetime="'+date+'">'+date+'</time>' +
      (i===0?'<span class="log-new">最新</span>':'') + '<span class="log-counts">'+counts+'</span></span>' +
      '<ul class="log-items" id="items-'+id+'">'+rows+'</ul>')
  })
  chapter(help,'changelog','更新日志',
    p('工作台的更新提醒最多列出 6 条变化。这里可以按版本查看完整内容。安装步骤见【软件更新|update】。') +
    (versions.length ? filters : p('暂时没有本地更新记录，请查看【版本发布页|update/release】。')),
    versions, '新版 版本记录 更新内容 历史版本 功能变化')

  window.ST_BIND_CHANGELOG = (reading, anchor) => {
    const log = reading.querySelector('#changelog')
    if (!log || !versions.length) return
    const toggler = log.querySelector('.log-toggle')
    const tabs = [...log.querySelectorAll('.log-filters button')]
    const rows = [...log.querySelectorAll('section')]
    const button = row => row.querySelector('h2 button')
    const open = row => button(row).getAttribute('aria-expanded')==='true'
    const show = (row,value) => button(row).setAttribute('aria-expanded',String(value))
    const visible = () => rows.filter(row=>!row.classList.contains('log-skip'))
    function refresh() {
      const shown = visible()
      toggler.disabled = !shown.length
      toggler.textContent = shown.length && shown.every(open) ? '全部收起' : '全部展开'
    }
    function filter(tab) {
      const choice = tab.textContent
      tabs.forEach(item=>item.setAttribute('aria-pressed',String(item===tab)))
      let total = 0
      for (const row of rows) {
        let count = 0
        for (const piece of row.querySelectorAll('[data-kind]')) {
          const match = choice==='全部' || piece.dataset.kind===choice
          piece.classList.toggle('log-skip',!match)
          if (match && piece.tagName==='LI') count++
        }
        row.classList.toggle('log-skip',!count)
        row.classList.remove('log-end')
        total += count
      }
      const shown = visible()
      shown.at(-1)?.classList.add('log-end')
      if (choice!=='全部' && total && !shown.some(open)) show(shown[0],true)
      const status = log.querySelector('.log-status')
      status.classList.toggle('log-quiet',!!total)
      status.textContent = total ? shown.length+' 个版本，共 '+total+' 条记录' : '暂时没有「'+choice+'」记录。'
      refresh()
    }
    if (!log.classList.contains('log-live')) {
      for (const row of rows) {
        const heading = row.querySelector('h2')
        const control = document.createElement('button')
        control.type = 'button'
        control.textContent = heading.textContent
        control.setAttribute('aria-controls',row.querySelector('ul').id)
        control.append(row.querySelector('.log-meta'))
        heading.replaceChildren(control)
        show(row,false)
        control.onclick = () => { show(row,!open(row)); refresh() }
      }
      log.classList.add('log-live')
      for (const tab of tabs) tab.onclick = () => filter(tab)
      toggler.onclick = () => {
        const shown = visible()
        const expand = !shown.every(open)
        for (const row of shown) show(row,expand)
        refresh()
      }
      filter(tabs[0])
    }
    const selected = rows.find(row=>row.id==='changelog/'+anchor)
    if (selected) {
      filter(tabs[0])
      show(selected,true)
      refresh()
    }
  }
  chapter(help,'trouble','常见问题',
    p('先看当前机构、登录身份和学期。下面按你看到的现象逐项排查。'),
    [
      section('open','打开文件夹只显示一篇笔记',
        p('确认解压完整，打开的是包含 <code>00 从这里开始.md</code> 和 <code>.obsidian</code> 的那一级文件夹。核实来源后检查插件状态，再从【命令面板|install/open】打开工作台。'),
        '打开失败 空白页 插件没启动 打不开'),
      section('empty','登录后学生名单是空的',
        p('先核对机构地址、身份和年份，再核对学期、期次及班级筛选。还没有学生，请管理员查看该期分工。新老师未分到学生也可有账号。请勿重复建档。'),
        '名单为空 看不到学生 找不到学生 不显示学生 还没分到学生'),
      section('sync','对方看不到我保存的内容',
        steps('先核对双方是否连接了同一机构。两台电脑各开的本机体验不会互通。','对照学期、期次和班级，检查主讲与联席是否负责同一学生。','检查保存结果和网络。重新连接后先查档案，再判断是否要重试。'),
        '没收到消息 同步失败 看不到记录 实时同步'),
      section('edit','能看到档案，为什么不能改',
        p('主讲只读，已封存学期也只读。联席仅能维护本人负责的在读学生。查看【历史档案|term/history】后记得切回当前学期。')),
      section('upgrade','为什么没收到更新提醒',
        p('在左下角齿轮打开【软件更新|update】，检查是否已开启提醒、网络是否畅通、当前版本是否已是最新。旧版没有此入口时，请先看【第一次从 beta.1 升级|update/first】。'),
        '无法更新 收不到更新通知'),
      section('contact','还需要协助',
        p('告诉管理员你使用的系统、版本、身份、学期、操作步骤和提示文字。截图请遮住学生信息、账号、密码和邀请码。不要把真实档案上传到公开问题区。'))
    ],'常见问题 故障 联系帮助')
  window.ST_GUIDE = pages
})()
