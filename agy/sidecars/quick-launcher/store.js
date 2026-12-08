import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  listPromptFiles,
  readPromptFile,
  removePromptFile,
  resolvePromptDir,
  writePromptFile,
} from '../../../lib/prompt-files.js'

export const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  entryLabel: '',
  panelTitle: '',
  promptDir: '',
  prompts: [],
  skills: [],
})

function asText(value) {
  return typeof value === 'string' ? value : ''
}

function normalizeName(value) {
  return typeof value === 'string' ? value.trim().replace(/^\//, '') : ''
}

export function normalizeConfig(raw) {
  const input = raw && typeof raw === 'object' ? raw : {}
  const prompts = Array.isArray(input.prompts)
    ? input.prompts
        .map((item) => ({
          name: asText(item?.name).trim(),
          label: asText(item?.label).trim(),
        }))
        .filter((item) => item.name !== '')
    : []
  const skills = Array.isArray(input.skills)
    ? input.skills
        .map((item) => ({
          name: normalizeName(item?.name),
          label: asText(item?.label).trim(),
        }))
        .filter((item) => item.name !== '')
    : []
  return {
    enabled: input.enabled !== false,
    entryLabel: asText(input.entryLabel).trim(),
    panelTitle: asText(input.panelTitle).trim(),
    promptDir: asText(input.promptDir).trim(),
    prompts,
    skills,
  }
}

export function parseSkillFrontmatter(markdown) {
  if (typeof markdown !== 'string') return {}
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!match) return {}
  const fields = {}
  const lines = match[1].split(/\r?\n/)
  let currentKey = ''
  let blockLines = []
  let inBlock = false

  const flushBlock = () => {
    if (inBlock && currentKey) {
      fields[currentKey] = blockLines.join(' ').trim()
    }
    inBlock = false
    blockLines = []
  }

  for (const line of lines) {
    if (inBlock) {
      if (/^\s+/.test(line) || line.trim() === '') {
        if (line.trim() !== '') blockLines.push(line.trim())
        continue
      }
      flushBlock()
    }
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/)
    if (!kv) continue
    const key = kv[1]
    const rawVal = kv[2].trim()
    if (rawVal === '>' || rawVal === '|') {
      currentKey = key
      inBlock = true
      blockLines = []
    } else {
      fields[key] = rawVal.replace(/^['"]|['"]$/g, '')
    }
  }
  flushBlock()
  return fields
}

async function scanSkillDir(dir, sourceLabel, results) {
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
    const skillFile = path.join(dir, entry.name, 'SKILL.md')
    if (!existsSync(skillFile)) continue
    let content
    try {
      content = await readFile(skillFile, 'utf8')
    } catch {
      continue
    }
    const meta = parseSkillFrontmatter(content)
    const disabled = String(meta['disable-slash-command'] ?? '').toLowerCase() === 'true'
    if (disabled) continue
    const name = normalizeName(meta.name || entry.name)
    if (!name || results.has(name)) continue
    results.set(name, {
      name,
      description: asText(meta.description),
      source: sourceLabel,
    })
  }
}

async function fetchLsPluginSkills(workspacePaths) {
  const lsAddress = process.env.ANTIGRAVITY_LS_ADDRESS || ''
  const csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN || ''
  if (!lsAddress || !csrfToken) return []

  const base = lsAddress.startsWith('http://') || lsAddress.startsWith('https://')
    ? lsAddress
    : `http://${lsAddress}`
  const workspaceUris = (workspacePaths || [])
    .filter((p) => typeof p === 'string' && p.trim() !== '')
    .map((p) => (p.startsWith('file://') ? p : pathToFileURL(p).href))

  try {
    const res = await fetch(`${base}/exa.language_server_pb.LanguageServerService/GetAllPlugins`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-codeium-csrf-token': csrfToken,
      },
      body: JSON.stringify(workspaceUris.length ? { workspaceUris } : {}),
    })
    if (!res.ok) return []
    const data = await res.json()
    const out = []
    for (const plugin of data?.plugins ?? []) {
      if (plugin?.disabled) continue
      const pluginName = asText(plugin?.name) || 'plugin'
      for (const skill of plugin?.skills ?? []) {
        const name = normalizeName(skill?.name)
        if (!name) continue
        if (skill?.disableSlashCommand) continue
        out.push({
          name,
          description: asText(skill?.description),
          source: pluginName,
        })
      }
    }
    return out
  } catch {
    return []
  }
}

export async function discoverSkills({ workspacePaths = [], homeDir = homedir(), includeLs = true } = {}) {
  const results = new Map()

  for (const ws of workspacePaths) {
    if (typeof ws !== 'string' || ws.trim() === '') continue
    await scanSkillDir(path.join(ws, '.agents', 'skills'), 'workspace', results)
  }

  await scanSkillDir(path.join(homeDir, '.agents', 'skills'), 'user', results)
  await scanSkillDir(path.join(homeDir, '.gemini', 'config', 'skills'), 'global', results)

  const pluginsDir = path.join(homeDir, '.gemini', 'config', 'plugins')
  try {
    const pluginEntries = await readdir(pluginsDir, { withFileTypes: true })
    for (const p of pluginEntries) {
      if (!p.isDirectory() && !p.isSymbolicLink()) continue
      await scanSkillDir(path.join(pluginsDir, p.name, 'skills'), `plugin:${p.name}`, results)
    }
  } catch {
    // ignore missing plugins directory
  }

  const lsSkills = includeLs ? await fetchLsPluginSkills(workspacePaths) : []
  for (const s of lsSkills) {
    if (!results.has(s.name)) {
      results.set(s.name, s)
    }
  }

  await scanSkillDir(
    path.join(homeDir, '.gemini', 'antigravity', 'builtin', 'skills'),
    'builtin',
    results,
  )

  return Array.from(results.values()).sort((a, b) => a.name.localeCompare(b.name))
}

export class QuickLauncherStore {
  constructor({ dataDir, homeDir = homedir() }) {
    this.dataDir = dataDir
    this.homeDir = homeDir
    this.configPath = path.join(dataDir, 'config.json')
    this.defaultPromptDir = path.join(dataDir, 'prompts')
    this.config = normalizeConfig(DEFAULT_CONFIG)
    this.listeners = new Set()
  }

  subscribe(listener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  notify() {
    for (const listener of this.listeners) {
      try {
        listener()
      } catch {
        // ignore listener errors
      }
    }
  }

  async init() {
    await mkdir(this.dataDir, { recursive: true })
    try {
      const raw = await readFile(this.configPath, 'utf8')
      this.config = normalizeConfig(JSON.parse(raw))
    } catch (error) {
      if (error?.code === 'ENOENT') {
        this.config = normalizeConfig(DEFAULT_CONFIG)
        await this.saveConfig(this.config)
      } else {
        this.config = normalizeConfig(DEFAULT_CONFIG)
      }
    }
  }

  getConfig() {
    return this.config
  }

  async saveConfig(nextRaw) {
    const next = normalizeConfig(nextRaw)
    await mkdir(this.dataDir, { recursive: true })
    await writeFile(this.configPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
    this.config = next
    this.notify()
    return next
  }

  promptRoot() {
    return resolvePromptDir(this.config.promptDir, this.defaultPromptDir)
  }

  async listPrompts() {
    return listPromptFiles(this.promptRoot())
  }

  async readPrompt(name) {
    return readPromptFile(this.promptRoot(), name)
  }

  async writePrompt(name, text) {
    const result = await writePromptFile(this.promptRoot(), name, text)
    this.notify()
    return result
  }

  async removePrompt(name) {
    const result = await removePromptFile(this.promptRoot(), name)
    if (this.config.prompts.some((item) => item.name === name)) {
      await this.saveConfig({
        ...this.config,
        prompts: this.config.prompts.filter((item) => item.name !== name),
      })
    } else {
      this.notify()
    }
    return result
  }

  async listSkills(workspacePaths = []) {
    return discoverSkills({ workspacePaths, homeDir: this.homeDir })
  }
}
