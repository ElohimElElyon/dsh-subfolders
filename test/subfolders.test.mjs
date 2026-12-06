import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  ARCHIVE_FILTERS,
  DEFAULT_CONFIG,
  FOLDER_COLORS,
  PLUGIN_ID,
  SORT_MODES,
  STORAGE_KEY,
  baseNameOf,
  buildSubfolderTree,
  folderColorHex,
  joinSubfolderPath,
  normalizeConfig,
  normalizeFolderPath,
  owningParentFolder,
  readStatus,
  unwrap,
  validateSubfolderName,
} from '../src/shared.js'

describe('constants and config', () => {
  it('exports plugin metadata and colors', () => {
    assert.equal(PLUGIN_ID, 'dsh-subfolders')
    assert.equal(STORAGE_KEY, 'dsh-subfolders:view:v1')
    assert.deepEqual(SORT_MODES, ['recent', 'name', 'manual'])
    assert.deepEqual(ARCHIVE_FILTERS, ['default', 'show', 'only'])
    assert.equal(FOLDER_COLORS.length, 6)
    assert.equal(folderColorHex('blue'), '#4d88ff')
    assert.equal(folderColorHex('missing'), '')
  })

  it('unwraps volatile boxes in normalizeConfig', () => {
    assert.equal(unwrap({ get: () => 42 }), 42)
    const cfg = normalizeConfig({ get: () => ({ enabled: { get: () => false }, defaultSort: { get: () => 'name' }, foldersFirst: { get: () => false } }) })
    assert.deepEqual(cfg, { enabled: false, defaultSort: 'name', foldersFirst: false })
    assert.deepEqual(normalizeConfig({ defaultSort: 'bad' }), DEFAULT_CONFIG)
  })
})

describe('path helpers', () => {
  it('normalizes POSIX, Windows, and UNC paths', () => {
    assert.equal(normalizeFolderPath('/a/b/'), '/a/b')
    assert.equal(normalizeFolderPath('/'), '/')
    assert.equal(normalizeFolderPath('c:\\work\\sub\\'), 'C:/work/sub')
    assert.equal(normalizeFolderPath('C:\\'), 'C:/')
    assert.equal(normalizeFolderPath('\\\\srv\\share\\'), '//srv/share')
  })

  it('validates subfolder names and joins without double slash', () => {
    assert.deepEqual(validateSubfolderName('  api  '), { ok: true, name: 'api' })
    assert.equal(validateSubfolderName('').ok, false)
    assert.equal(validateSubfolderName('..').ok, false)
    assert.equal(validateSubfolderName('a/b').ok, false)
    assert.equal(joinSubfolderPath('/root/', 'sub'), '/root/sub')
    assert.equal(joinSubfolderPath('/', 'sub'), '/sub')
    assert.equal(joinSubfolderPath('/root', '../bad'), '')
    assert.equal(baseNameOf('/root/sub/'), 'sub')
  })

  it('resolves longest strict ancestor without sibling false positives', () => {
    const parents = ['/a', '/a/b', '/a/b/c']
    assert.equal(owningParentFolder('/a/b/x', parents), '/a/b')
    assert.equal(owningParentFolder('/a/b/c/deep', parents), '/a/b/c')
    assert.equal(owningParentFolder('/ab', ['/a']), undefined)
  })
})

describe('buildSubfolderTree', () => {
  const ws1 = { workspaceId: 'w1', path: '/projects', title: 'Projects', sessionIds: ['s1', 's2'] }
  const ws2 = { workspaceId: 'w2', path: '/projects/api', title: 'API', sessionIds: ['s3'] }
  const ws3 = { workspaceId: 'w3', path: '/other', title: 'Other', sessionIds: ['s4'] }
  const sessions = [
    { id: 's1', title: 'Alpha', updatedAt: 300 },
    { id: 's2', title: 'Beta', updatedAt: 200 },
    { id: 's3', title: 'Gamma', updatedAt: 100 },
    { id: 's4', title: 'Delta', updatedAt: 400 },
  ]

  it('nests explicit child workspaces without inventing disk folders', () => {
    const r = buildSubfolderTree({ workspaces: [ws1, ws2, ws3], sessions })
    assert.equal(r.mode, 'tree')
    assert.equal(r.roots.length, 2)
    const proj = r.roots.find((n) => n.workspaceId === 'w1')
    assert.equal(proj.children.length, 1)
    assert.equal(proj.children[0].workspaceId, 'w2')
    assert.equal(proj.totalSessionCount, 3)
  })

  it('supports recent, name, manual sorting, pinned folders, and status Map', () => {
    const statusMap = new Map([['s2', { pendingInteraction: true }]])
    assert.deepEqual(readStatus(statusMap, 's2'), { pendingInteraction: true })
    const recent = buildSubfolderTree({ workspaces: [ws3, ws1], sessions, sessionStatus: statusMap, sortMode: 'recent' })
    assert.equal(recent.roots[0].workspaceId, 'w1')
    const byName = buildSubfolderTree({ workspaces: [ws1, ws3], sessions, sortMode: 'name' })
    assert.equal(byName.roots[0].title, 'Other')
    const pinnedFirst = buildSubfolderTree({ workspaces: [ws1, ws3], sessions, sortMode: 'name', pinnedFolderPaths: ['/projects'] })
    assert.equal(pinnedFirst.roots[0].workspaceId, 'w1')
    const manual = buildSubfolderTree({ workspaces: [ws3, ws1], sessions, sortMode: 'manual' })
    assert.equal(manual.roots[0].workspaceId, 'w3')
  })

  it('filters archives, blanks, subagents, pins, and search', () => {
    const extra = [
      ...sessions,
      { id: 'sSub', title: 'Sub', origin: 'subagent', updatedAt: 500 },
      { id: 'sBlank', title: 'Blank', blank: true, updatedAt: 500 },
      { id: 'sActive', title: 'ActiveBlank', blank: true, retainedBy: { mainView: 1 }, updatedAt: 500 },
    ]
    const ws = { ...ws1, sessionIds: ['s1', 's2', 'sSub', 'sBlank', 'sActive'] }
    const tree = buildSubfolderTree({ workspaces: [ws], sessions: extra, pinnedSessionIds: ['s2', 's1'], archivedSessionIds: ['s1'] })
    assert.deepEqual(tree.roots[0].sessions.map((e) => e.session.id), ['sActive', 's2'])

    const onlyArch = buildSubfolderTree({ workspaces: [ws1], sessions, archivedSessionIds: ['s1'], archiveFilter: 'only' })
    assert.equal(onlyArch.roots[0].sessions[0].session.id, 's1')

    const search = buildSubfolderTree({ workspaces: [ws1, ws2], sessions, searchQuery: 'api' })
    assert.equal(search.mode, 'search')
    assert.equal(search.results[0].session.id, 's3')
  })
})
