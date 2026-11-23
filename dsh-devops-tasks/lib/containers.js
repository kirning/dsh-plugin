/**
 * Container engines behind the 「容器管理」 tab: podman and wslc.
 *
 * The browser cannot read a container engine, so the host process runs one CLI
 * and normalizes its output into the rows the panel renders:
 *
 *  - `wslc list --all --format json` — JSON Lines, one object per container
 *    (the WSL containers CLI shipped with WSL);
 *  - `podman ps --all --format json` — one JSON array.
 *
 * Binaries are resolved in this order: plugin config (`wslcPath` /
 * `podmanPath`), a `DSH_WSLC_BIN` / `DSH_PODMAN_BIN` override, the usual
 * install locations, and finally a bare name looked up on PATH.
 *
 * Lifecycle support is start and stop only — never remove, prune, or an
 * arbitrary argument vector: the browser sends one container reference from the
 * list it was just shown, and it is validated here before the engine sees it.
 *
 * @module dsh-devops-tasks/lib/containers
 */

import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'

/** Longest a listing may take before it is reported as a failure. */
const TIMEOUT_MS = 20000

/** Longest a start/stop may take: an engine's stop waits out a grace period. */
const ACTION_TIMEOUT_MS = 120000

/** Cap the JSON read so a runaway listing cannot exhaust host memory. */
const MAX_BUFFER = 16 * 1024 * 1024

/** Engines the tab can switch between. */
export const ENGINES = ['wslc', 'podman']

/** Engine used when nothing else says otherwise. */
export const DEFAULT_ENGINE = 'wslc'

/**
 * What may be passed to an engine as a container reference: a short id or a
 * name. Deliberately narrow — no spaces, no leading dash, no separators that
 * could be read as another flag.
 */
const REFERENCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/

/** Coerce anything from the browser or config to a known engine. */
export function normalizeEngine(value) {
  const text = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return ENGINES.includes(text) ? text : DEFAULT_ENGINE
}

/** Install locations tried when `wslc` is not configured. */
function defaultWslcBinaries() {
  const programFiles = process.env.ProgramFiles
  const candidates = []
  if (typeof programFiles === 'string' && programFiles !== '') {
    candidates.push(path.join(programFiles, 'WSL', 'wslc.exe'))
  }
  candidates.push('/usr/bin/wslc', '/usr/local/bin/wslc')
  return candidates
}

/** Install locations tried when `podman` is not configured. */
function defaultPodmanBinaries() {
  const local = process.env.LOCALAPPDATA
  const candidates = []
  if (typeof local === 'string' && local !== '') {
    candidates.push(path.join(local, 'Programs', 'Podman', 'podman.exe'))
  }
  candidates.push('/usr/bin/podman', '/usr/local/bin/podman')
  return candidates
}

/** First existing candidate, else the bare command name. */
function pickBinary(configured, envName, candidates, bare) {
  if (typeof configured === 'string' && configured.trim() !== '') return configured.trim()
  const fromEnv = process.env[envName]
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv.trim()
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return bare
}

/**
 * Which wslc executable to run.
 * @param {string} [configured] - the plugin config's `wslcPath`.
 * @returns {string} an absolute path, or a bare name to be resolved on PATH.
 */
export function resolveWslc(configured) {
  return pickBinary(configured, 'DSH_WSLC_BIN', defaultWslcBinaries(), 'wslc')
}

/**
 * Which podman executable to run.
 * @param {string} [configured] - the plugin config's `podmanPath`.
 * @returns {string} an absolute path, or a bare name to be resolved on PATH.
 */
export function resolvePodman(configured) {
  return pickBinary(configured, 'DSH_PODMAN_BIN', defaultPodmanBinaries(), 'podman')
}

/**
 * Whether a value is an acceptable container reference.
 * @param {unknown} value - candidate from the browser.
 * @returns {boolean} true when it may be handed to an engine.
 */
export function isContainerReference(value) {
  return typeof value === 'string' && REFERENCE_PATTERN.test(value)
}

/** Run one command and collect its stdout. */
function run(file, args, timeoutMs = TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: MAX_BUFFER }, (error, stdout, stderr) => {
      if (error !== null && error !== undefined) {
        if (error.code === 'ENOENT') {
          reject(new Error(`没有找到命令（${file}）`))
          return
        }
        if (error.killed === true) {
          reject(new Error('容器命令超时'))
          return
        }
        const detail = typeof stderr === 'string' && stderr.trim() !== '' ? stderr.trim() : error.message
        reject(new Error(detail.replace(/^Error:\s*/i, '')))
        return
      }
      resolve(typeof stdout === 'string' ? stdout : String(stdout))
    })
  })
}

/** Parse the JSON array podman prints, tolerating warnings before it. */
function parseJsonArray(text) {
  const trimmed = text.trim()
  if (trimmed === '') return []
  try {
    const parsed = JSON.parse(trimmed)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    const start = trimmed.indexOf('[')
    const end = trimmed.lastIndexOf(']')
    if (start < 0 || end <= start) return []
    try {
      const parsed = JSON.parse(trimmed.slice(start, end + 1))
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  }
}

/** Parse the JSON Lines wslc prints, skipping any non-JSON noise. */
function parseJsonLines(text) {
  const rows = []
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed === '' || trimmed[0] !== '{') continue
    try {
      const parsed = JSON.parse(trimmed)
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) rows.push(parsed)
    } catch {
      /* skip a truncated line rather than losing the whole listing */
    }
  }
  return rows
}

/** First non-empty string of a podman `Names` array, joined. */
function podmanNameOf(entry) {
  const names = Array.isArray(entry.Names) ? entry.Names.filter(name => typeof name === 'string' && name !== '') : []
  if (names.length > 0) return names.join(', ')
  return typeof entry.Id === 'string' ? entry.Id.slice(0, 12) : ''
}

/** wslc prints a single `Names` string, already joined. */
function wslcNameOf(entry) {
  if (typeof entry.Names === 'string' && entry.Names !== '') return entry.Names
  return typeof entry.ID === 'string' ? entry.ID.slice(0, 12) : ''
}

/** `host:port->container/proto`, comma separated; empty when unpublished. */
function portsOf(entry) {
  const list = Array.isArray(entry.Ports) ? entry.Ports : []
  const parts = []
  for (const port of list) {
    if (port === null || typeof port !== 'object') continue
    const containerPort = Number(port.container_port)
    if (!Number.isFinite(containerPort)) continue
    const protocol = typeof port.protocol === 'string' && port.protocol !== '' ? port.protocol : 'tcp'
    const hostPort = Number(port.host_port)
    if (!Number.isFinite(hostPort) || hostPort === 0) {
      parts.push(`${containerPort}/${protocol}`)
      continue
    }
    const hostIp = typeof port.host_ip === 'string' && port.host_ip !== '' ? port.host_ip : '0.0.0.0'
    parts.push(`${hostIp}:${hostPort}->${containerPort}/${protocol}`)
  }
  return parts.join(', ')
}

/** Epoch milliseconds from podman's seconds-since-epoch `Created`. */
function podmanCreatedOf(entry) {
  const seconds = Number(entry.Created)
  if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000
  const parsed = Date.parse(String(entry.CreatedAt ?? ''))
  return Number.isNaN(parsed) ? 0 : parsed
}

/**
 * Epoch milliseconds from wslc's `"2026-11-19 19:48:19 +0800 GMT+8"`.
 *
 * Only the leading `YYYY-MM-DD HH:mm:ss ±HHMM` is trusted; the trailing
 * ` GMT+8` suffix is not something `Date.parse` understands.
 */
function wslcCreatedOf(entry) {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})\s*(?:([+-]\d{2}:?\d{2}))?/.exec(String(entry.CreatedAt ?? ''))
  if (match === null) return 0
  const zone = typeof match[7] === 'string' && match[7] !== '' ? match[7].replace(/^([+-]\d{2})(\d{2})$/, '$1:$2') : ''
  const parsed = Date.parse(`${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}${zone}`)
  return Number.isNaN(parsed) ? 0 : parsed
}

/** Whether a state means the container is up right now. */
function isRunning(state) {
  return state === 'running' || state === 'paused'
}

/**
 * Normalize either engine's listing into table rows.
 *
 * Running containers come first, then newest first, so the list stays useful
 * when a machine accumulates dozens of exited test containers.
 *
 * @param {unknown} raw - the parsed engine output (a `wslc` entry set or a
 *   `podman` object array).
 * @param {'wslc'|'podman'} [engine] - which engine produced it; inferred from
 *   the field casing when omitted.
 * @returns {Array<{id: string, name: string, image: string, state: string, status: string, created: number, createdText: string, ports: string, networks: string, pod: string}>}
 */
export function normalizeContainers(raw, engine) {
  const source = Array.isArray(raw) ? raw : []
  const rows = []
  for (const entry of source) {
    if (entry === null || typeof entry !== 'object') continue
    const kind = engine === 'wslc' || engine === 'podman'
      ? engine
      : (typeof entry.ID === 'string' && typeof entry.Id !== 'string' ? 'wslc' : 'podman')
    const state = typeof entry.State === 'string' ? entry.State.toLowerCase() : ''
    const networks = kind === 'wslc'
      ? (typeof entry.Networks === 'string' ? entry.Networks : '')
      : (Array.isArray(entry.Networks) ? entry.Networks.filter(item => typeof item === 'string' && item !== '').join(', ') : '')
    rows.push({
      id: kind === 'wslc'
        ? (typeof entry.ID === 'string' ? entry.ID.slice(0, 12) : '')
        : (typeof entry.Id === 'string' ? entry.Id.slice(0, 12) : ''),
      name: kind === 'wslc' ? wslcNameOf(entry) : podmanNameOf(entry),
      image: typeof entry.Image === 'string' ? entry.Image : '',
      state,
      status: typeof entry.Status === 'string' ? entry.Status : '',
      created: kind === 'wslc' ? wslcCreatedOf(entry) : podmanCreatedOf(entry),
      createdText: kind === 'wslc'
        ? (typeof entry.RunningFor === 'string' ? entry.RunningFor : '')
        : (typeof entry.CreatedAt === 'string' ? entry.CreatedAt : ''),
      ports: kind === 'wslc'
        ? (typeof entry.Ports === 'string' ? entry.Ports : '')
        : portsOf(entry),
      networks,
      pod: kind === 'wslc' ? '' : (typeof entry.PodName === 'string' ? entry.PodName : ''),
    })
  }
  rows.sort((left, right) => {
    const runningDiff = Number(isRunning(right.state)) - Number(isRunning(left.state))
    if (runningDiff !== 0) return runningDiff
    return right.created - left.created
  })
  return rows
}

/** Parse one engine's raw listing into entries. */
function parseListing(engine, stdout) {
  return engine === 'wslc' ? parseJsonLines(stdout) : parseJsonArray(stdout)
}

/** Config slice → the executable for that engine. */
function binaryOf(engine, options) {
  return engine === 'wslc' ? resolveWslc(options.wslcPath) : resolvePodman(options.podmanPath)
}

/**
 * List every container the selected engine knows about.
 * @param {{engine?: string, wslcPath?: string, podmanPath?: string}} [options] - plugin config slice.
 * @returns {Promise<{engine: string, containers: Array<object>, fetchedAt: string}>} the rows.
 */
export async function listContainers(options = {}) {
  const engine = normalizeEngine(options.engine)
  const args = engine === 'wslc' ? ['list', '--all', '--format', 'json'] : ['ps', '--all', '--format', 'json']
  const stdout = await run(binaryOf(engine, options), args)
  return {
    engine,
    containers: normalizeContainers(parseListing(engine, stdout), engine),
    fetchedAt: new Date().toISOString(),
  }
}

/**
 * Run one lifecycle verb against one container.
 * @param {'start'|'stop'} action - which verb to run.
 * @param {string} reference - short id or name from the list the panel showed.
 * @param {{engine?: string, wslcPath?: string, podmanPath?: string}} options - plugin config slice.
 */
async function lifecycle(action, reference, options = {}) {
  if (!isContainerReference(reference)) {
    throw new Error('无效的容器标识')
  }
  const engine = normalizeEngine(options.engine)
  const stdout = await run(binaryOf(engine, options), [action, reference], ACTION_TIMEOUT_MS)
  return {
    id: reference,
    engine,
    action,
    output: stdout.trim(),
    ranAt: new Date().toISOString(),
  }
}

/**
 * Start one container.
 * @param {string} reference - short id or name.
 * @param {{engine?: string, wslcPath?: string, podmanPath?: string}} [options] - plugin config slice.
 */
export async function startContainer(reference, options = {}) {
  return lifecycle('start', reference, options)
}

/**
 * Stop one container (graceful; the engine's own timeout applies).
 * @param {string} reference - short id or name.
 * @param {{engine?: string, wslcPath?: string, podmanPath?: string}} [options] - plugin config slice.
 */
export async function stopContainer(reference, options = {}) {
  return lifecycle('stop', reference, options)
}
