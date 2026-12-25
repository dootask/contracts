import { getConfiguredAdminIds } from '#/lib/auth'
import { getDb } from '#/lib/db'
import {
  formatMoney,
  matchExpiryAlertTier,
  matchOverduePlanTier,
  todayIsoDate,
} from '#/lib/domain'
import {
  buildOpenContractCard,
  notifyUser,
  syncUserBadge,
} from '#/lib/dootask-server'
import {
  countUserAlertBadge,
  getKnownOwnerAndCcIds,
  listAllContractsRaw,
} from '#/lib/repo/contracts'
import { getAlertSettings, getKnownAdminIds } from '#/lib/repo/settings'

function getContractRecipients(contract: {
  ownerId: number
  ccUserIds: Array<number>
}): Array<number> {
  const ids = new Set<number>()
  if (contract.ownerId > 0) ids.add(contract.ownerId)
  for (const uid of contract.ccUserIds) {
    if (uid > 0) ids.add(uid)
  }
  return Array.from(ids)
}

function hasAlertSent(dedupKey: string): boolean {
  const db = getDb()
  const row = db
    .prepare('SELECT 1 FROM alert_logs WHERE dedup_key = ?')
    .get(dedupKey)
  return Boolean(row)
}

function markAlertSent(params: {
  dedupKey: string
  alertType: 'expiry' | 'plan_overdue'
  contractId: string
  planId?: string | null
  nowIso: string
}): void {
  const db = getDb()
  db.prepare(
    `INSERT OR IGNORE INTO alert_logs (dedup_key, alert_type, contract_id, plan_id, sent_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(
    params.dedupKey,
    params.alertType,
    params.contractId,
    params.planId ?? null,
    params.nowIso,
  )
}

export async function refreshAllUserBadges(
  extraUserIds: Array<number> = [],
  today = todayIsoDate(),
): Promise<void> {
  const adminSet = new Set<number>([
    ...getConfiguredAdminIds(),
    ...getKnownAdminIds(),
  ])
  const allUsers = new Set<number>([
    ...adminSet,
    ...getKnownOwnerAndCcIds(),
    ...extraUserIds.filter((id) => Number.isInteger(id) && id > 0),
  ])

  for (const uid of allUsers) {
    try {
      const cnt = countUserAlertBadge(uid, adminSet.has(uid), today)
      await syncUserBadge(uid, cnt)
    } catch {
      // ignore badge sync errors
    }
  }
}

export interface AlertScanResult {
  scannedContracts: number
  expiryAlerts: number
  overdueAlerts: number
}

/**
 * 定时扫描所有履约中（active）合同：
 * 1. 到期续签预警：按 30 / 15 / 7 天梯度与已过期去重发送 Markdown 卡片
 * 2. 逾期收付款预警：按逾期第 1 / 7 / 30 天梯度去重发送 Markdown 卡片
 * 3. 同步所有相关用户的应用菜单角标
 */
export async function runAlertScan(options?: {
  today?: string
  operatorToken?: string | null
}): Promise<AlertScanResult> {
  const settings = getAlertSettings()
  const today = options?.today ?? todayIsoDate()
  const operatorToken = options?.operatorToken ?? null

  if (!settings.enabled) {
    return { scannedContracts: 0, expiryAlerts: 0, overdueAlerts: 0 }
  }

  const contracts = listAllContractsRaw(today).filter(
    (c) => c.status === 'active',
  )
  const nowIso = new Date().toISOString()

  let expiryAlerts = 0
  let overdueAlerts = 0

  for (const c of contracts) {
    const recipients = getContractRecipients(c)
    if (recipients.length === 0) continue

    // 1. 到期续签预警
    if (settings.expiryAlertsEnabled && c.endDate) {
      const tier = matchExpiryAlertTier(
        c.metrics.daysUntilExpiry,
        c.remindDaysBefore || settings.defaultRemindDays,
        settings.tiers,
      )
      if (tier) {
        const dedupKey = `expiry:${c.id}:${tier}`
        if (!hasAlertSent(dedupKey)) {
          markAlertSent({
            dedupKey,
            alertType: 'expiry',
            contractId: c.id,
            nowIso,
          })
          expiryAlerts += 1

          const days = c.metrics.daysUntilExpiry ?? 0
          const titlePrefix =
            days < 0
              ? `【合同已过期】${c.contractNo} ${c.title}`
              : `【合同即将到期】${c.contractNo} ${c.title}`
          const timeDesc =
            days < 0
              ? `已过期 ${Math.abs(days)} 天（到期日 ${c.endDate}）`
              : days === 0
                ? `今日到期（${c.endDate}）`
                : `剩余 ${days} 天到期（到期日 ${c.endDate}）`

          const md = [
            `**${titlePrefix}**`,
            `- **相对方**：${c.counterpartyName || '-'}`,
            `- **到期提醒**：${timeDesc}`,
            `- **自动续约**：${c.autoRenew ? '已开启自动续约，请确认是否继续履约' : '未开启，请提前沟通续签'}`,
            `- **负责人**：${c.ownerName}`,
            '',
            buildOpenContractCard(c.id, '查看合同详情与续签'),
          ].join('\n')

          for (const uid of recipients) {
            await notifyUser(uid, md, operatorToken)
          }
        }
      }
    }

    // 2. 逾期收付款节点预警
    if (settings.overdueAlertsEnabled && c.plans && c.plans.length > 0) {
      for (const p of c.plans) {
        if (p.effectiveStatus !== 'overdue') continue
        const tier = matchOverduePlanTier(p.daysOverdue)
        if (!tier) continue
        const dedupKey = `plan_overdue:${p.id}:${tier}`
        if (hasAlertSent(dedupKey)) continue

        markAlertSent({
          dedupKey,
          alertType: 'plan_overdue',
          contractId: c.id,
          planId: p.id,
          nowIso,
        })
        overdueAlerts += 1

        const kindText = c.direction === 'payable' ? '逾期未付款' : '逾期未回款'
        const md = [
          `**【${kindText}提醒】${c.contractNo} · ${p.stageName}**`,
          `- **合同名称**：${c.title}`,
          `- **相对方**：${c.counterpartyName || '-'}`,
          `- **计划金额**：${formatMoney(p.plannedAmount, c.currency)}`,
          `- **计划日期**：${p.plannedDate}（已逾期 ${p.daysOverdue} 天）`,
          `- **负责人**：${c.ownerName}`,
          '',
          buildOpenContractCard(c.id, '查看合同并登记实收付'),
        ].join('\n')

        for (const uid of recipients) {
          await notifyUser(uid, md, operatorToken)
        }
      }
    }
  }

  await refreshAllUserBadges([], today)

  return {
    scannedContracts: contracts.length,
    expiryAlerts,
    overdueAlerts,
  }
}

export async function sendTestAlert(
  userid: number,
  operatorToken: string | null,
): Promise<boolean> {
  const md = [
    '**【合同台账测试预警】机器人通知通道已连通**',
    '- **说明**：当合同进入 30 / 15 / 7 天到期梯度，或分期收付款节点逾期时，系统将通过此机器人自动推送预警卡片。',
    '- **角标同步**：菜单角标将实时反映您负责的逾期节点与即将到期合同数量。',
    '',
    buildOpenContractCard(null, '打开合同台账'),
  ].join('\n')
  return notifyUser(userid, md, operatorToken)
}
