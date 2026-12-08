import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { PromptFileError } from '../../../lib/prompt-files.js'
import { startCdpComposerBridge } from './cdp-composer.js'
import { QuickLauncherStore } from './store.js'

function errorPayload(error) {
  if (error instanceof PromptFileError) {
    const status = error.code === 'quickLauncher/file-not-found' ? 404 : 400
    return {
      status,
      contentType: 'application/json',
      body: JSON.stringify({ error: error.message, code: error.code, details: error.details }),
    }
  }
  const message = error instanceof Error ? error.message : String(error)
  return {
    status: 500,
    contentType: 'application/json',
    body: JSON.stringify({ error: message }),
  }
}

function renderIndexHtml() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Quick Launcher</title>
  <style>
    html, body, #root {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
    }
  </style>
</head>
<body>
  <div id="root"><p style="padding:12px;font:13px/1.5 sans-serif;opacity:0.7">Loading Quick Launcher…</p></div>
  <script>
    window.addEventListener('error', function (event) {
      var root = document.getElementById('root');
      if (root && !root.dataset.mounted) {
        root.innerHTML = '<pre style="padding:12px;color:#d0453b;white-space:pre-wrap;font:12px/1.5 monospace">' +
          String(event.message || event.error || 'Unknown error') + '</pre>';
      }
    });
  </script>
  <script src="/preload.js"></script>
  <script src="/app.js"></script>
</body>
</html>`
}

function normalizeWorkspacePaths(raw) {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((item) => typeof item === 'string' && item.trim() !== '')
    .map((item) => {
      if (!item.startsWith('file://')) return item
      try {
        return decodeURIComponent(new URL(item).pathname)
      } catch {
        return item.replace(/^file:\/\//, '')
      }
    })
}

export function registerQuickLauncherSidecar(app, { store, readAsset }) {
  const wrap = (handler) => async (data) => {
    try {
      return await handler(data ?? {})
    } catch (error) {
      return errorPayload(error)
    }
  }

  const buildState = async (workspacePaths = []) => {
    const [{ root, files }, skills] = await Promise.all([
      store.listPrompts(),
      store.listSkills(workspacePaths),
    ])
    return {
      config: store.getConfig(),
      promptRoot: root,
      promptFiles: files.map((item) => item.name),
      skills,
    }
  }

  app.page('/', () => renderIndexHtml())

  app.page('/app.js', () => {
    if (!readAsset) return 'console.error("quick-launcher: web/client.js not configured");'
    const asset = readAsset('web/client.js')
    return typeof asset === 'string' ? asset : Buffer.from(asset).toString('utf8')
  })

  app.api('/api/state', wrap(async (data) => buildState(normalizeWorkspacePaths(data.workspacePaths))), 'POST')
  app.api('/api/state', wrap(async () => buildState([])), 'GET')

  app.api('/api/config', wrap(async (data) => {
    await store.saveConfig(data.config ?? data)
    return buildState(normalizeWorkspacePaths(data.workspacePaths))
  }))

  app.api('/api/prompts/read', wrap(async (data) => store.readPrompt(data.name)))

  app.api('/api/prompts/write', wrap(async (data) => {
    const res = await store.writePrompt(data.name, data.text)
    const { root, files } = await store.listPrompts()
    return { ...res, promptRoot: root, promptFiles: files.map((item) => item.name) }
  }))

  app.api('/api/prompts/remove', wrap(async (data) => {
    const res = await store.removePrompt(data.name)
    const { root, files } = await store.listPrompts()
    return {
      ...res,
      config: store.getConfig(),
      promptRoot: root,
      promptFiles: files.map((item) => item.name),
    }
  }))
}

async function loadSidecarSdk() {
  const candidates = [
    process.env.ANTIGRAVITY_APP_DATA_DIR && join(process.env.ANTIGRAVITY_APP_DATA_DIR, 'lib', 'node_modules', 'sidecar_sdk', 'index.mjs'),
    join(homedir(), '.gemini', 'antigravity', 'lib', 'node_modules', 'sidecar_sdk', 'index.mjs'),
  ].filter(Boolean)
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return import(pathToFileURL(candidate).href)
    }
  }
  return import('sidecar_sdk')
}

export async function startQuickLauncherSidecar() {
  const { SidecarApp } = await loadSidecarSdk()
  const app = new SidecarApp()
  const dataDir = process.env.ANTIGRAVITY_SIDECAR_DATA_DIR
    || join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'dsh-quick-launcher')
  const store = new QuickLauncherStore({ dataDir })
  await store.init()
  const sidecarDir = dirname(fileURLToPath(import.meta.url))
  registerQuickLauncherSidecar(app, {
    store,
    readAsset: (rel) => readFileSync(join(sidecarDir, rel)),
  })
  await app.run()
  const stopCdp = startCdpComposerBridge({ store })

  const shutdown = async () => {
    stopCdp()
    await app.close()
    process.exit(0)
  }
  process.on('SIGINT', () => { void shutdown() })
  process.on('SIGTERM', () => { void shutdown() })
}

function isMainModule() {
  if (!process.argv[1]) return false
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])
  } catch {
    return fileURLToPath(import.meta.url) === process.argv[1]
  }
}

if (isMainModule()) {
  startQuickLauncherSidecar().catch((error) => {
    console.error('[quick-launcher-sidecar] failed to start:', error)
    process.exit(1)
  })
}
