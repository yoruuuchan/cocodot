// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from 'react';
import { Copy, Download, FileUp, Link2 } from 'lucide-react';
import { syncDrafts } from '../local/draftDelivery';
import { MAX_DRAFT_BYTES, parseDraftBatch, type DraftBatch } from '../local/draftExchange';
import { draftInbox } from '../local/draftInbox';
import { pairRelay } from '../local/draftRelay';
import { copyTextToClipboard } from '../utils/sharing';
import type { DraftActions } from './GuideBatchImportSheet';

const agentPrompt = `请把我提供的资料整理成 CocoDot 待确认地点，只返回一份 UTF-8 JSON，格式示例
{"formatVersion":1,"items":[{"name":"桥头机位","cityHint":"重庆","addressHint":"对岸步道","category":"摄影点","tags":["夜景"],"note":"拍摄方向朝仓库","sourceUrl":"https://example.org/walk"}]}
每个地点单独一项，只允许示例中的七个字段。name 必填，其他字段不确定就省略。别猜坐标或编造网址，保留真实原文链接和收藏理由。名称最多 160 字，城市 100 字，地址 500 字，分类和每个标签 64 字，标签至多 20 个，备注 2000 字，HTTP(S) 网址 2048 字。每份 1 至 100 个地点且不超过 1 MiB。`;

interface ImportProps extends DraftActions {
  raw: string;
  onRaw: (text: string) => void;
  onImport: (batch: DraftBatch, kind: 'file' | 'paste') => Promise<string>;
  onReceived: () => void;
}

export function DraftImportPanel({ raw, onRaw, busy, run, confirm, onImport, onReceived }: ImportProps) {
  const [url, setUrl] = useState('');
  const [code, setCode] = useState('');
  const [paired, setPaired] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    void draftInbox.getRelay().then((config) => {
      if (active) setPaired(config?.relayUrl ?? '');
    }).catch(() => { if (active) setPaired(null); });
    return () => { active = false; };
  }, []);

  const receive = async () => {
    const count = await syncDrafts();
    if (count) onReceived();
    return count ? `收到了 ${count} 个待确认地点` : '已连接，暂时没有新地点';
  };

  const chooseFile = (file: File) => run('读取清单', async () => {
    if (file.size > MAX_DRAFT_BYTES) throw new Error('文件超过 1 MiB，请分批导入');
    const bytes = await file.arrayBuffer();
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      throw new Error('请用 UTF-8 编码保存 JSON 文件');
    }
    return onImport(parseDraftBatch(text), 'file');
  });

  return (
    <div className="v13-cw-scroll">
      <div className="am-card v13-cw-card">
        <div className="v13-cw-section">
          <div className="v13-cw-row-between">
            <span className="v13-cw-label">地点清单</span>
            <input ref={fileRef} type="file" hidden accept=".json,application/json"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void chooseFile(file);
              }} />
            <button className="ya-btn ya-btn-secondary ya-btn-sm" type="button" disabled={busy}
              onClick={() => fileRef.current?.click()}>
              <FileUp size={16} />选取文件
            </button>
          </div>
          <textarea className="v13-cw-textarea" aria-label="粘贴地点清单" value={raw}
            placeholder="在这里粘贴 AI 整理的 JSON 清单" disabled={busy} spellCheck={false}
            onChange={(event) => onRaw(event.target.value)} />
          <p className="v13-cw-sub">每批最多 100 个地点。清单先保存在本机，确认后才会出现在地图上。</p>
          <button type="button" className="ya-btn v13-settings-primary" disabled={busy || !raw.trim()}
            onClick={() => void run('导入清单', () => onImport(parseDraftBatch(raw), 'paste'))}>
            加入待确认
          </button>
          <button type="button" className="draft-link" disabled={busy}
            onClick={() => void run('复制说明', async () => {
              if (!await copyTextToClipboard(agentPrompt)) throw new Error('复制失败，请检查剪贴板权限');
              return '已复制清单格式，发给 AI 和你的资料即可';
            })}>
            <Copy size={15} />复制给 AI 的清单格式
          </button>
        </div>
      </div>

      <div className="am-card v13-cw-card">
        <div className="v13-cw-section">
          <div className="v13-cw-row-between">
            <span className="v13-cw-label">私人中转</span>
            {paired && (
              <button type="button" className="ya-btn ya-btn-secondary ya-btn-sm" disabled={busy}
                onClick={() => void run('收取中', receive)}>
                <Download size={16} />立即收取
              </button>
            )}
          </div>
          {paired === null ? <p className="v13-cw-sub">正在读取本机配对信息…</p> : paired ? (
            <>
              <p className="v13-cw-sub">{paired}<br />打开应用或回到前台时自动收取，已收的清单只留在本机。</p>
              <button type="button" className="draft-link" disabled={busy}
                onClick={() => confirm({
                  title: '断开私人中转？', label: '断开',
                  description: '本机已收的地点会保留。要撤销接收凭证，请在中转服务上操作。',
                  action: async () => {
                    await draftInbox.setRelay(null);
                    setPaired('');
                    setUrl('');
                    return '已断开自动收取';
                  },
                })}>断开连接</button>
            </>
          ) : (
            <details className="draft-connection">
              <summary className="draft-link"><Link2 size={16} />连接中转，自动收取清单</summary>
              <div className="draft-fields">
                <p className="v13-cw-sub">只连接你信任的服务。中转可读取待收清单，签收后删除正文，未收取的清单保留 7 天。配对会替换原接收设备。</p>
                <input className="v13-cw-input-inline" aria-label="中转地址" type="url" autoComplete="off"
                  placeholder="https://你的中转地址" value={url} disabled={busy}
                  onChange={(event) => setUrl(event.target.value)} />
                <input className="v13-cw-input-inline" aria-label="一次性配对码" type="password"
                  autoComplete="off" placeholder="一次性配对码" value={code} disabled={busy}
                  onChange={(event) => setCode(event.target.value)} />
                <button type="button" className="ya-btn ya-btn-secondary"
                  disabled={busy || !url.trim() || !code.trim()} onClick={() => void run('正在配对', async () => {
                    const config = await pairRelay(url.trim(), code.trim());
                    setCode('');
                    await draftInbox.setRelay(config);
                    setPaired(config.relayUrl);
                    return receive();
                  })}>配对并收取</button>
              </div>
            </details>
          )}
        </div>
      </div>
    </div>
  );
}
