/**
 * Flags do Orbit Connect, lidas só no backend. O app e o portal apenas
 * refletem o que estas funções devolvem (404 `CONNECT_DISABLED` ou a área
 * ausente): nenhum cache local concede acesso.
 *
 * - CONNECT_PUBLIC_ENABLED: shell público e configuração (CN-01).
 * - CONNECT_PROFILES_ENABLED: presença comercial — gestão pelas empresas e
 *   descoberta pública dos perfis publicados (CN-02). A descoberta pública
 *   exige as duas.
 * - CONNECT_REQUESTS_ENABLED: solicitações diretas (CN-03) — envio pelo
 *   consumidor e caixa de oportunidades das empresas. Exige as duas acima e
 *   a identidade Party (PARTY_IDENTITY_ENABLED).
 * - CONNECT_CONVERSATIONS_ENABLED: conversas por solicitação e destinatário
 *   (CN-04). Exige CONNECT_REQUESTS_ENABLED.
 * - CONNECT_PROPOSALS_ENABLED: propostas, negociação e contratação (CN-05).
 *   Exige CONNECT_CONVERSATIONS_ENABLED (ajuste e avisos vivem na conversa).
 *   Desligada até os termos de contratação serem aprovados.
 * - CONNECT_REGIONAL_REQUESTS_ENABLED: envio REGIONAL. Desligado até o CN-07
 *   distribuir de verdade; sem ele, rascunho regional existe mas não sai.
 */
const on = (value: string | undefined) => (value ?? 'false').trim() === 'true';

export const connectPublicEnabled = (environment: NodeJS.ProcessEnv) =>
  on(environment.CONNECT_PUBLIC_ENABLED);

export const connectProfilesEnabled = (environment: NodeJS.ProcessEnv) =>
  on(environment.CONNECT_PROFILES_ENABLED);

export const connectDiscoveryEnabled = (environment: NodeJS.ProcessEnv) =>
  connectPublicEnabled(environment) && connectProfilesEnabled(environment);

export const connectRequestsEnabled = (environment: NodeJS.ProcessEnv) =>
  connectDiscoveryEnabled(environment) &&
  on(environment.PARTY_IDENTITY_ENABLED) &&
  on(environment.CONNECT_REQUESTS_ENABLED);

export const connectRegionalRequestsEnabled = (
  environment: NodeJS.ProcessEnv,
) =>
  connectRequestsEnabled(environment) &&
  on(environment.CONNECT_REGIONAL_REQUESTS_ENABLED);

export const connectConversationsEnabled = (environment: NodeJS.ProcessEnv) =>
  connectRequestsEnabled(environment) &&
  on(environment.CONNECT_CONVERSATIONS_ENABLED);

export const connectProposalsEnabled = (environment: NodeJS.ProcessEnv) =>
  connectConversationsEnabled(environment) &&
  on(environment.CONNECT_PROPOSALS_ENABLED);
