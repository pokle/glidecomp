/**
 * The analysis page's settings dialog: units, and the thresholds the flight
 * detectors use, entered in the reader's units and kept in SI (config.ts).
 */
import {
  parseThresholdInput, formatThresholdForDisplay, DEFAULT_THRESHOLDS,
  type DetectionThresholds, type PartialThresholds, type ThresholdDimension,
} from '@glidecomp/engine';
import { config, type UnitPreferences } from './config';
import { byId } from './page-bar';

/** Wire the dialog's form. Once per page. */
export function setupSettingsDialog(): { open(): void } {
  const settingsDialog = byId<HTMLDialogElement>('settings-dialog');
  const settingsForm = byId<HTMLFormElement>('settings-form');
  const unitSpeedSelect = byId<HTMLSelectElement>('unit-speed-select');
  const unitAltitudeSelect = byId<HTMLSelectElement>('unit-altitude-select');
  const unitDistanceSelect = byId<HTMLSelectElement>('unit-distance-select');
  const unitClimbRateSelect = byId<HTMLSelectElement>('unit-climbrate-select');

  // Settings dialog handlers
  const populateSettingsDialog = () => {
    // Populate unit selects
    const units = config.getUnits();
    if (unitSpeedSelect) unitSpeedSelect.value = units.speed;
    if (unitAltitudeSelect) unitAltitudeSelect.value = units.altitude;
    if (unitDistanceSelect) unitDistanceSelect.value = units.distance;
    if (unitClimbRateSelect) unitClimbRateSelect.value = units.climbRate;

    // Populate threshold inputs
    const thresholds = config.getThresholds();
    const inputs = settingsForm?.querySelectorAll<HTMLInputElement>('.threshold-input');
    inputs?.forEach(input => {
      const group = input.dataset.group as keyof DetectionThresholds;
      const key = input.dataset.key as string;
      const dimension = input.dataset.dimension as ThresholdDimension;
      if (group && key && dimension) {
        const valueSI = (thresholds[group] as unknown as Record<string, number>)[key];
        input.value = formatThresholdForDisplay(valueSI, dimension, units);
        // Clear any previous error state
        input.classList.remove('border-destructive');
        const errorEl = input.parentElement?.querySelector('.threshold-error');
        if (errorEl) errorEl.remove();
      }
    });
  };

  // Handle threshold reset buttons
  settingsForm?.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const resetBtn = target.closest('.threshold-reset-btn') as HTMLButtonElement | null;
    if (!resetBtn) return;
    e.preventDefault();
    e.stopPropagation();

    const group = resetBtn.dataset.group as keyof DetectionThresholds;
    if (!group) return;

    // Reset inputs in this group to defaults
    const units = config.getUnits();
    const defaults = DEFAULT_THRESHOLDS[group] as unknown as Record<string, number>;
    const inputs = settingsForm.querySelectorAll<HTMLInputElement>(`.threshold-input[data-group="${group}"]`);
    inputs.forEach(input => {
      const key = input.dataset.key as string;
      const dimension = input.dataset.dimension as ThresholdDimension;
      if (key && dimension && defaults[key] !== undefined) {
        input.value = formatThresholdForDisplay((defaults as Record<string, number>)[key], dimension, units);
        input.classList.remove('border-destructive');
        const errorEl = input.parentElement?.querySelector('.threshold-error');
        if (errorEl) errorEl.remove();
      }
    });
  });

  // Handle units reset button
  byId('units-reset-btn')?.addEventListener('click', (e) => {
    e.preventDefault();
    if (unitSpeedSelect) unitSpeedSelect.value = 'km/h';
    if (unitAltitudeSelect) unitAltitudeSelect.value = 'm';
    if (unitDistanceSelect) unitDistanceSelect.value = 'km';
    if (unitClimbRateSelect) unitClimbRateSelect.value = 'm/s';
  });

  // Select all on focus for threshold inputs
  settingsForm?.addEventListener('focus', (e) => {
    const input = e.target as HTMLInputElement;
    if (input.classList?.contains('threshold-input')) {
      input.select();
    }
  }, true);

  // Handle settings form submission
  settingsForm?.addEventListener('submit', (e) => {
    e.preventDefault();

    // Parse and validate all threshold inputs
    const inputs = settingsForm?.querySelectorAll<HTMLInputElement>('.threshold-input');
    let hasError = false;
    const errorState = { firstError: null as HTMLElement | null };

    const thresholdUpdates: PartialThresholds = {};

    inputs?.forEach(input => {
      const group = input.dataset.group as keyof DetectionThresholds;
      const key = input.dataset.key as string;
      const dimension = input.dataset.dimension as ThresholdDimension;
      const min = parseFloat(input.dataset.min || '-Infinity');
      const max = parseFloat(input.dataset.max || 'Infinity');

      // Clear previous error
      input.classList.remove('border-destructive');
      const prevError = input.parentElement?.querySelector('.threshold-error');
      if (prevError) prevError.remove();

      if (!group || !key || !dimension) return;

      const parsed = parseThresholdInput(input.value, dimension);
      if (!parsed) {
        input.classList.add('border-destructive');
        const errorEl = document.createElement('p');
        errorEl.className = 'threshold-error text-xs text-danger mt-0.5';
        errorEl.textContent = 'Invalid value';
        input.parentElement?.appendChild(errorEl);
        hasError = true;
        if (!errorState.firstError) errorState.firstError = input;
        return;
      }

      if (parsed.valueSI < min || parsed.valueSI > max) {
        input.classList.add('border-destructive');
        const errorEl = document.createElement('p');
        errorEl.className = 'threshold-error text-xs text-danger mt-0.5';
        errorEl.textContent = `Must be between ${min} and ${max} (SI units)`;
        input.parentElement?.appendChild(errorEl);
        hasError = true;
        if (!errorState.firstError) errorState.firstError = input;
        return;
      }

      // Accumulate the update
      if (!thresholdUpdates[group]) {
        thresholdUpdates[group] = {};
      }
      (thresholdUpdates[group] as Record<string, number>)[key] = parsed.valueSI;
    });

    if (hasError) {
      errorState.firstError?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    // Save units
    const newUnits: Partial<UnitPreferences> = {};
    if (unitSpeedSelect) newUnits.speed = unitSpeedSelect.value as UnitPreferences['speed'];
    if (unitAltitudeSelect) newUnits.altitude = unitAltitudeSelect.value as UnitPreferences['altitude'];
    if (unitDistanceSelect) newUnits.distance = unitDistanceSelect.value as UnitPreferences['distance'];
    if (unitClimbRateSelect) newUnits.climbRate = unitClimbRateSelect.value as UnitPreferences['climbRate'];

    // Check if thresholds differ from defaults — only store overrides
    const hasThresholdOverrides = Object.keys(thresholdUpdates).length > 0;

    config.setPreferences({
      units: newUnits as UnitPreferences,
      thresholds: hasThresholdOverrides ? thresholdUpdates : undefined,
    });
    settingsDialog?.close();
  });

  return {
    open() {
      populateSettingsDialog();
      settingsDialog?.showModal();
    },
  };
}
