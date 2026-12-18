import { afterEach, expect, it, vi } from "vitest";
import { saveFile } from "@/documents/issued-document-file";
import { runDocumentExport } from "@/lib/document-export";
import { exportAndSave } from "./document-export.service";

vi.mock("@/documents/issued-document-file", () => ({ saveFile: vi.fn() }));
vi.mock("@/lib/document-export", () => ({ runDocumentExport: vi.fn() }));

const origin = "https://orbit.test";
const signed = `${origin}/api/v1/storage/objects?bucket=reports&key=report&operation=download&expires=100&signature=sig`;
const fileName = "historico-os.pdf";

function respond(response: Response) {
  vi.stubGlobal("window", { location: { origin } });
  const fetcher = vi.fn().mockResolvedValue(response);
  vi.stubGlobal("fetch", fetcher);
  vi.mocked(runDocumentExport).mockResolvedValue({
    exportId: "e1",
    kind: "OPERATION_PERIOD",
    status: "COMPLETED",
    fileName,
    contentType: "application/pdf",
    errorCode: null,
    createdAt: "2026-12-16T12:00:00Z",
    completedAt: "2026-12-16T12:00:01Z",
    expiresAt: "2026-12-17T12:00:00Z",
    download: { url: signed, expiresAt: "2026-12-16T12:05:01Z" },
  });
  return fetcher;
}

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it("baixa pelo gateway original e confere o PDF antes de salvar", async () => {
  const fetcher = respond(
    new Response("%PDF-1.7", {
      headers: { "Content-Type": "application/octet-stream" },
    }),
  );
  await exportAndSave({
    requestPath: "/reports/exports",
    fallbackName: fileName,
  });
  expect(fetcher.mock.calls[0]?.[0].toString()).toBe(signed);
  expect(saveFile).toHaveBeenCalledWith(
    expect.objectContaining({ name: fileName, type: "application/pdf" }),
  );
});

it.each([
  new Response("{}", { status: 403 }),
  new Response("{}", {
    headers: { "Content-Type": "application/octet-stream" },
  }),
])("não salva erros com extensão PDF", async (response) => {
  respond(response);
  await expect(
    exportAndSave({ requestPath: "/reports/exports", fallbackName: fileName }),
  ).rejects.toMatchObject({ code: "DOCUMENT_DOWNLOAD_FAILED" });
  expect(saveFile).not.toHaveBeenCalled();
});
