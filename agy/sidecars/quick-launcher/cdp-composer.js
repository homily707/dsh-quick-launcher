import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { buildComposerInjectionScript } from './composer-script.js'

export function resolveDevToolsPortFile(env = process.env) {
  if (env.ANTIGRAVITY_CDP_PORT_FILE) return env.ANTIGRAVITY_CDP_PORT_FILE
  const userDataDir = env.ANTIGRAVITY_USER_DATA_DIR || (
    process.platform === 'darwin'
      ? join(homedir(), 'Library', 'Application Support', 'Antigravity')
      : process.platform === 'win32'
        ? join(env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'Antigravity')
        : join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'Antigravity')
  )
  return join(userDataDir, 'DevToolsActivePort')
}

export function readDevToolsPort(portFile = resolveDevToolsPortFile()) {
  try {
    if (!existsSync(portFile)) return undefined
    const firstLine = readFileSync(portFile, 'utf8').split(/\r?\n/)[0]?.trim()
    const port = Number(firstLine)
    return Number.isInteger(port) && port > 0 && port <= 65535 ? port : undefined
  } catch {
    return undefined
  }
}

export function isMainAntigravityPage(target) {
  if (!target || target.type !== 'page' || !target.webSocketDebuggerUrl || !target.url) return false
  try {
    const url = new URL(target.url)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return false
    const title = target.title || ''
    return title.includes('Antigravity') || /^\/(?:c\/|$)/.test(url.pathname)
  } catch {
    return false
  }
}

function connectCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl)
    let seq = 0
    const pending = new Map()
    const eventListeners = new Set()
    const closeListeners = new Set()

    const timer = setTimeout(() => {
      ws.close()
      reject(new Error('CDP connect timeout'))
    }, 4000)

    ws.addEventListener('error', () => {
      clearTimeout(timer)
      reject(new Error('CDP connect error'))
    })

    ws.addEventListener('close', () => {
      for (const entry of pending.values()) {
        clearTimeout(entry.timer)
        entry.reject(new Error('CDP closed'))
      }
      pending.clear()
      for (const listener of closeListeners) listener()
    })

    ws.addEventListener('message', (event) => {
      let msg
      try {
        msg = JSON.parse(String(event.data))
      } catch {
        return
      }
      if (typeof msg.id === 'number') {
        const entry = pending.get(msg.id)
        if (!entry) return
        clearTimeout(entry.timer)
        pending.delete(msg.id)
        if (msg.error) entry.reject(new Error(msg.error.message || 'CDP error'))
        else entry.resolve(msg.result)
      } else {
        for (const listener of eventListeners) listener(msg)
      }
    })

    ws.addEventListener('open', () => {
      clearTimeout(timer)
      resolve({
        send(method, params = {}) {
          if (ws.readyState !== WebSocket.OPEN) return Promise.reject(new Error('CDP not open'))
          return new Promise((res, rej) => {
            const id = ++seq
            const callTimer = setTimeout(() => {
              pending.delete(id)
              rej(new Error(`${method} timeout`))
            }, 6000)
            pending.set(id, { resolve: res, reject: rej, timer: callTimer })
            ws.send(JSON.stringify({ id, method, params }))
          })
        },
        onEvent: (listener) => eventListeners.add(listener),
        onClose: (listener) => closeListeners.add(listener),
        close: () => ws.close(),
      })
    })
  })
}

export async function handleBridgeRequest(store, action, payload, insertText) {
  if (action === 'getState') {
    const config = store.getConfig()
    const { files } = await store.listPrompts().catch(() => ({ files: [] }))
    return {
      config,
      availablePrompts: files.map((item) => item.name),
    }
  }
  if (action === 'readPrompt') {
    const name = typeof payload?.name === 'string' ? payload.name.trim() : ''
    if (!name) throw new Error('prompt name is required')
    try {
      const result = await store.readPrompt(name)
      return { name: result.name, text: result.text, missing: false }
    } catch (error) {
      if (error?.code === 'quickLauncher/file-not-found' || error?.details?.code === 'ENOENT') {
        return { name, text: '', missing: true }
      }
      throw error
    }
  }
  if (action === 'insertText') {
    const text = typeof payload?.text === 'string' ? payload.text : ''
    if (!text) return { inserted: false }
    if (!insertText) throw new Error('insertText unavailable')
    await insertText(text)
    return { inserted: true }
  }
  throw new Error(`Unknown bridge action: ${action}`)
}

export function startCdpComposerBridge({ store, portFile }) {
  const connected = new Map()
  let stopped = false
  let scanning = false
  const script = buildComposerInjectionScript()

  const attachTarget = async (target) => {
    if (!target.webSocketDebuggerUrl || connected.has(target.id)) return
    let client
    try {
      client = await connectCdp(target.webSocketDebuggerUrl)
    } catch {
      return
    }
    if (stopped) {
      client.close()
      return
    }
    connected.set(target.id, client)
    client.onClose(() => connected.delete(target.id))

    client.onEvent((msg) => {
      if (msg.method === 'Page.frameNavigated' && !msg.params?.frame?.parentId) {
        void client.send('Runtime.evaluate', { expression: script }).catch(() => {})
        return
      }
      if (msg.method !== 'Runtime.bindingCalled' || msg.params?.name !== '__quickLauncherBridge') return
      const raw = typeof msg.params.payload === 'string' ? msg.params.payload : ''
      let parsed
      try {
        parsed = JSON.parse(raw)
      } catch {
        return
      }
      if (typeof parsed.id !== 'number' || typeof parsed.action !== 'string') return
      void handleBridgeRequest(
        store,
        parsed.action,
        parsed.payload ?? {},
        async (text) => { await client.send('Input.insertText', { text }) },
      )
        .then((result) => client.send('Runtime.evaluate', {
          expression: `window.__quickLauncherResolve?.(${parsed.id}, true, ${JSON.stringify(result)})`,
        }))
        .catch((error) => client.send('Runtime.evaluate', {
          expression: `window.__quickLauncherResolve?.(${parsed.id}, false, ${JSON.stringify({ error: error instanceof Error ? error.message : String(error) })})`,
        }))
        .catch(() => {})
    })

    try {
      await client.send('Page.enable')
      await client.send('Runtime.enable')
      await client.send('Runtime.addBinding', { name: '__quickLauncherBridge' })
      await client.send('Page.addScriptToEvaluateOnNewDocument', { source: script })
      await client.send('Runtime.evaluate', { expression: script })
    } catch {
      client.close()
      connected.delete(target.id)
    }
  }

  const scan = async () => {
    if (stopped || scanning) return
    scanning = true
    try {
      const port = readDevToolsPort(portFile)
      if (!port) return
      const res = await fetch(`http://127.0.0.1:${port}/json/list`)
      if (!res.ok) return
      const targets = await res.json()
      for (const target of targets) {
        if (isMainAntigravityPage(target) && !connected.has(target.id)) {
          await attachTarget(target)
        }
      }
    } catch {
      // Silently ignore when debug port is absent or restarting.
    } finally {
      scanning = false
    }
  }

  const unsubscribe = store.subscribe(() => {
    for (const client of connected.values()) {
      void client.send('Runtime.evaluate', { expression: 'window.__quickLauncherNotify?.()' }).catch(() => {})
    }
  })

  void scan()
  const timer = setInterval(() => { void scan() }, 15000)

  return () => {
    stopped = true
    clearInterval(timer)
    unsubscribe()
    for (const client of connected.values()) client.close()
    connected.clear()
  }
}
