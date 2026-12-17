// These tools are selected explicitly. A typed or spoken goal never selects them.
export const shortcuts = Object.freeze({
  document:'飞书 · 新建空白文档',
  chinext:'行情 · 创业板指'
})

// Keep messaging out of the desktop automation loop.
export function intent(goal) {
  if(typeof goal!=='string')return
  const input=goal.trim().replace(/^(?:麻烦|请)?(?:你)?(?:帮我|给我|替我)?\s*/u,'')
  const file=input.match(/^(?:(?:打开|启动|用|在)\s*(?:微信|WeChat)\s*[，,]?\s*(?:然后|并|里|中)?)?\s*(?:给|向)\s*(?:微信)?文件(?:传输)?助手\s*(?:发送|发|说)(?:一条消息|一条信息|一句话|一句|一条|消息)?[：:，,\s]*(.+)$/iu)
  if(file) {
    const message=file[1].trim().replace(/^“(.+)”$|^「(.+)」$|^"(.+)"$/u,'$1$2$3')
    if(message && message.length<=120)return {routine:'draft',message}
  }
  if(/微信|wechat|文件(?:传输)?助手/iu.test(input))return {routine:'manual'}
}

export function direct(job){
  const manual=intent(job.goal)
  if(manual)return manual
  if(job.mode==='control' && !job.until && Object.hasOwn(shortcuts,job.shortcut) &&
     job.goal===shortcuts[job.shortcut])return {routine:job.shortcut}
}

export const outcomes={
  'chat-view':'已读取微信窗口文字，仅在本机预览',
  'chat-draft':'已填入草稿，未发送。请自行核对收件人和内容。',
  'chat-check':'未确认是否写入，请核对输入框，不要重复填写。',
  'chat-unavailable':'未找到微信、可读文字或空白聊天输入框。请手动操作。',
  locked:'屏幕已锁定，解锁后请重新提交',
  marked:'已标出目标',matched:'已看到预期回执',handoff:'此步骤需要手动处理，已停止操作',quote:'已获取当日行情',
  opened:'已打开应用', 'page-opened':'行情页已打开，未取得当日数据，请查看页面时间',
  'app-missing':'未找到应用，请确认已安装', 'open-failed':'未能激活目标窗口，检查登录状态或应用是否在其他桌面',
  'manual':'请在微信里手动操作。插件不会点击或输入。',
  'draft':'请复制草稿，在微信文件传输助手内手动粘贴并发送。',
  'desktop-busy':'已有任务占用桌面，请先结束当前操作',
  'doc-created':'已创建空白飞书文档', 'doc-unknown':'未能确认创建结果，请先检查飞书云空间，避免重复创建',
  'lark-login':'请先登录 lark-cli 并授予文档创建权限，再重试',
  'lark-missing':'未找到 lark-cli，请先安装并登录飞书 CLI',
  'need-access':'请在权限检查中开启辅助功能和屏幕录制，再重试',
  'input-blocked':'请在 DSH 自动电脑操作的偏好设置中允许键鼠请求',
  'target-missing':'未能唯一定位目标，请展开目标窗口后重试',
  'focus-changed':'前台窗口已切换，已停止操作', 'no-screen':'没有读到画面，请检查屏幕录制权限',
  'model-reports-done':'模型认为已完成，请核对实际结果', 'step-limit':'已达到步数上限，请核对进度',
  'repeat-blocked':'检测到重复动作，已停止', blocked:'模型无法确定下一步，请补充目标',
  'stopped-or-failed':'任务停止或规划失败，请检查控制条和模型',
  'online-failed':'在线请求失败，请检查 API 配置', timeout:'任务超时，请检查目标窗口',
  interrupted:'操作中断，请核对当前窗口',restarted:'上次退出时中断，未自动重放',
  unverified:'未匹配预期回执', 'user-stopped':'控制条已关闭，未自动重试'
}
