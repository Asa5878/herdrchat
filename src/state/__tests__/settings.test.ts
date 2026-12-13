import { decodeListMode } from '@/lib/listModes';
import {
  DEFAULT_DOING_HOURS,
  DEFAULT_RECENT_LIMIT,
  SETTINGS_DEFAULTS,
  decodeBool,
  decodeDoingHours,
  decodeRecentLimit,
  encodeBool,
  settingsSnapshot,
  useSettings,
} from '../settings';

describe('returnSends', () => {
  afterEach(() => useSettings.getState().hydrate(SETTINGS_DEFAULTS));

  // On: it only ever applies to a hardware keyboard (#155); #113's newline is the opt-out.
  it('is on by default', () => {
    expect(SETTINGS_DEFAULTS.returnSends).toBe(true);
    expect(useSettings.getState().returnSends).toBe(true);
  });

  it('round-trips through its stored form', () => {
    expect(encodeBool(false)).toBe('0');
    expect(encodeBool(true)).toBe('1');
    expect(decodeBool(encodeBool(false), SETTINGS_DEFAULTS.returnSends)).toBe(false);
    expect(decodeBool(encodeBool(true), SETTINGS_DEFAULTS.returnSends)).toBe(true);
  });

  // An install from before the setting existed has no row: it gets the default.
  it('reads a missing row as the default', () => {
    expect(decodeBool(null, SETTINGS_DEFAULTS.returnSends)).toBe(true);
  });

  it('is mirrored into the snapshot', () => {
    useSettings.getState().set('returnSends', false);
    expect(settingsSnapshot().returnSends).toBe(false);
  });
});

describe('listMode', () => {
  afterEach(() => useSettings.getState().hydrate(SETTINGS_DEFAULTS));

  // The chats list opens on the view it always had until someone picks Agents.
  it('is Spaces by default', () => {
    expect(SETTINGS_DEFAULTS.listMode).toBe('spaces');
    expect(useSettings.getState().listMode).toBe('spaces');
  });

  it('round-trips through its stored form and into the snapshot', () => {
    useSettings.getState().set('listMode', 'agents');
    expect(settingsSnapshot().listMode).toBe('agents');
    expect(decodeListMode(String(useSettings.getState().listMode))).toBe('agents');
    useSettings.getState().hydrate({ listMode: decodeListMode(null) });
    expect(useSettings.getState().listMode).toBe('spaces');
  });
});

describe('doingHours', () => {
  afterEach(() => useSettings.getState().hydrate(SETTINGS_DEFAULTS));

  it('is two hours by default, and reads a missing row as that', () => {
    expect(DEFAULT_DOING_HOURS).toBe(2);
    expect(SETTINGS_DEFAULTS.doingHours).toBe(2);
    expect(decodeDoingHours(null)).toBe(2);
    expect(decodeDoingHours('')).toBe(2);
  });

  it('takes any whole number of hours, and a fractional one is rounded', () => {
    expect(decodeDoingHours('0')).toBe(0);
    expect(decodeDoingHours('5')).toBe(5);
    expect(decodeDoingHours('36')).toBe(36);
    expect(decodeDoingHours('2.6')).toBe(3);
  });

  it('falls back to the default rather than trusting a bad row', () => {
    expect(decodeDoingHours('-3')).toBe(2);
    expect(decodeDoingHours('banana')).toBe(2);
    expect(decodeDoingHours('Infinity')).toBe(2);
  });

  it('is mirrored into the snapshot', () => {
    useSettings.getState().set('doingHours', 6);
    expect(settingsSnapshot().doingHours).toBe(6);
  });
});

describe('recentLimit', () => {
  afterEach(() => useSettings.getState().hydrate(SETTINGS_DEFAULTS));

  it('is twenty conversations by default, and reads a missing row as that', () => {
    expect(DEFAULT_RECENT_LIMIT).toBe(20);
    expect(SETTINGS_DEFAULTS.recentLimit).toBe(20);
    expect(decodeRecentLimit(null)).toBe(20);
    expect(decodeRecentLimit('')).toBe(20);
  });

  it('takes any whole number of chats, and a fractional one is rounded', () => {
    expect(decodeRecentLimit('0')).toBe(0);
    expect(decodeRecentLimit('5')).toBe(5);
    expect(decodeRecentLimit('80')).toBe(80);
    expect(decodeRecentLimit('7.5')).toBe(8);
  });

  it('falls back to the default rather than trusting a bad row', () => {
    expect(decodeRecentLimit('-3')).toBe(20);
    expect(decodeRecentLimit('many')).toBe(20);
  });

  it('is mirrored into the snapshot', () => {
    useSettings.getState().set('recentLimit', 45);
    expect(settingsSnapshot().recentLimit).toBe(45);
  });
});
