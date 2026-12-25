import type {
  Contract,
  ContractSummaryMetrics,
  DashboardKpi,
  PaymentPlan,
  PaymentPlanEffectiveStatus,
  PaymentPlanStatus,
} from '#/lib/types'

const DAY_MS = 24 * 60 * 60 * 1000

/** 将 YYYY-MM-DD 解析为 UTC 当日 00:00:00 的时间戳，避免本地时区偏移 */
export function parseIsoDateUtc(dateStr?: string | null): number | null {
  if (!dateStr) return null
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr.trim())
  if (!m) return null
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
}

export function formatUtcDate(ms: number): string {
  const d = new Date(ms)
  const y = d.getUTCFullYear()
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function todayIsoDate(nowMs = Date.now()): string {
  // 使用东八区/本地日期均可；若传入 nowMs，按 UTC+8 偏移对齐中国企业日期语义，或本地日期
  const d = new Date(nowMs)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function diffDaysBetween(fromDate: string, toDate: string): number | null {
  const a = parseIsoDateUtc(fromDate)
  const b = parseIsoDateUtc(toDate)
  if (a === null || b === null) return null
  return Math.round((b - a) / DAY_MS)
}

export function addDaysToIsoDate(dateStr: string, days: number): string {
  const base = parseIsoDateUtc(dateStr) ?? Date.now()
  return formatUtcDate(base + days * DAY_MS)
}

export function computePlanStatus(
  plan: { status: PaymentPlanStatus; plannedDate: string },
  today: string,
): { effectiveStatus: PaymentPlanEffectiveStatus; daysOverdue: number } {
  if (plan.status === 'paid') {
    return { effectiveStatus: 'paid', daysOverdue: 0 }
  }
  const diff = diffDaysBetween(today, plan.plannedDate)
  if (diff !== null && diff < 0) {
    return { effectiveStatus: 'overdue', daysOverdue: Math.abs(diff) }
  }
  return { effectiveStatus: 'pending', daysOverdue: 0 }
}

export function computeContractMetrics(
  contract: {
    status: Contract['status']
    direction: Contract['direction']
    totalAmount: number
    endDate: string | null
    remindDaysBefore: number
  },
  plans: Array<Pick<PaymentPlan, 'status' | 'plannedAmount' | 'actualAmount' | 'plannedDate'>>,
  today: string,
): ContractSummaryMetrics {
  const daysUntilExpiry = contract.endDate
    ? diffDaysBetween(today, contract.endDate)
    : null

  const remindDays = Math.max(1, Number(contract.remindDaysBefore) || 30)
  const isActive = contract.status === 'active'
  const isExpired = isActive && daysUntilExpiry !== null && daysUntilExpiry < 0
  const isExpiringSoon =
    isActive &&
    daysUntilExpiry !== null &&
    daysUntilExpiry >= 0 &&
    daysUntilExpiry <= remindDays

  let plannedTotal = 0
  let paidAmount = 0
  let overduePlanCount = 0
  let overdueAmount = 0
  let paidPlanCount = 0

  for (const p of plans) {
    const planned = Number(p.plannedAmount) || 0
    plannedTotal += planned
    if (p.status === 'paid') {
      paidPlanCount += 1
      paidAmount += p.actualAmount !== null && p.actualAmount !== undefined
        ? Number(p.actualAmount) || 0
        : planned
    } else if (isActive) {
      const st = computePlanStatus(p, today)
      if (st.effectiveStatus === 'overdue') {
        overduePlanCount += 1
        overdueAmount += planned
      }
    }
  }

  const baseAmount =
    contract.totalAmount > 0 ? contract.totalAmount : plannedTotal
  const unpaidAmount = Math.max(0, roundMoney(baseAmount - paidAmount))
  const progressPercent =
    baseAmount > 0
      ? Math.min(100, Math.round((paidAmount / baseAmount) * 100))
      : contract.status === 'completed'
        ? 100
        : 0

  return {
    daysUntilExpiry,
    isExpiringSoon,
    isExpired,
    hasOverduePlan: overduePlanCount > 0,
    overduePlanCount,
    overdueAmount: roundMoney(overdueAmount),
    plannedTotal: roundMoney(plannedTotal),
    paidAmount: roundMoney(paidAmount),
    unpaidAmount,
    progressPercent,
    planCount: plans.length,
    paidPlanCount,
  }
}

export function roundMoney(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100
}

export function computeDashboardKpi(
  contracts: Array<Contract>,
): DashboardKpi {
  let receivableTotal = 0
  let receivablePaid = 0
  let receivablePending = 0
  let payableTotal = 0
  let payablePaid = 0
  let payablePending = 0
  let overduePlanCount = 0
  let overdueAmount = 0
  let expiring30Count = 0
  let activeContracts = 0

  for (const c of contracts) {
    if (c.status === 'terminated' || c.status === 'draft') continue
    if (c.status === 'active') activeContracts += 1

    if (c.direction === 'receivable') {
      receivableTotal += c.totalAmount
      receivablePaid += c.metrics.paidAmount
      receivablePending += c.metrics.unpaidAmount
    } else if (c.direction === 'payable') {
      payableTotal += c.totalAmount
      payablePaid += c.metrics.paidAmount
      payablePending += c.metrics.unpaidAmount
    }

    if (c.status === 'active') {
      overduePlanCount += c.metrics.overduePlanCount
      overdueAmount += c.metrics.overdueAmount
      if (
        c.metrics.daysUntilExpiry !== null &&
        c.metrics.daysUntilExpiry >= 0 &&
        c.metrics.daysUntilExpiry <= 30
      ) {
        expiring30Count += 1
      }
    }
  }

  return {
    receivableTotal: roundMoney(receivableTotal),
    receivablePaid: roundMoney(receivablePaid),
    receivablePending: roundMoney(receivablePending),
    payableTotal: roundMoney(payableTotal),
    payablePaid: roundMoney(payablePaid),
    payablePending: roundMoney(payablePending),
    overduePlanCount,
    overdueAmount: roundMoney(overdueAmount),
    expiring30Count,
    totalContracts: contracts.length,
    activeContracts,
  }
}

/** 计算续签新合同的起止日期：默认接续原到期日次日，时长与原合同一致（默认 365 天） */
export function computeRenewalDates(
  startDate: string,
  endDate: string | null,
  today: string,
): { startDate: string; endDate: string } {
  const durationDays =
    endDate && startDate
      ? Math.max(30, diffDaysBetween(startDate, endDate) ?? 365)
      : 365
  const nextStart = endDate ? addDaysToIsoDate(endDate, 1) : today
  const nextEnd = addDaysToIsoDate(nextStart, durationDays)
  return { startDate: nextStart, endDate: nextEnd }
}

/** 根据剩余到期天数与提醒梯度（如 [30, 15, 7]），返回应触发的梯度标识 */
export function matchExpiryAlertTier(
  daysUntilExpiry: number | null,
  remindDaysBefore: number,
  tiers: Array<number> = [30, 15, 7],
): string | null {
  if (daysUntilExpiry === null) return null
  if (daysUntilExpiry < 0) return 'expired'
  const maxRemind = Math.max(1, remindDaysBefore)
  if (daysUntilExpiry > maxRemind) return null

  const sortedTiers = [...new Set([...tiers, maxRemind])]
    .filter((t) => t > 0 && t <= maxRemind)
    .sort((a, b) => a - b)

  for (const tier of sortedTiers) {
    if (daysUntilExpiry <= tier) {
      return `d${tier}`
    }
  }
  return null
}

/** 逾期分期计划的梯度去重：逾期第 1 天、第 7 天、第 30 天各推一次，防止每日轰炸 */
export function matchOverduePlanTier(daysOverdue: number): string | null {
  if (daysOverdue <= 0) return null
  if (daysOverdue >= 30) return 'd30'
  if (daysOverdue >= 7) return 'd7'
  return 'd1'
}

export function formatMoney(
  amount: number,
  currency = 'CNY',
  compact = false,
): string {
  const symbols: Record<string, string> = {
    CNY: '¥',
    USD: '$',
    HKD: 'HK$',
    EUR: '€',
    JPY: '¥',
  }
  const sym = symbols[currency] ?? `${currency} `
  const val = Number(amount) || 0
  if (compact && Math.abs(val) >= 10_000) {
    return `${sym}${(val / 10_000).toFixed(2).replace(/\.00$/, '')}万`
  }
  return `${sym}${val.toLocaleString('zh-CN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`
}
