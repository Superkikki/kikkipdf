import { useEffect, useState } from "react";
import { CloudOff, Download, CheckCircle2, Share } from "lucide-react";

async function prepareOffline() {
  const registration = await navigator.serviceWorker.register(
    import.meta.env.BASE_URL + "sw.js", { updateViaCache: "none" },
  );
  if (registration.active) return;
  const worker = registration.installing ?? registration.waiting;
  if (!worker) throw Error("Installation failed");
  await new Promise<void>((resolve, reject) => {
    function check() {
      if (worker!.state === "activated") resolve();
      else if (worker!.state === "redundant") reject();
      else return;
      worker!.removeEventListener("statechange", check);
    }
    worker.addEventListener("statechange", check);
    check();
  });
}

export function PwaStatus() {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<"preparing" | "ready" | "failed">("preparing");
  const standalone = window.matchMedia("(display-mode: standalone)").matches;
  useEffect(() => {
    let live = true;
    setState("preparing");
    void prepareOffline().then(
      () => { if (live) setState("ready"); },
      () => { if (live) setState("failed"); },
    );
    return () => { live = false; };
  }, [attempt]);

  return <aside className="pwa-status">
    <div role="status">
      {state === "ready" ? <><CheckCircle2 />オフラインで利用できます</> :
        state === "preparing" ? <><Download />オフライン利用の準備中…</> :
          <><CloudOff />オフラインの準備ができませんでした</>}
    </div>
    {state === "failed" && <>
      <p>HTTPS接続、通信状況、端末の空き容量を確認してください。</p>
      <button type="button" onClick={() => setAttempt(n => n + 1)}>再試行</button>
    </>}
    {!standalone && <>
      <h2><Share size={17} />iPhoneでアプリとして使う</h2>
      <p>Safariの共有メニューで「ホーム画面に追加」を選びます。追加後はホーム画面から起動し、オンラインのまま準備完了までお待ちください。</p>
    </>}
    <p>PDFは端末上で処理します。保存時はコピーをダウンロードします。元のファイルは変更されません。</p>
  </aside>;
}
