import { describe, expect, it } from "vitest";

import { fileTypeOf } from "./issued-document-file";

describe("fileTypeOf", () => {
  it("reconhece o PDF servido como octet-stream — senão o Chrome recusa compartilhar", async () => {
    const blob = new Blob(["%PDF-1.7\n..."], {
      type: "application/octet-stream",
    });
    expect(await fileTypeOf(blob)).toBe("application/pdf");
  });

  it("mantém o tipo declarado quando ele já é conhecido", async () => {
    const blob = new Blob(["<html></html>"], {
      type: "text/html; charset=utf-8",
    });
    expect(await fileTypeOf(blob)).toBe("text/html");
  });

  it("não chama de PDF o que não é", async () => {
    const blob = new Blob(["PK\u0003\u0004"], {
      type: "application/octet-stream",
    });
    expect(await fileTypeOf(blob)).toBe("application/octet-stream");
  });
});
