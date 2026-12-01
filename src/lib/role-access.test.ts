import { describe, expect, it } from 'vitest';
import {
  ADMIN_PROFILE_ID,
  DEFAULT_USER_PROFILE_ID,
  canAccessRoute,
  countActivityQuickFilters,
  createUserActivityEntry,
  filterUserActivityLogs,
  filterVisibleProfilesForRole,
  isAdminSessionActive,
  isAlertActivityEntry,
  mergeUserActivityLogs,
  resolveAuthorizedRoute,
  resolveProfileRole,
} from './role-access.ts';

describe('Role & Access Separation (Admin vs. Regular User)', () => {
  it('defaults standard user profiles (including usr_ergo_01) to role "user" and admin_ergo_00 to "admin"', () => {
    expect(resolveProfileRole(DEFAULT_USER_PROFILE_ID)).toBe('user');
    expect(resolveProfileRole('usr_ergo_02')).toBe('user');
    expect(resolveProfileRole('usr_new_face_99')).toBe('user');
    expect(resolveProfileRole(ADMIN_PROFILE_ID)).toBe('admin');
    expect(resolveProfileRole({ userId: DEFAULT_USER_PROFILE_ID, role: 'user' })).toBe('user');
    expect(resolveProfileRole({ userId: ADMIN_PROFILE_ID, role: 'admin' })).toBe('admin');
  });

  it('requires both admin profile and valid session token for active admin session', () => {
    expect(
      isAdminSessionActive({ userId: DEFAULT_USER_PROFILE_ID, role: 'user' }, 'adm_token_123')
    ).toBe(false);
    expect(isAdminSessionActive({ userId: ADMIN_PROFILE_ID, role: 'admin' }, null)).toBe(false);
    expect(isAdminSessionActive({ userId: ADMIN_PROFILE_ID, role: 'admin' }, '')).toBe(false);
    expect(
      isAdminSessionActive({ userId: ADMIN_PROFILE_ID, role: 'admin' }, 'adm_valid_token')
    ).toBe(true);
  });

  it('silently redirects /admin to / for regular users while allowing admin access', () => {
    expect(canAccessRoute('/admin', false)).toBe(false);
    expect(resolveAuthorizedRoute('/admin', false)).toBe('/');
    expect(resolveAuthorizedRoute('/devices', false)).toBe('/devices');

    expect(canAccessRoute('/admin', true)).toBe(true);
    expect(resolveAuthorizedRoute('/admin', true)).toBe('/admin');
  });

  it('hides admin_ergo_00 from standard users when listing profiles', () => {
    const profiles = [
      { userId: 'usr_ergo_01', displayName: 'Aum Patel', role: 'user' as const },
      { userId: 'usr_ergo_02', displayName: 'Priya Sharma', role: 'user' as const },
      { userId: ADMIN_PROFILE_ID, displayName: 'ErgoSense Admin', role: 'admin' as const },
    ];

    const userVisible = filterVisibleProfilesForRole(profiles, false);
    expect(userVisible.map((p) => p.userId)).toEqual(['usr_ergo_01', 'usr_ergo_02']);

    const adminVisible = filterVisibleProfilesForRole(profiles, true);
    expect(adminVisible.map((p) => p.userId)).toEqual([
      'usr_ergo_01',
      'usr_ergo_02',
      ADMIN_PROFILE_ID,
    ]);
  });
});

describe('Per-User Activity Tracking & Isolation', () => {
  it('creates timestamped activity entries tagged strictly with userId', () => {
    const entry = createUserActivityEntry({
      userId: 'usr_ergo_01',
      activityType: 'calibration_completed',
      summary: 'Completed neutral baseline calibration',
      details: 'Neck 10.2° · Shoulder 0.8°',
      timestampIso: '2026-05-10T09:15:30.000Z',
    });

    expect(entry.userId).toBe('usr_ergo_01');
    expect(entry.activityType).toBe('calibration_completed');
    expect(entry.category).toBe('posture');
    expect(entry.timestamp).toBe('2026-05-10T09:15:30.000Z');
    expect(entry.displayDate).toBeTruthy();
    expect(entry.displayTime).toBeTruthy();
  });

  it('merges and deduplicates activity logs without mixing records across userIds', () => {
    const a1 = createUserActivityEntry({
      id: 'act_1',
      userId: 'usr_ergo_01',
      activityType: 'session_start',
      summary: 'Started session',
      timestampIso: '2026-05-10T09:00:00.000Z',
    });
    const a2 = createUserActivityEntry({
      id: 'act_2',
      userId: 'usr_ergo_01',
      activityType: 'navigation',
      summary: 'Opened Posture Reports',
      timestampIso: '2026-05-10T09:05:00.000Z',
    });
    const otherUser = createUserActivityEntry({
      id: 'act_3',
      userId: 'usr_ergo_02',
      activityType: 'screenshot_captured',
      summary: 'Captured neck alert',
      timestampIso: '2026-05-10T09:06:00.000Z',
    });

    const merged = mergeUserActivityLogs('usr_ergo_01', [a1, a2, otherUser], [a1]);
    expect(merged).toHaveLength(2);
    expect(merged.every((item) => item.userId === 'usr_ergo_01')).toBe(true);
    expect(merged[0].summary).toBe('Opened Posture Reports');
    expect(merged[1].summary).toBe('Started session');
  });

  it('filters activity logs by userId, category, and search query', () => {
    const nav = createUserActivityEntry({
      id: 'act_nav',
      userId: 'usr_ergo_01',
      activityType: 'navigation',
      summary: 'Opened Analytics',
      timestampIso: '2026-05-10T10:00:00.000Z',
    });
    const shot = createUserActivityEntry({
      id: 'act_shot',
      userId: 'usr_ergo_01',
      activityType: 'screenshot_captured',
      summary: 'Captured Forward Head screenshot',
      details: 'Neck 24.5°',
      timestampIso: '2026-05-10T10:02:00.000Z',
    });
    const other = createUserActivityEntry({
      id: 'act_other',
      userId: 'usr_ergo_02',
      activityType: 'navigation',
      summary: 'Opened Analytics',
      timestampIso: '2026-05-10T10:03:00.000Z',
    });

    const postureOnly = filterUserActivityLogs([nav, shot, other], 'usr_ergo_01', 'posture', '');
    expect(postureOnly).toHaveLength(1);
    expect(postureOnly[0].id).toBe(shot.id);

    const searchMatched = filterUserActivityLogs(
      [nav, shot, other],
      'usr_ergo_01',
      'all',
      'analytics'
    );
    expect(searchMatched).toHaveLength(1);
    expect(searchMatched[0].id).toBe(nav.id);
  });

  it('captures viewingDistance and postureStatus audit metadata and makes them searchable', () => {
    const withMeta = createUserActivityEntry({
      id: 'act_audit_1',
      userId: 'usr_ergo_01',
      activityType: 'navigation',
      summary: 'Opened Posture Reports',
      viewingDistance: 41.6,
      postureStatus: 'severe',
      timestampIso: '2026-05-10T11:00:00.000Z',
    });

    const withInvalidMeta = createUserActivityEntry({
      id: 'act_audit_2',
      userId: 'usr_ergo_01',
      activityType: 'session_start',
      summary: 'Session started',
      viewingDistance: Number.NaN,
      timestampIso: '2026-05-10T11:01:00.000Z',
    });

    expect(withMeta.viewingDistance).toBe(42);
    expect(withMeta.postureStatus).toBe('severe');
    expect(withInvalidMeta.viewingDistance).toBeUndefined();
    expect(withInvalidMeta.postureStatus).toBeUndefined();

    const byStatus = filterUserActivityLogs([withMeta, withInvalidMeta], 'usr_ergo_01', 'all', 'severe');
    expect(byStatus.map((e) => e.id)).toEqual(['act_audit_1']);

    const byDistance = filterUserActivityLogs([withMeta, withInvalidMeta], 'usr_ergo_01', 'all', '42 cm');
    expect(byDistance.map((e) => e.id)).toEqual(['act_audit_1']);
  });

  it('separates Alerts from General Activity via quickFilter', () => {
    const deviation = createUserActivityEntry({
      id: 'act_dev',
      userId: 'usr_ergo_01',
      activityType: 'posture_deviation',
      summary: 'Posture deviation detected',
      viewingDistance: 36,
      postureStatus: 'severe',
      timestampIso: '2026-05-10T12:00:00.000Z',
    });
    const attentionNav = createUserActivityEntry({
      id: 'act_nav_warn',
      userId: 'usr_ergo_01',
      activityType: 'navigation',
      summary: 'Opened Analytics',
      viewingDistance: 44,
      postureStatus: 'attention',
      timestampIso: '2026-05-10T12:01:00.000Z',
    });
    const optimalGeneral = createUserActivityEntry({
      id: 'act_opt_gen',
      userId: 'usr_ergo_01',
      activityType: 'navigation',
      summary: 'Opened Fitness',
      viewingDistance: 58,
      postureStatus: 'optimal',
      timestampIso: '2026-05-10T12:02:00.000Z',
    });

    expect(isAlertActivityEntry(deviation)).toBe(true);
    expect(isAlertActivityEntry(attentionNav)).toBe(true);
    expect(isAlertActivityEntry(optimalGeneral)).toBe(false);

    const alertsOnly = filterUserActivityLogs(
      [deviation, attentionNav, optimalGeneral],
      'usr_ergo_01',
      'all',
      '',
      'alerts'
    );
    expect(alertsOnly.map((e) => e.id)).toEqual(['act_dev', 'act_nav_warn']);

    const generalOnly = filterUserActivityLogs(
      [deviation, attentionNav, optimalGeneral],
      'usr_ergo_01',
      'all',
      '',
      'general'
    );
    expect(generalOnly.map((e) => e.id)).toEqual(['act_opt_gen']);
  });

  it('filters by Navigation and Calibration chips and computes single-pass counts per userId', () => {
    const cal = createUserActivityEntry({
      id: 'act_cal',
      userId: 'usr_ergo_01',
      activityType: 'calibration_completed',
      summary: 'Completed neutral baseline calibration',
      viewingDistance: 56,
      postureStatus: 'optimal',
      timestampIso: '2026-05-10T12:10:00.000Z',
    });
    const nav = createUserActivityEntry({
      id: 'act_nav',
      userId: 'usr_ergo_01',
      activityType: 'navigation',
      summary: 'Opened Posture Reports',
      viewingDistance: 54,
      postureStatus: 'optimal',
      timestampIso: '2026-05-10T12:11:00.000Z',
    });
    const alert = createUserActivityEntry({
      id: 'act_alert',
      userId: 'usr_ergo_01',
      activityType: 'posture_deviation',
      summary: 'Posture deviation detected',
      viewingDistance: 35,
      postureStatus: 'severe',
      timestampIso: '2026-05-10T12:12:00.000Z',
    });
    const otherUserCal = createUserActivityEntry({
      id: 'act_other_cal',
      userId: 'usr_ergo_02',
      activityType: 'calibration_completed',
      summary: 'Other user calibration',
      timestampIso: '2026-05-10T12:13:00.000Z',
    });

    const pool = [cal, nav, alert, otherUserCal];
    expect(countActivityQuickFilters(pool, 'usr_ergo_01')).toEqual({
      all: 3,
      alerts: 1,
      navigation: 1,
      calibration: 1,
      general: 2,
    });

    expect(
      filterUserActivityLogs(pool, 'usr_ergo_01', 'all', '', 'navigation').map((e) => e.id)
    ).toEqual(['act_nav']);
    expect(
      filterUserActivityLogs(pool, 'usr_ergo_01', 'all', '', 'calibration').map((e) => e.id)
    ).toEqual(['act_cal']);
  });
});
