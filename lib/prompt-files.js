import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'

export class PromptFileError extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.name = 'PromptFileError'
    this.code = code
    this.details = details
  }
}

/** A prompt file name must be a single plain path segment. */
export function assertFileName(name) {
  if (
    typeof name !== 'string'
    || name === ''
    || name === '.'
    || name === '..'
    || /[\\/]/.test(name)
    || /[\r\n\0]/.test(name)
  ) {
    throw new PromptFileError(
      'quickLauncher/invalid-name',
      `invalid prompt file name: ${JSON.stringify(String(name))}`,
      {},
    )
  }
}

/** Resolve the prompt directory: configured absolute path or the fallback default. */
export function resolvePromptDir(configured, fallbackDir) {
  const trimmed = String(configured ?? '').trim()
  if (trimmed === '') {
    return fallbackDir
  }
  const expanded = trimmed === '~' || trimmed.startsWith('~/')
    ? path.join(homedir(), trimmed.slice(1))
    : trimmed
  return path.resolve(expanded)
}

function wrapFsError(error) {
  if (error instanceof PromptFileError) return error
  if (error?.code === 'ENOENT') {
    return new PromptFileError('quickLauncher/file-not-found', 'prompt file not found', { code: 'ENOENT' })
  }
  return new PromptFileError(
    'quickLauncher/file-error',
    error instanceof Error ? error.message : String(error),
    typeof error?.code === 'string' ? { code: error.code } : {},
  )
}

/** List every `*.md` file in `root`, sorted by name. */
export async function listPromptFiles(root) {
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch (error) {
    if (error?.code === 'ENOENT') return { root, files: [] }
    throw wrapFsError(error)
  }
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => ({ name: entry.name }))
    .sort((a, b) => a.name.localeCompare(b.name))
  return { root, files }
}

/** Read one prompt file's UTF-8 text. */
export async function readPromptFile(root, name) {
  assertFileName(name)
  try {
    return { name, text: await readFile(path.join(root, name), 'utf8') }
  } catch (error) {
    throw wrapFsError(error)
  }
}

/** Create or overwrite one prompt file; creates `root` when missing. */
export async function writePromptFile(root, name, text) {
  assertFileName(name)
  if (typeof text !== 'string') {
    throw new PromptFileError('quickLauncher/invalid-text', 'prompt file text must be a string', {})
  }
  const file = path.join(root, name)
  try {
    await mkdir(root, { recursive: true })
    await writeFile(file, text, 'utf8')
    return { name }
  } catch (error) {
    throw wrapFsError(error)
  }
}

/** Delete one prompt file. */
export async function removePromptFile(root, name) {
  assertFileName(name)
  try {
    await rm(path.join(root, name))
    return { name }
  } catch (error) {
    throw wrapFsError(error)
  }
}
