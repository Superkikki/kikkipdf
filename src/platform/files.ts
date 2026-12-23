import { invoke, isTauri } from "@tauri-apps/api/core";
export { isTauri };
export interface LocalFile {
  name: string;
  path?: string;
  bytes: Uint8Array;
}
export async function pickFiles(
  kind: "pdf" | "batchPdf" | "office" | "image" | "project" | "attachment" | "font" | "xfdf" | "csv" | "json" = "pdf",
  multiple = false,
): Promise<LocalFile[]> {
  if (isTauri()) {
    const paths = await invoke<string[]>("select_files", { kind, multiple });
    if (kind === "batchPdf") {
      if (paths.length > 50) throw Error("一括処理は50ファイルまでです。");
      const files: LocalFile[] = []; let total = 0;
      for (const path of paths) {
        const file = await readPath(path, { maxBytes: 32 * 1024 * 1024 });
        total += file.bytes.length;
        if (total > 256 * 1024 * 1024) throw Error("入力の合計は256MBまでです。");
        files.push(file);
      }
      return files;
    }
    return Promise.all(
      paths.map((path) =>
        readPath(
          path,
          (kind === "font" || kind === "office") ? { maxBytes: 32 * 1024 * 1024 }
            : (kind === "xfdf" || kind === "csv" || kind === "json") ? { maxBytes: 8 * 1024 * 1024 } : undefined,
        ),
      ),
    );
  }
  const accept = {
    office: ".docx,.xlsx,.pptx", batchPdf: ".pdf", pdf: PDF_ACCEPT,
    project: ".kpdf", json: ".json", csv: ".csv", xfdf: ".xfdf",
    font: ".ttf,.otf", attachment: "", image: ".png,.jpg,.jpeg",
  }[kind];
  const selected = await chooseBrowserFiles(accept, multiple);
  if (kind === "batchPdf" && (selected.length > 50 ||
      selected.some(f => f.size > 32 * 1024 * 1024) ||
      selected.reduce((sum, f) => sum + f.size, 0) > 256 * 1024 * 1024)) {
    throw Error("一括処理は50件、1件32MB、合計256MBまでです。");
  }
  return Promise.all(selected.map(async f => {
    if ((kind === "font" || kind === "office") && f.size > 32 * 1024 * 1024)
      throw Error("フォントは1件32MBまでです。");
    if (["xfdf", "csv", "json"].includes(kind) && f.size > 8 * 1024 * 1024)
      throw Error("読み込みファイルは1件8MBまでです。");
    return readBrowserFile(f);
  }));
}

export const PDF_ACCEPT = "application/pdf,.pdf,.kpdf";
let cancelPicker: (() => void) | undefined;

// Keep the input attached while the system picker is open. Some mobile
// browsers omit the cancel event, so retire a stale picker on the next tap.
export function chooseBrowserFiles(accept: string, multiple = false): Promise<File[]> {
  cancelPicker?.();
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = multiple;
    input.accept = accept;
    input.hidden = true;
    document.body.append(input);
    function cleanup() {
      input.onchange = input.oncancel = null;
      input.remove();
      cancelPicker = undefined;
    }
    function finish(files: File[]) {
      cleanup();
      resolve(files);
    }
    input.onchange = () => finish(Array.from(input.files ?? []));
    input.oncancel = cancelPicker = () => finish([]);
    try {
      input.click();
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

export async function readBrowserFile(file: File): Promise<LocalFile> {
  try {
    return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
  } catch {
    throw Error("ファイルを読み取れません。端末にダウンロードしてからもう一度選択してください。");
  }
}
export async function readPath(
  path: string,
  options?: { maxBytes: number },
): Promise<LocalFile> {
  const bytes = await invoke<ArrayBuffer>("read_document", {
    path,
    maxBytes: options?.maxBytes,
  });
  return {
    path,
    name: path.split(/[\\/]/).pop() ?? "document.pdf",
    bytes: new Uint8Array(bytes),
  };
}
export async function saveBytes(
  bytes: Uint8Array,
  name: string,
  path?: string,
): Promise<{ name: string; path?: string } | null> {
  if (isTauri()) {
    const save = async (target?: string, accessDenied = false) => {
      const token = await invoke<string | null>("prepare_save", {
        name, path: target ?? null, accessDenied,
      });
      if (!token) return null;
      const result = await invoke<string>("save_document", bytes, {
        headers: { "x-kikki-token": token },
      });
      return result ? { name: result.split(/[\\/]/).pop() ?? name, path: result } : null;
    };
    const accessError = (error: unknown) => String(error).startsWith("SAVE_ACCESS_DENIED:");
    try {
      try { return await save(path); }
      catch (error) {
        // Keep the exported bytes and let the user save a copy if the original
        // is read-only, locked, or in a folder that does not permit replacement.
        if (!path || !accessError(error)) throw error;
        return await save(undefined, true);
      }
    } catch (error) {
      if (accessError(error)) throw Error(String(error).slice("SAVE_ACCESS_DENIED:".length));
      throw error;
    }
  }
  const type = /\.pdf$/i.test(name) ? "application/pdf" : "application/octet-stream";
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return { name };
}
export async function recentPaths(): Promise<string[]> {
  return isTauri() ? invoke("recent_documents") : [];
}
