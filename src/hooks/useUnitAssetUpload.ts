import { useMutation } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { toast } from "sonner";
import { type AssetKind, unitAssetPath, validateUnitAssetFile } from "@/lib/unit-asset-rules";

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
      const invalid = validateUnitAssetFile(kind, file);
      if (invalid) throw new Error(invalid);

      const path = unitAssetPath(unitId, kind, file.name, Date.now());

      const { error: uploadErr } = await supabase.storage
        .from("unit-assets")
        .upload(path, file, {
          cacheControl: "3600",
          upsert: false,
          contentType: file.type,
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
