import { pmocLocationLabel } from '../../pmoc/pmoc-location';
import type { RenderInput, RenderSectionInput } from './artifact-renderer';
import { readDocumentContext } from './pdf/kit/document-context';
import {
  pmocProcedure,
  pmocProcedureOutcome,
  pmocProcedureResults,
} from '../../pmoc/pmoc-procedure';
import {
  documentLabel,
  documentValue,
  isInternalDocumentKey,
} from '../../../common/document-value';

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const name = (value: unknown) => {
  const row = record(value);
  return row.displayName ?? row.name ?? value;
};

const pmocReportDetails = ['serviceLocation', 'scope', 'serviceTypes'] as const;
type PmocReportDetail = (typeof pmocReportDetails)[number];

function pmocDetailText(
  key: PmocReportDetail,
  value: unknown,
): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined;
  const text = (item: unknown) => (typeof item === 'string' ? item.trim() : '');
  if (key === 'serviceTypes') {
    return Array.isArray(value)
      ? value.map(text).filter(Boolean).join(', ') || undefined
      : undefined;
  }
  const row = record(value);
  if (key === 'serviceLocation') {
    const address = pmocLocationLabel(value);
    if (address) return address;
  }
  if (Object.keys(row).length === 1 && text(row.description))
    return text(row.description);
  const formatted = documentValue(value).trim();
  return formatted && formatted !== '—' ? formatted : undefined;
}
function civilDate(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  return value.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3/$2/$1');
}
function performedAt(value: unknown, timezone: string): unknown {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(value))
    return value;
  const instant = new Date(value);
  if (!Number.isFinite(instant.getTime())) return value;
  const options: Intl.DateTimeFormatOptions = {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: timezone,
  };
  try {
    return new Intl.DateTimeFormat('pt-BR', options).format(instant);
  } catch {
    return new Intl.DateTimeFormat('pt-BR', {
      ...options,
      timeZone: 'America/Recife',
    }).format(instant);
  }
}

export const PMOC_EQUIPMENT_SECTION = 'pmoc_equipment';
export const PMOC_TIMING_SECTION = 'pmoc_operational_timing';

export function pmocPerformedAt(input: RenderInput): string | undefined {
  const occurredAt =
    input.metadata.performedAt ??
    readDocumentContext(input.metadata).operation?.startedAt ??
    input.execution.startedAt;
  const timezone =
    typeof input.metadata.timezone === 'string'
      ? input.metadata.timezone
      : 'America/Recife';
  const display = performedAt(occurredAt, timezone);
  return typeof display === 'string' && display.trim() ? display : undefined;
}

const ATTENDANCE_REPORTS = new Set([
  'SERVICE_ORDER',
  'ORDEM_SERVICO',
  'RVT',
  'RELATORIO_VISITA',
  'PMOC',
]);

function attendanceSignatures(input: RenderInput): RenderInput {
  if (!input.execution.completedAt && input.execution.status !== 'COMPLETED') {
    return input;
  }
  if (
    !ATTENDANCE_REPORTS.has(input.snapshot.artifactType) &&
    !input.metadata.fieldSnapshotHash
  )
    return input;

  const withoutImage = input.signatures.filter(
    (item) =>
      (item.signerRole === 'CUSTOMER' || item.signedAs === 'CUSTOMER') &&
      !item.signatureImage?.length,
  );
  if (!withoutImage.length) return input;

  const acknowledgement = withoutImage.find((item) => item.signerName?.trim());
  const name = acknowledgement?.signerName?.trim();
  const status = acknowledgement?.signatureImageRecorded
    ? 'A assinatura do cliente foi registrada e está indisponível neste documento.'
    : 'Assinatura do cliente não coletada.';
  const signatures = input.signatures.filter(
    (item) => !withoutImage.includes(item),
  );
  if (
    !name &&
    signatures.some(
      (item) => item.signerRole === 'CUSTOMER' || item.signedAs === 'CUSTOMER',
    )
  ) {
    return { ...input, signatures };
  }
  /* Sem o desenho, a prova de origem (aparelho, IP, local) continua valendo:
     vai na própria nota de recebimento. */
  const identity = acknowledgement?.identityLines ?? [];
  const note = name ? `Atendimento recebido por ${name}. ${status}` : status;
  return {
    ...input,
    signatures,
    customerAttendanceNote: identity.length
      ? `${note}\n${identity.join('\n')}`
      : note,
  };
}

/** Presentation only: snapshots, answers and acceptance hashes stay intact. */
export function documentContent(input: RenderInput): RenderInput {
  input = attendanceSignatures(input);
  if (input.snapshot.artifactType !== 'PMOC') return input;
  const generated = input.sections.find(
    (section) => section.id === 'pmoc_context',
  );
  if (!generated) return input;
  const context = {
    ...input.metadata,
    ...Object.fromEntries(
      generated.fields
        .filter((field) => !field.hidden && field.value !== undefined)
        .map((field) => [field.id, field.value]),
    ),
  };
  const equipmentLocation = pmocDetailText(
    'serviceLocation',
    record(context.equipment).location,
  );
  const details = new Map<string, string>(
    pmocReportDetails.map((id) => [
      id,
      pmocDetailText(id, context[id]) ??
        pmocDetailText(id, input.metadata[id]) ??
        (id === 'serviceLocation' && equipmentLocation
          ? `Local cadastrado no equipamento: ${equipmentLocation}`
          : 'Não informado no plano'),
    ]),
  );
  const technical = record(context.technicalResponsible);
  const responsibility = record(technical.responsibilityRecord);
  const credential = record(technical.credential);
  const omit = new Set([
    'procedure',
    'procedureAnswers',
    'procedureResults',
    'timezone',
    'evidence',
    'reviewRequired',
    'equipment',
    'performedAt',
  ]);
  const fields = generated.fields
    .filter(
      (field) =>
        !field.hidden &&
        !isInternalDocumentKey(field.id) &&
        !omit.has(field.id),
    )
    .map((field) => {
      let value = field.value === undefined ? context[field.id] : field.value;
      switch (field.id) {
        case 'serviceLocation':
        case 'scope':
        case 'serviceTypes':
          value =
            pmocDetailText(field.id, field.value) ?? details.get(field.id);
          break;
        case 'plan': {
          if (!value || typeof value !== 'object') break;
          const row = record(value);
          value = [row.code, row.name].filter(Boolean).join(' — ');
          break;
        }
        case 'cycle': {
          if (!value || typeof value !== 'object') break;
          const row = record(value);
          value = {
            sequenceNumber: row.sequenceNumber,
            dueOn: civilDate(row.dueOn),
          };
          break;
        }
        case 'maintenance': {
          if (!value || typeof value !== 'object') break;
          const row = record(value);
          const sequence =
            typeof row.sequence === 'number' &&
            Number.isFinite(row.sequence) &&
            row.sequence > 0
              ? row.sequence
              : undefined;
          const total =
            typeof row.total === 'number' &&
            Number.isFinite(row.total) &&
            row.total > 0
              ? row.total
              : undefined;
          value = sequence ? `${sequence}${total ? ` de ${total}` : ''}` : null;
          break;
        }
        case 'customer':
        case 'fieldTechnician':
          value = name(value);
          break;
        case 'auxiliaries':
          value = Array.isArray(value) ? value.map(name) : value;
          break;
        case 'technicalResponsible':
          if (!value || typeof value !== 'object') break;
          value = [
            technical.displayName,
            technical.name,
            [
              credential.type ?? credential.credentialType,
              credential.region ?? credential.credentialRegion,
              credential.registrationNumber ?? credential.credentialNumber,
            ]
              .filter((item) => typeof item === 'string' && item.trim())
              .join(' '),
            typeof responsibility.number === 'string' &&
            (responsibility.type === 'ART' || responsibility.type === 'TRT')
              ? `${responsibility.type} ${responsibility.number}`
              : undefined,
          ]
            .filter((item) => item && item !== '—')
            .join(' · ');
          break;
      }
      return { ...field, label: documentLabel(field.id), value };
    });
  if (
    context.reviewRequired === true &&
    input.execution.status === 'UNDER_REVIEW'
  ) {
    fields.unshift({
      id: 'technicalReview',
      label: 'Situação do relatório',
      type: 'TEXT',
      order: -1,
      required: false,
      hidden: false,
      value: 'Rascunho — aguardando aprovação técnica',
    });
  }
  if (input.execution.status === 'RETURNED') {
    fields.unshift({
      id: 'technicalReview',
      label: 'Situação do relatório',
      type: 'TEXT',
      order: -1,
      required: false,
      hidden: false,
      value:
        'Revisão devolvida para correção pelo responsável técnico — sem validade',
    });
  }
  for (const [id, value] of details) {
    if (generated.fields.some((field) => field.id === id)) continue;
    fields.push({
      id,
      label: documentLabel(id),
      order: Math.max(0, ...fields.map((field) => field.order)) + 1,
      type: 'TEXT',
      required: false,
      hidden: false,
      value,
    });
  }
  const sections: RenderSectionInput[] = input.sections.map((section) =>
    section === generated ? { ...section, fields } : section,
  );
  const displaySections = [
    {
      id: PMOC_TIMING_SECTION,
      title: 'Dados operacionais',
      order: generated.order - 0.02,
      label: 'Realizada em',
      value: pmocPerformedAt(input),
    },
    {
      id: PMOC_EQUIPMENT_SECTION,
      title: 'Equipamentos',
      order: generated.order - 0.01,
      label: 'Equipamento',
      value: context.equipment,
    },
  ];
  for (const section of displaySections) {
    if (!section.value || sections.some((item) => item.id === section.id))
      continue;
    sections.push({
      id: section.id,
      title: section.title,
      order: section.order,
      type: 'FORM',
      fields: [
        {
          id: section.id,
          label: section.label,
          order: 1,
          type: 'TEXT',
          required: false,
          hidden: false,
          value: section.value,
        },
      ],
    });
  }
  // Old generated snapshots store the unit checklist in metadata, rather than
  // form fields. Publish the same recorded answers to every rendering format.
  if (!sections.some((section) => section.type === 'CHECKLIST')) {
    const answers = record(context.procedureAnswers);
    const results = pmocProcedureResults({
      pmocProcedureResults: context.procedureResults,
    });
    for (const [groupIndex, [group, items]] of Object.entries(
      pmocProcedure(context.procedure),
    ).entries()) {
      sections.push({
        id: `pmoc_procedure_${groupIndex}`,
        title: group,
        order: generated.order + (groupIndex + 1) / 100,
        type: 'CHECKLIST',
        fields: items.map((label, index) => {
          const id = `${groupIndex}:${index}`;
          return {
            id,
            label,
            type: 'TEXT',
            order: index + 1,
            required: false,
            hidden: false,
            value: pmocProcedureOutcome(results[id], answers[id]),
          };
        }),
      });
    }
  }
  return { ...input, sections };
}
