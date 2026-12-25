import { useCallback, useEffect, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import {
  AlertTriangle,
  CalendarClock,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  FolderKanban,
  Plus,
  Search,
  Wallet,
  X,
} from 'lucide-react'
import {
  ContractStatusBadge,
  DirectionBadge,
  ProgressBar,
  UserChip,
} from '#/components/ContractBadges'
import { ContractDetailDrawer } from '#/components/ContractDetailDrawer'
import { ContractFormModal } from '#/components/ContractFormModal'
import { PlansView } from '#/components/PlansView'
import { SettingsView } from '#/components/SettingsView'
import {
  exportContractsCsvApi,
  fetchContracts,
  fetchMe,
} from '#/lib/api'
import { formatMoney } from '#/lib/domain'
import {
  downloadDooTaskFile,
  showToast,
  useDooTask,
} from '#/lib/dootask'
import { useLocale } from '#/lib/i18n'
import type {
  Contract,
  ContractDirection,
  ContractFilterStatus,
  DashboardKpi,
  MeResponse,
} from '#/lib/types'

export const Route = createFileRoute('/')({
  component: ContractsAppPage,
})

type ActiveTab = 'contracts' | 'plans' | 'settings'
type ActiveKpiFilter = 'none' | 'receivable' | 'overdue' | 'expiring30'

const EMPTY_KPI: DashboardKpi = {
  receivableTotal: 0,
  receivablePaid: 0,
  receivablePending: 0,
  payableTotal: 0,
  payablePaid: 0,
  payablePending: 0,
  overduePlanCount: 0,
  overdueAmount: 0,
  expiring30Count: 0,
  totalContracts: 0,
  activeContracts: 0,
}

function ContractsAppPage() {
  const { t } = useLocale()
  const { status: hostStatus } = useDooTask()

  const [tab, setTab] = useState<ActiveTab>('contracts')
  const [me, setMe] = useState<MeResponse | null>(null)
  const [contracts, setContracts] = useState<Array<Contract>>([])
  const [kpi, setKpi] = useState<DashboardKpi>(EMPTY_KPI)
  const [loading, setLoading] = useState(true)
  const [exporting, setExporting] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)

  // 筛选条件
  const [direction, setDirection] = useState<ContractDirection | 'all'>('all')
  const [statusFilter, setStatusFilter] = useState<ContractFilterStatus>('all')
  const [keyword, setKeyword] = useState('')
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false)

  // 抽屉与弹窗
  const [selectedContractId, setSelectedContractId] = useState<string | null>(
    null,
  )
  const [formOpen, setFormOpen] = useState(false)
  const [editingContract, setEditingContract] = useState<Contract | null>(null)

  // 消费深链参数 (?contractId=xxx&tab=...) 后清理 URL 防止刷新重复弹出
  useEffect(() => {
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    const deepId = url.searchParams.get('contractId')
    const deepTab = url.searchParams.get('tab')
    let changed = false
    if (deepId) {
      setSelectedContractId(deepId)
      url.searchParams.delete('contractId')
      changed = true
    }
    if (deepTab === 'plans' || deepTab === 'settings' || deepTab === 'contracts') {
      setTab(deepTab)
      url.searchParams.delete('tab')
      changed = true
    }
    if (changed) {
      window.history.replaceState({}, '', url.pathname + url.search + url.hash)
    }
  }, [])

  // 加载身份信息
  useEffect(() => {
    if (hostStatus === 'loading') return
    let cancelled = false
    void fetchMe()
      .then((res) => {
        if (!cancelled) setMe(res)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [hostStatus])

  // 加载合同台账
  const loadContracts = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetchContracts({
        direction,
        status: statusFilter,
        keyword,
      })
      setContracts(res.items ?? [])
      setKpi(res.kpi ?? EMPTY_KPI)
    } catch (err) {
      await showToast('error', (err as Error).message)
    } finally {
      setLoading(false)
    }
  }, [direction, statusFilter, keyword])

  useEffect(() => {
    if (hostStatus === 'loading') return
    void loadContracts()
  }, [hostStatus, loadContracts, refreshKey])

  const triggerRefresh = useCallback(() => {
    setRefreshKey((k) => k + 1)
  }, [])

  // 计算当前激活的 KPI 联动状态
  const activeKpi: ActiveKpiFilter =
    statusFilter === 'overdue'
      ? 'overdue'
      : statusFilter === 'expiring_soon'
        ? 'expiring30'
        : direction === 'receivable' && statusFilter === 'all'
          ? 'receivable'
          : 'none'

  function handleKpiClick(kind: ActiveKpiFilter) {
    if (activeKpi === kind) {
      setDirection('all')
      setStatusFilter('all')
      return
    }
    if (kind === 'receivable') {
      setDirection('receivable')
      setStatusFilter('all')
    } else if (kind === 'overdue') {
      setDirection('all')
      setStatusFilter('overdue')
    } else if (kind === 'expiring30') {
      setDirection('all')
      setStatusFilter('expiring_soon')
    }
  }

  const activeFilterCount =
    (direction !== 'all' ? 1 : 0) + (statusFilter !== 'all' ? 1 : 0)

  function resetFilters() {
    setDirection('all')
    setStatusFilter('all')
    setKeyword('')
  }

  async function handleExportCsv() {
    setExporting(true)
    try {
      const res = await exportContractsCsvApi({
        direction,
        status: statusFilter,
        keyword,
      })
      await downloadDooTaskFile(res.url, res.filename)
      await showToast('success', `已导出 ${res.count} 条合同记录`)
    } catch (err) {
      await showToast('error', (err as Error).message)
    } finally {
      setExporting(false)
    }
  }

  const tabs: Array<{ id: ActiveTab; label: string }> = [
    { id: 'contracts', label: t('tabContracts') },
    { id: 'plans', label: t('tabPlans') },
    { id: 'settings', label: t('tabSettings') },
  ]

  const directions: Array<ContractDirection | 'all'> = [
    'all',
    'receivable',
    'payable',
    'framework',
  ]

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[var(--canvas)]">
      {/* 沉浸式顶栏：对齐统一 4 插件视觉规范 */}
      <header
        className="flex shrink-0 items-center gap-3 border-b border-border bg-[var(--block)]"
        style={{
          paddingTop: 'var(--capsule-top, 12px)',
          paddingBottom: '10px',
          paddingLeft: '16px',
          paddingRight: 'var(--capsule-inset, 16px)',
          minHeight: 'calc(var(--capsule-top, 12px) + var(--capsule-height, 30px) + 10px)',
        }}
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <FileText className="h-4 w-4" />
            </span>
            <h1 className="truncate text-[15px] font-semibold tracking-tight text-foreground">
              {t('appTitle')}
            </h1>
          </div>

          {/* 桌面端统一分段胶囊轨 */}
          <nav className="hidden items-center gap-0.5 rounded-xl border border-border/40 bg-muted/80 p-0.5 md:inline-flex">
            {tabs.map((item) => {
              const active = tab === item.id
              const badgeCount =
                item.id === 'plans' ? kpi.overduePlanCount : 0
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex h-[28px] items-center justify-center gap-1.5 whitespace-nowrap rounded-[10px] px-3 text-[13px] transition-all duration-150 ${
                    active
                      ? 'bg-background font-semibold text-foreground shadow-xs'
                      : 'font-medium text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <span>{item.label}</span>
                  {badgeCount > 0 && (
                    <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[var(--danger-soft)] px-1 text-[11px] font-semibold leading-none tabular-nums text-[var(--danger-text)]">
                      {badgeCount}
                    </span>
                  )}
                </button>
              )
            })}
          </nav>
        </div>

        <button
          type="button"
          onClick={() => {
            setEditingContract(null)
            setFormOpen(true)
          }}
          className="inline-flex h-[var(--capsule-height,30px)] shrink-0 items-center justify-center gap-1 rounded-full bg-primary px-3.5 text-[13px] font-medium text-primary-foreground transition ct-hover-primary md:h-8"
        >
          <Plus className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">{t('newContract')}</span>
          <span className="sm:hidden">{t('newContractShort')}</span>
        </button>
      </header>

      {/* 窄屏一级 Tab 紧凑横排分段栏 */}
      <div className="border-b border-border bg-[var(--block)] px-4 py-1.5 md:hidden">
        <div className="flex items-center gap-0.5 rounded-xl border border-border/40 bg-muted/80 p-0.5">
          {tabs.map((item) => {
            const active = tab === item.id
            const badgeCount = item.id === 'plans' ? kpi.overduePlanCount : 0
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex h-[28px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[10px] px-2 text-[13px] transition-all duration-150 ${
                  active
                    ? 'bg-background font-semibold text-foreground shadow-xs'
                    : 'font-medium text-muted-foreground'
                }`}
              >
                <span className="truncate">{item.label}</span>
                {badgeCount > 0 && (
                  <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[var(--danger-soft)] px-1 text-[11px] font-semibold leading-none tabular-nums text-[var(--danger-text)]">
                    {badgeCount}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      </div>

      {/* 主滚动容器 */}
      <main className="ct-safe-bottom flex-1 overflow-y-auto px-4 py-4 md:px-6">
        {tab === 'contracts' && (
          <div className="space-y-4">
            {/* 4 张轻量 KPI 卡片（点击直接联动过滤） */}
            <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4 lg:gap-3">
              <button
                type="button"
                onClick={() => handleKpiClick('receivable')}
                className={`rounded-2xl bg-[var(--block)] p-3.5 text-left transition ct-hover-block ${
                  activeKpi === 'receivable'
                    ? 'ring-2 ring-[var(--brand)]'
                    : ''
                }`}
              >
                <div className="flex items-center justify-between text-xs text-[var(--text-2)]">
                  <span className="truncate">{t('kpiReceivableTotal')}</span>
                  <Wallet className="h-3.5 w-3.5 shrink-0 text-[var(--brand)]" />
                </div>
                <div className="mt-1.5 truncate text-lg font-bold text-[var(--text)] sm:text-xl">
                  {formatMoney(kpi.receivableTotal, 'CNY', true)}
                </div>
                <div className="mt-1 truncate text-[11px] text-[var(--text-3)]">
                  {t('kpiActiveCount', { n: kpi.activeContracts })}
                </div>
              </button>

              <button
                type="button"
                onClick={() => handleKpiClick('receivable')}
                className="rounded-2xl bg-[var(--block)] p-3.5 text-left transition ct-hover-block"
              >
                <div className="flex items-center justify-between text-xs text-[var(--text-2)]">
                  <span className="truncate">{t('kpiReceivablePaid')}</span>
                  <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-[var(--info)]" />
                </div>
                <div className="mt-1.5 truncate text-lg font-bold text-[var(--primary-text)] sm:text-xl">
                  {formatMoney(kpi.receivablePaid, 'CNY', true)}
                </div>
                <div className="mt-1 truncate text-[11px] text-[var(--text-3)]">
                  {t('kpiPendingLabel', {
                    amount: formatMoney(kpi.receivablePending, 'CNY', true),
                  })}
                </div>
              </button>

              <button
                type="button"
                onClick={() => handleKpiClick('overdue')}
                className={`rounded-2xl bg-[var(--block)] p-3.5 text-left transition ct-hover-block ${
                  activeKpi === 'overdue'
                    ? 'ring-2 ring-[var(--danger)]'
                    : ''
                }`}
              >
                <div className="flex items-center justify-between text-xs text-[var(--text-2)]">
                  <span className="truncate">{t('kpiOverduePlans')}</span>
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[var(--danger)]" />
                </div>
                <div
                  className={`mt-1.5 truncate text-lg font-bold sm:text-xl ${
                    kpi.overduePlanCount > 0
                      ? 'text-[var(--danger-text)]'
                      : 'text-[var(--text)]'
                  }`}
                >
                  {formatMoney(kpi.overdueAmount, 'CNY', true)}
                </div>
                <div className="mt-1 truncate text-[11px] text-[var(--text-3)]">
                  {t('kpiOverdueCount', { n: kpi.overduePlanCount })}
                </div>
              </button>

              <button
                type="button"
                onClick={() => handleKpiClick('expiring30')}
                className={`rounded-2xl bg-[var(--block)] p-3.5 text-left transition ct-hover-block ${
                  activeKpi === 'expiring30'
                    ? 'ring-2 ring-[var(--warning)]'
                    : ''
                }`}
              >
                <div className="flex items-center justify-between text-xs text-[var(--text-2)]">
                  <span className="truncate">{t('kpiExpiring30')}</span>
                  <CalendarClock className="h-3.5 w-3.5 shrink-0 text-[var(--warning)]" />
                </div>
                <div
                  className={`mt-1.5 text-lg font-bold sm:text-xl ${
                    kpi.expiring30Count > 0
                      ? 'text-[var(--warning-text)]'
                      : 'text-[var(--text)]'
                  }`}
                >
                  {kpi.expiring30Count}
                </div>
                <div className="mt-1 truncate text-[11px] text-[var(--text-3)]">
                  {t('kpiClickFilter')}
                </div>
              </button>
            </div>

            {/* 筛选条：桌面一行，窄屏搜索 + 筛选按钮 */}
            <div className="flex flex-col gap-2.5 md:flex-row md:items-center md:justify-between">
              {/* 桌面端方向 + 状态 */}
              <div className="hidden flex-wrap items-center gap-1.5 md:flex">
                {directions.map((dir) => {
                  const active = direction === dir
                  return (
                    <button
                      key={dir}
                      type="button"
                      onClick={() => setDirection(dir)}
                      className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                        active
                          ? 'bg-[var(--brand)] text-white'
                          : 'bg-[var(--block)] text-[var(--text-2)] ct-hover-block'
                      }`}
                    >
                      {t(`dir_${dir}`)}
                    </button>
                  )
                })}

                <select
                  value={statusFilter}
                  onChange={(e) =>
                    setStatusFilter(e.target.value as ContractFilterStatus)
                  }
                  className="ct-input !h-8 !w-auto !rounded-full !px-3 !text-xs"
                >
                  <option value="all">{t('status_all')}</option>
                  <option value="active">{t('status_active')}</option>
                  <option value="expiring_soon">
                    {t('status_expiring_soon')}
                  </option>
                  <option value="overdue">{t('status_overdue')}</option>
                  <option value="draft">{t('status_draft')}</option>
                  <option value="completed">{t('status_completed')}</option>
                  <option value="terminated">{t('status_terminated')}</option>
                </select>

                {(activeFilterCount > 0 || keyword.trim()) && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="rounded-full px-2.5 py-1 text-xs text-[var(--text-3)] hover:text-[var(--text)]"
                  >
                    {t('resetFilter')}
                  </button>
                )}
              </div>

              {/* 搜索 + 移动端筛选按钮 + 导出 */}
              <div className="flex items-center gap-2">
                <div className="relative flex-1 md:w-64 md:flex-none">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-3)]" />
                  <input
                    className="ct-input with-icon md:!rounded-full"
                    value={keyword}
                    onChange={(e) => setKeyword(e.target.value)}
                    placeholder={t('searchPlaceholder')}
                  />
                </div>

                <button
                  type="button"
                  onClick={() => setMobileFilterOpen((v) => !v)}
                  className="inline-flex h-10 shrink-0 items-center gap-1 rounded-[10px] bg-[var(--block)] px-3 text-xs font-medium text-[var(--text)] md:hidden"
                >
                  <Filter className="h-3.5 w-3.5" />
                  <span>{t('filterBtn')}</span>
                  {activeFilterCount > 0 && (
                    <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--brand)] px-1 text-[10px] text-white">
                      {activeFilterCount}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => void handleExportCsv()}
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-[10px] bg-[var(--block)] px-3 text-xs font-medium text-[var(--text)] ct-hover-block disabled:opacity-60 md:h-8 md:rounded-full"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">
                    {exporting ? t('exporting') : t('exportCsv')}
                  </span>
                </button>
              </div>
            </div>

            {/* 窄屏展开筛选面板 */}
            {mobileFilterOpen && (
              <div className="rounded-2xl bg-[var(--block)] p-3.5 space-y-3 md:hidden">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[var(--text)]">
                    {t('filterBtn')}
                  </span>
                  <div className="flex items-center gap-2">
                    {activeFilterCount > 0 && (
                      <button
                        type="button"
                        onClick={resetFilters}
                        className="text-xs text-[var(--primary-text)]"
                      >
                        {t('resetFilter')}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setMobileFilterOpen(false)}
                      className="text-[var(--text-3)]"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {directions.map((dir) => (
                    <button
                      key={dir}
                      type="button"
                      onClick={() => {
                        setDirection(dir)
                        setMobileFilterOpen(false)
                      }}
                      className={`rounded-full px-3 py-1 text-xs font-medium ${
                        direction === dir
                          ? 'bg-[var(--brand)] text-white'
                          : 'bg-[var(--fill)] text-[var(--text-2)]'
                      }`}
                    >
                      {t(`dir_${dir}`)}
                    </button>
                  ))}
                </div>
                <select
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value as ContractFilterStatus)
                    setMobileFilterOpen(false)
                  }}
                  className="ct-input"
                >
                  <option value="all">{t('status_all')}</option>
                  <option value="active">{t('status_active')}</option>
                  <option value="expiring_soon">
                    {t('status_expiring_soon')}
                  </option>
                  <option value="overdue">{t('status_overdue')}</option>
                  <option value="draft">{t('status_draft')}</option>
                  <option value="completed">{t('status_completed')}</option>
                  <option value="terminated">{t('status_terminated')}</option>
                </select>
              </div>
            )}

            {/* 合同台账列表 */}
            {loading ? (
              <div className="rounded-2xl bg-[var(--block)] p-10 text-center text-sm text-[var(--text-3)]">
                {t('loading')}
              </div>
            ) : contracts.length === 0 ? (
              <div className="rounded-2xl bg-[var(--block)] p-10 text-center space-y-1">
                <div className="text-sm font-medium text-[var(--text)]">
                  {t('emptyContracts')}
                </div>
                <div className="text-xs text-[var(--text-3)]">
                  {t('emptyContractsHint')}
                </div>
              </div>
            ) : (
              <>
                {/* 宽屏数据表格 */}
                <div className="hidden overflow-hidden rounded-2xl bg-[var(--block)] md:block">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--separator)] text-[var(--text-3)]">
                        <th className="px-4 py-3 font-medium">
                          {t('colContract')}
                        </th>
                        <th className="px-4 py-3 font-medium">
                          {t('colCounterparty')}
                        </th>
                        <th className="px-4 py-3 font-medium">
                          {t('colAmount')}
                        </th>
                        <th className="px-4 py-3 font-medium">
                          {t('colExpiry')}
                        </th>
                        <th className="px-4 py-3 font-medium">
                          {t('colOwner')}
                        </th>
                        <th className="px-4 py-3 font-medium">
                          {t('colStatus')}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--separator)]">
                      {contracts.map((c) => (
                        <tr
                          key={c.id}
                          onClick={() => setSelectedContractId(c.id)}
                          className="cursor-pointer transition ct-hover-block"
                        >
                          <td className="px-4 py-3 max-w-[300px]">
                            <div className="flex items-center gap-1.5">
                              <DirectionBadge direction={c.direction} />
                              <span className="font-mono text-[11px] text-[var(--text-3)]">
                                {c.contractNo}
                              </span>
                              {c.autoRenew && (
                                <span className="rounded bg-[var(--primary-soft)] px-1.5 py-0.5 text-[10px] text-[var(--primary-text)]">
                                  {t('autoRenewTag')}
                                </span>
                              )}
                            </div>
                            <div className="mt-1 truncate text-sm font-medium text-[var(--text)]">
                              {c.title}
                            </div>
                            <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[var(--text-3)]">
                              <span>{t(`cat_${c.category}`)}</span>
                              {c.projectName && (
                                <span className="inline-flex items-center gap-1 truncate text-[var(--primary-text)]">
                                  <FolderKanban className="h-3 w-3 shrink-0" />
                                  <span className="truncate">
                                    {c.projectName}
                                  </span>
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 max-w-[200px]">
                            <div className="truncate font-medium text-[var(--text)]">
                              {c.counterpartyName}
                            </div>
                            {c.counterpartyContact && (
                              <div className="mt-0.5 truncate text-[11px] text-[var(--text-3)]">
                                {c.counterpartyContact}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 min-w-[160px]">
                            {c.direction === 'framework' ? (
                              <span className="text-[var(--text-3)]">-</span>
                            ) : (
                              <div className="space-y-1">
                                <div className="flex items-baseline justify-between gap-2">
                                  <span className="font-semibold text-[var(--text)]">
                                    {formatMoney(c.totalAmount, c.currency)}
                                  </span>
                                  <span className="text-[11px] text-[var(--text-3)]">
                                    {c.metrics.progressPercent}%
                                  </span>
                                </div>
                                <ProgressBar
                                  percent={c.metrics.progressPercent}
                                />
                                {c.metrics.overduePlanCount > 0 && (
                                  <div className="text-[11px] text-[var(--danger-text)]">
                                    {t('overdueBadge', {
                                      n: c.metrics.overduePlanCount,
                                    })}
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <div className="text-[var(--text)]">
                              {c.endDate ?? t('longTerm')}
                            </div>
                            {c.metrics.daysUntilExpiry !== null &&
                              c.status === 'active' && (
                                <div
                                  className={`mt-0.5 text-[11px] ${
                                    c.metrics.daysUntilExpiry < 0
                                      ? 'text-[var(--danger-text)]'
                                      : c.metrics.isExpiringSoon
                                        ? 'text-[var(--warning-text)]'
                                        : 'text-[var(--text-3)]'
                                  }`}
                                >
                                  {c.metrics.daysUntilExpiry < 0
                                    ? t('daysExpired', {
                                        n: Math.abs(c.metrics.daysUntilExpiry),
                                      })
                                    : t('daysLeft', {
                                        n: c.metrics.daysUntilExpiry,
                                      })}
                                </div>
                              )}
                          </td>
                          <td className="px-4 py-3">
                            <UserChip
                              userid={c.ownerId}
                              name={c.ownerName}
                              avatar={c.ownerAvatar}
                            />
                          </td>
                          <td className="px-4 py-3">
                            <ContractStatusBadge contract={c} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* 窄屏色块卡片（< 768px，零横向溢出） */}
                <div className="space-y-2.5 md:hidden">
                  {contracts.map((c) => (
                    <div
                      key={c.id}
                      onClick={() => setSelectedContractId(c.id)}
                      className="rounded-2xl bg-[var(--block)] p-3.5 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <DirectionBadge direction={c.direction} />
                            <span className="font-mono text-[11px] text-[var(--text-3)]">
                              {c.contractNo}
                            </span>
                          </div>
                          <div className="mt-1 text-sm font-semibold text-[var(--text)] leading-snug">
                            {c.title}
                          </div>
                        </div>
                        <ContractStatusBadge contract={c} />
                      </div>

                      <div className="flex items-center justify-between text-xs text-[var(--text-2)]">
                        <span className="truncate">{c.counterpartyName}</span>
                        <span className="ml-2 shrink-0">
                          {c.endDate ?? t('longTerm')}
                        </span>
                      </div>

                      {c.direction !== 'framework' && (
                        <div className="space-y-1">
                          <div className="flex items-baseline justify-between text-xs">
                            <span className="font-bold text-[var(--text)]">
                              {formatMoney(c.totalAmount, c.currency)}
                            </span>
                            <span className="text-[11px] text-[var(--text-3)]">
                              {c.metrics.progressPercent}%
                            </span>
                          </div>
                          <ProgressBar percent={c.metrics.progressPercent} />
                        </div>
                      )}

                      <div className="flex items-center justify-between pt-1 border-t border-[var(--separator)]">
                        <UserChip
                          userid={c.ownerId}
                          name={c.ownerName}
                          avatar={c.ownerAvatar}
                        />
                        {c.metrics.overduePlanCount > 0 ? (
                          <span className="text-[11px] font-medium text-[var(--danger-text)]">
                            {t('overdueBadge', {
                              n: c.metrics.overduePlanCount,
                            })}
                          </span>
                        ) : c.metrics.daysUntilExpiry !== null &&
                          c.status === 'active' ? (
                          <span className="text-[11px] text-[var(--text-3)]">
                            {c.metrics.daysUntilExpiry < 0
                              ? t('daysExpired', {
                                  n: Math.abs(c.metrics.daysUntilExpiry),
                                })
                              : t('daysLeft', {
                                  n: c.metrics.daysUntilExpiry,
                                })}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {tab === 'plans' && (
          <PlansView
            currentUser={me?.user ?? null}
            refreshKey={refreshKey}
            onOpenContract={(id) => setSelectedContractId(id)}
            onChanged={triggerRefresh}
          />
        )}

        {tab === 'settings' && (
          <SettingsView
            me={me}
            onUpdated={(next) =>
              setMe((prev) => (prev ? { ...prev, alertSettings: next } : prev))
            }
          />
        )}
      </main>

      {/* 合同详情抽屉 */}
      <ContractDetailDrawer
        contractId={selectedContractId}
        currentUser={me?.user ?? null}
        onClose={() => setSelectedContractId(null)}
        onEdit={(c) => {
          setEditingContract(c)
          setFormOpen(true)
        }}
        onChanged={triggerRefresh}
        onSelectContract={(id) => setSelectedContractId(id)}
      />

      {/* 新建 / 编辑合同弹窗 */}
      <ContractFormModal
        open={formOpen}
        contract={editingContract}
        currentUser={me?.user ?? null}
        defaultRemindDays={me?.alertSettings.defaultRemindDays ?? 30}
        onClose={() => {
          setFormOpen(false)
          setEditingContract(null)
        }}
        onSaved={(saved) => {
          triggerRefresh()
          if (selectedContractId === saved.id) {
            setSelectedContractId(null)
            window.setTimeout(() => setSelectedContractId(saved.id), 0)
          }
        }}
      />
    </div>
  )
}
