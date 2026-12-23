import { PWA } from "../config";
import type { PanelRequest } from "./operations";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Files,
  Bookmark,
  MessageSquare,
  Search,
  GripVertical,
  X,
  Paperclip,
  ScanText,
  Layers,
  MoreHorizontal,
} from "lucide-react";
import type { BookmarkDestination, DocumentModel } from "../state/model";
import { pageSize } from "../state/model";
import { documentStore } from "../state/store";
import { usePageReorder } from "../pages/usePageReorder";
import { reorderPage } from "../commands/document";
import { PageView } from "../viewer/PageView";
import { SearchPanel } from "../viewer/SearchPanel";
import type { DocumentSearch } from "../viewer/useDocumentSearch";
import { pageLabel } from "../pages/labels";
import { CommentsPanel } from "../annotations/CommentsPanel";
import { BookmarkPanel } from "../pages/BookmarkPanel";
import { AttachmentPanel } from "../attachments/AttachmentPanel";
import { ReviewPanel } from "../ocr/ReviewPanel";
import { LayerPanel } from "../layers/LayerPanel";
import { PageContextMenu, type PageAction, type PageMenuAnchor } from "../pages/PageContextMenu";
export function Sidebar({
  model,
  active,
  jump,
  jumpBookmark,
  selected,
  selectObject,
  hidden = false,
  onClose,
  panelRequest,
  search,
  pageAction,
}: {
  pageAction: (action: PageAction, pageId: string) => void;
  search: DocumentSearch;
  panelRequest: PanelRequest;
  hidden?: boolean;
  onClose?: () => void;
  model: DocumentModel;
  active: string;
  jump: (id: string) => void;
  jumpBookmark: (id: string, destination?: BookmarkDestination) => void;
  selected: string | null;
  selectObject: (pageId: string, id: string) => void;
}) {
  const [tab, setTab] = useState("pages");
  const [pageMenu, setPageMenu] = useState<PageMenuAnchor | null>(null);
  const closePageMenu = useCallback(() => setPageMenu(null), []);
  const reorder = usePageReorder(jump);
  const scroll = useRef<HTMLDivElement>(null);
  const lastPanelRequest = useRef(panelRequest);
  useEffect(() => {
    if (panelRequest !== lastPanelRequest.current) {
      lastPanelRequest.current = panelRequest;
      closePageMenu();
      setTab(panelRequest.tab);
    }
  }, [panelRequest, closePageMenu]);
  useEffect(() => {
    if (hidden || tab !== "pages") return;
    const el = scroll.current;
    const selected = el?.querySelector<HTMLElement>(".thumbnail.selected");
    if (!el || !selected) return;
    const viewport = el.getBoundingClientRect();
    const bounds = selected.getBoundingClientRect();
    if (bounds.top < viewport.top) el.scrollTop += bounds.top - viewport.top - 8;
    else if (bounds.bottom > viewport.bottom) el.scrollTop += bounds.bottom - viewport.bottom + 8;
  }, [active, tab, hidden, model.pages]);
  return (
    <aside
      className="sidebar"
      id="document-sidebar"
      aria-label="文書のサイドバー"
      hidden={hidden}
    >
      <div className="side-tabs">
        {[
          { id: "pages", label: "ページ", icon: Files },
          { id: "bookmarks", label: "しおり", icon: Bookmark },
          { id: "comments", label: "コメント", icon: MessageSquare },
          { id: "search", label: "検索", icon: Search },
          { id: "attachments", label: "添付ファイル", short: "添付", icon: Paperclip },
          { id: "ocr", label: "OCR校正", short: "OCR", icon: ScanText },
          { id: "layers", label: "レイヤー", icon: Layers },
        ].map((t) => (
          <button
            title={t.label}
            aria-pressed={tab === t.id}
            aria-label={t.label}
            className={tab === t.id ? "active" : ""}
            key={t.id}
            onClick={() => { closePageMenu(); setTab(t.id); }}
          >
            <t.icon size={19} />
            <span>{t.short ?? t.label}</span>
          </button>
        ))}
      </div>
      <div className="side-heading">
        <strong>
          {tab === "pages"
            ? "ページ一覧"
            : tab === "bookmarks"
              ? "しおり"
              : tab === "comments"
                ? "コメント"
                : tab === "attachments"
                  ? "添付ファイル"
                  : tab === "layers"
                    ? "レイヤー"
                  : tab === "ocr"
                    ? "OCR校正"
                    : "文書内を検索"}
        </strong>
        <span>{model.pages.length} ページ</span>
        <button
          className="panel-close"
          title="サイドバーを閉じる"
          onClick={onClose}
        >
          <X size={15} />
        </button>
      </div>
      <div className="side-scroll" ref={scroll}>
        {tab === "pages" && !(PWA && hidden) &&
          model.pages.map((p, i) => (
            <div className="thumbnail-item" key={p.id}>
            <div
              className={`thumbnail ${active === p.id ? "selected" : ""} ${reorder.source === p.id ? "dragging" : ""} ${reorder.drop?.id === p.id ? `drop-${reorder.drop.edge}` : ""}`}
              data-page-id={p.id}
              role="button"
              tabIndex={0}
              aria-label={p.label !== undefined && p.label !== String(i + 1)
                ? `ページ ${pageLabel(p, i) || "（空）"}（${i + 1} / ${model.pages.length}）` : `ページ ${i + 1}`}
              aria-current={active === p.id ? "page" : undefined}
              onKeyDown={(e) => {
                if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
                  e.preventDefault(); e.stopPropagation();
                  const bounds = e.currentTarget.getBoundingClientRect();
                  setPageMenu({ pageId: p.id, anchor: e.currentTarget, x: bounds.right, y: bounds.top });
                  return;
                }
                if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
                  e.preventDefault();
                  e.stopPropagation();
                  const target = model.pages[i + (e.key === "ArrowUp" ? -1 : 1)];
                  if (target) {
                    documentStore.execute(reorderPage(p.id, target.id));
                    jump(p.id);
                  }
                  return;
                }
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  jump(p.id);
                }
              }}
              onPointerDown={(e) => reorder.onPointerDown(e, p.id)}
              onPointerMove={reorder.onPointerMove}
              onPointerUp={reorder.onPointerUp}
              onPointerCancel={reorder.cancel}
              onLostPointerCapture={reorder.cancel}
              onClick={() => reorder.click(p.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                reorder.cancel();
                setPageMenu({ pageId: p.id, anchor: e.currentTarget, x: e.clientX, y: e.clientY });
              }}
            >
              <div className="thumb-paper">
                <PageView
                  model={model}
                  page={p}
                  scale={132 / pageSize(p).width}
                  thumbnail
                />
              </div>
              <span>
                <GripVertical className="page-drag-handle" size={16} aria-label="ページをドラッグして並べ替え" />
                <span className="thumbnail-page-label" title={pageLabel(p, i)}>{pageLabel(p, i) || "（空）"}</span>
                {p.label !== undefined && p.label !== String(i + 1) && <small>（{i + 1} / {model.pages.length}）</small>}
              </span>
            </div>
            <button className="thumbnail-actions" aria-label={`ページ ${i + 1} の操作`}
              title="ページの操作" aria-haspopup="menu" aria-expanded={pageMenu?.pageId === p.id}
              onClick={(e) => {
                if (pageMenu?.pageId === p.id) { closePageMenu(); return; }
                const bounds = e.currentTarget.getBoundingClientRect();
                setPageMenu({ pageId: p.id, anchor: e.currentTarget, x: bounds.right, y: bounds.bottom });
              }}><MoreHorizontal size={17} /></button>
            </div>
          ))}
        {tab === "bookmarks" && (
          <BookmarkPanel key={model.id} model={model} active={active} jump={jumpBookmark} />
        )}
        {tab === "comments" && <CommentsPanel model={model} jump={jump} />}
        {tab === "layers" && <LayerPanel model={model} />}
        {tab === "search" && (
          <SearchPanel search={search} focusRequest={panelRequest.serial} />
        )}
        {tab === "attachments" && <AttachmentPanel model={model} />}
        {tab === "ocr" && (
          <ReviewPanel
            model={model}
            active={active}
            selected={selected}
            select={selectObject}
          />
        )}
      </div>
      <div className="side-footer">
        {tab === "pages"
          ? "ドラッグで並べ替え · Alt＋↑／↓でも移動"
          : "すべてローカルで処理"}
      </div>
      {pageMenu && !hidden && tab === "pages" && model.pages.some((p) => p.id === pageMenu.pageId) &&
        <PageContextMenu target={pageMenu} run={pageAction} close={closePageMenu} />}
    </aside>
  );
}
