const storage = "https://*.r2.cloudflarestorage.com";
const publicMedia = "https://cdn-orbit.allblue-labs.com";
const sentry = [
  "https://*.ingest.sentry.io",
  "https://*.ingest.us.sentry.io",
  "https://*.ingest.de.sentry.io",
].join(" ");

/**
 * A origem pública do storage da própria API, quando não é a do painel.
 *
 * Em staging e produção a API responde em `<painel>/api/v1`, e as prévias
 * (logo, fotos) já são `'self'`. Onde a API tem outra origem, como na pilha
 * de testes, a prévia vinha de `STORAGE_PUBLIC_API_URL` e a CSP a bloqueava.
 * Só entra uma origem http(s) válida; qualquer outra coisa é ignorada.
 */
export function storageApiOrigin(value: string | undefined): string | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.origin
      : null;
  } catch {
    return null;
  }
}

export function contentSecurityPolicy({
  nonce,
  allowSameOriginFrame,
  development,
  storageOrigin = null,
  allowTurnstile = false,
}: {
  nonce: string;
  allowSameOriginFrame: boolean;
  development: boolean;
  storageOrigin?: string | null;
  allowTurnstile?: boolean;
}): string {
  const apiStorage = storageOrigin ? ` ${storageOrigin}` : "";
  const devScript = development ? " 'unsafe-eval'" : "";
  const devSocket = development ? " ws: wss:" : "";
  const turnstile = allowTurnstile ? " https://challenges.cloudflare.com" : "";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${devScript}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${publicMedia} ${storage}${apiStorage}`,
    "font-src 'self'",
    `connect-src 'self' ${publicMedia} ${storage} ${sentry}${devSocket}${turnstile}`,
    `frame-src 'self' blob: ${storage}${turnstile}`,
    `frame-ancestors '${allowSameOriginFrame ? "self" : "none"}'`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join("; ");
}
