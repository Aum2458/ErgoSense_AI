import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Compass,
  Ruler,
  Search,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import {
  UserActivityCategory,
  UserActivityEntry,
} from '../types/ergosense.ts';
import {
  UserActivityQuickFilter,
  countActivityQuickFilters,
  filterUserActivityLogs,
} from '../lib/role-access.ts';
import { useLanguage } from '../i18n/LanguageContext.tsx';
import type { TranslationKey } from '../i18n/translations.ts';

interface UserActivityFeedProps {
  userId: string;
  entries: UserActivityEntry[];
  variant: 'compact' | 'full';
  readOnly?: boolean;
  showContextBadge?: boolean;
  showQuickToggle?: boolean;
  onViewAll?: () => void;
  onClear?: () => void;
}

const COMPACT_INITIAL_LIMIT = 6;
const COMPACT_STEP_SIZE = 10;
const COMPACT_MAX_INLINE = 30;

const CATEGORY_TABS: { id: UserActivityCategory | 'all'; labelKey: TranslationKey }[] = [
  { id: 'all', labelKey: 'activity.filterAll' },
  { id: 'monitoring', labelKey: 'activity.filterMonitoring' },
  { id: 'navigation', labelKey: 'activity.filterNavigation' },
  { id: 'posture', labelKey: 'activity.filterPosture' },
  { id: 'logs', labelKey: 'activity.filterLogs' },
  { id: 'account', labelKey: 'activity.filterAccount' },
];

interface PostureStatusMeta {
  label: string;
  colorClass: string;
  badgeClass: string;
  isAlert: boolean;
}

interface ActivityRowProps {
  entry: UserActivityEntry;
  showContextBadge: boolean;
  categoryLabel: string;
  categoryColorClass: string;
  postureMeta: PostureStatusMeta | null;
  contextBadgeLabel: string;
}

const ActivityRow = React.memo<ActivityRowProps>(
  ({
    entry,
    showContextBadge,
    categoryLabel,
    categoryColorClass,
    postureMeta,
    contextBadgeLabel,
  }) => {
    const hasDistance =
      typeof entry.viewingDistance === 'number' && Number.isFinite(entry.viewingDistance);
    const hasContextMeta = Boolean(postureMeta || hasDistance);

    return (
      <li className="px-4 sm:px-5 py-3 hover:bg-[#1E293B]/35 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4 min-w-0">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="text-xs font-semibold text-slate-100 leading-snug break-words min-w-0">
              {entry.summary}
            </span>

            {/* Visual Activity Context Badge (Posture State + Viewing Distance) */}
            {showContextBadge && hasContextMeta && (
              <span
                title={`${contextBadgeLabel}: ${postureMeta ? postureMeta.label : ''}${
                  postureMeta && hasDistance ? ' · ' : ''
                }${hasDistance ? `${Math.round(entry.viewingDistance as number)} cm` : ''}`}
                aria-label={`${contextBadgeLabel}: ${postureMeta ? postureMeta.label : ''}${
                  postureMeta && hasDistance ? ', ' : ''
                }${hasDistance ? `${Math.round(entry.viewingDistance as number)} cm` : ''}`}
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg border text-[11px] font-semibold leading-none whitespace-nowrap shrink-0 max-w-full ${
                  postureMeta
                    ? postureMeta.badgeClass
                    : 'bg-[#0B1120] border-[#334155] text-slate-300'
                }`}
              >
                {postureMeta ? (
                  postureMeta.isAlert ? (
                    <AlertTriangle className="w-3 h-3 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-3 h-3 shrink-0" />
                  )
                ) : (
                  <Ruler className="w-3 h-3 shrink-0 text-slate-400" />
                )}
                {postureMeta && <span>{postureMeta.label}</span>}
                {postureMeta && hasDistance && (
                  <span aria-hidden="true" className="opacity-50">
                    ·
                  </span>
                )}
                {hasDistance && (
                  <span className="font-mono tabular-nums text-slate-100">
                    {Math.round(entry.viewingDistance as number)} cm
                  </span>
                )}
              </span>
            )}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-400 min-w-0">
            <span className={`font-semibold shrink-0 ${categoryColorClass}`}>{categoryLabel}</span>
            {!showContextBadge && postureMeta && (
              <>
                <span aria-hidden="true">·</span>
                <span className={`font-semibold shrink-0 ${postureMeta.colorClass}`}>
                  {postureMeta.label}
                </span>
              </>
            )}
            {!showContextBadge && hasDistance && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-slate-300 shrink-0">
                  {Math.round(entry.viewingDistance as number)} cm
                </span>
              </>
            )}
            {entry.details && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-slate-300 break-words min-w-0">{entry.details}</span>
              </>
            )}
          </div>
        </div>

        <div className="text-[11px] font-mono tabular-nums text-slate-400 whitespace-nowrap shrink-0 sm:text-right">
          <span>{entry.displayDate}</span>
          <span className="mx-1.5 text-slate-600" aria-hidden="true">
            ·
          </span>
          <span className="text-slate-300">{entry.displayTime}</span>
        </div>
      </li>
    );
  }
);
ActivityRow.displayName = 'ActivityRow';

export const UserActivityFeed: React.FC<UserActivityFeedProps> = ({
  userId,
  entries,
  variant,
  readOnly = false,
  showContextBadge = variant === 'compact',
  showQuickToggle = variant === 'compact',
  onViewAll,
  onClear,
}) => {
  const { t } = useLanguage();
  const [category, setCategory] = useState<UserActivityCategory | 'all'>('all');
  const [quickFilter, setQuickFilter] = useState<UserActivityQuickFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [compactLimit, setCompactLimit] = useState<number>(COMPACT_INITIAL_LIMIT);

  // Reset inline expansion whenever user or active quick chip changes
  useEffect(() => {
    setCompactLimit(COMPACT_INITIAL_LIMIT);
  }, [userId, quickFilter]);

  // Single-pass O(n) counts for all Overview filter chips
  const quickCounts = useMemo(
    () => countActivityQuickFilters(entries, userId),
    [entries, userId]
  );

  const scopedEntries = useMemo(
    () =>
      filterUserActivityLogs(
        entries,
        userId,
        variant === 'compact' ? 'all' : category,
        variant === 'compact' ? '' : searchQuery,
        showQuickToggle ? quickFilter : 'all'
      ),
    [entries, userId, variant, category, searchQuery, showQuickToggle, quickFilter]
  );

  const visibleEntries = useMemo(
    () =>
      variant === 'compact'
        ? scopedEntries.slice(0, compactLimit)
        : scopedEntries.slice(0, 120),
    [scopedEntries, variant, compactLimit]
  );

  const remainingInlineCount =
    variant === 'compact'
      ? Math.max(0, Math.min(scopedEntries.length, COMPACT_MAX_INLINE) - visibleEntries.length)
      : 0;

  const getCategoryLabel = (cat: UserActivityCategory): string => {
    if (cat === 'monitoring') return t('activity.filterMonitoring');
    if (cat === 'navigation') return t('activity.filterNavigation');
    if (cat === 'posture') return t('activity.filterPosture');
    if (cat === 'logs') return t('activity.filterLogs');
    return t('activity.filterAccount');
  };

  const getCategoryTextColor = (entry: UserActivityEntry): string => {
    if (entry.activityType === 'posture_deviation') return 'text-[#F43F5E]';
    if (entry.activityType === 'screenshot_captured' || entry.activityType === 'guardian_paused') {
      return 'text-[#F59E0B]';
    }
    if (
      entry.activityType === 'calibration_completed' ||
      entry.activityType === 'guardian_active' ||
      entry.activityType === 'session_start'
    ) {
      return 'text-[#00C49A]';
    }
    return 'text-slate-300';
  };

  const getPostureStatusMeta = (
    status: UserActivityEntry['postureStatus']
  ): PostureStatusMeta | null => {
    if (status === 'optimal') {
      return {
        label: t('admin.filterOptimal'),
        colorClass: 'text-[#00C49A]',
        badgeClass: 'bg-[#00C49A]/10 border-[#00C49A]/30 text-[#00C49A]',
        isAlert: false,
      };
    }
    if (status === 'attention') {
      return {
        label: t('admin.filterAttention'),
        colorClass: 'text-[#F59E0B]',
        badgeClass: 'bg-[#F59E0B]/10 border-[#F59E0B]/35 text-[#F59E0B]',
        isAlert: true,
      };
    }
    if (status === 'severe') {
      return {
        label: t('admin.filterSevere'),
        colorClass: 'text-[#F43F5E]',
        badgeClass: 'bg-[#F43F5E]/10 border-[#F43F5E]/35 text-[#F43F5E]',
        isAlert: true,
      };
    }
    return null;
  };

  const emptyStateTitle = useMemo(() => {
    if (!showQuickToggle) return t('activity.emptyTitle');
    if (quickFilter === 'alerts') return t('activity.emptyAlertsTitle');
    if (quickFilter === 'navigation') return t('activity.emptyNavigationTitle');
    if (quickFilter === 'calibration') return t('activity.emptyCalibrationTitle');
    if (quickFilter === 'general') return t('activity.emptyGeneralTitle');
    return t('activity.emptyTitle');
  }, [showQuickToggle, quickFilter, t]);

  const emptyStateDesc = useMemo(() => {
    if (!showQuickToggle) return t('activity.emptyDesc');
    if (quickFilter === 'alerts') return t('activity.emptyAlertsDesc');
    if (quickFilter === 'navigation') return t('activity.emptyNavigationDesc');
    if (quickFilter === 'calibration') return t('activity.emptyCalibrationDesc');
    if (quickFilter === 'general') return t('activity.emptyGeneralDesc');
    return t('activity.emptyDesc');
  }, [showQuickToggle, quickFilter, t]);

  const contextBadgeLabel = t('activity.contextBadgeLabel');

  return (
    <section className="w-full max-w-full min-w-0 rounded-2xl bg-[#0F172A] border border-[#334155]/70 overflow-hidden">
      {/* Header */}
      <div className="px-4 sm:px-5 py-4 border-b border-[#334155]/70 flex flex-wrap items-center justify-between gap-3 min-w-0">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0">
            <Activity className="w-4 h-4 text-[#00C49A] shrink-0" />
            <h3 className="text-sm font-bold text-white tracking-tight truncate">
              {variant === 'compact' ? t('activity.recentTitle') : t('activity.fullTitle')}
            </h3>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400">
            <span className="font-mono tabular-nums text-slate-300 break-words">{userId}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums whitespace-nowrap">
              {t('activity.eventCount', { count: scopedEntries.length })}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {variant === 'compact' && onViewAll && (
            <button
              type="button"
              onClick={onViewAll}
              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#1E293B] hover:bg-slate-700 border border-[#334155] text-xs font-semibold text-[#00C49A] transition-colors flex items-center gap-1 whitespace-nowrap"
            >
              <span>{t('activity.viewFullLog')}</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          )}
          {variant === 'full' && !readOnly && onClear && scopedEntries.length > 0 && (
            <button
              type="button"
              onClick={onClear}
              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#1E293B] hover:bg-slate-700 border border-[#334155] text-xs font-semibold text-slate-300 hover:text-white transition-colors flex items-center gap-1.5 whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5 text-slate-400" />
              <span>{t('activity.clearLog')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Overview Filter Chips Bar: All · Alerts · Navigation · Calibration · General Activity */}
      {showQuickToggle && (
        <div
          role="group"
          aria-label={`${t('activity.quickAlerts')} / ${t('activity.quickNavigation')} / ${t('activity.quickCalibration')} / ${t('activity.quickGeneral')}`}
          className="px-4 sm:px-5 py-2.5 border-b border-[#334155]/70 bg-[#0B1120]/50 flex overflow-x-auto no-scrollbar items-center gap-2 pb-2"
        >
          {(
            [
              {
                id: 'all' as const,
                label: t('activity.quickAll'),
                count: quickCounts.all,
                icon: null,
                activeClass: 'bg-[#1E293B] border-slate-500 text-white',
              },
              {
                id: 'alerts' as const,
                label: t('activity.quickAlerts'),
                count: quickCounts.alerts,
                icon: AlertTriangle,
                activeClass: 'bg-[#F59E0B]/15 border-[#F59E0B]/45 text-[#F59E0B]',
              },
              {
                id: 'navigation' as const,
                label: t('activity.quickNavigation'),
                count: quickCounts.navigation,
                icon: Compass,
                activeClass: 'bg-sky-500/15 border-sky-400/45 text-sky-300',
              },
              {
                id: 'calibration' as const,
                label: t('activity.quickCalibration'),
                count: quickCounts.calibration,
                icon: SlidersHorizontal,
                activeClass: 'bg-[#00C49A]/15 border-[#00C49A]/45 text-[#00C49A]',
              },
              {
                id: 'general' as const,
                label: t('activity.quickGeneral'),
                count: quickCounts.general,
                icon: null,
                activeClass: 'bg-[#00C49A]/10 border-[#00C49A]/35 text-[#00C49A]',
              },
            ] as const
          ).map((chip) => {
            const ChipIcon = chip.icon;
            const isActive = quickFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                aria-pressed={isActive}
                onClick={() => setQuickFilter(chip.id)}
                className={`px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00C49A] ${
                  isActive
                    ? chip.activeClass
                    : 'bg-[#0F172A] border-[#334155]/80 text-slate-400 hover:text-slate-100 hover:border-slate-500'
                }`}
              >
                {ChipIcon && <ChipIcon className="w-3.5 h-3.5 shrink-0" />}
                <span>{chip.label}</span>
                <span className="font-mono tabular-nums text-[11px] opacity-80">
                  {chip.count}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Full-mode Filter Bar */}
      {variant === 'full' && (
        <div className="px-4 sm:px-5 py-3 border-b border-[#334155]/70 bg-[#0B1120]/50 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex overflow-x-auto no-scrollbar items-center gap-2 pb-1">
            {CATEGORY_TABS.map((tab) => {
              const active = category === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCategory(tab.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[#00C49A]/15 text-[#00C49A] border border-[#00C49A]/35'
                      : 'text-slate-400 hover:text-slate-100 hover:bg-[#1E293B] border border-transparent'
                  }`}
                >
                  {t(tab.labelKey)}
                </button>
              );
            })}
          </div>

          <div className="relative w-full lg:w-64 shrink-0">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('activity.searchPlaceholder')}
              aria-label={t('activity.searchPlaceholder')}
              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#0F172A] border border-[#334155] text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#00C49A]"
            />
          </div>
        </div>
      )}

      {/* Activity Rows */}
      {visibleEntries.length === 0 ? (
        <div className="px-5 py-8 text-center">
          <p className="text-xs font-semibold text-slate-300">{emptyStateTitle}</p>
          <p className="text-[11px] text-slate-500 mt-1 max-w-md mx-auto">
            {emptyStateDesc}
          </p>
        </div>
      ) : (
        <>
          <ul className="divide-y divide-[#334155]/60 max-h-[420px] overflow-y-auto">
            {visibleEntries.map((entry) => (
              <ActivityRow
                key={entry.id}
                entry={entry}
                showContextBadge={showContextBadge}
                categoryLabel={getCategoryLabel(entry.category)}
                categoryColorClass={getCategoryTextColor(entry)}
                postureMeta={getPostureStatusMeta(entry.postureStatus)}
                contextBadgeLabel={contextBadgeLabel}
              />
            ))}
          </ul>

          {/* Progressive Drill-Down Footer for Overview Compact Mode */}
          {variant === 'compact' &&
            (remainingInlineCount > 0 || compactLimit > COMPACT_INITIAL_LIMIT) && (
              <div className="px-5 py-2.5 border-t border-[#334155]/60 bg-[#0B1120]/40 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  {remainingInlineCount > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setCompactLimit((prev) =>
                          Math.min(COMPACT_MAX_INLINE, prev + COMPACT_STEP_SIZE)
                        )
                      }
                      className="px-3 py-1 rounded-lg bg-[#1E293B] hover:bg-slate-700 border border-[#334155] text-slate-200 font-semibold transition-colors inline-flex items-center gap-1"
                    >
                      <ChevronDown className="w-3.5 h-3.5 text-[#00C49A]" />
                      <span>
                        {t('activity.showMoreCount', {
                          count: Math.min(COMPACT_STEP_SIZE, remainingInlineCount),
                        })}
                      </span>
                    </button>
                  )}
                  {compactLimit > COMPACT_INITIAL_LIMIT && (
                    <button
                      type="button"
                      onClick={() => setCompactLimit(COMPACT_INITIAL_LIMIT)}
                      className="px-2.5 py-1 rounded-lg text-slate-400 hover:text-slate-200 font-semibold transition-colors inline-flex items-center gap-1"
                    >
                      <ChevronUp className="w-3.5 h-3.5" />
                      <span>{t('activity.showLess')}</span>
                    </button>
                  )}
                </div>

                {scopedEntries.length > COMPACT_MAX_INLINE && onViewAll && (
                  <button
                    type="button"
                    onClick={onViewAll}
                    className="text-[11px] font-semibold text-[#00C49A] hover:underline inline-flex items-center gap-1"
                  >
                    <span>{t('activity.viewFullLog')}</span>
                    <ChevronRight className="w-3 h-3" />
                  </button>
                )}
              </div>
            )}
        </>
      )}
    </section>
  );
};
