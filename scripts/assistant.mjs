import { launchAssistant } from '../src/assistant.mjs'

const app = launchAssistant()
process.once('SIGINT', () => app.stop())
await app.started
await app.closed
