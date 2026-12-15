// Leitura pública do cardápio pela RPC `get_menu_public` (anon), compartilhada
// entre o portal /m/<slug> e o redirect /m/<slug>/pdf.
import { supabase } from "@/lib/supabase";
import type { MenuTheme } from "@/types/reserva";

export interface MenuPublicResponse {
  menu: {
    id: string;
    slug: string;
    name: string;
    cover_image_url: string | null;
    theme: MenuTheme;
    pdf_path?: string | null;
  };
  unit: {
    id: string;
    name: string;
    slug: string;
    logo_url: string | null;
  };
  pages: Array<{ id: string; image_url: string; sort_order: number }>;
  banners: {
    home: Array<{ id: string; image_url: string; link_url: string | null }>;
    content: Array<{ id: string; image_url: string; link_url: string | null }>;
  };
}

export async function fetchMenuPublic(slug: string): Promise<MenuPublicResponse | null> {
  const { data, error } = await supabase.rpc("get_menu_public", { p_slug: slug });
  if (error) throw error;
  return data as MenuPublicResponse | null;
}
