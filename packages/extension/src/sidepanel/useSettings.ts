import { useCallback, useEffect, useRef, useState } from 'react';
import type { PreferredSources, Settings } from '@truthlayer/types';
import { DEFAULT_SETTINGS } from '@truthlayer/types';

const STORAGE_KEY = 'truthlayer.settings';

export type UseSettingsResult = {
  settings: Settings;
  setSetting: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  loaded: boolean;
};

/**
 * Settings hook. Loads from chrome.storage.local on mount, persists every
 * change back. The caller (App) is responsible for mirroring sensitivity and
 * preferred-sources changes to the backend — this hook intentionally doesn't
 * know about the event stream so it stays reusable.
 */
export function useSettings(): UseSettingsResult {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  // Avoid writing back the value we just read on mount.
  const hydratingRef = useRef(true);

  useEffect(() => {
    chrome.storage?.local.get(STORAGE_KEY, (res) => {
      const stored = res?.[STORAGE_KEY] as Partial<Settings> | undefined;
      if (stored && typeof stored === 'object') {
        setSettings({ ...DEFAULT_SETTINGS, ...stored });
      }
      hydratingRef.current = false;
      setLoaded(true);
    });
  }, []);

  useEffect(() => {
    if (hydratingRef.current) return;
    chrome.storage?.local.set({ [STORAGE_KEY]: settings });
  }, [settings]);

  const setSetting = useCallback(
    <K extends keyof Settings>(key: K, value: Settings[K]) => {
      setSettings((prev) => {
        if (prev[key] === value) return prev;
        return { ...prev, [key]: value };
      });
    },
    [],
  );

  return { settings, setSetting, loaded };
}

export function isPreferredSources(v: string): v is PreferredSources {
  return (
    v === 'primary_only' ||
    v === 'primary_plus_fact_checkers' ||
    v === 'all'
  );
}
