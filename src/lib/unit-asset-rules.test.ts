import { describe, expect, it } from "vitest";
import {
  MENU_PDF_MAX_BYTES,
  isPdfHeader,
  unitAssetContentType,
  unitAssetPath,
  validateUnitAssetFile,
} from "./unit-asset-rules";

const PDF_HEAD = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]); // %PDF-
const PNG_HEAD = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d]);

describe("isPdfHeader", () => {
  it("reconhece %PDF- e recusa outro começo", () => {
    expect(isPdfHeader(PDF_HEAD)).toBe(true);
    expect(isPdfHeader(PNG_HEAD)).toBe(false);
    expect(isPdfHeader(new Uint8Array([0x25, 0x50, 0x44]))).toBe(false);
  });
});

describe("validateUnitAssetFile", () => {
  it("aceita PDF de cardápio até 15MB", () => {
    expect(MENU_PDF_MAX_BYTES).toBe(15 * 1024 * 1024);
    expect(validateUnitAssetFile("menu_pdf", { type: "application/pdf", size: 15 * 1024 * 1024 }, PDF_HEAD)).toBeNull();
  });

  it("recusa PDF acima de 15MB", () => {
    expect(validateUnitAssetFile("menu_pdf", { type: "application/pdf", size: 15 * 1024 * 1024 + 1 }, PDF_HEAD))
      .toBe("Arquivo muito grande. Limite: 15MB.");
  });

  it("aceita PDF sem extensão (tipo vazio ou octet-stream) pelo conteúdo", () => {
    expect(validateUnitAssetFile("menu_pdf", { type: "", size: 10 }, PDF_HEAD)).toBeNull();
    expect(validateUnitAssetFile("menu_pdf", { type: "application/octet-stream", size: 10 }, PDF_HEAD)).toBeNull();
  });

  it("recusa arquivo que não é PDF mesmo com tipo application/pdf (PNG renomeado)", () => {
    expect(validateUnitAssetFile("menu_pdf", { type: "application/pdf", size: 10 }, PNG_HEAD))
      .toBe("O arquivo não é um PDF válido.");
    expect(validateUnitAssetFile("menu_pdf", { type: "application/pdf", size: 10 }))
      .toBe("O arquivo não é um PDF válido.");
  });

  it("recusa imagem no lugar do PDF", () => {
    expect(validateUnitAssetFile("menu_pdf", { type: "image/png", size: 10 }, PDF_HEAD))
      .toBe("Formato não suportado. Envie um PDF.");
  });

  it("imagens seguem recusando PDF como hoje", () => {
    expect(validateUnitAssetFile("menu_cover", { type: "application/pdf", size: 1 }))
      .toBe("Formato não suportado. Use JPG, PNG, WebP ou AVIF.");
    expect(validateUnitAssetFile("menu_cover", { type: "image/webp", size: 1 })).toBeNull();
  });
});

describe("unitAssetContentType", () => {
  it("PDF sobe sempre como application/pdf; imagem mantém o tipo", () => {
    expect(unitAssetContentType("menu_pdf", "")).toBe("application/pdf");
    expect(unitAssetContentType("menu_pdf", "application/octet-stream")).toBe("application/pdf");
    expect(unitAssetContentType("menu_cover", "image/webp")).toBe("image/webp");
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
