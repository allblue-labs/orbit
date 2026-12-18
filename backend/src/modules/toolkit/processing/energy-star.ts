import type { Cell } from './extract';

// Source-specific unit declarations, never inferred from the magnitude.
const measures: Record<string, [string, string]> = {
  cooling_capacity_btu_hour: ['cooling', 'BTU/h'],
  voltage_volts: ['voltage', 'V'],
  combined_energy_efficiency_ratio_ceer: ['ceer', 'BTU/Wh'],
  annual_energy_use_kwh_yr: ['annualEnergy', 'kWh/year'],
  annual_energy_consumption_kwh_yr: ['annualEnergy', 'kWh/year'],
  reported_daily_energy_consumption_kwh_day: ['dailyEnergy', 'kWh/day'],
  total_volume_cu_ft: ['volume', 'ft³'],
  dehumidifier_efficiency_integrated_energy_factor_l_kwh_: [
    'integratedEnergyFactor',
    'L/kWh',
  ],
  dehumidifier_water_removal_capacity_per_appendix_x1_pints_day: [
    'waterRemovalX1',
    'US pt/day',
  ],
  refrigerant_charge_oz: ['chargeMass', 'oz'],
};
const principal: Record<string, string> = {
  '5xn2-dv4h': 'cooling_capacity_btu_hour',
  'wati-2tfp': 'reported_daily_energy_consumption_kwh_day',
  'mgiu-hu4z': 'dehumidifier_water_removal_capacity_per_appendix_x1_pints_day',
};
export function energyStar(cells: Cell[], dataset: string) {
  const issues = new Set<string>();
  const get = (key: string) => cells.find((c) => c.key === key)?.raw ?? '';
  const identifier = get('model_number');
  const brand = get('brand_name');
  const market = get('markets');
  const family = get('product_type') || get('type') || get('dehumidifier_type');
  if (
    !Object.hasOwn(principal, dataset) ||
    !identifier.trim() ||
    !brand.trim() ||
    !market ||
    !family ||
    !get('pd_id') ||
    !get('date_certified') ||
    !get(principal[dataset]!)
  )
    issues.add('INCOMPLETE');
  if (/[*?#%()[\]/]|\bor\b/i.test(identifier)) issues.add('MODEL_PATTERN');
  if (!get('energy_star_model_identifier'))
    issues.add('MISSING_CERTIFICATE_ID');
  const fields = cells.map((cell, index) => {
    const f = {
      ...cell,
      index,
      originalKey: cell.key,
      path: '$[' + (Number(cell.row ?? 1) - 1) + '].' + cell.key,
      normalized: cell.raw,
    };
    if (!Object.hasOwn(measures, cell.key)) return f;
    const [dimension, originalUnit] = measures[cell.key]!;
    if (
      !/^\d+(?:\.\d+)?$/.test(cell.raw) ||
      !Number.isFinite(Number(cell.raw)) ||
      Number(cell.raw) <= 0
    ) {
      issues.add('AMBIGUOUS_VALUE');
      return { ...f, originalUnit, dimension };
    }
    return {
      ...f,
      originalUnit,
      unit: originalUnit,
      dimension,
      normalized: String(Number(cell.raw)),
      rule: 'epa-native-1',
    };
  });
  // A brand is not proof of OEM identity. Never resolve patterns or expand suffixes.
  const scope = JSON.stringify(['ENERGY_STAR', dataset, market, brand, family]);
  if (Buffer.byteLength(scope) > 1200 || Buffer.byteLength(identifier) > 800)
    throw Error('TK_SCOPE_LIMIT');
  return {
    kind: 'MODEL' as const,
    identifier,
    scope,
    fields,
    issues: [...issues],
  };
}
