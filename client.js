/**
 * Browser half of better-session-sidebar.
 *
 * Session management entries: a permanent delete item in the row menu, and a
 * "Batch" button in the sidebar footer that opens a workspace-by-workspace panel
 * for archive / unarchive / delete. Both talk to routes this bundle's Host half
 * registers; the page is never reloaded, so nothing flashes.
 *
 * It also replaces the status dots of sidebar session rows with red or yellow
 * discs: red for completed, failed and unread work, yellow while a session
 * waits for an approval, plan review or answer. The rule is scoped to those
 * rows, because the Host uses the same `data-state` dots in file cards, tool
 * calls and other panels. The circle is painted with a `background`, so the
 * rule has to reset the image, round the box and hit the innermost elements
 * that carry the state (outer wrappers carry it too).
 */

const UNREAD_DOT_COLOR = '#ff2b2b'
const WAITING_DOT_COLOR = '#ffc400'
const UNREAD_DOT_PX = 14
const STYLE_ID = 'better-session-sidebar-styles'
const DELETE_ENDPOINT = '/api/better-session-sidebar/session/delete'
const WORKSPACES_ENDPOINT = '/api/better-session-sidebar/workspaces'
const BATCH_ENDPOINT = '/api/better-session-sidebar/workspaces/batch'
const CONFIG_ENDPOINT = '/api/better-session-sidebar/config'
const FOOTER_SLOT = 'sidebar.footer.action'
const DEFAULTS = { delete: true, batch: true, redMarker: true }

window.__ModuleLoader__.load({
  id: 'better-session-sidebar',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const zh = typeof navigator !== 'undefined' && /^zh/i.test(navigator.language ?? '')
    const text = {
      idle: zh ? '本条会话空闲:没有在跑,也没有未读的完成' : 'This session is idle: nothing is running and no completion is unread',
      delete: zh ? '永久删除会话' : 'Delete session',
      confirm: zh ? '再点一次确认删除' : 'Click again to delete',
      deleted: zh ? '已删除,刷新后从列表消失' : 'Deleted; it leaves the list on the next refresh',
      failed: zh ? '删除失败' : 'Delete failed',
      batch: zh ? '批量' : 'Batch',
      batchTitle: zh ? '按工作区批量处理' : 'Batch by workspace',
      close: zh ? '关闭' : 'Close',
      archive: zh ? '全部归档' : 'Archive all',
      unarchive: zh ? '全部取消归档' : 'Unarchive all',
      remove: zh ? '全部删除' : 'Delete all',
      confirmRemove: zh ? '确认删除全部?' : 'Delete all?',
      sessions: zh ? '条会话' : 'sessions',
      empty: zh ? '没有工作区' : 'No workspaces',
      loading: zh ? '加载中…' : 'Loading…',
      refresh: zh ? '刷新页面' : 'Reload page',
      done: zh ? '完成' : 'Done',
    }

    const ui = {
      overlay: {
        position: 'fixed',
        inset: '0',
        background: 'color-mix(in srgb, CanvasText 45%, transparent)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 2147483000,
      },
      panel: {
        width: 'min(560px, 92vw)',
        maxHeight: '72vh',
        display: 'flex',
        flexDirection: 'column',
        background: 'Canvas',
        color: 'CanvasText',
        border: '1px solid color-mix(in srgb, CanvasText 22%, Canvas)',
        borderRadius: '10px',
        boxShadow: '0 12px 40px color-mix(in srgb, CanvasText 30%, transparent)',
        fontSize: '13px',
      },
      header: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '12px 14px',
        borderBottom: '1px solid color-mix(in srgb, CanvasText 15%, Canvas)',
        fontWeight: 600,
      },
      body: { overflow: 'auto', padding: '6px 0' },
      row: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        padding: '8px 14px',
        borderBottom: '1px solid color-mix(in srgb, CanvasText 8%, Canvas)',
      },
      title: { flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      button: {
        font: 'inherit',
        cursor: 'pointer',
        padding: '3px 8px',
        borderRadius: '6px',
        border: '1px solid color-mix(in srgb, CanvasText 22%, Canvas)',
        background: 'transparent',
        color: 'inherit',
      },
      danger: { borderColor: UNREAD_DOT_COLOR, color: UNREAD_DOT_COLOR },
      footer: {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: '8px',
        padding: '10px 14px',
        borderTop: '1px solid color-mix(in srgb, CanvasText 15%, Canvas)',
      },
    }

    async function post(url, body) {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(payload?.message ?? `HTTP ${response.status}`)
      return payload
    }

    function DeleteSessionEntry({ sessionId, useMenuOpenState }) {
      const [, setMenuOpen] = useMenuOpenState()
      const [state, setState] = React.useState('idle')
      const [message, setMessage] = React.useState('')
      const onClick = async () => {
        if (state === 'done') return
        if (state === 'idle') {
          setState('armed')
          return
        }
        if (state !== 'armed') return
        setMenuOpen(false)
        setState('busy')
        try {
          await post(DELETE_ENDPOINT, { sessionId })
          setState('done')
          setMessage(text.deleted)
        } catch (failure) {
          setState('error')
          setMessage(`${text.failed}: ${failure?.message ?? failure}`)
        }
      }
      const label = message !== ''
        ? message
        : state === 'armed' ? text.confirm : text.delete
      return h('button', {
        type: 'button',
        role: 'menuitem',
        onClick: () => { void onClick() },
        style: {
          ...ui.button,
          border: 'none',
          width: '100%',
          textAlign: 'left',
          color: state === 'armed' || state === 'error' ? UNREAD_DOT_COLOR : undefined,
        },
      }, label)
    }

    function BatchDialog({ onClose }) {
      const [workspaces, setWorkspaces] = React.useState(null)
      const [error, setError] = React.useState('')
      const [busy, setBusy] = React.useState('')
      const [result, setResult] = React.useState('')
      const [armed, setArmed] = React.useState('')

      const load = React.useCallback(async () => {
        try {
          const response = await fetch(WORKSPACES_ENDPOINT)
          const payload = await response.json().catch(() => ({}))
          if (!response.ok) throw new Error(payload?.message ?? `HTTP ${response.status}`)
          setWorkspaces(payload.workspaces ?? [])
        } catch (failure) {
          setError(String(failure?.message ?? failure))
        }
      }, [])

      React.useEffect(() => { void load() }, [load])

      const run = async (workspaceId, action) => {
        if (action === 'delete' && armed !== workspaceId) {
          setArmed(workspaceId)
          return
        }
        setArmed('')
        setBusy(`${workspaceId}:${action}`)
        setResult('')
        try {
          const payload = await post(BATCH_ENDPOINT, { workspaceId, action })
          const failed = payload.failures?.length ?? 0
          setResult(`${action}: ${payload.done}/${payload.total}${failed ? ` (${failed} 失败)` : ''}`)
          await load()
        } catch (failure) {
          setError(String(failure?.message ?? failure))
        } finally {
          setBusy('')
        }
      }

      const rows = workspaces === null
        ? h('div', { style: { padding: '10px 14px' } }, text.loading)
        : workspaces.length === 0
          ? h('div', { style: { padding: '10px 14px' } }, text.empty)
          : workspaces.map(workspace => h('div', { key: workspace.id, style: ui.row },
              h('span', { style: ui.title, title: workspace.path }, workspace.title),
              h('span', { style: { opacity: 0.6 } }, `${workspace.sessionCount} ${text.sessions}`),
              h('button', {
                type: 'button',
                style: ui.button,
                disabled: busy !== '',
                onClick: () => { void run(workspace.id, 'archive') },
              }, text.archive),
              h('button', {
                type: 'button',
                style: ui.button,
                disabled: busy !== '',
                onClick: () => { void run(workspace.id, 'unarchive') },
              }, text.unarchive),
              h('button', {
                type: 'button',
                style: { ...ui.button, ...ui.danger },
                disabled: busy !== '',
                onClick: () => { void run(workspace.id, 'delete') },
              }, armed === workspace.id ? text.confirmRemove : text.remove)))

      const header = h('div', { style: ui.header },
        h('span', null, text.batchTitle),
        h('button', { type: 'button', style: ui.button, onClick: onClose }, text.close))

      const footer = h('div', { style: ui.footer },
        h('span', { style: { opacity: 0.7 } }, result),
        h('div', { style: { display: 'flex', gap: '8px' } },
          h('button', { type: 'button', style: ui.button, onClick: () => window.location.reload() }, text.refresh),
          h('button', { type: 'button', style: ui.button, onClick: onClose }, text.close)))

      const panel = h('div', { style: ui.panel },
        header,
        h('div', { style: ui.body },
          error !== '' ? h('div', { style: { padding: '10px 14px', color: UNREAD_DOT_COLOR } }, error) : null,
          rows),
        footer)

      return h('div', {
        style: ui.overlay,
        role: 'dialog',
        'aria-modal': 'true',
        onClick: (event) => { if (event.target === event.currentTarget) onClose() },
      }, panel)
    }

    function BatchButton() {
      const [open, setOpen] = React.useState(false)
      return h(React.Fragment, null,
        h('button', {
          type: 'button',
          style: { ...ui.button, padding: '2px 8px', fontSize: '12px' },
          onClick: () => setOpen(true),
          title: text.batchTitle,
        }, text.batch),
        open ? h(BatchDialog, { onClose: () => setOpen(false) }) : null)
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const paintMarker = () => ctx.effect(() => {
          const style = document.createElement('style')
          style.id = STYLE_ID
          // Session rows are the only place this override belongs. The Host uses
          // the same data-state dots in file cards, tool calls and panels too.
          const row = ':is([data-row-key^="session:"], [class*="sessionRow"])'
          const redMarker = `:root body ${row} :is([data-state="done"], [data-state="error"], [data-state="idle"])`
          const waitingMarker = `:root body ${row} [data-state="warning"]`
          const markerRules = (selector, color) => [
            `${selector} {`,
            '  display: inline-block !important;',
            '  box-sizing: border-box !important;',
            '  padding: 0 !important;',
            '  border: 0 !important;',
            '  flex: none !important;',
            `  width: ${UNREAD_DOT_PX}px !important;`,
            `  height: ${UNREAD_DOT_PX}px !important;`,
            `  min-width: ${UNREAD_DOT_PX}px !important;`,
            `  min-height: ${UNREAD_DOT_PX}px !important;`,
            `  max-width: ${UNREAD_DOT_PX}px !important;`,
            `  max-height: ${UNREAD_DOT_PX}px !important;`,
            '  border-radius: 999px !important;',
            `  background: ${color} !important;`,
            '  background-image: none !important;',
            '}',
            `${selector}::before,`,
            `${selector}::after {`,
            `  background: ${color} !important;`,
            '  background-image: none !important;',
            '  border-radius: 999px !important;',
            '}',
            `${selector} > * {`,
            `  background: ${color} !important;`,
            '  background-image: none !important;',
            '  border-radius: 999px !important;',
            '}',
          ]
          style.textContent = [
            '/* better-session-sidebar: vivid status discs for a sidebar session row,',
            ' * except the running spinner: red for completed, failed or unread work,',
            ' * yellow while the session waits for an approval, a plan review or an',
            ' * answer. The Host builds these markers from nested elements and',
            ' * pseudo-elements that repeat the state, and paints the circle with a',
            ' * background, so every layer is reset to a plain filled disc. The size',
            ' * is pinned on all sides: an inline span ignores width and height, and',
            ' * a flex parent would stretch a bare box into a pill. */',
            ...markerRules(redMarker, UNREAD_DOT_COLOR),
            ...markerRules(waitingMarker, WAITING_DOT_COLOR),
          ].join('\n')
          document.head.appendChild(style)
          return () => style.remove()
        })

        const mount = (features) => {
          if (features.delete) {
            ctx.slots.inject('sidebar.workspaces.session.menu.item', () => ctx.slots.register({
              name: 'sidebar.workspaces.session.menu.item',
              id: 'better-session-sidebar-delete',
              order: 100,
            }, DeleteSessionEntry))
          }
          if (features.batch) {
            try {
              ctx.slots.inject(FOOTER_SLOT, () => ctx.slots.register({
                name: FOOTER_SLOT,
                id: 'better-session-sidebar-batch',
                order: 50,
              }, BatchButton))
            } catch {
              /* the footer slot is optional; the row menu still works without it */
            }
          }
          if (features.redMarker) paintMarker()
        }

        // The Host decides which features this profile exposes; on any failure
        // fall back to the full set rather than half a plugin.
        fetch(CONFIG_ENDPOINT)
          .then(response => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
          .then(payload => mount({ ...DEFAULTS, ...(payload?.features ?? {}) }))
          .catch(() => mount(DEFAULTS))
      },
    }
  },
})
