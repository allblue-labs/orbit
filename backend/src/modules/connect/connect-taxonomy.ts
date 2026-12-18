/**
 * Taxonomia HVAC-R do Orbit Connect.
 *
 * Vocabulário controlado: o código é o identificador canônico (estável para
 * o matching do CN-06); o rótulo é só apresentação e pode mudar. Regras:
 *
 * - código nunca é reutilizado nem renomeado; o que sai vira `deprecated`
 *   (continua válido em perfis existentes, some das listas de escolha);
 * - adicionar item = nova versão menor; depreciar = nova versão menor;
 *   mudar o significado de um código = proibido (crie outro);
 * - categorias, tipos de equipamento, especialidades, segmentos e
 *   modalidades comerciais são eixos separados: um serviço padronizado
 *   aponta para uma categoria e sugere especialidades e equipamentos.
 */

export const CONNECT_TAXONOMY_VERSION = '2026.12.1';

export interface TaxonomyItem {
  readonly code: string;
  readonly label: string;
  readonly description?: string;
  readonly deprecated?: boolean;
}

export interface TaxonomyService extends TaxonomyItem {
  readonly category: string;
  readonly specialties: readonly string[];
  readonly equipmentTypes: readonly string[];
}

const item = (
  code: string,
  label: string,
  description?: string,
): TaxonomyItem => ({ code, label, ...(description ? { description } : {}) });

/** Grandes áreas de atuação (o que a empresa domina). */
export const CONNECT_SPECIALTIES: readonly TaxonomyItem[] = [
  item('RESIDENTIAL_AC', 'Climatização residencial'),
  item('COMMERCIAL_AC', 'Climatização comercial'),
  item('COMMERCIAL_REFRIGERATION', 'Refrigeração comercial'),
  item('INDUSTRIAL_REFRIGERATION', 'Refrigeração industrial'),
  item(
    'CENTRAL_SYSTEMS',
    'Sistemas centrais',
    'VRF/VRV, chillers, self-contained e fan-coils.',
  ),
];

/** Quem a empresa atende. */
export const CONNECT_SEGMENTS: readonly TaxonomyItem[] = [
  item('RESIDENTIAL', 'Residências'),
  item('CONDOMINIUM', 'Condomínios'),
  item('OFFICE', 'Escritórios e empresas'),
  item('RETAIL', 'Comércio e varejo'),
  item('FOOD_SERVICE', 'Restaurantes e alimentação'),
  item('HEALTHCARE', 'Saúde (clínicas e hospitais)'),
  item('EDUCATION', 'Escolas e universidades'),
  item('HOSPITALITY', 'Hotelaria'),
  item('INDUSTRY', 'Indústria'),
  item('PUBLIC_SECTOR', 'Setor público'),
];

/** Natureza do serviço (modalidade técnica). */
export const CONNECT_SERVICE_CATEGORIES: readonly TaxonomyItem[] = [
  item('INSTALLATION', 'Instalação'),
  item('UNINSTALLATION', 'Desinstalação e remanejamento'),
  item('CLEANING', 'Higienização'),
  item('PREVENTIVE_MAINTENANCE', 'Manutenção preventiva'),
  item('CORRECTIVE_MAINTENANCE', 'Manutenção corretiva'),
  item('DIAGNOSIS', 'Diagnóstico'),
  item('TECHNICAL_PROJECT', 'Projetos técnicos'),
  item('PMOC', 'PMOC'),
  item('INSPECTION_REPORT', 'Inspeções e laudos'),
];

export const CONNECT_EQUIPMENT_TYPES: readonly TaxonomyItem[] = [
  item('SPLIT_HI_WALL', 'Split hi-wall'),
  item('SPLIT_CASSETTE', 'Split cassete'),
  item('SPLIT_FLOOR_CEILING', 'Split piso-teto'),
  item('SPLIT_DUCTED', 'Split dutado'),
  item('WINDOW_AC', 'Ar de janela'),
  item('PORTABLE_AC', 'Ar portátil'),
  item('VRF', 'VRF/VRV'),
  item('CHILLER', 'Chiller'),
  item('SELF_CONTAINED', 'Self-contained'),
  item('FAN_COIL', 'Fan-coil'),
  item('ROOFTOP', 'Rooftop'),
  item('COLD_ROOM', 'Câmara fria'),
  item('REFRIGERATED_DISPLAY', 'Balcões e expositores refrigerados'),
  item('ICE_MACHINE', 'Máquinas de gelo'),
  item('INDUSTRIAL_REFRIGERATION_PLANT', 'Central de refrigeração industrial'),
];

const AC = ['RESIDENTIAL_AC', 'COMMERCIAL_AC'];
const SPLITS = [
  'SPLIT_HI_WALL',
  'SPLIT_CASSETTE',
  'SPLIT_FLOOR_CEILING',
  'SPLIT_DUCTED',
  'WINDOW_AC',
  'PORTABLE_AC',
];
const CENTRAL = ['VRF', 'CHILLER', 'SELF_CONTAINED', 'FAN_COIL', 'ROOFTOP'];
const COMMERCIAL_COLD = ['COLD_ROOM', 'REFRIGERATED_DISPLAY', 'ICE_MACHINE'];

const service = (
  code: string,
  label: string,
  category: string,
  specialties: readonly string[],
  equipmentTypes: readonly string[],
): TaxonomyService => ({ code, label, category, specialties, equipmentTypes });

/** Serviços padronizados — a unidade do catálogo e do futuro matching. */
export const CONNECT_SERVICES: readonly TaxonomyService[] = [
  service(
    'AC_INSTALLATION',
    'Instalação de ar-condicionado',
    'INSTALLATION',
    AC,
    SPLITS,
  ),
  service(
    'AC_UNINSTALLATION',
    'Desinstalação e remanejamento de ar-condicionado',
    'UNINSTALLATION',
    AC,
    SPLITS,
  ),
  service(
    'AC_CLEANING',
    'Higienização de ar-condicionado',
    'CLEANING',
    AC,
    SPLITS,
  ),
  service(
    'AC_PREVENTIVE_MAINTENANCE',
    'Manutenção preventiva de ar-condicionado',
    'PREVENTIVE_MAINTENANCE',
    AC,
    SPLITS,
  ),
  service(
    'AC_CORRECTIVE_MAINTENANCE',
    'Conserto de ar-condicionado',
    'CORRECTIVE_MAINTENANCE',
    AC,
    SPLITS,
  ),
  service(
    'HVAC_DIAGNOSIS',
    'Diagnóstico técnico de climatização e refrigeração',
    'DIAGNOSIS',
    [...AC, 'COMMERCIAL_REFRIGERATION', 'CENTRAL_SYSTEMS'],
    [],
  ),
  service(
    'CENTRAL_SYSTEM_INSTALLATION',
    'Instalação de sistemas centrais',
    'INSTALLATION',
    ['CENTRAL_SYSTEMS'],
    CENTRAL,
  ),
  service(
    'CENTRAL_SYSTEM_MAINTENANCE',
    'Manutenção de sistemas centrais',
    'PREVENTIVE_MAINTENANCE',
    ['CENTRAL_SYSTEMS'],
    CENTRAL,
  ),
  service(
    'COMMERCIAL_REFRIGERATION_INSTALLATION',
    'Instalação de refrigeração comercial',
    'INSTALLATION',
    ['COMMERCIAL_REFRIGERATION'],
    COMMERCIAL_COLD,
  ),
  service(
    'COMMERCIAL_REFRIGERATION_MAINTENANCE',
    'Manutenção de refrigeração comercial',
    'CORRECTIVE_MAINTENANCE',
    ['COMMERCIAL_REFRIGERATION'],
    COMMERCIAL_COLD,
  ),
  service(
    'INDUSTRIAL_REFRIGERATION_MAINTENANCE',
    'Manutenção de refrigeração industrial',
    'PREVENTIVE_MAINTENANCE',
    ['INDUSTRIAL_REFRIGERATION'],
    ['INDUSTRIAL_REFRIGERATION_PLANT', 'COLD_ROOM'],
  ),
  service(
    'HVAC_TECHNICAL_PROJECT',
    'Projeto técnico de climatização',
    'TECHNICAL_PROJECT',
    ['COMMERCIAL_AC', 'CENTRAL_SYSTEMS', 'INDUSTRIAL_REFRIGERATION'],
    [],
  ),
  service(
    'PMOC_PROGRAM',
    'Elaboração e execução de PMOC',
    'PMOC',
    ['COMMERCIAL_AC', 'CENTRAL_SYSTEMS'],
    [],
  ),
  service(
    'AIR_QUALITY_REPORT',
    'Laudo de qualidade do ar interior',
    'INSPECTION_REPORT',
    ['COMMERCIAL_AC', 'CENTRAL_SYSTEMS'],
    [],
  ),
  service(
    'TECHNICAL_INSPECTION',
    'Inspeção técnica e laudo de equipamentos',
    'INSPECTION_REPORT',
    [...AC, 'COMMERCIAL_REFRIGERATION', 'CENTRAL_SYSTEMS'],
    [],
  ),
];

/** Como o serviço é cobrado — informativo; preço final é do CN-03/04. */
export const CONNECT_COMMERCIAL_MODES: readonly TaxonomyItem[] = [
  item('ON_QUOTE', 'Sob orçamento'),
  item('VISIT_FEE', 'Taxa de visita técnica'),
  item('STARTING_AT', 'A partir de'),
  item('CONTRACT', 'Contrato recorrente'),
];

export const CONNECT_CERTIFICATION_KINDS: readonly TaxonomyItem[] = [
  item('NR10', 'NR-10 — segurança em eletricidade'),
  item('NR35', 'NR-35 — trabalho em altura'),
  item('CREA', 'Registro no CREA (responsável técnico)'),
  item('CFT', 'Registro no CFT (técnico industrial)'),
  item('REFRIGERANT_HANDLING', 'Manuseio de fluidos refrigerantes'),
  item('MANUFACTURER', 'Credenciamento de fabricante'),
  item('ISO_9001', 'ISO 9001'),
  item('OTHER', 'Outra certificação'),
];

export const CONNECT_WEEKDAYS = [
  'MON',
  'TUE',
  'WED',
  'THU',
  'FRI',
  'SAT',
  'SUN',
] as const;
export type ConnectWeekday = (typeof CONNECT_WEEKDAYS)[number];

/** Paleta curada para a cor de marca (contraste conferido nos dois temas). */
export const CONNECT_BRAND_COLORS = [
  '#0F6CBD',
  '#0E7C86',
  '#2E7D32',
  '#B45309',
  '#C2410C',
  '#B91C1C',
  '#7C3AED',
  '#334155',
] as const;

export interface ConnectTaxonomy {
  version: string;
  specialties: readonly TaxonomyItem[];
  segments: readonly TaxonomyItem[];
  serviceCategories: readonly TaxonomyItem[];
  equipmentTypes: readonly TaxonomyItem[];
  services: readonly TaxonomyService[];
  commercialModes: readonly TaxonomyItem[];
  certificationKinds: readonly TaxonomyItem[];
  brandColors: readonly string[];
}

export const CONNECT_TAXONOMY: ConnectTaxonomy = Object.freeze({
  version: CONNECT_TAXONOMY_VERSION,
  specialties: CONNECT_SPECIALTIES,
  segments: CONNECT_SEGMENTS,
  serviceCategories: CONNECT_SERVICE_CATEGORIES,
  equipmentTypes: CONNECT_EQUIPMENT_TYPES,
  services: CONNECT_SERVICES,
  commercialModes: CONNECT_COMMERCIAL_MODES,
  certificationKinds: CONNECT_CERTIFICATION_KINDS,
  brandColors: CONNECT_BRAND_COLORS,
});

const index = (items: readonly TaxonomyItem[]) =>
  new Map(items.map((entry) => [entry.code, entry]));

const LOOKUP = {
  specialty: index(CONNECT_SPECIALTIES),
  segment: index(CONNECT_SEGMENTS),
  category: index(CONNECT_SERVICE_CATEGORIES),
  equipment: index(CONNECT_EQUIPMENT_TYPES),
  service: index(CONNECT_SERVICES),
  commercialMode: index(CONNECT_COMMERCIAL_MODES),
  certification: index(CONNECT_CERTIFICATION_KINDS),
} as const;

export type TaxonomyAxis = keyof typeof LOOKUP;

/** Código existe no eixo? Depreciados continuam válidos para quem já usa. */
export function taxonomyHas(axis: TaxonomyAxis, code: string): boolean {
  return LOOKUP[axis].has(code);
}

/** Código pode ser escolhido agora (existe e não está depreciado)? */
export function taxonomySelectable(axis: TaxonomyAxis, code: string): boolean {
  const entry = LOOKUP[axis].get(code);
  return Boolean(entry && !entry.deprecated);
}

export function taxonomyLabel(axis: TaxonomyAxis, code: string): string {
  return LOOKUP[axis].get(code)?.label ?? code;
}

export function taxonomyService(code: string): TaxonomyService | undefined {
  return LOOKUP.service.get(code) as TaxonomyService | undefined;
}
