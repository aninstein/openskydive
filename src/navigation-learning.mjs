import { randomUUID } from 'node:crypto'
import { stableScene } from './navigation-keys.mjs'
import { prepareStep } from './vision.mjs'
import { enabled, localRoutes, recordRoute } from './navigation-store.mjs'
import {
  fingerprint,
  official,
  routeToken,
  supports,
  validSteps,
  prefixes,
  destinationLabel,
  destination,
} from './navigation-library.mjs'

const safeRole = /^AX(Button|MenuItem|Tab|Link|Row|MenuBarItem)$/
const receiptRole = /^AX(Heading|StaticText)$/
const unsafe =
  /发送|删除|提交|支付|付款|密码|密钥|授权|登录|安装|允许|同意|保存|购买|转账|创建|清空|上传|分享|移除|退出|不要|禁止|然后|接着|并且|不许|仅限|\b(send|submit|pay|allow|login|password|secret|token|confirm|run|delete|save|install|remove|accept|share|then|and|not|never)\b/iu

// A private destination must come verbatim from the current request. Neither
// the original text nor text read from the screen is written to the catalogue.
function privateLabel(goal) {
  const match = goal.match(
    /^(?:请)?(?:帮我)?(?:打开|查看|进入|显示|切到|open |show |view )\s*(?:「([^」]+)」|“([^”]+)”|"([^"]+)"|([\p{L}\p{N} _-]+))[。!！]?$/iu,
  )
  const label = match?.slice(1).find(Boolean)?.trim()
  if (label && /^[\p{L}\p{N} _-]{2,48}$/u.test(label) && !unsafe.test(label)) return label
}

export function startNavigation(options, scene, nav) {
  if (
    !enabled() ||
    !stableScene(scene) ||
    !scene.displayID ||
    !scene.windowID ||
    !options.navigation ||
    options.remote ||
    options.navigate ||
    options.experience ||
    options.mode !== 'control' ||
    typeof options.goal !== 'string' ||
    /terminal|iterm|password|keychain|remote|scripteditor|vmware|teamviewer/iu.test(scene.bundle) ||
    /secure|password|terminal|shell/iu.test(scene.keyboard?.focus)
  )
    return
  const { goal, until, source = '', context, navigation } = options
  const command = destination(goal)
  const label = !command && privateLabel(goal)
  if (!command && !label) return
  if (
    until &&
    (unsafe.test(until) ||
      (command
        ? destinationLabel(until) !== command
        : ![label, label + '详情', label + ' Details'].includes(until)))
  )
    return
  const { system, layout, version, focus } = scene.keyboard ?? {}
  const environment =
    system && layout && version && version !== 'unknown' ? fingerprint([system, layout, version]) : ''
  if (context?.teaching) return
  // A complete, fixed destination is independent of a floating session’s conversation
  // history. References from external callers and private labels stay local.
  const panel = navigation.channel === 'panel'
  const personal = !command || (!nav && !supports(scene.bundle, command)) || !!source || (!!context && !panel)
  const kind = nav ? 'environment' : personal ? 'personal' : 'candidate'
  const app = kind === 'candidate' ? scene.bundle : 'local'
  const intent = command || 'object'
  const scope = fingerprint([
    1,
    kind,
    scene.bundle,
    navigation.channel,
    source,
    environment,
    focus,
    personal ? [goal, until, !!context] : command,
    nav && [nav.action.key, nav.action.modifiers],
  ])
  const base = { scope, kind, app, command: intent, environment }
  const rows = localRoutes(scope, navigation.home)
  const save = (steps, event) => {
    try {
      recordRoute({ ...base, steps }, event, navigation.home)
    } catch {
      options.trace?.('navigation', { status: 'memory-unavailable' })
    }
  }
  if (nav)
    return {
      reused: rows.some((row) => row.wins > 0 && !row.blocked),
      blocked: !options.shortcuts && rows.some((r) => r.blocked),
      shortcut(status) {
        if (status === 'matched') save(['key'], rows.length ? 'reused' : 'verified')
        else if (status === 'unverified' && rows.length) save(['key'], 'failed')
      },
    }
  if (context && !command && !panel) return
  const same = (state) =>
    stableScene(state) &&
    state.bundle === scene.bundle &&
    state.windowID === scene.windowID &&
    state.displayID === scene.displayID &&
    state.layoutVersion === scene.layoutVersion
  const receipt = (state) =>
    state.controls?.filter(
      (c) =>
        receiptRole.test(c.role) &&
        (until
          ? c.text?.trim() === until
          : label
            ? c.text?.trim() === label
            : destinationLabel(c.text?.trim() || '') === command),
    ).length === 1
  const present = (state) =>
    state.controls?.some(
      (c) =>
        receiptRole.test(c.role) &&
        (label ? [label, until].includes(c.text?.trim()) : destinationLabel(c.text?.trim() || '') === command),
    )
  if (present(scene)) return
  function target(state, token) {
    const matches = state.controls?.filter(
      (c) =>
        safeRole.test(c.role) &&
        Array.isArray(c.at) &&
        (token === 'object' ? !!label && c.text?.trim() === label : routeToken(c.text?.trim() || '') === token),
    )
    if (
      matches?.length === 1 &&
      state.controls.filter(
        (c) =>
          c.text?.trim() === matches[0].text.trim() ||
          (c.at?.[0] === matches[0].at[0] && c.at?.[1] === matches[0].at[1]),
      ).length === 1
    )
      return matches[0]
  }
  const paths = prefixes(intent).map((prefix) => [...prefix, intent])
  const learned = []
  let invalid = false,
    pendingSave
  function capture(before, action, after, planned) {
    if (pendingSave) pendingSave = undefined
    if (invalid) return
    if (
      !same(before) ||
      !same(after) ||
      before.frame === after.frame ||
      after.completed !== 1 ||
      action.kind !== 'click' ||
      action.modifiers?.length ||
      present(before)
    ) {
      invalid = true
      return
    }
    for (const path of paths) {
      if (!learned.every((token, i) => token === path[i])) continue
      const token = path[learned.length]
      const next = path[learned.length + 1]
      const item = target(before, token)
      if (!item || item.at[0] !== action.x || item.at[1] !== action.y) continue
      if (next && (target(before, next) || !target(after, next))) continue
      learned.push(token)
      if (validSteps(intent, learned) && receipt(after)) pendingSave = planned ? 'planned' : 'verified'
      if (token === intent) invalid = true
      return
    }
    invalid = true
  }
  // A blocked local path also suppresses its bundled fallback. Never let a
  // different context or a stale/ambiguous control authorize another click.
  function choose() {
    if (rows.length > 1 || rows[0]?.blocked || (context && !panel)) return
    if (rows.length) {
      const steps = JSON.parse(rows[0].steps)
      if (validSteps(intent, steps) && rows[0].wins) return { steps, origin: 'local' }
      return
    }
    if (kind !== 'candidate' || navigation.bundled === false) return
    const plan =
      official.find((p) => p.app === app && p.command === intent) ??
      official.find((p) => p.app === '*' && p.command === intent)
    if (plan) return { steps: plan.steps, origin: 'official' }
  }
  const pick = choose()
  return {
    capture,
    invalidate() {
      invalid = true
      pendingSave = undefined
    },
    finish(status, completed) {
      if (
        pendingSave &&
        completed === learned.length &&
        ['action-issued', 'model-reports-done', 'matched'].includes(status)
      ) {
        save(learned, pendingSave)
        pendingSave = undefined
      }
    },
    async replay({ send, signal, turn, rounds, progress, activity }) {
      if (!pick || pick.steps.length > rounds || !enabled()) return
      const { steps, origin } = pick
      let state = scene,
        completed = 0,
        verified = 0
      const result = (status) => {
        save(steps, status === 'matched' ? 'reused' : 'failed')
        return { status, completed, verified, route: 'navigation-' + origin }
      }
      if (steps.length > 1 && target(scene, intent)) return
      let dispatched = false
      try {
        for (const [i, token] of steps.entries()) {
          const next = steps[i + 1]
          const pending = turn()
          const item = target(state, token)
          if (!item || !same(state) || present(state) || (next && target(state, next)))
            return dispatched ? result('unverified') : undefined
          const action = prepareStep({ kind: 'click', target: item.text.trim() }, state)
          if (action.x !== item.at[0] || action.y !== item.at[1]) return result('interrupted')
          await activity({
            note: '核对导航目标 · ' + item.text.trim(),
            mode: 'locate',
            step: completed,
            limit: rounds,
          })
          signal.throwIfAborted()
          pending?.throwIfAborted()
          const before = state
          dispatched = true
          state = await send({
            op: 'act',
            frame: before.frame,
            commandID: randomUUID(),
            actions: [action],
            image: true,
          })
          completed += state.completed ?? 0
          progress(completed, 'click')
          signal.throwIfAborted()
          if (!same(state) || pending?.aborted || state.frame === before.frame || state.completed !== 1)
            return result('interrupted')
          if (next ? !target(state, next) : !receipt(state)) return result('unverified')
          verified++
        }
        return result('matched')
      } catch {
        signal.throwIfAborted()
        return result('interrupted')
      }
    },
  }
}
