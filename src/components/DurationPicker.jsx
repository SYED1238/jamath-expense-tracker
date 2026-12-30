import React, { useState } from 'react';
import {
  DURATION_PRESETS,
  MAX_DURATION_DAYS,
  MIN_DURATION_DAYS,
  journeyEndDate,
  normalizeDurationDays,
} from '../lib/accounting.js';
import { formatDisplayDate } from '../lib/khidmat.js';

const PRESET_DAYS = new Set(DURATION_PRESETS.map((p) => p.days));

export default function DurationPicker({
  durationDays,
  onDurationChange,
  startDate,
  onStartDateChange,
  disabled = false,
  showStartDate = true,
  requireStartDate = false,
}) {
  const numericDays = normalizeDurationDays(durationDays);
  const [customMode, setCustomMode] = useState(() => !PRESET_DAYS.has(numericDays));
  const isCustomActive = customMode || !PRESET_DAYS.has(numericDays);
  const endDate = showStartDate && startDate ? journeyEndDate(startDate, numericDays) : '';

  const selectPreset = (days) => {
    setCustomMode(false);
    onDurationChange?.(days);
  };

  const selectCustom = () => {
    setCustomMode(true);
    if (PRESET_DAYS.has(numericDays)) {
      onDurationChange?.(numericDays);
    }
  };

  const handleCustomInput = (raw) => {
    const cleaned = raw.replace(/\D/g, '').slice(0, 3);
    if (!cleaned) {
      onDurationChange?.('');
      return;
    }
    const parsed = Number(cleaned);
    if (Number.isInteger(parsed)) {
      onDurationChange?.(Math.min(MAX_DURATION_DAYS, parsed));
    }
  };

  const displayDays = durationDays === '' ? '' : String(numericDays);

  return (
    <div className="duration-picker">
      <div className="field duration-field">
        <span>Jamath duration</span>
        <div className="duration-chips" role="group" aria-label="Jamath duration presets">
          {DURATION_PRESETS.map((preset) => {
            const active = !isCustomActive && numericDays === preset.days;
            return (
              <button
                key={preset.days}
                type="button"
                disabled={disabled}
                className={active ? 'active' : ''}
                aria-pressed={active}
                onClick={() => selectPreset(preset.days)}
              >
                <b>{preset.label}</b>
                <small>{preset.hint}</small>
              </button>
            );
          })}
          <button
            type="button"
            disabled={disabled}
            className={isCustomActive ? 'active' : ''}
            aria-pressed={isCustomActive}
            onClick={selectCustom}
          >
            <b>Custom</b>
            <small>{MIN_DURATION_DAYS}–{MAX_DURATION_DAYS} days</small>
          </button>
        </div>
      </div>

      {isCustomActive && (
        <label className="field">
          <span>Custom number of days</span>
          <input
            type="number"
            inputMode="numeric"
            min={MIN_DURATION_DAYS}
            max={MAX_DURATION_DAYS}
            step="1"
            disabled={disabled}
            value={displayDays}
            onChange={(e) => handleCustomInput(e.target.value)}
            placeholder="e.g. 10, 15, 60"
          />
        </label>
      )}

      {showStartDate && (
        <label className="field">
          <span>Start date{requireStartDate ? '' : ' (Day 1)'}</span>
          <input
            type="date"
            disabled={disabled}
            required={requireStartDate}
            value={startDate || ''}
            onChange={(e) => onStartDateChange?.(e.target.value)}
          />
          <small className="duration-preview">
            {startDate && endDate
              ? `Day 1: ${formatDisplayDate(startDate)} → Day ${numericDays}: ${formatDisplayDate(endDate)}`
              : `Pick a start date to generate all ${numericDays} calendar dates from Day 1.`}
          </small>
        </label>
      )}
    </div>
  );
}
