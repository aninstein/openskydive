// These tools are selected explicitly. A typed or spoken goal never selects them.
export const shortcuts = Object.freeze({
  document:'飞书 · 新建空白文档',
  chinext:'行情 · 创业板指'
})

// Optional panel tools never intercept a desktop request.
export function chatTools(goal) {
  if(typeof goal!=='string')return
  const input=goal.trim().replace(/^(?:麻烦|请)?(?:你)?(?:帮我|给我|替我)?\s*/u,'')
  const file=input.match(/^(?:(?:打开|启动|用|在)\s*(?:微信|WeChat)\s*[，,]?\s*(?:然后|并|里|中)?)?\s*(?:给|向)\s*(?:微信)?文件(?:传输)?助手\s*(?:发送|发|说)(?:一条消息|一条信息|一句话|一句|一条|消息)?[：:，,\s]*(.+)$/iu)
  if(file) {
    const message=file[1].trim().replace(/^“(.+)”$|^「(.+)」$|^"(.+)"$/u,'$1$2$3')
    if(message && message.length<=120)return {message}
  }
  if(/微信|wechat|文件(?:传输)?助手/iu.test(input))return {}
}

export function direct(job){
  if (job.mode !== 'control' || job.until) return
  // Only a complete launch request can finish on activation alone.
  if (!job.shortcut && typeof job.goal === 'string') {
    const command = withoutHesitation(job.goal).replace(/[。！!，,]+$/u,'').trim()
    const name = (command.match(/^(?:麻烦|请)?你?(?:帮我|给我|替我)?\s*(?:打开|点开|启动|切换到|切到|唤起|调出)\s*(?:一下|下)?\s*(?:那个|这个)?\s*(.+?)(?:客户端|应用)?(?:吧|一下)?$/iu) ??
      command.match(/^(?:please\s+)?(?:open|launch|start|switch to)\s+(.+?)\.?$/iu))?.[1].trim()
    if (!name) return
    if (/^谷歌浏览器$/u.test(name)) return {routine:'application',goal:'Chrome'}
    if (!job.remote && !job.dockOnly && /^iTerm2$/iu.test(name)) return {routine:'iterm'}
    // This is a directory opener, never a command line or a model-selected path.
    if (!job.remote && !job.dockOnly && /^i\s*term\s*(?:2|二|two)?\s*[，,]?\s*(?:然后|并|再)?\s*(?:cd\s*(?:到|进入)?|切换到|进入|打开)\s*下载(?:目录|文件夹)$/iu.test(name))
      return {routine:'itermDownloads'}
    if (/^(微信|wechat)$/iu.test(name)) return {routine:'wechat'}
    if (/^Docker(?: Desktop)?$/iu.test(name)) return {routine:'application',goal:'Docker'}
    // Reserve exact common application names. A compound goal still needs the planner.
    if (/^(飞书|Lark|Feishu|计算器|Calculator|访达|Finder|浏览器|Browser|Safari|Chrome|Google Chrome|备忘录|Notes|日历|Calendar|邮件|Mail|文本编辑|TextEdit|预览|Preview|系统设置|System Settings|提醒事项|Reminders|音乐|Music|照片|Photos|ChatGPT|Codex|Xcode|Visual Studio Code|Slack|Zoom|钉钉|DingTalk|QQ)$/iu.test(name))
      return {routine:'application',goal:name}
  }
  if(Object.hasOwn(shortcuts,job.shortcut) &&
     job.goal===shortcuts[job.shortcut])return {routine:job.shortcut}
}

export const outcomes={
  'local-model-format':'模型未返回可用的操作，请补充目标或切换模型',
  'local-model-error':'推理失败，请检查模型是否可用',
  'changed-plan':'已按要求跳过指定步骤，其他步骤已核验',
  'needs-control':'需明确允许操作',
  'needs-host':'请在宿主对话中继续，未执行桌面操作','needs-clarification':'请明确要查看、标出还是操作目标',
  'intent-unavailable':'意图确认失败，未操作电脑','board-requested':'已交给画板，请核对画面',
  answered:'已回答问题', 'text-unavailable':'请在模型设置中选择已安装、支持文字问答的本机模型',
  'text-failed':'模型未返回完整回答，请缩短问题或切换模型',
  'game-verified':'已核对游戏得分，达到目标','game-review':'本局未核实达到目标','read-answered':'已读出画面内容',
  'web-verified':'已核对网页结果', 'web-unverified':'页面未显示预期结果，已停止，未重放操作',
  taught:'已完成分步讲解', navigated:'浏览器已打开目标地址', 'web-submitted':'网址已交给浏览器，尚未核对页面内容',
  'draft-verified':'已核对草稿，未发送','handoff-pending':'等待宿主分析，未操作桌面',
  'handoff-restricted':'原文含限制或敏感信息，已保留在本机，未交给宿主',
  'handoff-unbound':'未连接到来源宿主，原文已保留','handoff-ready':'宿主已返回建议，等待核对',
  calculated:'已核对计算器结果', 'calc-local':'已在本机算出结果，未能核对计算器显示',
  'no-progress':'画面没有进展，已停止重复等待。请补充目标或网址',
  'live-ended':'实时协作已结束','voice-unavailable':'本机语音中断，请检查麦克风、普通话听写和语音识别权限',
  'chat-view':'已读取微信窗口文字，仅在本机预览',
  'chat-draft':'已填入草稿，未发送。请自行核对收件人和内容。',
  'chat-check':'未确认是否写入，请核对输入框，不要重复填写。',
  'chat-unavailable':'未找到微信、可读文字或空白聊天输入框。请手动操作。',
  locked:'屏幕已锁定，解锁后请重新提交',
  marked:'已标出目标',matched:'已看到预期回执',handoff:'此步骤需要手动处理，已停止操作',quote:'已获取当日行情',
  filled:'已填写并回读核对，未提交',
  opened:'已打开应用', 'page-opened':'行情页已打开，未取得当日数据，请查看页面时间',
  'dock-missed':'未能点击程序坞图标，已停止','display-restricted':'窗口不在指定屏幕，已停止跨屏操作',
  'app-missing':'未找到应用，请确认已安装', 'open-failed':'未能激活目标窗口，检查登录状态或应用是否在其他桌面',
  'manual':'旧版任务未执行，可重新提交。',
  'draft':'请复制草稿，在微信文件传输助手内手动粘贴并发送。',
  'desktop-busy':'已有任务占用桌面，请先结束当前操作',
  'doc-created':'已创建空白飞书文档', 'doc-unknown':'未能确认创建结果，请先检查飞书云空间，避免重复创建',
  'lark-login':'请先登录 lark-cli 并授予文档创建权限，再重试',
  'lark-missing':'未找到 lark-cli，请先安装并登录飞书 CLI',
  'need-access':'请在权限检查中开启辅助功能和屏幕录制，再重试',
  'input-blocked':'请在 DSH 自动电脑操作的偏好设置中允许键鼠请求',
  'ambiguous-recipient':'有多个同名联系人，未发送', 'recipient-unverified':'无法核实当前会话，未发送',
  'draft-mismatch':'收件人或草稿不一致，未发送', 'send-unknown':'发送结果不确定，请核对会话，勿重复发送',
  'message-visible':'当前会话已出现本次新增的发出消息',
  'action-issued':'已派发操作，任务结果尚未核实',unstable:'目标持续变化，未继续点击',
  'target-missing':'当前画面无法唯一定位目标',
  'focus-changed':'暂时无法核对目标窗口，请回到目标页面', 'no-screen':'没有读到画面，请检查屏幕录制权限',
  'plan-changed':'后续计划有变，请核对最新指令',
  'model-reports-done':'只有模型判断，未取得完成回执', 'step-limit':'已达到步数上限，剩余操作未执行',
  'plan-invalid':'任务拆解未通过校验，未执行操作',
  'plan-failed':'未能生成可执行的任务列表',
  'ambiguous-window':'同一屏有多个匹配窗口，无法唯一定位目标',
  'repeat-blocked':'检测到重复动作，已停止', blocked:'模型无法确定下一步，请补充目标',
  'stopped-or-failed':'任务停止或规划失败，请检查控制条和模型',
  'online-format':'模型未返回有效动作','online-action':'模型动作超出当前模式允许的范围',
  'online-config':'在线配置已变化，请重新选择模型','online-response':'接口返回格式不兼容',
  'online-network':'无法连接在线服务','online-timeout':'在线请求超时',
  'online-failed':'在线任务出错，未获得具体原因', timeout:'任务超时，请检查目标窗口',
  interrupted:'操作中断，请核对当前窗口',restarted:'上次退出时中断，未自动重放',
  unverified:'未匹配预期回执', 'user-stopped':'控制条已关闭，未自动重试'
}

// Resolve only a submitted, complete destination. Never derive a URL from
// screenshots, model responses or the conversation history.
const sites=new Map(Object.entries({
  '百度':'www.baidu.com','百度首页':'www.baidu.com','谷歌':'www.google.com','谷歌首页':'www.google.com','谷歌官网':'www.google.com','google':'www.google.com',
  '必应':'www.bing.com','bing':'www.bing.com','知乎':'www.zhihu.com','淘宝':'www.taobao.com',
  '京东':'www.jd.com','github':'github.com','哔哩哔哩':'www.bilibili.com','b站':'www.bilibili.com',
  '微博':'weibo.com','小红书':'www.xiaohongshu.com','抖音':'www.douyin.com','油管':'www.youtube.com',
  'youtube':'www.youtube.com','苹果官网':'www.apple.com','openai':'openai.com'
}))
const polite=/^(?:麻烦|请)?你?(?:帮我|给我|替我)?\s*(?:先)?\s*/u
export const withoutHesitation=goal=>goal.trim().replace(/^(?:嗯+|呃+|额+)[，,。\s]*(?=(?:请|帮我|打开|启动|切换|用|在|找|点|输入|先))/u,'')
export const trim=goal=>withoutHesitation(goal).replace(polite,'').replace(/[。！!，,]+$/u,'').trim()
const connect=/^[\s，,。]*(?:然后|并且|接着|再帮我|之后|并|再)?[，,\s]*(?:帮我)?/u
export function webPlan(goal){
  const text=trim(goal)
  const app=text.match(/^(?:打开|启动|用|使用|在|切到|切换到)?\s*(?:一下|下)?(?:那个|这个)?\s*(浏览器|谷歌浏览器|Safari|Google Chrome|Chrome|Edge|火狐浏览器)(?:里|上|中)?/iu)
  const prefix=app?.[1].toLowerCase()
  const rest=app?text.slice(app[0].length).replace(connect,''):text
  const browser=prefix==='safari'?'safari':prefix==='edge'?'edge':prefix==='火狐浏览器'?'firefox':
    /chrome|谷歌浏览器/.test(prefix||'')?'chrome':'default'
  const search=rest.match(/^(?:打开(?:百度|谷歌|必应)[，,\s]*(?:然后|并)?|用(?:百度|谷歌|必应))?(?:搜索|搜一下|搜一搜|查一下|查找|查询|搜|上网查|在网上搜)\s*(?:一下|下)?\s*(.+)$/u)
  const look=app && rest.match(/^(?:看一下|看看|查看|看下|了解一下|看)\s*(.+)$/u)
  const raw=rest.replace(/^(?:打开|访问|进入|前往|转到|浏览|跳转到|open\s+)\s*(?:一下|下)?\s*/iu,'')
  const host=sites.get(raw.toLowerCase().replace(/(?:的)?(?:网站|首页|官网)$/u,''))??sites.get(raw.toLowerCase())??raw
  if(!search && !look && (app || raw!==rest || /^https?:\/\//iu.test(raw)) &&
    /^(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,63}(?::\d{1,5})?(?:[/?#][^\s，。！？“”<>\\]*)?$/iu.test(host) &&
    !/然后|接着|并且/u.test(host)){
    try{
      const url=new URL(/^https?:/iu.test(host)?host:'https://'+host)
      if(!url.username && !url.password)return {routine:'webpage',goal:url.href,engine:browser}
    }catch{}
  }
  const q=(search||look)?.[1]?.trim()
  if(!q || q.length>300 || /[\r\n]|然后|接着|并且|[，,]\s*(?:再|并|点击|发送|打开)/u.test(q))return
  if(!app && !/^(?:打开(?:百度|谷歌|必应)|用(?:百度|谷歌|必应)|搜索|搜一下|搜一搜|上网查|在网上搜)/u.test(rest))return
  const url=new URL(/^(?:打开|用)百度/.test(rest)?'https://www.baidu.com/s':/^(?:打开|用)谷歌/.test(rest)?'https://www.google.com/search':'https://www.bing.com/search')
  url.searchParams.set(url.hostname.includes('baidu')?'wd':'q',q)
  return {routine:'webpage',goal:url.href,engine:browser}
}

// Preserve the remaining request after opening a URL. A page-launch receipt
// cannot satisfy a later instruction to read, locate or operate a control.
export function webContinuation(text){
  const boundaries=[...text.matchAll(/[，,。]?\s*(?:然后|接着|并且|之后再|，再|,再|再帮我)\s*/gu)]
  for(const match of boundaries.reverse()){
    const remaining=text.slice(match.index+match[0].length).trim()
    if(!remaining)continue
    const page=webPlan(text.slice(0,match.index))
    if(page)return {page,remaining}
  }
}

export function personalPlan(job) {
  const basic=direct(job)
  if(basic || job.mode!=='control'||job.until||job.shortcut)return basic
  const goal=trim(job.goal)
  const quantity=goal.match(/^(?:(?:打开|用)计算器[，, ]*)?(?:算一下|计算)?\s*(\d{1,8})\s*件[，, ]*每件\s*(\d{1,8}(?:\.\d{1,2})?)\s*元?[，, ]*(?:不对[，, ]*)?数量改成\s*(\d{1,8})\s*件?$/u)
  if(quantity)return {routine:'calculator',goal:quantity[3]+'*'+quantity[2]}
  const arithmetic=goal.match(/^(?:打开|启动|用|使用)\s*(?:一下)?(?:那个|这个)?(?:计算器|calculator)[，,\s]*(?:然后|并且|并|接着|来)?\s*(?:帮我)?(?:计算|算一下|算一算|算出|算|输入|加一下(?=\s*\d+\s*[+加]))?(?:一下|下)?\s*(\d{1,12}(?:\.\d+)?\s*(?:[xX×*+÷/\-]|加上?|减去?|乘以?|除以)\s*\d{1,12}(?:\.\d+)?(?:\s*(?:再)?(?:[+\-]|加上?|减去?)\s*\d{1,12}(?:\.\d+)?)?)\s*(?:[，,]保留结果|等于多少|是多少|=|[?？])?$/iu)
  if(arithmetic){
    const expression=arithmetic[1].replace(/\s/g,'').replace(/[xX×]|乘以?/u,'*').replace(/÷|除以/u,'/').replace(/再/gu,'').replace(/加上?/gu,'+').replace(/减去?/gu,'-')
    return {routine:'calculator',goal:expression}
  }
  if(!webContinuation(goal))return webPlan(goal)
}

// Treat the caption as display data, even when it contains a command.
export function annotationIntent(raw) {
  if(typeof raw!=='string')return
  const text=trim(raw)
  if(/^(?:用|使用)?(?:文字标注|文字说明|指针|箭头|圈选|标出|标注|指向|指出|圈出|圈一下|(?:指针|箭头)(?:指向|指出|标出|指一下))$/u.test(text))return
  const circle=text.match(/^把(.+?)圈起来$/u)
  const match=text.match(/^(?:用|使用)?(文字标注|文字说明|指针(?:指向|指出|指一下)|指向|指出|箭头(?:指向|标出|指一下)|圈选|圈出|圈一下|标出|标注)(?:一下)?\s*(.+)$/u)
  if(!circle && !match)return
  const verb=circle?'圈出':match[1]
  const content=circle?.[1]??match[2]
  const parts=content.match(/^(.+?)(?:[，,]?\s*(?:写上|标为|写着|说明为|为|[：:])\s*[「“"]([^」”"\r\n]{1,100})[」”"]|[：:]\s*(.{1,100}))$/u)
  const label=(parts?.[1]??content).trim().replace(/^[「“"](.+?)[」”"](按钮)?$/u,'$1$2')
  if(!label || /[?？]|(?:吗|是什么意思|的原理)$/u.test(label))return
  const tool=verb.startsWith('文字')?'text':verb.startsWith('圈')?'ring':
    verb.startsWith('箭头')?'arrow':verb.startsWith('指')?'pointer':'highlight'
  return {tool,label,caption:(parts?.[2]??parts?.[3])?.trim()}
}

// Only split explicit display commands. Text inside a quoted label or
// caption stays literal, including “然后” and punctuation.
export function annotationPlan(raw) {
  if(!annotationIntent(raw))return []
  const text=trim(raw)
  const steps=[]
  const breaks=/「[^」]*」|“[^”]*”|"[^"]*"|[，,。\s]*(?:然后|接着|之后|最后|再|并且|同时|[，,。])\s*/gu
  let start=0
  for(const match of text.matchAll(breaks)){
    if(/^[「“"]/u.test(match[0]))continue
    const next=match.index+match[0].length
    const step=annotationIntent(text.slice(start,match.index))
    if(!step || !annotationIntent(text.slice(next)))continue
    steps.push(step)
    start=next
  }
  steps.push(annotationIntent(text.slice(start)))
  return steps
}

export function explicitDesktop(text) {
  const goal=trim(text)
  if(/^(?:请|麻烦)?你?(?:帮我|给我|替我)?(?:试|来)?玩.+分[。！!]?$/u.test(goal)&&!/[?？]|能不能|不要|能否|怎么/.test(goal))return true
  if(annotationIntent(goal)||searchTask(goal)||lessonPlan(goal)||personalPlan({goal,mode:'control'})||webContinuation(goal))return true
  return /^(?:打开|启动|切换到|访问|点击|单击|双击|右键|滚动|拖动|输入|标出|指出|标注|操作一下电脑|操作电脑|在(?:浏览器|微信|飞书|电脑|屏幕)|读一下屏幕|看看屏幕)/u.test(goal)
    && !/[?？]|(?:吗|怎么办|怎么做|的方法|的步骤|的原理|是什么意思|会怎样)$/u.test(goal)
}

// Site names only choose where the lesson starts. Steps always depend on
// live observations, never a site-specific list of controls or coordinates.
export function lessonPlan(goal){
  if(!/教我|教一下|教学|手把手|一步步|分步讲解|边.*边.*讲|演示|怎么(?:用|操作|进行|搜索)|如何(?:使用|操作|在|搜索)/iu.test(goal))return
  if(/不要教|不用演示|只用文字|只告诉我|不要打开|不要操作/u.test(goal))return
  const domain=goal.match(/(?:https?:\/\/)?(?:[a-z\d-]+\.)+[a-z]{2,63}(?:[/?#][\w./?&%#=-]*)?/iu)?.[0]
  const site=domain||[...sites.keys()].find(k=>goal.toLowerCase().includes(k))
  if(!site&&!/页面|网页|网站|屏幕|这里|当前|这个软件|这个应用|演示操作|边.*边.*讲/u.test(goal))return
  const page=site?webPlan('打开'+site):undefined
  const demo=/边(?:操作|点|点击).*边(?:讲|解说)|帮我点击演示|自动点击演示|你来操作/u.test(goal)&&!/不要|别点|只标|我自己/u.test(goal)
  return {page,demo}
}

// Compile only fully specified search requests. The query must come from the
// user. No URL, button location or result destination is supplied by a model.
export function searchTask(goal) {
  if(typeof goal!=='string' || /不要|别点|只标|只讲|自己点|我自己|不用|请问|如何|怎么|[\r\n]/u.test(goal))return
  const teach=/边(?:操作|点击|点)边(?:讲解|讲|解说)|自动点击演示|你来操作/u
  const demo=teach.test(goal)
  if(!demo && /教学|教我|演示|讲解|手把手/u.test(goal))return
  const text=trim(goal.replace(teach,'').replace(/^[，,\s]+/u,'')).replace(/^去\s*/u,'')
  const normalized=text.replace(/(?:在)?搜索框(?:里|中)?(?:输入|填入)/u,'搜索')
    .replace(/[，,]\s*(?:然后|再|并)?(?:点击|点一下|按下)(?:搜索|查询)(?:按钮|键)?(?=[，,]|$)/u,'')
    .replace(/(?:然后|接着|并且|再)\s*在(?:网页|页面)(?:上|中)?搜索/u,'，搜索')
  const m=normalized.match(/^(.{1,240}?)(?:站内)?(?:搜索|搜一下|搜一搜|查询)\s*(?:一下)?\s*(.+)$/u)
  if(!m)return
  let prefix=m[1].replace(/[，,\s]*(?:然后|接着|并且|并|再)?[，,\s]*$/u,'')
  if(/^(?:用|在)?(?:浏览器|Chrome|Safari|Edge)$/iu.test(prefix))return
  if(/^(?:用|在)/u.test(prefix)&&!/(?:浏览器|Chrome|Safari|Edge)/iu.test(prefix))prefix=prefix.slice(1)
  const page=webPlan(/^(?:打开|访问|进入|用|在|使用|启动|前往)/u.test(prefix)?prefix:'打开'+prefix)
  if(!page || new URL(page.goal).search)return
  const parts=m[2].match(/^(.+?)(?:[，,。\s]*(?:然后|并且|接着|之后|再|并)?[，,\s]*(?:再)?(?:点击|点开|打开|进入)\s*(?:第([一二三四五六七八九1-9])(?:条|个|项)(?:自然)?(?:搜索)?(?:结果|链接)?|[「“"]([^」”"]+)[」”"])(?:的详情页)?)?$/u)
  if(!parts)return
  const [,raw,rank,title]=parts
  const query=raw.trim().replace(/^[「“"](.+)[」”"]$/u,'$1')
  if(!query || /^框/.test(query) || query.length>160 || /[，,。；;]|然后|接着|并且|再(?:点|开|输)|点击|打开|进入|提交|发送|支付|密码|验证码|删除|登录|授权|讲解|演示/u.test(query))return
  if(!rank && !title && !demo)return
  return {page,query,demo,rank:rank?(Number(rank)||'一二三四五六七八九'.indexOf(rank)+1):undefined,title}
}
