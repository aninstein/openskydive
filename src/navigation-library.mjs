// Only these symbolic destinations and routes can cross the distribution boundary.
// The goal, receipt, bundle from an unknown app, keymap and environment never do.
import { createHash } from 'node:crypto'
import { navigationLabel, commandFor } from './navigation-keys.mjs'
import library from './navigation-library.json' with { type: 'json' }

// Click-only vocabulary stays separate from OS accelerator discovery.
const destinations = {
  bookmarks: ['书签', '收藏夹', 'Bookmarks', 'Favorites'],
  extensions: ['扩展', '扩展程序', 'Extensions'],
  appearance: ['外观', 'Appearance'],
  privacy: ['隐私和安全', '隐私与安全', 'Privacy and security', 'Privacy & Security'],
  languages: ['语言', 'Languages'],
  accessibility: ['辅助功能', 'Accessibility'],
}
const browser = ['downloads', 'history', 'settings', 'find', ...Object.keys(destinations)]
const apps = {
  'com.google.Chrome': browser,
  'com.apple.Safari': browser,
  'com.microsoft.edgemac': browser,
  'com.microsoft.VSCode': ['settings', 'find', 'project', 'file', 'symbol', 'palette', 'extensions'],
  'com.apple.finder': ['settings', 'find', 'folder'],
  'com.apple.TextEdit': ['settings', 'find'],
}
export const universal = ['settings', 'find']
export function supports(app, command) {
  return Object.hasOwn(apps, app) && apps[app].includes(command)
}
export function destinationLabel(text) {
  return (
    navigationLabel(text) ??
    Object.keys(destinations).find((key) =>
      destinations[key].some((title) => title.toLowerCase() === text.trim().toLowerCase()),
    )
  )
}
export function destination(goal) {
  return (
    commandFor(goal) ??
    destinationLabel(
      goal
        .trim()
        .replace(/^(?:请)?(?:帮我|给我)?(?:打开|调出|显示|进入|查看|切到|open |show )/iu, '')
        .replace(/[。！!]$/u, ''),
    )
  )
}
export function routeToken(text) {
  if (/^(菜单|更多|Menu|More)$/iu.test(text)) return 'menu'
  if (/^(显示|视图|View)$/iu.test(text)) return 'view'
  return destinationLabel(text)
}
export function prefixes(command) {
  const options = [[], ['menu'], ['view']]
  if (['appearance', 'privacy', 'languages', 'accessibility'].includes(command))
    options.push(['settings'], ['menu', 'settings'])
  return options
}
export function validSteps(command, steps) {
  return (
    Array.isArray(steps) &&
    steps.at(-1) === command &&
    prefixes(command).some((p) => steps.length === p.length + 1 && p.every((token, i) => steps[i] === token))
  )
}
export const fingerprint = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export function publicPlan(app, command, steps) {
  if (
    typeof app !== 'string' ||
    typeof command !== 'string' ||
    !(app === '*' ? universal.includes(command) : supports(app, command)) ||
    !validSteps(command, steps)
  )
    throw Error('Unsupported public navigation plan')
  return { app, command, steps: [...steps] }
}
export function validateLibrary(entries) {
  if (!Array.isArray(entries)) throw Error('Invalid navigation library')
  const seen = new Set()
  for (const entry of entries) {
    const plan = publicPlan(entry.app, entry.command, entry.steps)
    const id = plan.app + ':' + plan.command
    if (JSON.stringify(plan) !== JSON.stringify(entry) || seen.has(id))
      throw Error('Unexpected fields or duplicate navigation destination')
    seen.add(id)
  }
  return entries
}
export const official = validateLibrary(library)
