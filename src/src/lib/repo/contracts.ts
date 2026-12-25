import crypto from 'node:crypto'
import { canViewContract } from '#/lib/auth'
import { getDb } from '#/lib/db'
import {
  computeContractMetrics,
  computeDashboardKpi,
  computePlanStatus,
  computeRenewalDates,
  roundMoney,
  todayIsoDate,
} from '#/lib/domain'
import { nextContractNo } from '#/lib/repo/settings'
import type {
  AuthUser,
  Contract,
  ContractCategory,
  ContractDirection,
  ContractFilterStatus,
  ContractStatus,
  CurrencyCode,
  DashboardKpi,
  InvoiceStatus,
  PaymentPlan,
  PaymentPlanEffectiveStatus,
  PaymentPlanStatus,
  PaymentPlanWithContract,
  UploadedFileRef,
  UserLite,
} from '#/lib/types'

interface ContractRow {
  id: string
  contract_no: string
  title: string
  direction: ContractDirection
  category: ContractCategory
  status: ContractStatus
  counterparty_name: string
  counterparty_contact: string
  our_entity: string
  currency: CurrencyCode
  total_amount: number
  sign_date: string
  start_date: string
  end_date: string | null
  auto_renew: number
  remind_days_before: number
  owner_id: number
  owner_name: string
  owner_avatar: string
  cc_user_ids_json: string
  cc_users_json: string
  project_id: number | null
  project_name: string
  notes: string
  attachments_json: string
  renewed_from_id: string | null
  renewed_from_no: string | null
  created_by: number
  created_at: string
  updated_at: string
}

interface PlanRow {
  id: string
  contract_id: string
  stage_name: string
  planned_amount: number
  planned_date: string
  status: PaymentPlanStatus
  actual_date: string | null
  actual_amount: number | null
  invoice_status: InvoiceStatus
  invoice_no: string
  voucher_attachments_json: string
  notes: string
  sort_order: number
  created_at: string
  updated_at: string
}

function parseJsonArray<T>(raw: string): Array<T> {
  try {
    const v = JSON.parse(raw)
    return Array.isArray(v) ? (v as Array<T>) : []
  } catch {
    return []
  }
}

function mapPlanRow(row: PlanRow, today: string): PaymentPlan {
  const st = computePlanStatus(
    { status: row.status, plannedDate: row.planned_date },
    today,
  )
  return {
    id: row.id,
    contractId: row.contract_id,
    stageName: row.stage_name,
    plannedAmount: roundMoney(row.planned_amount),
    plannedDate: row.planned_date,
    status: row.status,
    effectiveStatus: st.effectiveStatus,
    daysOverdue: st.daysOverdue,
    actualDate: row.actual_date,
    actualAmount:
      row.actual_amount !== null && row.actual_amount !== undefined
        ? roundMoney(row.actual_amount)
        : null,
    invoiceStatus: row.invoice_status,
    invoiceNo: row.invoice_no,
    voucherAttachments: parseJsonArray<UploadedFileRef>(
      row.voucher_attachments_json,
    ),
    notes: row.notes,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapContractRow(
  row: ContractRow,
  plans: Array<PaymentPlan>,
  today: string,
  includePlans: boolean,
): Contract {
  const ccUserIds = parseJsonArray<number>(row.cc_user_ids_json)
    .map((n) => Number(n))
    .filter((n) => Number.isInteger(n) && n > 0)
  const ccUsers = parseJsonArray<UserLite>(row.cc_users_json)
  const attachments = parseJsonArray<UploadedFileRef>(row.attachments_json)

  const metrics = computeContractMetrics(
    {
      status: row.status,
      direction: row.direction,
      totalAmount: Number(row.total_amount) || 0,
      endDate: row.end_date,
      remindDaysBefore: row.remind_days_before,
    },
    plans,
    today,
  )

  return {
    id: row.id,
    contractNo: row.contract_no,
    title: row.title,
    direction: row.direction,
    category: row.category,
    status: row.status,
    counterpartyName: row.counterparty_name,
    counterpartyContact: row.counterparty_contact,
    ourEntity: row.our_entity,
    currency: row.currency,
    totalAmount: roundMoney(row.total_amount),
    signDate: row.sign_date,
    startDate: row.start_date,
    endDate: row.end_date,
    autoRenew: Boolean(row.auto_renew),
    remindDaysBefore: row.remind_days_before,
    ownerId: row.owner_id,
    ownerName: row.owner_name,
    ownerAvatar: row.owner_avatar,
    ccUserIds,
    ccUsers,
    projectId: row.project_id,
    projectName: row.project_name,
    notes: row.notes,
    attachments,
    renewedFromId: row.renewed_from_id,
    renewedFromNo: row.renewed_from_no,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    metrics,
    ...(includePlans ? { plans } : {}),
  }
}

function loadPlansGrouped(today: string): Map<string, Array<PaymentPlan>> {
  const db = getDb()
  const rows = db
    .prepare(
      'SELECT * FROM payment_plans ORDER BY sort_order ASC, planned_date ASC, created_at ASC',
    )
    .all() as Array<PlanRow>
  const grouped = new Map<string, Array<PaymentPlan>>()
  for (const r of rows) {
    const plan = mapPlanRow(r, today)
    const list = grouped.get(r.contract_id)
    if (list) list.push(plan)
    else grouped.set(r.contract_id, [plan])
  }
  return grouped
}

export function listAllContractsRaw(today = todayIsoDate()): Array<Contract> {
  const db = getDb()
  const rows = db
    .prepare('SELECT * FROM contracts ORDER BY updated_at DESC, created_at DESC')
    .all() as Array<ContractRow>
  const plansMap = loadPlansGrouped(today)
  return rows.map((r) => mapContractRow(r, plansMap.get(r.id) ?? [], today, true))
}

export interface ListContractsQuery {
  direction?: ContractDirection | 'all'
  status?: ContractFilterStatus
  category?: ContractCategory | 'all'
  keyword?: string
  expiringDays?: number
  today?: string
}

export function listContractsForUser(
  user: AuthUser,
  query: ListContractsQuery = {},
): { items: Array<Contract>; kpi: DashboardKpi; total: number } {
  const { filtered, kpi } = filterContractsForUser(user, query)
  return {
    items: filtered.map(({ plans: _plans, ...rest }) => rest),
    kpi,
    total: filtered.length,
  }
}

export function listContractsWithPlansForExport(
  user: AuthUser,
  query: ListContractsQuery = {},
): Array<Contract> {
  return filterContractsForUser(user, query).filtered
}

function filterContractsForUser(
  user: AuthUser,
  query: ListContractsQuery = {},
): { filtered: Array<Contract>; kpi: DashboardKpi } {
  const today = query.today ?? todayIsoDate()
  const allVisible = listAllContractsRaw(today).filter((c) =>
    canViewContract(user, c),
  )

  const kpi = computeDashboardKpi(allVisible)

  const kw = query.keyword?.trim().toLowerCase() ?? ''
  const filtered = allVisible.filter((c) => {
    if (query.direction && query.direction !== 'all' && c.direction !== query.direction) {
      return false
    }
    if (query.category && query.category !== 'all' && c.category !== query.category) {
      return false
    }
    if (query.status && query.status !== 'all') {
      if (query.status === 'expiring_soon') {
        const within30 =
          c.status === 'active' &&
          c.metrics.daysUntilExpiry !== null &&
          c.metrics.daysUntilExpiry >= 0 &&
          c.metrics.daysUntilExpiry <= (query.expiringDays ?? 30)
        if (!within30 && !c.metrics.isExpiringSoon) return false
      } else if (query.status === 'overdue') {
        if (!c.metrics.hasOverduePlan && !c.metrics.isExpired) return false
      } else if (c.status !== query.status) {
        return false
      }
    }
    if (kw) {
      const hay = [
        c.contractNo,
        c.title,
        c.counterpartyName,
        c.counterpartyContact,
        c.ourEntity,
        c.ownerName,
        c.projectName,
      ]
        .join(' ')
        .toLowerCase()
      if (!hay.includes(kw)) return false
    }
    return true
  })

  return { filtered, kpi }
}

export function getContractById(
  id: string,
  today = todayIsoDate(),
): Contract | null {
  const db = getDb()
  const row = db
    .prepare('SELECT * FROM contracts WHERE id = ?')
    .get(id) as ContractRow | undefined
  if (!row) return null
  const planRows = db
    .prepare(
      'SELECT * FROM payment_plans WHERE contract_id = ? ORDER BY sort_order ASC, planned_date ASC, created_at ASC',
    )
    .all(id) as Array<PlanRow>
  const plans = planRows.map((r) => mapPlanRow(r, today))
  return mapContractRow(row, plans, today, true)
}

export interface CreateContractInput {
  contractNo?: string
  title: string
  direction: ContractDirection
  category: ContractCategory
  status?: ContractStatus
  counterpartyName: string
  counterpartyContact?: string
  ourEntity?: string
  currency?: CurrencyCode
  totalAmount?: number
  signDate?: string
  startDate?: string
  endDate?: string | null
  autoRenew?: boolean
  remindDaysBefore?: number
  ownerId?: number
  ownerName?: string
  ownerAvatar?: string
  ccUserIds?: Array<number>
  ccUsers?: Array<UserLite>
  projectId?: number | null
  projectName?: string
  notes?: string
  attachments?: Array<UploadedFileRef>
  renewedFromId?: string | null
  renewedFromNo?: string | null
  plans?: Array<{
    stageName: string
    plannedAmount: number
    plannedDate: string
    invoiceStatus?: InvoiceStatus
    notes?: string
  }>
}

export function createContract(
  input: CreateContractInput,
  actor: AuthUser,
): Contract {
  const db = getDb()
  const id = `ctr_${crypto.randomBytes(8).toString('hex')}`
  const nowIso = new Date().toISOString()
  const today = todayIsoDate()
  const contractNo = input.contractNo?.trim() || nextContractNo()

  const dup = db
    .prepare('SELECT 1 FROM contracts WHERE contract_no = ?')
    .get(contractNo)
  if (dup) {
    throw new Error(`合同编号 ${contractNo} 已存在`)
  }

  const ccUserIds = (input.ccUserIds ?? [])
    .map((n) => Number(n))
    .filter((n) => Number.isInteger(n) && n > 0)
  const ccUsers = input.ccUsers ?? []

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO contracts (
        id, contract_no, title, direction, category, status,
        counterparty_name, counterparty_contact, our_entity,
        currency, total_amount, sign_date, start_date, end_date,
        auto_renew, remind_days_before,
        owner_id, owner_name, owner_avatar,
        cc_user_ids_json, cc_users_json,
        project_id, project_name, notes, attachments_json,
        renewed_from_id, renewed_from_no,
        created_by, created_at, updated_at
      ) VALUES (
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?,
        ?, ?, ?,
        ?, ?,
        ?, ?, ?, ?,
        ?, ?,
        ?, ?, ?
      )`,
    ).run(
      id,
      contractNo,
      input.title.trim(),
      input.direction,
      input.category,
      input.status ?? 'active',
      input.counterpartyName.trim(),
      (input.counterpartyContact ?? '').trim(),
      (input.ourEntity ?? '').trim(),
      input.currency ?? 'CNY',
      input.direction === 'framework'
        ? 0
        : Math.max(0, roundMoney(input.totalAmount ?? 0)),
      input.signDate ?? today,
      input.startDate ?? today,
      input.endDate?.trim() ? input.endDate.trim() : null,
      input.autoRenew ? 1 : 0,
      Math.max(1, Math.min(365, Math.round(input.remindDaysBefore ?? 30))),
      input.ownerId && input.ownerId > 0 ? input.ownerId : actor.userid,
      input.ownerName?.trim() || actor.nickname,
      input.ownerAvatar ?? actor.avatar ?? '',
      JSON.stringify([...new Set(ccUserIds)]),
      JSON.stringify(ccUsers),
      input.projectId && input.projectId > 0 ? input.projectId : null,
      (input.projectName ?? '').trim(),
      (input.notes ?? '').trim(),
      JSON.stringify(input.attachments ?? []),
      input.renewedFromId ?? null,
      input.renewedFromNo ?? null,
      actor.userid,
      nowIso,
      nowIso,
    )

    if (Array.isArray(input.plans) && input.plans.length > 0) {
      const stmt = db.prepare(
        `INSERT INTO payment_plans (
          id, contract_id, stage_name, planned_amount, planned_date,
          status, actual_date, actual_amount,
          invoice_status, invoice_no, voucher_attachments_json, notes,
          sort_order, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'pending', NULL, NULL, ?, '', '[]', ?, ?, ?, ?)`,
      )
      input.plans.forEach((p, idx) => {
        stmt.run(
          `pln_${crypto.randomBytes(8).toString('hex')}`,
          id,
          p.stageName.trim(),
          Math.max(0, roundMoney(p.plannedAmount)),
          p.plannedDate,
          p.invoiceStatus ?? 'unbilled',
          (p.notes ?? '').trim(),
          idx + 1,
          nowIso,
          nowIso,
        )
      })
    }
  })

  tx()
  return getContractById(id)!
}

export type UpdateContractInput = Partial<Omit<CreateContractInput, 'plans'>>

export function updateContract(
  id: string,
  patch: UpdateContractInput,
): Contract | null {
  const existing = getContractById(id)
  if (!existing) return null

  const db = getDb()
  const nextNo = patch.contractNo?.trim() || existing.contractNo
  if (nextNo !== existing.contractNo) {
    const dup = db
      .prepare('SELECT 1 FROM contracts WHERE contract_no = ? AND id != ?')
      .get(nextNo, id)
    if (dup) {
      throw new Error(`合同编号 ${nextNo} 已被其他合同占用`)
    }
  }

  const nextDirection = patch.direction ?? existing.direction
  const nextAmount =
    nextDirection === 'framework'
      ? 0
      : patch.totalAmount !== undefined
        ? Math.max(0, roundMoney(patch.totalAmount))
        : existing.totalAmount

  const ccUserIds =
    patch.ccUserIds !== undefined
      ? [
          ...new Set(
            patch.ccUserIds
              .map((n) => Number(n))
              .filter((n) => Number.isInteger(n) && n > 0),
          ),
        ]
      : existing.ccUserIds

  const nowIso = new Date().toISOString()

  db.prepare(
    `UPDATE contracts SET
      contract_no = ?,
      title = ?,
      direction = ?,
      category = ?,
      status = ?,
      counterparty_name = ?,
      counterparty_contact = ?,
      our_entity = ?,
      currency = ?,
      total_amount = ?,
      sign_date = ?,
      start_date = ?,
      end_date = ?,
      auto_renew = ?,
      remind_days_before = ?,
      owner_id = ?,
      owner_name = ?,
      owner_avatar = ?,
      cc_user_ids_json = ?,
      cc_users_json = ?,
      project_id = ?,
      project_name = ?,
      notes = ?,
      attachments_json = ?,
      updated_at = ?
     WHERE id = ?`,
  ).run(
    nextNo,
    patch.title !== undefined ? patch.title.trim() : existing.title,
    nextDirection,
    patch.category ?? existing.category,
    patch.status ?? existing.status,
    patch.counterpartyName !== undefined
      ? patch.counterpartyName.trim()
      : existing.counterpartyName,
    patch.counterpartyContact !== undefined
      ? patch.counterpartyContact.trim()
      : existing.counterpartyContact,
    patch.ourEntity !== undefined ? patch.ourEntity.trim() : existing.ourEntity,
    patch.currency ?? existing.currency,
    nextAmount,
    patch.signDate !== undefined ? patch.signDate : existing.signDate,
    patch.startDate !== undefined ? patch.startDate : existing.startDate,
    patch.endDate !== undefined
      ? patch.endDate?.trim() || null
      : existing.endDate,
    patch.autoRenew !== undefined
      ? patch.autoRenew
        ? 1
        : 0
      : existing.autoRenew
        ? 1
        : 0,
    patch.remindDaysBefore !== undefined
      ? Math.max(1, Math.min(365, Math.round(patch.remindDaysBefore)))
      : existing.remindDaysBefore,
    patch.ownerId !== undefined ? patch.ownerId : existing.ownerId,
    patch.ownerName !== undefined ? patch.ownerName.trim() : existing.ownerName,
    patch.ownerAvatar !== undefined ? patch.ownerAvatar : existing.ownerAvatar,
    JSON.stringify(ccUserIds),
    JSON.stringify(patch.ccUsers !== undefined ? patch.ccUsers : existing.ccUsers),
    patch.projectId !== undefined ? patch.projectId : existing.projectId,
    patch.projectName !== undefined
      ? patch.projectName.trim()
      : existing.projectName,
    patch.notes !== undefined ? patch.notes.trim() : existing.notes,
    JSON.stringify(
      patch.attachments !== undefined ? patch.attachments : existing.attachments,
    ),
    nowIso,
    id,
  )

  return getContractById(id)
}

export function deleteContract(id: string): boolean {
  const db = getDb()
  const res = db.prepare('DELETE FROM contracts WHERE id = ?').run(id)
  return res.changes > 0
}

/** 一键续签：复制原合同生成新合同并顺延周期 */
export function renewContract(
  sourceId: string,
  actor: AuthUser,
  options?: {
    startDate?: string
    endDate?: string
    totalAmount?: number
    today?: string
  },
): Contract | null {
  const source = getContractById(sourceId)
  if (!source) return null

  const today = options?.today ?? todayIsoDate()
  const dates = computeRenewalDates(source.startDate, source.endDate, today)
  const startDate = options?.startDate || dates.startDate
  const endDate = options?.endDate || dates.endDate
  const totalAmount =
    options?.totalAmount !== undefined ? options.totalAmount : source.totalAmount

  const baseTitle = source.title.replace(/（续签\d*）$/, '')
  const newTitle = `${baseTitle}（续签）`

  const plans =
    source.direction !== 'framework' && totalAmount > 0
      ? [
          {
            stageName: '续签首期款项',
            plannedAmount: totalAmount,
            plannedDate: startDate,
            invoiceStatus: 'unbilled' as InvoiceStatus,
            notes: `由合同 ${source.contractNo} 续签生成`,
          },
        ]
      : []

  return createContract(
    {
      title: newTitle,
      direction: source.direction,
      category: source.category,
      status: 'active',
      counterpartyName: source.counterpartyName,
      counterpartyContact: source.counterpartyContact,
      ourEntity: source.ourEntity,
      currency: source.currency,
      totalAmount,
      signDate: today,
      startDate,
      endDate,
      autoRenew: source.autoRenew,
      remindDaysBefore: source.remindDaysBefore,
      ownerId: source.ownerId,
      ownerName: source.ownerName,
      ownerAvatar: source.ownerAvatar,
      ccUserIds: source.ccUserIds,
      ccUsers: source.ccUsers,
      projectId: source.projectId,
      projectName: source.projectName,
      notes: source.notes,
      renewedFromId: source.id,
      renewedFromNo: source.contractNo,
      plans,
    },
    actor,
  )
}

// ---- Payment Plans ----

export interface CreatePlanInput {
  stageName: string
  plannedAmount: number
  plannedDate: string
  invoiceStatus?: InvoiceStatus
  invoiceNo?: string
  notes?: string
  sortOrder?: number
}

export function createPaymentPlan(
  contractId: string,
  input: CreatePlanInput,
): PaymentPlan | null {
  const db = getDb()
  const exists = db
    .prepare('SELECT id FROM contracts WHERE id = ?')
    .get(contractId)
  if (!exists) return null

  const id = `pln_${crypto.randomBytes(8).toString('hex')}`
  const nowIso = new Date().toISOString()
  const maxOrder = (
    db
      .prepare(
        'SELECT COALESCE(MAX(sort_order), 0) AS m FROM payment_plans WHERE contract_id = ?',
      )
      .get(contractId) as { m: number }
  ).m

  db.prepare(
    `INSERT INTO payment_plans (
      id, contract_id, stage_name, planned_amount, planned_date,
      status, actual_date, actual_amount,
      invoice_status, invoice_no, voucher_attachments_json, notes,
      sort_order, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 'pending', NULL, NULL, ?, ?, '[]', ?, ?, ?, ?)`,
  ).run(
    id,
    contractId,
    input.stageName.trim(),
    Math.max(0, roundMoney(input.plannedAmount)),
    input.plannedDate,
    input.invoiceStatus ?? 'unbilled',
    (input.invoiceNo ?? '').trim(),
    (input.notes ?? '').trim(),
    input.sortOrder ?? maxOrder + 1,
    nowIso,
    nowIso,
  )

  db.prepare('UPDATE contracts SET updated_at = ? WHERE id = ?').run(
    nowIso,
    contractId,
  )

  const row = db
    .prepare('SELECT * FROM payment_plans WHERE id = ?')
    .get(id) as PlanRow
  return mapPlanRow(row, todayIsoDate())
}

export interface UpdatePlanInput {
  stageName?: string
  plannedAmount?: number
  plannedDate?: string
  status?: PaymentPlanStatus
  actualDate?: string | null
  actualAmount?: number | null
  invoiceStatus?: InvoiceStatus
  invoiceNo?: string
  voucherAttachments?: Array<UploadedFileRef>
  notes?: string
}

export function getPaymentPlanById(
  planId: string,
  today = todayIsoDate(),
): PaymentPlan | null {
  const db = getDb()
  const row = db
    .prepare('SELECT * FROM payment_plans WHERE id = ?')
    .get(planId) as PlanRow | undefined
  return row ? mapPlanRow(row, today) : null
}

export function updatePaymentPlan(
  planId: string,
  patch: UpdatePlanInput,
): PaymentPlan | null {
  const db = getDb()
  const row = db
    .prepare('SELECT * FROM payment_plans WHERE id = ?')
    .get(planId) as PlanRow | undefined
  if (!row) return null

  const existing = mapPlanRow(row, todayIsoDate())
  const nowIso = new Date().toISOString()

  const nextStatus = patch.status ?? existing.status
  let nextActualDate =
    patch.actualDate !== undefined ? patch.actualDate : existing.actualDate
  let nextActualAmount =
    patch.actualAmount !== undefined
      ? patch.actualAmount !== null
        ? Math.max(0, roundMoney(patch.actualAmount))
        : null
      : existing.actualAmount

  if (nextStatus === 'paid') {
    if (!nextActualDate) nextActualDate = todayIsoDate()
    if (nextActualAmount === null) {
      nextActualAmount = patch.plannedAmount ?? existing.plannedAmount
    }
  } else if (patch.status === 'pending') {
    nextActualDate = null
    nextActualAmount = null
  }

  db.prepare(
    `UPDATE payment_plans SET
      stage_name = ?,
      planned_amount = ?,
      planned_date = ?,
      status = ?,
      actual_date = ?,
      actual_amount = ?,
      invoice_status = ?,
      invoice_no = ?,
      voucher_attachments_json = ?,
      notes = ?,
      updated_at = ?
     WHERE id = ?`,
  ).run(
    patch.stageName !== undefined ? patch.stageName.trim() : existing.stageName,
    patch.plannedAmount !== undefined
      ? Math.max(0, roundMoney(patch.plannedAmount))
      : existing.plannedAmount,
    patch.plannedDate !== undefined ? patch.plannedDate : existing.plannedDate,
    nextStatus,
    nextActualDate,
    nextActualAmount,
    patch.invoiceStatus ?? existing.invoiceStatus,
    patch.invoiceNo !== undefined ? patch.invoiceNo.trim() : existing.invoiceNo,
    JSON.stringify(
      patch.voucherAttachments !== undefined
        ? patch.voucherAttachments
        : existing.voucherAttachments,
    ),
    patch.notes !== undefined ? patch.notes.trim() : existing.notes,
    nowIso,
    planId,
  )

  db.prepare('UPDATE contracts SET updated_at = ? WHERE id = ?').run(
    nowIso,
    existing.contractId,
  )

  return getPaymentPlanById(planId)
}

export function deletePaymentPlan(planId: string): boolean {
  const db = getDb()
  const row = db
    .prepare('SELECT contract_id FROM payment_plans WHERE id = ?')
    .get(planId) as { contract_id: string } | undefined
  if (!row) return false
  const res = db.prepare('DELETE FROM payment_plans WHERE id = ?').run(planId)
  if (res.changes > 0) {
    db.prepare('UPDATE contracts SET updated_at = ? WHERE id = ?').run(
      new Date().toISOString(),
      row.contract_id,
    )
  }
  return res.changes > 0
}

export interface ListPlansQuery {
  direction?: ContractDirection | 'all'
  status?: PaymentPlanEffectiveStatus | 'all'
  keyword?: string
  today?: string
}

export function listPaymentPlansForUser(
  user: AuthUser,
  query: ListPlansQuery = {},
): Array<PaymentPlanWithContract> {
  const today = query.today ?? todayIsoDate()
  const contracts = listAllContractsRaw(today).filter(
    (c) => canViewContract(user, c) && c.status !== 'terminated',
  )

  const kw = query.keyword?.trim().toLowerCase() ?? ''
  const result: Array<PaymentPlanWithContract> = []

  for (const c of contracts) {
    if (
      query.direction &&
      query.direction !== 'all' &&
      c.direction !== query.direction
    ) {
      continue
    }
    for (const p of c.plans ?? []) {
      if (
        query.status &&
        query.status !== 'all' &&
        p.effectiveStatus !== query.status
      ) {
        continue
      }
      if (kw) {
        const hay = [
          c.contractNo,
          c.title,
          c.counterpartyName,
          p.stageName,
          p.invoiceNo,
          c.ownerName,
        ]
          .join(' ')
          .toLowerCase()
        if (!hay.includes(kw)) continue
      }
      result.push({
        ...p,
        contractNo: c.contractNo,
        contractTitle: c.title,
        direction: c.direction,
        counterpartyName: c.counterpartyName,
        currency: c.currency,
        ownerId: c.ownerId,
        ownerName: c.ownerName,
      })
    }
  }

  result.sort((a, b) => {
    const rank = (s: PaymentPlanEffectiveStatus) =>
      s === 'overdue' ? 0 : s === 'pending' ? 1 : 2
    const rd = rank(a.effectiveStatus) - rank(b.effectiveStatus)
    if (rd !== 0) return rd
    return a.plannedDate.localeCompare(b.plannedDate)
  })

  return result
}

/** 统计某位用户的角标预警数：该用户负责（或管理员全部）的逾期节点数 + 即将到期合同数 */
export function countUserAlertBadge(
  userid: number,
  isAdmin: boolean,
  today = todayIsoDate(),
): number {
  const contracts = listAllContractsRaw(today)
  let count = 0
  for (const c of contracts) {
    if (c.status !== 'active') continue
    const relevant =
      isAdmin || c.ownerId === userid || c.ccUserIds.includes(userid)
    if (!relevant) continue
    count += c.metrics.overduePlanCount
    if (c.metrics.isExpiringSoon || c.metrics.isExpired) {
      count += 1
    }
  }
  return count
}

export function getKnownOwnerAndCcIds(): Array<number> {
  const contracts = listAllContractsRaw()
  const ids = new Set<number>()
  for (const c of contracts) {
    if (c.ownerId > 0) ids.add(c.ownerId)
    for (const cc of c.ccUserIds) {
      if (cc > 0) ids.add(cc)
    }
  }
  return Array.from(ids)
}

/** 生成 UTF-8 BOM CSV 供 Excel 直接打开不乱码 */
export function buildContractsCsv(contracts: Array<Contract>): string {
  const dirLabel: Record<ContractDirection, string> = {
    receivable: '收款合同',
    payable: '付款合同',
    framework: '无金额协议',
  }
  const catLabel: Record<ContractCategory, string> = {
    sales: '销售交付',
    maintenance: '年度运维',
    cloud_saas: '云与软件订阅',
    procurement: '采购外包',
    lease_admin: '房租行政',
    nda: 'NDA 协议',
  }
  const stLabel: Record<ContractStatus, string> = {
    draft: '草稿',
    active: '履约中',
    completed: '已完成',
    terminated: '已终止',
  }

  const esc = (v: unknown) => {
    const s = String(v ?? '')
    return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s
  }

  const headers = [
    '合同编号',
    '合同名称',
    '收付方向',
    '合同分类',
    '状态',
    '相对方名称',
    '相对方联系人',
    '我方签约主体',
    '币种',
    '含税总额',
    '已收/付金额',
    '待收/付金额',
    '履约进度(%)',
    '逾期节点数',
    '签订日期',
    '生效日期',
    '到期日期',
    '自动续约',
    '负责人',
    '关联项目',
    '备注',
  ]

  const lines = [headers.map(esc).join(',')]
  for (const c of contracts) {
    lines.push(
      [
        c.contractNo,
        c.title,
        dirLabel[c.direction],
        catLabel[c.category],
        stLabel[c.status],
        c.counterpartyName,
        c.counterpartyContact,
        c.ourEntity,
        c.currency,
        c.totalAmount,
        c.metrics.paidAmount,
        c.metrics.unpaidAmount,
        c.metrics.progressPercent,
        c.metrics.overduePlanCount,
        c.signDate,
        c.startDate,
        c.endDate ?? '长期有效',
        c.autoRenew ? '是' : '否',
        c.ownerName,
        c.projectName,
        c.notes,
      ]
        .map(esc)
        .join(','),
    )
  }

  return `\uFEFF${lines.join('\r\n')}`
}

function displayWidth(value: unknown): number {
  const str = String(value ?? '')
  let w = 0
  for (const ch of str) {
    w += ch.charCodeAt(0) > 255 ? 2 : 1
  }
  return w
}

function autoCols(aoa: Array<Array<unknown>>): Array<{ wch: number }> {
  const colCount = aoa[0]?.length ?? 0
  return Array.from({ length: colCount }, (_, colIdx) => {
    let maxW = 0
    for (const row of aoa) {
      const w = displayWidth(row[colIdx])
      if (w > maxW) maxW = w
    }
    return { wch: Math.min(48, Math.max(10, maxW + 3)) }
  })
}

/**
 * 使用 SheetJS（xlsx）生成真正的 .xlsx 二进制工作簿：
 * - 工作表 1「合同台账」
 * - 工作表 2「收付款计划」
 */
export async function buildContractsXlsx(
  contracts: Array<Contract>,
): Promise<Buffer> {
  const dirLabel: Record<ContractDirection, string> = {
    receivable: '收款合同',
    payable: '付款合同',
    framework: '无金额协议',
  }
  const catLabel: Record<ContractCategory, string> = {
    sales: '销售交付',
    maintenance: '年度运维',
    cloud_saas: '云与软件订阅',
    procurement: '采购外包',
    lease_admin: '房租行政',
    nda: 'NDA 协议',
  }
  const stLabel: Record<ContractStatus, string> = {
    draft: '草稿',
    active: '履约中',
    completed: '已完成',
    terminated: '已终止',
  }
  const planStLabel: Record<PaymentPlanEffectiveStatus, string> = {
    pending: '待收付',
    paid: '已完成',
    overdue: '已逾期',
  }
  const invLabel: Record<InvoiceStatus, string> = {
    unbilled: '未开票',
    billed: '已开票',
    not_required: '无需开票',
  }

  const contractAoa: Array<Array<string | number>> = [
    [
      '合同编号',
      '合同名称',
      '方向',
      '分类',
      '相对方',
      '签约主体',
      '币种',
      '含税总额',
      '已收付金额',
      '待收付金额',
      '履约进度',
      '签订日',
      '生效日',
      '到期日',
      '状态',
      '自动续约',
      '负责人',
      '关联项目',
    ],
  ]

  const planAoa: Array<Array<string | number>> = [
    [
      '合同编号',
      '合同名称',
      '期数/说明',
      '方向',
      '计划金额',
      '实收付金额',
      '计划日期',
      '实收付日期',
      '状态',
      '开票状态',
      '发票/回单号',
    ],
  ]

  for (const c of contracts) {
    const derivedStatus =
      c.status === 'active' && (c.metrics.hasOverduePlan || c.metrics.isExpired)
        ? '已逾期'
        : c.status === 'active' && c.metrics.isExpiringSoon
          ? '即将到期'
          : stLabel[c.status]

    contractAoa.push([
      c.contractNo,
      c.title,
      dirLabel[c.direction],
      catLabel[c.category],
      c.counterpartyName,
      c.ourEntity,
      c.currency,
      c.totalAmount,
      c.metrics.paidAmount,
      c.metrics.unpaidAmount,
      `${c.metrics.progressPercent}%`,
      c.signDate,
      c.startDate,
      c.endDate ?? '长期有效',
      derivedStatus,
      c.autoRenew ? '是' : '否',
      c.ownerName,
      c.projectName,
    ])

    for (const p of c.plans ?? []) {
      planAoa.push([
        c.contractNo,
        c.title,
        p.stageName,
        dirLabel[c.direction],
        p.plannedAmount,
        p.actualAmount !== null ? p.actualAmount : '',
        p.plannedDate,
        p.actualDate ?? '',
        planStLabel[p.effectiveStatus],
        invLabel[p.invoiceStatus],
        p.invoiceNo,
      ])
    }
  }

  const mod = (await import('xlsx')) as unknown as Record<string, unknown>
  const XLSX = (mod.default ?? mod) as typeof import('xlsx')

  const wb = XLSX.utils.book_new()

  const wsContracts = XLSX.utils.aoa_to_sheet(contractAoa)
  wsContracts['!cols'] = autoCols(contractAoa)
  XLSX.utils.book_append_sheet(wb, wsContracts, '合同台账')

  const wsPlans = XLSX.utils.aoa_to_sheet(planAoa)
  wsPlans['!cols'] = autoCols(planAoa)
  XLSX.utils.book_append_sheet(wb, wsPlans, '收付款计划')

  const out = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
  return Buffer.from(out)
}
