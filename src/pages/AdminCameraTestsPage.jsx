import { useCallback, useEffect, useRef, useState } from "react";
import { FiArrowLeft, FiCamera, FiRefreshCw } from "react-icons/fi";
import { adminFetch, useAdminAccess } from "../utils/adminAccess";
import "./AdminCameraTestsPage.css";
import CameraControlPanel from "./CameraControlPanel";

function receivedTime(value) {
  if (!value) return "尚未收到照片";
  return new Date(value).toLocaleString("zh-TW", { hour12: false });
}

function CameraCard({ device, apiBase, onSaved, onControl }) {
  const [selectedId, setSelectedId] = useState(null);
  const [loadedImageId, setLoadedImageId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  // During adjustment always show the preview tied to the last completed action.
  const previewId = device.control?.mode === 'control' ? device.control.history?.find(op => op.imageObject)?.imageObject : null;
  const image = device.images.find(item => item.id === (previewId || selectedId)) || device.images[0];

  async function saveInterval(event) {
    const captureIntervalSec = Number(event.target.value);
    setSaving(true);
    setMessage("");
    try {
      const response = await adminFetch(`${apiBase}/api/admin/camera-tests/${encodeURIComponent(device.deviceId)}/config`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ captureIntervalSec }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "設定儲存失敗");
      onSaved(device.deviceId, data.captureIntervalSec);
      setMessage("設定已儲存，裝置下次讀取設定後生效。");
    } catch (error) { setMessage(error.message || "設定儲存失敗"); }
    finally { setSaving(false); }
  }

  return <article className="camera-test-card">
    <header><div><span className="camera-test-eyebrow">ESP32 CAMERA</span><h2>{device.deviceId}</h2></div><span className="camera-test-badge">測試機</span></header>
    <div className="camera-test-photo">
      {image?.imageUrl ? <a href={image.imageUrl} target="_blank" rel="noreferrer"><img key={image.id} src={image.imageUrl} alt={`${device.deviceId} 測試照片`} onLoad={() => setLoadedImageId(image.id)} onError={() => setLoadedImageId(null)} /></a> : <div className="camera-test-placeholder"><FiCamera size={32} /><p>{image ? "照片暫時無法載入，請重新整理。" : "等待第一張照片"}</p></div>}
    </div>
    <div className="camera-test-image-caption"><span>照片接收時間 · {receivedTime(image?.receivedAt)}</span>{image && <span>{image.width} × {image.height} · {Math.round(image.size / 1024)} KB</span>}</div>
    {device.images.length > 1 && <div className="camera-test-history" aria-label="近期照片">{device.images.map((item, index) => <button key={item.id} type="button" aria-pressed={image?.id === item.id} title={`接收時間：${receivedTime(item.receivedAt)}`} aria-label={`${index === 0 ? "最新照片" : `第 ${index + 1} 張照片`}，${receivedTime(item.receivedAt)}`} disabled={device.control?.mode === 'control'} onClick={() => setSelectedId(item.id)}>
      {item.thumbnailUrl ? <img src={item.thumbnailUrl} alt="" loading="lazy" /> : <FiCamera />}<span>{index === 0 ? "最新" : `−${index}`}</span>
    </button>)}</div>}
    <dl className="camera-test-stats"><div><dt>最後接收</dt><dd>{receivedTime(device.lastUploadAt)}</dd></div><div><dt>累計收圖</dt><dd>{device.uploadCountTotal.toLocaleString()} 張</dd></div></dl>
    <div className="camera-test-settings">
      <label>拍攝間隔<select value={device.captureIntervalSec} disabled={saving} onChange={saveInterval} aria-label={`${device.deviceId} 拍攝間隔`}>{[10, 30, 60, 120].map(seconds => <option key={seconds} value={seconds}>{seconds} 秒</option>)}</select></label>
      <p>實際間隔受 4G 傳輸時間影響。裝置讀取設定失敗時，會沿用上次設定繼續拍照。</p>
      {message && <p role="status" className="camera-test-save-message">{message}</p>}
      <div className="camera-test-capabilities"><span>定時拍照</span><span>VGA / JPEG 20</span><span>{device.control?.supported ? "雲台控制版" : "定時拍照版"}</span></div>
    </div>
    <CameraControlPanel device={device} apiBase={apiBase} onChange={onControl} previewReady={Boolean(previewId && loadedImageId === previewId)} />
  </article>;
}

export default function AdminCameraTestsPage({ apiBase = "" }) {
  const { canManage } = useAdminAccess();
  const [rows, setRows] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [updatedAt, setUpdatedAt] = useState(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const currentRequest = useRef(null);
  const load = useCallback(async () => {
    if (!canManage || currentRequest.current) return;
    const controller = new AbortController();
    currentRequest.current = controller;
    setBusy(true);
    try {
      const response = await adminFetch(`${apiBase}/api/admin/camera-tests`, { signal: controller.signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "無法讀取攝影機資料");
      setRows(data.rows || []);
      setLoaded(true);
      setUpdatedAt(data.generatedAt);
      setError("");
    } catch (failure) {
      if (failure.name !== "AbortError") setError("讀取攝影機資料失敗，請確認後端已部署並重新整理。");
    } finally {
      if (currentRequest.current === controller) { currentRequest.current = null; setBusy(false); }
    }
  }, [apiBase, canManage]);

  useEffect(() => {
    void load();
    const onVisible = () => { if (!document.hidden && autoRefresh) void load(); };
    const timer = autoRefresh ? setInterval(onVisible, 15000) : null;
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      currentRequest.current?.abort();
      currentRequest.current = null;
    };
  }, [load, autoRefresh]);

  function updateInterval(deviceId, captureIntervalSec) {
    // Prevent a pre-save poll response from replacing the just-saved setting.
    currentRequest.current?.abort();
    currentRequest.current = null;
    setBusy(false);
    setRows(previous => previous.map(row => row.deviceId === deviceId ? { ...row, captureIntervalSec } : row));
  }

  function updateControl(deviceId, control) {
    currentRequest.current?.abort();
    currentRequest.current = null;
    setBusy(false);
    setRows(previous => previous.map(row => row.deviceId === deviceId ? { ...row, control } : row));
  }

  return <main className="camera-tests-page">
    <div className="camera-tests-shell">
      <a className="camera-tests-back" href="?admin=1"><FiArrowLeft />後台管理中心</a>
      <header className="camera-tests-header"><div><span className="camera-test-eyebrow">HARDWARE LAB</span><h1>Arduino 裝置管理</h1><p>自製攝影機的拍攝設定與測試照片。</p></div><span className="camera-tests-environment">測試環境 · {rows.length} 台</span></header>
      <div className="camera-tests-notice">測試照片獨立保存，不會混入已部署手機，也不會更新正式停車場車位。雲台控制需搭配新版韌體，且每次移動後等待新照片確認。</div>
      <div className="camera-tests-toolbar"><span>{updatedAt ? `頁面更新：${receivedTime(updatedAt)}` : "尚未更新"}</span><div><label><input type="checkbox" checked={autoRefresh} onChange={event => setAutoRefresh(event.target.checked)} />每 15 秒更新</label><button type="button" disabled={busy} onClick={load}><FiRefreshCw />{busy ? "讀取中…" : "重新整理"}</button></div></div>
      {error && <div className="camera-tests-error" role="alert">{error}</div>}
      {!loaded && busy && <div className="camera-tests-empty" role="status">正在讀取測試機…</div>}
      {loaded && !rows.length && <div className="camera-tests-empty"><FiCamera size={38} /><h2>等待測試機上傳</h2><p>測試韌體成功上傳第一張照片後，裝置就會出現在這裡。</p></div>}
      <div className="camera-tests-grid">{rows.map(device => <CameraCard key={device.deviceId} device={device} apiBase={apiBase} onSaved={updateInterval} onControl={updateControl} />)}</div>
      <p className="camera-tests-footnote">顯示最近 6 張照片，每台保留最近 120 張。時間以伺服器收到照片為準。</p>
    </div>
  </main>;
}
