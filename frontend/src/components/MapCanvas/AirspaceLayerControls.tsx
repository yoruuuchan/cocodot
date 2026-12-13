// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { FileUp, Plus, X } from 'lucide-react';
import {
  createOpenAipReferenceLayer,
  ED269_NAA_REGISTRY,
  FAA_ATTRIBUTION,
  FAA_PORTAL_URL,
  OPENAIP_REFERENCE_NOTICE,
} from '../../local/officialAirspace';
import {
  MAX_ATTRIBUTION_LENGTH,
  MAX_OVERLAY_NAME_LENGTH,
  MAX_OVERLAY_NOTE_LENGTH,
  MAX_TILE_HEADERS,
  MAX_TILE_URL_LENGTH,
  type CustomTileSource,
  type LocalFileSource,
} from '../../local/overlaySources';
import { openExternalUrl } from '../../utils/nativeBridge';
import type { AirspaceOverlays } from './useAirspaceOverlays';

const OPENAIP = createOpenAipReferenceLayer();
const AUTH_NOTICE = '认证信息仅存本机，绝不进 ZIP 备份。';
export type RunLayerAction = (action: () => Promise<string | void>) => Promise<boolean>;

interface ControlsProps {
  overlays: AirspaceOverlays;
  run: RunLayerAction;
  busy: boolean;
}

function takeFile(event: ChangeEvent<HTMLInputElement>, onFile: (file: File) => void) {
  const file = event.currentTarget.files?.[0];
  event.currentTarget.value = '';
  if (file) onFile(file);
}

function FileButton({ children, accept, disabled, onFile }: {
  children: ReactNode;
  accept: string;
  disabled: boolean;
  onFile: (file: File) => void;
}) {
  return (
    <label className={'map-tool-button map-tool-file' + (disabled ? ' disabled' : '')}>
      <FileUp size={16} aria-hidden="true" />
      {children}
      <input type="file" accept={accept} disabled={disabled} onChange={(event) => takeFile(event, onFile)} />
    </label>
  );
}

function VisibilitySwitch({ label, checked, disabled, onChange }: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <input
      className="map-tool-switch"
      type="checkbox"
      role="switch"
      aria-label={label}
      checked={checked}
      disabled={disabled}
      onChange={(event) => onChange(event.currentTarget.checked)}
    />
  );
}

function OpacityControl({ name, opacity, busy, onSave }: {
  name: string;
  opacity: number;
  busy: boolean;
  onSave: (opacity: number) => void;
}) {
  const [percent, setPercent] = useState(Math.round(opacity * 100));
  useEffect(() => {
    if (!busy) setPercent(Math.round(opacity * 100));
  }, [opacity, busy]);
  const commit = () => {
    if (!busy && percent !== Math.round(opacity * 100)) onSave(percent / 100);
  };
  return (
    <label className="map-tool-opacity">
      <span>透明度</span>
      <input
        type="range" min={10} max={100} step={1} value={percent} disabled={busy}
        aria-label={name + '透明度'} aria-valuetext={percent + '%'}
        onChange={(event) => setPercent(event.currentTarget.valueAsNumber)}
        onPointerUp={commit} onKeyUp={commit} onBlur={commit}
      />
      <output className="ya-mono">{percent}%</output>
    </label>
  );
}

function LayerHead({ title, info, visible, disabled, onToggle }: {
  title: string;
  info?: string;
  visible: boolean;
  disabled?: boolean;
  onToggle: (visible: boolean) => void;
}) {
  return (
    <div className="map-tool-layer-head">
      <div>
        <h3>{title}</h3>
        {info && <p className="map-tool-hint">{info}</p>}
      </div>
      <VisibilitySwitch label={title + '显隐'} checked={visible} disabled={disabled} onChange={onToggle} />
    </div>
  );
}

export function LocalLayerControls({ overlays, run, busy }: ControlsProps) {
  const [editing, setEditing] = useState<string | null>(null);
  const save = (event: FormEvent<HTMLFormElement>, source: LocalFileSource) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(async () => {
      await overlays.patchLocal(source.id, {
        name: String(form.get('name')), note: String(form.get('note')),
      });
      setEditing(null);
      return '已保存图层信息';
    });
  };

  return (
    <>
      <div className="map-tool-section-top">
        <p className="map-tool-hint">GeoJSON 和 KML 文件保存在本机，可离线显示。</p>
        <FileButton accept=".geojson,.kml,application/geo+json,application/vnd.google-earth.kml+xml"
          disabled={busy} onFile={(file) => void run(() => overlays.importLocal(file))}>
          导入图层
        </FileButton>
      </div>
      {overlays.local.length === 0 && <p className="map-tool-empty">导入文件后，地图上会显示其中的点、线和区域。</p>}
      {overlays.local.map((source) => (
        <article key={source.id} className="am-card map-tool-card">
          <LayerHead title={source.name} info={source.format.toUpperCase() + ' · ' + source.featureCount + ' 个要素'}
            visible={source.visible} disabled={busy}
            onToggle={(visible) => void run(() => overlays.patchLocal(source.id, { visible }))} />
          {editing === source.id ? (
            <form className="map-tool-form" onSubmit={(event) => save(event, source)}>
              <label className="map-tool-field">
                名称
                <input name="name" defaultValue={source.name} maxLength={MAX_OVERLAY_NAME_LENGTH} required />
              </label>
              <label className="map-tool-field">
                备注
                <textarea name="note" defaultValue={source.note ?? ''} maxLength={MAX_OVERLAY_NOTE_LENGTH} rows={2} />
              </label>
              <div className="map-tool-actions">
                <button className="map-tool-button primary" type="submit" disabled={busy}>保存</button>
                <button className="map-tool-button" type="button" onClick={() => setEditing(null)}>取消</button>
              </div>
            </form>
          ) : (
            <>
              {source.note && <p className="map-tool-hint map-tool-note">{source.note}</p>}
              <OpacityControl name={source.name} opacity={source.opacity} busy={busy}
                onSave={(opacity) => void run(() => overlays.patchLocal(source.id, { opacity }))} />
              <div className="map-tool-actions">
                <button className="map-tool-button" type="button" disabled={busy}
                  onClick={() => setEditing(source.id)}>编辑名称与备注</button>
                <button className="map-tool-button danger" type="button" disabled={busy}
                  onClick={() => void run(() => overlays.removeLocal(source.id))}>删除</button>
              </div>
            </>
          )}
        </article>
      ))}
    </>
  );
}

function TileAuthFields({ saved }: { saved: boolean }) {
  const nextHeader = useRef(1);
  const [headerRows, setHeaderRows] = useState([0]);
  return (
    <>
      <p className="map-tool-hint">{AUTH_NOTICE}</p>
      <label className="map-tool-field">
        Token
        <input
          name="tile-token" type="password" autoComplete="new-password" spellCheck={false}
          placeholder={saved ? '留空沿用已保存的 Token' : '选填'}
        />
      </label>
      <p className="map-tool-hint">可在地址里指定 {'{token}'} 的位置，省略时会随 apiKey 参数发送。</p>
      {headerRows.map((id, index) => (
        <div key={id} className="map-tool-headers">
          <label className="map-tool-field">
            Header 名称
            <input name="tile-header-name" placeholder="Authorization" autoComplete="off" spellCheck={false} />
          </label>
          <label className="map-tool-field">
            Header 值
            <input name="tile-header-value" type="password" autoComplete="new-password" spellCheck={false} />
          </label>
          {index > 0 && <button type="button" className="map-tool-button" aria-label="移除这条 Header"
            onClick={() => setHeaderRows((rows) => rows.filter((row) => row !== id))}><X size={15} /></button>}
        </div>
      ))}
      <div className="map-tool-actions">
        <button className="map-tool-button" type="button" disabled={headerRows.length >= MAX_TILE_HEADERS}
          onClick={() => setHeaderRows((rows) => [...rows, nextHeader.current++])}>
          添加 Header
        </button>
      </div>
      {saved && <p className="map-tool-hint">填写任一 Header 会替换已保存的整组 Header。</p>}
    </>
  );
}

function readTileAuth(form: FormData) {
  const token = String(form.get('tile-token') ?? '').trim();
  const values = form.getAll('tile-header-value');
  const headers = new Map<string, [string, string]>();
  form.getAll('tile-header-name').forEach((raw, index) => {
    const name = String(raw).trim();
    const value = String(values[index] ?? '').trim();
    if (!name && !value) return;
    if (!name || !value) throw new Error('请填写成对的 Header 名称和值');
    if (headers.has(name.toLowerCase())) throw new Error('每种 Header 只填写一次');
    headers.set(name.toLowerCase(), [name, value]);
  });
  return { token, headers: Object.fromEntries(headers.values()) };
}

function TileForm({ source, authOnly, run, overlays, busy, onClose }: ControlsProps & {
  source?: CustomTileSource;
  authOnly?: boolean;
  onClose: () => void;
}) {
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(async () => {
      if (authOnly && source) {
        const { token, headers } = readTileAuth(form);
        if (!token && Object.keys(headers).length === 0) throw new Error('请填写要更新的 Token 或 Header');
        await overlays.saveTileAuth(source.id, {
          token: token || undefined,
          headers: Object.keys(headers).length > 0 ? headers : undefined,
        });
        onClose();
        return '已更新本机认证信息';
      }
      const message = await overlays.saveTile({
        name: String(form.get('name')),
        urlTemplate: String(form.get('urlTemplate')),
        attribution: String(form.get('attribution')),
      }, source, source ? undefined : readTileAuth(form));
      onClose();
      return message;
    });
  };

  return (
    <form className="map-tool-form" onSubmit={submit}>
      {authOnly ? <TileAuthFields saved={Boolean(source?.requiresToken)} /> : (
        <>
          <label className="map-tool-field">
            图层名称
            <input name="name" defaultValue={source?.name} required maxLength={MAX_OVERLAY_NAME_LENGTH} />
          </label>
          <label className="map-tool-field">
            HTTPS XYZ 瓦片地址
            <input name="urlTemplate" defaultValue={source?.urlTemplate} required maxLength={MAX_TILE_URL_LENGTH}
              inputMode="url" autoCapitalize="none" spellCheck={false} autoComplete="off"
              placeholder="https://tiles.example.org/{z}/{x}/{y}.png" />
          </label>
          <label className="map-tool-field">
            地图署名
            <input name="attribution" defaultValue={source?.attribution} maxLength={MAX_ATTRIBUTION_LENGTH} />
          </label>
          {!source && (
            <details className="map-tool-auth">
              <summary>添加认证（选填）</summary>
              <TileAuthFields saved={false} />
            </details>
          )}
        </>
      )}
      <div className="map-tool-actions">
        <button className="map-tool-button primary" type="submit" disabled={busy}>
          {authOnly ? '保存认证' : '保存图层'}
        </button>
        <button className="map-tool-button" type="button" onClick={onClose}>取消</button>
        {authOnly && source?.requiresToken && (
          <button type="button" className="map-tool-button danger" disabled={busy} onClick={() => void run(async () => {
            await overlays.clearTileAuth(source.id);
            onClose();
            return '已清除本机认证信息';
          })}>清除认证</button>
        )}
      </div>
    </form>
  );
}

export function TileLayerControls(props: ControlsProps) {
  const { overlays, run, busy } = props;
  const [editor, setEditor] = useState<{ id: string; kind: 'details' | 'auth' } | 'new' | null>(null);
  return (
    <>
      <div className="map-tool-section-top">
        <p className="map-tool-hint">添加你有权使用的 HTTPS 栅格瓦片。</p>
        <button className="map-tool-button" type="button" disabled={busy}
          onClick={() => setEditor('new')}><Plus size={16} />新增瓦片</button>
      </div>
      {editor === 'new' && <div className="am-card map-tool-card">
        <TileForm {...props} onClose={() => setEditor(null)} />
      </div>}
      {overlays.customTiles.map((source) => (
        <article key={source.id} className="am-card map-tool-card">
          <LayerHead title={source.name} info={source.attribution} visible={source.visible} disabled={busy}
            onToggle={(visible) => void run(() => overlays.patchTile(source.id, { visible }))} />
          {source.visible && overlays.tileErrors[source.id] && (
            <p role="status" className="map-tool-feedback error">{overlays.tileErrors[source.id]}</p>
          )}
          {editor !== null && editor !== 'new' && editor.id === source.id ? (
            <TileForm key={editor.kind} {...props} source={source}
              authOnly={editor.kind === 'auth'} onClose={() => setEditor(null)} />
          ) : (
            <>
              <OpacityControl name={source.name} opacity={source.opacity} busy={busy}
                onSave={(opacity) => void run(() => overlays.patchTile(source.id, { opacity }))} />
              <div className="map-tool-actions">
                <button className="map-tool-button" type="button" disabled={busy}
                  onClick={() => setEditor({ id: source.id, kind: 'details' })}>编辑</button>
                <button className="map-tool-button" type="button" disabled={busy}
                  onClick={() => setEditor({ id: source.id, kind: 'auth' })}>
                  {source.requiresToken ? '更新认证' : '添加认证'}
                </button>
                <button className="map-tool-button danger" type="button" disabled={busy}
                  onClick={() => void run(() => overlays.removeTile(source.id))}>删除</button>
              </div>
            </>
          )}
        </article>
      ))}
    </>
  );
}

export function OverseasLayerControls({ overlays, run, busy }: ControlsProps) {
  const [country, setCountry] = useState(ED269_NAA_REGISTRY[0].country);
  const entry = ED269_NAA_REGISTRY.find((item) => item.country === country) ?? ED269_NAA_REGISTRY[0];
  const openAip = overlays.openAip;
  const faaStatus = overlays.faaHint
    ?? overlays.faaError
    ?? (overlays.faaLoading ? '正在加载当前地图范围' : null)
    ?? (overlays.activeFaa
      ? (overlays.activeFaa.featureCount > 0 ? '当前范围 ' + overlays.activeFaa.featureCount + ' 个网格' : '当前范围暂无 FAA 网格')
        + (overlays.activeFaa.truncated ? '，请继续放大查看完整结果' : '')
      : null);

  const loadOfficial = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const endpoint = String(new FormData(event.currentTarget).get('endpoint'));
    void run(() => overlays.loadEd269(entry, endpoint));
  };
  const saveKey = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const target = event.currentTarget;
    const key = String(new FormData(target).get('openaip-key'));
    void run(async () => {
      await overlays.saveOpenAip(key);
      target.reset();
      return '已保存 OpenAIP Key';
    });
  };
  return (
    <>
      <article className="am-card map-tool-card">
        <LayerHead title="FAA UASFM（美国）" info={FAA_ATTRIBUTION} visible={overlays.faaEnabled}
          onToggle={overlays.setFaaEnabled} />
        <p className="map-tool-hint">FAA 网格用于参考申请高度，飞行授权须以 FAA 核验结果为准。</p>
        {faaStatus && <p className={'map-tool-feedback' + (overlays.faaError ? ' error' : '')} role="status">{faaStatus}</p>}
        <div className="map-tool-actions">
          <button type="button" className="map-tool-button" onClick={() => void run(async () => { await openExternalUrl(FAA_PORTAL_URL); })}>
            打开 FAA 数据源
          </button>
          {overlays.faaError && <button type="button" className="map-tool-button"
            onClick={overlays.retryFaa}>重试</button>}
        </div>
      </article>

      <article className="am-card map-tool-card">
        <h3>欧洲成员国 NAA 数据（ED-269）</h3>
        <form className="map-tool-form" onSubmit={loadOfficial}>
          <label className="map-tool-field">
            发布机构
            <select value={country} onChange={(event) => setCountry(event.currentTarget.value)}>
              {ED269_NAA_REGISTRY.map((item) => <option key={item.country} value={item.country}>{item.name}</option>)}
            </select>
          </label>
          <p className="map-tool-hint">{entry.note}</p>
          <label className="map-tool-field">
            官网数据地址
            <input key={entry.country} name="endpoint" type="url" required autoComplete="off"
              defaultValue={entry.ed269EndpointUrl ?? ''} placeholder="https://" />
          </label>
          <div className="map-tool-actions">
            <button className="map-tool-button primary" type="submit" disabled={busy}>加载欧洲数据</button>
            <FileButton accept=".json,.geojson,application/json" disabled={busy}
              onFile={(file) => void run(() => overlays.importEd269(entry, file))}>导入 ED-269 JSON</FileButton>
          </div>
          <p className="map-tool-hint">加载后的分区可在本次地图会话中显隐。官网若限制跨域，请下载 JSON 后导入。</p>
        </form>
        {overlays.ed269.map((source) => (
          <div className="map-tool-ed-entry" key={source.id}>
            <LayerHead title={source.name} info={source.featureCount + ' 个分区' + (source.truncated ? ' · 已达显示上限' : '')}
              visible={source.visible} onToggle={() => overlays.toggleEd269(source.id)} />
            <button className="map-tool-button danger" type="button" onClick={() => overlays.removeEd269(source.id)}>移除</button>
          </div>
        ))}
      </article>

      <article className="am-card map-tool-card">
        <LayerHead title="OpenAIP 参考瓦片" info={OPENAIP.attribution} visible={Boolean(openAip?.visible)}
          disabled={busy || !openAip}
          onToggle={(visible) => openAip && void run(() => overlays.patchTile(openAip.id, { visible }))} />
        <p className="map-tool-hint">{OPENAIP_REFERENCE_NOTICE}</p>
        <p className="map-tool-hint">{OPENAIP.licenseNotice}</p>
        <form className="map-tool-form" onSubmit={saveKey}>
          <label className="map-tool-field">
            个人 API Key
            <input name="openaip-key" type="password" autoComplete="new-password" required
              placeholder={openAip?.requiresToken ? '已保存，填写可更新' : '输入你的 OpenAIP Key'} />
          </label>
          <p className="map-tool-hint">{AUTH_NOTICE}</p>
          <div className="map-tool-actions">
            <button className="map-tool-button primary" type="submit" disabled={busy}>保存 Key</button>
            {openAip && <button className="map-tool-button danger" type="button" disabled={busy}
              onClick={() => void run(() => overlays.removeTile(openAip.id))}>移除 Key 与图层</button>}
          </div>
        </form>
        {openAip?.visible && overlays.tileErrors[openAip.id] && (
          <p className="map-tool-feedback error" role="status">{overlays.tileErrors[openAip.id]}</p>
        )}
        {openAip && <OpacityControl name="OpenAIP" opacity={openAip.opacity} busy={busy}
          onSave={(opacity) => void run(() => overlays.patchTile(openAip.id, { opacity }))} />}
      </article>
    </>
  );
}
