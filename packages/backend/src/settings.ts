import type {
  PanelControlMessage,
  PreferredSources,
  SourceTier,
} from '@truthlayer/types';
import { DEFAULT_SETTINGS } from '@truthlayer/types';

/**
 * Runtime-mutable backend settings. Updated by panel control messages on the
 * `/events` WebSocket. Held as a single module-level object so detectors can
 * read through a stable reference / getter and newly-opened sessions inherit
 * the current state.
 */
export const backendSettings: {
  checkWorthinessThreshold: number;
  preferredSources: PreferredSources;
} = {
  checkWorthinessThreshold: DEFAULT_SETTINGS.sensitivity,
  preferredSources: DEFAULT_SETTINGS.preferredSources,
};

export type ApplyControlResult =
  | { ok: true; changed: string }
  | { ok: false; error: string };

export function applyControlMessage(
  msg: PanelControlMessage,
): ApplyControlResult {
  switch (msg.type) {
    case 'set_sensitivity': {
      const n = Number(msg.threshold);
      if (!Number.isFinite(n) || n < 0 || n > 100) {
        return { ok: false, error: 'threshold out of range' };
      }
      backendSettings.checkWorthinessThreshold = Math.round(n);
      return { ok: true, changed: 'sensitivity' };
    }
    case 'set_preferred_sources': {
      if (!isValidMode(msg.mode)) {
        return { ok: false, error: 'invalid preferred-sources mode' };
      }
      backendSettings.preferredSources = msg.mode;
      return { ok: true, changed: 'preferredSources' };
    }
  }
}

/**
 * Narrow a raw JSON blob to a PanelControlMessage. Returns null on anything
 * unexpected — callers should log + drop.
 */
export function parseControlMessage(raw: unknown): PanelControlMessage | null {
  if (!isRecord(raw)) return null;
  switch (raw.type) {
    case 'set_sensitivity':
      return { type: 'set_sensitivity', threshold: Number(raw.threshold) };
    case 'set_preferred_sources':
      if (!isValidMode(raw.mode)) return null;
      return { type: 'set_preferred_sources', mode: raw.mode };
    default:
      return null;
  }
}

const ALLOWED_TIERS: Record<PreferredSources, ReadonlySet<SourceTier>> = {
  primary_only: new Set<SourceTier>(['primary']),
  primary_plus_fact_checkers: new Set<SourceTier>(['primary', 'fact_checker']),
  all: new Set<SourceTier>(['primary', 'fact_checker', 'news', 'other']),
};

export function allowedTiers(mode: PreferredSources): ReadonlySet<SourceTier> {
  return ALLOWED_TIERS[mode];
}

function isValidMode(m: unknown): m is PreferredSources {
  return (
    m === 'primary_only' ||
    m === 'primary_plus_fact_checkers' ||
    m === 'all'
  );
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
