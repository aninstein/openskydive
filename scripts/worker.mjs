import { Workspace } from './src/workspace.mjs'
import { EventEmitter } from 'node:events'
import { launchAssistant } from './src/assistant.mjs'
import { Personal } from './src/personal.mjs'

// The Mac app owns the UI. Only typed JSON records travel over these private pipes.
const ui = new EventEmitter()
ui.stdin = process.stdout
ui.stdout = process.stdin
ui.kill = () => { process.stdin.destroy(); ui.emit('close') }
process.stdin.once('end',()=>ui.emit('close'))
const app = launchAssistant({transport:ui,Personal,Workspace})
await app.started
await app.closed
