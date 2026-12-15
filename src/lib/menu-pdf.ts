// Cardápio em PDF: forma do caminho salvo em `menus.pdf_path`, link fixo que
// a IA envia e destino do redirect de /m/<slug>/pdf.
import { isSafeHttpUrl } from "@/lib/utils";

// Mesma forma do CHECK `menus_pdf_path_shape_check` (migration 20261214120000).
const MENU_PDF_PATH_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/menu_pdf-[0-9]+\.pdf$/;

export function isMenuPdfPath(path: unknown, unitId?: string): path is string {
  if (typeof path !== "string" || !MENU_PDF_PATH_RE.test(path)) return false;
  return !unitId || path.startsWith(`${unitId}/`);
}

/** Link fixo que sobrevive à troca do arquivo. */
export function menuPdfLink(origin: string, slug: string): string {
  return `${origin}/m/${slug}/pdf`;
}

/** URL pública do PDF, ou o cardápio `/m/<slug>` se não houver PDF válido. */
export function menuPdfRedirectTarget(input: {
  slug: string;
  pdfPath: unknown;
  publicUrlOf: (path: string) => string;
}): string {
  const fallback = `/m/${input.slug}`;
  if (!isMenuPdfPath(input.pdfPath)) return fallback;
  const url = input.publicUrlOf(input.pdfPath);
  return isSafeHttpUrl(url) ? url : fallback;
}

export type FileProbe = "exists" | "missing" | "unknown";

/**
 * `HEAD` na URL pública: 2xx existe, 400/404 não existe (o Storage responde
 * 400 para objeto ausente), qualquer outra coisa — status, erro de rede ou
 * timeout — é incerta.
 */
export async function probePublicFile(
  url: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 4000,
): Promise<FileProbe> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { method: "HEAD", signal: controller.signal });
    if (res.ok) return "exists";
    return res.status === 400 || res.status === 404 ? "missing" : "unknown";
  } catch {
    return "unknown";
  } finally {
    clearTimeout(timer);
  }
}

/** Marca na URL do cardápio quando o PDF não abriu: o portal esconde o botão e avisa. */
const PDF_UNAVAILABLE_PARAM = "pdf";
const PDF_UNAVAILABLE_VALUE = "indisponivel";

export function menuPdfUnavailable(search: string): boolean {
  return new URLSearchParams(search).get(PDF_UNAVAILABLE_PARAM) === PDF_UNAVAILABLE_VALUE;
}

/**
 * Destino do /m/<slug>/pdf conferindo o arquivo: apagado → o cardápio com a
 * marca de indisponível (sem ela, o botão do portal levaria de volta ao mesmo
 * redirect, num clique que não faz nada); incerto → o PDF mesmo assim (melhor
 * esforço: a alternativa esconderia um arquivo que provavelmente existe). O
 * Storage também responde 400 em alguns erros passageiros; aí o cliente vê o
 * aviso e o cardápio, e pode tentar de novo.
 */
export async function resolveMenuPdfRedirect(input: {
  slug: string;
  pdfPath: unknown;
  publicUrlOf: (path: string) => string;
  probe: (url: string) => Promise<FileProbe>;
}): Promise<string> {
  const target = menuPdfRedirectTarget(input);
  const fallback = `/m/${input.slug}`;
  if (target === fallback) return fallback;
  return (await input.probe(target)) === "missing"
    ? `${fallback}?${PDF_UNAVAILABLE_PARAM}=${PDF_UNAVAILABLE_VALUE}`
    : target;
}

/**
 * Cardápio que a IA usa: o ativo mais recente da unidade — o mesmo critério da
 * leitura em `_shared/agent/system-prompt.ts` (`active`, `created_at` desc).
 */
export function agentMenuId(
  menus: ReadonlyArray<{ id: string; active: boolean; created_at: string }>,
): string | null {
  let best: { id: string; t: number } | null = null;
  for (const m of menus) {
    if (!m.active) continue;
    const t = new Date(m.created_at).getTime();
    if (!best || t > best.t) best = { id: m.id, t };
  }
  return best?.id ?? null;
}

/** Caminhos que ficaram sem uso depois de salvar: o anterior e os enviados na sessão. */
export function staleMenuAssetPaths(input: {
  saved: string | null;
  previous: string | null;
  uploadedThisSession: Iterable<string>;
}): string[] {
  const stale = new Set<string>();
  if (input.previous) stale.add(input.previous);
  for (const p of input.uploadedThisSession) stale.add(p);
  if (input.saved) stale.delete(input.saved);
  return [...stale];
}
