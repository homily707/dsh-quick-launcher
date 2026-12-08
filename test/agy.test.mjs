import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { handleBridgeRequest, isMainAntigravityPage } from '../agy/sidecars/quick-launcher/cdp-composer.js'
import { buildComposerInjectionScript } from '../agy/sidecars/quick-launcher/composer-script.js'
import { registerQuickLauncherSidecar } from '../agy/sidecars/quick-launcher/main.mjs'
import { discoverSkills, parseSkillFrontmatter, QuickLauncherStore } from '../agy/sidecars/quick-launcher/store.js'
import {
  assertFileName,
  listPromptFiles,
  PromptFileError,
  readPromptFile,
  removePromptFile,
  writePromptFile,
} from '../lib/prompt-files.js'

test('prompt-files enforces single-segment names and performs CRUD', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'ql-prompts-'))
  try {
    assert.throws(() => assertFileName('../evil.md'), PromptFileError)
    assert.throws(() => assertFileName('sub/a.md'), PromptFileError)
    assert.throws(() => assertFileName(''), PromptFileError)

    await writePromptFile(root, 'quick.md', 'hello world')
    await writePromptFile(root, 'alpha.md', 'alpha')
    const listed = await listPromptFiles(root)
    assert.deepEqual(listed.files, [{ name: 'alpha.md' }, { name: 'quick.md' }])

    const read = await readPromptFile(root, 'quick.md')
    assert.equal(read.text, 'hello world')

    await removePromptFile(root, 'alpha.md')
    const afterRemove = await listPromptFiles(root)
    assert.deepEqual(afterRemove.files, [{ name: 'quick.md' }])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('parseSkillFrontmatter and discoverSkills filter disable-slash-command and deduplicate', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'ql-skills-'))
  try {
    const ws = path.join(root, 'ws')
    const home = path.join(root, 'home')
    await mkdir(path.join(ws, '.agents', 'skills', 'taskmd'), { recursive: true })
    await mkdir(path.join(ws, '.agents', 'skills', 'hidden-skill'), { recursive: true })
    await mkdir(path.join(home, '.gemini', 'config', 'skills', 'taskmd'), { recursive: true })
    await mkdir(path.join(home, '.gemini', 'config', 'skills', 'global-only'), { recursive: true })

    await writeFile(
      path.join(ws, '.agents', 'skills', 'taskmd', 'SKILL.md'),
      '---\nname: taskmd\ndescription: >\n  Workspace taskmd\n  description\n---\n',
    )
    await writeFile(
      path.join(ws, '.agents', 'skills', 'hidden-skill', 'SKILL.md'),
      '---\nname: hidden-skill\ndisable-slash-command: true\ndescription: hidden\n---\n',
    )
    await writeFile(
      path.join(home, '.gemini', 'config', 'skills', 'taskmd', 'SKILL.md'),
      '---\nname: taskmd\ndescription: Global taskmd\n---\n',
    )
    await writeFile(
      path.join(home, '.gemini', 'config', 'skills', 'global-only', 'SKILL.md'),
      '---\nname: global-only\ndescription: Global skill\n---\n',
    )

    const parsed = parseSkillFrontmatter('---\nname: demo\ndescription: "hello"\n---\nbody')
    assert.equal(parsed.name, 'demo')
    assert.equal(parsed.description, 'hello')

    const skills = await discoverSkills({ workspacePaths: [ws], homeDir: home, includeLs: false })
    assert.deepEqual(skills.map((s) => s.name), ['global-only', 'taskmd'])
    assert.equal(skills.find((s) => s.name === 'taskmd')?.description, 'Workspace taskmd description')
    assert.equal(skills.find((s) => s.name === 'taskmd')?.source, 'workspace')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('QuickLauncherStore, CDP bridge, and Sidecar routes work together', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'ql-store-'))
  try {
    const store = new QuickLauncherStore({ dataDir: path.join(root, 'data'), homeDir: root })
    await store.init()

    await store.writePrompt('greet.md', 'Hi there!')
    await store.saveConfig({
      enabled: true,
      prompts: [{ name: 'greet.md', label: 'Greet' }],
      skills: [{ name: 'taskmd', label: 'Task' }],
    })

    const stateRes = await handleBridgeRequest(store, 'getState', {})
    assert.deepEqual(stateRes.availablePrompts, ['greet.md'])
    assert.equal(stateRes.config.prompts[0].label, 'Greet')

    const promptRes = await handleBridgeRequest(store, 'readPrompt', { name: 'greet.md' })
    assert.equal(promptRes.missing, false)
    assert.equal(promptRes.text, 'Hi there!')

    const missingRes = await handleBridgeRequest(store, 'readPrompt', { name: 'missing.md' })
    assert.equal(missingRes.missing, true)

    let inserted = ''
    await handleBridgeRequest(store, 'insertText', { text: 'hello' }, async (text) => {
      inserted = text
    })
    assert.equal(inserted, 'hello')

    // Sidecar route registration
    const routes = new Map()
    const fakeApp = {
      page(p, h) { routes.set(`PAGE:${p}`, h) },
      api(p, h, m = 'POST') { routes.set(`${m}:${p}`, h) },
    }
    registerQuickLauncherSidecar(fakeApp, { store, readAsset: () => '// client' })

    const apiState = await routes.get('POST:/api/state')({ workspacePaths: [] })
    assert.deepEqual(apiState.promptFiles, ['greet.md'])
    assert.equal(apiState.config.skills[0].name, 'taskmd')

    // Remove prompt also cleans up config.prompts
    await routes.get('POST:/api/prompts/remove')({ name: 'greet.md' })
    assert.deepEqual(store.getConfig().prompts, [])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('isMainAntigravityPage and buildComposerInjectionScript', () => {
  assert.equal(isMainAntigravityPage({
    type: 'page',
    title: 'Antigravity',
    url: 'http://127.0.0.1:1234/c/abc',
    webSocketDebuggerUrl: 'ws://127.0.0.1:1234/devtools/page/1',
  }), true)
  assert.equal(isMainAntigravityPage({
    type: 'iframe',
    title: 'Antigravity',
    url: 'http://127.0.0.1:1234/c/abc',
    webSocketDebuggerUrl: 'ws://127.0.0.1:1234/devtools/page/1',
  }), false)

  const script = buildComposerInjectionScript()
  assert.ok(script.includes('__quickLauncherBridge'))
  assert.ok(script.includes('__quickLauncherResolve'))
  assert.ok(!script.includes('__QL_SCRIPT_VERSION__'))
  assert.doesNotThrow(() => new Function(script))
})
