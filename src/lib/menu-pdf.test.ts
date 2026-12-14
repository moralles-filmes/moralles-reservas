import { describe, expect, it, vi } from "vitest";
import {
  agentMenuId,
  isMenuPdfPath,
  menuPdfLink,
  menuPdfRedirectTarget,
  menuPdfUnavailable,
  probePublicFile,
  resolveMenuPdfRedirect,
  staleMenuAssetPaths,
} from "./menu-pdf";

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

  it("sem origem é o caminho, que o painel mostra", () => {
    expect(menuPdfLink("", "s")).toBe("/m/s/pdf");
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

describe("probePublicFile", () => {
  const fetchWith = (status: number) => vi.fn(async () => new Response(null, { status })) as unknown as typeof fetch;

  it("2xx existe; 400 e 404 não existem; outro status é incerto", async () => {
    expect(await probePublicFile("https://cdn/a.pdf", fetchWith(200))).toBe("exists");
    expect(await probePublicFile("https://cdn/a.pdf", fetchWith(404))).toBe("missing");
    expect(await probePublicFile("https://cdn/a.pdf", fetchWith(400))).toBe("missing");
    expect(await probePublicFile("https://cdn/a.pdf", fetchWith(500))).toBe("unknown");
  });

  it("usa HEAD", async () => {
    const f = fetchWith(200);
    await probePublicFile("https://cdn/a.pdf", f);
    expect(f).toHaveBeenCalledWith("https://cdn/a.pdf", expect.objectContaining({ method: "HEAD" }));
  });

  it("erro de rede ou timeout é incerto", async () => {
    const throws = vi.fn(async () => { throw new TypeError("network"); }) as unknown as typeof fetch;
    expect(await probePublicFile("https://cdn/a.pdf", throws)).toBe("unknown");
    const hangs = vi.fn((_u: string, init?: RequestInit) => new Promise<Response>((_r, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    })) as unknown as typeof fetch;
    expect(await probePublicFile("https://cdn/a.pdf", hangs, 10)).toBe("unknown");
  });
});

describe("resolveMenuPdfRedirect", () => {
  const publicUrlOf = (p: string) => `https://cdn/${p}`;
  const probe = (r: "exists" | "missing" | "unknown") => vi.fn(async () => r);

  it("arquivo existe: abre o PDF", async () => {
    expect(await resolveMenuPdfRedirect({ slug: "s", pdfPath: PATH, publicUrlOf, probe: probe("exists") }))
      .toBe(`https://cdn/${PATH}`);
  });

  it("arquivo apagado: volta para o cardápio avisando que o PDF está indisponível", async () => {
    expect(await resolveMenuPdfRedirect({ slug: "s", pdfPath: PATH, publicUrlOf, probe: probe("missing") }))
      .toBe("/m/s?pdf=indisponivel");
  });

  it("conferência incerta (storage fora do ar): abre o PDF mesmo assim", async () => {
    expect(await resolveMenuPdfRedirect({ slug: "s", pdfPath: PATH, publicUrlOf, probe: probe("unknown") }))
      .toBe(`https://cdn/${PATH}`);
  });

  it("sem PDF não confere nada", async () => {
    const p = probe("exists");
    expect(await resolveMenuPdfRedirect({ slug: "s", pdfPath: null, publicUrlOf, probe: p })).toBe("/m/s");
    expect(p).not.toHaveBeenCalled();
  });
});

describe("menuPdfUnavailable", () => {
  it("só com ?pdf=indisponivel", () => {
    expect(menuPdfUnavailable("?pdf=indisponivel")).toBe(true);
    expect(menuPdfUnavailable("?x=1&pdf=indisponivel")).toBe(true);
    expect(menuPdfUnavailable("")).toBe(false);
    expect(menuPdfUnavailable("?pdf=outro")).toBe(false);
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
