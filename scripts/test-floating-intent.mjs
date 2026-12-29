// Optional on-device regression. Do not start any input, capture or remote service.
import assert from 'node:assert/strict'
import {withModel,ready} from './live-client.mjs'
import {spokenDecision} from '../src/voice-launch.mjs'
import {inferIntent} from '../src/floating-answer.mjs'
import {defaultModel} from '../src/models.mjs'
import {routeSubmission} from '../src/assistant.mjs'

const model=process.argv[2]??defaultModel
const examples=[
  ['你会干什么。','help'],['我能把哪些电脑上的事情交给你做呀','help'],['你好','help'],
  ['什么是二分查找？','host'],['帮我打开计算器','control'],['请把日历调到前台','control'],
  ['看看屏幕','read'],['我现在看到的这一页在讲什么','read'],['标出搜索框','guide'],
  ['请问怎么打开浏览器？','guide'],['不要点击，只告诉我设置在哪','guide'],
  ['在输入框输入“你会干什么”','control'],['打开画板','board'],['用浏览器搜索二分查找','control'],
  ['我想知道上海今天天气','host'],['先别操作，我想知道你擅长啥','help']
]
const signal=AbortSignal.timeout(100000)
assert.ok(ready(model),'Install the test model first')
const mismatches=[]
await withModel(signal,async api=>{
  for(const [goal,expected] of examples){
    const decision=await inferIntent(api,model,goal,signal)
    const route=routeSubmission({goal,mode:'guide',composer:'floatTask'},decision)
    console.log(goal,decision.intent,route.reply?.status??route.board?.command??route.mode)
    if(decision.intent!==expected)mismatches.push({goal,expected,actual:decision.intent})
  }
  for(const [goal,expected] of [
    ['打开 Etern2然后进入下载目录','打开iTerm2，然后进入下载目录'],
    ['打开 i ten two，再信入下载文件夹','打开iTerm2，然后进入下载目录'],
    ['Open eye term two and go to downloads','打开iTerm2，然后进入下载目录'],
    ['打开艾特姆兔','打开iTerm2'],['打开飞叔','打开飞书'],['打开谷歌刘览器','打开Chrome'],
    ['打开画坂','打开画板'],['打开计算器，不对，打开飞书','打开飞书'],
    ['打开飞书还是微信','clarify'],['打开飞书，不对，先别打开','clarify']
  ]){
    const result=spokenDecision(goal,await inferIntent(api,model,goal,signal,true))
    const actual=result.launch??result.intent
    console.log(goal,actual)
    if(actual!==expected)mismatches.push({goal,expected,actual})
  }
})
assert.deepEqual(mismatches,[])
