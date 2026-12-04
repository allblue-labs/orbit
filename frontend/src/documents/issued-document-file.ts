/**
 * O arquivo de um documento emitido, buscado no instante do uso.
 *
 * A URL assinada vence em minutos: por isso é pedida aqui, logo antes de ler o
 * arquivo, e nunca ao desenhar a tela. Usado pelos botões de baixar e
 * compartilhar e pelo envio da OS no WhatsApp.
 */
import { browserUrlFor } from "@/lib/backend-url";
import { documentsService } from "@/services/documents.service";
import { managementReportsService } from "@/services/management-reports.service";
import { issuedFileName, pickIssuedManifest } from "./issued-document";

export type IssuedDocumentOrigin =
  | { readonly executionId: string; readonly reportId?: never }
  | { readonly reportId: string; readonly executionId?: never };

export class NoIssuedRevision extends Error {}

/** O arquivo não pôde ser lido pela página, mas o link assinado existe. */
export class FetchBlocked extends Error {
  constructor(
    readonly url: string,
    readonly cause: unknown,
  ) {
    super("fetch blocked");
  }
}

async function signedUrl(origin: IssuedDocumentOrigin) {
  if (origin.reportId)
    return managementReportsService.signedUrl(origin.reportId, "download");
  const revisoes = await documentsService.manifests(origin.executionId!);
  const revisao = pickIssuedManifest(revisoes.data);
  if (!revisao) throw new NoIssuedRevision();
  return documentsService.signedUrl(revisao.id, "download");
}

export async function fetchIssuedDocumentFile(
  origin: IssuedDocumentOrigin,
  names: { code?: string | null; title?: string | null },
): Promise<File> {
  const assinada = await signedUrl(origin);
  const endereco = browserUrlFor(assinada.url);
  let resposta: Response;
  try {
    resposta = await fetch(endereco, {
      headers: assinada.requiredHeaders,
      credentials: "same-origin",
    });
  } catch (error) {
    /* Falha de rede antes de qualquer resposta — no armazenamento externo,
       tipicamente a CORS do bucket. O link assinado continua válido. */
    throw new FetchBlocked(endereco, error);
  }
  if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`);
  const blob = await resposta.blob();
  return new File([blob], issuedFileName(names, blob.type), {
    type: blob.type || "application/pdf",
  });
}

/** Salva o arquivo pelo navegador (o "Baixar" de sempre). */
export function saveFile(arquivo: File) {
  const url = URL.createObjectURL(arquivo);
  const ancora = document.createElement("a");
  ancora.href = url;
  ancora.download = arquivo.name;
  document.body.appendChild(ancora);
  ancora.click();
  ancora.remove();
  /* O navegador precisa do endereço até começar a gravar; liberar no mesmo
     ciclo cancelaria o download em alguns deles. */
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
