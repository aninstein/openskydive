import { reloadCatalog, catalogWarning, catalogUpdatedAt } from './model-catalog.mjs'
import { choices, manageModel } from './model-manager.mjs'
import { weightInfo, removeWeights } from './weights.mjs'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { Skills, History, migrate, readPackage, parseSkill } from './library.mjs'
import { environment, PluginHost, runtime } from './runtimes.mjs'
import { market, defaultModel, selectedModel, selectModel } from './models.mjs'
import { uninstallModel, ready, directory as ollamaDirectory } from './ollama.mjs'

const actions = {
  health: '运行状态',
  disk: '磁盘巡检',
  memory: '内存检查',
  system: '系统版本',
  clock: '系统时间',
  identity: '当前身份',
  script: '沙箱命令',
  check: '凭据检查',
  recover: '回收实例',
}
export class Workspace {
  constructor(dir, send, signal, visionPath) {
    migrate(dir)
    this.dir = dir
    this.send = send
    this.signal = signal
    this.storage = new History(dir)
    this.skills = new Skills(dir)
    this.plugins = new PluginHost(dir, () => this.publish())
    this.pending = new Map()
    this.visionPath = visionPath ?? join(dir, 'vision.json')

    this.msg = ''
    this.busy = ''
    this.timer = setInterval(() => this.updates(), 3600000)
    this.timer.unref()
    const catalogTimer = setInterval(()=>{
      if (!this.busy && reloadCatalog()) {
        this.refresh?.()
        this.publish()
      }
    },2500)
    catalogTimer.unref()
    signal.addEventListener(
      'abort',
      () => {
        clearInterval(this.timer)
        clearInterval(catalogTimer)
        this.plugins.stop()
      },
      { once: true },
    )
  }
  get vision() { return selectedModel(this.visionPath) }
  async init(personal, queue, refresh) {
    this.personal = personal
    this.queue = queue
    this.refresh = refresh
    personal.library = this
    this.publish()
    this.updates()
    try {
      this.busy = '准备本机推理引擎'
      this.publish()
      await runtime('ollama', ollamaDirectory)
      const seed = existsSync(new URL('../seed', import.meta.url))
      if (seed && !ready(defaultModel) && !existsSync(join(this.dir, 'setup-complete'))) {
        await this.download(defaultModel)
        const { writeFileSync } = await import('node:fs')
        writeFileSync(join(this.dir, 'setup-complete'), 'ok', { mode: 0o600 })
      }
    } catch {
      this.msg = '首次准备未完成，请到模型市场重试'
    } finally {
      this.busy = ''
      refresh()
      this.publish()
    }
  }
  async updates() {
    for (const item of this.skills.items) await this.skills.check(item)
    this.publish()
  }
  publish() {
    this.send({
      harness: {
        message: this.msg,
        busy: this.busy,
        vision: this.vision,
        skills: this.skills.items.map(({ versions, upstream, ...s }) => ({
          ...s,
          version: versions.length,
          changes: versions
            .slice(-10)
            .reverse()
            .map((v) => v.reason + ' · ' + v.sha.slice(0, 7)),
        })),
        market: this.skills.market.map(({ name, description }) => ({ name, description })),
        plugins: this.plugins.list(),
        canRestore: existsSync(this.plugins.previous),
        running: !!this.plugins.child,
        models: choices(true),
        catalogWarning, catalogUpdatedAt,
      },
    })
  }
  async download(id,action='pull') {
    const cancel = (this.cancel = new AbortController())
    const signal = AbortSignal.any([cancel.signal, this.signal])
    const notify = (text) => {
      if (this.busy !== text) {
        this.busy = text
        this.publish()
      }
    }
    try {
      notify('准备 ' + id)
      this.msg = await manageModel(action,id,signal,notify,true)
    } finally {
      this.cancel = null
      this.busy = ''
      this.refresh()
      this.publish()
    }
  }
  async handle(c) {
    const { op, id } = c
    if (op === 'ask') {
      if (!/(?:沉淀|整理|保存|生成|提炼|固化).{0,10}(?:skills?|技能)/i.test(c.text)) return false
      const job = this.queue.jobs.filter((j) => (!this.personal.sessionId || this.personal.sessionId===j.sessionId) && ['done', 'review'].includes(j.state)).at(-1)
      const time = this.personal.db
        .prepare("SELECT created FROM chat WHERE role='user' AND scope LIKE ? ORDER BY id DESC LIMIT 1")
        .get(this.personal.sessionId ? this.personal.sessionId+'/%' : '%')?.created
      const last = !time || job?.ended >= time ? job : null
      await this.handle({ op: 'skillDraft', id: last?.id })
      this.personal.send('', this.msg)
      return true
    }
    this.msg = ''
    let ownsBusy = false
    try {
      if (op === 'modelStop') {
        this.cancel?.abort()
        return
      }
      if (op === 'environment') {
        const { profile, action } = c
        if (
          !profile ||
          !Object.hasOwn(actions, action) ||
          !['mac', 'linux', 'volcano', 'aliyun'].includes(profile.kind)
        )
          throw Error('请选择有效环境')
        if (this.queue.held || this.queue.active) throw Error('请先恢复队列或等待当前任务结束')
        const parent = this.queue.jobs.find(
          (j) => j.id === c.retryOf && j.execution?.profile === profile.id && j.execution.action === action,
        )
        if (c.retryOf && !parent) throw Error('原任务或绑定已变化')
        const selected = this.skills.items.find((s) => s.enabled && s.name === c.skill)
        const execution = {
          engine: ['mac', 'linux'].includes(profile.kind) ? 'Ansible 2.19.15' : 'E2B 2.68.0',
          skill: selected ? selected.name + ' v' + selected.versions.length : '',
          name: profile.name,
          account: profile.account || profile.name,
          profile: profile.id,
          action,
        }
        const key = this.queue.add(
          { goal: profile.name + ' · ' + actions[action], mode: 'read', sessionId:this.personal.sessionId },
          parent,
          execution,
        )
        this.pending.set(key, c)
        this.send({ view: 'tasks' })
        return
      }
      if (this.busy) throw Error('请等待当前操作结束')
      if (op.startsWith('model')) {
        if (op === 'modelInstall') await this.download(id)
        else if (op === 'modelVerify') await this.download(id,'verify')
        else if (op === 'modelVision' && market.some((m) => m.id === id && m.vision) && ready(id))
          selectModel(id, this.visionPath)
        else if (op === 'modelRemove') {
          if (
            this.queue.jobs.some((j) => ['running', 'queued'].includes(j.state) && j.model === id) ||
            this.personal.active
          )
            throw Error('请先结束相关任务')
          if(weightInfo(id))await removeWeights(id)
          else await uninstallModel(id)
          this.refresh()
        }
      } else if (op === 'skillDraft') {
        const job = this.queue.jobs.find((j) => j.id === id)
        const last = this.personal.db
          .prepare("SELECT text FROM chat WHERE role='user' AND scope LIKE ? ORDER BY id DESC LIMIT 1")
          .get(this.personal.sessionId ? this.personal.sessionId+'/%' : '%')
        const text = this.skills.draft(c.text || job?.goal || last?.text, job, c.range)
        this.send({ draft: text, task: job?.id ?? '' })
      } else if (op === 'skillPackage') {
        const text = readPackage(c.source)
        parseSkill(text)
        this.send({ draft: text, source: '' })
      } else if (op === 'skillFetch') {
        ownsBusy = true
        this.busy = '正在读取 SKILL.md'
        this.publish()
        const text = await this.skills.fetcher(c.source)
        parseSkill(text)
        this.send({ draft: text, source: c.source })
      } else if (op.startsWith('skill')) {
        await this.skills.handle(c)
        this.msg = '技能库已更新'
      } else if (op.startsWith('plugin')) {
        ownsBusy = true
        this.busy = '准备独立 DSH 运行时'
        this.publish()
        if (op === 'pluginOpen') this.send({ compat: await this.plugins.open() })
        else if (op === 'pluginStop') this.plugins.stop()
        else if (op === 'pluginBack') await this.plugins.rollback()
        else if (op === 'pluginAdd' || op === 'pluginRemove')
          await this.plugins.change(id, op === 'pluginRemove')
        this.msg = '兼容运行时配置已更新'
      } else return false
    } catch (err) {
      this.msg =
        err.name === 'AbortError'
          ? '操作已停止'
          : /^[一-龥]/.test(err.message)
            ? err.message.slice(0, 125)
            : '未能完成操作，请核实输入、权限和网络'
      if (op === 'environment') this.send({ view: 'env' })
    } finally {
      if (ownsBusy) this.busy = ''
      this.publish()
    }
    return true
  }
  async execute(job, signal, progress, trace) {
    const payload = this.pending.get(job.id)
    this.pending.delete(job.id)
    if (!payload) throw Error('需重新授权')
    trace('connect')
    let result
    try {
      result = await environment(this.dir, payload, signal, (event) => {
        if (event.instance) {
          job.instance = event.instance
          trace('provision')
        }
        if (event.released) {
          job.released = true
          trace('released')
        }
      })
    } finally {
      payload.secret = ''
    }
    if (result.error) {
      job.answer = result.error
      return { status: 'env-error', completed: 0 }
    }
    const rows = result.results
    job.failedHosts = payload.profile.kind === 'linux' ? rows.filter((r) => !r.ok).map((r) => r.host) : []
    job.answer = rows
      .map((r) => r.host + ' · ' + (r.ok ? '成功' : '异常') + '\n' + r.text)
      .join('\n\n')
      .slice(0, 24000)
    rows.forEach((r, i) => trace('host', { step: i + 1, ok: r.ok }))
    return { status: rows.every((r) => r.ok) ? 'env-ok' : 'env-error', completed: rows.length }
  }
}
