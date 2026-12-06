import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import z from '@deepseek-ai/schemastery'
import { DEFAULT_CONFIG, PLUGIN_ID, SORT_MODES, validateSubfolderName } from './shared.js'

export const name = PLUGIN_ID
const live = (s) => (typeof s.volatile === 'function' ? s.volatile() : s)

export const Config = z.object({
  enabled: live(z.boolean().default(DEFAULT_CONFIG.enabled).description('Enable subfolder management inside workspaces.')),
  defaultSort: live(z.union([...SORT_MODES]).default(DEFAULT_CONFIG.defaultSort).description('Default ordering for workspaces, subfolders, and chats.')),
  foldersFirst: live(z.boolean().default(DEFAULT_CONFIG.foldersFirst).description('Keep created subfolders grouped above root-level chats.')),
})

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let bytes = 0
    req.on('data', (c) => {
      bytes += c.length
      if (bytes > 16384) { req.destroy(); reject(new Error('Payload too large')); return }
      chunks.push(c)
    })
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')) }
      catch { reject(new Error('Invalid JSON')) }
    })
    req.on('error', reject)
  })
}

export function apply(ctx) {
  if (typeof ctx?.inject !== 'function') return
  ctx.inject(['webServer', 'workspaceRegistry'], (scope) => scope.effect(() => scope.webServer.register({
    kind: 'exact',
    path: '/api/dsh-subfolders/create',
    handler: async (req, res) => {
      if (req.method !== 'POST') { sendJson(res, 405, { error: 'Method not allowed' }); return }
      try {
        const body = await readJson(req)
        const parent = typeof body.parentWorkspaceId === 'string' ? scope.workspaceRegistry.get(body.parentWorkspaceId) : undefined
        if (!parent) { sendJson(res, 404, { error: 'Parent workspace not found' }); return }
        const check = validateSubfolderName(body.name)
        if (!check.ok) { sendJson(res, 400, { error: check.error }); return }
        const target = join(parent.path, check.name)
        try { await mkdir(target) }
        catch (err) { if (err?.code !== 'EEXIST') throw err }
        const ws = (await scope.workspaceRegistry.resolveByPath(target)) ?? (await scope.workspaceRegistry.create(target))
        sendJson(res, 200, { workspaceId: ws.id, path: ws.path })
      } catch (err) {
        sendJson(res, 500, { error: String(err?.message || err || 'Failed to create subfolder') })
      }
    },
  })))
}
