import { describe, expect, it } from "vitest";
import { agentMenuId, isMenuPdfPath, menuPdfLink, menuPdfRedirectTarget, staleMenuAssetPaths } from "./menu-pdf";

const UNIT = "a0d87000-0000-4000-8000-0000000000a1";
const OTHER = "a0d87000-0000-4000-8000-0000000000a2";
const PATH = `${UNIT}/menu_pdf-1.pdf`;

describe("isMenuPdfPath", () => {
  it("aceita o caminho que o banco aceita", () => {
    expect(isMenuPdfPath(PATH)).toBe(true);
    expect(isMenuPdfPath(PATH, UNIT)).toBe(true);
  });

  it("recusa URL completa, outra extensão, traversal e não-string", () => {
    expect(isMenuPdfPath(`https://x.supabase.co/storage/v1/object/public/unit-assets/${PATH}`)).toBe(false);
    expect(isMenuPdfPath(`${UNIT}/menu_pdf-1.png`)).toBe(false);
    expect(isMenuPdfPath(`${UNIT}/../${OTHER}/menu_pdf-1.pdf`)).toBe(false);
    expect(isMenuPdfPath(null)).toBe(false);
    expect(isMenuPdfPath(123)).toBe(false);
  });

  it("recusa caminho de outra unidade quando a unidade é informada", () => {
    expect(isMenuPdfPath(`${OTHER}/menu_pdf-1.pdf`, UNIT)).toBe(false);
  });
});

describe("menuPdfLink", () => {
  it("é o link fixo do cardápio", () => {
    expect(menuPdfLink("https://app.exemplo", "cardapio")).toBe("https://app.exemplo/m/cardapio/pdf");
  });
});

describe("menuPdfRedirectTarget", () => {
  const publicUrlOf = (p: string) => `https://cdn/${p}`;

  it("com PDF vai para a URL pública do arquivo", () => {
    expect(menuPdfRedirectTarget({ slug: "s", pdfPath: PATH, publicUrlOf })).toBe(`https://cdn/${PATH}`);
  });

  it("sem PDF volta para o cardápio", () => {
    expect(menuPdfRedirectTarget({ slug: "s", pdfPath: null, publicUrlOf })).toBe("/m/s");
    expect(menuPdfRedirectTarget({ slug: "s", pdfPath: undefined, publicUrlOf })).toBe("/m/s");
  });

  it("caminho forjado volta para o cardápio", () => {
    expect(menuPdfRedirectTarget({ slug: "s", pdfPath: "https://evil/x.pdf", publicUrlOf })).toBe("/m/s");
  });

  it("URL pública insegura volta para o cardápio", () => {
    expect(menuPdfRedirectTarget({ slug: "s", pdfPath: PATH, publicUrlOf: () => "javascript:alert(1)" })).toBe("/m/s");
  });
});

describe("agentMenuId", () => {
  it("é o ativo mais recente, como o prompt da IA escolhe", () => {
    expect(agentMenuId([
      { id: "almoco", active: true, created_at: "2026-09-01T00:00:00Z" },
      { id: "jantar", active: true, created_at: "2026-10-01T00:00:00.000+00:00" },
      { id: "antigo", active: false, created_at: "2026-12-01T00:00:00Z" },
    ])).toBe("jantar");
  });

  it("sem cardápio ativo, nenhum", () => {
    expect(agentMenuId([{ id: "x", active: false, created_at: "2026-09-01T00:00:00Z" }])).toBeNull();
    expect(agentMenuId([])).toBeNull();
  });
});

describe("staleMenuAssetPaths", () => {
  it("trocar A→B→C antes de salvar apaga A e B", () => {
    expect(
      staleMenuAssetPaths({ saved: "C", previous: "A", uploadedThisSession: ["B", "C"] }).sort(),
    ).toEqual(["A", "B"]);
  });

  it("remover apaga o anterior", () => {
    expect(staleMenuAssetPaths({ saved: null, previous: "A", uploadedThisSession: [] })).toEqual(["A"]);
  });

  it("sem mudança não apaga nada", () => {
    expect(staleMenuAssetPaths({ saved: "A", previous: "A", uploadedThisSession: [] })).toEqual([]);
  });

  it("não repete caminho", () => {
    expect(staleMenuAssetPaths({ saved: null, previous: "A", uploadedThisSession: ["A"] })).toEqual(["A"]);
  });
});
