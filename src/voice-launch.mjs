// Local ASR finals only. A model may accept a phonetically plausible app or
// abstain. It never supplies an action, path, argument, or free-form rewrite.
import {withoutHesitation} from './intent.mjs'
import {messageIntent} from './message.mjs'
import {pinyin} from 'pinyin-pro'

const names={
  iTerm2:['i term','eye term two','i turn two','etern two','i term two','爱特姆','爱特儿姆','艾特木','爱腾','艾特恩'],
  Chrome:['谷歌浏览器','Google Chrome','克罗姆'],
  飞书:['Lark','Feishu'],计算器:['Calculator'],访达:['Finder'],
  日历:['Calendar'],备忘录:['Notes'],微信:['WeChat'],Safari:['萨法里'],
  预览:['Preview'],文本编辑:['TextEdit'],系统设置:['System Settings'],
  画板:['屏幕画板','桌面画板','whiteboard']
}
const compact=text=>text.toLowerCase().replace(/\s+/gu,'')
function sound(text){
  return compact(pinyin(text,{toneType:'none',nonZh:'consecutive'}))
    .replace(/^((?:ai|i|e).{2,12}?)(?:two|to|too|tu|tuo|er)$/u,(_,base)=>base+'2')
}
function distance(a,b){
  let row=Array.from({length:b.length+1},(_,i)=>i)
  for(const [i,c] of [...a].entries()){
    const next=[i+1]
    for(let j=1;j<=b.length;j++)next[j]=Math.min(next[j-1]+1,row[j]+1,row[j-1]+Number(c!==b[j-1]))
    row=next
  }
  return row.at(-1)
}
const dictionary=Object.entries(names).map(([name,aliases])=>[name,[name,...aliases].map(sound)])
const prefix=/^(?:(?:麻烦|请)?(?:帮我|给我|替我)?(?:打开|启动|调出|切换到|切到)(?:一下)?|(?:please\s+)?(?:open|launch|switch to)\s+)\s*/iu
const folder=/(?:\s*[，,。]?\s*(?:然后|并|再)?\s*(?:cd\s*(?:到|进入)?|切换到|进入|打开)\s*下载(?:目录|文件夹)|\s+(?:and\s+)?(?:go to|cd to|in)\s+(?:the\s+)?downloads(?: folder)?)$/iu
// A noisy verb is evidence only with an explicit, fixed destination.
// Match each syllable separately so extra words cannot become an action.
function directoryLabel(last){
  if(folder.test(last))return last.replace(folder,'').trim()
  const parts=last.match(/^(.+?)\s*(?:[，,。]\s*(?:然后|再)?|然后|再)\s*(\p{Script=Han})\s*(\p{Script=Han})\s*下载(?:目录|文件夹)(?:里|下)?$/u)
  if(!parts||/[禁写存导输移插删放退转传拷]/u.test(parts[2]))return
  if(sound(parts[3])==='ru'&&distance(sound(parts[2]),'jin')<=1)return parts[1].trim()
}
const revision=/\s*[，,。]?\s*(?:不对|说错了|改成|我是说|no[ ,]+i mean|i mean|sorry|actually)\s*[，,。]?\s*/iu
const unclear={intent:'clarify'}
export function voiceCandidate(text){
  const goal=withoutHesitation(text.normalize('NFKC')).replace(/[。.!]+$/u,'').trim()
  if(!prefix.test(goal)||goal.length>100)return
  // An explicit literal belongs to the whole task, not the app-name
  // pronunciation heuristic. The intent model must still authorize control.
  if(messageIntent(text))return
  const pieces=goal.split(revision)
  const corrected=pieces.length>1
  const last=pieces.at(-1).replace(prefix,'')
  const directoryApp=directoryLabel(last)
  const downloads=directoryApp!==undefined
  const label=directoryApp??last.trim()
  if(pieces.length>2||/[?？“”"「」]|不要|不用|别|取消|还是|或者|如果|能否|怎么|吗|\b(?:not|or|if|cancel|instead of)\b/iu.test(goal))return unclear
  if(!downloads&&/下载(?:目录|文件夹)/u.test(last)&&/(?:然后|再|，|,)/u.test(last))return unclear
  if(!/^[\p{L}\d ]{2,32}$/u.test(label))return corrected||downloads?unclear:undefined
  if(!downloads&&/(?:然后|接着|最后|\bthen\b)/iu.test(label))return
  const key=sound(label)
  if(!downloads&&(key==='item'||key==='item2'))return unclear
  const scores=dictionary.map(([name,aliases])=>{
    const score=Math.min(...aliases.map(alias=>{
      if(key===alias)return 0
      // Short words and Chinese names require exact syllables.
      if(key.length<5||alias.length<5)return Infinity
      if(/\p{Script=Han}/u.test(label)&&!(name==='iTerm2'&&/^(ai|i|e).+2$/u.test(key)))return Infinity
      if(name==='iTerm2'&&!/^(?:ai|i|e)/u.test(key))return Infinity
      const d=distance(key,alias)
      return d<=(name==='iTerm2'&&key.endsWith('2')?2:1)?d:Infinity
    }))
    return {name,score}
  }).sort((a,b)=>a.score-b.score)
  const {name,score}=scores[0]
  if(!Number.isFinite(score))return corrected||downloads?unclear:undefined
  if(score===scores[1].score||downloads&&name!=='iTerm2')return unclear
  return {name,downloads}
}


export const speechContext=`输入是麦克风的自动转写原文，语音接收和解析可能有误。结合整句语义、应用名和前后文甄别同音字、中英文混读、漏字和口误。用户明确改口时只以最后的要求为准，不能把改口当作两个步骤。明确要求连续操作时保留顺序。不要改写要输入或发送的正文。目标不清、有歧义、缺必要信息或无法判断改口时选 clarify，系统会追问并提示文字输入或手把手教 AI。禁止猜测执行。`

export function spokenPrompt(text){
  const candidate=voiceCandidate(text)
  if(!candidate?.name)return speechContext
  const target=candidate.name+(candidate.downloads?' 并进入下载目录。应用名与进入动作都可能有听写错误，请根据目录上下文判断':'')
  return speechContext+'\n本机读音检索命中「'+target+'」。请按近音理解整句，英文软件名不要求拼写准确。若为明确的应用启动请求，选 control；打开画板选 board。否定、引用、与候选矛盾或无法确认时选 clarify。'
}

// Bind the result to the same utterance. Never accept model-provided text.
export function spokenDecision(text,decision){
  const candidate=voiceCandidate(text)
  if(decision.intent==='clarify')return {intent:'clarify',spoken:true}
  if(!candidate||!['control','board'].includes(decision.intent))return decision
  if(!candidate.name)return {intent:'clarify',spoken:true}
  const {name,downloads}=candidate
  if((name==='画板')!==(decision.intent==='board'))return {intent:'clarify',spoken:true}
  return {intent:decision.intent,launch:'打开'+name+(downloads?'，然后进入下载目录':'')}
}
