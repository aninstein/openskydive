import { WebPageState, mapPage, scrollNodes, readRegions } from './web-map.mjs'
import { makeWebCursor } from './web-cursor.mjs'
import { setTimeout as delay } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'
import { clean } from './journal.mjs'
import { Bridge } from './bridge.mjs'

const risky = /密码|口令|密钥|验证码|身份证|银行卡|信用卡|支付|转账|下单|购买|确认|授权|发布|提交|发送|登录|删除|移除|销毁|交易|买入|卖出|上传|下载|允许|签署|password|passcode|secret|token|api.?key|otp|one.time|card.number|cc-|cvv|pay|transfer|confirm|purchase|buy|sell|submit|send|publish|delete|sign.in|log.in|authorize|upload|download|allow/i
const fields = ['input','textarea','select']
const roles = ['button','link','checkbox','radio','tab']
export function webURL(raw) {
  const url = new URL(raw)
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
      [...url.searchParams.keys()].some(k => risky.test(k))) throw Error('Use an HTTP(S) page without credentials')
  return url
}

// No shared profile, selectors, arbitrary scripts, CDP endpoint or external file access.
export class BrowserRun {
  constructor({ makeBridge = () => new Bridge(), headless = false } = {}) {
    this.makeBridge = makeBridge
    this.headless = headless
    this.abort = new AbortController()
    this.pages=new WebPageState()
    this.omit = new Set()
  }
  async close() {
    if (this.closing) return this.closing
    this.abort.abort()
    return this.closing = Promise.allSettled([this.browser?.close(), this.bridge?.stop()])
  }
  async open(url, mode, signal) {
    this.origin = webURL(url).origin
    this.control = mode === 'control'
    if (this.control || !this.headless) {
      this.bridge = this.makeBridge()
      this.bridge.closed.then(() => this.close())
      await this.bridge.send(this.control ? {op:'webStart', goal:this.origin, mode} :
        {op:'indicator',mode:'read'}, signal)
    }
    const { chromium } = await import('playwright-core')
    signal.throwIfAborted()
    this.browser = await chromium.launch({channel:'chrome', headless:this.headless || !this.control})
    if (signal.aborted) { await this.browser.close(); signal.throwIfAborted() }
    this.browser.on('disconnected', () => { void this.close() })
    const context = await this.browser.newContext({acceptDownloads:false, serviceWorkers:'block'})
    this.page = await context.newPage()
    const page = this.page
    page.once('close', () => { void this.close() })
    page.setDefaultTimeout(4500)
    page.on('popup', other => other.close().catch(()=>{}))
    page.on('framenavigated', frame => { if (frame === page.mainFrame()) { this.pages.navigate(); this.frame = null; this.cursor = null } })
    await context.route('**/*', route => {
      const request = route.request()
      const target = new URL(request.url())
      const denied = !['https:','http:'].includes(target.protocol) ||
        !['GET','HEAD','OPTIONS'].includes(request.method()) ||
        (request.isNavigationRequest() && target.origin !== this.origin)
      return denied ? route.abort() : route.continue()
    })
    const response = await page.goto(url, {waitUntil:'domcontentloaded',timeout:20000})
    if (!response?.ok()) throw Error('Page unavailable or redirected outside the requested site')
    return this.read()
  }
  check() {
    this.abort.signal.throwIfAborted()
    if (new URL(this.page.url()).origin !== this.origin) throw Error('Page changed site. Open the new URL explicitly.')
  }
  async read() {
    this.check()
    const url=this.page.url(), epoch=this.pages.epoch
    this.frame=null
    await this.scrollTargets?.dispose().catch(()=>{})
    this.scrollTargets=await this.page.evaluateHandle(scrollNodes)
    const doc = await this.page.evaluate(() => {
      const box=node=>{
        const r=node.getBoundingClientRect()
        return [r.x,r.y,r.width,r.height].map(Math.round)
      }
      const visible=node=>{
        const r=node.getBoundingClientRect()
        const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)
        return !!hit && node.contains(hit)
      }
      const shown = node => node.getClientRects().length && getComputedStyle(node).visibility === 'visible'
      const label = node => {
        const copy = node.labels?.[0]?.cloneNode(true)
        if (!copy) return ''
        copy.querySelectorAll('input,textarea,select').forEach(child=>child.remove())
        return copy.textContent.trim()
      }
      const controls = Array.from(document.querySelectorAll('input,textarea,select,button,a[href],[role]'))
        .filter(shown).slice(0,120).map(node => ({
          box:box(node),visible:visible(node),
          role: node.getAttribute('role') || node.tagName.toLowerCase(),
          type: node.type,
          group: node.closest('fieldset')?.querySelector(':scope > legend')?.innerText,
          checked: node.type === 'checkbox' || node.type === 'radio' ? node.checked : undefined,
          text: (node.getAttribute('aria-label') || label(node) || node.placeholder ||
                 (node.matches('input,textarea,select,[contenteditable]') ? '' : node.innerText) || '').trim().slice(0,100)
        }))
      const walker = document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT)
      let text = ''
      while (text.length < 6000 && walker.nextNode()) {
        const el = walker.currentNode.parentElement
        if (!el || el.closest('input,textarea,select,[contenteditable],script,style,noscript,[aria-hidden=true]')) continue
        const part = walker.currentNode.textContent.trim()
        if (part && shown(el)) text += part + '\n'
      }
      const surfaces=Array.from(document.querySelectorAll('canvas,video,img,svg')).filter(shown)
        .map(box).filter(([x,y,w,h])=>w>=64 && h>=40 && x+w>0 && y+h>0 && x<innerWidth && y<innerHeight).slice(0,24)
      return {title:document.title, text, controls,surfaces}
    })
    this.check()
    const safe = (text, n) => {
      for (const value of this.omit) text = text.replaceAll(value,'[已填内容]')
      return clean(text,n)
    }
    const overview=await mapPage(this.page,doc,safe).catch(()=>({unavailable:true}))
    this.regions=await this.scrollTargets.evaluate(readRegions)
    this.check()
    if (url!==this.page.url() || epoch!==this.pages.epoch) throw Error('Page changed. Read again.')
    this.frame = randomUUID()
    const page=this.pages.observe(url,doc,overview,this.regions)
    return { ...page,route:'playwright', status:'observed', origin:this.origin, frame:this.frame, untrusted:true,
      overview:{...overview,regions:this.regions},
      sourceURL:this.origin + new URL(this.page.url()).pathname, title:safe(doc.title,180), excerpt:safe(doc.text,6000),
      controls:doc.controls.filter(c => c.type !== 'password' && c.text && !risky.test(c.text))
        .map(({type,...c})=>({...c,text:safe(c.text,100),group:c.group && safe(c.group,100)})) }
  }
  async point(toX,toY,action,signal,speed=1) {
    this.cursor ??= await this.page.evaluateHandle(makeWebCursor)
    const duration=await this.cursor.evaluate((move,params)=>move(params),{toX,toY,action,speed})
    if (duration) await delay(duration,null,{signal})
  }
  async scroll(frame,region,direction,signal) {
    const before=this.regions.find(r=>r.id===region)
    if(!before?.at || !before.directions.includes(direction)) throw Error('Choose an available scroll direction and region')
    const axis=['left','right'].includes(direction)?0:1
    const delta=Math.round(before.box[axis+2]*0.8)*(['left','up'].includes(direction)?-1:1)
    const fresh=async()=>{
      this.check()
      signal.throwIfAborted()
      const now=(await this.scrollTargets.evaluate(readRegions)).find(r=>r.id===region)
      if(frame!==this.frame || JSON.stringify(now)!==JSON.stringify(before)) throw Error('Scroll area changed. Read again.')
    }
    await fresh()
    const permit=await this.bridge.send({op:'webPermit',goal:this.origin,note:'scroll '+direction},signal)
    await this.point(...before.at,'move',signal,permit?.speed)
    await this.page.mouse.move(...before.at)
    await this.bridge.send({op:'webCheck',goal:this.origin},signal)
    await fresh()
    this.frame=null
    await this.page.mouse.wheel(axis===0?delta:0,axis===1?delta:0)
    await delay(250,null,{signal})
    const after=(await this.scrollTargets.evaluate(readRegions)).find(r=>r.id===region)
    const verified=!!after && (after.offset[axis]-before.offset[axis])*delta>0
    return {...await this.read(),action:'scroll',completed:1,verified,status:verified?'scrolled':'unverified'}
  }
  async step({ action = 'read', target, value, frame, role, group, region, direction }, signal) {
    this.check()
    if (action === 'read') return this.read()
    if (!this.control || !this.frame || this.frame !== frame) throw Error('Need control and latest web frame')
    if (action==='scroll') return this.scroll(frame,region,direction,signal)
    if (!target?.trim() || risky.test(target) || /[\r\n]/.test(target)) throw Error('Choose one non-sensitive label')
    const click = ['click','doubleClick','rightClick'].includes(action)
    if (click ? !roles.includes(role) : !['fill','select'].includes(action) || !value?.trim() || risky.test(value))
      throw Error('Use fill/select with a non-sensitive value, or click with an explicit role')
    const page = this.page
    const scope = group ? page.getByRole('group',{name:group,exact:true}) : page
    if (group && await scope.count() !== 1) throw Error('Missing or ambiguous group')
    let locator = click ? scope.getByRole(role,{name:target,exact:true}) : scope.getByLabel(target,{exact:true})
    if (action === 'select' && !await locator.count()) locator = scope.getByRole('combobox',{name:target,exact:true})
    if (!click && !await locator.count()) locator = scope.getByPlaceholder(target,{exact:true})
    if (await locator.count() !== 1) throw Error('Missing or ambiguous label. Read again or ask the user.')
    const node = await locator.elementHandle()
    const inspect = async () => {
      this.check()
      const meta = await node.evaluate(el => ({
        kind:el.tagName.toLowerCase(), type:el.type, form:!!el.form,
        secret:[el.name,el.id,el.autocomplete,el.placeholder,el.innerText,el.getAttribute('aria-label')].join(' '),
        editable:el.isContentEditable, linked:el.closest('a')?.href, download:el.closest('a')?.hasAttribute('download')
      }))
      if (risky.test(meta.secret) || meta.editable || meta.download ||
          (meta.linked && webURL(meta.linked).origin !== this.origin) ||
          (click && (meta.type === 'submit' && meta.form || ['reset','file','password'].includes(meta.type))) ||
          (!click && (!fields.includes(meta.kind) || (action === 'select') !== (meta.kind === 'select') ||
             (meta.kind === 'input' && !['text','search','number','url','email','date'].includes(meta.type)))))
        throw Error('Unsupported or sensitive control. Hand off to the user.')
      if (!await node.isVisible() || !await node.isEnabled()) throw Error('Control not available')
    }
    try {
      await inspect()
      const permit=await this.bridge.send({op:'webPermit', goal:this.origin, note:action+' · '+target},signal)
      signal.throwIfAborted()
      if (this.frame !== frame || !await locator.evaluate((current,previous)=>current === previous,node))
        throw Error('Target changed. Read again.')
      await inspect()
      await node.scrollIntoViewIfNeeded()
      const box=await node.boundingBox()
      if (!box) throw Error('Control not visible')
      await this.point(box.x+box.width/2,box.y+box.height/2,action,signal,permit?.speed)
      await this.bridge.send({op:'webCheck',goal:this.origin},signal)
      signal.throwIfAborted()
      const now=await node.boundingBox()
      if (!now || Math.abs(now.x+now.width/2-box.x-box.width/2)>3 ||
          Math.abs(now.y+now.height/2-box.y-box.height/2)>3 || this.frame!==frame ||
          !await locator.evaluate((current,previous)=>current === previous,node))
        throw Error('Target moved. Read again.')
      await inspect()
      this.frame = null
      if (!click) this.omit.add(value)
      // Playwright uses mouse input with actionability checks. Never call DOM click() or force.
      if (click) await node.click({button:action==='rightClick'?'right':'left',clickCount:action==='doubleClick'?2:1})
      else if (action === 'select') await node.selectOption({label:value})
      else await node.fill(value)
      const verified = click ? false : (action === 'select'
        ? await node.evaluate((el,v)=>el.selectedOptions.length === 1 && el.selectedOptions[0].label === v,value)
        : await node.inputValue() === value)
      const observed = await this.read()
      return {...observed, action, completed:1, verified, route:click?'browser-mouse':'playwright',
        status:click?'action-issued':verified?'field-verified':'unverified'}
    } finally { await node.dispose().catch(()=>{}) }
  }
  async call(args, signal) {
    const combined = AbortSignal.any([signal, this.abort.signal])
    combined.throwIfAborted()
    const cancel = () => { void this.close() }
    signal.addEventListener('abort',cancel,{once:true})
    try {
      const result = await (args.url ? this.open(args.url,args.mode,combined) : this.step(args,combined))
      combined.throwIfAborted()
      return result
    } catch (error) {
      // Playwright call logs can contain form data. Never forward them.
      if (error.name === 'TimeoutError' || /^(browserType|page|locator|elementHandle|browserContext|browser)\./i.test(error.message))
        throw Error('Browser action not verified. Inspect the page before retrying. Check local Chrome availability.')
      throw error
    } finally { signal.removeEventListener('abort',cancel) }
  }
}

// A narrow, deterministic route for explicit URL + field instructions.
// Unrecognized clauses are not silently discarded.
export function formPlan(goal) {
  const match = goal?.trim().match(/^(?:请)?(?:帮我)?(?:打开|访问)\s*(https?:\/\/[^\s，,]+)[，,]\s*(.+?)(?:[，,]\s*(?:不要|不)提交)?[。]?$/u)
  if (!match) return
  const steps = []
  for (const clause of match[2].split(/[，,]/u)) {
    const field = clause.trim().match(/^(?:把|将)?「([^」]{1,100})」(?:填写为|填写|填为|填入|输入|选择|选为)「([^」]{1,500})」$/u)
    const check = clause.trim().match(/^勾选「([^」]{1,100})」$/u)
    if (field) steps.push({action:/」(?:选择|选为)「/.test(clause)?'select':'fill',target:field[1],value:field[2]})
    else if (check) steps.push({action:'click',role:'checkbox',target:check[1]})
    else return
  }
  if (steps.length > 10 || steps.some(s=>risky.test(s.target) || risky.test(s.value ?? ''))) return
  try { return {url:webURL(match[1]).href,steps} } catch { return }
}

export function formSteps(plan){
  return ['打开目标网页',...plan.steps.map(({target})=>'核对并填写「'+target+'」'),'复查全部字段，保持未提交']
    .map(goal=>({controller:'form',goal}))
}

export async function fillForm(plan, run, signal, log, progress, receipt=()=>{}) {
  let since=performance.now()
  function verify(index,label,ok){
    const now=performance.now()
    receipt(index,label,ok,Math.round(now-since))
    since=now
  }
  let state = await run.call({url:plan.url,mode:'control'},signal)
  log.write('web', state)
  let completed = 0
  const checks = []
  verify(0,'页面已加载',true)
  for (const [i,step] of plan.steps.entries()) {
    if (step.role === 'checkbox') {
      const matches = state.controls.filter(c=>c.text === step.target && c.checked !== undefined)
      if (matches.length !== 1) throw Error('Missing or ambiguous checkbox')
      if (matches[0].checked) {
        verify(i+1,'已勾选，跳过重复点击',true)
        continue
      }
    }
    state = await run.call({...step,frame:state.frame},signal)
    log.write('web', state)
    progress(++completed,step.action === 'click' ? 'click' : 'type')
    const matched=step.role==='checkbox'?state.controls.filter(c=>c.text===step.target && c.checked===true).length===1:!!state.verified
    verify(i+1,matched?'字段回读一致':'字段未能核对',matched)
    if(!matched)return {status:'web-unverified',completed}
  }
  // Check again as a set: changing a later field may have reset an earlier one.
  for (const step of plan.steps) {
    run.check()
    let field = run.page.getByLabel(step.target,{exact:true})
    if (step.action === 'select' && !await field.count()) field = run.page.getByRole('combobox',{name:step.target,exact:true})
    if (!await field.count()) field = run.page.getByPlaceholder(step.target,{exact:true})
    if (step.role === 'checkbox') checks.push(await field.isChecked())
    else if (step.action === 'select') checks.push(await field.evaluate((el,v)=>el.selectedOptions[0]?.label === v,step.value))
    else checks.push(await field.inputValue() === step.value)
  }
  const ok=checks.every(Boolean)
  verify(plan.steps.length+1,ok?'全部字段一致，未提交':'复查发现字段变化',ok)
  return {status:ok?'web-verified':'web-unverified',completed}
}
