import { useMutation } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { toast } from "sonner";
import { type AssetKind, unitAssetContentType, unitAssetPath, validateUnitAssetFile } from "@/lib/unit-asset-rules";

export type { AssetKind } from "@/lib/unit-asset-rules";

export interface UploadAssetInput {
  unitId: string;
  kind: AssetKind;
  file: File;
}

export interface UploadAssetResult {
  publicUrl: string;
  path: string;
}

export function useUnitAssetUpload() {
  return useMutation<UploadAssetResult, Error, UploadAssetInput>({
    mutationFn: async ({ unitId, kind, file }) => {
      // PDF: confere os primeiros bytes, não o tipo informado pelo aparelho.
      const head = kind === "menu_pdf"
        ? new Uint8Array(await file.slice(0, 5).arrayBuffer())
        : undefined;
      const invalid = validateUnitAssetFile(kind, file, head);
      if (invalid) throw new Error(invalid);

      const path = unitAssetPath(unitId, kind, file.name, Date.now());

      const { error: uploadErr } = await supabase.storage
        .from("unit-assets")
        .upload(path, file, {
          cacheControl: "3600",
          upsert: false,
          contentType: unitAssetContentType(kind, file.type),
        });
      if (uploadErr) throw uploadErr;

      const { data } = supabase.storage.from("unit-assets").getPublicUrl(path);
      return { publicUrl: data.publicUrl, path };
    },
    onError: (err) => {
      toast.error(err.message || "Erro ao enviar arquivo.");
    },
  });
}
