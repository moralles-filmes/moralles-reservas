import { useEffect } from "react";
import { useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { fetchMenuPublic } from "@/features/cardapio/api";
import { probePublicFile, resolveMenuPdfRedirect } from "@/lib/menu-pdf";
import { unitAssetPublicUrl } from "@/lib/storage";

/**
 * /m/<slug>/pdf — link fixo que a IA envia. Abre o PDF atual do cardápio;
 * sem PDF, arquivo apagado, cardápio inativo ou loja não pública, cai em /m/<slug>, que já
 * mostra "Cardápio não encontrado" quando for o caso.
 */
export default function MenuPdfRedirect() {
  const { slug = "" } = useParams<{ slug: string }>();
  const { data, isSuccess, isError } = useQuery({
    queryKey: ["menu-public", slug],
    queryFn: () => fetchMenuPublic(slug),
    enabled: !!slug,
    retry: 1,
  });

  useEffect(() => {
    if (!isSuccess && !isError) return;
    let cancelled = false;
    void resolveMenuPdfRedirect({
      slug,
      pdfPath: isSuccess ? data?.menu?.pdf_path : null,
      publicUrlOf: unitAssetPublicUrl,
      probe: (url) => probePublicFile(url),
    }).then((target) => {
      if (!cancelled) window.location.replace(target);
    });
    return () => {
      cancelled = true;
    };
  }, [isSuccess, isError, data, slug]);

  return (
    <div className="min-h-screen ambient bg-background text-foreground flex items-center justify-center p-6">
      <div className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
        <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
        Abrindo o cardápio…
      </div>
    </div>
  );
}
