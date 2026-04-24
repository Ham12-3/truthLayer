import type { PreferredSources, Settings } from '@truthlayer/types';
import { isPreferredSources } from '../useSettings.js';

export type SettingsDrawerProps = {
  settings: Settings;
  onChange: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  onClose: () => void;
  onClearHistory: () => void;
  onExport: () => void;
  canExport: boolean;
};

const SENSITIVITY_MIN = 30;
const SENSITIVITY_MAX = 90;

export function SettingsDrawer({
  settings,
  onChange,
  onClose,
  onClearHistory,
  onExport,
  canExport,
}: SettingsDrawerProps): JSX.Element {
  return (
    <div className="tl-drawer" role="dialog" aria-label="Settings">
      <header className="tl-drawer-head">
        <h2 className="tl-drawer-title">Settings</h2>
        <button
          type="button"
          className="tl-drawer-close"
          onClick={onClose}
          aria-label="Close settings"
        >
          ×
        </button>
      </header>

      <div className="tl-drawer-body">
        <section className="tl-setting">
          <label className="tl-setting-label" htmlFor="tl-sensitivity">
            Sensitivity
          </label>
          <input
            id="tl-sensitivity"
            type="range"
            min={SENSITIVITY_MIN}
            max={SENSITIVITY_MAX}
            step={5}
            value={clampSensitivity(settings.sensitivity)}
            onChange={(e) => onChange('sensitivity', Number(e.target.value))}
            className="tl-setting-range"
          />
          <div className="tl-setting-range-caption">
            <span>Only high-confidence claims</span>
            <span>Flag everything</span>
          </div>
          <p className="tl-setting-hint">
            Threshold {settings.sensitivity}. Lower values flag more sentences;
            higher values keep only the clearest claims.
          </p>
        </section>

        <section className="tl-setting">
          <Toggle
            id="tl-show-transcript"
            label="Show live transcript"
            checked={settings.showTranscript}
            onChange={(v) => onChange('showTranscript', v)}
          />
        </section>

        <section className="tl-setting">
          <Toggle
            id="tl-diarise"
            label="Label speakers"
            hint="Render per-line s0 / s1 labels from Deepgram diarisation."
            checked={settings.diariseSpeakers}
            onChange={(v) => onChange('diariseSpeakers', v)}
          />
        </section>

        <section className="tl-setting">
          <Toggle
            id="tl-pause-speaking"
            label="Pause when I speak"
            hint="Reserved for Google Meet support (Ticket 14). Persisted now so the preference survives the upgrade."
            checked={settings.pauseWhenSpeaking}
            onChange={(v) => onChange('pauseWhenSpeaking', v)}
            disabled
          />
        </section>

        <section className="tl-setting">
          <label className="tl-setting-label" htmlFor="tl-preferred-sources">
            Preferred sources
          </label>
          <select
            id="tl-preferred-sources"
            className="tl-setting-select"
            value={settings.preferredSources}
            onChange={(e) => {
              const v = e.target.value;
              if (isPreferredSources(v)) onChange('preferredSources', v);
            }}
          >
            <option value="primary_only">Gov + primary only</option>
            <option value="primary_plus_fact_checkers">
              Gov + fact-checkers
            </option>
            <option value="all">All sources</option>
          </select>
          <p className="tl-setting-hint">
            {preferredSourcesHint(settings.preferredSources)}
          </p>
        </section>

        <section className="tl-setting tl-setting-row">
          <button
            type="button"
            className="tl-setting-btn"
            onClick={onClearHistory}
          >
            Clear claim history
          </button>
          <button
            type="button"
            className="tl-setting-btn"
            onClick={onExport}
            disabled={!canExport}
          >
            Export as JSON
          </button>
        </section>
      </div>
    </div>
  );
}

type ToggleProps = {
  id: string;
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
};

function Toggle({
  id,
  label,
  hint,
  checked,
  onChange,
  disabled,
}: ToggleProps): JSX.Element {
  return (
    <div className={`tl-toggle${disabled ? ' tl-toggle-disabled' : ''}`}>
      <label className="tl-toggle-label" htmlFor={id}>
        <input
          id={id}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span>{label}</span>
      </label>
      {hint && <p className="tl-setting-hint">{hint}</p>}
    </div>
  );
}

function clampSensitivity(n: number): number {
  if (!Number.isFinite(n)) return 60;
  return Math.min(SENSITIVITY_MAX, Math.max(SENSITIVITY_MIN, n));
}

function preferredSourcesHint(mode: PreferredSources): string {
  switch (mode) {
    case 'primary_only':
      return 'Sonnet synthesises only from gov.uk / ONS / CDC / NIH / NASA / etc.';
    case 'primary_plus_fact_checkers':
      return 'Primary sources plus PolitiFact, Snopes, FullFact, and FactCheck.org.';
    case 'all':
      return 'Primary, fact-checkers, news outlets, and everything else the retrievers surface.';
  }
}
