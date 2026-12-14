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
