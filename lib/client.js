window.__ModuleLoader__.load({ id: "dsh-subfolders", factory: (require) => {
var module = { exports: {} }; var exports = module.exports;
const PLUGIN_ID = 'dsh-subfolders'
const STORAGE_KEY = 'dsh-subfolders:view:v1'
const SORT_MODES = Object.freeze(['recent', 'name', 'manual'])
const ARCHIVE_FILTERS = Object.freeze(['default', 'show', 'only'])
const FOLDER_COLORS = Object.freeze([
  { id: 'blue', label: 'Blue', hex: '#4d88ff' },
  { id: 'green', label: 'Green', hex: '#22c55e' },
  { id: 'amber', label: 'Amber', hex: '#f59e0b' },
  { id: 'rose', label: 'Rose', hex: '#f43f5e' },
  { id: 'violet', label: 'Violet', hex: '#a855f7' },
  { id: 'cyan', label: 'Cyan', hex: '#06b6d4' },
])
const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  defaultSort: 'recent',
  foldersFirst: true,
})

const unwrap = (v) => (v && typeof v === 'object' && typeof v.get === 'function' ? v.get() : v)

function folderColorHex(id) {
  const hit = FOLDER_COLORS.find((c) => c.id === id)
  return hit ? hit.hex : ''
}

function normalizeConfig(raw) {
  const u = unwrap(raw)
  const s = u && typeof u === 'object' ? u : {}
  const bool = (k) => { const v = unwrap(s[k]); return typeof v === 'boolean' ? v : DEFAULT_CONFIG[k] }
  const sort = unwrap(s.defaultSort)
  return {
    enabled: bool('enabled'),
    defaultSort: SORT_MODES.includes(sort) ? sort : DEFAULT_CONFIG.defaultSort,
    foldersFirst: bool('foldersFirst'),
  }
}

function normalizeFolderPath(p) {
  if (typeof p !== 'string' || !p.trim()) return ''
  let s = p.trim()
  const isUnc = s.startsWith('\\\\') || s.startsWith('//')
  const isWin = !isUnc && /^[A-Za-z]:/.test(s)
  if (isWin) s = s[0].toUpperCase() + s.slice(1)
  s = s.replace(/[\\/]+/g, '/')
  if (isUnc && !s.startsWith('//')) s = '//' + s.replace(/^\/+/, '')
  if (s.length > 1 && s.endsWith('/') && !(isWin && s.length === 3) && !(isUnc && s.length === 2)) s = s.slice(0, -1)
  return s
}

function validateSubfolderName(name) {
  if (typeof name !== 'string') return { ok: false, error: 'Name must be a string' }
  const t = name.trim()
  if (!t) return { ok: false, error: 'Name must not be empty' }
  if (t === '.' || t === '..') return { ok: false, error: 'Name must not be . or ..' }
  if (t.length > 120) return { ok: false, error: 'Name exceeds 120 characters' }
  if (/[/\\:\x00]/.test(t)) return { ok: false, error: 'Name contains forbidden characters' }
  if (/[\x01-\x1f]/.test(t)) return { ok: false, error: 'Name contains control characters' }
  return { ok: true, name: t }
}

function joinSubfolderPath(parentPath, name) {
  const parent = normalizeFolderPath(parentPath)
  const v = validateSubfolderName(name)
  if (!v.ok) return ''
  if (!parent) return v.name
  return parent.endsWith('/') ? parent + v.name : `${parent}/${v.name}`
}

function baseNameOf(p) {
  if (typeof p !== 'string' || !p) return ''
  const parts = p.split(/[\\/]+/).filter(Boolean)
  return parts.length ? parts[parts.length - 1] : ''
}

function owningParentFolder(path, parentPaths) {
  const norm = normalizeFolderPath(path)
  if (!norm || !Array.isArray(parentPaths)) return undefined
  let best
  let bestLen = -1
  for (const pp of parentPaths) {
    const n = normalizeFolderPath(pp)
    if (!n || n === norm) continue
    const prefix = n.endsWith('/') ? n : `${n}/`
    if (norm.startsWith(prefix) && n.length > bestLen) {
      best = pp
      bestLen = n.length
    }
  }
  return best
}

function readStatus(map, id) {
  if (!map || !id) return {}
  return (map instanceof Map ? map.get(id) : map[id]) || {}
}

const wsIdOf = (ws) => ws?.workspaceId || ws?.id || ''

function buildSubfolderTree(input = {}) {
  const workspaces = Array.isArray(input.workspaces) ? input.workspaces : []
  const rawSessions = Array.isArray(input.sessions) ? input.sessions : Object.values(input.sessionsById || {})
  const statusMap = input.sessionStatus || null
  const pinnedList = Array.isArray(input.pinnedSessionIds) ? input.pinnedSessionIds : []
  const pinIndex = new Map(pinnedList.map((id, i) => [id, i]))
  const archivedSet = new Set(Array.isArray(input.archivedSessionIds) ? input.archivedSessionIds : [])
  const pinnedFolders = new Map((Array.isArray(input.pinnedFolderPaths) ? input.pinnedFolderPaths : []).map((p, i) => [normalizeFolderPath(p), i]))
  const sortMode = SORT_MODES.includes(input.sortMode) ? input.sortMode : 'recent'
  const archiveFilter = ARCHIVE_FILTERS.includes(input.archiveFilter) ? input.archiveFilter : 'default'
  const query = typeof input.searchQuery === 'string' ? input.searchQuery.trim().toLowerCase() : ''
  const hostHits = new Set(Array.isArray(input.hostSearchIds) ? input.hostSearchIds : [])

  const wsById = new Map()
  const wsByPath = new Map()
  const sessionToWs = new Map()
  for (const ws of workspaces) {
    const id = wsIdOf(ws)
    if (!id) continue
    wsById.set(id, ws)
    const np = normalizeFolderPath(ws.path || '')
    if (np) wsByPath.set(np, ws)
    for (const sid of (Array.isArray(ws.sessionIds) ? ws.sessionIds : [])) sessionToWs.set(sid, id)
  }

  const visibleSessions = rawSessions.filter((s) => {
    if (!s || typeof s !== 'object' || !s.id || s.origin === 'subagent') return false
    if (s.blank && !((s.retainedBy?.mainView ?? 0) > 0)) return false
    const arch = archivedSet.has(s.id)
    return archiveFilter === 'only' ? arch : archiveFilter === 'default' ? !arch : true
  })

  if (query) {
    const results = []
    for (const s of visibleSessions) {
      if (results.length >= 40) break
      const wid = sessionToWs.get(s.id) || null
      const ws = wid ? wsById.get(wid) : null
      const hit = hostHits.has(s.id)
        || (s.title || '').toLowerCase().includes(query)
        || s.id.toLowerCase().includes(query)
        || (ws?.title || '').toLowerCase().includes(query)
        || (ws?.path || '').toLowerCase().includes(query)
      if (!hit) continue
      results.push({
        session: s,
        workspaceId: wid,
        workspaceTitle: ws?.title || wid || '',
        path: ws?.path || '',
        archived: archivedSet.has(s.id),
        pinned: pinIndex.has(s.id),
        status: readStatus(statusMap, s.id),
      })
    }
    return { mode: 'search', results }
  }

  const nodeMap = new Map()
  for (const [id, ws] of wsById) {
    nodeMap.set(id, {
      workspaceId: id,
      path: ws.path || '',
      title: ws.title || baseNameOf(ws.path) || id,
      sessions: [],
      children: [],
      totalSessionCount: 0,
      latestUpdatedAt: 0,
      hasRunning: false,
      hasPending: false,
      hasUnread: false,
    })
  }

  const ungroupedSessions = []
  for (const s of visibleSessions) {
    const wid = sessionToWs.get(s.id)
    const node = wid ? nodeMap.get(wid) : null
    if (!node) { ungroupedSessions.push(s); continue }
    node.sessions.push({
      session: s,
      archived: archivedSet.has(s.id),
      pinned: pinIndex.has(s.id),
      pinOrder: pinIndex.has(s.id) ? pinIndex.get(s.id) : Infinity,
      activeBlank: Boolean(s.blank && (s.retainedBy?.mainView ?? 0) > 0),
      status: readStatus(statusMap, s.id),
    })
  }

  const parentPaths = [...wsByPath.keys()]
  const roots = []
  for (const [id, ws] of wsById) {
    const node = nodeMap.get(id)
    const parentPath = owningParentFolder(ws.path || '', parentPaths)
    const parentWs = parentPath ? wsByPath.get(normalizeFolderPath(parentPath)) : null
    const parentNode = parentWs ? nodeMap.get(wsIdOf(parentWs)) : null
    if (parentNode && parentNode !== node) parentNode.children.push(node)
    else roots.push(node)
  }

  const sortFolders = (list) => {
    const pinRank = (n) => {
      const idx = pinnedFolders.get(normalizeFolderPath(n.path || ''))
      return idx === undefined ? Infinity : idx
    }
    if (sortMode === 'manual') {
      if (!pinnedFolders.size) return list
      return [...list].sort((a, b) => pinRank(a) - pinRank(b))
    }
    return [...list].sort((a, b) => {
      const pa = pinRank(a)
      const pb = pinRank(b)
      if (pa !== pb) return pa - pb
      if (sortMode === 'name') return a.title.localeCompare(b.title)
      if (a.hasPending !== b.hasPending) return a.hasPending ? -1 : 1
      if (a.hasRunning !== b.hasRunning) return a.hasRunning ? -1 : 1
      if (a.latestUpdatedAt !== b.latestUpdatedAt) return b.latestUpdatedAt - a.latestUpdatedAt
      return a.title.localeCompare(b.title)
    })
  }

  const finalize = (node) => {
    node.sessions.sort((a, b) => {
      if (a.activeBlank !== b.activeBlank) return a.activeBlank ? -1 : 1
      const ap = a.pinned && !a.archived
      const bp = b.pinned && !b.archived
      if (ap !== bp) return ap ? -1 : 1
      if (ap && bp && a.pinOrder !== b.pinOrder) return a.pinOrder - b.pinOrder
      if (sortMode === 'name') return (a.session.title || '').localeCompare(b.session.title || '')
      return (b.session.updatedAt || 0) - (a.session.updatedAt || 0)
    })
    node.children = sortFolders(node.children.map(finalize).filter((c) => archiveFilter !== 'only' || c.totalSessionCount > 0))
    let total = node.sessions.length
    let latest = 0
    let run = false
    let pend = false
    let unread = false
    for (const e of node.sessions) {
      if ((e.session.updatedAt || 0) > latest) latest = e.session.updatedAt
      if (e.status.running) run = true
      if (e.status.pendingInteraction) pend = true
      if (e.status.completionUnread) unread = true
    }
    for (const c of node.children) {
      total += c.totalSessionCount
      if (c.latestUpdatedAt > latest) latest = c.latestUpdatedAt
      if (c.hasRunning) run = true
      if (c.hasPending) pend = true
      if (c.hasUnread) unread = true
    }
    node.totalSessionCount = total
    node.latestUpdatedAt = latest
    node.hasRunning = run
    node.hasPending = pend
    node.hasUnread = unread
    return node
  }

  return {
    mode: 'tree',
    roots: sortFolders(roots.map(finalize).filter((r) => archiveFilter !== 'only' || r.totalSessionCount > 0)),
    ungroupedSessions,
  }
}

const name = PLUGIN_ID

const STYLE_ID = 'dsh-subfolders-style'
const INITIAL_LIMIT = 8
const MORE_STEP = 10
const SORT_LABELS = { recent: 'Recent', name: 'Name (A-Z)', manual: 'Manual' }
const ARCHIVE_LABELS = { default: 'Active only', show: 'Show archived', only: 'Archived only' }

const CSS = `
[data-plugin-detail="${PLUGIN_ID}"] :not([data-plugin-config]):has(+ [data-plugin-config]) { display: none; }
.dsh-sf { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; user-select: none; }
.dsh-sf-rail { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 6px 0; }
.dsh-sf-rail-btn { display: flex; align-items: center; justify-content: center; width: 36px; height: 36px; padding: 0; border: none; border-radius: var(--dsw-radius-md, 8px); background: transparent; color: var(--dsw-alias-label-primary); cursor: pointer; }
@media (hover: hover) { .dsh-sf-rail-btn:hover { background: var(--dsw-alias-interactive-bg-hover); } }
.dsh-sf-head { display: flex; align-items: center; gap: 2px; height: 36px; padding-inline: calc(var(--dsh-sidebar-row-padding, 12px) + var(--dsh-sidebar-paint-inset, 8px)); flex: none; box-sizing: border-box; }
.dsh-sf-head-title { flex: 1 1 auto; min-width: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-sf-head-btn { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 28px; height: 28px; padding: 0; border: none; border-radius: var(--dsw-radius-sm, 6px); background: transparent; color: var(--dsw-alias-label-tertiary); cursor: pointer; }
@media (hover: hover) { .dsh-sf-head-btn:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); } }
.dsh-sf-btn { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 24px; height: 24px; padding: 0; border: none; border-radius: var(--dsw-radius-xs, 4px); background: transparent; color: var(--dsw-alias-label-tertiary); cursor: pointer; }
@media (hover: hover) { .dsh-sf-btn:hover { color: var(--dsw-alias-label-primary); } }
.dsh-sf-search { display: flex; padding: 0 calc(var(--dsh-sidebar-row-padding, 12px) + var(--dsh-sidebar-paint-inset, 8px)) 6px; flex: none; }
.dsh-sf-field { display: flex; align-items: center; gap: 2px; flex: 1 1 auto; min-width: 0; height: 30px; padding: 0 3px 0 8px; border: 1px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md, 8px); box-sizing: border-box; transition: border-color 0.14s ease; }
.dsh-sf-field:focus-within { border-color: var(--dsw-alias-state-business-primary); }
.dsh-sf-input { flex: 1 1 auto; min-width: 0; height: 100%; padding: 0; border: none; background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; outline: none; box-sizing: border-box; }
.dsh-sf-field .dsh-sf-btn { border-radius: var(--dsw-radius-sm, 6px); }
@media (hover: hover) { .dsh-sf-field .dsh-sf-btn:hover { background: var(--dsw-alias-interactive-bg-hover); } }
.dsh-sf-list { display: flex; flex-direction: column; flex: 1 1 auto; min-height: 0; overflow-y: auto; padding-bottom: 16px; gap: 2px; }
.dsh-sf-row { display: flex; align-items: center; gap: var(--dsh-sidebar-label-gap, 8px); height: 32px; padding-right: var(--dsh-sidebar-row-padding, 12px); border-radius: var(--dsw-radius-md, 8px); border-inline: var(--dsh-sidebar-paint-inset, 8px) solid transparent; background-clip: padding-box; cursor: pointer; box-sizing: border-box; }
@media (hover: hover) { .dsh-sf-row:hover { background-color: var(--dsw-alias-interactive-bg-hover); } .dsh-sf-row:hover .dsh-sf-actions { display: inline-flex; } .dsh-sf-row:hover .dsh-sf-meta { display: none; } .dsh-sf-row.is-dir:hover .dsh-sf-folder { display: none; } .dsh-sf-row.is-dir:hover .dsh-sf-chev { display: inline-flex; } }
.dsh-sf-row.is-active { background-color: var(--dsw-alias-interactive-bg-hover); }
.dsh-sf-row.is-archived .dsh-sf-title { color: var(--dsw-alias-label-caption); }
.dsh-sf-row:focus-within .dsh-sf-actions { display: inline-flex; }
.dsh-sf-lead { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; color: var(--dsw-alias-label-tertiary); }
.dsh-sf-chev { display: none; align-items: center; justify-content: center; width: 16px; height: 16px; color: var(--dsw-alias-label-caption); transition: transform 0.14s ease; }
.dsh-sf-chev.is-open { transform: rotate(90deg); }
.dsh-sf-folder { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; }
.dsh-sf-title { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; line-height: 20px; color: var(--dsw-alias-label-primary); }
.dsh-sf-meta { flex: none; font-size: 10px; line-height: 16px; color: var(--dsw-alias-label-tertiary); }
.dsh-sf-dot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-state-business-primary); }
.dsh-sf-dot.is-running { animation: dsh-sf-pulse 1.4s ease-in-out infinite; }
.dsh-sf-dot.is-pending { background: #f59e0b; }
.dsh-sf-cdot { flex: none; display: inline-block; width: 6px; height: 6px; border-radius: 50%; }
.dsh-sf-cdot-empty { flex: none; display: inline-block; width: 6px; height: 6px; border-radius: 50%; border: 1px solid var(--dsw-alias-label-caption); box-sizing: border-box; }
@keyframes dsh-sf-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
.dsh-sf-actions { display: none; align-items: center; gap: 2px; flex: none; }
.dsh-sf-inline { display: flex; flex-direction: column; gap: 4px; padding-right: calc(var(--dsh-sidebar-row-padding, 12px) + var(--dsh-sidebar-paint-inset, 8px)); margin: 2px 0; }
.dsh-sf-err { font-size: 11px; color: var(--dsw-alias-state-error-primary); }
.dsh-sf-more { height: 28px; padding-right: var(--dsh-sidebar-row-padding, 12px); border: none; background: transparent; color: var(--dsw-alias-label-tertiary); font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
@media (hover: hover) { .dsh-sf-more:hover { color: var(--dsw-alias-label-primary); } }
.dsh-sf-empty { padding: 16px calc(var(--dsh-sidebar-row-padding, 12px) + var(--dsh-sidebar-paint-inset, 8px)); font-size: 12px; color: var(--dsw-alias-label-tertiary); }
.dsh-sf-cfg-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 14px 0; border-bottom: 0.5px solid var(--dsw-alias-border-l3); }
.dsh-sf-cfg-row:last-child { border-bottom: none; }
.dsh-sf-cfg-title { font-size: 14px; line-height: 20px; font-weight: 500; color: var(--dsw-alias-label-primary); }
.dsh-sf-cfg-desc { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.dsh-sf-modal-input { width: 100%; height: 36px; padding: 0 12px; border: 1px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-lg, 10px); background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 14px; outline: none; box-sizing: border-box; }
.dsh-sf-modal-input:focus { border-color: var(--dsw-alias-state-business-primary); }
.dsh-sf-danger { color: var(--dsw-alias-state-error-primary) !important; }
.dsh-sf-pill { display: inline-flex; align-items: center; height: 32px; padding: 0 12px; border: none; border-radius: var(--dsw-radius-md, 8px); background: var(--dsw-alias-bg-module-platform); color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; cursor: pointer; }
`.trim()

const loadMod = (req, id) => { try { const m = typeof req === 'function' ? req(id) : null; return m?.default || m || null } catch { return null } }
const anchorOf = (e) => { const r = e.currentTarget.getBoundingClientRect(); return { x: r.left, y: r.bottom + 4 } }
const relTime = (ts) => {
  const n = typeof ts === 'number' ? ts : Date.parse(String(ts || ''))
  if (!Number.isFinite(n) || n <= 0) return ''
  const d = Math.max(0, Date.now() - n)
  return d < 60000 ? 'now' : d < 3600000 ? `${Math.floor(d / 60000)}m` : d < 86400000 ? `${Math.floor(d / 3600000)}h` : `${Math.floor(d / 86400000)}d`
}

function readLocalView(defaults) {
  try {
    const p = JSON.parse(localStorage.getItem(STORAGE_KEY) || '')
    return {
      sortMode: SORT_MODES.includes(p.sortMode) ? p.sortMode : defaults.sortMode,
      archiveFilter: ARCHIVE_FILTERS.includes(p.archiveFilter) ? p.archiveFilter : defaults.archiveFilter,
      foldersFirst: typeof p.foldersFirst === 'boolean' ? p.foldersFirst : defaults.foldersFirst,
      expanded: p.expanded && typeof p.expanded === 'object' ? p.expanded : {},
      colors: p.colors && typeof p.colors === 'object' ? p.colors : {},
      pinnedFolders: Array.isArray(p.pinnedFolders) ? p.pinnedFolders.filter((x) => typeof x === 'string') : [],
    }
  } catch { return defaults }
}

function apply(ctx, _initialConfig, runtimeRequire) {
  const req = runtimeRequire || (typeof require === 'function' ? require : null)
  const React = loadMod(req, 'react')
  const ui = loadMod(req, '@deepseek-ai/dsh-client-ui-primitives')
  if (!React?.createElement || typeof ctx.inject !== 'function') return
  const h = React.createElement

  const sprite = (id, size = 16) => h('svg', { width: size, height: size, 'data-icon': id, 'aria-hidden': 'true' }, h('use', { href: `#${id}` }))
  const dotsSvg = (size = 14) => h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'currentColor', 'aria-hidden': 'true' },
    h('circle', { cx: 3.5, cy: 8, r: 1.2 }), h('circle', { cx: 8, cy: 8, r: 1.2 }), h('circle', { cx: 12.5, cy: 8, r: 1.2 }))
  const closeSvg = (size = 13) => h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', 'aria-hidden': 'true' },
    h('path', { d: 'M4.5 4.5l7 7M11.5 4.5l-7 7' }))
  const checkSvg = (size = 13) => h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
    h('path', { d: 'M3.5 8.5l3 3 6-6.5' }))
  const backSvg = (size = 14) => h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
    h('path', { d: 'M9.5 3.5L5 8l4.5 4.5' }))
  const iconBtn = (title, iconNode, onClick, cls = 'dsh-sf-btn') => h('button', { type: 'button', className: cls, title, 'aria-label': title, onClick }, iconNode)

  ctx.effect(() => {
    if (typeof document === 'undefined' || !document.head) return undefined
    let tag = document.getElementById(STYLE_ID)
    if (!tag) { tag = document.createElement('style'); tag.id = STYLE_ID; tag.setAttribute('data-plugin', PLUGIN_ID); document.head.appendChild(tag) }
    tag.textContent = CSS
    return () => { document.getElementById(STYLE_ID)?.remove() }
  })

  ctx.inject(['slots', 'configForms', 'workspaces', 'uiWorkspace', 'sessions', 'remote'], (scope) => {
    const { slots, configForms, workspaces, uiWorkspace, sessions, remote } = scope
    const form = configForms?.get?.(PLUGIN_ID)
    if (!slots?.inject || !form) return
    const readForm = () => { const s = form.getSnapshot?.(); return { config: normalizeConfig(s?.value), writable: s?.writable !== false } }

    function usePluginForm() {
      const [state, setState] = React.useState(readForm)
      const pending = React.useRef(0)
      React.useEffect(() => {
        const sync = () => { if (pending.current === 0) setState(readForm()) }
        const unsub = form.subscribe?.(sync)
        sync()
        return () => { typeof unsub === 'function' ? unsub() : unsub?.unsubscribe?.() }
      }, [])
      const setField = React.useCallback(async (key, value) => {
        pending.current += 1
        setState((prev) => ({ ...prev, config: { ...prev.config, [key]: value } }))
        try { await form.set?.({ ...readForm().config, [key]: value }) }
        finally { pending.current = Math.max(0, pending.current - 1); setState(readForm()) }
      }, [])
      return [state, setField]
    }

    function SubfolderBrowser(props) {
      const [{ config }] = usePluginForm()
      const [view, setView] = React.useState(() => readLocalView({
        sortMode: config.defaultSort, archiveFilter: 'default', foldersFirst: config.foldersFirst, expanded: {}, colors: {}, pinnedFolders: [],
      }))
      const [searchOpen, setSearchOpen] = React.useState(false)
      const [searchQuery, setSearchQuery] = React.useState('')
      const [hostSearchIds, setHostSearchIds] = React.useState([])
      const [inlineCreate, setInlineCreate] = React.useState(null)
      const [renameModal, setRenameModal] = React.useState(null)
      const [removeModal, setRemoveModal] = React.useState(null)
      const [limits, setLimits] = React.useState({})
      const [menu, setMenu] = React.useState(null)
      const searchRef = React.useRef(null)

      const wsSnap = props.useWorkspaces ? props.useWorkspaces((s) => s) : { items: [], pinnedSessionIds: [], archivedSessionIds: [] }
      const sessSnap = props.useSessions ? props.useSessions((s) => s) : { byId: {} }
      const statusMap = props.useSessionStatus ? props.useSessionStatus((s) => s) : new Map()
      const activeId = props.usePanelInfo ? props.usePanelInfo((p) => p?.activePanelId || null) : null
      const scroller = props.useSectionScroller ? props.useSectionScroller() : null
      const getTriggerProps = props.useContextMenu ? props.useContextMenu()?.getTriggerProps : null
      const wsItems = Array.isArray(wsSnap?.items) ? wsSnap.items : []

      const updateView = React.useCallback((patch) => {
        setView((prev) => {
          const next = typeof patch === 'function' ? patch(prev) : { ...prev, ...patch }
          try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)) } catch { /* ignore */ }
          return next
        })
      }, [])

      React.useEffect(() => {
        const q = searchQuery.trim()
        if (!q || !sessions?.search) { setHostSearchIds([]); return undefined }
        const ctrl = new AbortController()
        const t = setTimeout(async () => {
          try {
            const res = await sessions.search(q, ctrl.signal)
            const list = Array.isArray(res) ? res : (Array.isArray(res?.items) ? res.items : [])
            if (!ctrl.signal.aborted) setHostSearchIds(list.map((x) => x.sessionId || x.id).filter(Boolean))
          } catch { if (!ctrl.signal.aborted) setHostSearchIds([]) }
        }, 250)
        return () => { clearTimeout(t); ctrl.abort() }
      }, [searchQuery])

      const tree = React.useMemo(() => buildSubfolderTree({
        workspaces: wsItems, sessionsById: sessSnap?.byId || {}, sessionStatus: statusMap,
        pinnedSessionIds: wsSnap?.pinnedSessionIds || [], archivedSessionIds: wsSnap?.archivedSessionIds || [],
        pinnedFolderPaths: view.pinnedFolders || [],
        sortMode: view.sortMode, archiveFilter: view.archiveFilter, searchQuery, hostSearchIds,
      }), [wsItems, sessSnap?.byId, statusMap, wsSnap?.pinnedSessionIds, wsSnap?.archivedSessionIds, view.pinnedFolders, view.sortMode, view.archiveFilter, searchQuery, hostSearchIds])

      const addWorkspace = async () => {
        try {
          const p = await uiWorkspace?.pickDirectory?.()
          if (p) await workspaces?.create?.({ path: p })
        } catch { /* cancel */ }
      }

      const submitCreate = async () => {
        if (!inlineCreate) return
        const check = validateSubfolderName(inlineCreate.value)
        if (!check.ok) { setInlineCreate((p) => p ? { ...p, error: check.error } : null); return }
        try {
          const resp = await fetch('/api/dsh-subfolders/create', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ parentWorkspaceId: inlineCreate.parentWorkspaceId, name: check.name }),
          })
          const data = await resp.json().catch(() => ({}))
          if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`)
          const createdPath = data.path || joinSubfolderPath(inlineCreate.parentPath, check.name)
          updateView((p) => ({ ...p, expanded: { ...p.expanded, [inlineCreate.parentNorm]: true, [normalizeFolderPath(createdPath)]: true } }))
          setInlineCreate(null)
          if (data.workspaceId) uiWorkspace?.startSession?.(data.workspaceId)
        } catch (err) {
          setInlineCreate((p) => p ? { ...p, error: String(err?.message || err || 'Failed to add subfolder') } : null)
        }
      }

      const submitRename = async () => {
        if (!renameModal || renameModal.busy) return
        const next = renameModal.value.trim()
        if (!next) return
        setRenameModal((r) => r ? { ...r, busy: true, error: '' } : null)
        try {
          await workspaces?.rename?.(renameModal.id, next)
          setRenameModal(null)
        } catch (err) {
          setRenameModal((r) => r ? { ...r, busy: false, error: String(err?.message || err || 'Rename failed') } : null)
        }
      }

      const togglePinFolder = (normPath) => {
        updateView((p) => {
          const list = Array.isArray(p.pinnedFolders) ? p.pinnedFolders : []
          const next = list.includes(normPath) ? list.filter((x) => x !== normPath) : [normPath, ...list]
          return { ...p, pinnedFolders: next }
        })
      }

      const openInExplorer = (folderPath) => {
        void remote?.session?.openWorkspacePath?.({ path: folderPath })
      }

      const submitRemove = async () => {
        if (!removeModal || removeModal.busy) return
        setRemoveModal((r) => r ? { ...r, busy: true, error: '' } : null)
        try {
          await workspaces?.delete?.(removeModal.id)
          setRemoveModal(null)
        } catch (err) {
          setRemoveModal((r) => r ? { ...r, busy: false, error: String(err?.message || err || 'Remove failed') } : null)
        }
      }

      const setFolderColor = (normPath, colorId) => {
        updateView((p) => {
          const colors = { ...(p.colors || {}) }
          if (colorId) colors[normPath] = colorId
          else delete colors[normPath]
          return { ...p, colors }
        })
      }

      const renderInlineCreate = (key, depth) => h('div', {
        key, className: 'dsh-sf-inline', style: { paddingLeft: `calc(var(--dsh-sidebar-row-padding, 12px) + var(--dsh-sidebar-paint-inset, 8px) + ${depth * 12}px)` },
      },
        h('div', { className: 'dsh-sf-field' },
          h('input', {
            className: 'dsh-sf-input', autoFocus: true, placeholder: 'Subfolder name...', value: inlineCreate.value,
            onChange: (e) => setInlineCreate((c) => c ? { ...c, value: e.target.value, error: '' } : null),
            onBlur: () => setInlineCreate(null),
            onKeyDown: (e) => { if (e.key === 'Enter') void submitCreate(); if (e.key === 'Escape') setInlineCreate(null) },
          }),
          h('button', { type: 'button', className: 'dsh-sf-btn', title: 'Confirm', 'aria-label': 'Confirm', onMouseDown: (e) => { e.preventDefault(); void submitCreate() } }, checkSvg(13)),
          h('button', { type: 'button', className: 'dsh-sf-btn', title: 'Cancel', 'aria-label': 'Cancel', onMouseDown: (e) => { e.preventDefault(); setInlineCreate(null) } }, closeSvg(13)),
        ),
        inlineCreate.error ? h('div', { className: 'dsh-sf-err' }, inlineCreate.error) : null,
      )

      const renderSession = (entry, depth) => {
        const s = entry.session
        const title = s.title || 'New chat'
        const dot = entry.status?.pendingInteraction ? 'is-pending' : entry.status?.running ? 'is-running' : entry.status?.completionUnread ? 'is-unread' : ''
        const togglePin = () => entry.pinned ? uiWorkspace?.unpinSession?.(s.id) : uiWorkspace?.pinSession?.(s.id)
        const toggleArch = () => entry.archived ? uiWorkspace?.unarchiveSession?.(s.id) : uiWorkspace?.archiveSession?.(s.id)
        const target = s.blank ? undefined : { kind: 'session', value: { sessionId: s.id, displayTitle: title } }
        const triggerProps = getTriggerProps ? getTriggerProps(target) : {}
        return h('div', {
          key: s.id,
          className: `dsh-sf-row${activeId === s.id ? ' is-active' : ''}${entry.archived ? ' is-archived' : ''}`,
          style: { paddingLeft: `calc(var(--dsh-sidebar-row-padding, 12px) + ${depth * 12}px)` },
          onClick: () => { if (!entry.archived) uiWorkspace?.openSession?.(s.id) },
          ...triggerProps,
        },
          h('span', { className: 'dsh-sf-lead' }, dot ? h('span', { className: `dsh-sf-dot ${dot}` }) : (entry.pinned ? sprite('dsw-icon-pin-fill-regular', 13) : null)),
          h('span', { className: 'dsh-sf-title' }, title),
          h('span', { className: 'dsh-sf-meta' }, relTime(s.updatedAt)),
          h('span', { className: 'dsh-sf-actions', onClick: (e) => e.stopPropagation() },
            !entry.archived ? iconBtn(entry.pinned ? 'Unpin' : 'Pin', sprite('dsw-icon-pin-fill-regular', 14), togglePin) : null,
            iconBtn(entry.archived ? 'Unarchive' : 'Archive', sprite(entry.archived ? 'dsw-icon-unarchive-outline-regular' : 'dsw-icon-archive-outline-regular', 14), toggleArch),
            target && props.renderFactorySlot
              ? props.renderFactorySlot('contextMenu.button', { target, label: 'More', className: 'dsh-sf-btn' })
              : null,
          ),
        )
      }

      const colorDot = (hex) => hex
        ? h('span', { className: 'dsh-sf-cdot', style: { background: hex }, 'aria-hidden': 'true' })
        : h('span', { className: 'dsh-sf-cdot-empty', 'aria-hidden': 'true' })

      const openFolderMenu = (node, norm, isRoot, point, openNewSub) => {
        const colorHex = folderColorHex(view.colors?.[norm])
        const isPinned = (view.pinnedFolders || []).includes(norm)
        setMenu({
          point,
          items: [
            { id: 'chat', label: 'New chat' },
            ...(isRoot ? [{ id: 'sub', label: 'Add subfolder' }] : []),
            { id: 'pin', label: isPinned ? 'Unpin folder' : 'Pin folder' },
            { id: 'color-menu', label: 'Color', icon: colorDot(colorHex) },
            { id: 'open', label: 'Open in file manager' },
            { type: 'separator', id: 's1' },
            { id: 'rename', label: 'Rename' },
            { id: 'remove', label: 'Remove from sidebar', danger: true },
          ],
          onSelect: (id) => {
            if (id === 'chat') uiWorkspace?.startSession?.(node.workspaceId)
            else if (id === 'sub') openNewSub()
            else if (id === 'pin') togglePinFolder(norm)
            else if (id === 'color-menu') setTimeout(() => openColorPicker(node, norm, isRoot, point, openNewSub), 0)
            else if (id === 'open') openInExplorer(node.path)
            else if (id === 'rename') setRenameModal({ id: node.workspaceId, value: node.title, busy: false, error: '' })
            else if (id === 'remove') setRemoveModal({ id: node.workspaceId, title: node.title || baseNameOf(node.path), busy: false, error: '' })
          },
        })
      }

      const openColorPicker = (node, norm, isRoot, point, openNewSub) => {
        const current = view.colors?.[norm] || ''
        setMenu({
          point,
          selectedIds: [current ? `color:${current}` : 'color:'],
          items: [
            { id: 'back', label: 'Back', icon: backSvg(14) },
            { type: 'separator', id: 's-back' },
            { id: 'color:', label: 'None', icon: colorDot('') },
            ...FOLDER_COLORS.map((c) => ({ id: `color:${c.id}`, label: c.label, icon: colorDot(c.hex) })),
          ],
          onSelect: (id) => {
            if (id === 'back') setTimeout(() => openFolderMenu(node, norm, isRoot, point, openNewSub), 0)
            else if (id.startsWith('color:')) setFolderColor(norm, id.slice(6))
          },
        })
      }

      const renderNode = (node, depth) => {
        const norm = normalizeFolderPath(node.path || '')
        const isRoot = depth === 0
        const isOpen = view.expanded[norm] !== false && (isRoot || Boolean(view.expanded[norm]))
        const colorHex = folderColorHex(view.colors?.[norm])
        const collapsedDot = !isOpen ? (node.hasPending ? 'is-pending' : node.hasRunning ? 'is-running' : node.hasUnread ? 'is-unread' : '') : ''
        const rows = []
        const openNewSub = () => { updateView((p) => ({ ...p, expanded: { ...p.expanded, [norm]: true } })); setInlineCreate({ parentWorkspaceId: node.workspaceId, parentPath: node.path, parentNorm: norm, value: '', error: '' }) }

        const isPinned = (view.pinnedFolders || []).includes(norm)
        rows.push(h('div', {
          key: `dir:${norm}`,
          className: 'dsh-sf-row is-dir',
          style: { paddingLeft: `calc(var(--dsh-sidebar-row-padding, 12px) + ${depth * 12}px)` },
          title: node.path,
          onClick: () => updateView((p) => ({ ...p, expanded: { ...p.expanded, [norm]: !isOpen } })),
          onContextMenu: (e) => { e.preventDefault(); e.stopPropagation(); openFolderMenu(node, norm, isRoot, { x: e.clientX, y: e.clientY }, openNewSub) },
        },
          h('span', { className: 'dsh-sf-lead' },
            h('span', { className: 'dsh-sf-folder', style: colorHex ? { color: colorHex } : undefined }, sprite(isOpen ? 'dsw-icon-folder-open-regular' : 'dsw-icon-folder-close-regular', 16)),
            h('span', { className: `dsh-sf-chev${isOpen ? ' is-open' : ''}` }, sprite('dsw-icon-triangle-right-fill-regular', 12)),
          ),
          h('span', { className: 'dsh-sf-title' }, node.title || baseNameOf(node.path)),
          isPinned ? h('span', { className: 'dsh-sf-meta' }, sprite('dsw-icon-pin-fill-regular', 11)) : null,
          collapsedDot ? h('span', { className: `dsh-sf-dot ${collapsedDot}` }) : null,
          h('span', { className: 'dsh-sf-actions', onClick: (e) => e.stopPropagation() },
            iconBtn('New chat', sprite('dsw-icon-new-chat-outline-regular', 15), () => uiWorkspace?.startSession?.(node.workspaceId)),
            isRoot ? iconBtn('Add subfolder', sprite('dsw-icon-project-add-outline-regular', 15), openNewSub) : null,
            iconBtn('More', dotsSvg(14), (e) => openFolderMenu(node, norm, isRoot, anchorOf(e), openNewSub)),
          ),
        ))

        if (inlineCreate?.parentNorm === norm) rows.push(renderInlineCreate(`new:${norm}`, depth + 1))
        if (isOpen) {
          const childNodes = (node.children || []).flatMap((c) => renderNode(c, depth + 1))
          const limit = limits[norm] || INITIAL_LIMIT
          const allSess = node.sessions || []
          const vis = allSess.filter((e, i) => i < limit || e.session.id === activeId || e.status?.running || e.status?.pendingInteraction)
          const sessNodes = vis.map((e) => renderSession(e, depth + 1))
          if (allSess.length > vis.length) {
            sessNodes.push(h('button', {
              key: `more:${norm}`, type: 'button', className: 'dsh-sf-more',
              style: { paddingLeft: `calc(var(--dsh-sidebar-row-padding, 12px) + var(--dsh-sidebar-paint-inset, 8px) + ${(depth + 1) * 12 + 24}px)` },
              onClick: () => setLimits((p) => ({ ...p, [norm]: limit + MORE_STEP })),
            }, `Show ${Math.min(MORE_STEP, allSess.length - vis.length)} more`))
          }
          rows.push(...(view.foldersFirst ? [...childNodes, ...sessNodes] : [...sessNodes, ...childNodes]))
        }
        return rows
      }

      if (!props.wide) {
        return h('div', { className: 'dsh-sf-rail' },
          h('button', { type: 'button', className: 'dsh-sf-rail-btn', title: 'Add workspace', 'aria-label': 'Add workspace', onClick: addWorkspace }, sprite('dsw-icon-project-add-outline-regular', 16)),
          h('button', { type: 'button', className: 'dsh-sf-rail-btn', title: 'Search', 'aria-label': 'Search', onClick: () => { props.expandSidebar?.(); setSearchOpen(true); setTimeout(() => searchRef.current?.focus?.(), 320) } }, sprite('dsw-icon-search-outline-regular', 16)),
        )
      }

      return h('div', { className: 'dsh-sf' },
        h('div', { className: 'dsh-sf-head', 'data-sidebar-workspace-header': '' },
          h('span', { className: 'dsh-sf-head-title' }, 'Workspaces'),
          iconBtn('Search', sprite('dsw-icon-search-outline-regular', 16), () => { setSearchOpen((v) => !v); setTimeout(() => searchRef.current?.focus?.(), 20) }, 'dsh-sf-head-btn'),
          iconBtn('Sort & view options', sprite('dsw-icon-sliders-two-outline-regular', 16), (e) => setMenu({
            point: anchorOf(e),
            selectedIds: [`sort:${view.sortMode}`, `arch:${view.archiveFilter}`, ...(view.foldersFirst ? ['t:first'] : [])],
            items: [
              { type: 'label', id: 's', text: 'Sort by' }, ...SORT_MODES.map((m) => ({ id: `sort:${m}`, label: SORT_LABELS[m] })),
              { type: 'separator', id: 'd1' }, { type: 'label', id: 'a', text: 'Archive' }, ...ARCHIVE_FILTERS.map((f) => ({ id: `arch:${f}`, label: ARCHIVE_LABELS[f] })),
              { type: 'separator', id: 'd2' }, { id: 't:first', label: 'Subfolders first' },
            ],
            onSelect: (id) => {
              if (id.startsWith('sort:')) updateView({ sortMode: id.slice(5) })
              else if (id.startsWith('arch:')) updateView({ archiveFilter: id.slice(5) })
              else if (id === 't:first') updateView({ foldersFirst: !view.foldersFirst })
            },
          }), 'dsh-sf-head-btn'),
          iconBtn('Add workspace', sprite('dsw-icon-project-add-outline-regular', 16), addWorkspace, 'dsh-sf-head-btn'),
        ),
        (searchOpen || searchQuery) ? h('div', { className: 'dsh-sf-search' },
          h('div', { className: 'dsh-sf-field' },
            h('input', { ref: searchRef, className: 'dsh-sf-input', placeholder: 'Search folders and chats...', value: searchQuery, onChange: (e) => setSearchQuery(e.target.value), onKeyDown: (e) => { if (e.key === 'Escape') { setSearchQuery(''); setSearchOpen(false) } } }),
            h('button', { type: 'button', className: 'dsh-sf-btn', title: 'Close search', 'aria-label': 'Close search', onClick: () => { setSearchQuery(''); setSearchOpen(false) } }, closeSvg(13)),
          ),
        ) : null,
        h('div', { className: 'dsh-sf-list', 'data-sidebar-list-area': '', ref: scroller?.bindScrollerRef || undefined },
          tree.mode === 'search'
            ? (tree.results.length ? tree.results.map((r) => renderSession(r, 0)) : h('div', { className: 'dsh-sf-empty' }, 'No matching chats.'))
            : (tree.roots.length ? tree.roots.flatMap((r) => renderNode(r, 0)) : h('div', { className: 'dsh-sf-empty' }, 'No workspaces yet.')),
        ),
        ui?.Menu && menu ? h(ui.Menu, { open: true, anchor: null, portal: true, contextual: true, dense: true, anchorPoint: menu.point, selectedIds: menu.selectedIds, items: menu.items, onSelect: (id) => { const fn = menu.onSelect; setMenu(null); fn?.(id) }, onClose: () => setMenu(null) }) : null,
        ui?.Modal && ui?.Button ? h(ui.Modal, {
          open: Boolean(renameModal),
          onClose: () => { if (!renameModal?.busy) setRenameModal(null) },
          closeLabel: 'Close',
          title: 'Rename folder',
          footer: h(React.Fragment, null,
            h(ui.Button, { variant: 'outline', disabled: renameModal?.busy, onClick: () => setRenameModal(null) }, 'Cancel'),
            h(ui.Button, { variant: 'primary', disabled: renameModal?.busy || !renameModal?.value?.trim(), onClick: submitRename }, 'Rename'),
          ),
        },
          h('input', {
            className: 'dsh-sf-modal-input',
            value: renameModal?.value || '',
            'data-modal-autofocus': true,
            disabled: renameModal?.busy,
            onFocus: (e) => e.target.select(),
            onChange: (e) => setRenameModal((r) => r ? { ...r, value: e.target.value, error: '' } : null),
            onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); void submitRename() } },
          }),
          renameModal?.error ? h('div', { className: 'dsh-sf-err', style: { marginTop: '8px' } }, renameModal.error) : null,
        ) : null,
        ui?.Modal && ui?.Button ? h(ui.Modal, {
          open: Boolean(removeModal),
          onClose: () => { if (!removeModal?.busy) setRemoveModal(null) },
          closeLabel: 'Close',
          title: 'Remove from sidebar',
          description: removeModal ? `Remove "${removeModal.title}" from the sidebar? Files on disk will not be deleted.` : undefined,
          footer: h(React.Fragment, null,
            h(ui.Button, { variant: 'outline', disabled: removeModal?.busy, onClick: () => setRemoveModal(null) }, 'Cancel'),
            h(ui.Button, { variant: 'outline', className: 'dsh-sf-danger', disabled: removeModal?.busy, onClick: submitRemove }, 'Remove'),
          ),
        },
          removeModal?.error ? h('div', { className: 'dsh-sf-err' }, removeModal.error) : null,
        ) : null,
      )
    }

    function SubfoldersConfigCard() {
      const [{ config, writable }, setField] = usePluginForm()
      const [sortMenu, setSortMenu] = React.useState(null)
      const toggleRow = (key, title, desc) => h('div', { key, className: 'dsh-sf-cfg-row' },
        h('div', {}, h('div', { className: 'dsh-sf-cfg-title' }, title), h('div', { className: 'dsh-sf-cfg-desc' }, desc)),
        ui?.Switch ? h(ui.Switch, { checked: config[key], disabled: !writable, label: title, onChange: (v) => { void setField(key, Boolean(v)) } }) : null)
      return h('div', { role: 'group', 'aria-label': 'Subfolders settings' },
        toggleRow('enabled', 'Subfolders sidebar', 'Manage explicit subfolders inside workspaces with colors and sorting.'),
        toggleRow('foldersFirst', 'Subfolders first', 'Keep created subfolders grouped above root-level chats inside each workspace.'),
        h('div', { className: 'dsh-sf-cfg-row' },
          h('div', {}, h('div', { className: 'dsh-sf-cfg-title' }, 'Default sort'), h('div', { className: 'dsh-sf-cfg-desc' }, 'Default ordering for workspaces, subfolders, and chats.')),
          h('button', { type: 'button', className: 'dsh-sf-pill', disabled: !writable, onClick: (e) => setSortMenu(anchorOf(e)) }, SORT_LABELS[config.defaultSort] || 'Recent')),
        ui?.Menu && sortMenu ? h(ui.Menu, { open: true, anchor: null, portal: true, contextual: true, anchorPoint: sortMenu, items: SORT_MODES.map((m) => ({ id: m, label: SORT_LABELS[m] })), onSelect: (id) => { setSortMenu(null); void setField('defaultSort', id) }, onClose: () => setSortMenu(null) }) : null,
      )
    }

    let slotDisposer = null
    const syncSlot = () => {
      const on = readForm().config.enabled
      if (on && !slotDisposer) slotDisposer = slots.inject('sidebar.workspaces', () => slots.register({ name: 'sidebar.workspaces', priority: -10 }, SubfolderBrowser))
      else if (!on && slotDisposer) { typeof slotDisposer === 'function' ? slotDisposer() : slotDisposer.dispose?.(); slotDisposer = null }
    }
    syncSlot()
    scope.effect(() => {
      const unsub = form.subscribe?.(syncSlot)
      return () => { typeof unsub === 'function' ? unsub() : unsub?.unsubscribe?.(); typeof slotDisposer === 'function' ? slotDisposer() : slotDisposer?.dispose?.(); slotDisposer = null }
    })
    const mountConfig = () => slots.inject('plugins.bundle.config', () => slots.register({ name: 'plugins.bundle.config', key: PLUGIN_ID }, SubfoldersConfigCard))
    if (typeof configForms.whileServed === 'function') scope.effect(() => configForms.whileServed([PLUGIN_ID], mountConfig))
    else mountConfig()
  })
}

module.exports = { name, apply }
return module.exports; } });
