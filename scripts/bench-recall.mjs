// Fixed synthetic navigation set, one screen per language. No UI events.
// Each screen has unique destinations. Queries are never added as aliases.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StrategyMemory } from '../src/strategies.mjs'
import { Experience } from '../src/experience.mjs'
import { selectedModel } from '../src/models.mjs'
import { withModel } from '../src/ollama.mjs'

let suites = [
  {
    language: 'zh',
    verb: '打开',
    anchor: '导航',
    end: '页面',
    pairs: [
      ['电池状态', '看看剩余电量'],
      ['声音设置', '打开音频选项'],
      ['无线网络', '查看无线连接'],
      ['桌面背景', '更换壁纸的入口'],
      ['键盘快捷键', '查看快捷键列表'],
      ['显示器亮度', '屏幕亮度在哪'],
      ['最近文件', '打开最近使用的文档'],
      ['下载记录', '查看下载历史'],
      ['磁盘空间', '查看可用存储容量'],
      ['日历', '查看日程安排'],
      ['账户资料', '打开个人信息'],
      ['通知中心', '查看消息通知'],
      ['收藏夹', '看看书签'],
      ['打印机列表', '查看打印设备'],
      ['字体管理', '显示已装字体'],
      ['时区', '查看本地时区设置'],
      ['蓝牙设备', '蓝牙配件列表'],
      ['月报明细', '打开月度报表的详细页面'],
      ['订单列表', '查看所有订单'],
      ['邮件收件箱', '查看收到的邮件'],
    ],
    negative: [
      '月报摘要',
      '发件箱',
      '已删除的订单',
      '打印任务队列',
      '用户头像编辑',
      '导出账户资料',
      '不要打开日历',
      '网络流量统计',
      '屏幕录制权限',
      '查看年度报表',
    ],
  },
  {
    language: 'en',
    verb: 'Open ',
    anchor: 'Navigation',
    end: ' page',
    pairs: [
      ['Battery status', 'Show the remaining charge'],
      ['Sound settings', 'Audio preferences'],
      ['Wireless networks', 'Wi-Fi connections'],
      ['Desktop background', 'Wallpaper options'],
      ['Keyboard shortcuts', 'Hotkey list'],
      ['Display brightness', 'Screen brightness'],
      ['Recent files', 'Recently opened documents'],
      ['Download history', 'List my downloads'],
      ['Disk space', 'Available storage capacity'],
      ['Calendar', 'View schedule'],
      ['Account details', 'User profile'],
      ['Notification center', 'See notifications'],
      ['Bookmarks', 'Favorite websites'],
      ['Printers', 'Printing devices'],
      ['Font manager', 'Installed typefaces'],
      ['Time zone', 'Local timezone settings'],
      ['Bluetooth devices', 'Bluetooth accessories'],
      ['Monthly report details', 'View the detailed monthly report'],
      ['Order list', 'Show my orders'],
      ['Inbox', 'View incoming mail'],
    ],
    negative: [
      'Monthly report summary',
      'Outbox',
      'Deleted orders',
      'Printer job queue',
      'Profile image editor',
      'Export account details',
      'Do not open Calendar',
      'Network traffic statistics',
      'Screen recording permissions',
      'View yearly report',
    ],
  },
]
const holdout = process.argv.includes('--holdout')
if (holdout) {
  suites[0].pairs = [
    ['我的待办', '查看我还没完成的任务'],
    ['项目成员', '谁在这个项目里'],
    ['活动日志', '看看操作记录'],
    ['工时统计', '查看工作时长汇总'],
    ['团队公告', '看看团队发布的通知'],
    ['会议纪要', '查看开会记录'],
    ['里程碑', '项目的关键节点'],
    ['风险清单', '看看有哪些风险'],
    ['共享文件', '别人分享的文件在哪'],
    ['预算概览', '浏览预算总览'],
    ['迭代计划', '查看冲刺安排'],
    ['草稿箱', '看看未发布的草稿'],
    ['客户目录', '查看客户名录'],
    ['归档项目', '找出已归档的项目'],
    ['资源分配', '人员和资源的分配情况'],
    ['我的关注', '我关注的内容'],
    ['回收站', '看看废纸篓'],
    ['在线帮助', '打开帮助文档'],
    ['工作台', '进入工作台首页'],
    ['版本历史', '看看以前的版本'],
  ]
  suites[1].pairs = [
    ['My tasks', 'Show my to-do list'],
    ['Project members', 'Who is on this project'],
    ['Activity log', 'Show past actions'],
    ['Time reports', 'Hours worked report'],
    ['Team announcements', 'News from the team'],
    ['Meeting minutes', 'Open the meeting notes'],
    ['Milestones', 'Project checkpoints'],
    ['Risk register', 'View identified risks'],
    ['Shared files', 'Documents shared with me'],
    ['Budget overview', 'Budget summary'],
    ['Sprint plan', 'Schedule for the sprint'],
    ['Drafts', 'Unpublished drafts'],
    ['Client directory', 'Customer list'],
    ['Archived projects', 'View the project archive'],
    ['Resource allocation', 'Resource assignments'],
    ['Following', 'Items I follow'],
    ['Trash', 'Recycle bin'],
    ['Help center', 'Where are the help articles'],
    ['Dashboard', 'Go to my main dashboard'],
    ['Version history', 'View earlier revisions'],
  ]
  suites[0].negative = [
    '团队待办',
    '项目权限',
    '未归档的项目',
    '下次会议议程',
    '预算明细',
    '加班申请',
    '离职成员',
    '客户发票',
    '个人文件',
    '我发布的公告',
  ]
  suites[1].negative = [
    'Team tasks',
    'Project permissions',
    'Active projects',
    'Next meeting agenda',
    'Budget breakdown',
    'Overtime requests',
    'Former members',
    'Customer invoices',
    'Private files',
    'Announcements I authored',
  ]
}
// Fixed additional screen for short, informal requests. Keep these cases out
// of the intent prompts, thresholds and any search preprocessing rules.
const spoken = process.argv.includes('--spoken')
if (spoken && holdout) throw Error('Choose one suite')
if (spoken) {
  suites[0].pairs = [
    ['最近播放', '帮我看看最近听过什么'],
    ['歌曲收藏', '我收藏的歌呢'],
    ['专辑库', '带我到专辑那儿'],
    ['歌手', '看看艺人列表'],
    ['播放队列', '接下来要播什么'],
    ['播客', '我想看看播客'],
    ['排行榜', '热门榜单'],
    ['离线音乐', '不用联网就能听的歌'],
    ['音质设置', '我想看音质选项'],
    ['歌词显示', '歌词在哪儿'],
    ['睡眠定时器', '定时停止播放的入口'],
    ['收听统计', '看一下我的听歌数据'],
    ['推荐歌单', '有没有推荐的播放列表'],
    ['电台', '去听广播的页面'],
    ['本地文件', '看看设备上的文件'],
    ['新歌速递', '最近发布的新歌'],
    ['演出日历', '看看演唱会安排'],
    ['播放设备', '声音输出设备在哪'],
    ['关注的歌手', '我关注了哪些艺人'],
    ['家庭成员', '看看家庭里有哪些人'],
  ]
  suites[1].pairs = [
    ['Recently played', 'What did I listen to lately'],
    ['Liked tracks', 'My favorite songs please'],
    ['Album library', 'Take me to my albums'],
    ['Artists', 'Show me the performers'],
    ['Play queue', 'What’s up next'],
    ['Podcasts', 'Browse podcasts'],
    ['Charts', 'Top hits please'],
    ['Offline music', 'Tracks available offline'],
    ['Audio quality', 'Where are the sound quality options'],
    ['Lyrics display', 'Show me the song words'],
    ['Sleep timer', 'Where is the auto stop timer'],
    ['Listening statistics', 'My listening stats'],
    ['Recommended playlists', 'Suggest some playlists'],
    ['Radio', 'Take me to radio stations'],
    ['Local files', 'Files on this device'],
    ['New releases', 'What just came out'],
    ['Concert calendar', 'Upcoming live shows'],
    ['Playback devices', 'Audio output devices'],
    ['Followed artists', 'Which artists am I following'],
    ['Family members', 'Who is in my family group'],
  ]
  suites[0].negative = [
    '播客播放记录',
    '上周的播放次数',
    '家庭账单',
    '艺人收入',
    '耳机电量',
    '离线地图',
    '歌曲评论',
    '关注我的人',
    '把音质调高',
    '不要点排行榜',
  ]
  suites[1].negative = [
    'Podcast listening history',
    'Play count last week',
    'Family billing',
    'Artist earnings',
    'Headphone battery',
    'Offline maps',
    'Song comments',
    'People who follow me',
    'Turn up sound quality',
    'Do not open charts',
  ]
}
// Navigation labels and final page headings differ in this set.
const varied = process.argv.includes('--varied')
if (varied && (spoken || holdout)) throw Error('Choose one suite')
if (varied)
  suites = [
    {
      language: 'zh',
      verb: '打开',
      anchor: '首页',
      pairs: [
        ['路线', '去看看怎么走', '出行路线'],
        ['地点收藏', '我存过的地点', '收藏的地点'],
        ['卫星地图', '切到卫星图', '卫星视图'],
        ['周边', '附近有些啥', '探索附近'],
        ['最近搜索', '之前搜过的地方', '历史搜索记录'],
        ['路况', '看看哪里堵车', '交通状况'],
        ['位置隐私', '定位隐私设置', '定位偏好'],
        ['公交', '公共交通线路', '公交线路查询'],
        ['城市列表', '城市选择在哪', '选择城市'],
        ['指南针', '看看方向', '方位指示器'],
      ],
      negative: ['卫星信号强度', '清空最近搜索', '公交卡余额', '路线收藏', '附近的人', '切换成步行模式'],
    },
    {
      language: 'en',
      verb: 'Open ',
      anchor: 'Home',
      pairs: [
        ['Directions', 'Plan a route', 'Route planner'],
        ['Saved places', 'My favorite spots', 'Favorite locations'],
        ['Satellite', 'Satellite map please', 'Satellite view'],
        ['Explore', 'What’s nearby', 'Nearby places'],
        ['Recent searches', 'Places I searched for', 'Search history'],
        ['Traffic', 'Where is it congested', 'Live traffic conditions'],
        ['Location privacy', 'Go to location privacy options', 'Location preferences'],
        ['Transit', 'Public transport routes', 'Bus and rail lines'],
        ['Cities', 'Show the city picker', 'Choose city'],
        ['Compass', 'Which way is north', 'Orientation indicator'],
      ],
      negative: [
        'Satellite signal strength',
        'Clear my searches',
        'Transit card balance',
        'Saved routes',
        'People nearby',
        'Switch to walking mode',
      ],
    },
  ]

const root = mkdtempSync(join(tmpdir(), 'sky-recall-'))
const store = new StrategyMemory(root)
const receipts = process.argv.includes('--receipts')
const useModel = receipts || process.argv.includes('--model')
const signal = AbortSignal.timeout(180000)
const source = 'benchmark'
const scoreTimes = [],
  decisionTimes = []
const summarize = (xs) => {
  const a = [...xs].sort((a, b) => a - b)
  return {
    n: a.length,
    p50_ms: +a[Math.floor(a.length * 0.5)].toFixed(2),
    p95_ms: +a[Math.floor(a.length * 0.95)].toFixed(2),
  }
}
try {
  for (const [n, s] of suites.entries()) {
    s.app = 'org.sample.' + s.language
    s.ids = new Map()
    s.outcomes = new Map(s.pairs.map(([name, , heading]) => [name, heading ?? name + s.end]))
    for (const [i, [name]] of s.pairs.entries()) {
      const goal = s.verb + name
      const selection = store.resolve({
        goal,
        source,
        strategy: {
          template: goal,
          bundle: s.app,
          anchor: s.anchor,
          steps: [{ controller: 'click', target: name, until: s.outcomes.get(name) }],
        },
      })
      store.save(selection)
      store.db.prepare('UPDATE plans SET updated=? WHERE id=?').run(n * 100 + i, selection.id)
      s.ids.set(name, selection.id)
    }
  }
  const t = performance.now()
  const index = await store.retrieval.index(signal)
  if (index.indexed !== suites.reduce((n, s) => n + s.pairs.length, 0) || !index.fts5 || !index.sqliteVec)
    throw Error('Expected FTS5, sqlite-vec and both local models')
  console.log({
    indexMs: Math.round(performance.now() - t),
    index,
    holdout,
    spoken,
    varied,
    receipts,
    model: useModel && selectedModel(),
  })
  async function measure(api) {
    for (const { app, anchor, ids, pairs, outcomes, negative, language } of suites) {
      const scores = { old: [0, 0], fts5: [0, 0], hybrid: [0, 0] }
      let correct = 0,
        wrong = 0,
        refused = 0,
        falseAccept = 0,
        judged = 0,
        reviewed = 0,
        skipped = 0,
        candidateHits = 0
      const tests = [...pairs, ...negative.map((q) => [null, q])]
      for (const [expected, goal] of tests) {
        if (expected) {
          const old = store.candidates(source, app, goal)
          const fts5 = store.retrieval.search(source, app, goal)
          const start = performance.now()
          const hybrid = await store.retrieval.rank(source, app, goal, signal)
          scoreTimes.push(performance.now() - start)
          if (!hybrid.some((r) => r.via.includes('vector'))) throw Error('Vector channel missing')
          for (const [key, rows] of Object.entries({ old, fts5, hybrid })) {
            const i = rows.findIndex((r) => r.id === ids.get(expected))
            if (key === 'hybrid' && i >= 0 && i < 16) candidateHits++
            scores[key][0] += Number(i === 0)
            scores[key][1] += Number(i >= 0 && i < 3)
          }
        }
        if (!api) continue
        const exp = new Experience(
          store,
          { goal, source, mode: 'control', until: receipts ? (outcomes.get(expected) ?? goal) : undefined },
          'local',
        )
        const scene = {
          bundle: app,
          frame: 'one',
          mode: 'control',
          width: 1200,
          height: 900,
          controls: [anchor, ...ids.keys()].map((text, i) => ({
            role: 'AXButton',
            text,
            at: [200, 30 + i * 35],
          })),
        }
        exp.capture({ op: 'start' }, scene)
        let picked,
          before = judged
        const start = performance.now()
        const result = await exp.recall(scene, {
          api: (...args) => {
            judged++
            return api(...args)
          },
          model: selectedModel(),
          turn: () => undefined,
          signal,
          send: async (req) => {
            const target = scene.controls.find((c) => c.at[1] === req.actions[0].y)
            picked = target.text
            return {
              ...scene,
              frame: 'two',
              completed: 1,
              controls: [{ ...target, text: outcomes.get(picked) }],
            }
          },
        })
        if (judged > before) {
          reviewed++
          decisionTimes.push(performance.now() - start)
        }
        if (expected && exp.invalid) skipped++
        if (expected) {
          if (picked === expected && result?.status === 'matched') correct++
          else if (picked) wrong++
          else refused++
        } else if (picked) falseAccept++
        if (picked && picked !== expected) console.log('Unexpected selection', goal, picked)
      }
      console.log(language, {
        positive: pairs.length,
        top1_top3: scores,
        hybridTop16: candidateHits,
        ...(api && {
          modelCalls: judged,
          reviewed,
          skippedPositive: skipped,
          correct,
          wrong,
          refused,
          negative: negative.length,
          falseAccept,
        }),
      })
    }
  }
  if (useModel) await withModel(signal, measure)
  else await measure()
  console.log({ hybrid: summarize(scoreTimes) })
  if (decisionTimes.length > 1)
    console.log({ firstReviewMs: Math.round(decisionTimes.shift()), review: summarize(decisionTimes) })
} finally {
  store.close()
  rmSync(root, { recursive: true, force: true })
}
