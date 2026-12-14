// Regras de upload no bucket `unit-assets`: tipo, tamanho e caminho por tipo
// de asset. Puras, para o hook de upload e os testes.

export type AssetKind =
  | "logo"
  | "hero"
  | "menu_cover"
  | "menu_page"
  | "menu_banner_home"
  | "menu_banner_content"
  | "gallery_photo"
  | "menu_pdf";

export const MENU_PDF_MAX_BYTES = 15 * 1024 * 1024;

const MAX_BYTES: Record<AssetKind, number> = {
  logo: 1 * 1024 * 1024,
  hero: 4 * 1024 * 1024,
  menu_cover: 4 * 1024 * 1024,
  menu_page: 8 * 1024 * 1024,
  menu_banner_home: 4 * 1024 * 1024,
  menu_banner_content: 4 * 1024 * 1024,
  gallery_photo: 5 * 1024 * 1024,
  menu_pdf: MENU_PDF_MAX_BYTES,
};

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"];

/** Mensagem de erro para o usuário, ou null se o arquivo serve. */
export function validateUnitAssetFile(
  kind: AssetKind,
  file: { type: string; size: number },
): string | null {
  if (kind === "menu_pdf") {
    if (file.type !== "application/pdf") return "Formato não suportado. Envie um PDF.";
  } else if (!IMAGE_TYPES.includes(file.type)) {
    return "Formato não suportado. Use JPG, PNG, WebP ou AVIF.";
  }
  if (file.size > MAX_BYTES[kind]) {
    return `Arquivo muito grande. Limite: ${MAX_BYTES[kind] / (1024 * 1024)}MB.`;
  }
  return null;
}

/**
 * Caminho no bucket: `<unit_id>/<kind>-<ts>.<ext>`. O PDF termina sempre em
 * `.pdf`, porque o CHECK de `menus.pdf_path` recusa outra forma.
 */
export function unitAssetPath(unitId: string, kind: AssetKind, fileName: string, now: number): string {
  const ext = kind === "menu_pdf" ? "pdf" : (fileName.split(".").pop()?.toLowerCase() ?? "jpg");
  return `${unitId}/${kind}-${now}.${ext}`;
}
