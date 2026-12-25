import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { getDb } from '#/lib/db'
import type { UploadedFileRef } from '#/lib/types'

const DANGEROUS_EXTENSIONS = new Set([
  'exe',
  'bat',
  'cmd',
  'com',
  'sh',
  'bash',
  'zsh',
  'ps1',
  'html',
  'htm',
  'xhtml',
  'js',
  'mjs',
  'cjs',
  'php',
  'phtml',
  'jsp',
  'asp',
  'aspx',
  'svg',
  'jar',
  'dll',
  'so',
  'msi',
  'vbs',
  'scr',
  'reg',
])

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif'])
const IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
])

export function resolveUploadsDir(): string {
  if (process.env.CONTRACTS_UPLOADS_DIR) {
    return process.env.CONTRACTS_UPLOADS_DIR
  }
  const prodDir = '/app/data'
  if (process.env.NODE_ENV === 'production' || fs.existsSync(prodDir)) {
    return path.join(prodDir, 'uploads')
  }
  return path.join(process.cwd(), 'data', 'uploads')
}

function extractExt(filename: string): string {
  const base = path.basename(filename)
  const idx = base.lastIndexOf('.')
  if (idx <= 0 || idx === base.length - 1) return ''
  return base.slice(idx + 1).toLowerCase().replace(/[^a-z0-9]/g, '')
}

export interface StoredFileRow {
  id: string
  contract_id: string | null
  kind: 'image' | 'file'
  original_name: string
  stored_name: string
  mime_type: string
  size: number
  created_at: string
}

export async function saveUploadedFile(params: {
  file: File
  contractId?: string | null
  maxSizeMb?: number
}): Promise<UploadedFileRef> {
  const originalName = path.basename(params.file.name || 'unnamed').slice(0, 200)
  const ext = extractExt(originalName)
  const mimeType = (params.file.type || 'application/octet-stream').toLowerCase()

  if (
    (ext && DANGEROUS_EXTENSIONS.has(ext)) ||
    mimeType.includes('svg') ||
    mimeType.includes('html') ||
    mimeType.includes('javascript')
  ) {
    throw new Error(`不允许上传 .${ext || '该'} 类型的文件（防 XSS 安全限制）`)
  }

  const isImage = IMAGE_MIMES.has(mimeType) || IMAGE_EXTENSIONS.has(ext)
  const kind: 'image' | 'file' = isImage ? 'image' : 'file'

  const maxMb = Math.min(30, Math.max(1, params.maxSizeMb ?? 20))
  const maxBytes = maxMb * 1024 * 1024

  if (params.file.size <= 0) {
    throw new Error('文件内容为空')
  }
  if (params.file.size > maxBytes) {
    throw new Error(`单个文件大小不能超过 ${maxMb}MB`)
  }

  const id = `upl_${crypto.randomBytes(10).toString('hex')}`
  const safeExt = ext ? `.${ext}` : isImage ? '.png' : '.bin'
  const storedName = `${id}${safeExt}`

  const dir = resolveUploadsDir()
  fs.mkdirSync(dir, { recursive: true })
  const destPath = path.join(dir, storedName)

  const buf = Buffer.from(await params.file.arrayBuffer())
  fs.writeFileSync(destPath, buf)

  const db = getDb()
  const now = new Date().toISOString()
  db.prepare(
    `INSERT INTO uploaded_files (
      id, contract_id, kind, original_name, stored_name, mime_type, size, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    params.contractId ?? null,
    kind,
    originalName,
    storedName,
    mimeType,
    buf.length,
    now,
  )

  return {
    id,
    name: originalName,
    size: buf.length,
    mimeType,
    url: `/apps/contracts/api/uploads/${id}`,
    kind,
  }
}

export function getUploadedFileRecord(id: string): StoredFileRow | null {
  if (!/^upl_[a-f0-9]{20}$/.test(id)) return null
  const db = getDb()
  const row = db
    .prepare('SELECT * FROM uploaded_files WHERE id = ?')
    .get(id) as StoredFileRow | undefined
  return row ?? null
}

export function readUploadedFileBuffer(record: StoredFileRow): Buffer | null {
  const dir = resolveUploadsDir()
  const safeName = path.basename(record.stored_name)
  const fullPath = path.join(dir, safeName)
  if (!fullPath.startsWith(path.resolve(dir))) return null
  if (!fs.existsSync(fullPath)) return null
  return fs.readFileSync(fullPath)
}

interface DownloadTokenEntry {
  kind: 'file' | 'csv' | 'xlsx'
  fileId?: string
  csvContent?: string
  xlsxBuffer?: Buffer
  filename?: string
  expiresAt: number
}

const DOWNLOAD_TOKENS_KEY = Symbol.for('contracts.download-tokens')

function tokenStore(): Map<string, DownloadTokenEntry> {
  const g = globalThis as unknown as Record<
    symbol,
    Map<string, DownloadTokenEntry> | undefined
  >
  return (g[DOWNLOAD_TOKENS_KEY] ??= new Map())
}

function sweepExpired(store: Map<string, DownloadTokenEntry>): void {
  const now = Date.now()
  for (const [k, v] of store.entries()) {
    if (v.expiresAt <= now) store.delete(k)
  }
}

export function createShortFileDownloadToken(
  fileId: string,
  ttlMs = 60_000,
): string {
  const store = tokenStore()
  sweepExpired(store)
  const token = crypto.randomBytes(18).toString('base64url')
  store.set(token, { kind: 'file', fileId, expiresAt: Date.now() + ttlMs })
  return token
}

export function createShortCsvDownloadToken(
  csvContent: string,
  filename: string,
  ttlMs = 60_000,
): string {
  const store = tokenStore()
  sweepExpired(store)
  const token = crypto.randomBytes(18).toString('base64url')
  store.set(token, {
    kind: 'csv',
    csvContent,
    filename,
    expiresAt: Date.now() + ttlMs,
  })
  return token
}

export function createShortXlsxDownloadToken(
  xlsxBuffer: Buffer,
  filename: string,
  ttlMs = 60_000,
): string {
  const store = tokenStore()
  sweepExpired(store)
  const token = crypto.randomBytes(18).toString('base64url')
  store.set(token, {
    kind: 'xlsx',
    xlsxBuffer,
    filename,
    expiresAt: Date.now() + ttlMs,
  })
  return token
}

export function resolveShortDownloadToken(
  token: string,
): DownloadTokenEntry | null {
  const store = tokenStore()
  const entry = store.get(token)
  if (!entry) return null
  if (entry.expiresAt <= Date.now()) {
    store.delete(token)
    return null
  }
  return entry
}
