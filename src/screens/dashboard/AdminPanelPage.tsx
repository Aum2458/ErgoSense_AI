import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Search,
  RefreshCcw,
  Download,
  ArrowUpRight,
  ChevronRight,
  X,
  RotateCcw,
  Camera,
  Sliders,
  Activity,
  FileText,
  ScanFace,
  ShieldCheck,
  Maximize2,
  Clock,
} from 'lucide-react';
import {
  AdminUserDetail,
  AdminUserSummary,
  BiometricLogEntry,
  DailyWorkSession,
  LiveTelemetry,
  PostureScreenshotRecord,
  UserAccountProfile,
  WorkDistribution,
  buildLocalAdminUserDetail,
  buildLocalAdminUserSummaries,
  fetchAdminUserDetail,
  fetchAdminUsers,
  subscribeToAdminChannel,
} from '../../services/telemetryClient.ts';
import {
  AdminExportScope,
  UserExportDateRange,
  UserExportFilterOptions,
  UserExportStatusFilter,
  buildAdminExportJson,
  buildAdminSummaryCsv,
  buildSelectedUserDetailedCsv,
  buildSelectedUserDetailedJson,
  buildSelectedUserSummaryCsv,
  filterAndFormatUserDetail,
  mergeAdminUserSummaries,
} from '../../lib/admin-export.ts';
import {
  getLocalDateKey,
  mergeBiometricLogEntries,
  mergeDailyWorkSessions,
  normalizeDailyWorkSession,
  telemetryRecordToBiometricEntry,
} from '../../lib/live-ergo-metrics.ts';
import { useLanguage } from '../../i18n/LanguageContext.tsx';
import {
  getLocalizedPersonaLabel,
  translateFsmState,
  translatePostureIssueType,
} from '../../i18n/translations.ts';
import { UserActivityEntry } from '../../types/ergosense.ts';
import { mergeUserActivityLogs } from '../../lib/role-access.ts';
import { safeFixed, safeTimestampMs } from '../../lib/input-sanitizers.ts';
import { UserActivityFeed } from '../../components/UserActivityFeed.tsx';
import type { AppRoutePath } from '../../components/DashboardShell.tsx';

interface AdminPanelPageProps {
  profiles: UserAccountProfile[];
  activeUserId: string;
  adminSessionToken?: string | null;
  activeTelemetry: LiveTelemetry;
  activeWorkDistribution: WorkDistribution;
  activeBiometricLogs: BiometricLogEntry[];
  activeScreenshots: PostureScreenshotRecord[];
  activeActivityLogs?: UserActivityEntry[];
  onSwitchUser: (userId: string) => void;
  onNavigate: (path: AppRoutePath) => void;
}

type StatusFilter = 'all' | 'optimal' | 'attention' | 'severe';
type FaceFilter = 'all' | 'enrolled' | 'unenrolled';
type SortOption = 'recent' | 'scoreAsc' | 'scoreDesc' | 'workDesc' | 'shotsDesc';
type DrawerTab = 'overview' | 'telemetry' | 'logs' | 'screenshots' | 'activity';

function formatDurationMinutes(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(totalMinutes) ? totalMinutes : 0));
  const hrs = Math.floor(safe / 60);
  const mins = safe % 60;
  return `${hrs}h ${String(mins).padStart(2, '0')}m`;
}

function dedupeBiometricLogs(
  userId: string,
  primary: BiometricLogEntry[],
  secondary: BiometricLogEntry[]
): BiometricLogEntry[] {
  const byKey = new Map<string, BiometricLogEntry>();
  for (const item of [...secondary, ...primary]) {
    if (!item || item.userId !== userId) continue;
    const tsSec = Math.floor(safeTimestampMs(item.timestamp) / 1000);
    const key = `${item.userId}|${tsSec}|${safeFixed(item.neckFlexion, 1)}|${safeFixed(Math.abs(Number(item.shoulderTilt) || 0), 1)}`;
    byKey.set(key, item);
  }
  return Array.from(byKey.values())
    .sort((a, b) => safeTimestampMs(b.timestamp) - safeTimestampMs(a.timestamp))
    .slice(0, 250);
}

function formatShortTime(iso?: string): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function triggerFileDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const AdminPanelPage: React.FC<AdminPanelPageProps> = ({
  profiles,
  activeUserId,
  adminSessionToken = null,
  activeTelemetry,
  activeWorkDistribution,
  activeBiometricLogs,
  activeScreenshots,
  activeActivityLogs = [],
  onSwitchUser,
  onNavigate,
}) => {
  const { lang, t } = useLanguage();

  const [users, setUsers] = useState<AdminUserSummary[]>(() =>
    buildLocalAdminUserSummaries(profiles)
  );
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [feedStatus, setFeedStatus] = useState<'connected' | 'connecting' | 'disconnected'>(
    'connecting'
  );
  const [notice, setNotice] = useState<string | null>(null);

  // Filters & sorting
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [faceFilter, setFaceFilter] = useState<FaceFilter>('all');
  const [sortBy, setSortBy] = useState<SortOption>('recent');

  // Export scope choice: All Users Summary vs. Selected User Comprehensive Telemetry
  const [exportScope, setExportScope] = useState<Exclude<AdminExportScope, 'detailed'>>('summary');
  const [exportTargetUserId, setExportTargetUserId] = useState<string>(activeUserId);
  const [exportingFormat, setExportingFormat] = useState<'csv' | 'json' | null>(null);

  // Right slide-over inspection drawer state
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('overview');
  const [drawerDetail, setDrawerDetail] = useState<AdminUserDetail | null>(null);
  const [drawerLoading, setDrawerLoading] = useState<boolean>(false);
  const [drawerExportRange, setDrawerExportRange] = useState<UserExportDateRange>('all');
  const [drawerExportStatus, setDrawerExportStatus] = useState<UserExportStatusFilter>('all');
  const [lightboxShot, setLightboxShot] = useState<PostureScreenshotRecord | null>(null);

  // Reset drawer export filters when switching inspected user
  useEffect(() => {
    setDrawerExportRange('all');
    setDrawerExportStatus('all');
  }, [selectedUserId]);

  const filteredDrawerExport = useMemo(() => {
    if (!drawerDetail) return null;
    return filterAndFormatUserDetail(drawerDetail, {
      dateRange: drawerExportRange,
      statusFilter: drawerExportStatus,
      referenceDateKey: getLocalDateKey(),
    });
  }, [drawerDetail, drawerExportRange, drawerExportStatus]);

  // Keep export target userId valid and synced with the roster
  useEffect(() => {
    if (users.length === 0) return;
    if (!exportTargetUserId || !users.some((u) => u.userId === exportTargetUserId)) {
      setExportTargetUserId(
        users.some((u) => u.userId === activeUserId) ? activeUserId : users[0].userId
      );
    }
  }, [users, activeUserId, exportTargetUserId]);

  const loadAllUsers = useCallback(
    async (silent = false) => {
      if (!silent) setRefreshing(true);
      const localSummaries = buildLocalAdminUserSummaries(profiles);
      try {
        const res = await fetchAdminUsers(getLocalDateKey(), adminSessionToken);
        const merged = mergeAdminUserSummaries(res.users || [], localSummaries);
        setUsers(merged);
      } catch {
        setUsers((prev) => mergeAdminUserSummaries(prev, localSummaries));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [profiles, adminSessionToken]
  );

  // Initial load + reload when profile roster changes
  useEffect(() => {
    loadAllUsers(false).catch(() => {});
  }, [loadAllUsers]);

  // Keep active user's row synced immediately with live root monitor context
  useEffect(() => {
    if (!activeUserId) return;
    const todayKey = getLocalDateKey();
    const activeWork = normalizeDailyWorkSession(
      activeWorkDistribution,
      activeUserId,
      activeWorkDistribution.dateKey || todayKey
    );

    setUsers((prev) => {
      const exists = prev.some((u) => u.userId === activeUserId);
      if (!exists) {
        return mergeAdminUserSummaries(prev, buildLocalAdminUserSummaries(profiles));
      }
      return prev.map((u) => {
        if (u.userId !== activeUserId) return u;
        const mergedWork =
          u.todayWorkSession.dateKey === activeWork.dateKey
            ? mergeDailyWorkSessions(u.todayWorkSession, activeWork)
            : activeWork;
        const nextTelemetry =
          activeTelemetry.userId === activeUserId ? activeTelemetry : u.latestTelemetry;
        const severeShots = activeScreenshots.filter(
          (s) => s.userId === activeUserId && s.severity === 'severe'
        ).length;
        const totalShots = activeScreenshots.filter((s) => s.userId === activeUserId).length;
        const totalLogs = activeBiometricLogs.filter((b) => b.userId === activeUserId).length;
        const totalActivities = activeActivityLogs.filter((a) => a.userId === activeUserId).length;

        return {
          ...u,
          latestTelemetry: nextTelemetry,
          todayWorkSession: mergedWork,
          biometricLogCount: Math.max(u.biometricLogCount, totalLogs),
          screenshotCount: Math.max(u.screenshotCount, totalShots),
          severeScreenshotCount: Math.max(u.severeScreenshotCount, severeShots),
          activityCount: Math.max(u.activityCount ?? 0, totalActivities),
          lastActiveAt: nextTelemetry.timestamp || u.lastActiveAt,
        };
      });
    });

    // Patch open drawer live if currently inspecting the active user
    setDrawerDetail((prev) => {
      if (!prev || prev.summary.userId !== activeUserId) return prev;
      const mergedLogs = dedupeBiometricLogs(
        activeUserId,
        activeBiometricLogs,
        prev.biometricLogs
      );
      const shotMap = new Map<string, PostureScreenshotRecord>();
      for (const s of [...activeScreenshots, ...prev.screenshots]) {
        if (s.userId === activeUserId) shotMap.set(s.id, s);
      }
      const mergedShots = Array.from(shotMap.values()).sort(
        (a, b) => safeTimestampMs(b.capturedAtIso) - safeTimestampMs(a.capturedAtIso)
      );
      const mergedActivities = mergeUserActivityLogs(
        activeUserId,
        activeActivityLogs,
        prev.activityLogs || []
      );
      return {
        ...prev,
        summary: {
          ...prev.summary,
          latestTelemetry:
            activeTelemetry.userId === activeUserId
              ? activeTelemetry
              : prev.summary.latestTelemetry,
          todayWorkSession:
            prev.summary.todayWorkSession.dateKey === activeWork.dateKey
              ? mergeDailyWorkSessions(prev.summary.todayWorkSession, activeWork)
              : activeWork,
          biometricLogCount: Math.max(prev.summary.biometricLogCount, mergedLogs.length),
          screenshotCount: Math.max(prev.summary.screenshotCount, mergedShots.length),
          activityCount: Math.max(prev.summary.activityCount ?? 0, mergedActivities.length),
        },
        biometricLogs: mergedLogs,
        screenshots: mergedShots,
        activityLogs: mergedActivities,
      };
    });
  }, [
    activeUserId,
    activeTelemetry,
    activeWorkDistribution,
    activeBiometricLogs,
    activeScreenshots,
    activeActivityLogs,
    profiles,
  ]);

  // Subscribe to cross-user Admin real-time updates (Pusher + SSE /api/stream?scope=all)
  useEffect(() => {
    const unsubscribe = subscribeToAdminChannel({
      adminToken: adminSessionToken,
      onStatusChange: (status) => setFeedStatus(status),
      onTelemetry: (rec) => {
        if (!rec?.userId) return;
        setUsers((prev) => {
          const found = prev.some((u) => u.userId === rec.userId);
          if (!found) {
            loadAllUsers(true).catch(() => {});
            return prev;
          }
          return prev.map((u) => {
            if (u.userId !== rec.userId) return u;
            return {
              ...u,
              latestTelemetry: rec,
              telemetryCount: u.telemetryCount + 1,
              biometricLogCount: Math.max(u.biometricLogCount, u.telemetryCount + 1),
              lastActiveAt: rec.timestamp || new Date().toISOString(),
            };
          });
        });

        setDrawerDetail((prev) => {
          if (!prev || prev.summary.userId !== rec.userId) return prev;
          const nextHistory = [
            rec,
            ...prev.telemetryHistory.filter((item) => item.id !== rec.id),
          ].slice(0, 200);
          const asLog = telemetryRecordToBiometricEntry(rec, rec.userId);
          const nextLogs = dedupeBiometricLogs(rec.userId, [asLog], prev.biometricLogs);
          return {
            ...prev,
            summary: {
              ...prev.summary,
              latestTelemetry: rec,
              lastActiveAt: rec.timestamp || prev.summary.lastActiveAt,
            },
            telemetryHistory: nextHistory,
            biometricLogs: nextLogs,
          };
        });
      },
      onScreenshot: (shot) => {
        if (!shot?.userId) return;
        setUsers((prev) =>
          prev.map((u) => {
            if (u.userId !== shot.userId) return u;
            return {
              ...u,
              screenshotCount: u.screenshotCount + 1,
              severeScreenshotCount:
                u.severeScreenshotCount + (shot.severity === 'severe' ? 1 : 0),
              lastActiveAt: shot.capturedAtIso || u.lastActiveAt,
            };
          })
        );
        setDrawerDetail((prev) => {
          if (!prev || prev.summary.userId !== shot.userId) return prev;
          if (prev.screenshots.some((s) => s.id === shot.id)) return prev;
          return {
            ...prev,
            summary: {
              ...prev.summary,
              screenshotCount: prev.summary.screenshotCount + 1,
            },
            screenshots: [shot, ...prev.screenshots],
          };
        });
      },
      onWorkSession: (sess) => {
        if (!sess?.userId) return;
        setUsers((prev) =>
          prev.map((u) => {
            if (u.userId !== sess.userId) return u;
            const merged =
              u.todayWorkSession.dateKey === sess.dateKey
                ? mergeDailyWorkSessions(u.todayWorkSession, sess)
                : u.todayWorkSession;
            return {
              ...u,
              todayWorkSession: merged,
            };
          })
        );
      },
      onUserUpdated: () => {
        loadAllUsers(true).catch(() => {});
      },
      onActivity: (act) => {
        if (!act?.userId) return;
        setUsers((prev) =>
          prev.map((u) => {
            if (u.userId !== act.userId) return u;
            return {
              ...u,
              activityCount: (u.activityCount ?? 0) + 1,
              lastActiveAt: act.timestamp || u.lastActiveAt,
            };
          })
        );
        setDrawerDetail((prev) => {
          if (!prev || prev.summary.userId !== act.userId) return prev;
          const mergedActivities = mergeUserActivityLogs(
            act.userId,
            [act],
            prev.activityLogs || []
          );
          return {
            ...prev,
            summary: {
              ...prev.summary,
              activityCount: Math.max(prev.summary.activityCount ?? 0, mergedActivities.length),
            },
            activityLogs: mergedActivities,
          };
        });
      },
    });

    return () => unsubscribe();
  }, [loadAllUsers, adminSessionToken]);

  // Load isolated drill-down detail whenever selectedUserId changes
  const openUserInspector = useCallback(
    async (userId: string) => {
      setSelectedUserId(userId);
      setExportTargetUserId(userId);
      setDrawerTab('overview');
      setDrawerLoading(true);

      const matchedProfile = profiles.find((p) => p.userId === userId);
      const localDetail = buildLocalAdminUserDetail(userId, matchedProfile, getLocalDateKey());
      const currentSummary = users.find((u) => u.userId === userId);
      if (currentSummary) {
        localDetail.summary = mergeAdminUserSummaries([currentSummary], [localDetail.summary])[0];
      }
      setDrawerDetail(localDetail);

      try {
        const remote = await fetchAdminUserDetail(userId, getLocalDateKey(), adminSessionToken);
        const mergedSummary = mergeAdminUserSummaries([remote.summary], [localDetail.summary])[0];

        const remoteTelemetry = (remote.telemetryHistory || []).filter(
          (item) => item.userId === userId
        );
        const mergedLogs = mergeBiometricLogEntries(
          userId,
          localDetail.biometricLogs,
          remoteTelemetry
        );

        const shotMap = new Map<string, PostureScreenshotRecord>();
        for (const s of [...(remote.screenshots || []), ...localDetail.screenshots]) {
          if (s.userId === userId) {
            shotMap.set(s.id, s);
          }
        }
        const mergedShots = Array.from(shotMap.values()).sort(
          (a, b) => safeTimestampMs(b.capturedAtIso) - safeTimestampMs(a.capturedAtIso)
        );

        const workMap = new Map<string, DailyWorkSession>();
        for (const w of [...(remote.workHistory || []), ...localDetail.workHistory]) {
          if (w.userId !== userId) continue;
          const prevW = workMap.get(w.dateKey);
          workMap.set(w.dateKey, prevW ? mergeDailyWorkSessions(prevW, w) : w);
        }
        const mergedWorkHistory = Array.from(workMap.values()).sort((a, b) =>
          b.dateKey.localeCompare(a.dateKey)
        );

        const mergedActivities = mergeUserActivityLogs(
          userId,
          remote.activityLogs || [],
          localDetail.activityLogs || []
        );

        setDrawerDetail({
          summary: {
            ...mergedSummary,
            biometricLogCount: Math.max(mergedSummary.biometricLogCount, mergedLogs.length),
            screenshotCount: Math.max(mergedSummary.screenshotCount, mergedShots.length),
            activityCount: Math.max(mergedSummary.activityCount ?? 0, mergedActivities.length),
          },
          telemetryHistory:
            remoteTelemetry.length > 0 ? remoteTelemetry : localDetail.telemetryHistory,
          biometricLogs: mergedLogs,
          screenshots: mergedShots,
          workHistory: mergedWorkHistory,
          activityLogs: mergedActivities,
          personalBaseline:
            mergedSummary.baseline || remote.personalBaseline || localDetail.personalBaseline,
        });
      } catch {
        // Keep local isolated detail cleanly
      } finally {
        setDrawerLoading(false);
      }
    },
    [profiles, users, adminSessionToken]
  );

  // Close drawer or lightbox on Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (lightboxShot) {
          setLightboxShot(null);
        } else if (selectedUserId) {
          setSelectedUserId(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxShot, selectedUserId]);

  const handleSwitchWorkspace = (userId: string, displayName: string) => {
    onSwitchUser(userId);
    setNotice(t('admin.switchedNotice', { name: displayName, userId }));
    setSelectedUserId(null);
    onNavigate('/');
  };

  // Derived filtered & sorted user list
  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = users.filter((u) => {
      if (q) {
        const hay = `${u.displayName} ${u.userId} ${u.email} ${u.persona}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (statusFilter !== 'all' && u.latestTelemetry.status !== statusFilter) {
        return false;
      }
      if (faceFilter === 'enrolled' && !u.faceSignatureEnrolled) return false;
      if (faceFilter === 'unenrolled' && u.faceSignatureEnrolled) return false;
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'scoreAsc') {
        return a.latestTelemetry.ergoScore - b.latestTelemetry.ergoScore;
      }
      if (sortBy === 'scoreDesc') {
        return b.latestTelemetry.ergoScore - a.latestTelemetry.ergoScore;
      }
      if (sortBy === 'workDesc') {
        const wa =
          a.todayWorkSession.optimalSec +
          a.todayWorkSession.moderateSec +
          a.todayWorkSession.highRiskSec;
        const wb =
          b.todayWorkSession.optimalSec +
          b.todayWorkSession.moderateSec +
          b.todayWorkSession.highRiskSec;
        return wb - wa;
      }
      if (sortBy === 'shotsDesc') {
        return b.screenshotCount - a.screenshotCount;
      }
      return safeTimestampMs(b.lastActiveAt) - safeTimestampMs(a.lastActiveAt);
    });
  }, [users, searchQuery, statusFilter, faceFilter, sortBy]);

  // Aggregate KPI strip across all users
  const kpis = useMemo(() => {
    const totalUsers = users.length;
    const avgScore =
      totalUsers > 0
        ? Math.round(
            users.reduce((acc, u) => acc + u.latestTelemetry.ergoScore, 0) / totalUsers
          )
        : 0;
    const attentionUsers = users.filter(
      (u) => u.latestTelemetry.status !== 'optimal'
    ).length;
    const totalWorkMins = users.reduce(
      (acc, u) =>
        acc +
        u.todayWorkSession.optimalMins +
        u.todayWorkSession.moderateMins +
        u.todayWorkSession.highRiskMins,
      0
    );
    const totalScreenshots = users.reduce((acc, u) => acc + u.screenshotCount, 0);
    return { totalUsers, avgScore, attentionUsers, totalWorkMins, totalScreenshots };
  }, [users]);

  const loadComprehensiveUserDetail = useCallback(
    async (userId: string, dateStamp: string): Promise<AdminUserDetail | null> => {
      const targetSummary = users.find((u) => u.userId === userId);
      if (!targetSummary) return null;

      // Reuse already-loaded drawer detail if it matches this exact userId and isn't still loading
      if (drawerDetail && drawerDetail.summary.userId === userId && !drawerLoading) {
        return {
          ...drawerDetail,
          summary: mergeAdminUserSummaries([targetSummary], [drawerDetail.summary])[0],
        };
      }

      const prof = profiles.find((p) => p.userId === userId);
      const localDetail = buildLocalAdminUserDetail(userId, prof, dateStamp);
      const baseSummary = mergeAdminUserSummaries([targetSummary], [localDetail.summary])[0];

      try {
        const remote = await fetchAdminUserDetail(userId, dateStamp, adminSessionToken);
        const mergedSummary = mergeAdminUserSummaries([remote.summary], [baseSummary])[0];
        const remoteTelemetry = (remote.telemetryHistory || []).filter(
          (r) => r.userId === userId
        );
        const mergedLogs = mergeBiometricLogEntries(
          userId,
          localDetail.biometricLogs,
          remoteTelemetry
        );
        const shotMap = new Map<string, PostureScreenshotRecord>();
        for (const s of [...(remote.screenshots || []), ...localDetail.screenshots]) {
          if (s.userId === userId) shotMap.set(s.id, s);
        }
        const workMap = new Map<string, DailyWorkSession>();
        for (const w of [...(remote.workHistory || []), ...localDetail.workHistory]) {
          if (w.userId !== userId) continue;
          const prevW = workMap.get(w.dateKey);
          workMap.set(w.dateKey, prevW ? mergeDailyWorkSessions(prevW, w) : w);
        }
        const mergedActivities = mergeUserActivityLogs(
          userId,
          remote.activityLogs || [],
          localDetail.activityLogs || []
        );

        return {
          summary: {
            ...mergedSummary,
            biometricLogCount: Math.max(mergedSummary.biometricLogCount, mergedLogs.length),
            screenshotCount: Math.max(mergedSummary.screenshotCount, shotMap.size),
            activityCount: Math.max(mergedSummary.activityCount ?? 0, mergedActivities.length),
          },
          telemetryHistory:
            remoteTelemetry.length > 0 ? remoteTelemetry : localDetail.telemetryHistory,
          biometricLogs: mergedLogs,
          screenshots: Array.from(shotMap.values()).sort(
            (a, b) => safeTimestampMs(b.capturedAtIso) - safeTimestampMs(a.capturedAtIso)
          ),
          workHistory: Array.from(workMap.values()).sort((a, b) =>
            b.dateKey.localeCompare(a.dateKey)
          ),
          activityLogs: mergedActivities,
          personalBaseline:
            mergedSummary.baseline || remote.personalBaseline || localDetail.personalBaseline,
        };
      } catch {
        return {
          ...localDetail,
          summary: baseSummary,
        };
      }
    },
    [users, profiles, drawerDetail, drawerLoading, adminSessionToken]
  );

  // Download comprehensive detailed telemetry for a specific selected user (CSV or JSON)
  const handleDownloadSelectedUser = async (
    targetUid: string,
    format: 'csv' | 'json',
    fileSlug: string = 'detailed-telemetry',
    filterOptions?: UserExportFilterOptions
  ) => {
    if (exportingFormat || !targetUid) return;
    setExportingFormat(format);
    try {
      const dateStamp = getLocalDateKey();
      const detail = await loadComprehensiveUserDetail(targetUid, dateStamp);
      if (!detail) return;

      const resolvedFilters: UserExportFilterOptions = {
        ...filterOptions,
        referenceDateKey: dateStamp,
      };
      const safeId = detail.summary.userId.replace(/[^a-z0-9_-]/gi, '_');
      if (format === 'csv') {
        const csvContent = buildSelectedUserDetailedCsv(detail, resolvedFilters);
        triggerFileDownload(
          csvContent,
          `ergosense-user-${safeId}-${fileSlug}-${dateStamp}.csv`,
          'text/csv;charset=utf-8;'
        );
      } else {
        const jsonContent = buildSelectedUserDetailedJson(detail, resolvedFilters);
        triggerFileDownload(
          jsonContent,
          `ergosense-user-${safeId}-${fileSlug}-${dateStamp}.json`,
          'application/json;charset=utf-8;'
        );
      }

      setNotice(
        t('admin.exportSelectedUserSuccess', {
          name: detail.summary.displayName,
          userId: detail.summary.userId,
          format: format.toUpperCase(),
        })
      );
    } finally {
      setExportingFormat(null);
    }
  };

  // Download filtered & formatted single-user summary CSV directly from the inspection drawer
  const handleDownloadUserSummaryCsv = async (
    targetUid: string,
    filterOptions?: UserExportFilterOptions
  ) => {
    if (exportingFormat || !targetUid) return;
    setExportingFormat('csv');
    try {
      const dateStamp = getLocalDateKey();
      const detail = await loadComprehensiveUserDetail(targetUid, dateStamp);
      if (!detail) return;

      const safeId = detail.summary.userId.replace(/[^a-z0-9_-]/gi, '_');
      const csvContent = buildSelectedUserSummaryCsv(detail, {
        ...filterOptions,
        referenceDateKey: dateStamp,
      });
      triggerFileDownload(
        csvContent,
        `ergosense-user-${safeId}-summary-${dateStamp}.csv`,
        'text/csv;charset=utf-8;'
      );
      setNotice(
        t('admin.exportUserSummarySuccess', {
          name: detail.summary.displayName,
          userId: detail.summary.userId,
        })
      );
    } finally {
      setExportingFormat(null);
    }
  };

  // Top toolbar export handler: All Users Summary vs. Selected User Detailed (CSV or JSON)
  const handleExport = async (format: 'csv' | 'json') => {
    if (exportingFormat || users.length === 0) return;

    if (exportScope === 'selected_user') {
      const resolvedUid =
        exportTargetUserId && users.some((u) => u.userId === exportTargetUserId)
          ? exportTargetUserId
          : users[0].userId;
      await handleDownloadSelectedUser(resolvedUid, format);
      return;
    }

    setExportingFormat(format);
    try {
      const dateStamp = getLocalDateKey();
      if (format === 'csv') {
        const csvContent = buildAdminSummaryCsv(users);
        triggerFileDownload(
          csvContent,
          `ergosense-admin-all-users-summary-${dateStamp}.csv`,
          'text/csv;charset=utf-8;'
        );
      } else {
        const jsonContent = buildAdminExportJson('summary', users, []);
        triggerFileDownload(
          jsonContent,
          `ergosense-admin-all-users-summary-${dateStamp}.json`,
          'application/json;charset=utf-8;'
        );
      }

      setNotice(
        t('admin.exportSuccess', {
          scope: t('admin.exportScopeAllSummary'),
          count: users.length,
          format: format.toUpperCase(),
        })
      );
    } finally {
      setExportingFormat(null);
    }
  };

  const getStatusMeta = (status: 'optimal' | 'attention' | 'severe') => {
    if (status === 'optimal') {
      return { label: t('admin.filterOptimal'), color: 'text-[#00C49A]' };
    }
    if (status === 'attention') {
      return { label: t('admin.filterAttention'), color: 'text-[#F59E0B]' };
    }
    return { label: t('admin.filterSevere'), color: 'text-[#F43F5E]' };
  };

  return (
    <div className="w-full min-w-0 space-y-5 sm:space-y-6">
      {/* Header Row */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 min-w-0">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-3 flex-wrap">
            <h2 className="text-xl sm:text-2xl font-bold text-white tracking-tight break-words">
              {t('admin.title')}
            </h2>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300">
              <span
                className={`w-2 h-2 rounded-full ${
                  feedStatus === 'connected'
                    ? 'bg-[#00C49A]'
                    : feedStatus === 'connecting'
                    ? 'bg-[#F59E0B]'
                    : 'bg-slate-500'
                }`}
              />
              {feedStatus === 'connected'
                ? t('admin.liveSyncOn')
                : feedStatus === 'connecting'
                ? t('admin.liveSyncConnecting')
                : t('admin.liveSyncOffline')}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-400 max-w-3xl leading-relaxed break-words">
            {t('admin.subtitle')}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => loadAllUsers(false)}
            disabled={refreshing}
            className="min-h-[38px] px-3.5 py-2 rounded-xl bg-[#0F172A] hover:bg-[#1E293B] border border-[#334155] text-xs font-semibold text-slate-200 transition-colors flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
          >
            <RefreshCcw className={`w-3.5 h-3.5 text-[#00C49A] ${refreshing ? 'animate-spin' : ''}`} />
            <span>{t('admin.refresh')}</span>
          </button>
        </div>
      </div>

      {/* Inline Action Notice */}
      {notice && (
        <div className="rounded-xl bg-[#0F172A] border border-[#00C49A]/40 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-slate-200 min-w-0">
          <span className="min-w-0 break-words">{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label={t('common.close')}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Single-Elevation Aggregate KPI Strip */}
      <section className="rounded-2xl bg-[#0F172A] border border-[#334155]/70 overflow-hidden grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[#334155]/70">
        <div className="p-3.5 sm:p-5 min-w-0">
          <div className="text-xs text-slate-400 break-words">{t('admin.kpiTotalUsers')}</div>
          <div className="mt-1.5 text-xl sm:text-2xl font-bold font-mono tabular-nums text-white">
            {kpis.totalUsers}
          </div>
        </div>
        <div className="p-3.5 sm:p-5 min-w-0">
          <div className="text-xs text-slate-400 break-words">{t('admin.kpiAvgScore')}</div>
          <div
            className={`mt-1.5 text-xl sm:text-2xl font-bold font-mono tabular-nums ${
              kpis.avgScore >= 80
                ? 'text-[#00C49A]'
                : kpis.avgScore >= 65
                ? 'text-[#F59E0B]'
                : 'text-[#F43F5E]'
            }`}
          >
            {kpis.avgScore}
            <span className="text-xs font-normal text-slate-500 ml-1">/100</span>
          </div>
        </div>
        <div className="p-3.5 sm:p-5 min-w-0">
          <div className="text-xs text-slate-400 break-words">{t('admin.kpiAttentionUsers')}</div>
          <div
            className={`mt-1.5 text-xl sm:text-2xl font-bold font-mono tabular-nums ${
              kpis.attentionUsers > 0 ? 'text-[#F59E0B]' : 'text-[#00C49A]'
            }`}
          >
            {kpis.attentionUsers}
          </div>
        </div>
        <div className="p-3.5 sm:p-5 min-w-0">
          <div className="text-xs text-slate-400 break-words">{t('admin.kpiCombinedWork')}</div>
          <div className="mt-1.5 text-xl sm:text-2xl font-bold font-mono tabular-nums text-white">
            {formatDurationMinutes(kpis.totalWorkMins)}
          </div>
        </div>
        <div className="p-3.5 sm:p-5 col-span-2 sm:col-span-1 min-w-0">
          <div className="text-xs text-slate-400 break-words">{t('admin.kpiScreenshots')}</div>
          <div className="mt-1.5 text-xl sm:text-2xl font-bold font-mono tabular-nums text-white">
            {kpis.totalScreenshots}
          </div>
        </div>
      </section>

      {/* Main Operations Surface: Filter Toolbar + Table/Cards */}
      <section className="rounded-2xl bg-[#0F172A] border border-[#334155]/70 overflow-hidden min-w-0">
        {/* Search, Filter, Sort & Flexible Export Bar */}
        <div className="p-4 sm:p-5 border-b border-[#334155]/70 space-y-3 min-w-0">
          <div className="flex flex-col xl:flex-row xl:items-center gap-3 justify-between min-w-0">
            {/* Search Input */}
            <div className="relative flex-1 w-full xl:max-w-md min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('admin.searchPlaceholder')}
                className="min-h-[38px] w-full pl-9 pr-3 py-2 rounded-xl bg-[#0B1120] border border-[#334155] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#00C49A]"
              />
            </div>

            {/* Export Scope Toggle (All Users Summary vs. Selected User Detailed) + User Picker + CSV / JSON */}
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <div
                role="group"
                aria-label="Export scope"
                className="inline-flex flex-wrap max-w-full p-1 rounded-xl bg-[#0B1120] border border-[#334155] gap-0.5"
              >
                {([
                  { id: 'summary' as const, label: t('admin.exportScopeAllSummary') },
                  { id: 'selected_user' as const, label: t('admin.exportScopeSelectedUser') },
                ]).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setExportScope(opt.id)}
                    className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                      exportScope === opt.id
                        ? 'bg-[#1E293B] text-[#00C49A]'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {exportScope === 'selected_user' && users.length > 0 && (
                <select
                  aria-label={t('admin.selectUserForExport')}
                  value={exportTargetUserId}
                  onChange={(e) => setExportTargetUserId(e.target.value)}
                  className="min-h-[38px] w-full sm:w-auto sm:max-w-[220px] px-2.5 py-2 rounded-xl bg-[#0B1120] border border-[#334155] text-xs font-medium text-white focus:outline-none focus:border-[#00C49A]"
                >
                  {users.map((u) => (
                    <option key={u.userId} value={u.userId}>
                      {u.displayName} ({u.userId})
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                onClick={() => handleExport('csv')}
                disabled={exportingFormat !== null || users.length === 0}
                className="min-h-[38px] px-3 py-2 rounded-xl bg-[#1E293B] hover:bg-slate-700 border border-[#334155] text-xs font-semibold text-white transition-colors flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5 text-[#00C49A] shrink-0" />
                <span>
                  {exportingFormat === 'csv' ? t('admin.exporting') : t('admin.exportCsv')}
                </span>
              </button>

              <button
                type="button"
                onClick={() => handleExport('json')}
                disabled={exportingFormat !== null || users.length === 0}
                className="min-h-[38px] px-3 py-2 rounded-xl bg-[#00C49A] hover:bg-[#00b08a] text-[#0B1120] text-xs font-bold transition-colors flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {exportingFormat === 'json' ? t('admin.exporting') : t('admin.exportJson')}
                </span>
              </button>
            </div>
          </div>

          {/* Secondary Filter Row: Posture Status + Face ID + Sort */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1 min-w-0">
            <div className="flex overflow-x-auto no-scrollbar items-center gap-2 pb-1 max-w-full min-w-0">
              <div className="inline-flex shrink-0 p-1 rounded-xl bg-[#0B1120] border border-[#334155] gap-1">
                {([
                  { id: 'all' as const, label: t('admin.filterAll') },
                  { id: 'optimal' as const, label: t('admin.filterOptimal') },
                  { id: 'attention' as const, label: t('admin.filterAttention') },
                  { id: 'severe' as const, label: t('admin.filterSevere') },
                ]).map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setStatusFilter(st.id)}
                    className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      statusFilter === st.id
                        ? 'bg-[#1E293B] text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>

              <div className="inline-flex shrink-0 p-1 rounded-xl bg-[#0B1120] border border-[#334155] gap-1">
                {([
                  { id: 'all' as const, label: t('admin.faceFilterAll') },
                  { id: 'enrolled' as const, label: t('admin.faceFilterEnrolled') },
                  { id: 'unenrolled' as const, label: t('admin.faceFilterUnenrolled') },
                ]).map((ff) => (
                  <button
                    key={ff.id}
                    type="button"
                    onClick={() => setFaceFilter(ff.id)}
                    className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      faceFilter === ff.id
                        ? 'bg-[#1E293B] text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {ff.label}
                  </button>
                ))}
              </div>
            </div>

            <select
              aria-label="Sort users"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              className="min-h-[36px] w-full sm:w-auto px-3 py-1.5 rounded-xl bg-[#0B1120] border border-[#334155] text-xs font-medium text-slate-200 focus:outline-none focus:border-[#00C49A]"
            >
              <option value="recent">{t('admin.sortRecent')}</option>
              <option value="scoreAsc">{t('admin.sortScoreAsc')}</option>
              <option value="scoreDesc">{t('admin.sortScoreDesc')}</option>
              <option value="workDesc">{t('admin.sortWorkDesc')}</option>
              <option value="shotsDesc">{t('admin.sortShotsDesc')}</option>
            </select>
          </div>
        </div>

        {/* Loading Skeleton State */}
        {loading && users.length === 0 ? (
          <div className="divide-y divide-[#334155]/60">
            {[1, 2, 3].map((row) => (
              <div key={row} className="px-5 py-4 flex items-center justify-between gap-4 animate-pulse">
                <div className="space-y-2 flex-1">
                  <div className="h-3.5 w-44 rounded bg-[#1E293B]" />
                  <div className="h-2.5 w-64 rounded bg-[#1E293B]/70" />
                </div>
                <div className="h-4 w-24 rounded bg-[#1E293B]" />
                <div className="h-4 w-32 rounded bg-[#1E293B]" />
              </div>
            ))}
          </div>
        ) : filteredUsers.length === 0 ? (
          /* Empty Filter Result State */
          <div className="p-10 text-center space-y-3">
            <div className="text-sm font-semibold text-white">{t('admin.emptyTitle')}</div>
            <p className="text-xs text-slate-400 max-w-md mx-auto">{t('admin.emptyDesc')}</p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setStatusFilter('all');
                setFaceFilter('all');
              }}
              className="px-4 py-2 rounded-xl bg-[#1E293B] hover:bg-slate-700 text-xs font-semibold text-[#00C49A] inline-flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{t('admin.resetFilters')}</span>
            </button>
          </div>
        ) : (
          <>
            {/* Desktop High-Density Data Table */}
            <div className="hidden lg:block w-full overflow-x-auto">
              <table className="w-full min-w-[820px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#334155]/70 bg-[#0B1120]/50 text-[11px] font-semibold text-slate-400">
                    <th className="py-3 px-5">{t('admin.colUser')}</th>
                    <th className="py-3 px-4">{t('admin.colFace')}</th>
                    <th className="py-3 px-4 text-right">{t('admin.colScore')}</th>
                    <th className="py-3 px-4 text-right">{t('admin.colMetrics')}</th>
                    <th className="py-3 px-4">{t('admin.colWork')}</th>
                    <th className="py-3 px-4 text-right">{t('admin.colRecords')}</th>
                    <th className="py-3 px-5 text-right">{t('admin.colActions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#334155]/60 text-xs">
                  {filteredUsers.map((user) => {
                    const tel = user.latestTelemetry;
                    const statusMeta = getStatusMeta(tel.status);
                    const w = user.todayWorkSession;
                    const totalMins = w.optimalMins + w.moderateMins + w.highRiskMins;
                    const totalSec = Math.max(1, w.optimalSec + w.moderateSec + w.highRiskSec);
                    const optPct = Math.round((w.optimalSec / totalSec) * 100);
                    const modPct = Math.round((w.moderateSec / totalSec) * 100);
                    const riskPct = Math.max(0, 100 - optPct - modPct);
                    const isCurrentActive = user.userId === activeUserId;
                    const isSelected = user.userId === selectedUserId;

                    return (
                      <tr
                        key={user.userId}
                        onClick={() => openUserInspector(user.userId)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-[#1E293B]/80'
                            : 'hover:bg-[#1E293B]/45'
                        }`}
                      >
                        {/* User Identity (Clean unboxed text with · separators) */}
                        <td className="py-3.5 px-5 align-top">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-white">{user.displayName}</span>
                            {isCurrentActive && (
                              <span className="text-[11px] font-semibold text-[#00C49A]">
                                · {t('admin.activeWorkspace')}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-400 flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-slate-300">{user.userId}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {user.role === 'admin'
                                ? t('admin.roleAdmin')
                                : t('admin.roleUser')}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{getLocalizedPersonaLabel(user.persona, user.persona, lang)}</span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">{user.email}</div>
                        </td>

                        {/* Face ID & Calibration */}
                        <td className="py-3.5 px-4 align-top whitespace-nowrap">
                          <div
                            className={`font-medium ${
                              user.faceSignatureEnrolled ? 'text-[#00C49A]' : 'text-slate-400'
                            }`}
                          >
                            {user.faceSignatureEnrolled
                              ? t('admin.faceEnrolledSamples', { count: user.faceSampleCount })
                              : t('admin.faceNotEnrolled')}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {user.baselineCalibrated
                              ? t('admin.baselineReady')
                              : t('admin.baselineDefault')}
                          </div>
                        </td>

                        {/* Live ErgoScore & Explicit Status Text */}
                        <td className="py-3.5 px-4 align-top text-right whitespace-nowrap">
                          <div className={`text-base font-bold font-mono tabular-nums ${statusMeta.color}`}>
                            {tel.ergoScore}
                          </div>
                          <div className={`text-[11px] font-medium ${statusMeta.color}`}>
                            {statusMeta.label}
                          </div>
                          <div className="text-[10px] text-slate-500 mt-0.5">
                            {translateFsmState(tel.fsmState, lang)}
                          </div>
                        </td>

                        {/* Live Neck / Shoulder / Torso / Distance */}
                        <td className="py-3.5 px-4 align-top text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="text-slate-200">
                            N {tel.neckFlexion.toFixed(1)}° · S {Math.abs(tel.shoulderTilt).toFixed(1)}°
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            T {tel.torsoLean.toFixed(1)}° · D {Math.round(tel.proximity)} cm
                          </div>
                        </td>

                        {/* Daily Working Hours & Shift Split */}
                        <td className="py-3.5 px-4 align-top min-w-[175px]">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-mono font-semibold tabular-nums text-white">
                              {formatDurationMinutes(totalMins)}
                            </span>
                            <span className="text-[11px] font-mono tabular-nums text-slate-400">
                              {w.optimalMins}m / {w.moderateMins}m / {w.highRiskMins}m
                            </span>
                          </div>
                          <div className="mt-1.5 h-1.5 w-full rounded-full bg-[#0B1120] overflow-hidden flex">
                            {totalMins > 0 ? (
                              <>
                                <div style={{ width: `${optPct}%` }} className="bg-[#00C49A]" />
                                <div style={{ width: `${modPct}%` }} className="bg-[#F59E0B]" />
                                <div style={{ width: `${riskPct}%` }} className="bg-[#F43F5E]" />
                              </>
                            ) : (
                              <div className="w-full bg-slate-700/60" />
                            )}
                          </div>
                          <div className="mt-1 text-[10px] text-slate-500">
                            {t('admin.lastActive')}: {formatShortTime(user.lastActiveAt)}
                          </div>
                        </td>

                        {/* Logs & Screenshots Counts */}
                        <td className="py-3.5 px-4 align-top text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="text-slate-200">
                            {t('admin.logsShort', { count: user.biometricLogCount })}
                          </div>
                          <div className="text-[11px] text-slate-400 mt-0.5">
                            {t('admin.shotsShort', { count: user.screenshotCount })}
                            {user.severeScreenshotCount > 0 && (
                              <span className="text-[#F43F5E] ml-1">
                                ({t('admin.severeCount', { count: user.severeScreenshotCount })})
                              </span>
                            )}
                          </div>
                        </td>

                        {/* Actions */}
                        <td
                          className="py-3.5 px-5 align-top text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openUserInspector(user.userId)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#1E293B] hover:bg-slate-700 text-slate-100 text-xs font-semibold transition-colors inline-flex items-center gap-1"
                            >
                              <span>{t('admin.inspect')}</span>
                              <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                            </button>
                            {!isCurrentActive && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleSwitchWorkspace(user.userId, user.displayName)
                                }
                                className="px-2.5 py-1.5 rounded-lg bg-[#00C49A]/15 hover:bg-[#00C49A]/25 border border-[#00C49A]/35 text-[#00C49A] text-xs font-semibold transition-colors inline-flex items-center gap-1"
                              >
                                <span>{t('admin.switchWorkspace')}</span>
                                <ArrowUpRight className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile & Tablet Compact Summary List */}
            <div className="lg:hidden divide-y divide-[#334155]/70">
              {filteredUsers.map((user) => {
                const tel = user.latestTelemetry;
                const statusMeta = getStatusMeta(tel.status);
                const w = user.todayWorkSession;
                const totalMins = w.optimalMins + w.moderateMins + w.highRiskMins;
                const isCurrentActive = user.userId === activeUserId;

                return (
                  <div
                    key={user.userId}
                    onClick={() => openUserInspector(user.userId)}
                    className="p-4 space-y-3 hover:bg-[#1E293B]/40 transition-colors cursor-pointer"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-white truncate">
                          {user.displayName}
                          {isCurrentActive && (
                            <span className="ml-1.5 text-[11px] font-semibold text-[#00C49A]">
                              · {t('admin.activeWorkspace')}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                          <span className="font-mono text-slate-300">{user.userId}</span> ·{' '}
                          {getLocalizedPersonaLabel(user.persona, user.persona, lang)}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className={`text-lg font-bold font-mono tabular-nums ${statusMeta.color}`}>
                          {tel.ergoScore}
                        </div>
                        <div className={`text-[11px] font-medium ${statusMeta.color}`}>
                          {statusMeta.label}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-[11px] font-mono tabular-nums text-slate-300">
                      <div>
                        N {tel.neckFlexion.toFixed(1)}° · S {Math.abs(tel.shoulderTilt).toFixed(1)}°
                      </div>
                      <div className="text-right">
                        T {tel.torsoLean.toFixed(1)}° · D {Math.round(tel.proximity)} cm
                      </div>
                      <div className="text-slate-400">
                        {formatDurationMinutes(totalMins)} ({w.optimalMins}/{w.moderateMins}/
                        {w.highRiskMins}m)
                      </div>
                      <div className="text-right text-slate-400">
                        {t('admin.logsShort', { count: user.biometricLogCount })} ·{' '}
                        {t('admin.shotsShort', { count: user.screenshotCount })}
                      </div>
                    </div>

                    <div
                      className="flex flex-wrap items-center justify-between pt-1 gap-2"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <span
                        className={`text-[11px] break-words ${
                          user.faceSignatureEnrolled ? 'text-[#00C49A]' : 'text-slate-500'
                        }`}
                      >
                        {user.faceSignatureEnrolled
                          ? t('admin.faceEnrolledSamples', { count: user.faceSampleCount })
                          : t('admin.faceNotEnrolled')}
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openUserInspector(user.userId)}
                          className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#1E293B] text-slate-100 text-xs font-semibold"
                        >
                          {t('admin.inspect')}
                        </button>
                        {!isCurrentActive && (
                          <button
                            type="button"
                            onClick={() =>
                              handleSwitchWorkspace(user.userId, user.displayName)
                            }
                            className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#00C49A]/15 border border-[#00C49A]/35 text-[#00C49A] text-xs font-semibold"
                          >
                            {t('admin.switchWorkspace')}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        {/* Quiet Non-Destructive Footnote */}
        <div className="px-4 sm:px-5 py-3 border-t border-[#334155]/70 bg-[#0B1120]/40 text-[11px] text-slate-400 flex items-start sm:items-center gap-2">
          <ShieldCheck className="w-3.5 h-3.5 text-[#00C49A] shrink-0 mt-0.5 sm:mt-0" />
          <span className="break-words">{t('admin.isolationFootnote')}</span>
        </div>
      </section>

      {/* Right-Side Slide-Over Per-User Inspection Drawer */}
      {selectedUserId && drawerDetail && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/65 backdrop-blur-xs"
          onClick={() => setSelectedUserId(null)}
        >
          <aside
            role="dialog"
            aria-modal="true"
            aria-label={`${t('admin.drawerTitle')} ${drawerDetail.summary.userId}`}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-full sm:max-w-2xl bg-[#0F172A] border-l border-[#334155] h-full flex flex-col shadow-2xl overflow-hidden"
          >
            {/* Drawer Header */}
            <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[#334155]/80 flex items-start justify-between gap-3 shrink-0 min-w-0">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-medium text-slate-400">
                  {t('admin.drawerTitle')}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 min-w-0">
                  <h3 className="text-base sm:text-lg font-bold text-white break-words">
                    {drawerDetail.summary.displayName}
                  </h3>
                  <span className="text-xs font-mono text-[#00C49A] break-words">
                    {drawerDetail.summary.userId}
                  </span>
                </div>
                <div className="mt-1 text-xs text-slate-400 flex flex-wrap items-center gap-1.5 min-w-0">
                  <span className="break-words">{drawerDetail.summary.email}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {getLocalizedPersonaLabel(
                      drawerDetail.summary.persona,
                      drawerDetail.summary.persona,
                      lang
                    )}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={
                      drawerDetail.summary.faceSignatureEnrolled
                        ? 'text-[#00C49A]'
                        : 'text-slate-500'
                    }
                  >
                    {drawerDetail.summary.faceSignatureEnrolled
                      ? t('admin.faceEnrolledSamples', {
                          count: drawerDetail.summary.faceSampleCount,
                        })
                      : t('admin.faceNotEnrolled')}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                {drawerDetail.summary.userId !== activeUserId && (
                  <button
                    type="button"
                    onClick={() =>
                      handleSwitchWorkspace(
                        drawerDetail.summary.userId,
                        drawerDetail.summary.displayName
                      )
                    }
                    className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#00C49A] hover:bg-[#00b08a] text-[#0B1120] text-xs font-bold transition-colors flex items-center gap-1 whitespace-nowrap"
                  >
                    <span>{t('admin.switchToWorkspace')}</span>
                    <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedUserId(null)}
                  aria-label={t('admin.drawerClose')}
                  className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-[#1E293B]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Segmented Drawer Tabs */}
            <div className="px-4 sm:px-5 py-2.5 sm:py-3 border-b border-[#334155]/70 bg-[#0B1120]/40 flex items-center gap-2 overflow-x-auto no-scrollbar shrink-0">
              {([
                {
                  id: 'overview' as const,
                  label: t('admin.drawerTabOverview'),
                  icon: Sliders,
                },
                {
                  id: 'telemetry' as const,
                  label: `${t('admin.drawerTabTelemetry')} (${drawerDetail.telemetryHistory.length})`,
                  icon: Activity,
                },
                {
                  id: 'logs' as const,
                  label: `${t('admin.drawerTabLogs')} (${drawerDetail.biometricLogs.length})`,
                  icon: FileText,
                },
                {
                  id: 'screenshots' as const,
                  label: `${t('admin.drawerTabScreenshots')} (${drawerDetail.screenshots.length})`,
                  icon: Camera,
                },
                {
                  id: 'activity' as const,
                  label: `${t('admin.drawerTabActivity')} (${drawerDetail.activityLogs?.length ?? 0})`,
                  icon: Clock,
                },
              ]).map((tab) => {
                const TabIcon = tab.icon;
                const active = drawerTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setDrawerTab(tab.id)}
                    className={`min-h-[36px] shrink-0 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                      active
                        ? 'bg-[#1E293B] text-[#00C49A]'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <TabIcon className="w-3.5 h-3.5 shrink-0" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Drawer Scrollable Body */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-5 min-w-0">
              {drawerLoading && (
                <div className="text-xs text-slate-400">{t('admin.drawerLoading')}</div>
              )}

              {/* Tab 1: Overview & Calibration Baseline */}
              {drawerTab === 'overview' && (
                <div className="space-y-6">
                  {/* Live Readings Summary Grid */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-px bg-[#334155]/60 rounded-xl overflow-hidden border border-[#334155]/70">
                    <div className="bg-[#0B1120] p-3.5">
                      <div className="text-[11px] text-slate-400">{t('admin.colScore')}</div>
                      <div
                        className={`mt-1 text-xl font-bold font-mono tabular-nums ${
                          getStatusMeta(drawerDetail.summary.latestTelemetry.status).color
                        }`}
                      >
                        {drawerDetail.summary.latestTelemetry.ergoScore}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {getStatusMeta(drawerDetail.summary.latestTelemetry.status).label}
                      </div>
                    </div>
                    <div className="bg-[#0B1120] p-3.5">
                      <div className="text-[11px] text-slate-400">Neck</div>
                      <div className="mt-1 text-xl font-bold font-mono tabular-nums text-white">
                        {drawerDetail.summary.latestTelemetry.neckFlexion.toFixed(1)}°
                      </div>
                      <div className="text-[11px] text-slate-500">Target &lt; 15°</div>
                    </div>
                    <div className="bg-[#0B1120] p-3.5">
                      <div className="text-[11px] text-slate-400">Shoulder / Torso</div>
                      <div className="mt-1 text-base font-bold font-mono tabular-nums text-white">
                        {Math.abs(drawerDetail.summary.latestTelemetry.shoulderTilt).toFixed(1)}° /{' '}
                        {drawerDetail.summary.latestTelemetry.torsoLean.toFixed(1)}°
                      </div>
                      <div className="text-[11px] text-slate-500">Target &lt; 4° / 6°</div>
                    </div>
                    <div className="bg-[#0B1120] p-3.5">
                      <div className="text-[11px] text-slate-400">Distance</div>
                      <div className="mt-1 text-xl font-bold font-mono tabular-nums text-white">
                        {Math.round(drawerDetail.summary.latestTelemetry.proximity)} cm
                      </div>
                      <div className="text-[11px] text-slate-500">Safe 45–70 cm</div>
                    </div>
                  </div>

                  {/* Calibration Baseline */}
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-semibold text-white flex items-center gap-1.5">
                        <ScanFace className="w-4 h-4 text-[#00C49A]" />
                        <span>{t('admin.drawerBaselineTitle')}</span>
                      </h4>
                      <span className="text-[11px] text-slate-400">
                        {drawerDetail.personalBaseline?.isCalibrated
                          ? t('admin.baselineReady')
                          : t('admin.drawerNotCalibrated')}
                      </span>
                    </div>

                    <div className="rounded-xl border border-[#334155]/70 divide-y divide-[#334155]/60 text-xs">
                      <div className="px-4 py-2.5 flex items-center justify-between">
                        <span className="text-slate-400">{t('admin.drawerNeckOffset')}</span>
                        <span className="font-mono tabular-nums text-white">
                          {drawerDetail.personalBaseline?.neutralNeckOffsetDeg !== undefined
                            ? `${drawerDetail.personalBaseline.neutralNeckOffsetDeg.toFixed(1)}°`
                            : `${(drawerDetail.personalBaseline?.cervicalFlexion?.mean ?? 10.5).toFixed(1)}°`}
                        </span>
                      </div>
                      <div className="px-4 py-2.5 flex items-center justify-between">
                        <span className="text-slate-400">{t('admin.drawerShoulderOffset')}</span>
                        <span className="font-mono tabular-nums text-white">
                          {drawerDetail.personalBaseline?.neutralShoulderTiltDeg !== undefined
                            ? `${drawerDetail.personalBaseline.neutralShoulderTiltDeg.toFixed(1)}°`
                            : '0.0°'}
                        </span>
                      </div>
                      <div className="px-4 py-2.5 flex items-center justify-between">
                        <span className="text-slate-400">{t('admin.drawerTorsoOffset')}</span>
                        <span className="font-mono tabular-nums text-white">
                          {drawerDetail.personalBaseline?.neutralTorsoOffsetDeg !== undefined
                            ? `${drawerDetail.personalBaseline.neutralTorsoOffsetDeg.toFixed(1)}°`
                            : `${(drawerDetail.personalBaseline?.torsoInclination?.mean ?? 3.5).toFixed(1)}°`}
                        </span>
                      </div>
                      <div className="px-4 py-2.5 flex items-center justify-between">
                        <span className="text-slate-400">{t('admin.drawerBaselineDepth')}</span>
                        <span className="font-mono tabular-nums text-white">
                          {Math.round(drawerDetail.personalBaseline?.shoulderPixelWidth ?? 240)} px
                        </span>
                      </div>
                      <div className="px-4 py-2.5 flex items-center justify-between">
                        <span className="text-slate-400">{t('admin.drawerCalibratedAt')}</span>
                        <span className="font-mono tabular-nums text-slate-300">
                          {drawerDetail.personalBaseline?.calibratedAt
                            ? formatShortTime(
                                new Date(drawerDetail.personalBaseline.calibratedAt).toISOString()
                              )
                            : '—'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Daily Working Hours & Shift Breakdown History */}
                  <div className="space-y-2.5">
                    <h4 className="text-xs font-semibold text-white">
                      {t('admin.drawerWorkHistoryTitle')}
                    </h4>
                    <div className="rounded-xl border border-[#334155]/70 divide-y divide-[#334155]/60 text-xs">
                      {drawerDetail.workHistory.slice(0, 10).map((ws) => {
                        const mins = ws.optimalMins + ws.moderateMins + ws.highRiskMins;
                        return (
                          <div
                            key={`${ws.userId}_${ws.dateKey}`}
                            className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="font-mono tabular-nums text-slate-200">
                              {ws.dateKey}
                              <span className="text-slate-500 ml-2">
                                ({formatDurationMinutes(mins)})
                              </span>
                            </div>
                            <div className="font-mono tabular-nums text-[11px] flex items-center gap-3">
                              <span className="text-[#00C49A]">
                                {t('admin.workOptimal')} {ws.optimalMins}m
                              </span>
                              <span className="text-[#F59E0B]">
                                {t('admin.workModerate')} {ws.moderateMins}m
                              </span>
                              <span className="text-[#F43F5E]">
                                {t('admin.workHighRisk')} {ws.highRiskMins}m
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* Tab 2: Telemetry History (Strictly for selectedUserId) */}
              {drawerTab === 'telemetry' && (
                <div className="space-y-3">
                  {drawerDetail.telemetryHistory.length === 0 ? (
                    <div className="py-10 text-center text-xs text-slate-400">
                      {t('admin.drawerNoTelemetry')}
                    </div>
                  ) : (
                    <div className="w-full max-w-full rounded-xl border border-[#334155]/70 overflow-x-auto">
                      <table className="w-full min-w-[600px] text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-[#334155]/70 bg-[#0B1120]/60 text-[11px] text-slate-400">
                            <th className="py-2.5 px-3 whitespace-nowrap">{t('admin.colTimestamp')}</th>
                            <th className="py-2.5 px-3 text-right whitespace-nowrap">Score</th>
                            <th className="py-2.5 px-3 text-right whitespace-nowrap">Neck</th>
                            <th className="py-2.5 px-3 text-right whitespace-nowrap">Shoulder</th>
                            <th className="py-2.5 px-3 text-right whitespace-nowrap">Torso</th>
                            <th className="py-2.5 px-3 text-right whitespace-nowrap">Dist</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#334155]/50 font-mono tabular-nums">
                          {drawerDetail.telemetryHistory
                            .filter((rec) => rec.userId === selectedUserId)
                            .slice(0, 60)
                            .map((rec) => {
                              const meta = getStatusMeta(rec.status);
                              return (
                                <tr key={rec.id} className="hover:bg-[#1E293B]/40">
                                  <td className="py-2 px-3 text-slate-300 whitespace-nowrap">
                                    {formatShortTime(rec.timestamp)}
                                  </td>
                                  <td className={`py-2 px-3 text-right font-bold whitespace-nowrap ${meta.color}`}>
                                    {rec.ergoScore}
                                  </td>
                                  <td className="py-2 px-3 text-right text-slate-200 whitespace-nowrap">
                                    {rec.neckFlexion.toFixed(1)}°
                                  </td>
                                  <td className="py-2 px-3 text-right text-slate-200 whitespace-nowrap">
                                    {Math.abs(rec.shoulderTilt).toFixed(1)}°
                                  </td>
                                  <td className="py-2 px-3 text-right text-slate-200 whitespace-nowrap">
                                    {rec.torsoLean.toFixed(1)}°
                                  </td>
                                  <td className="py-2 px-3 text-right text-slate-300 whitespace-nowrap">
                                    {Math.round(rec.proximity)} cm
                                  </td>
                                </tr>
                              );
                            })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* Tab 3: Biometric Log (Strictly for selectedUserId) */}
              {drawerTab === 'logs' && (
                <div className="space-y-3 min-w-0">
                  {drawerDetail.biometricLogs.length === 0 ? (
                    <div className="py-10 text-center text-xs text-slate-400">
                      {t('admin.drawerNoLogs')}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-[#334155]/70 divide-y divide-[#334155]/60">
                      {drawerDetail.biometricLogs
                        .filter((entry) => entry.userId === selectedUserId)
                        .slice(0, 80)
                        .map((entry) => {
                          const meta = getStatusMeta(entry.status);
                          return (
                            <div key={entry.id} className="p-3.5 space-y-1.5 text-xs min-w-0">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="font-mono tabular-nums text-slate-300">
                                  {entry.displayDate} · {entry.displayTime}
                                </div>
                                <div className={`font-mono font-bold tabular-nums ${meta.color}`}>
                                  {entry.ergoScore} · {meta.label}
                                </div>
                              </div>
                              <div className="font-mono tabular-nums text-[11px] text-slate-400 break-words">
                                Neck {entry.neckFlexion.toFixed(1)}° · Shoulder{' '}
                                {Math.abs(entry.shoulderTilt).toFixed(1)}° · Torso{' '}
                                {entry.torsoLean.toFixed(1)}° · Dist {Math.round(entry.viewingDistanceCm)} cm
                              </div>
                              {entry.guidance && (
                                <div className="text-[11px] text-slate-300 leading-relaxed break-words">
                                  {entry.guidance}
                                </div>
                              )}
                            </div>
                          );
                        })}
                    </div>
                  )}
                </div>
              )}

              {/* Tab 4: Dated Uneven-Posture Screenshots (Strictly for selectedUserId) */}
              {drawerTab === 'screenshots' && (
                <div className="space-y-3">
                  {drawerDetail.screenshots.length === 0 ? (
                    <div className="py-10 text-center text-xs text-slate-400">
                      {t('admin.drawerNoScreenshots')}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      {drawerDetail.screenshots
                        .filter((shot) => shot.userId === selectedUserId)
                        .map((shot) => (
                          <div
                            key={shot.id}
                            className="rounded-xl border border-[#334155]/70 bg-[#0B1120] overflow-hidden flex flex-col"
                          >
                            <button
                              type="button"
                              onClick={() => setLightboxShot(shot)}
                              className="relative aspect-video bg-slate-950 overflow-hidden group text-left"
                            >
                              {shot.imageDataUrl ? (
                                <img
                                  src={shot.imageDataUrl}
                                  alt={`${shot.issueType} (${shot.userId})`}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center text-slate-500 text-xs">
                                  <Camera className="w-5 h-5 mr-1.5" />
                                  {shot.displayDate}
                                </div>
                              )}
                              <span className="absolute top-2 right-2 p-1.5 rounded-lg bg-black/70 text-white opacity-80 group-hover:opacity-100 transition-opacity">
                                <Maximize2 className="w-3.5 h-3.5" />
                              </span>
                            </button>
                            <div className="p-3 space-y-1.5 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`font-semibold ${
                                    shot.severity === 'severe'
                                      ? 'text-[#F43F5E]'
                                      : 'text-[#F59E0B]'
                                  }`}
                                >
                                  {translatePostureIssueType(shot.issueType, lang)}
                                </span>
                                <span className="font-mono tabular-nums text-slate-300">
                                  Score {shot.ergoScore}
                                </span>
                              </div>
                              <div className="font-mono tabular-nums text-[11px] text-slate-400">
                                {shot.displayDate} · {shot.displayTime} · {shot.userId}
                              </div>
                              <div className="font-mono tabular-nums text-[11px] text-slate-300">
                                N {shot.neckFlexion.toFixed(1)}° · S{' '}
                                {Math.abs(shot.shoulderTilt).toFixed(1)}° · T{' '}
                                {shot.torsoLean.toFixed(1)}° · D {Math.round(shot.viewingDistanceCm)} cm
                              </div>
                              <p className="text-[11px] text-slate-400 leading-relaxed line-clamp-2">
                                {shot.correctionGuidance}
                              </p>
                            </div>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              )}

              {/* Tab 5: Per-User Activity Log (Strictly for selectedUserId) */}
              {drawerTab === 'activity' && (
                <UserActivityFeed
                  variant="full"
                  userId={drawerDetail.summary.userId}
                  entries={drawerDetail.activityLogs || []}
                  readOnly
                />
              )}
            </div>

            {/* Pinned Data Actions Footer */}
            <section
              aria-label={t('admin.drawerDataActions')}
              className="px-4 sm:px-5 py-3.5 sm:py-4 pb-safe border-t border-[#334155]/80 bg-[#0B1120]/80 shrink-0 space-y-3 min-w-0"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                    {t('admin.drawerDataActions')}
                  </h4>
                  <span className="text-[11px] font-mono text-slate-500 truncate">
                    {drawerDetail.summary.userId}
                  </span>
                </div>
                {filteredDrawerExport && (
                  <span className="text-[11px] font-mono tabular-nums text-slate-400">
                    {t('admin.drawerFilterCounts', {
                      telemetry: filteredDrawerExport.telemetryStats.totalTelemetryRecords,
                      logs: filteredDrawerExport.telemetryStats.totalBiometricLogs,
                      shots: filteredDrawerExport.telemetryStats.totalScreenshots,
                    })}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  aria-label={t('admin.exportRangeAll')}
                  value={drawerExportRange}
                  onChange={(e) =>
                    setDrawerExportRange(e.target.value as UserExportDateRange)
                  }
                  className="min-h-[36px] w-full px-3 py-1.5 rounded-lg bg-[#0F172A] border border-[#334155] text-xs text-slate-200 focus:outline-none focus:border-[#00C49A]"
                >
                  <option value="all">{t('admin.exportRangeAll')}</option>
                  <option value="today">{t('admin.exportRangeToday')}</option>
                  <option value="7d">{t('admin.exportRange7d')}</option>
                  <option value="30d">{t('admin.exportRange30d')}</option>
                </select>
                <select
                  aria-label={t('admin.filterAll')}
                  value={drawerExportStatus}
                  onChange={(e) =>
                    setDrawerExportStatus(e.target.value as UserExportStatusFilter)
                  }
                  className="min-h-[36px] w-full px-3 py-1.5 rounded-lg bg-[#0F172A] border border-[#334155] text-xs text-slate-200 focus:outline-none focus:border-[#00C49A]"
                >
                  <option value="all">{t('admin.filterAll')}</option>
                  <option value="optimal">{t('admin.filterOptimal')}</option>
                  <option value="attention">{t('admin.filterAttention')}</option>
                  <option value="severe">{t('admin.filterSevere')}</option>
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() =>
                    handleDownloadUserSummaryCsv(drawerDetail.summary.userId, {
                      dateRange: drawerExportRange,
                      statusFilter: drawerExportStatus,
                    })
                  }
                  disabled={exportingFormat !== null}
                  className="min-h-[40px] w-full px-3.5 py-2.5 rounded-xl bg-[#00C49A] hover:bg-[#00b08a] text-[#0B1120] text-xs font-bold transition-colors flex items-center justify-center gap-2 text-center disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  <span className="break-words">
                    {exportingFormat === 'csv'
                      ? t('admin.exporting')
                      : t('admin.downloadUserSummaryCsv')}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleDownloadSelectedUser(
                      drawerDetail.summary.userId,
                      'json',
                      'full-history',
                      {
                        dateRange: drawerExportRange,
                        statusFilter: drawerExportStatus,
                      }
                    )
                  }
                  disabled={exportingFormat !== null}
                  className="min-h-[40px] w-full px-3.5 py-2.5 rounded-xl bg-[#1E293B] hover:bg-slate-700 border border-[#00C49A]/50 text-[#00C49A] hover:text-white text-xs font-bold transition-colors flex items-center justify-center gap-2 text-center disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  <span className="break-words">
                    {exportingFormat === 'json'
                      ? t('admin.exporting')
                      : t('admin.downloadFullHistoryJson')}
                  </span>
                </button>
              </div>
            </section>
          </aside>
        </div>
      )}

      {/* Full-Resolution Screenshot Lightbox */}
      {lightboxShot && (
        <div
          className="fixed inset-0 z-[60] bg-black/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
          onClick={() => setLightboxShot(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#0F172A] border border-[#334155] rounded-2xl max-w-3xl w-full max-h-[90vh] overflow-y-auto shadow-2xl"
          >
            <div className="px-4 py-3 border-b border-[#334155] flex items-center justify-between gap-3">
              <div className="text-xs text-slate-200 font-semibold break-words min-w-0">
                {lightboxShot.userName} ·{' '}
                <span className="font-mono text-[#00C49A]">{lightboxShot.userId}</span> ·{' '}
                <span className="font-mono tabular-nums">
                  {lightboxShot.displayDate} {lightboxShot.displayTime}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setLightboxShot(null)}
                aria-label={t('common.close')}
                className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-[#1E293B] shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {lightboxShot.imageDataUrl && (
              <div className="bg-black flex items-center justify-center max-h-[60vh] overflow-hidden">
                <img
                  src={lightboxShot.imageDataUrl}
                  alt={`${lightboxShot.issueType} (${lightboxShot.userId})`}
                  referrerPolicy="no-referrer"
                  className="max-h-[60vh] w-auto max-w-full object-contain"
                />
              </div>
            )}
            <div className="p-4 space-y-1.5 text-xs min-w-0">
              <div className="font-mono tabular-nums text-slate-200 break-words">
                {translatePostureIssueType(lightboxShot.issueType, lang)} · Score{' '}
                {lightboxShot.ergoScore} · Neck {lightboxShot.neckFlexion.toFixed(1)}° · Shoulder{' '}
                {Math.abs(lightboxShot.shoulderTilt).toFixed(1)}° · Torso{' '}
                {lightboxShot.torsoLean.toFixed(1)}° · Distance{' '}
                {Math.round(lightboxShot.viewingDistanceCm)} cm
              </div>
              <p className="text-slate-400 leading-relaxed break-words">{lightboxShot.correctionGuidance}</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
