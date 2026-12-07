import { afterEach, describe, expect, it, vi } from "vitest";
import { collectSignatureEvidence } from "./signature-evidence";

function stubGeolocation(
  impl: (ok: PositionCallback, fail: PositionErrorCallback) => void,
) {
  vi.stubGlobal("navigator", {
    geolocation: { getCurrentPosition: impl },
  });
}

describe("collectSignatureEvidence", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("devolve a posição com a precisão arredondada", async () => {
    stubGeolocation((ok) =>
      ok({
        coords: { latitude: -8.1192, longitude: -34.9047, accuracy: 14.6 },
        timestamp: Date.parse("2026-12-06T15:00:00Z"),
      } as GeolocationPosition),
    );
    await expect(collectSignatureEvidence()).resolves.toEqual({
      location: {
        status: "CAPTURED",
        latitude: -8.1192,
        longitude: -34.9047,
        accuracyM: 15,
        capturedAt: "2026-12-06T15:00:00.000Z",
      },
    });
  });

  it("permissão negada não impede: registra que foi negada", async () => {
    stubGeolocation((_ok, fail) =>
      fail({ code: 1, PERMISSION_DENIED: 1 } as GeolocationPositionError),
    );
    await expect(collectSignatureEvidence()).resolves.toEqual({
      location: { status: "DENIED" },
    });
  });

  it("sem resposta do GPS, não espera para sempre", async () => {
    vi.useFakeTimers();
    stubGeolocation(() => undefined);
    const pending = collectSignatureEvidence(1_000);
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(pending).resolves.toEqual({
      location: { status: "UNAVAILABLE" },
    });
    vi.useRealTimers();
  });
});
