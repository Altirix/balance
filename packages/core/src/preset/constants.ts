/**
 * Amount in minor units that `validatePreset()` runs through `computeShares()`.
 * Percent and weight rules do not depend on the amount, so any non-zero value proves the preset.
 */
export const PRESET_PROBE_TOTAL = 100;
