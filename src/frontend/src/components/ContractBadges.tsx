import { openUserCardSafe } from '@/lib/dootask'
import { useLocale } from '@/lib/i18n'
import type {
  Contract,
  ContractDirection,
  InvoiceStatus,
  PaymentPlanEffectiveStatus,
} from '@/lib/types'

export function DirectionBadge({ direction }: { direction: ContractDirection }) {
  const { t } = useLocale()
  const cls =
    direction === 'receivable'
      ? 'bg-[var(--primary-soft)] text-[var(--primary-text)]'
      : direction === 'payable'
        ? 'bg-[var(--info-soft)] text-[var(--info-text)]'
        : 'bg-[var(--fill)] text-[var(--text-2)]'
  return (
    <span
      className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${cls}`}
    >
      {t(`dir_${direction}`)}
    </span>
  )
}

export function ContractStatusBadge({ contract }: { contract: Contract }) {
  const { t } = useLocale()
  if (contract.status === 'active') {
    if (contract.metrics.hasOverduePlan || contract.metrics.isExpired) {
      return (
        <span className="inline-flex items-center rounded-md bg-[var(--danger-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--danger-text)] whitespace-nowrap">
          {t('status_overdue')}
        </span>
      )
    }
    if (contract.metrics.isExpiringSoon) {
      return (
        <span className="inline-flex items-center rounded-md bg-[var(--warning-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--warning-text)] whitespace-nowrap">
          {t('status_expiring_soon')}
        </span>
      )
    }
    return (
      <span className="inline-flex items-center rounded-md bg-[var(--primary-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--primary-text)] whitespace-nowrap">
        {t('status_active')}
      </span>
    )
  }

  const map: Record<string, string> = {
    draft: 'bg-[var(--fill)] text-[var(--text-2)]',
    completed: 'bg-[var(--info-soft)] text-[var(--info-text)]',
    terminated: 'bg-[var(--fill)] text-[var(--text-3)] line-through',
  }

  return (
    <span
      className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${map[contract.status] ?? 'bg-[var(--fill)] text-[var(--text-2)]'}`}
    >
      {t(`status_${contract.status}`)}
    </span>
  )
}

export function PlanStatusBadge({
  status,
  daysOverdue,
}: {
  status: PaymentPlanEffectiveStatus
  daysOverdue?: number
}) {
  const { t } = useLocale()
  if (status === 'paid') {
    return (
      <span className="inline-flex items-center rounded-md bg-[var(--primary-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--primary-text)] whitespace-nowrap">
        {t('plan_paid')}
      </span>
    )
  }
  if (status === 'overdue') {
    return (
      <span className="inline-flex items-center rounded-md bg-[var(--danger-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--danger-text)] whitespace-nowrap">
        {daysOverdue && daysOverdue > 0
          ? t('daysOverdue', { n: daysOverdue })
          : t('plan_overdue')}
      </span>
    )
  }
  return (
    <span className="inline-flex items-center rounded-md bg-[var(--warning-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--warning-text)] whitespace-nowrap">
      {t('plan_pending')}
    </span>
  )
}

export function InvoiceStatusBadge({ status }: { status: InvoiceStatus }) {
  const { t } = useLocale()
  const cls =
    status === 'billed'
      ? 'bg-[var(--info-soft)] text-[var(--info-text)]'
      : status === 'not_required'
        ? 'bg-[var(--fill)] text-[var(--text-3)]'
        : 'bg-[var(--fill)] text-[var(--text-2)]'
  return (
    <span
      className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${cls}`}
    >
      {t(`invoice_${status}`)}
    </span>
  )
}

export function ProgressBar({ percent }: { percent: number }) {
  const safe = Math.max(0, Math.min(100, Math.round(percent)))
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--fill)]">
      <div
        className="h-full rounded-full bg-[var(--brand)] transition-all duration-300"
        style={{ width: `${safe}%` }}
      />
    </div>
  )
}

export function UserChip({
  userid,
  name,
  avatar,
}: {
  userid: number
  name: string
  avatar?: string
}) {
  const initial = (name || '?').slice(0, 1).toUpperCase()
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        void openUserCardSafe(userid)
      }}
      className="inline-flex items-center gap-1.5 rounded-full bg-[var(--fill)] px-2 py-0.5 text-xs text-[var(--text)] transition ct-hover-fill max-w-full"
    >
      {avatar ? (
        <img
          src={avatar}
          alt={name}
          className="h-4 w-4 rounded-full object-cover shrink-0"
        />
      ) : (
        <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[var(--primary-soft)] text-[10px] font-semibold text-[var(--primary-text)]">
          {initial}
        </span>
      )}
      <span className="truncate">{name || `#${userid}`}</span>
    </button>
  )
}
