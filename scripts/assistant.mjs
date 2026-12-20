import { launchAssistant } from '../src/assistant.mjs'

import { focusAssistant } from '../src/result.mjs'
if(await focusAssistant('assistant'))process.exit(0)
const app = launchAssistant()
process.once('SIGINT', () => app.stop())
if(await app.started==='existing')await focusAssistant('assistant',true)
await app.closed
