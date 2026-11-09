import { ChaosServer } from './harness.js'
const s = new ChaosServer(); await s.start()
const a = (await s.api('POST','/api/agents',{name:'X'})); console.log(a.status, a.body.id, a.body.kind, a.body.status)
console.log(await s.api('POST','/api/sendPrompt',{agentId:a.body.id,messageId:'m1',text:'hello'}))
await new Promise(r=>setTimeout(r,4000))
console.log(JSON.stringify((await s.api('GET',`/api/agents/${a.body.id}/transcript`)).body).slice(0,1500))
console.log(s.log.slice(-1500))
await s.cleanup()
