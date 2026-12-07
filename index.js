/**
 * better-session-sidebar — session-management tweaks for the DSH sidebar.
 *
 * 1. Workspace ordering by activity. The sidebar renders workspace groups in the
 *    registry's durable order, so "last updated" only reorders sessions inside a
 *    group. This plugin moves the workspace of the most recently active session
 *    to the front — and snapshots the order it replaced, so `mode: manual`
 *    restores the previous arrangement exactly.
 *
 * 2. Permanent session deletion. The Host has no delete API, so the browser half
 *    posts to the route registered here; this side removes the session's log
 *    directory (only while the session is not live), detaches it from its
 *    workspace, and drops its archive and pin entries.
 *
 * 3. The idle state marker is the browser half's job (client.js).
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const name = 'better-session-sidebar'

const DEFAULT_DEBOUNCE_MS = 4000
const MIN_DEBOUNCE_MS = 250
const STATE_VERSION = 1
const DELETE_PATH = '/api/better-session-sidebar/session/delete'
const CONFIG_PATH = '/api/better-session-sidebar/config'
const WORKSPACES_PATH = '/api/better-session-sidebar/workspaces'
const BATCH_PATH = '/api/better-session-sidebar/workspaces/batch'
const BODY_LIMIT_BYTES = 4096

/**
 * Reorder workspace ids so `activeId` leads, or report that nothing changes.
 * Pure so the ordering rule is testable without a Harness.
 */
export function reorderByActivity(ids, activeId) {
  if (typeof activeId !== 'string' || activeId === '') return undefined
  const index = ids.indexOf(activeId)
  if (index <= 0) return undefined
  return [activeId, ...ids.slice(0, index), ...ids.slice(index + 1)]
}

/**
 * Decide what to do with the saved manual order at startup.
 * - `snapshot`: keep the current order as the manual order (first activity run).
 * - `restore`: the saved order differs from the current one; write it back.
 * - `none`: nothing to do.
 */
export function planStartupOrder(ids, saved, mode) {
  if (mode === 'manual') {
    const target = Array.isArray(saved) && saved.length === ids.length ? saved : undefined
    if (target === undefined) return { action: 'none' }
    if (target.every((id, index) => ids[index] === id)) return { action: 'none' }
    return { action: 'restore', order: target }
  }
  if (Array.isArray(saved) && saved.length > 0) return { action: 'none' }
  return { action: 'snapshot', order: [...ids] }
}

/** Parse the persisted state file, tolerating anything unreadable. */
export function readState(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (parsed === null || typeof parsed !== 'object') return {}
    return {
      mode: parsed.mode === 'manual' || parsed.mode === 'activity' ? parsed.mode : undefined,
      manualOrder: Array.isArray(parsed.manualOrder)
        ? parsed.manualOrder.filter(id => typeof id === 'string' && id !== '')
        : undefined,
    }
  } catch {
    return {}
  }
}

/**
 * Whether a session-log directory may be removed: it must be exactly
 * `<sessions root>/<project>/<session>`, never the root or an ancestor.
 */
export function isDeletableLogDirectory(directory, sessionsRoot) {
  const resolved = path.resolve(directory)
  const root = path.resolve(sessionsRoot)
  if (resolved === root) return false
  const parent = path.dirname(resolved)
  if (parent === root) return false
  if (path.dirname(parent) !== root) return false
  return true
}

/** Entry point. */
export function apply(ctx, config) {
  const options = config ?? {}
  const debounceMs = Number.isFinite(options.debounceMs) && options.debounceMs >= MIN_DEBOUNCE_MS
    ? options.debounceMs
    : DEFAULT_DEBOUNCE_MS
  const features = {
    ordering: true,
    delete: true,
    batch: true,
    redMarker: true,
    ...(options.features ?? {}),
  }
  const configuredMode = options.mode === 'manual' ? 'manual' : 'activity'
  const home = resolveHome()
  const stateFile = path.join(home, 'better-session-sidebar', 'order.json')

  let registry = null
  let mode = configuredMode
  let manualOrder
  let timer = null
  let activeSessionId = null
  let flushPending = false
  let disposed = false
  const workspaceOf = new Map()

  function saveState() {
    try {
      fs.mkdirSync(path.dirname(stateFile), { recursive: true })
      fs.writeFileSync(stateFile, `${JSON.stringify({ version: STATE_VERSION, mode, manualOrder }, null, 2)}\n`, 'utf8')
    } catch (error) {
      log(ctx, 'warn', `better-session-sidebar: 无法保存顺序快照: ${error?.message ?? error}`)
    }
  }

  function refreshMembership() {
    workspaceOf.clear()
    for (const workspace of registry.list()) {
      for (const sessionId of workspace.sessionIds) workspaceOf.set(String(sessionId), workspace.id)
    }
  }

  async function restoreOrder(order) {
    for (const id of order) {
      try {
        await registry.insertBefore(id)
      } catch (error) {
        log(ctx, 'warn', `better-session-sidebar: 恢复顺序失败 (${id}): ${error?.message ?? error}`)
      }
    }
  }

  async function flush() {
    timer = null
    if (disposed || flushPending || registry === null || mode !== 'activity') return
    const sessionId = activeSessionId
    activeSessionId = null
    if (sessionId === null) return
    flushPending = true
    try {
      const ids = registry.list().map((workspace) => workspace.id)
      if (!Array.isArray(manualOrder) || manualOrder.length === 0) {
        manualOrder = ids
        saveState()
      }
      if (!workspaceOf.has(sessionId)) refreshMembership()
      const workspaceId = workspaceOf.get(sessionId)
      if (workspaceId === undefined) return
      const next = reorderByActivity(ids, workspaceId)
      if (next === undefined) return
      await registry.insertBefore(workspaceId, ids[0])
    } catch (error) {
      log(ctx, 'warn', `better-session-sidebar: 调整工作区顺序失败: ${error?.message ?? error}`)
    } finally {
      flushPending = false
    }
  }

  function schedule() {
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(() => { void flush() }, debounceMs)
  }

  // --- deletion route -------------------------------------------------------

  function send(res, status, body) {
    const payload = JSON.stringify(body)
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(payload)
  }

  function requestAllowed(req, connection) {
    try {
      const rejection = connection?.requestRejection?.({ headers: req.headers })
      if (rejection) return false
    } catch {
      return false
    }
    if (connection !== undefined && connection !== null) return true
    // Without the connection service, fall back to the browser's own signals.
    const site = req.headers['sec-fetch-site']
    if (site === 'same-origin' || site === 'same-site') return true
    const origin = req.headers.origin
    const host = req.headers.host
    if (typeof origin !== 'string' || typeof host !== 'string') return false
    try {
      return new URL(origin).host === host
    } catch {
      return false
    }
  }

  async function readBody(req) {
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > BODY_LIMIT_BYTES) throw new Error('请求体过大')
      chunks.push(chunk)
    }
    if (size === 0) return {}
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  }

  async function deleteSession(ctx, sessionId) {
    const sessions = safeGet(ctx, 'sessions')
    if (sessions && typeof sessions.get === 'function' && sessions.get(sessionId)) {
      return { status: 409, body: { ok: false, message: '该会话正在运行,先停止它再删除' } }
    }
    const persistence = safeGet(ctx, 'sessionPersistence')
    if (!persistence) return { status: 503, body: { ok: false, message: '会话持久化服务不可用' } }
    const snapshot = await persistence.stat(sessionId)
    if (!snapshot) return { status: 404, body: { ok: false, message: '会话不存在' } }
    const location = snapshot.location
    if (!location || location.kind !== 'jsonl' || typeof location.path !== 'string') {
      return { status: 409, body: { ok: false, message: '当前存储后端没有可删除的会话文件' } }
    }
    const sessionsRoot = path.join(home, 'sessions')
    const directory = path.dirname(location.path)
    if (!isDeletableLogDirectory(directory, sessionsRoot)) {
      return { status: 409, body: { ok: false, message: '拒绝删除:日志路径不在会话目录结构内' } }
    }
    try {
      fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3 })
    } catch (error) {
      return { status: 500, body: { ok: false, message: `删除失败: ${error?.message ?? error}` } }
    }
    if (registry) {
      // Detach the dead id from its Workspace ledger so the Workspace's own
      // state stops counting it. The registry's sessionIds getter filters
      // missing headers anyway, but detaching writes the removal through.
      for (const workspace of registry.list()) {
        if (workspace.sessionIds.includes(sessionId)) {
          try {
            await workspace.detachSession(sessionId)
          } catch (error) {
            log(ctx, 'warn', `better-session-sidebar: 从工作区摘除会话失败: ${error?.message ?? error}`)
          }
        }
      }
      try { await registry.unarchiveSession(sessionId) } catch { /* stale id is harmless */ }
      try { await registry.unpinSession(sessionId) } catch { /* stale id is harmless */ }
    }
    return { status: 200, body: { ok: true } }
  }

  // --- startup --------------------------------------------------------------

  async function start() {
    registry = await waitForService(ctx, 'workspaceRegistry')
    if (registry === null) {
      log(ctx, 'warn', 'better-session-sidebar: workspaceRegistry 未就绪,按活动排序未启用')
    } else if (features.ordering) {
      const ready = await waitForWorkspaces(registry, 15000)
      if (ready) {
        const state = readState(stateFile)
        mode = state.mode ?? configuredMode
        manualOrder = state.manualOrder
        const plan = planStartupOrder(registry.list().map(w => w.id), manualOrder, mode)
        if (plan.action === 'snapshot') {
          manualOrder = plan.order
          saveState()
        } else if (plan.action === 'restore') {
          await restoreOrder(plan.order)
          log(ctx, 'info', 'better-session-sidebar: 已恢复原有工作区顺序')
        }
        refreshMembership()
        ctx.on('session/event', (session) => {
          if (disposed || session === undefined || typeof session.id !== 'string') return
          activeSessionId = session.id
          schedule()
        })
        ctx.effect(() => {
          const interval = setInterval(refreshMembership, 60_000)
          return () => { disposed = true; if (timer !== null) clearTimeout(timer); clearInterval(interval) }
        })
        log(ctx, 'info', `better-session-sidebar: mode=${mode}${manualOrder ? ',已保留原有顺序快照' : ''}`)
      }
    }

    const webServer = safeGet(ctx, 'webServer')
    if (!webServer || typeof webServer.register !== 'function') {
      log(ctx, 'warn', 'better-session-sidebar: webServer 不可用,删除入口未启用')
      return
    }
    ctx.effect(() => {
      const disposers = []
      const register = (route) => {
        try {
          disposers.push(webServer.register(route))
        } catch (error) {
          log(ctx, 'warn', `better-session-sidebar: 路由 ${route.path} 未注册: ${error?.message ?? error}`)
        }
      }
      const guard = (req, res) => {
        if (!requestAllowed(req, safeGet(ctx, 'connection'))) {
          send(res, 403, { ok: false, message: '拒绝:请求未通过来源校验' })
          return false
        }
        return true
      }

      /** Which browser-side features this profile enabled. */
      register({
        kind: 'exact',
        path: CONFIG_PATH,
        handler: async (req, res) => {
          if (!guard(req, res)) return
          if (req.method !== 'GET') {
            send(res, 405, { ok: false, message: '只接受 GET' })
            return
          }
          send(res, 200, { ok: true, features })
        },
      })

      /** DELETE one session. */
      if (features.delete) register({
        kind: 'exact',
        path: DELETE_PATH,
        handler: async (req, res) => {
          if (!guard(req, res)) return
          if (req.method !== 'POST') {
            send(res, 405, { ok: false, message: '只接受 POST' })
            return
          }
          let body
          try {
            body = await readBody(req)
          } catch (error) {
            send(res, 400, { ok: false, message: `请求体无效: ${error?.message ?? error}` })
            return
          }
          const sessionId = body?.sessionId
          if (typeof sessionId !== 'string' || sessionId === '') {
            send(res, 400, { ok: false, message: '缺少 sessionId' })
            return
          }
          const result = await deleteSession(ctx, sessionId)
          log(ctx, 'info', `better-session-sidebar: 删除请求 ${sessionId} -> ${result.status}`)
          send(res, result.status, result.body)
        },
      })

      /** GET the workspace inventory for the batch panel. */
      if (features.batch) register({
        kind: 'exact',
        path: WORKSPACES_PATH,
        handler: async (req, res) => {
          if (!guard(req, res)) return
          if (req.method !== 'GET') {
            send(res, 405, { ok: false, message: '只接受 GET' })
            return
          }
          if (!registry) {
            send(res, 503, { ok: false, message: '工作区服务不可用' })
            return
          }
          const workspaces = registry.list().map(workspace => ({
            id: workspace.id,
            title: workspace.title,
            path: workspace.path,
            sessionCount: workspace.sessionIds.length,
          }))
          send(res, 200, { ok: true, workspaces })
        },
      })

      /** POST archive / unarchive / delete for every session of one workspace. */
      if (features.batch) register({
        kind: 'exact',
        path: BATCH_PATH,
        handler: async (req, res) => {
          if (!guard(req, res)) return
          if (req.method !== 'POST') {
            send(res, 405, { ok: false, message: '只接受 POST' })
            return
          }
          let body
          try {
            body = await readBody(req)
          } catch (error) {
            send(res, 400, { ok: false, message: `请求体无效: ${error?.message ?? error}` })
            return
          }
          const workspaceId = body?.workspaceId
          const action = body?.action
          if (typeof workspaceId !== 'string' || workspaceId === '') {
            send(res, 400, { ok: false, message: '缺少 workspaceId' })
            return
          }
          if (action !== 'archive' && action !== 'unarchive' && action !== 'delete') {
            send(res, 400, { ok: false, message: 'action 只能是 archive / unarchive / delete' })
            return
          }
          if (!registry) {
            send(res, 503, { ok: false, message: '工作区服务不可用' })
            return
          }
          const workspace = registry.list().find(candidate => candidate.id === workspaceId)
          if (!workspace) {
            send(res, 404, { ok: false, message: '工作区不存在' })
            return
          }
          const ids = [...workspace.sessionIds]
          let done = 0
          const failures = []
          for (const id of ids) {
            try {
              if (action === 'archive') await registry.archiveSession(id)
              else if (action === 'unarchive') await registry.unarchiveSession(id)
              else {
                const result = await deleteSession(ctx, id)
                if (result.status !== 200) throw new Error(result.body?.message ?? `HTTP ${result.status}`)
              }
              done += 1
            } catch (error) {
              failures.push({ sessionId: id, message: String(error?.message ?? error) })
            }
          }
          log(ctx, 'info', `better-session-sidebar: 批量 ${action} 工作区 ${workspace.title}: 成功 ${done},失败 ${failures.length}`)
          send(res, 200, { ok: true, action, total: ids.length, done, failures: failures.slice(0, 20) })
        },
      })

      return () => {
        for (const off of disposers) {
          try {
            off()
          } catch { /* already gone */ }
        }
      }
    })
  }

  void start().catch((error) => {
    log(ctx, 'warn', `better-session-sidebar: ${error?.message ?? error}`)
  })
}

async function waitForWorkspaces(registry, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      if (registry.list().length > 0) return true
    } catch { /* service still settling */ }
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  return false
}

function resolveHome() {
  const configured = typeof process.env.DSH_HOME === 'string' ? process.env.DSH_HOME.trim() : ''
  return configured ? path.resolve(configured) : path.join(os.homedir(), '.dsh')
}

function safeGet(ctx, key) {
  try {
    return typeof ctx.get === 'function' ? ctx.get(key) : undefined
  } catch {
    return undefined
  }
}

function waitForService(ctx, key, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  return new Promise((resolve) => {
    const poll = () => {
      const service = safeGet(ctx, key)
      if (service) return resolve(service)
      if (Date.now() >= deadline) return resolve(null)
      setTimeout(poll, 200)
    }
    poll()
  })
}

function log(ctx, level, message) {
  try {
    const fn = ctx.logger?.[level]
    if (typeof fn === 'function') fn.call(ctx.logger, message)
  } catch {
    /* logging must not interfere */
  }
}
