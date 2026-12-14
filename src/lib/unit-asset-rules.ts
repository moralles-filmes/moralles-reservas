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
// Tipo vazio/octet-stream: arquivo sem extensão ou picker que não informa o
// tipo (alguns Android). Quem decide é o conteúdo (`isPdfHeader`).
const PDF_TYPES = ["application/pdf", "", "application/octet-stream"];
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-

/** Os 5 primeiros bytes são `%PDF-`. */
export function isPdfHeader(head: Uint8Array): boolean {
  return head.length >= PDF_MAGIC.length && PDF_MAGIC.every((b, i) => head[i] === b);
}

/**
 * Mensagem de erro para o usuário, ou null se o arquivo serve. Para
 * `menu_pdf`, `head` são os primeiros bytes do arquivo; sem eles, recusa.
 */
export function validateUnitAssetFile(
  kind: AssetKind,
  file: { type: string; size: number },
  head?: Uint8Array,
): string | null {
  if (kind === "menu_pdf") {
    if (!PDF_TYPES.includes(file.type)) return "Formato não suportado. Envie um PDF.";
  } else if (!IMAGE_TYPES.includes(file.type)) {
    return "Formato não suportado. Use JPG, PNG, WebP ou AVIF.";
  }
  if (file.size > MAX_BYTES[kind]) {
    return `Arquivo muito grande. Limite: ${MAX_BYTES[kind] / (1024 * 1024)}MB.`;
  }
  if (kind === "menu_pdf" && (!head || !isPdfHeader(head))) {
    return "O arquivo não é um PDF válido.";
  }
  return null;
}

/** Content-Type do upload: o PDF sobe sempre como `application/pdf`. */
export function unitAssetContentType(kind: AssetKind, fileType: string): string {
  return kind === "menu_pdf" ? "application/pdf" : fileType;
}

/**
 * Caminho no bucket: `<unit_id>/<kind>-<ts>.<ext>`. O PDF termina sempre em
 * `.pdf`, porque o CHECK de `menus.pdf_path` recusa outra forma.
 */
export function unitAssetPath(unitId: string, kind: AssetKind, fileName: string, now: number): string {
  const ext = kind === "menu_pdf" ? "pdf" : (fileName.split(".").pop()?.toLowerCase() ?? "jpg");
  return `${unitId}/${kind}-${now}.${ext}`;
}
