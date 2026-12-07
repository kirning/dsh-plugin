/**
 * PMS tasks behind the 「公司任务管理 → PMS」 tab.
 *
 * The browser never talks to the company PMS: the host process runs one
 * read-only Python query with the existing midea-office-suite client and
 * returns normalized rows. The PMS cookie/usertoken stays inside that Python
 * process (it reads the same login state its own CLI uses), so nothing secret
 * reaches the page, the plugin config, or the logs.
 *
 * Why a small inline program instead of `pms_task.py list`:
 *  - the default task view (甘特图) has the row identity (`CODE`), the project
 *    and the plan id, but no timestamps;
 *  - the 计划任务 view has `CREATEDTIME` / `MODIFYTIME` but no code/project.
 * One process queries both views and merges them by task id, so the tab can
 * show the 更新时间 column the plain CLI cannot. Everything is read-only:
 * `search_tasks` and `list_project_plans` only.
 *
 * The query window defaults to 90 days (updated or created inside it), the
 * result is capped, and a 45-second in-memory cache keeps tab switches cheap.
 *
 * Config (plugin row `config`, all optional):
 *  - `pmsScriptsDir` where the midea-office-suite scripts live (default
 *    `~/.agents/skills/midea-office-suite/scripts`);
 *  - `pythonPath` the interpreter (default `python`, then `python3` / `py`);
 *  - `pmsWindowDays` days back to look (default 90);
 *  - `pmsLimit` rows returned (default 100, max 300);
 *  - `pmsTimeoutMs` query timeout (default 120000).
 *
 * @module dsh-devops-tasks/lib/pms
 */

import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** How long one normalized result is served from memory. */
const CACHE_MS = 45000

/** Default look-back window. */
const WINDOW_DAYS = 90

/** Default row cap. */
const LIMIT = 100

/** Upper bound for the row cap. */
const MAX_LIMIT = 300

/** Default query timeout: four searches plus a few plan lookups. */
const TIMEOUT_MS = 120000

/** Cap the JSON read so a runaway listing cannot exhaust host memory. */
const MAX_BUFFER = 8 * 1024 * 1024

/** The read-only program handed to `python -c`. */
const QUERY = String.raw`
import json, sys
from datetime import datetime, timedelta

scripts_dir, window_days, limit = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
sys.path.insert(0, scripts_dir)
import _pms_task as api

GANTT_VIEW = "bbb7c634-7229-4cfa-9676-90aa3c065dc2"
PLAN_VIEW = "39d67a0e-25dd-4b18-b79d-2c87a2802d66"
FIELDS = ("CODE", "NAME", "OBJECTID", "PLANID1", "STATUS", "OWNERID",
          "AUDITORID", "FLD_N_00025", "RATE",
          "PLANSTARTDATE", "PLANENDDATE", "CREATEDTIME", "MODIFYTIME")

def label_of(value):
    if isinstance(value, list):
        for entry in value:
            if isinstance(entry, dict) and entry.get("name"):
                return str(entry.get("name"))
        return ""
    if isinstance(value, dict):
        return str(value.get("name") or "")
    return value if isinstance(value, str) else ""

def id_of(value):
    if isinstance(value, list):
        for entry in value:
            if isinstance(entry, dict) and entry.get("id"):
                return str(entry.get("id"))
        return ""
    if isinstance(value, dict):
        return str(value.get("id") or "")
    return ""

def stamp_of(value):
    text = str(value or "").strip()
    if text == "":
        return None
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try:
            return datetime.strptime(text, fmt)
        except ValueError:
            pass
    return None

uid, login, true_name = api.get_my_user_id()
merged = {}
errors = []
ok_queries = 0
for view_name, view_id in (("gantt", GANTT_VIEW), ("plan", PLAN_VIEW)):
    for field in ("OWNERID", "CREATORID"):
        try:
            _count, items = api.search_tasks(
                page_size=500,
                conditions=[{"n": field, "v": uid}],
                view_id=view_id,
            )
        except Exception as exc:
            errors.append("%s/%s: %s" % (view_name, field, exc))
            continue
        ok_queries += 1
        for raw in items if isinstance(items, list) else []:
            if not isinstance(raw, dict):
                continue
            eid = str(raw.get("ID") or "")
            if eid == "":
                continue
            slot = merged.setdefault(eid, {})
            for key in FIELDS:
                value = raw.get(key)
                if value is None or value == "":
                    continue
                # The plan view returns AUDITORID as a bare UUID while the
                # default view returns [{id,name}]; never downgrade the rich
                # value to an id-only string.
                current = slot.get(key)
                if isinstance(current, (list, dict)) and isinstance(value, str):
                    continue
                slot[key] = value

if ok_queries == 0 and errors:
    print(json.dumps({"error": "；".join(errors)}, ensure_ascii=False))
    sys.exit(0)

cutoff = datetime.now() - timedelta(days=window_days)
kept = []
for eid, raw in merged.items():
    updated = stamp_of(raw.get("MODIFYTIME")) or stamp_of(raw.get("CREATEDTIME"))
    if updated is not None and updated < cutoff:
        continue
    kept.append((updated, eid, raw))

kept.sort(key=lambda entry: (
    entry[0] or datetime.min,
    str(entry[2].get("CODE") or ""),
), reverse=True)

total = len(kept)
page = kept[:limit]

project_ids = []
for _updated, _eid, raw in page:
    project_id = id_of(raw.get("OBJECTID"))
    if project_id != "" and project_id not in project_ids:
        project_ids.append(project_id)

plan_names = {}
for project_id in project_ids:
    try:
        for plan in api.list_project_plans(project_id):
            plan_names[str(plan.get("id") or "")] = str(plan.get("name") or "")
    except Exception as exc:
        errors.append("plans/%s: %s" % (project_id, exc))

rows = []
for _updated, eid, raw in page:
    plan_id = str(raw.get("PLANID1") or "")
    rows.append({
        "id": eid,
        "code": str(raw.get("CODE") or ""),
        "title": str(raw.get("NAME") or ""),
        "project": label_of(raw.get("OBJECTID")),
        "projectId": id_of(raw.get("OBJECTID")),
        "planNode": plan_names.get(plan_id, ""),
        "planNodeId": plan_id,
        "status": label_of(raw.get("STATUS")),
        "statusCode": id_of(raw.get("STATUS")),
        "owner": label_of(raw.get("OWNERID")),
        "auditor": label_of(raw.get("AUDITORID")),
        "points": str(raw.get("FLD_N_00025") or ""),
        "progress": str(raw.get("RATE") or ""),
        "planStart": str(raw.get("PLANSTARTDATE") or "")[:10],
        "planEnd": str(raw.get("PLANENDDATE") or "")[:10],
        "createdAt": str(raw.get("CREATEDTIME") or ""),
        "updatedAt": str(raw.get("MODIFYTIME") or raw.get("CREATEDTIME") or ""),
    })

print(json.dumps({
    "user": {"id": uid, "loginName": login, "trueName": true_name},
    "rows": rows,
    "total": total,
    "truncated": total > len(rows),
    "windowDays": window_days,
    "limit": limit,
    "errors": errors,
    "fetchedAt": datetime.now().isoformat(timespec="seconds"),
}, ensure_ascii=False))
`

/** The read-only program that reads one task's detail (description included). */
const QUERY_DETAIL = String.raw`
import json, sys

scripts_dir, entity_id = sys.argv[1], sys.argv[2]
sys.path.insert(0, scripts_dir)
import _pms_task as api

def label_of(value):
    if isinstance(value, list):
        for entry in value:
            if isinstance(entry, dict) and entry.get("name"):
                return str(entry.get("name"))
        return ""
    if isinstance(value, dict):
        return str(value.get("name") or "")
    return value if isinstance(value, str) else ""

def field_map(datas):
    out = {}
    for item in datas if isinstance(datas, list) else []:
        if isinstance(item, list) and len(item) >= 2 and isinstance(item[0], dict):
            name = item[0].get("searchName")
            if name:
                out[name] = item[1]
    return out

def text_of(value):
    return value if isinstance(value, str) else ""

data = api.get_task_info(entity_id)
datas = data.get("datas") if isinstance(data, dict) else data
fields = field_map(datas)

print(json.dumps({
    "id": entity_id,
    "code": text_of(fields.get("CODE")),
    "title": text_of(fields.get("NAME")),
    "project": label_of(fields.get("OBJECTID")),
    "planNode": text_of(fields.get("FLD_T_00020")) or label_of(fields.get("PLANID")),
    "status": label_of(fields.get("STATUS")),
    "owner": label_of(fields.get("OWNERID")),
    "auditor": label_of(fields.get("AUDITORID")),
    "points": str(fields.get("FLD_N_00025") or ""),
    "progress": str(fields.get("RATE") or ""),
    "planStart": str(fields.get("PLANSTARTDATE") or "")[:10],
    "planEnd": str(fields.get("PLANENDDATE") or "")[:10],
    "createdAt": str(fields.get("CREATEDTIME") or ""),
    "description": text_of(fields.get("REMARK")),
}, ensure_ascii=False))
`

/** One normalized snapshot, shared by every caller in this process. */
let cache = { at: 0, value: null }

/** Where the midea-office-suite scripts live, or a readable failure. */
export function resolveScriptsDir(configured) {
  if (typeof configured === 'string' && configured.trim() !== '') return configured.trim()
  const fromEnv = process.env.DSH_PMS_SCRIPTS_DIR
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv.trim()
  return path.join(os.homedir(), '.agents', 'skills', 'midea-office-suite', 'scripts')
}

/** Interpreter candidates, most specific first. */
export function resolvePython(configured) {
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

/** Run one command and collect its stdout. */
function run(file, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(file, args, {
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: MAX_BUFFER,
      encoding: 'utf8',
    }, (error, stdout, stderr) => {
      if (error !== null && error !== undefined) {
        if (error.code === 'ENOENT') {
          const missing = new Error(`没有找到 Python（${file}）`)
          missing.code = 'PYTHON_MISSING'
          reject(missing)
          return
        }
        if (error.killed === true) {
          reject(new Error('PMS 查询超时'))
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

/** Parse the program's JSON, tolerating a stray warning line around it. */
function parseJson(text) {
  const trimmed = text.trim()
  if (trimmed === '') throw new Error('PMS 查询没有输出')
  try {
    return JSON.parse(trimmed)
  } catch {
    const start = trimmed.indexOf('{')
    const end = trimmed.lastIndexOf('}')
    if (start < 0 || end <= start) throw new Error('PMS 查询返回的不是 JSON')
    return JSON.parse(trimmed.slice(start, end + 1))
  }
}

/**
 * Run one of the read-only programs with the first available interpreter.
 * @param {string} program - the Python source passed to `python -c`.
 * @param {string[]} extraArgs - arguments after the scripts directory.
 * @param {{scriptsDir?: string, pythonPath?: string, timeoutMs?: number}} options - overrides.
 * @returns {Promise<string>} stdout.
 */
async function runPython(program, extraArgs, options = {}) {
  const scriptsDir = resolveScriptsDir(options.scriptsDir)
  if (!existsSync(path.join(scriptsDir, '_pms_task.py'))) {
    throw new Error(`找不到 PMS 客户端脚本目录（${scriptsDir}）`)
  }
  const timeoutMs = numberOr(options.timeoutMs, TIMEOUT_MS, 10000, TIMEOUT_MS)
  const args = ['-c', program, scriptsDir, ...extraArgs]
  let output = null
  let missing = null
  for (const python of resolvePython(options.pythonPath)) {
    try {
      output = await run(python, args, timeoutMs)
      break
    } catch (error) {
      if (error !== null && typeof error === 'object' && error.code === 'PYTHON_MISSING') {
        missing = error
        continue
      }
      throw error
    }
  }
  if (output === null) {
    throw missing ?? new Error('没有找到可用的 Python 解释器')
  }
  return output
}

/**
 * Query the current user's recent PMS tasks.
 * @param {{force?: boolean, scriptsDir?: string, pythonPath?: string, windowDays?: number, limit?: number, timeoutMs?: number}} [options] - overrides from the plugin config or the route.
 * @returns {Promise<{rows: object[], total: number, truncated: boolean, windowDays: number, limit: number, user: object, errors: string[], fetchedAt: string, cached?: boolean}>} normalized snapshot.
 */
export async function loadPmsTasks(options = {}) {
  if (options.force !== true && cache.value !== null && Date.now() - cache.at < CACHE_MS) {
    return { ...cache.value, cached: true }
  }

  const windowDays = numberOr(options.windowDays, WINDOW_DAYS, 1, 3650)
  const limit = numberOr(options.limit, LIMIT, 1, MAX_LIMIT)
  const output = await runPython(QUERY, [String(windowDays), String(limit)], options)

  const data = parseJson(output)
  if (data !== null && typeof data === 'object' && typeof data.error === 'string') {
    throw new Error(data.error)
  }
  const value = {
    rows: Array.isArray(data.rows) ? data.rows : [],
    total: typeof data.total === 'number' ? data.total : 0,
    truncated: data.truncated === true,
    windowDays: typeof data.windowDays === 'number' ? data.windowDays : windowDays,
    limit: typeof data.limit === 'number' ? data.limit : limit,
    user: data.user !== null && typeof data.user === 'object' ? data.user : null,
    errors: Array.isArray(data.errors) ? data.errors.filter(entry => typeof entry === 'string') : [],
    fetchedAt: typeof data.fetchedAt === 'string' ? data.fetchedAt : new Date().toISOString(),
  }
  cache = { at: Date.now(), value }
  return value
}

/** Detail payloads keyed by task id, so reopening one task is instant. */
const detailCache = new Map()

/**
 * Read one task's detail (the description is only available here).
 * @param {{id: string, force?: boolean, scriptsDir?: string, pythonPath?: string, timeoutMs?: number}} options - task id and overrides.
 * @returns {Promise<object>} normalized detail fields.
 */
export async function loadPmsTaskDetail(options = {}) {
  const id = typeof options.id === 'string' ? options.id.trim() : ''
  if (!/^[A-Za-z0-9-]{8,80}$/.test(id)) throw new Error('PMS 任务 ID 不合法')
  if (options.force !== true) {
    const hit = detailCache.get(id)
    if (hit !== undefined && Date.now() - hit.at < CACHE_MS) return { ...hit.value, cached: true }
  }
  const output = await runPython(QUERY_DETAIL, [id], options)
  const data = parseJson(output)
  if (data !== null && typeof data === 'object' && typeof data.error === 'string') {
    throw new Error(data.error)
  }
  detailCache.set(id, { at: Date.now(), value: data })
  return data
}

/**
 * Drop the cached snapshot. Not used by the route (a forced query already
 * bypasses it); exported so a future lifecycle hook can invalidate it.
 */
export function clearPmsCache() {
  cache = { at: 0, value: null }
  detailCache.clear()
}
