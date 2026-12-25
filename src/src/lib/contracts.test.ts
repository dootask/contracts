import { beforeEach, describe, expect, it } from 'vitest'
import { resetDbForTesting } from '#/lib/db'
import {
  computeContractMetrics,
  computeDashboardKpi,
  computePlanStatus,
  computeRenewalDates,
  matchExpiryAlertTier,
  matchOverduePlanTier,
} from '#/lib/domain'
import {
  setBadgeSetterForTesting,
  setNotifySenderForTesting,
  setTokenVerifierForTesting,
} from '#/lib/dootask-server'
import {
  handleCreateContract,
  handleDownloadByToken,
  handleExportContracts,
  handleGetContract,
  handleListContracts,
  handleUpdateContract,
} from '#/lib/handlers/contracts'
import { runAlertScan } from '#/lib/notifications'
import {
  buildContractsCsv,
  buildContractsXlsx,
  countUserAlertBadge,
  createContract,
  createPaymentPlan,
  getContractById,
  listContractsForUser,
  listContractsWithPlansForExport,
  listPaymentPlansForUser,
  renewContract,
  updatePaymentPlan,
} from '#/lib/repo/contracts'
import { saveUploadedFile } from '#/lib/uploads'
import type { AuthUser } from '#/lib/types'

const ADMIN: AuthUser = {
  userid: 1,
  nickname: '财务管理员',
  isAdmin: true,
}

const MEMBER_A: AuthUser = {
  userid: 10,
  nickname: '销售A',
  isAdmin: false,
}

const MEMBER_B: AuthUser = {
  userid: 20,
  nickname: '研发B',
  isAdmin: false,
}

describe('contracts domain, repo, permissions, renewal & alerts', () => {
  beforeEach(() => {
    resetDbForTesting({ seed: false })
    setTokenVerifierForTesting(null)
    setNotifySenderForTesting(null)
    setBadgeSetterForTesting(null)
  })

  it('computes contract expiry, overdue plans, and fulfillment progress accurately', () => {
    const today = '2026-06-15'

    const plan1 = computePlanStatus(
      { status: 'paid', plannedDate: '2026-05-01' },
      today,
    )
    expect(plan1).toEqual({ effectiveStatus: 'paid', daysOverdue: 0 })

    const plan2 = computePlanStatus(
      { status: 'pending', plannedDate: '2026-06-05' },
      today,
    )
    expect(plan2).toEqual({ effectiveStatus: 'overdue', daysOverdue: 10 })

    const metrics = computeContractMetrics(
      {
        status: 'active',
        direction: 'receivable',
        totalAmount: 100000,
        endDate: '2026-07-05',
        remindDaysBefore: 30,
      },
      [
        {
          status: 'paid',
          plannedAmount: 30000,
          actualAmount: 30000,
          plannedDate: '2026-05-01',
        },
        {
          status: 'pending',
          plannedAmount: 40000,
          actualAmount: null,
          plannedDate: '2026-06-05',
        },
        {
          status: 'pending',
          plannedAmount: 30000,
          actualAmount: null,
          plannedDate: '2026-07-01',
        },
      ],
      today,
    )

    expect(metrics.daysUntilExpiry).toBe(20)
    expect(metrics.isExpiringSoon).toBe(true)
    expect(metrics.isExpired).toBe(false)
    expect(metrics.hasOverduePlan).toBe(true)
    expect(metrics.overduePlanCount).toBe(1)
    expect(metrics.overdueAmount).toBe(40000)
    expect(metrics.paidAmount).toBe(30000)
    expect(metrics.unpaidAmount).toBe(70000)
    expect(metrics.progressPercent).toBe(30)
  })

  it('aggregates payment plans, recalculates progress on payment recording, and exports CSV', () => {
    const c = createContract(
      {
        title: '企业年度服务合同',
        direction: 'receivable',
        category: 'maintenance',
        counterpartyName: '测试客户有限公司',
        totalAmount: 200000,
        signDate: '2026-01-01',
        startDate: '2026-01-01',
        endDate: '2026-12-31',
        ownerId: ADMIN.userid,
        ownerName: ADMIN.nickname,
        plans: [
          {
            stageName: '第1期 50% 首付款',
            plannedAmount: 100000,
            plannedDate: '2026-01-15',
          },
          {
            stageName: '第2期 50% 尾款',
            plannedAmount: 100000,
            plannedDate: '2026-06-01',
          },
        ],
      },
      ADMIN,
    )

    expect(c.contractNo).toMatch(/^HT-\d{4}-001$/)
    expect(c.plans?.length).toBe(2)

    const p1 = c.plans![0]
    updatePaymentPlan(p1.id, {
      status: 'paid',
      actualDate: '2026-01-14',
      actualAmount: 100000,
      invoiceStatus: 'billed',
      invoiceNo: 'FP-001',
    })

    const extraPlan = createPaymentPlan(c.id, {
      stageName: '补充增项款',
      plannedAmount: 20000,
      plannedDate: '2026-08-01',
    })
    expect(extraPlan).not.toBeNull()

    const refreshed = getContractById(c.id, '2026-06-15')!
    expect(refreshed.metrics.paidAmount).toBe(100000)
    expect(refreshed.metrics.progressPercent).toBe(50)
    expect(refreshed.metrics.overduePlanCount).toBe(1)

    const kpi = computeDashboardKpi([refreshed])
    expect(kpi.receivableTotal).toBe(200000)
    expect(kpi.receivablePaid).toBe(100000)
    expect(kpi.overduePlanCount).toBe(1)
    expect(kpi.overdueAmount).toBe(100000)

    const csv = buildContractsCsv([refreshed])
    expect(csv.startsWith('\uFEFF')).toBe(true)
    expect(csv).toContain(refreshed.contractNo)
    expect(csv).toContain('测试客户有限公司')
  })

  it('renews a contract with extended period and linked source reference', () => {
    const dates = computeRenewalDates('2025-01-01', '2025-12-31', '2025-12-10')
    expect(dates).toEqual({ startDate: '2026-01-01', endDate: '2026-12-31' })

    const original = createContract(
      {
        title: '阿里云服务器托管协议',
        direction: 'payable',
        category: 'cloud_saas',
        counterpartyName: '阿里云',
        totalAmount: 60000,
        startDate: '2025-01-01',
        endDate: '2025-12-31',
        autoRenew: true,
        ownerId: ADMIN.userid,
        ownerName: ADMIN.nickname,
      },
      ADMIN,
    )

    const renewed = renewContract(original.id, ADMIN, { today: '2025-12-20' })!
    expect(renewed).not.toBeNull()
    expect(renewed.id).not.toBe(original.id)
    expect(renewed.contractNo).not.toBe(original.contractNo)
    expect(renewed.renewedFromId).toBe(original.id)
    expect(renewed.renewedFromNo).toBe(original.contractNo)
    expect(renewed.startDate).toBe('2026-01-01')
    expect(renewed.endDate).toBe('2026-12-31')
    expect(renewed.plans?.length).toBe(1)
    expect(renewed.plans?.[0].plannedAmount).toBe(60000)
  })

  it('enforces permission isolation between admins, owners, CC recipients, and other members', async () => {
    const c1 = createContract(
      {
        title: '销售A负责并抄送研发B的合同',
        direction: 'receivable',
        category: 'sales',
        counterpartyName: '客户甲',
        totalAmount: 50000,
        ownerId: MEMBER_A.userid,
        ownerName: MEMBER_A.nickname,
        ccUserIds: [MEMBER_B.userid],
        ccUsers: [{ userid: MEMBER_B.userid, nickname: MEMBER_B.nickname }],
      },
      MEMBER_A,
    )

    createContract(
      {
        title: '管理员私有采购合同',
        direction: 'payable',
        category: 'procurement',
        counterpartyName: '供应商乙',
        totalAmount: 80000,
        ownerId: ADMIN.userid,
        ownerName: ADMIN.nickname,
      },
      ADMIN,
    )

    // 管理员可见全部 2 份
    expect(listContractsForUser(ADMIN).total).toBe(2)
    // 销售A 仅见自己负责的 1 份
    expect(listContractsForUser(MEMBER_A).total).toBe(1)
    // 研发B 仅见抄送自己的 1 份
    expect(listContractsForUser(MEMBER_B).total).toBe(1)
    expect(listPaymentPlansForUser(MEMBER_B).length).toBe(0)

    // HTTP Handler 层权限校验：研发B（仅抄送）可读但不可修改
    setTokenVerifierForTesting(async (tok) => {
      if (tok === 'tok_b') {
        return {
          userid: MEMBER_B.userid,
          nickname: MEMBER_B.nickname,
          identity: [],
        }
      }
      if (tok === 'tok_stranger') {
        return { userid: 99, nickname: '路人', identity: [] }
      }
      return null
    })

    const resBGet = await handleGetContract(
      new Request('http://localhost/api/contracts/' + c1.id, {
        headers: { Authorization: 'Bearer tok_b' },
      }),
      c1.id,
    )
    expect(resBGet.status).toBe(200)

    const resBPatch = await handleUpdateContract(
      new Request('http://localhost/api/contracts/' + c1.id, {
        method: 'PATCH',
        headers: {
          Authorization: 'Bearer tok_b',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ title: '越权修改' }),
      }),
      c1.id,
    )
    expect(resBPatch.status).toBe(403)

    const resStrangerGet = await handleGetContract(
      new Request('http://localhost/api/contracts/' + c1.id, {
        headers: { Authorization: 'Bearer tok_stranger' },
      }),
      c1.id,
    )
    expect(resStrangerGet.status).toBe(403)

    const resStrangerList = await handleListContracts(
      new Request('http://localhost/api/contracts', {
        headers: { Authorization: 'Bearer tok_stranger' },
      }),
    )
    expect(resStrangerList.status).toBe(200)
    const body = (await resStrangerList.json()) as { total: number }
    expect(body.total).toBe(0)
  })

  it('deduplicates expiry & overdue bot alerts across repeated scans and syncs badges', async () => {
    expect(matchExpiryAlertTier(25, 30, [30, 15, 7])).toBe('d30')
    expect(matchExpiryAlertTier(12, 30, [30, 15, 7])).toBe('d15')
    expect(matchExpiryAlertTier(5, 30, [30, 15, 7])).toBe('d7')
    expect(matchExpiryAlertTier(-2, 30, [30, 15, 7])).toBe('expired')
    expect(matchOverduePlanTier(3)).toBe('d1')
    expect(matchOverduePlanTier(9)).toBe('d7')
    expect(matchOverduePlanTier(35)).toBe('d30')

    createContract(
      {
        title: '即将到期且存在逾期回款的合同',
        direction: 'receivable',
        category: 'sales',
        counterpartyName: '星辰科技',
        totalAmount: 100000,
        startDate: '2025-07-01',
        endDate: '2026-06-25', // 距离 2026-06-15 还有 10 天 -> d15
        remindDaysBefore: 30,
        ownerId: MEMBER_A.userid,
        ownerName: MEMBER_A.nickname,
        ccUserIds: [MEMBER_B.userid],
        plans: [
          {
            stageName: '第1期回款',
            plannedAmount: 50000,
            plannedDate: '2026-06-10', // 逾期 5 天 -> d1
          },
        ],
      },
      ADMIN,
    )

    const sentLogs: Array<{ userid: number; text: string }> = []
    const badgeLogs = new Map<number, number>()
    setNotifySenderForTesting(async (userid, text) => {
      sentLogs.push({ userid, text })
      return true
    })
    setBadgeSetterForTesting(async (userid, count) => {
      badgeLogs.set(userid, count)
    })

    // 第一次扫描：触发 1 次到期预警 + 1 次逾期预警，推给 owner + cc 共 4 条消息
    const r1 = await runAlertScan({ today: '2026-06-15' })
    expect(r1.expiryAlerts).toBe(1)
    expect(r1.overdueAlerts).toBe(1)
    expect(sentLogs.length).toBe(4)
    expect(sentLogs[0].text).toContain('open-micro-app')
    expect(badgeLogs.get(MEMBER_A.userid)).toBe(2) // 1 逾期 + 1 即将到期
    expect(countUserAlertBadge(MEMBER_A.userid, false, '2026-06-15')).toBe(2)

    // 同一天重复扫描：完全去重，不再轰炸
    const r2 = await runAlertScan({ today: '2026-06-15' })
    expect(r2.expiryAlerts).toBe(0)
    expect(r2.overdueAlerts).toBe(0)
    expect(sentLogs.length).toBe(4)

    // 5 天后（2026-06-20）：距离到期 5 天进入 d7 梯度，逾期 10 天进入 d7 梯度 -> 各再推一次
    const r3 = await runAlertScan({ today: '2026-06-20' })
    expect(r3.expiryAlerts).toBe(1)
    expect(r3.overdueAlerts).toBe(1)
    expect(sentLogs.length).toBe(8)
  })

  it('blocks dangerous file uploads (.svg/.html/.js/.php) to prevent XSS', async () => {
    const svgFile = new File(['<svg onload=alert(1)></svg>'], 'evil.svg', {
      type: 'image/svg+xml',
    })
    await expect(saveUploadedFile({ file: svgFile })).rejects.toThrow()

    const htmlFile = new File(['<script>alert(1)</script>'], 'page.html', {
      type: 'text/html',
    })
    await expect(saveUploadedFile({ file: htmlFile })).rejects.toThrow()
  })

  it('seeds 5 realistic sample contracts on first startup', () => {
    resetDbForTesting({ seed: true })
    const res = listContractsForUser(ADMIN)
    expect(res.total).toBe(5)
    expect(res.kpi.overduePlanCount).toBeGreaterThanOrEqual(2)
    expect(res.kpi.expiring30Count).toBeGreaterThanOrEqual(2)
  })

  it('validates create contract payload via HTTP handler', async () => {
    const badRes = await handleCreateContract(
      new Request('http://localhost/api/contracts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: '' }),
      }),
    )
    expect(badRes.status).toBe(400)
  })

  it('exports real Excel (.xlsx) workbook with PK zip header and two sheets via signed download', async () => {
    resetDbForTesting({ seed: true })
    const items = listContractsWithPlansForExport(ADMIN)
    const buf = await buildContractsXlsx(items)

    // 验证 PK Zip 二进制头 (0x50 0x4b)
    expect(buf.length).toBeGreaterThan(100)
    expect(buf[0]).toBe(0x50)
    expect(buf[1]).toBe(0x4b)

    // 验证可被 XLSX.read 解析出「合同台账」与「收付款计划」两个工作表
    const mod = (await import('xlsx')) as unknown as Record<string, unknown>
    const XLSX = (mod.default ?? mod) as typeof import('xlsx')
    const wb = XLSX.read(buf, { type: 'buffer' })
    expect(wb.SheetNames).toEqual(['合同台账', '收付款计划'])

    const contractRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
      wb.Sheets['合同台账'],
    )
    const planRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(
      wb.Sheets['收付款计划'],
    )
    expect(contractRows.length).toBe(5)
    expect(planRows.length).toBeGreaterThanOrEqual(8)

    // 验证 HTTP 默认导出接口返回 .xlsx 短链，且下载接口返回标准 Excel Content-Type
    const exportRes = await handleExportContracts(
      new Request('http://localhost/apps/contracts/api/contracts/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }),
    )
    expect(exportRes.status).toBe(200)
    const meta = (await exportRes.json()) as {
      url: string
      filename: string
      format: string
      count: number
    }
    expect(meta.format).toBe('xlsx')
    expect(meta.filename).toMatch(/^contracts-\d{4}-\d{2}-\d{2}\.xlsx$/)
    expect(meta.count).toBe(5)

    const token = meta.url.split('/').pop()!
    const dlRes = await handleDownloadByToken(token)
    expect(dlRes.status).toBe(200)
    expect(dlRes.headers.get('Content-Type')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )
    const dlBuf = Buffer.from(await dlRes.arrayBuffer())
    expect(dlBuf[0]).toBe(0x50)
    expect(dlBuf[1]).toBe(0x4b)
  })
})
