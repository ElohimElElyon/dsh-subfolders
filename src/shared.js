export const PLUGIN_ID = 'dsh-subfolders'
export const STORAGE_KEY = 'dsh-subfolders:view:v1'
export const SORT_MODES = Object.freeze(['recent', 'name', 'manual'])
export const ARCHIVE_FILTERS = Object.freeze(['default', 'show', 'only'])
export const FOLDER_COLORS = Object.freeze([
  { id: 'blue', label: 'Blue', hex: '#4d88ff' },
  { id: 'green', label: 'Green', hex: '#22c55e' },
  { id: 'amber', label: 'Amber', hex: '#f59e0b' },
  { id: 'rose', label: 'Rose', hex: '#f43f5e' },
  { id: 'violet', label: 'Violet', hex: '#a855f7' },
  { id: 'cyan', label: 'Cyan', hex: '#06b6d4' },
])
export const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  defaultSort: 'recent',
  foldersFirst: true,
})

export const unwrap = (v) => (v && typeof v === 'object' && typeof v.get === 'function' ? v.get() : v)

export function folderColorHex(id) {
  const hit = FOLDER_COLORS.find((c) => c.id === id)
  return hit ? hit.hex : ''
}

export function normalizeConfig(raw) {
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

export function normalizeFolderPath(p) {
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

export function validateSubfolderName(name) {
  if (typeof name !== 'string') return { ok: false, error: 'Name must be a string' }
  const t = name.trim()
  if (!t) return { ok: false, error: 'Name must not be empty' }
  if (t === '.' || t === '..') return { ok: false, error: 'Name must not be . or ..' }
  if (t.length > 120) return { ok: false, error: 'Name exceeds 120 characters' }
  if (/[/\\:\x00]/.test(t)) return { ok: false, error: 'Name contains forbidden characters' }
  if (/[\x01-\x1f]/.test(t)) return { ok: false, error: 'Name contains control characters' }
  return { ok: true, name: t }
}

export function joinSubfolderPath(parentPath, name) {
  const parent = normalizeFolderPath(parentPath)
  const v = validateSubfolderName(name)
  if (!v.ok) return ''
  if (!parent) return v.name
  return parent.endsWith('/') ? parent + v.name : `${parent}/${v.name}`
}

export function baseNameOf(p) {
  if (typeof p !== 'string' || !p) return ''
  const parts = p.split(/[\\/]+/).filter(Boolean)
  return parts.length ? parts[parts.length - 1] : ''
}

export function owningParentFolder(path, parentPaths) {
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

export function readStatus(map, id) {
  if (!map || !id) return {}
  return (map instanceof Map ? map.get(id) : map[id]) || {}
}

const wsIdOf = (ws) => ws?.workspaceId || ws?.id || ''

export function buildSubfolderTree(input = {}) {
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
