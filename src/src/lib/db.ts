import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { addDaysToIsoDate, todayIsoDate } from '#/lib/domain'

const DB_SYMBOL = Symbol.for('contracts.db.singleton')

function resolveDbPath(): string {
  if (process.env.CONTRACTS_DB_PATH) {
    return process.env.CONTRACTS_DB_PATH
  }
  const prodDir = '/app/data'
  if (process.env.NODE_ENV === 'production' || fs.existsSync(prodDir)) {
    return path.join(prodDir, 'contracts.db')
  }
  return path.join(process.cwd(), 'data', 'contracts.db')
}

function initSchema(db: Database.Database): void {
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')

  db.exec(`
    CREATE TABLE IF NOT EXISTS contracts (
      id TEXT PRIMARY KEY,
      contract_no TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      direction TEXT NOT NULL DEFAULT 'receivable',
      category TEXT NOT NULL DEFAULT 'sales',
      status TEXT NOT NULL DEFAULT 'active',
      counterparty_name TEXT NOT NULL DEFAULT '',
      counterparty_contact TEXT NOT NULL DEFAULT '',
      our_entity TEXT NOT NULL DEFAULT '',
      currency TEXT NOT NULL DEFAULT 'CNY',
      total_amount REAL NOT NULL DEFAULT 0,
      sign_date TEXT NOT NULL DEFAULT '',
      start_date TEXT NOT NULL DEFAULT '',
      end_date TEXT,
      auto_renew INTEGER NOT NULL DEFAULT 0,
      remind_days_before INTEGER NOT NULL DEFAULT 30,
      owner_id INTEGER NOT NULL DEFAULT 1,
      owner_name TEXT NOT NULL DEFAULT '',
      owner_avatar TEXT NOT NULL DEFAULT '',
      cc_user_ids_json TEXT NOT NULL DEFAULT '[]',
      cc_users_json TEXT NOT NULL DEFAULT '[]',
      project_id INTEGER,
      project_name TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      attachments_json TEXT NOT NULL DEFAULT '[]',
      renewed_from_id TEXT,
      renewed_from_no TEXT,
      created_by INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_contracts_status_end
      ON contracts(status, end_date);

    CREATE INDEX IF NOT EXISTS idx_contracts_owner
      ON contracts(owner_id, status);

    CREATE INDEX IF NOT EXISTS idx_contracts_direction
      ON contracts(direction, status);

    CREATE TABLE IF NOT EXISTS payment_plans (
      id TEXT PRIMARY KEY,
      contract_id TEXT NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
      stage_name TEXT NOT NULL,
      planned_amount REAL NOT NULL DEFAULT 0,
      planned_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      actual_date TEXT,
      actual_amount REAL,
      invoice_status TEXT NOT NULL DEFAULT 'unbilled',
      invoice_no TEXT NOT NULL DEFAULT '',
      voucher_attachments_json TEXT NOT NULL DEFAULT '[]',
      notes TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_plans_contract
      ON payment_plans(contract_id, sort_order ASC, planned_date ASC);

    CREATE INDEX IF NOT EXISTS idx_plans_status_date
      ON payment_plans(status, planned_date ASC);

    CREATE TABLE IF NOT EXISTS alert_logs (
      dedup_key TEXT PRIMARY KEY,
      alert_type TEXT NOT NULL,
      contract_id TEXT NOT NULL,
      plan_id TEXT,
      sent_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS uploaded_files (
      id TEXT PRIMARY KEY,
      contract_id TEXT,
      kind TEXT NOT NULL,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sys_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `)
}

function ensureDefaults(db: Database.Database): void {
  const alertRow = db
    .prepare("SELECT value FROM sys_settings WHERE key = 'alert_settings'")
    .get() as { value: string } | undefined

  if (!alertRow) {
    db.prepare(
      "INSERT OR IGNORE INTO sys_settings (key, value) VALUES ('alert_settings', ?)",
    ).run(
      JSON.stringify({
        enabled: true,
        expiryAlertsEnabled: true,
        overdueAlertsEnabled: true,
        defaultRemindDays: 30,
        tiers: [30, 15, 7],
      }),
    )
  }
}

function seedContractsIfEmpty(db: Database.Database): void {
  if (process.env.CONTRACTS_SKIP_SEED === 'true') return
  const cnt = (
    db.prepare('SELECT COUNT(*) AS cnt FROM contracts').get() as { cnt: number }
  ).cnt
  if (cnt > 0) return

  const today = todayIsoDate()
  const year = today.slice(0, 4)
  const nowIso = new Date().toISOString()

  const insertContract = db.prepare(`
    INSERT INTO contracts (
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
    )
  `)

  const insertPlan = db.prepare(`
    INSERT INTO payment_plans (
      id, contract_id, stage_name, planned_amount, planned_date,
      status, actual_date, actual_amount,
      invoice_status, invoice_no, voucher_attachments_json, notes,
      sort_order, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  const tx = db.transaction(() => {
    // 1. 客户年度软件服务收款合同（3期回款：1期已收，2期逾期，3期未到期，且合同22天后到期）
    insertContract.run(
      'ctr_demo_001',
      `HT-${year}-001`,
      '星辰科技年度 SaaS 订阅与定制运维服务合同',
      'receivable',
      'maintenance',
      'active',
      '星辰智能科技有限公司',
      '林晨 138-0013-8001',
      '本公司（信息技术有限公司）',
      'CNY',
      360000,
      addDaysToIsoDate(today, -345),
      addDaysToIsoDate(today, -343),
      addDaysToIsoDate(today, 22),
      1,
      30,
      1,
      '张明（商务）',
      '',
      '[]',
      '[]',
      null,
      '',
      '包含企业版 200 席位年度授权、7×12 专属运维及两次季度定制升级；到期前 30 天启动续签商务谈判。',
      '[]',
      null,
      null,
      1,
      nowIso,
      nowIso,
    )
    insertPlan.run(
      'pln_demo_001_1',
      'ctr_demo_001',
      '第 1 期 30% 签约首付款',
      108000,
      addDaysToIsoDate(today, -335),
      'paid',
      addDaysToIsoDate(today, -336),
      108000,
      'billed',
      'FP-20260118-001',
      '[]',
      '对公转账已到账，专票已寄出',
      1,
      nowIso,
      nowIso,
    )
    insertPlan.run(
      'pln_demo_001_2',
      'ctr_demo_001',
      '第 2 期 40% 中期验收款',
      144000,
      addDaysToIsoDate(today, -6),
      'pending',
      null,
      null,
      'billed',
      'FP-20260812-019',
      '[]',
      '已开具 6% 增值税专票，待客户财务走付款审批',
      2,
      nowIso,
      nowIso,
    )
    insertPlan.run(
      'pln_demo_001_3',
      'ctr_demo_001',
      '第 3 期 30% 年度尾款',
      108000,
      addDaysToIsoDate(today, 20),
      'pending',
      null,
      null,
      'unbilled',
      '',
      '[]',
      '年度服务验收通过后 10 个工作日内结算',
      3,
      nowIso,
      nowIso,
    )

    // 2. 云主机与域名续费付款合同（14天后到期，自动续约）
    insertContract.run(
      'ctr_demo_002',
      `HT-${year}-002`,
      '阿里云生产集群 ECS/RDS 与企业域名年度续费协议',
      'payable',
      'cloud_saas',
      'active',
      '阿里云计算有限公司',
      '王磊（企业客户经理）',
      '本公司（信息技术有限公司）',
      'CNY',
      84000,
      addDaysToIsoDate(today, -352),
      addDaysToIsoDate(today, -351),
      addDaysToIsoDate(today, 14),
      1,
      30,
      1,
      '李强（运维）',
      '',
      '[]',
      '[]',
      null,
      '',
      '含华东2区 6 台生产节点、主备 RDS 及 3 个核心域名 SSL 证书，务必提前 15 天完成续费审批避免停服。',
      '[]',
      null,
      null,
      1,
      nowIso,
      nowIso,
    )
    insertPlan.run(
      'pln_demo_002_1',
      'ctr_demo_002',
      '上半年云资源预充值',
      42000,
      addDaysToIsoDate(today, -345),
      'paid',
      addDaysToIsoDate(today, -346),
      42000,
      'billed',
      'ALI-2026-8821',
      '[]',
      '已入账并归档电子发票',
      1,
      nowIso,
      nowIso,
    )
    insertPlan.run(
      'pln_demo_002_2',
      'ctr_demo_002',
      '下半年扩容及续费预付款',
      42000,
      addDaysToIsoDate(today, 10),
      'pending',
      null,
      null,
      'unbilled',
      '',
      '[]',
      '待运维确认新年度规格后发起付款',
      2,
      nowIso,
      nowIso,
    )

    // 3. 办公室租赁付款合同（季度付款，第3期逾期5天）
    insertContract.run(
      'ctr_demo_003',
      `HT-${year}-003`,
      '研发中心 B 座 6 层办公室租赁合同',
      'payable',
      'lease_admin',
      'active',
      '海淀科技园区物业管理有限公司',
      '陈静 010-8288-6600',
      '本公司（信息技术有限公司）',
      'CNY',
      480000,
      addDaysToIsoDate(today, -200),
      addDaysToIsoDate(today, -195),
      addDaysToIsoDate(today, 170),
      0,
      45,
      1,
      '周敏（行政）',
      '',
      '[]',
      '[]',
      null,
      '',
      '建筑面积 420㎡，押二付三，免租期 15 天；续租需提前 45 天书面通知物业方。',
      '[]',
      null,
      null,
      1,
      nowIso,
      nowIso,
    )
    insertPlan.run(
      'pln_demo_003_1',
      'ctr_demo_003',
      '第 1 季度租金',
      120000,
      addDaysToIsoDate(today, -190),
      'paid',
      addDaysToIsoDate(today, -191),
      120000,
      'billed',
      'WY-2026-Q1',
      '[]',
      '',
      1,
      nowIso,
      nowIso,
    )
    insertPlan.run(
      'pln_demo_003_2',
      'ctr_demo_003',
      '第 2 季度租金',
      120000,
      addDaysToIsoDate(today, -100),
      'paid',
      addDaysToIsoDate(today, -101),
      120000,
      'billed',
      'WY-2026-Q2',
      '[]',
      '',
      2,
      nowIso,
      nowIso,
    )
    insertPlan.run(
      'pln_demo_003_3',
      'ctr_demo_003',
      '第 3 季度租金',
      120000,
      addDaysToIsoDate(today, -5),
      'pending',
      null,
      null,
      'unbilled',
      '',
      '[]',
      '已收到物业缴费通知单，待财务打款',
      3,
      nowIso,
      nowIso,
    )
    insertPlan.run(
      'pln_demo_003_4',
      'ctr_demo_003',
      '第 4 季度租金',
      120000,
      addDaysToIsoDate(today, 85),
      'pending',
      null,
      null,
      'unbilled',
      '',
      '[]',
      '',
      4,
      nowIso,
      nowIso,
    )

    // 4. 客户项目交付收款合同（履约健康）
    insertContract.run(
      'ctr_demo_004',
      `HT-${year}-004`,
      '云帆互联企业级数据中台一期开发合同',
      'receivable',
      'sales',
      'active',
      '云帆互联科技股份有限公司',
      '王雪 139-1024-8899',
      '本公司（信息技术有限公司）',
      'CNY',
      620000,
      addDaysToIsoDate(today, -120),
      addDaysToIsoDate(today, -118),
      addDaysToIsoDate(today, 120),
      0,
      30,
      1,
      '张明（商务）',
      '',
      '[]',
      '[]',
      null,
      '',
      '交付范围：统一指标口径库、BI 驾驶舱与权限中台，质保期 12 个月。',
      '[]',
      null,
      null,
      1,
      nowIso,
      nowIso,
    )
    insertPlan.run(
      'pln_demo_004_1',
      'ctr_demo_004',
      '第 1 期 40% 启动款',
      248000,
      addDaysToIsoDate(today, -110),
      'paid',
      addDaysToIsoDate(today, -112),
      248000,
      'billed',
      'FP-20260402-008',
      '[]',
      '',
      1,
      nowIso,
      nowIso,
    )
    insertPlan.run(
      'pln_demo_004_2',
      'ctr_demo_004',
      '第 2 期 40% 上线验收款',
      248000,
      addDaysToIsoDate(today, -20),
      'paid',
      addDaysToIsoDate(today, -18),
      248000,
      'billed',
      'FP-20260715-032',
      '[]',
      '',
      2,
      nowIso,
      nowIso,
    )
    insertPlan.run(
      'pln_demo_004_3',
      'ctr_demo_004',
      '第 3 期 20% 质保尾款',
      124000,
      addDaysToIsoDate(today, 45),
      'pending',
      null,
      null,
      'unbilled',
      '',
      '[]',
      '',
      3,
      nowIso,
      nowIso,
    )

    // 5. 框架保密协议 NDA（无金额协议）
    insertContract.run(
      'ctr_demo_005',
      `HT-${year}-005`,
      '华泰数科双向保密协议与战略合作框架（NDA）',
      'framework',
      'nda',
      'active',
      '华泰数字科技有限公司',
      '刘洋（法务部）',
      '本公司（信息技术有限公司）',
      'CNY',
      0,
      addDaysToIsoDate(today, -60),
      addDaysToIsoDate(today, -60),
      addDaysToIsoDate(today, 670),
      0,
      30,
      1,
      '周敏（行政）',
      '',
      '[]',
      '[]',
      null,
      '',
      '双方技术架构资料、客户名单与报价信息保密期限 2 年，无直接金额结算条款。',
      '[]',
      null,
      null,
      1,
      nowIso,
      nowIso,
    )

    db.prepare(
      'INSERT OR REPLACE INTO sys_settings (key, value) VALUES (?, ?)',
    ).run(`contract_seq_${year}`, '5')
  })

  tx()
}

export function getDb(): Database.Database {
  const g = globalThis as unknown as Record<
    symbol,
    Database.Database | undefined
  >
  if (g[DB_SYMBOL]) {
    return g[DB_SYMBOL]!
  }

  const dbPath = resolveDbPath()
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  }

  const db = new Database(dbPath)
  initSchema(db)
  ensureDefaults(db)
  seedContractsIfEmpty(db)

  g[DB_SYMBOL] = db
  return db
}

export function resetDbForTesting(options?: {
  seed?: boolean
}): Database.Database {
  const g = globalThis as unknown as Record<
    symbol,
    Database.Database | undefined
  >
  if (g[DB_SYMBOL]) {
    try {
      g[DB_SYMBOL]!.close()
    } catch {
      // ignore
    }
  }
  const db = new Database(':memory:')
  initSchema(db)
  ensureDefaults(db)
  if (options?.seed) {
    seedContractsIfEmpty(db)
  }
  g[DB_SYMBOL] = db
  return db
}
