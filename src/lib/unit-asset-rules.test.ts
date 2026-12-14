import { describe, expect, it } from "vitest";
import { MENU_PDF_MAX_BYTES, unitAssetPath, validateUnitAssetFile } from "./unit-asset-rules";

describe("validateUnitAssetFile", () => {
  it("aceita PDF de cardápio até 15MB", () => {
    expect(MENU_PDF_MAX_BYTES).toBe(15 * 1024 * 1024);
    expect(validateUnitAssetFile("menu_pdf", { type: "application/pdf", size: 15 * 1024 * 1024 })).toBeNull();
  });

  it("recusa PDF acima de 15MB", () => {
    expect(validateUnitAssetFile("menu_pdf", { type: "application/pdf", size: 15 * 1024 * 1024 + 1 }))
      .toBe("Arquivo muito grande. Limite: 15MB.");
  });

  it("recusa imagem no lugar do PDF", () => {
    expect(validateUnitAssetFile("menu_pdf", { type: "image/png", size: 10 }))
      .toBe("Formato não suportado. Envie um PDF.");
  });

  it("imagens seguem recusando PDF como hoje", () => {
    expect(validateUnitAssetFile("menu_cover", { type: "application/pdf", size: 1 }))
      .toBe("Formato não suportado. Use JPG, PNG, WebP ou AVIF.");
    expect(validateUnitAssetFile("menu_cover", { type: "image/webp", size: 1 })).toBeNull();
  });
});

describe("unitAssetPath", () => {
  it("PDF sempre termina em .pdf, com ou sem extensão no nome", () => {
    expect(unitAssetPath("u1", "menu_pdf", "cardapio", 1700)).toBe("u1/menu_pdf-1700.pdf");
    expect(unitAssetPath("u1", "menu_pdf", "Menu.PDF", 1700)).toBe("u1/menu_pdf-1700.pdf");
  });

  it("imagem mantém a extensão em minúsculas", () => {
    expect(unitAssetPath("u1", "menu_cover", "a.JPG", 1)).toBe("u1/menu_cover-1.jpg");
  });
});
