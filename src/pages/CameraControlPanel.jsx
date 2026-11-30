import { useEffect, useRef, useState } from 'react';
import { adminFetch } from '../utils/adminAccess';

const errors = {
  firmware_upgrade_required: '尚未安裝雲台控制韌體。', device_not_recent: '裝置最近未回報，請等它重新連線。',
  operation_in_progress: '上一個操作尚未完成，請等待照片回傳。', position_untrusted: '位置尚未確認，請工程師在現場校正。',
  wrong_mode: '模式已改變，請重新整理。', stale_command: '其他操作已更新狀態，請重新整理後再操作。',
  movement_limit: '已到測試移動範圍，請往反方向調整。', control_unavailable: '控制服務暫時無法連線。',
};
const kinds = { enter: '進入角度調整', exit: '退出角度調整', capture: '重新拍照', move: '移動' };
const directions = { up: '上', down: '下', left: '左', right: '右' };
const statuses = { queued: '等待裝置領取', claimed: '裝置已領取，等待執行結果／照片', completed: '已完成',
  expired: '等待過久，指令已取消', interrupted: '裝置已重新啟動，操作中斷', failed: '執行失敗，請檢查裝置 Serial' };
export default function CameraControlPanel({ device, apiBase, onChange, previewReady }) {
  const c = device.control || {};
  const [magnitude, setMagnitude] = useState(1);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!c.supported) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, [c.supported]);
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState('');
  const pending = useRef(null);
  const active = c.active;
  const fresh = c.fresh && now - new Date(c.lastSeenAt).getTime() < 180000;
  const locked = sending || Boolean(active) || !fresh || !c.trusted || Boolean(pending.current);
  async function send(kind, direction, retry = false) {
    if (sending) return;
    const body = retry ? pending.current : { kind, ...(direction ? { direction, magnitude } : {}),
      requestId: crypto.randomUUID(), expectedSequence: c.sequence };
    if (!body) return;
    pending.current = body;
    setSending(true); setMessage('');
    try {
      const response = await adminFetch(`${apiBase}/api/admin/camera-tests/${encodeURIComponent(device.deviceId)}/commands`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const data = await response.json();
      if (!response.ok) {
        if (response.status < 500) pending.current = null;
        throw new Error(errors[data.error] || '操作結果未確認，請先重新整理。');
      }
      pending.current = null;
      onChange(device.deviceId, data.control);
      setMessage('');
    } catch (e) { setMessage(e.message || '操作結果未確認。'); }
    finally { setSending(false); }
  }
  const last = active || c.history?.[0];
  const elapsedSeconds = active ? Math.max(0, Math.floor((now - new Date(active.createdAt).getTime()) / 1000)) : 0;

  return <section className="camera-control" aria-label={`${device.deviceId} 雲台控制`}>
    <h3>角度調整</h3>
    {!c.supported ? <p>等待工程師燒錄雲台控制版韌體。現有定時拍照可繼續使用。</p> : <>
      <div className="camera-control-status"><strong>{c.mode === 'control' ? '角度調整模式' : '定時拍照模式'}</strong><span>{fresh ? '最近有控制回報' : '控制回報已過期'}</span></div>
      <p>裝置回報：{c.lastSeenAt ? new Date(c.lastSeenAt).toLocaleString('zh-TW', { hour12: false }) : '尚無'}。進入調整後暫停定時拍照；每次移動須等照片回傳才能再操作。</p>
      {!c.trusted && <p className="camera-control-warning">位置未確認：請工程師依交接說明在現場校正。網頁無法重設位置。</p>}
      <div className="camera-control-modes">
        <button disabled={locked || c.mode !== 'timed'} onClick={() => send('enter')}>進入角度調整</button>
        <button disabled={sending || Boolean(active) || !fresh || Boolean(pending.current) || c.mode !== 'control'} onClick={() => send('exit')}>退出並恢復拍照</button>
      </div>
      <fieldset disabled={locked || c.mode !== 'control'}>
        <legend>移動幅度</legend>
        <div className="camera-control-magnitude">{[1,2].map(n => <button key={n} aria-pressed={magnitude === n} onClick={() => setMagnitude(n)}>{n === 1 ? '小幅' : '雙倍幅度'}</button>)}</div>
        <div className="camera-control-arrows">
          <button className="up" disabled={!previewReady} onClick={() => send('move','up')}>↑ 上</button>
          <button className="left" disabled={!previewReady} onClick={() => send('move','left')}>← 左</button>
          <span aria-hidden="true">●</span>
          <button className="right" disabled={!previewReady} onClick={() => send('move','right')}>右 →</button>
          <button className="down" disabled={!previewReady} onClick={() => send('move','down')}>↓ 下</button>
        </div>
        <button className="camera-control-capture" onClick={() => send('capture')}>重新拍照（不移動）</button>
      </fieldset>
      {c.mode === 'control' && !active && !previewReady && <p role="status">等待本次控制照片載入；照片顯示後才開放方向鍵。若載入失敗，可重新整理或重新拍照。</p>}
      <p>左右：步進馬達；上下：伺服馬達。位置為控制器估計值，沒有實際角度回授。5 分鐘未操作會自動退出，網路傳輸可能延遲退出。</p>
      {last && <div className="camera-control-operation" role="status">操作 #{last.id} · {kinds[last.kind]} {directions[last.direction] || ''}<br />{statuses[last.status] || last.status}{last.kind === 'exit' && last.status === 'completed' ? '（已關閉輸出）' : ''}</div>}
      {active && <p role="status">已等待 {elapsedSeconds} 秒。{active.status === 'queued'
        ? '指令尚未送達裝置；裝置可能正在傳送定時照片。'
        : '裝置已領取指令，正在等待結果與新照片；目前尚無馬達完成回報。'}{elapsedSeconds >= 30 && ' 等待偏久，請保留目前操作，勿重複送出。'}</p>}
      {active?.status === 'claimed' && <p>尚未收到結果時不會自動重送移動。若長時間無回報，請現場檢查；退出按鈕不是即時急停。</p>}
      {message && <p role="status">{message}</p>}
      {pending.current && !sending && <button onClick={() => send(null, null, true)}>確認原指令結果（不新增移動）</button>}
    </>}
  </section>;
}
