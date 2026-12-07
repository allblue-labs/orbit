/**
 * A localização de quem assina pelo link, para a prova de origem.
 *
 * Opcional: o navegador pergunta, e negar não impede a assinatura — o
 * documento registra "não autorizado pelo assinante". IP e navegador o
 * servidor apura sozinho; aqui só vai o que apenas o navegador sabe.
 *
 * Nunca demora mais que `timeoutMs`: a assinatura não fica esperando um GPS
 * que não responde.
 */
export type SignatureLocationEvidence =
  | {
      status: "CAPTURED";
      latitude: number;
      longitude: number;
      accuracyM: number | null;
      capturedAt: string;
    }
  | { status: "DENIED" }
  | { status: "UNAVAILABLE" };

export interface SignatureEvidenceInput {
  location: SignatureLocationEvidence;
}

export async function collectSignatureEvidence(
  timeoutMs = 10_000,
): Promise<SignatureEvidenceInput> {
  if (typeof navigator === "undefined" || !navigator.geolocation)
    return { location: { status: "UNAVAILABLE" } };
  const location = await new Promise<SignatureLocationEvidence>((resolve) => {
    const timer = setTimeout(
      () => resolve({ status: "UNAVAILABLE" }),
      timeoutMs + 500,
    );
    navigator.geolocation.getCurrentPosition(
      (position) => {
        clearTimeout(timer);
        resolve({
          status: "CAPTURED",
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracyM: Number.isFinite(position.coords.accuracy)
            ? Math.round(position.coords.accuracy)
            : null,
          capturedAt: new Date(position.timestamp).toISOString(),
        });
      },
      (error) => {
        clearTimeout(timer);
        resolve({
          status:
            error.code === error.PERMISSION_DENIED ? "DENIED" : "UNAVAILABLE",
        });
      },
      { enableHighAccuracy: false, maximumAge: 60_000, timeout: timeoutMs },
    );
  });
  return { location };
}
