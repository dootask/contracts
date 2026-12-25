import { getDb } from '#/lib/db'
import type { AlertSettings, BotConfig } from '#/lib/types'

const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  enabled: true,
  expiryAlertsEnabled: true,
  overdueAlertsEnabled: true,
  defaultRemindDays: 30,
  tiers: [30, 15, 7],
}

export function getAlertSettings(): AlertSettings {
  const db = getDb()
  const row = db
    .prepare("SELECT value FROM sys_settings WHERE key = 'alert_settings'")
    .get() as { value: string } | undefined
  if (!row) return { ...DEFAULT_ALERT_SETTINGS }
  try {
    const parsed = JSON.parse(row.value) as Partial<AlertSettings>
    const tiers = Array.isArray(parsed.tiers)
      ? parsed.tiers
          .map((n) => Math.max(1, Math.min(365, Math.round(Number(n)))))
          .filter((n) => Number.isFinite(n))
      : DEFAULT_ALERT_SETTINGS.tiers
    return {
      enabled: parsed.enabled ?? DEFAULT_ALERT_SETTINGS.enabled,
      expiryAlertsEnabled:
        parsed.expiryAlertsEnabled ?? DEFAULT_ALERT_SETTINGS.expiryAlertsEnabled,
      overdueAlertsEnabled:
        parsed.overdueAlertsEnabled ??
        DEFAULT_ALERT_SETTINGS.overdueAlertsEnabled,
      defaultRemindDays: Math.max(
        1,
        Math.min(
          365,
          Math.round(
            Number(parsed.defaultRemindDays) ||
              DEFAULT_ALERT_SETTINGS.defaultRemindDays,
          ),
        ),
      ),
      tiers: tiers.length > 0 ? [...new Set(tiers)].sort((a, b) => b - a) : [30, 15, 7],
    }
  } catch {
    return { ...DEFAULT_ALERT_SETTINGS }
  }
}

export function updateAlertSettings(
  patch: Partial<AlertSettings>,
): AlertSettings {
  const current = getAlertSettings()
  const next: AlertSettings = {
    enabled: patch.enabled ?? current.enabled,
    expiryAlertsEnabled:
      patch.expiryAlertsEnabled ?? current.expiryAlertsEnabled,
    overdueAlertsEnabled:
      patch.overdueAlertsEnabled ?? current.overdueAlertsEnabled,
    defaultRemindDays:
      patch.defaultRemindDays !== undefined
        ? Math.max(1, Math.min(365, Math.round(Number(patch.defaultRemindDays) || 30)))
        : current.defaultRemindDays,
    tiers:
      Array.isArray(patch.tiers) && patch.tiers.length > 0
        ? [
            ...new Set(
              patch.tiers
                .map((n) => Math.max(1, Math.min(365, Math.round(Number(n)))))
                .filter((n) => Number.isFinite(n)),
            ),
          ].sort((a, b) => b - a)
        : current.tiers,
  }
  const db = getDb()
  db.prepare(
    "INSERT OR REPLACE INTO sys_settings (key, value) VALUES ('alert_settings', ?)",
  ).run(JSON.stringify(next))
  return next
}

export function getBotConfig(): BotConfig {
  const db = getDb()
  const row = db
    .prepare("SELECT value FROM sys_settings WHERE key = 'bot_config'")
    .get() as { value: string } | undefined
  if (!row) {
    return { userid: null, token: '', name: '合同台账' }
  }
  try {
    const parsed = JSON.parse(row.value) as Partial<BotConfig>
    return {
      userid: Number(parsed.userid) > 0 ? Number(parsed.userid) : null,
      token: typeof parsed.token === 'string' ? parsed.token : '',
      name: typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : '合同台账',
    }
  } catch {
    return { userid: null, token: '', name: '合同台账' }
  }
}

export function setBotConfig(cfg: BotConfig): void {
  const db = getDb()
  db.prepare(
    "INSERT OR REPLACE INTO sys_settings (key, value) VALUES ('bot_config', ?)",
  ).run(JSON.stringify(cfg))
}

export function recordKnownAdminUser(userid: number): void {
  if (!Number.isInteger(userid) || userid <= 0) return
  const db = getDb()
  const list = getKnownAdminIds()
  if (list.includes(userid)) return
  list.push(userid)
  db.prepare(
    "INSERT OR REPLACE INTO sys_settings (key, value) VALUES ('known_admin_ids', ?)",
  ).run(JSON.stringify(list))
}

export function getKnownAdminIds(): Array<number> {
  const db = getDb()
  const row = db
    .prepare("SELECT value FROM sys_settings WHERE key = 'known_admin_ids'")
    .get() as { value: string } | undefined
  if (!row) return []
  try {
    const arr = JSON.parse(row.value) as Array<unknown>
    return arr
      .map((n) => Number(n))
      .filter((n) => Number.isInteger(n) && n > 0)
  } catch {
    return []
  }
}

export function nextContractNo(year = new Date().getFullYear()): string {
  const db = getDb()
  const key = `contract_seq_${year}`
  const row = db
    .prepare('SELECT value FROM sys_settings WHERE key = ?')
    .get(key) as { value: string } | undefined
  let seq = row ? Math.max(0, Number.parseInt(row.value, 10) || 0) + 1 : 1

  while (true) {
    const candidate = `HT-${year}-${String(seq).padStart(3, '0')}`
    const exists = db
      .prepare('SELECT 1 FROM contracts WHERE contract_no = ?')
      .get(candidate)
    if (!exists) {
      db.prepare(
        'INSERT OR REPLACE INTO sys_settings (key, value) VALUES (?, ?)',
      ).run(key, String(seq))
      return candidate
    }
    seq += 1
  }
}
