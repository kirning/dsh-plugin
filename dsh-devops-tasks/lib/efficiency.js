/**
 * Team-efficiency data behind 「公司任务管理 → PMS」.
 *
 * The page (https://ep.meicloud.com/workspace/team-efficiency-analysis) is a
 * SPA whose data comes from `/api/rd/team-efficiency-analysis/query`. The host
 * signs into that app with the midea-auth SSO cookie jar (the same 4A account
 * used by PMS), exchanges it through the app's `/api/auth/midea/continue`
 * endpoint, then runs two read-only POSTs: an overview query and a personnel
 * query that returns the ranked people rows.
 *
 * Everything secret stays in this process: the browser only receives the
 * current user, the previous rank and the first rank, already normalized.
 * Failures are not thrown to the page as an error page; the route answers
 * `{ data: null, error }` so the panel can show "-" / "效率数据暂不可用".
 *
 * Config (plugin row `config`, all optional):
 *  - `epCookieFile` midea-auth cookie jar (default `ep.cookies.txt`, then
 *    `pms.cookies.txt` under `~/.midea/midea-auth`);
 *  - `mideaAuthScript` path to `midea_auth.py` used only when the SSO cookies
 *    are stale (default `~/.agents/skills/midea-auth/scripts/midea_auth.py`);
 *  - `pythonPath` the interpreter (default `python`, then `python3` / `py`);
 *  - `efficiencyTimeoutMs` query timeout (default 120000).
 *
 * @module dsh-devops-tasks/lib/efficiency
 */

import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** One normalized snapshot is reused for 20 minutes. */
const CACHE_MS = 20 * 60 * 1000

/** Default query timeout: SSO exchange plus two POSTs. */
const TIMEOUT_MS = 120000

/** Cap the JSON read. */
const MAX_BUFFER = 8 * 1024 * 1024

/** The read-only program handed to `python -c`. */
const QUERY = String.raw`
import json, os, sys, subprocess, urllib.request, urllib.parse, urllib.error, http.cookiejar
from datetime import datetime

month, cookie_file, auth_script, mip = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]

def load_jar(path):
    jar = http.cookiejar.MozillaCookieJar(path)
    jar.load(ignore_discard=True, ignore_expires=True)
    return jar

def ep_cookies(jar):
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    url = ("https://ep.meicloud.com/api/auth/midea/continue?return_to="
           + urllib.parse.quote("/embed/team-efficiency-analysis", safe=""))
    try:
        with opener.open(url, timeout=30) as response:
            response.read()
    except Exception:
        return {}
    return {cookie.name: cookie.value for cookie in jar if cookie.domain.endswith("ep.meicloud.com")}

jar = load_jar(cookie_file)
cookies = ep_cookies(jar)
if "efficiency_session" not in cookies and auth_script and os.path.exists(auth_script):
    subprocess.run([
        sys.executable, auth_script, "ensure", "--service", "ep",
        "--service-url", "https://ep.meicloud.com/",
        "--check-url", "https://ep.meicloud.com/workspace/team-efficiency-analysis",
        "--non-interactive", "--skip-check",
    ], timeout=90, capture_output=True)
    ep_path = os.path.join(os.path.dirname(cookie_file), "ep.cookies.txt")
    if os.path.exists(ep_path):
        cookie_file = ep_path
    jar = load_jar(cookie_file)
    cookies = ep_cookies(jar)

if "efficiency_session" not in cookies:
    raise RuntimeError("EP_AUTH_UNAVAILABLE")

def post(path, payload):
    headers = {
        "Cookie": "; ".join("%s=%s" % (key, value) for key, value in cookies.items()),
        "User-Agent": "Mozilla/5.0",
        "Content-Type": "application/json",
        "Accept": "application/json",
    }
    csrf = cookies.get("efficiency_csrf", "")
    if csrf:
        headers["X-CSRF-Token"] = urllib.parse.unquote(csrf)
    request = urllib.request.Request(
        "https://ep.meicloud.com" + path,
        data=json.dumps(payload).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            body = json.loads(response.read().decode("utf-8", "replace"))
    except urllib.error.HTTPError as exc:
        raise RuntimeError("EP_HTTP_%s" % exc.code)
    except Exception:
        raise RuntimeError("EP_REQUEST_FAILED")
    if body.get("code") != "OK":
        raise RuntimeError("EP_%s" % (body.get("code") or "ERROR"))
    return (body.get("data") or {}).get("result") or {}

overview = post("/api/rd/team-efficiency-analysis/query", {
    "month": month,
    "view": "overview",
    "staffing_cohort": "default",
})
items = overview.get("items") or []
if not items and overview.get("run_id"):
    detail = post("/api/rd/team-efficiency-analysis/query", {
        "month": month,
        "expected_run_id": overview.get("run_id"),
        "staffing_cohort": "default",
    })
    items = detail.get("items") or []

def number(value):
    try:
        return round(float(value), 2)
    except (TypeError, ValueError):
        return None

me = next((row for row in items if row.get("is_self") is True), None)
if me is None and mip:
    me = next((row for row in items if row.get("mip") == mip), None)
if me is None:
    raise RuntimeError("EP_USER_NOT_FOUND")

ranked = sorted(
    [row for row in items if isinstance(row.get("rank"), int)],
    key=lambda row: row["rank"],
)
previous = None
for row in ranked:
    if row.get("rank", 0) < me.get("rank", 0):
        previous = row
first = next((row for row in ranked if row.get("rank") == 1), ranked[0] if ranked else None)

def person(row):
    if row is None:
        return None
    return {
        "name": row.get("name") or "",
        "mip": row.get("mip") or "",
        "jobTitle": row.get("job_title") or "",
        "rank": row.get("rank"),
        "points": number(row.get("task_points")),
        "score": number(row.get("final_score")),
    }

print(json.dumps({
    "month": month,
    "me": person(me),
    "previous": person(previous),
    "first": person(first),
    "fetchedAt": datetime.now().isoformat(timespec="seconds"),
}, ensure_ascii=False))
`

/** Snapshots keyed by month, shared by every caller in this process. */
const cache = new Map()

/** First existing path, or "". */
function firstExisting(candidates) {
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate !== '' && existsSync(candidate)) return candidate
  }
  return ''
}

/** Where midea-auth keeps its state, honouring its own override. */
function authStateDir() {
  const fromEnv = process.env.MIDEA_AUTH_DIR
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv.trim()
  return path.join(os.homedir(), '.midea', 'midea-auth')
}

/** The cookie jar with the 4A SSO cookies. */
export function resolveCookieFile(configured) {
  if (typeof configured === 'string' && configured.trim() !== '') return configured.trim()
  const fromEnv = process.env.DSH_EP_COOKIE_FILE
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv.trim()
  const dir = authStateDir()
  return firstExisting([
    path.join(dir, 'ep.cookies.txt'),
    path.join(dir, 'pms.cookies.txt'),
  ])
}

/** The auth CLI used only to refresh stale SSO cookies. */
export function resolveAuthScript(configured) {
  if (typeof configured === 'string' && configured.trim() !== '') return configured.trim()
  const fromEnv = process.env.MIDEA_AUTH_SCRIPT
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv.trim()
  return firstExisting([
    path.join(os.homedir(), '.agents', 'skills', 'midea-auth', 'scripts', 'midea_auth.py'),
    path.join(os.homedir(), '.midea', 'skills', 'midea-auth', 'scripts', 'midea_auth.py'),
  ])
}

/** Interpreter candidates, most specific first. */
function resolvePython(configured) {
  if (typeof configured === 'string' && configured.trim() !== '') return [configured.trim()]
  const fromEnv = process.env.DSH_PYTHON_BIN
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return [fromEnv.trim()]
  return ['python', 'python3', 'py']
}

/** Clamp a config number to a sane integer. */
function numberOr(value, fallback, min, max) {
  const parsed = typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, Math.round(parsed)))
}

/** Parse the program's JSON, tolerating a stray warning line around it. */
function parseJson(text) {
  const trimmed = text.trim()
  if (trimmed === '') throw new Error('效率数据查询没有输出')
  try {
    return JSON.parse(trimmed)
  } catch {
    const start = trimmed.indexOf('{')
    const end = trimmed.lastIndexOf('}')
    if (start < 0 || end <= start) throw new Error('效率数据查询返回的不是 JSON')
    return JSON.parse(trimmed.slice(start, end + 1))
  }
}

/**
 * Query the team-efficiency page for one month.
 * @param {{month?: string, force?: boolean, cookieFile?: string, authScript?: string, pythonPath?: string, timeoutMs?: number}} [options] - month and overrides.
 * @returns {Promise<{month: string, me: object, previous: object|null, first: object|null, fetchedAt: string, cached?: boolean}>} normalized comparison data.
 */
export async function loadEfficiency(options = {}) {
  const now = new Date()
  const fallbackMonth = String(now.getFullYear()) + '-' + String(now.getMonth() + 1).padStart(2, '0')
  const month = typeof options.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(options.month)
    ? options.month
    : fallbackMonth
  if (options.force !== true) {
    const hit = cache.get(month)
    if (hit !== undefined && Date.now() - hit.at < CACHE_MS) {
      return { ...hit.value, cached: true }
    }
  }

  const cookieFile = resolveCookieFile(options.cookieFile)
  if (cookieFile === '') throw new Error('没有找到 midea-auth cookie（ep/pms）')
  const authScript = resolveAuthScript(options.authScript)
  const timeoutMs = numberOr(options.timeoutMs, TIMEOUT_MS, 10000, TIMEOUT_MS)
  const args = [month, cookieFile, authScript, process.env.USERNAME ?? '']

  let output = null
  let missing = null
  for (const python of resolvePython(options.pythonPath)) {
    try {
      output = await runPythonFor(python, QUERY, args, timeoutMs)
      break
    } catch (error) {
      if (error !== null && typeof error === 'object' && error.code === 'PYTHON_MISSING') {
        missing = error
        continue
      }
      throw error
    }
  }
  if (output === null) throw missing ?? new Error('没有找到可用的 Python 解释器')

  const data = parseJson(output)
  if (data !== null && typeof data === 'object' && typeof data.error === 'string') {
    throw new Error(data.error)
  }
  cache.set(month, { at: Date.now(), value: data })
  return data
}

/** Run one Python program with an explicit interpreter. */
function runPythonFor(python, program, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(python, ['-c', program, ...args], {
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: MAX_BUFFER,
      encoding: 'utf8',
    }, (error, stdout, stderr) => {
      if (error !== null && error !== undefined) {
        if (error.code === 'ENOENT') {
          const missing = new Error(`没有找到 Python（${python}）`)
          missing.code = 'PYTHON_MISSING'
          reject(missing)
          return
        }
        if (error.killed === true) {
          reject(new Error('效率数据查询超时'))
          return
        }
        const detail = typeof stderr === 'string' && stderr.trim() !== '' ? stderr.trim() : error.message
        reject(new Error(detail.split(/\r?\n/).pop() || '效率数据查询失败'))
        return
      }
      resolve(typeof stdout === 'string' ? stdout : String(stdout))
    })
  })
}
