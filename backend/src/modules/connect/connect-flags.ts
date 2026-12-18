/**
 * Flags do Orbit Connect, lidas só no backend. O app e o portal apenas
 * refletem o que estas funções devolvem (404 `CONNECT_DISABLED` ou a área
 * ausente): nenhum cache local concede acesso.
 *
 * - CONNECT_PUBLIC_ENABLED: shell público e configuração (CN-01).
 * - CONNECT_PROFILES_ENABLED: presença comercial — gestão pelas empresas e
 *   descoberta pública dos perfis publicados (CN-02). A descoberta pública
 *   exige as duas.
 */
const on = (value: string | undefined) => (value ?? 'false').trim() === 'true';

export const connectPublicEnabled = (environment: NodeJS.ProcessEnv) =>
  on(environment.CONNECT_PUBLIC_ENABLED);

export const connectProfilesEnabled = (environment: NodeJS.ProcessEnv) =>
  on(environment.CONNECT_PROFILES_ENABLED);

export const connectDiscoveryEnabled = (environment: NodeJS.ProcessEnv) =>
  connectPublicEnabled(environment) && connectProfilesEnabled(environment);
