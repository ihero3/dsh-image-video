// 临时 CDP 客户端：连 DSH 桌面页面，执行一段表达式并打印结果。
// 用完即删，不进库。
const target = process.argv[2]
const expression = process.argv[3]

const list = await (await fetch('http://127.0.0.1:9222/json/list')).json()
const page = list.find(item => item.type === 'page' && item.url.startsWith('dsh-app://'))
if (page === undefined) {
  console.error('没找到 dsh-app 页面')
  process.exit(1)
}

const ws = new WebSocket(page.webSocketDebuggerUrl)
let seq = 0
const pending = new Map()

function call(method, params = {}) {
  const id = ++seq
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })
}

ws.addEventListener('message', event => {
  const msg = JSON.parse(event.data)
  const entry = pending.get(msg.id)
  if (entry === undefined) return
  pending.delete(msg.id)
  if (msg.error !== undefined) entry.reject(new Error(JSON.stringify(msg.error)))
  else entry.resolve(msg.result)
})

await new Promise(resolve => ws.addEventListener('open', resolve))
const result = await call('Runtime.evaluate', {
  expression,
  awaitPromise: true,
  returnByValue: true,
})
if (result.exceptionDetails !== undefined) {
  console.error('EXCEPTION', JSON.stringify(result.exceptionDetails, null, 2))
} else {
  console.log(JSON.stringify(result.result.value, null, 2))
}
ws.close()
