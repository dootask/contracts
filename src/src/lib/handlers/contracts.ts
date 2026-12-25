import { z } from 'zod'
import {
  badRequest,
  canEditContract,
  canViewContract,
  forbidden,
  getConfiguredAdminIds,
  notFound,
  readJson,
  requireAdmin,
  requireUser,
  tokenFrom,
} from '#/lib/auth'
import {
  listDooTaskProjects,
  resolveUsers,
} from '#/lib/dootask-server'
import {
  refreshAllUserBadges,
  runAlertScan,
  sendTestAlert,
} from '#/lib/notifications'
import {
  buildContractsCsv,
  buildContractsXlsx,
  createContract,
  createPaymentPlan,
  deleteContract,
  deletePaymentPlan,
  getContractById,
  getPaymentPlanById,
  listContractsForUser,
  listContractsWithPlansForExport,
  listPaymentPlansForUser,
  renewContract,
  updateContract,
  updatePaymentPlan,
} from '#/lib/repo/contracts'
import {
  getAlertSettings,
  getBotConfig,
  nextContractNo,
  recordKnownAdminUser,
  updateAlertSettings,
} from '#/lib/repo/settings'
import {
  createShortCsvDownloadToken,
  createShortFileDownloadToken,
  createShortXlsxDownloadToken,
  getUploadedFileRecord,
  readUploadedFileBuffer,
  resolveShortDownloadToken,
  saveUploadedFile,
} from '#/lib/uploads'
import type {
  ContractCategory,
  ContractDirection,
  ContractFilterStatus,
  PaymentPlanEffectiveStatus,
} from '#/lib/types'

const directionEnum = z.enum(['receivable', 'payable', 'framework'])
const categoryEnum = z.enum([
  'sales',
  'maintenance',
  'cloud_saas',
  'procurement',
  'lease_admin',
  'nda',
])
const statusEnum = z.enum(['draft', 'active', 'completed', 'terminated'])
const currencyEnum = z.enum(['CNY', 'USD', 'HKD', 'EUR', 'JPY'])
const invoiceStatusEnum = z.enum(['unbilled', 'billed', 'not_required'])

const uploadedFileSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  size: z.number().nonnegative(),
  mimeType: z.string(),
  url: z.string().min(1),
  kind: z.enum(['image', 'file']),
})

const userLiteSchema = z.object({
  userid: z.number().int().positive(),
  nickname: z.string(),
  email: z.string().optional(),
  avatar: z.string().optional(),
})

const createContractSchema = z.object({
  contractNo: z.string().max(60).optional(),
  title: z.string().trim().min(1, '请填写合同名称').max(200),
  direction: directionEnum.default('receivable'),
  category: categoryEnum.default('sales'),
  status: statusEnum.default('active'),
  counterpartyName: z.string().trim().min(1, '请填写相对方名称').max(200),
  counterpartyContact: z.string().max(200).optional(),
  ourEntity: z.string().max(200).optional(),
  currency: currencyEnum.default('CNY'),
  totalAmount: z.coerce.number().min(0).default(0),
  signDate: z.string().max(30).optional(),
  startDate: z.string().max(30).optional(),
  endDate: z.string().max(30).nullable().optional(),
  autoRenew: z.boolean().optional(),
  remindDaysBefore: z.coerce.number().int().min(1).max(365).optional(),
  ownerId: z.coerce.number().int().positive().optional(),
  ownerName: z.string().max(100).optional(),
  ownerAvatar: z.string().max(500).optional(),
  ccUserIds: z.array(z.coerce.number().int().positive()).optional(),
  ccUsers: z.array(userLiteSchema).optional(),
  projectId: z.coerce.number().int().positive().nullable().optional(),
  projectName: z.string().max(200).optional(),
  notes: z.string().max(4000).optional(),
  attachments: z.array(uploadedFileSchema).optional(),
  plans: z
    .array(
      z.object({
        stageName: z.string().trim().min(1).max(120),
        plannedAmount: z.coerce.number().min(0),
        plannedDate: z.string().min(8).max(30),
        invoiceStatus: invoiceStatusEnum.optional(),
        notes: z.string().max(500).optional(),
      }),
    )
    .optional(),
})

const updateContractSchema = createContractSchema
  .omit({ plans: true })
  .partial()

const createPlanSchema = z.object({
  stageName: z.string().trim().min(1, '请填写期次名称').max(120),
  plannedAmount: z.coerce.number().min(0),
  plannedDate: z.string().min(8, '请选择计划日期').max(30),
  invoiceStatus: invoiceStatusEnum.optional(),
  invoiceNo: z.string().max(120).optional(),
  notes: z.string().max(1000).optional(),
})

const updatePlanSchema = z.object({
  stageName: z.string().trim().min(1).max(120).optional(),
  plannedAmount: z.coerce.number().min(0).optional(),
  plannedDate: z.string().min(8).max(30).optional(),
  status: z.enum(['pending', 'paid']).optional(),
  actualDate: z.string().max(30).nullable().optional(),
  actualAmount: z.coerce.number().min(0).nullable().optional(),
  invoiceStatus: invoiceStatusEnum.optional(),
  invoiceNo: z.string().max(120).optional(),
  voucherAttachments: z.array(uploadedFileSchema).optional(),
  notes: z.string().max(1000).optional(),
})

const updateSettingsSchema = z.object({
  enabled: z.boolean().optional(),
  expiryAlertsEnabled: z.boolean().optional(),
  overdueAlertsEnabled: z.boolean().optional(),
  defaultRemindDays: z.coerce.number().int().min(1).max(365).optional(),
  tiers: z.array(z.coerce.number().int().min(1).max(365)).min(1).optional(),
})

export async function handleGetMe(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  if (user.isAdmin) {
    recordKnownAdminUser(user.userid)
  }

  void refreshAllUserBadges([user.userid])

  const bot = getBotConfig()
  return Response.json({
    user,
    version: process.env.CONTRACTS_VERSION || '0.1.0',
    alertSettings: getAlertSettings(),
    botReady: Boolean(bot.token),
    botName: bot.name,
    configuredAdminIds: getConfiguredAdminIds(),
  })
}

export async function handleListContracts(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const url = new URL(request.url)
  const direction = (url.searchParams.get('direction') || 'all') as
    | ContractDirection
    | 'all'
  const status = (url.searchParams.get('status') ||
    'all') as ContractFilterStatus
  const category = (url.searchParams.get('category') || 'all') as
    | ContractCategory
    | 'all'
  const keyword = url.searchParams.get('keyword') || ''

  const data = listContractsForUser(user, {
    direction,
    status,
    category,
    keyword,
  })
  return Response.json({
    ...data,
    suggestedContractNo: nextContractNoPreview(),
  })
}

function nextContractNoPreview(): string {
  const year = new Date().getFullYear()
  return `HT-${year}-AUTO`
}

export async function handleCreateContract(
  request: Request,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const body = await readJson(request)
  if (!body) return badRequest('请求体必须为 JSON')
  const parsed = createContractSchema.safeParse(body)
  if (!parsed.success) {
    return badRequest(
      parsed.error.issues[0]?.message || '参数校验失败',
      'VALIDATION_ERROR',
      parsed.error.flatten(),
    )
  }

  const data = parsed.data
  const token = tokenFrom(request)

  let ownerName = data.ownerName
  let ownerAvatar = data.ownerAvatar
  const ownerId = data.ownerId ?? user.userid
  if (!ownerName && ownerId !== user.userid) {
    const resolved = await resolveUsers([ownerId], token)
    ownerName = resolved[ownerId]?.nickname
    ownerAvatar = resolved[ownerId]?.avatar
  }

  let ccUsers = data.ccUsers ?? []
  const ccIds = data.ccUserIds ?? []
  if (ccIds.length > 0 && ccUsers.length === 0) {
    const resolved = await resolveUsers(ccIds, token)
    ccUsers = ccIds.map((id) => resolved[id] ?? { userid: id, nickname: `用户#${id}` })
  }

  try {
    const created = createContract(
      {
        ...data,
        ownerId,
        ownerName: ownerName || user.nickname,
        ownerAvatar: ownerAvatar ?? user.avatar ?? '',
        ccUserIds: ccIds,
        ccUsers,
      },
      user,
    )
    void refreshAllUserBadges([created.ownerId, ...created.ccUserIds])
    return Response.json({ contract: created }, { status: 201 })
  } catch (e) {
    return badRequest((e as Error).message)
  }
}

export async function handleGetContract(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const contract = getContractById(id)
  if (!contract) return notFound('合同不存在')
  if (!canViewContract(user, contract)) {
    return forbidden('无权查看该合同')
  }

  return Response.json({ contract })
}

export async function handleUpdateContract(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const existing = getContractById(id)
  if (!existing) return notFound('合同不存在')
  if (!canEditContract(user, existing)) {
    return forbidden('仅合同管理员或负责人可修改合同')
  }

  const body = await readJson(request)
  if (!body) return badRequest('请求体必须为 JSON')
  const parsed = updateContractSchema.safeParse(body)
  if (!parsed.success) {
    return badRequest(
      parsed.error.issues[0]?.message || '参数校验失败',
      'VALIDATION_ERROR',
      parsed.error.flatten(),
    )
  }

  try {
    const updated = updateContract(id, parsed.data)
    if (!updated) return notFound('合同不存在')
    void refreshAllUserBadges([
      existing.ownerId,
      updated.ownerId,
      ...updated.ccUserIds,
    ])
    return Response.json({ contract: updated })
  } catch (e) {
    return badRequest((e as Error).message)
  }
}

export async function handleDeleteContract(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const existing = getContractById(id)
  if (!existing) return notFound('合同不存在')
  if (!canEditContract(user, existing)) {
    return forbidden('仅合同管理员或负责人可删除合同')
  }

  deleteContract(id)
  void refreshAllUserBadges([existing.ownerId, ...existing.ccUserIds])
  return Response.json({ ok: true })
}

export async function handleRenewContract(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const existing = getContractById(id)
  if (!existing) return notFound('合同不存在')
  if (!canEditContract(user, existing)) {
    return forbidden('仅合同管理员或负责人可发起续签')
  }

  const body = (await readJson<{
    startDate?: string
    endDate?: string
    totalAmount?: number
  }>(request)) ?? {}

  const renewed = renewContract(id, user, {
    startDate: body.startDate,
    endDate: body.endDate,
    totalAmount: body.totalAmount,
  })
  if (!renewed) return notFound('合同不存在')

  void refreshAllUserBadges([renewed.ownerId, ...renewed.ccUserIds])
  return Response.json({ contract: renewed }, { status: 201 })
}

export async function handleExportContracts(
  request: Request,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const url = new URL(request.url)
  const body =
    (await readJson<{
      direction?: ContractDirection | 'all'
      status?: ContractFilterStatus
      category?: ContractCategory | 'all'
      keyword?: string
      format?: 'xlsx' | 'csv'
    }>(request)) ?? {}

  const format =
    url.searchParams.get('format') === 'csv' || body.format === 'csv'
      ? 'csv'
      : 'xlsx'

  const items = listContractsWithPlansForExport(user, body)
  const dateStr = new Date().toISOString().slice(0, 10)

  if (format === 'csv') {
    const csv = buildContractsCsv(items)
    const filename = `contracts-${dateStr}.csv`
    const dlToken = createShortCsvDownloadToken(csv, filename)
    return Response.json({
      url: `/apps/contracts/api/downloads/${dlToken}`,
      filename,
      count: items.length,
      format: 'csv',
    })
  }

  const xlsxBuffer = await buildContractsXlsx(items)
  const filename = `contracts-${dateStr}.xlsx`
  const dlToken = createShortXlsxDownloadToken(xlsxBuffer, filename)
  return Response.json({
    url: `/apps/contracts/api/downloads/${dlToken}`,
    filename,
    count: items.length,
    format: 'xlsx',
  })
}

// ---- Payment Plans ----

export async function handleListPlans(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const url = new URL(request.url)
  const direction = (url.searchParams.get('direction') || 'all') as
    | ContractDirection
    | 'all'
  const status = (url.searchParams.get('status') || 'all') as
    | PaymentPlanEffectiveStatus
    | 'all'
  const keyword = url.searchParams.get('keyword') || ''

  const items = listPaymentPlansForUser(user, { direction, status, keyword })
  return Response.json({ items, total: items.length })
}

export async function handleCreatePlan(
  request: Request,
  contractId: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const contract = getContractById(contractId)
  if (!contract) return notFound('合同不存在')
  if (!canEditContract(user, contract)) {
    return forbidden('无权为该合同添加收付款计划')
  }

  const body = await readJson(request)
  if (!body) return badRequest('请求体必须为 JSON')
  const parsed = createPlanSchema.safeParse(body)
  if (!parsed.success) {
    return badRequest(
      parsed.error.issues[0]?.message || '参数校验失败',
      'VALIDATION_ERROR',
    )
  }

  const plan = createPaymentPlan(contractId, parsed.data)
  if (!plan) return notFound('合同不存在')

  void refreshAllUserBadges([contract.ownerId, ...contract.ccUserIds])
  const updatedContract = getContractById(contractId)
  return Response.json({ plan, contract: updatedContract }, { status: 201 })
}

export async function handleUpdatePlan(
  request: Request,
  planId: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const existing = getPaymentPlanById(planId)
  if (!existing) return notFound('收付款节点不存在')

  const contract = getContractById(existing.contractId)
  if (!contract) return notFound('关联合同不存在')
  if (!canEditContract(user, contract)) {
    return forbidden('仅合同管理员或负责人可登记或修改收付款节点')
  }

  const body = await readJson(request)
  if (!body) return badRequest('请求体必须为 JSON')
  const parsed = updatePlanSchema.safeParse(body)
  if (!parsed.success) {
    return badRequest(
      parsed.error.issues[0]?.message || '参数校验失败',
      'VALIDATION_ERROR',
    )
  }

  const plan = updatePaymentPlan(planId, parsed.data)
  if (!plan) return notFound('收付款节点不存在')

  void refreshAllUserBadges([contract.ownerId, ...contract.ccUserIds])
  const updatedContract = getContractById(contract.id)
  return Response.json({ plan, contract: updatedContract })
}

export async function handleDeletePlan(
  request: Request,
  planId: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const existing = getPaymentPlanById(planId)
  if (!existing) return notFound('收付款节点不存在')

  const contract = getContractById(existing.contractId)
  if (!contract) return notFound('关联合同不存在')
  if (!canEditContract(user, contract)) {
    return forbidden('仅合同管理员或负责人可删除收付款节点')
  }

  deletePaymentPlan(planId)
  void refreshAllUserBadges([contract.ownerId, ...contract.ccUserIds])
  const updatedContract = getContractById(contract.id)
  return Response.json({ ok: true, contract: updatedContract })
}

// ---- DooTask Projects ----

export async function handleListDooTaskProjects(
  request: Request,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const token = tokenFrom(request)
  try {
    const items = await listDooTaskProjects(token)
    return Response.json({ items })
  } catch (e) {
    return Response.json(
      { items: [], error: (e as Error).message },
      { status: 200 },
    )
  }
}

// ---- Uploads & Authenticated Downloads ----

export async function handleUploadFile(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  try {
    const form = await request.formData()
    const file = form.get('file')
    const contractIdRaw = form.get('contractId')
    const contractId =
      typeof contractIdRaw === 'string' && contractIdRaw.trim()
        ? contractIdRaw.trim()
        : null

    if (!(file instanceof File)) {
      return badRequest('未找到上传文件字段 file')
    }
    if (contractId) {
      const c = getContractById(contractId)
      if (!c) return notFound('关联合同不存在')
      if (!canEditContract(user, c)) {
        return forbidden('无权向该合同上传附件')
      }
    }

    const uploaded = await saveUploadedFile({ file, contractId })
    return Response.json({ file: uploaded }, { status: 201 })
  } catch (e) {
    return badRequest((e as Error).message)
  }
}

export async function handleGetUpload(
  request: Request,
  id: string,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const record = getUploadedFileRecord(id)
  if (!record) return notFound('附件不存在')

  if (record.contract_id) {
    const c = getContractById(record.contract_id)
    if (c && !canViewContract(user, c)) {
      return forbidden('无权访问该合同附件')
    }
  }

  const buf = readUploadedFileBuffer(record)
  if (!buf) return notFound('附件文件已丢失')

  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      'Content-Type': record.mime_type || 'application/octet-stream',
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(record.original_name)}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=300',
    },
  })
}

export async function handleSignDownload(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const body = await readJson<{ fileId?: string }>(request)
  const fileId = body?.fileId?.trim()
  if (!fileId) return badRequest('缺少 fileId')

  const record = getUploadedFileRecord(fileId)
  if (!record) return notFound('附件不存在')

  if (record.contract_id) {
    const c = getContractById(record.contract_id)
    if (c && !canViewContract(user, c)) {
      return forbidden('无权下载该合同附件')
    }
  }

  const dlToken = createShortFileDownloadToken(fileId)
  return Response.json({
    url: `/apps/contracts/api/downloads/${dlToken}`,
    filename: record.original_name,
  })
}

export async function handleDownloadByToken(token: string): Promise<Response> {
  const entry = resolveShortDownloadToken(token)
  if (!entry) return notFound('下载链接已过期或无效')

  if (entry.kind === 'xlsx') {
    const filename = entry.filename || 'contracts.xlsx'
    return new Response(new Uint8Array(entry.xlsxBuffer ?? Buffer.alloc(0)), {
      status: 200,
      headers: {
        'Content-Type':
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
        'X-Content-Type-Options': 'nosniff',
      },
    })
  }

  if (entry.kind === 'csv') {
    const filename = entry.filename || 'contracts.csv'
    return new Response(entry.csvContent ?? '', {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
        'X-Content-Type-Options': 'nosniff',
      },
    })
  }

  const record = entry.fileId ? getUploadedFileRecord(entry.fileId) : null
  if (!record) return notFound('附件不存在')
  const buf = readUploadedFileBuffer(record)
  if (!buf) return notFound('附件文件已丢失')

  return new Response(new Uint8Array(buf), {
    status: 200,
    headers: {
      'Content-Type': record.mime_type || 'application/octet-stream',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(record.original_name)}`,
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

// ---- Settings & Alert Actions ----

export async function handleGetSettings(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const bot = getBotConfig()
  return Response.json({
    alertSettings: getAlertSettings(),
    botReady: Boolean(bot.token),
    botName: bot.name,
    configuredAdminIds: getConfiguredAdminIds(),
    nextContractNo: nextContractNoPreview(),
  })
}

export async function handleUpdateSettings(
  request: Request,
): Promise<Response> {
  const user = await requireAdmin(request)
  if (user instanceof Response) return user

  const body = await readJson(request)
  if (!body) return badRequest('请求体必须为 JSON')
  const parsed = updateSettingsSchema.safeParse(body)
  if (!parsed.success) {
    return badRequest(
      parsed.error.issues[0]?.message || '参数校验失败',
      'VALIDATION_ERROR',
    )
  }

  const alertSettings = updateAlertSettings(parsed.data)
  return Response.json({ alertSettings })
}

export async function handleTestAlert(request: Request): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user

  const token = tokenFrom(request)
  const sent = await sendTestAlert(user.userid, token)
  void refreshAllUserBadges([user.userid])
  return Response.json({
    sent,
    message: sent
      ? '测试预警已通过机器人发送到您的 DooTask 私聊'
      : '未能发送机器人消息（请确认在 DooTask 宿主页打开并已授权机器人权限）',
  })
}

export async function handleScanNow(request: Request): Promise<Response> {
  const user = await requireAdmin(request)
  if (user instanceof Response) return user

  const token = tokenFrom(request)
  const result = await runAlertScan({ operatorToken: token })
  return Response.json({ result })
}

export async function handleGenerateContractNo(
  request: Request,
): Promise<Response> {
  const user = await requireUser(request)
  if (user instanceof Response) return user
  return Response.json({ contractNo: nextContractNo() })
}
