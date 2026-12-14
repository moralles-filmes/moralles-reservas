import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useCurrentUnit } from "@/hooks/useCurrentUnit";
import {
  useDeleteMenu,
  useMenu,
  useMenus,
  useUpdateMenu,
} from "@/hooks/useMenus";
import { useUnitAssetUpload } from "@/hooks/useUnitAssetUpload";
import { deleteUnitAssetsByPaths, deleteUnitAssetsByUrls, unitAssetPublicUrl } from "@/lib/storage";
import { agentMenuId, isMenuPdfPath, menuPdfLink, staleMenuAssetPaths } from "@/lib/menu-pdf";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { ArrowLeft, Camera, ExternalLink, FileText, Loader2, Trash2, Upload } from "lucide-react";
import { ShareCard } from "@/components/share/ShareCard";
import { MenuPagesEditor } from "@/components/menus/MenuPagesEditor";
import { ThemeEditor } from "@/components/menus/ThemeEditor";
import {
  DEFAULT_MENU_THEME,
  type MenuTheme,
} from "@/types/reserva";
import { toast } from "sonner";
import { BreadcrumbCardapios } from "./Banners";

type Tab = "compartilhamento" | "galeria" | "personalizacao";

export default function MenuDetail() {
  const { menuId } = useParams<{ menuId: string }>();
  const unit = useCurrentUnit();
  const unitId = unit?.unit_id ?? "";
  const unitSlug = unit?.unit_slug ?? "";
  const navigate = useNavigate();

  const { data: menu, isLoading } = useMenu(menuId);
  const updateMenu = useUpdateMenu(unitId);
  const deleteMenu = useDeleteMenu(unitId);

  const [tab, setTab] = useState<Tab>("galeria");

  if (isLoading || !menu) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  const publicUrl = `${window.location.origin}/m/${menu.slug}`;

  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <BreadcrumbCardapios current={menu.name} />
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="icon" asChild>
              <Link
                to={`/g/${unitSlug}/cardapios/meus-cardapios`}
                aria-label="Voltar"
              >
                <ArrowLeft className="h-4 w-4" />
              </Link>
            </Button>
            <h1 className="text-2xl font-bold">{menu.name}</h1>
            <span
              className={`text-xs px-2 py-0.5 rounded-full ${
                menu.active
                  ? "bg-success/10 text-success"
                  : "bg-muted text-muted-foreground"
              }`}
            >
              {menu.active ? "Ativo" : "Inativo"}
            </span>
          </div>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className="gap-2 text-destructive hover:text-destructive"
              >
                <Trash2 className="h-4 w-4" /> Excluir cardápio
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Excluir cardápio?</AlertDialogTitle>
                <AlertDialogDescription>
                  O link público <code>/m/{menu.slug}</code> deixará de funcionar e
                  todas as páginas serão removidas.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancelar</AlertDialogCancel>
                <AlertDialogAction
                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  onClick={() =>
                    deleteMenu.mutate(menu.id, {
                      onSuccess: () => {
                        toast.success("Cardápio excluído.");
                        navigate(`/g/${unitSlug}/cardapios/meus-cardapios`);
                      },
                    })
                  }
                >
                  Excluir
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </header>

      <Card className="p-0 overflow-hidden">
        <div className="flex border-b">
          <TabButton
            active={tab === "compartilhamento"}
            onClick={() => setTab("compartilhamento")}
          >
            Compartilhamento
          </TabButton>
          <TabButton active={tab === "galeria"} onClick={() => setTab("galeria")}>
            Galeria
          </TabButton>
          <TabButton
            active={tab === "personalizacao"}
            onClick={() => setTab("personalizacao")}
          >
            Personalização
          </TabButton>
        </div>

        <div className="p-6">
          {tab === "compartilhamento" && (
            <ShareTab
              publicUrl={publicUrl}
              menu={menu}
              onSave={async (payload) => {
                try {
                  await updateMenu.mutateAsync({ id: menu.id, ...payload });
                  toast.success("Cardápio atualizado.");
                  return true;
                } catch (err) {
                  toast.error((err as Error).message ?? "Erro ao salvar.");
                  return false;
                }
              }}
              saving={updateMenu.isPending}
              unitId={unitId}
            />
          )}
          {tab === "galeria" && (
            <MenuPagesEditor menuId={menu.id} unitId={unitId} />
          )}
          {tab === "personalizacao" && (
            <PersonalizationTab
              theme={menu.theme}
              onSave={(theme) =>
                updateMenu.mutate(
                  { id: menu.id, theme },
                  {
                    onSuccess: () => toast.success("Cores salvas."),
                    onError: (err: Error) =>
                      toast.error(err.message ?? "Erro ao salvar."),
                  },
                )
              }
              saving={updateMenu.isPending}
            />
          )}
        </div>
      </Card>
    </div>
  );
}

// ─── Tab: Compartilhamento ────────────────────────────────────────────────────

function ShareTab({
  publicUrl,
  menu,
  onSave,
  saving,
  unitId,
}: {
  publicUrl: string;
  menu: {
    id: string;
    name: string;
    slug: string;
    cover_image_url: string | null;
    pdf_path: string | null;
    active: boolean;
  };
  onSave: (payload: {
    name?: string;
    cover_image_url?: string | null;
    pdf_path?: string | null;
    active?: boolean;
  }) => Promise<boolean>;
  saving: boolean;
  unitId: string;
}) {
  const upload = useUnitAssetUpload();
  const pdfUpload = useUnitAssetUpload();
  // A IA usa só o cardápio ativo mais recente; o texto de apoio diz isso.
  const { data: unitMenus } = useMenus(unitId);
  const aiMenuId = unitMenus ? agentMenuId(unitMenus) : undefined;
  const aiMenuName = unitMenus?.find((m) => m.id === aiMenuId)?.name;
  const [name, setName] = useState(menu.name);
  const [coverUrl, setCoverUrl] = useState<string | null>(menu.cover_image_url);
  const [pdfPath, setPdfPath] = useState<string | null>(menu.pdf_path);
  const [active, setActive] = useState(menu.active);
  const fileRef = useRef<HTMLInputElement>(null);
  const pdfRef = useRef<HTMLInputElement>(null);
  // URLs upadas nesta sessão — se o usuário trocou A→B→C antes de salvar,
  // o hook `useUpdateMenu` só conhece A (do DB) e C (a salva). B fica órfã
  // sem este cleanup local. (A capa antiga do DB é apagada dentro do hook.)
  const uploadedRef = useRef<Set<string>>(new Set());
  // Mesmo raciocínio para o PDF, por caminho (o anterior do DB o hook apaga).
  const uploadedPdfRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setName(menu.name);
    setCoverUrl(menu.cover_image_url);
    setPdfPath(menu.pdf_path);
    setActive(menu.active);
  }, [menu]);

  const dirty =
    name.trim() !== menu.name ||
    coverUrl !== menu.cover_image_url ||
    pdfPath !== menu.pdf_path ||
    active !== menu.active;

  const handleUpload = async (file: File) => {
    try {
      const { publicUrl } = await upload.mutateAsync({
        unitId,
        kind: "menu_cover",
        file,
      });
      uploadedRef.current.add(publicUrl);
      setCoverUrl(publicUrl);
    } catch {
      // toast já mostrado pelo hook
    }
  };

  const handlePdfUpload = async (file: File) => {
    try {
      const { path } = await pdfUpload.mutateAsync({
        unitId,
        kind: "menu_pdf",
        file,
      });
      uploadedPdfRef.current.add(path);
      setPdfPath(path);
    } catch {
      // toast já mostrado pelo hook
    }
  };

  const handleSave = async () => {
    const ok = await onSave({
      name: name.trim(),
      cover_image_url: coverUrl,
      ...(pdfPath !== menu.pdf_path ? { pdf_path: pdfPath } : {}),
      active,
    });
    if (!ok) return;

    const stalePdfs = staleMenuAssetPaths({
      saved: pdfPath,
      previous: null,
      uploadedThisSession: uploadedPdfRef.current,
    });
    uploadedPdfRef.current.clear();
    if (stalePdfs.length > 0) {
      await deleteUnitAssetsByPaths(stalePdfs, unitId);
    }

    // Cleanup de capas intermediárias upadas nesta sessão que não bateram
    // com a salva. Best-effort: erro só vai pro console, não invalida save.
    const finalUrl = coverUrl;
    const toRemove: string[] = [];
    for (const url of uploadedRef.current) {
      if (url !== finalUrl) toRemove.push(url);
    }
    uploadedRef.current.clear();
    if (toRemove.length > 0) {
      await deleteUnitAssetsByUrls(toRemove, unitId);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <ShareCard
        url={publicUrl}
        description="Utilize o link abaixo para compartilhar o cardápio."
      />

      <div className="border-t pt-6 space-y-4">
        <h3 className="text-base font-semibold">Detalhes do cardápio</h3>

        <div className="grid grid-cols-1 md:grid-cols-[200px_1fr] gap-4 items-start">
          <div className="space-y-1">
            <Label className="text-xs">Capa</Label>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={upload.isPending}
              className="relative w-full aspect-[2/1] bg-muted rounded-md border-2 border-dashed border-border hover:border-primary/40 transition-colors flex flex-col items-center justify-center text-muted-foreground overflow-hidden disabled:cursor-not-allowed"
            >
              {coverUrl ? (
                <img
                  src={coverUrl}
                  alt="Cover"
                  className="w-full h-full object-cover"
                />
              ) : (
                <>
                  <Camera className="h-6 w-6 mb-1" />
                  <span className="text-[10px]">400 × 200 px</span>
                </>
              )}
              {upload.isPending && (
                <div className="absolute inset-0 bg-background/60 flex items-center justify-center">
                  <Loader2 className="h-5 w-5 animate-spin text-primary" />
                </div>
              )}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/avif"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleUpload(file);
                e.target.value = "";
              }}
            />
          </div>

          <div className="space-y-3">
            <div className="space-y-1">
              <Label className="text-xs">Nome</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </div>

            <div className="flex items-center gap-2">
              <Switch
                id="active-switch"
                checked={active}
                onCheckedChange={setActive}
              />
              <Label htmlFor="active-switch" className="text-sm">
                Cardápio ativo (visível no link público)
              </Label>
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <Label className="text-xs">Cardápio em PDF</Label>
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-border p-3">
            <FileText className="h-5 w-5 text-muted-foreground" aria-hidden />
            <span className="text-sm flex-1 min-w-[8rem]">
              {pdfUpload.isPending
                ? "Enviando PDF…"
                : isMenuPdfPath(pdfPath)
                  ? "PDF enviado"
                  : "Nenhum PDF enviado"}
            </span>
            {isMenuPdfPath(pdfPath) && (
              <Button variant="ghost" size="sm" className="gap-1" asChild>
                <a href={unitAssetPublicUrl(pdfPath)} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="h-4 w-4" /> Abrir
                </a>
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1"
              disabled={pdfUpload.isPending}
              onClick={() => pdfRef.current?.click()}
            >
              {pdfUpload.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Upload className="h-4 w-4" />
              )}
              {isMenuPdfPath(pdfPath) ? "Trocar" : "Enviar PDF"}
            </Button>
            {isMenuPdfPath(pdfPath) && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="gap-1 text-destructive hover:text-destructive"
                disabled={pdfUpload.isPending}
                onClick={() => setPdfPath(null)}
              >
                <Trash2 className="h-4 w-4" /> Remover
              </Button>
            )}
            <input
              ref={pdfRef}
              type="file"
              accept="application/pdf,.pdf"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handlePdfUpload(file);
                e.target.value = "";
              }}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            Até 15 MB.{" "}
            {aiMenuId === undefined
              ? null
              : aiMenuId === menu.id
                ? "A IA envia este PDF quando o cliente pede o cardápio. "
                : aiMenuName
                  ? `A IA usa só o cardápio ativo mais recente (${aiMenuName}), então não envia este PDF. `
                  : "A IA só usa um cardápio ativo; ative este para ela enviar o PDF. "}
            Link fixo:{" "}
            {/* Só o caminho: o painel não sabe o domínio (APP_BASE_URL) que a IA usa. */}
            <a
              href={menuPdfLink("", menu.slug)}
              target="_blank"
              rel="noopener noreferrer"
              className="break-all underline underline-offset-2"
            >
              {menuPdfLink("", menu.slug)}
            </a>
          </p>
        </div>

        <div className="flex justify-end">
          <Button
            onClick={handleSave}
            disabled={!dirty || saving || upload.isPending || pdfUpload.isPending || !name.trim()}
          >
            {saving ? "Salvando…" : "Salvar"}
          </Button>
        </div>
      </div>
    </div>
  );
}

// ─── Tab: Personalização ──────────────────────────────────────────────────────

function PersonalizationTab({
  theme,
  onSave,
  saving,
}: {
  theme: MenuTheme;
  onSave: (theme: MenuTheme) => void;
  saving: boolean;
}) {
  const [draft, setDraft] = useState<MenuTheme>(theme ?? DEFAULT_MENU_THEME);

  useEffect(() => {
    setDraft(theme ?? DEFAULT_MENU_THEME);
  }, [theme]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(theme);

  return (
    <div className="space-y-6">
      <ThemeEditor value={draft} onChange={setDraft} />

      <div className="flex justify-end">
        <Button onClick={() => onSave(draft)} disabled={!dirty || saving}>
          {saving ? "Salvando…" : "Salvar alterações"}
        </Button>
      </div>
    </div>
  );
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`px-5 py-3 text-sm font-medium border-b-2 -mb-px transition-colors ${
        active
          ? "border-primary text-primary"
          : "border-transparent text-muted-foreground hover:text-foreground"
      }`}
    >
      {children}
    </button>
  );
}
