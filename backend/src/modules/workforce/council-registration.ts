/**
 * Quando uma certificação é, na verdade, um registro de conselho.
 *
 * A aba Certificações é onde a equipe naturalmente cadastra a carteira do
 * técnico: nome "CRT-03", emissor, número. Mas quem habilita o Responsável
 * Técnico a responder por ART/TRT no PMOC é o registro profissional
 * (`professional_credentials`) — e as duas listas não se falavam: a carteira
 * ficava em Certificações e o perfil continuava "Sem registro profissional".
 *
 * Esta função reconhece a certificação de conselho pelo nome (ou, na falta,
 * pelo emissor) e devolve o registro que ela representa. O repositório usa o
 * resultado para manter `professional_credentials` em dia, na mesma transação.
 *
 * Só CRT, CFT e CREA: são os conselhos que o PMOC aceita (TRT e ART). O sufixo
 * depois da sigla é a região do conselho — "CRT-03", "CREA-PE".
 */
export type CouncilRegistration = {
  type: 'CRT' | 'CFT' | 'CREA';
  registrationNumber: string;
  region: string | null;
  issuingAuthority: string;
};

const COUNCIL = /^\s*(CRT|CFT|CREA)(?![A-Z])[\s\-/–.]*([0-9A-Z]{1,10})?/i;

function councilOf(text: string | null | undefined) {
  const match = text ? COUNCIL.exec(text) : null;
  if (!match) return null;
  return {
    type: match[1]!.toUpperCase() as CouncilRegistration['type'],
    region: match[2] ? match[2].toUpperCase() : null,
    authority: text!.trim().slice(0, 120),
  };
}

export function councilRegistrationOf(certification: {
  name: string;
  issuer?: string | null;
  credentialId?: string | null;
}): CouncilRegistration | null {
  const registrationNumber = certification.credentialId?.trim();
  if (!registrationNumber) return null;
  const council =
    councilOf(certification.name) ?? councilOf(certification.issuer);
  if (!council) return null;
  return {
    type: council.type,
    registrationNumber: registrationNumber.slice(0, 100),
    region: council.region,
    issuingAuthority: council.authority,
  };
}

export function sameCouncilRegistration(
  a: CouncilRegistration | null,
  b: CouncilRegistration | null,
): boolean {
  if (!a || !b) return a === b;
  return a.type === b.type && a.registrationNumber === b.registrationNumber;
}
