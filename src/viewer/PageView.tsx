import { PWA } from "../config";
import type { ObjectMenuActions } from "../editor/objectActions";
import { FormOverlay } from "../forms/FormOverlay";
import {
  ImportedFormOverlay,
  type FormEditSelection,
} from "../forms/ImportedFormOverlay";
import { useEffect, useMemo, useRef, useState } from "react";
import { TextLayer, type RenderTask } from "pdfjs-dist/legacy/build/pdf.mjs";
import type {
  DocumentModel,
  EditObject,
  ObjectKind,
  PageModel,
  Point,
} from "../state/model";
import { newObject, pageSize } from "../state/model";
import { screenToPage } from "./coordinates";
import { acquirePagePdf } from "./pdf";
import { Overlay } from "../editor/Overlay";
import { documentStore } from "../state/store";
import { addObject, updateObject } from "../commands/document";
import { appearanceTextEngine } from "../editor/textEngine";
import { inspectExistingText } from "../export/client";
import { directTextObject } from "../direct/editor";
import { directReferences, directImageEdits } from "../direct/model";
import { ExistingImageOverlay } from "../direct/ExistingImageOverlay";
import { SearchHighlights } from "./SearchHighlights";
import type { SearchHit } from "./search";
import { layerConfig } from "../layers/model";
import { InlineTextEditor } from "../editor/InlineTextEditor";
import { ImportedMarkupOverlay } from "../annotations/ImportedMarkupOverlay";
import { textCaretAtPoint } from "../editor/inlineText";
const noSearchHits: SearchHit[] = [];
export type Tool = "select" | "editText" | "editImage" | "appearanceText" | ObjectKind;
export function PageView({
  objectMenuActions,
  model,
  page,
  scale,
  thumbnail = false,
  tool = "select",
  selected = null,
  onSelect = () => {},
  onActive = () => {},
  onError,
  formEdit,
  searchHits = noSearchHits,
  currentSearchId,
  active = true,
  keepVisible = false,
  onEditingChange,
}: {
  objectMenuActions?: ObjectMenuActions;
  searchHits?: SearchHit[];
  currentSearchId?: string;
  model: DocumentModel;
  page: PageModel;
  scale: number;
  thumbnail?: boolean;
  tool?: Tool;
  selected?: string | null;
  onSelect?: (id: string | null) => void;
  onActive?: () => void;
  onError?: (s: string) => void;
  formEdit?: FormEditSelection;
  active?: boolean;
  keepVisible?: boolean;
  onEditingChange?: (pageId: string, editing: boolean) => void;
}) {
  const host = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    text = useRef<HTMLDivElement>(null),
    content = useRef<HTMLDivElement>(null);
  const textDivs = useRef<HTMLElement[]>([]);
  const [visible, setVisible] = useState(false),
    [ready, setReady] = useState(false),
    [inspecting, setInspecting] = useState(false);
  const drawing = useRef<{ start: Point; points: Point[] } | null>(null);
  const [draft, setDraft] = useState<{ a: Point; b: Point } | null>(null);
  const [editing, setEditing] = useState<{
    id: string;
    caret?: number;
    selectAll?: boolean;
    createdToken?: number;
  } | null>(null);
  const clickStart = useRef<Point | null>(null);
  const editingObject = page.objects.find(o => o.id === editing?.id);
  useEffect(() => {
    onEditingChange?.(page.id, !!editing);
  }, [editing, page.id, onEditingChange]);
  const source = page.sourceId ? model.sources[page.sourceId] : undefined;
  const directKey = useMemo(() => JSON.stringify({
    text: directReferences(page), images: directImageEdits(page),
  }), [page]);
  const currentImages = useRef(model.images);
  currentImages.current = model.images;
  const currentPage = useRef(page);
  currentPage.current = page;
  const currentActive = useRef(active);
  currentActive.current = active;
  const inspection = useRef<AbortController | null>(null);
  useEffect(() => {
    setInspecting(false);
    return () => inspection.current?.abort();
  }, [tool, model.id, page.id, active]);
  useEffect(() => {
    if (editing && (selected !== editing.id || !editingObject)) setEditing(null);
  }, [selected, editing, editingObject]);
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        setVisible(entries[0].isIntersecting);
      },
      {
        root: PWA ? host.current?.closest(thumbnail ? ".side-scroll" : ".viewer-scroll") : null,
        rootMargin: thumbnail ? "120px" : PWA ? "180px" : "600px",
      },
    );
    if (host.current) observer.observe(host.current);
    return () => observer.disconnect();
  }, [thumbnail]);
  useEffect(() => {
    if (!visible) {
      setReady(false);
      if (canvas.current) {
        canvas.current.width = 0;
        canvas.current.height = 0;
      }
      return;
    }
    let cancelled = false,
      render: RenderTask | undefined,
      layer: TextLayer | undefined;
    let release: (() => void) | undefined;
    const canvasEl = canvas.current,
      textEl = text.current;
    async function draw() {
      setReady(false);
      if (!source) {
        setReady(true);
        return;
      }
      const lease = acquirePagePdf(source!, currentPage.current, currentImages.current);
      release = lease.release;
      const { pdf, index } = await lease.ready;
      if (cancelled) return;
      const p = await pdf.getPage(index + 1);
      if (cancelled || !canvasEl) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const rasterScale = Math.min(
        scale * ratio,
        Math.sqrt((PWA ? 4_000_000 : 12_000_000) / (page.width * page.height)),
      );
      const viewport = p.getViewport({ scale: rasterScale, rotation: 0 });
      const config = await layerConfig(pdf, directReferences(currentPage.current).length || directImageEdits(currentPage.current).length
        ? undefined : source!.layerVisibility);
      if (cancelled) return;
      // Keep the last complete page visible while selection/sidebar changes
      // resize the viewer. Commit the new raster in one task, without a blank frame.
      const buffer = document.createElement("canvas");
      buffer.width = Math.ceil(viewport.width);
      buffer.height = Math.ceil(viewport.height);
      try {
        render = p.render({ canvas: buffer, viewport, annotationMode: 2, optionalContentConfigPromise: Promise.resolve(config) });
        await render.promise;
        if (cancelled) return;
        const context = canvasEl.getContext("2d");
        if (!context) throw Error("ページ表示用キャンバスを取得できません。");
        canvasEl.width = buffer.width;
        canvasEl.height = buffer.height;
        context.drawImage(buffer, 0, 0);
      } finally {
        buffer.width = buffer.height = 0;
      }
      if (cancelled) return;
      if (textEl && !thumbnail) {
        textEl.replaceChildren();
        const viewport = p.getViewport({ scale: 1, rotation: 0 });
        textEl.style.setProperty("--scale-factor", "1");
        textEl.style.setProperty("--total-scale-factor", "1");
        const content = await p.getTextContent();
        if (cancelled) return;
        layer = new TextLayer({
          textContentSource: content,
          container: textEl,
          viewport,
        });
        await layer.render();
        if (cancelled) return;
        textDivs.current = layer.textDivs;
      }
      if (!cancelled) setReady(true);
    }
    void draw().catch((e) => {
      if (!cancelled && e?.name !== "RenderingCancelledException")
        onError?.("ページの描画に失敗しました。");
    });
    return () => {
      cancelled = true;
      render?.cancel();
      // Detached canvases can hold on to their backing stores on mobile Safari.
      if (PWA && canvasEl && !canvasEl.isConnected) {
        canvasEl.width = canvasEl.height = 0;
      }
      layer?.cancel();
      release?.();
      textEl?.replaceChildren();
      textDivs.current = [];
    };
  }, [
    visible,
    source,
    page.sourceIndex,
    page.width,
    page.height,
    scale,
    thumbnail,
    onError,
    directKey,
  ]);
  const crop = page.crop ?? {
    x: 0,
    y: 0,
    width: page.width,
    height: page.height,
  };
  const size = pageSize(page);
  const rotate =
    page.rotation === 90
      ? `translate(${crop.height}px,0) rotate(90deg)`
      : page.rotation === 180
        ? `translate(${crop.width}px,${crop.height}px) rotate(180deg)`
        : page.rotation === 270
          ? `translate(0,${crop.width}px) rotate(270deg)`
          : "none";
  function point(e: React.PointerEvent): Point {
    const el = content.current!;
    const transform = el.getBoundingClientRect();
    const p = screenToPage(
      { x: e.clientX - transform.left, y: e.clientY - transform.top },
      page.width,
      page.height,
      page.rotation,
      scale,
    );
    return {
      x: Math.max(0, Math.min(page.width, p.x)),
      y: Math.max(0, Math.min(page.height, p.y)),
    };
  }

  function down(e: React.PointerEvent) {
    if (e.button !== 0) return;
    clickStart.current = { x: e.clientX, y: e.clientY };
    onActive();
    if (
      thumbnail ||
      tool === "select" ||
      tool === "editText" ||
      tool === "editImage" ||
      tool === "appearanceText" ||
      tool === "image"
    )
      return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = point(e);
    drawing.current = { start: p, points: [p] };
    setDraft({ a: p, b: p });
  }
  function move(e: React.PointerEvent) {
    if (!drawing.current) return;
    const p = point(e);
    drawing.current.points.push(p);
    setDraft({ a: drawing.current.start, b: p });
  }
  function up(e: React.PointerEvent) {
    if (e.button !== 0) return;
    if (!drawing.current) return;
    const d = drawing.current;
    const end = point(e);
    drawing.current = null;
    setDraft(null);
    if (tool === "select" || tool === "editText" || tool === "editImage" || tool === "appearanceText")
      return;
    const o = newObject(
      tool,
      Math.min(d.start.x, end.x),
      Math.min(d.start.y, end.y),
    );
    const w = Math.abs(end.x - d.start.x),
      h = Math.abs(end.y - d.start.y);
    if (w > 5) o.width = w;
    if (h > 5) o.height = h;
    if (tool === "link") o.link = { kind: "page", pageId: page.id };
    if (tool === "ink") {
      const xs = d.points.map((p) => p.x),
        ys = d.points.map((p) => p.y);
      o.x = Math.min(...xs);
      o.y = Math.min(...ys);
      o.width = Math.max(8, Math.max(...xs) - o.x);
      o.height = Math.max(8, Math.max(...ys) - o.y);
      o.points = d.points.map((p) => ({ x: p.x - o.x, y: p.y - o.y }));
    }
    documentStore.execute(addObject(page.id, o));
    onSelect(o.id);
    if (tool === "text") setEditing({ id: o.id, selectAll: true, createdToken: documentStore.history?.current.token });
  }
  async function existing(e: React.MouseEvent) {
    if (thumbnail || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey ||
      (tool !== "select" && tool !== "editText" && tool !== "appearanceText") || !source) return;
    const target = (e.target as HTMLElement).closest<HTMLElement>(".textLayer span:not(.markedContent)");
    if (!target || !target.textContent?.trim()) return;
    if (clickStart.current && Math.hypot(e.clientX - clickStart.current.x, e.clientY - clickStart.current.y) > 4) return;
    e.preventDefault();
    window.getSelection()?.removeAllRanges();
    const click = { x: e.clientX, y: e.clientY };
    const textValue = target.textContent ?? "";
    const rect = target.getBoundingClientRect();
    const points = [
      [rect.left, rect.top],
      [rect.right, rect.top],
      [rect.left, rect.bottom],
      [rect.right, rect.bottom],
    ].map(([clientX, clientY]) =>
      point({ clientX, clientY } as React.PointerEvent),
    );
    const xs = points.map((p) => p.x),
      ys = points.map((p) => p.y);
    const box = {
      x: Math.min(...xs),
      y: Math.min(...ys),
      width: Math.max(...xs) - Math.min(...xs),
      height: Math.max(...ys) - Math.min(...ys),
    };
    let request: AbortController | undefined;
    try {
      let o;
      if (tool !== "appearanceText") {
        inspection.current?.abort();
        const controller = new AbortController();
        request = controller;
        inspection.current = controller;
        setInspecting(true);
        const result = await inspectExistingText(
          source.bytes,
          page.sourceIndex,
          controller.signal,
        );
        if (
          controller.signal.aborted ||
          !currentActive.current ||
          documentStore.document?.id !== model.id ||
          !documentStore.document.pages.some((p) => p.id === page.id)
        )
          return;
        const current = documentStore.document.pages.find(
          (p) => p.id === page.id,
        )!;
        o = directTextObject(result, current, textValue, box);
      } else
        o = appearanceTextEngine.replace(
          textValue,
          box,
          Math.max(8, box.height * 0.85),
        );
      const caret = textCaretAtPoint(target, textValue, click, page.rotation + o.rotation, o.writingMode === "vertical");
      documentStore.execute(addObject(page.id, o));
      onSelect(o.id);
      window.getSelection()?.removeAllRanges();
      setEditing({ id: o.id, caret, createdToken: documentStore.history?.current.token });
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError"))
        onError?.(
          `${e instanceof Error ? e.message : "文字を解析できません。"} 見た目だけの置換には「見た目の置換」を選んでください。`,
        );
    } finally {
      if (
        request &&
        inspection.current === request &&
        !request.signal.aborted
      ) {
        inspection.current = null;
        setInspecting(false);
      }
    }
  }
  function editText(o: EditObject, caret?: number) {
    inspection.current?.abort();
    setInspecting(false);
    onActive();
    onSelect(o.id);
    setEditing({ id: o.id, caret });
  }
  return (
    <div
      ref={host}
      className={`page-view ${thumbnail ? "mini" : ""}`}
      style={{ width: size.width * scale, height: size.height * scale }}
      data-page-id={page.id}
      data-rendered={visible && ready ? "true" : "false"}
    >
      {inspecting && !thumbnail && (
        <div className="page-loading" role="status">
          文字描画命令を解析中…
        </div>
      )}
      {visible || !!editing || keepVisible ? (
        <div
          style={{
            transform: `scale(${scale})`,
            transformOrigin: "top left",
            width: size.width,
            height: size.height,
          }}
        >
          <div
            style={{
              width: crop.width,
              height: crop.height,
              transform: rotate,
              transformOrigin: "top left",
              overflow: "hidden",
              position: "relative",
            }}
          >
            <div
              ref={content}
              className={`page-content tool-${tool}`}
              style={{
                width: page.width,
                height: page.height,
                marginLeft: -crop.x,
                marginTop: -crop.y,
              }}
              onPointerDown={down}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={() => {
                drawing.current = null;
                setDraft(null);
              }}
              onDoubleClick={(e) => {
                void existing(e);
              }}
            >
              <FormOverlay
                fields={(model.formFields ?? []).filter(
                  (f) => f.pageId === page.id,
                )}
                thumbnail={!!thumbnail}
              />
              <ImportedFormOverlay
                model={model}
                page={page}
                enabled={visible}
                thumbnail={thumbnail}
                edit={formEdit}
              />
              <canvas
                ref={canvas}
                style={{ width: page.width, height: page.height }}
              />
              {!thumbnail && (
                <div
                  ref={text}
                  className="textLayer"
                  style={{
                    width: page.width,
                    height: page.height,
                    pointerEvents:
                      tool === "select" ||
                      tool === "editText" ||
                      tool === "appearanceText"
                        ? "auto"
                        : "none",
                  }}
                />
              )}
              {!thumbnail && visible && tool === "editImage" &&
                <ExistingImageOverlay model={model} page={page} onSelect={onSelect} onError={onError} />}
              <ImportedMarkupOverlay page={page} />
              <Overlay
                objectMenuActions={objectMenuActions}
                model={model}
                page={page}
                selected={selected}
                onSelect={(id) => {
                  inspection.current?.abort();
                  setInspecting(false);
                  onActive();
                  onSelect(id);
                }}
                interactive={!thumbnail && tool === "select"}
                textInteractive={!thumbnail && ["select", "text", "editText", "appearanceText"].includes(tool)}
                editingId={editing?.id}
                onEditText={editText}
                contextEnabled={!thumbnail}
              />
              {!thumbnail && <SearchHighlights page={page} fonts={model.fonts} hits={searchHits}
                currentId={currentSearchId} ready={ready} textDivs={textDivs} />}
              {draft && (
                <svg
                  className="draft-layer"
                  width={page.width}
                  height={page.height}
                >
                  <rect
                    x={Math.min(draft.a.x, draft.b.x)}
                    y={Math.min(draft.a.y, draft.b.y)}
                    width={Math.abs(draft.b.x - draft.a.x)}
                    height={Math.abs(draft.b.y - draft.a.y)}
                    fill="#18a99920"
                    stroke="#18a999"
                    strokeWidth={1}
                  />
                </svg>
              )}
              {!thumbnail && editing && editingObject && <InlineTextEditor
                key={editing.id}
                object={editingObject}
                asset={editingObject.fontId ? model.fonts?.[editingObject.fontId] : undefined}
                scale={scale}
                caret={editing.caret}
                selectAll={editing.selectAll}
                onCommit={patch => {
                  const live = documentStore.document;
                  if (Object.keys(patch).length && live?.id === model.id &&
                    live.pages.find(p => p.id === page.id)?.objects.find(o => o.id === editing.id) === editingObject)
                    documentStore.execute(updateObject(page.id, editing.id, patch));
                  setEditing(null);
                }}
                onCancel={() => {
                  if (documentStore.document?.id === model.id && editing.createdToken !== undefined && documentStore.history?.current.token === editing.createdToken) {
                    documentStore.undo();
                    onSelect(null);
                  }
                  setEditing(null);
                }}
              />}
            </div>
          </div>
        </div>
      ) : (
        <span className="page-placeholder">
          {thumbnail ? "" : "ページを準備"}
        </span>
      )}
    </div>
  );
}
