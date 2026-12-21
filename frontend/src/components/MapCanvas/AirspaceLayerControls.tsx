// SPDX-License-Identifier: AGPL-3.0-only
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Check, ChevronDown, ChevronsUpDown, FileUp, Globe2, Layers, Plus, X } from 'lucide-react';
import '../../styles/v14-apple-map-tools.css';
import { glassHaptics } from '../../utils/glassHaptics';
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
import { GlassMenu } from '../glass/GlassMenu';
import { LiquidGlassSlider } from '../glass/LiquidGlassSlider';
import { LiquidGlassSwitch } from '../glass/LiquidGlassSwitch';
import type { AirspaceOverlays } from './useAirspaceOverlays';

const OPENAIP = createOpenAipReferenceLayer();
const AUTH_NOTICE = '访问密钥仅保存在本机，不会写入备份或分享文件。';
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

function FileButton({
  children,
  accept,
  disabled,
  onFile,
}: {
  children: ReactNode;
  accept: string;
  disabled: boolean;
  onFile: (file: File) => void;
}) {
  return (
    <label className={'map-tool-button map-tool-file' + (disabled ? ' disabled' : '')}>
      <FileUp size={15} aria-hidden="true" />
      <span>{children}</span>
      <input
        type="file"
        accept={accept}
        disabled={disabled}
        onChange={(event) => takeFile(event, onFile)}
      />
    </label>
  );
}

function AnimatedDisclosureBody({
  open,
  id,
  children,
}: {
  open: boolean;
  id?: string;
  children: ReactNode;
}) {
  const reduceMotion = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div
          id={id}
          className="v14-disclosure-anim"
          initial={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
          transition={
            reduceMotion
              ? { duration: 0.01 }
              : { duration: 0.24, ease: [0.22, 1, 0.36, 1] }
          }
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function OverseasCountryPicker({
  value,
  labelId,
  disabled,
  onChange,
}: {
  value: string;
  labelId: string;
  disabled?: boolean;
  onChange: (nextCountry: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [portalStyle, setPortalStyle] = useState<CSSProperties | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const portalRef = useRef<HTMLDivElement | null>(null);
  const menuId = useId();
  const current =
    ED269_NAA_REGISTRY.find((item) => item.country === value) ?? ED269_NAA_REGISTRY[0];

  const computePosition = useCallback((): CSSProperties | null => {
    const trigger = triggerRef.current;
    if (!trigger) return null;
    const rect = trigger.getBoundingClientRect();
    const margin = 12;
    const width = Math.max(220, Math.min(rect.width, window.innerWidth - margin * 2));
    const left = Math.max(margin, Math.min(rect.left, window.innerWidth - width - margin));
    const estimatedHeight = Math.min(300, ED269_NAA_REGISTRY.length * 40 + 16);
    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const openUp = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;
    return openUp
      ? {
          left: `${left}px`,
          bottom: `${Math.max(margin, window.innerHeight - rect.top + 6)}px`,
          width: `${width}px`,
        }
      : {
          left: `${left}px`,
          top: `${Math.min(window.innerHeight - margin - 48, rect.bottom + 6)}px`,
          width: `${width}px`,
        };
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    const sync = () => setPortalStyle(computePosition());
    sync();
    window.addEventListener('resize', sync);
    window.addEventListener('scroll', sync, true);
    return () => {
      window.removeEventListener('resize', sync);
      window.removeEventListener('scroll', sync, true);
    };
  }, [open, computePosition]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || portalRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  return (
    <div className="v14-country-select">
      <button
        ref={triggerRef}
        type="button"
        className="v14-country-trigger"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-labelledby={labelId}
        onClick={() => {
          glassHaptics.selection();
          setOpen((prev) => !prev);
        }}
      >
        <span className="v14-country-trigger-label">{current.name}</span>
        <ChevronsUpDown size={15} strokeWidth={2} className="v14-country-trigger-chev" aria-hidden="true" />
      </button>

      {typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={portalRef}
            id={menuId}
            className="v14-country-menu-portal"
            style={portalStyle ?? undefined}
          >
            <GlassMenu open={open} className="v14-country-menu" frosted>
              {ED269_NAA_REGISTRY.map((item) => {
                const selected = item.country === current.country;
                return (
                  <button
                    key={item.country}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    className={`v14-country-option${selected ? ' is-selected' : ''}`}
                    onClick={() => {
                      if (!selected) {
                        glassHaptics.selection();
                        onChange(item.country);
                      }
                      setOpen(false);
                      triggerRef.current?.focus({ preventScroll: true });
                    }}
                  >
                    <span>{item.name}</span>
                    {selected && (
                      <Check size={15} strokeWidth={2.4} className="v14-country-option-check" aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </GlassMenu>
          </div>,
          document.body,
        )}
    </div>
  );
}

function OpacityControl({
  name,
  opacity,
  busy,
  onSave,
}: {
  name: string;
  opacity: number;
  busy: boolean;
  onSave: (opacity: number) => void;
}) {
  const [percent, setPercent] = useState(Math.round(opacity * 100));
  useEffect(() => {
    if (!busy) setPercent(Math.round(opacity * 100));
  }, [opacity, busy]);
  const commitValue = (nextPercent: number) => {
    if (!busy && nextPercent !== Math.round(opacity * 100)) {
      onSave(nextPercent / 100);
    }
  };
  return (
    <div className="map-tool-opacity">
      <span>透明度</span>
      <LiquidGlassSlider
        min={10}
        max={100}
        step={1}
        value={percent}
        disabled={busy}
        ariaLabel={name + '透明度'}
        ariaValueText={percent + '%'}
        onChange={setPercent}
        onCommit={commitValue}
      />
      <output className="ya-mono">{percent}%</output>
    </div>
  );
}

function LayerHead({
  title,
  info,
  visible,
  disabled,
  onToggle,
}: {
  title: string;
  info?: string;
  visible: boolean;
  disabled?: boolean;
  onToggle: (visible: boolean) => void;
}) {
  const labelId = useId();
  return (
    <div className="map-tool-layer-head">
      <div>
        <h4 id={labelId}>{title}</h4>
        {info && <p className="map-tool-hint">{info}</p>}
      </div>
      <LiquidGlassSwitch
        checked={visible}
        disabled={disabled}
        size="mobile"
        svgRefraction={false}
        ariaLabelledBy={labelId}
        onChange={onToggle}
      />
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
        name: String(form.get('name')),
        note: String(form.get('note')),
      });
      setEditing(null);
      return '已保存图层信息';
    });
  };

  return (
    <section className="am-card map-tool-group-card">
      <div className="map-tool-group-head">
        <div>
          <h3>导入空域 / 边界文件</h3>
          <p className="map-tool-hint">
            导入你自己保存的禁飞区或航线文件（支持 KML、GeoJSON），离线也能显示。
          </p>
        </div>
        <FileButton
          accept=".geojson,.kml,application/geo+json,application/vnd.google-earth.kml+xml"
          disabled={busy}
          onFile={(file) => void run(() => overlays.importLocal(file))}
        >
          导入文件
        </FileButton>
      </div>

      {overlays.local.length === 0 ? (
        <p className="map-tool-empty">暂未导入文件，导入后会在地图上叠加显示对应区域与标记。</p>
      ) : (
        <div className="map-tool-items-list">
          {overlays.local.map((source) => (
            <div key={source.id} className="map-tool-item-row">
              <LayerHead
                title={source.name}
                info={`${source.format.toUpperCase()} · ${source.featureCount} 处区域/标记`}
                visible={source.visible}
                disabled={busy}
                onToggle={(visible) => void run(() => overlays.patchLocal(source.id, { visible }))}
              />
              {editing === source.id ? (
                <form className="map-tool-form" onSubmit={(event) => save(event, source)}>
                  <label className="map-tool-field">
                    名称
                    <input
                      name="name"
                      defaultValue={source.name}
                      maxLength={MAX_OVERLAY_NAME_LENGTH}
                      required
                    />
                  </label>
                  <label className="map-tool-field">
                    备注
                    <textarea
                      name="note"
                      defaultValue={source.note ?? ''}
                      maxLength={MAX_OVERLAY_NOTE_LENGTH}
                      rows={2}
                    />
                  </label>
                  <div className="map-tool-actions">
                    <button className="map-tool-button primary" type="submit" disabled={busy}>
                      保存
                    </button>
                    <button
                      className="map-tool-button"
                      type="button"
                      onClick={() => setEditing(null)}
                    >
                      取消
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  {source.note && <p className="map-tool-hint map-tool-note">{source.note}</p>}
                  <OpacityControl
                    name={source.name}
                    opacity={source.opacity}
                    busy={busy}
                    onSave={(opacity) => void run(() => overlays.patchLocal(source.id, { opacity }))}
                  />
                  <div className="map-tool-actions">
                    <button
                      className="map-tool-button"
                      type="button"
                      disabled={busy}
                      onClick={() => setEditing(source.id)}
                    >
                      编辑名称与备注
                    </button>
                    <button
                      className="map-tool-button danger"
                      type="button"
                      disabled={busy}
                      onClick={() => void run(() => overlays.removeLocal(source.id))}
                    >
                      删除
                    </button>
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function TileAuthFields({ saved }: { saved: boolean }) {
  const nextHeader = useRef(1);
  const [headerRows, setHeaderRows] = useState([0]);
  return (
    <>
      <p className="map-tool-hint">{AUTH_NOTICE}</p>
      <label className="map-tool-field">
        访问密钥（选填）
        <input
          name="tile-token"
          type="password"
          autoComplete="new-password"
          spellCheck={false}
          placeholder={saved ? '留空将沿用已保存的密钥' : '如果该图层需要密钥，填在这里'}
        />
      </label>
      <p className="map-tool-hint">
        若网址中包含 {'{token}'} 会自动填入对应位置，省略时默认附加到请求参数。
      </p>
      {headerRows.map((id, index) => (
        <div key={id} className="map-tool-headers">
          <label className="map-tool-field">
            附加请求头名称
            <input
              name="tile-header-name"
              placeholder="Authorization"
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <label className="map-tool-field">
            请求头内容
            <input
              name="tile-header-value"
              type="password"
              autoComplete="new-password"
              spellCheck={false}
            />
          </label>
          {index > 0 && (
            <button
              type="button"
              className="map-tool-button"
              aria-label="移除这条请求头"
              onClick={() => setHeaderRows((rows) => rows.filter((row) => row !== id))}
            >
              <X size={15} />
            </button>
          )}
        </div>
      ))}
      <div className="map-tool-actions">
        <button
          className="map-tool-button"
          type="button"
          disabled={headerRows.length >= MAX_TILE_HEADERS}
          onClick={() => setHeaderRows((rows) => [...rows, nextHeader.current++])}
        >
          再加一组请求头
        </button>
      </div>
      {saved && <p className="map-tool-hint">填写新的请求头会替换已保存的整组配置。</p>}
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
    if (!name || !value) throw new Error('请完整填写成对的请求头名称和内容');
    if (headers.has(name.toLowerCase())) throw new Error('同名请求头只需填写一次');
    headers.set(name.toLowerCase(), [name, value]);
  });
  return { token, headers: Object.fromEntries(headers.values()) };
}

function TileForm({
  source,
  authOnly,
  run,
  overlays,
  busy,
  onClose,
}: ControlsProps & {
  source?: CustomTileSource;
  authOnly?: boolean;
  onClose: () => void;
}) {
  const [authOpen, setAuthOpen] = useState(false);
  const authBodyId = useId();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run(async () => {
      if (authOnly && source) {
        const { token, headers } = readTileAuth(form);
        if (!token && Object.keys(headers).length === 0) {
          throw new Error('请填写要更新的访问密钥或请求头');
        }
        await overlays.saveTileAuth(source.id, {
          token: token || undefined,
          headers: Object.keys(headers).length > 0 ? headers : undefined,
        });
        onClose();
        return '已更新本机访问密钥';
      }
      const message = await overlays.saveTile(
        {
          name: String(form.get('name')),
          urlTemplate: String(form.get('urlTemplate')),
          attribution: String(form.get('attribution')),
        },
        source,
        source ? undefined : readTileAuth(form),
      );
      onClose();
      return message;
    });
  };

  return (
    <form className="map-tool-form" onSubmit={submit}>
      {authOnly ? (
        <TileAuthFields saved={Boolean(source?.requiresToken)} />
      ) : (
        <>
          <label className="map-tool-field">
            图层名称
            <input
              name="name"
              defaultValue={source?.name}
              required
              maxLength={MAX_OVERLAY_NAME_LENGTH}
              placeholder="例如：个人航拍参考图层"
            />
          </label>
          <label className="map-tool-field">
            在线图层网址（仅支持 HTTPS）
            <input
              name="urlTemplate"
              defaultValue={source?.urlTemplate}
              required
              maxLength={MAX_TILE_URL_LENGTH}
              inputMode="url"
              autoCapitalize="none"
              spellCheck={false}
              autoComplete="off"
              placeholder="https://tiles.example.org/{z}/{x}/{y}.png"
            />
          </label>
          <label className="map-tool-field">
            来源署名（选填）
            <input
              name="attribution"
              defaultValue={source?.attribution}
              maxLength={MAX_ATTRIBUTION_LENGTH}
              placeholder="将展示在地图角落"
            />
          </label>
          {!source && (
            <div className="v14-auth-disclosure" data-open={authOpen ? 'true' : undefined}>
              <button
                type="button"
                className="v14-auth-trigger"
                aria-expanded={authOpen}
                aria-controls={authBodyId}
                onClick={() => {
                  glassHaptics.selection();
                  setAuthOpen((prev) => !prev);
                }}
              >
                <span>配置访问密钥（选填）</span>
                <ChevronDown size={15} strokeWidth={2} className="v14-auth-trigger-chev" aria-hidden="true" />
              </button>
              <AnimatedDisclosureBody open={authOpen} id={authBodyId}>
                <div className="v14-auth-body">
                  <TileAuthFields saved={false} />
                </div>
              </AnimatedDisclosureBody>
            </div>
          )}
        </>
      )}
      <div className="map-tool-actions">
        <button className="map-tool-button primary" type="submit" disabled={busy}>
          {authOnly ? '保存密钥' : '保存图层'}
        </button>
        <button className="map-tool-button" type="button" onClick={onClose}>
          取消
        </button>
        {authOnly && source?.requiresToken && (
          <button
            type="button"
            className="map-tool-button danger"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await overlays.clearTileAuth(source.id);
                onClose();
                return '已清除本机访问密钥';
              })
            }
          >
            清除密钥
          </button>
        )}
      </div>
    </form>
  );
}

export function resolveAirspaceDisclosureExpanded(
  currentExpanded: boolean,
  nextActiveCount: number,
  prevActiveCount: number,
  forceOpen = false,
): boolean {
  if (forceOpen || nextActiveCount > prevActiveCount) return true;
  return currentExpanded;
}

export function TileLayerControls(props: ControlsProps & { initialExpanded?: boolean }) {
  const { overlays, run, busy, initialExpanded } = props;
  const [editor, setEditor] = useState<{ id: string; kind: 'details' | 'auth' } | 'new' | null>(null);
  const [expanded, setExpanded] = useState(() => initialExpanded ?? overlays.customTiles.length > 0);
  const prevTileCountRef = useRef(overlays.customTiles.length);
  const activeCount = overlays.customTiles.filter((item) => item.visible).length;
  const bodyId = useId();

  useEffect(() => {
    setExpanded((prev) =>
      resolveAirspaceDisclosureExpanded(
        prev,
        overlays.customTiles.length,
        prevTileCountRef.current,
        editor !== null,
      ),
    );
    prevTileCountRef.current = overlays.customTiles.length;
  }, [editor, overlays.customTiles.length]);

  return (
    <section
      className="am-card map-tool-disclosure-card"
      data-open={expanded ? 'true' : undefined}
    >
      <button
        type="button"
        className="map-tool-disclosure-summary"
        aria-expanded={expanded}
        aria-controls={bodyId}
        onClick={() => {
          glassHaptics.selection();
          setExpanded((prev) => !prev);
        }}
      >
        <span className="map-tool-disclosure-left">
          <Layers size={16} strokeWidth={2} aria-hidden="true" />
          <span className="map-tool-disclosure-copy">
            <strong>自定义在线图层（高级）</strong>
            <span>接入你自己的在线地图图层网址，叠在底图上方</span>
          </span>
        </span>
        {activeCount > 0 && <span className="am-airspace-count-pill ya-mono">{activeCount}</span>}
        <ChevronDown size={16} strokeWidth={2} className="am-airspace-chevron" />
      </button>

      <AnimatedDisclosureBody open={expanded} id={bodyId}>
        <div className="map-tool-disclosure-body">
        <div className="map-tool-section-top">
          <p className="map-tool-hint">支持符合标准切片格式的 HTTPS 地图图层网址。</p>
          <button
            className="map-tool-button"
            type="button"
            disabled={busy}
            onClick={() => setEditor('new')}
          >
            <Plus size={15} />
            <span>添加图层</span>
          </button>
        </div>

        {editor === 'new' && (
          <div className="map-tool-subpanel">
            <TileForm {...props} onClose={() => setEditor(null)} />
          </div>
        )}

        {overlays.customTiles.length > 0 && (
          <div className="map-tool-items-list">
            {overlays.customTiles.map((source) => (
              <div key={source.id} className="map-tool-item-row">
                <LayerHead
                  title={source.name}
                  info={source.attribution || '自定义在线图层'}
                  visible={source.visible}
                  disabled={busy}
                  onToggle={(visible) => void run(() => overlays.patchTile(source.id, { visible }))}
                />
                {source.visible && overlays.tileErrors[source.id] && (
                  <p role="status" className="map-tool-feedback error">
                    {overlays.tileErrors[source.id]}
                  </p>
                )}
                {editor !== null && editor !== 'new' && editor.id === source.id ? (
                  <TileForm
                    key={editor.kind}
                    {...props}
                    source={source}
                    authOnly={editor.kind === 'auth'}
                    onClose={() => setEditor(null)}
                  />
                ) : (
                  <>
                    <OpacityControl
                      name={source.name}
                      opacity={source.opacity}
                      busy={busy}
                      onSave={(opacity) =>
                        void run(() => overlays.patchTile(source.id, { opacity }))
                      }
                    />
                    <div className="map-tool-actions">
                      <button
                        className="map-tool-button"
                        type="button"
                        disabled={busy}
                        onClick={() => setEditor({ id: source.id, kind: 'details' })}
                      >
                        编辑
                      </button>
                      <button
                        className="map-tool-button"
                        type="button"
                        disabled={busy}
                        onClick={() => setEditor({ id: source.id, kind: 'auth' })}
                      >
                        {source.requiresToken ? '更新访问密钥' : '配置访问密钥'}
                      </button>
                      <button
                        className="map-tool-button danger"
                        type="button"
                        disabled={busy}
                        onClick={() => void run(() => overlays.removeTile(source.id))}
                      >
                        删除
                      </button>
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
        </div>
      </AnimatedDisclosureBody>
    </section>
  );
}

export function OverseasLayerControls({
  overlays,
  run,
  busy,
  initialExpanded,
  initialCountry,
}: ControlsProps & { initialExpanded?: boolean; initialCountry?: string }) {
  const [country, setCountry] = useState(initialCountry ?? ED269_NAA_REGISTRY[0].country);
  const entry =
    ED269_NAA_REGISTRY.find((item) => item.country === country) ?? ED269_NAA_REGISTRY[0];
  const openAip = overlays.openAip;
  const activeOverseasCount =
    (overlays.faaEnabled ? 1 : 0) +
    overlays.ed269.filter((item) => item.visible).length +
    (openAip?.visible ? 1 : 0);
  const [expanded, setExpanded] = useState(() => initialExpanded ?? activeOverseasCount > 0);
  const prevActiveCountRef = useRef(activeOverseasCount);
  const bodyId = useId();
  const countryLabelId = useId();

  useEffect(() => {
    setExpanded((prev) =>
      resolveAirspaceDisclosureExpanded(prev, activeOverseasCount, prevActiveCountRef.current),
    );
    prevActiveCountRef.current = activeOverseasCount;
  }, [activeOverseasCount]);

  const faaStatus =
    overlays.faaHint ??
    overlays.faaError ??
    (overlays.faaLoading ? '正在加载当前地图范围…' : null) ??
    (overlays.activeFaa
      ? (overlays.activeFaa.featureCount > 0
          ? `当前范围 ${overlays.activeFaa.featureCount} 处限高网格`
          : '当前范围暂无限高网格') +
        (overlays.activeFaa.truncated ? '，请放大地图查看完整结果' : '')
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
      return '已保存 OpenAIP 访问密钥';
    });
  };

  return (
    <section
      className="am-card map-tool-disclosure-card"
      data-open={expanded ? 'true' : undefined}
    >
      <button
        type="button"
        className="map-tool-disclosure-summary"
        aria-expanded={expanded}
        aria-controls={bodyId}
        onClick={() => {
          glassHaptics.selection();
          setExpanded((prev) => !prev);
        }}
      >
        <span className="map-tool-disclosure-left">
          <Globe2 size={16} strokeWidth={2} aria-hidden="true" />
          <span className="map-tool-disclosure-copy">
            <strong>海外地区空域参考</strong>
            <span>出国航拍时按需开启美国、欧洲或全球参考图层</span>
          </span>
        </span>
        {activeOverseasCount > 0 && (
          <span className="am-airspace-count-pill ya-mono">{activeOverseasCount}</span>
        )}
        <ChevronDown size={16} strokeWidth={2} className="am-airspace-chevron" />
      </button>

      <AnimatedDisclosureBody open={expanded} id={bodyId}>
        <div className="map-tool-disclosure-body">
        <div className="map-tool-items-list">
          {/* US FAA */}
          <div className="map-tool-item-row">
            <LayerHead
              title="美国空域限高参考（FAA）"
              info={FAA_ATTRIBUTION}
              visible={overlays.faaEnabled}
              onToggle={overlays.setFaaEnabled}
            />
            <p className="map-tool-hint">
              适合在美国飞行时查看机场周边建议限高，实际飞行授权以美国联邦航空局为准。
            </p>
            {faaStatus && (
              <p
                className={'map-tool-feedback' + (overlays.faaError ? ' error' : '')}
                role="status"
              >
                {faaStatus}
              </p>
            )}
            <div className="map-tool-actions">
              <button
                type="button"
                className="map-tool-button"
                onClick={() =>
                  void run(async () => {
                    await openExternalUrl(FAA_PORTAL_URL);
                  })
                }
              >
                查看美国官方说明
              </button>
              {overlays.faaError && (
                <button type="button" className="map-tool-button" onClick={overlays.retryFaa}>
                  重试
                </button>
              )}
            </div>
          </div>

          {/* Europe ED-269 */}
          <div className="map-tool-item-row">
            <div className="map-tool-subhead">
              <h4>欧洲各国官方空域数据（ED-269）</h4>
              <p className="map-tool-hint">
                适合在欧洲地区飞行时使用，可加载各国航空局公开数据或导入已下载的空域文件。
              </p>
            </div>
            <form className="map-tool-form" onSubmit={loadOfficial}>
              <div className="map-tool-field">
                <span id={countryLabelId}>国家 / 发布机构</span>
                <OverseasCountryPicker
                  value={country}
                  labelId={countryLabelId}
                  disabled={busy}
                  onChange={setCountry}
                />
              </div>
              <p className="map-tool-hint">{entry.note}</p>
              <label className="map-tool-field">
                官网数据网址
                <input
                  key={entry.country}
                  name="endpoint"
                  type="url"
                  required
                  autoComplete="off"
                  defaultValue={entry.ed269EndpointUrl ?? ''}
                  placeholder="https://"
                />
              </label>
              <div className="map-tool-actions">
                <button className="map-tool-button primary" type="submit" disabled={busy}>
                  加载欧洲数据
                </button>
                <FileButton
                  accept=".json,.geojson,application/json"
                  disabled={busy}
                  onFile={(file) => void run(() => overlays.importEd269(entry, file))}
                >
                  导入本地文件
                </FileButton>
              </div>
              <p className="map-tool-hint">
                加载后可在当前会话中开关显示；若官网限制直连，可先下载文件再导入。
              </p>
            </form>
            {overlays.ed269.map((source) => (
              <div className="map-tool-ed-entry" key={source.id}>
                <LayerHead
                  title={source.name}
                  info={
                    source.featureCount +
                    ' 处空域分区' +
                    (source.truncated ? ' · 已达显示上限' : '')
                  }
                  visible={source.visible}
                  onToggle={() => overlays.toggleEd269(source.id)}
                />
                <button
                  className="map-tool-button danger"
                  type="button"
                  onClick={() => overlays.removeEd269(source.id)}
                >
                  移除
                </button>
              </div>
            ))}
          </div>

          {/* OpenAIP */}
          <div className="map-tool-item-row">
            <LayerHead
              title="全球航空参考图层（OpenAIP）"
              info={OPENAIP.attribution}
              visible={Boolean(openAip?.visible)}
              disabled={busy || !openAip}
              onToggle={(visible) =>
                openAip && void run(() => overlays.patchTile(openAip.id, { visible }))
              }
            />
            <p className="map-tool-hint">
              适合在海外多国飞行时参考机场与禁航区。{OPENAIP_REFERENCE_NOTICE}
            </p>
            <p className="map-tool-hint">{OPENAIP.licenseNotice}</p>
            <form className="map-tool-form" onSubmit={saveKey}>
              <label className="map-tool-field">
                个人访问密钥（OpenAIP）
                <input
                  name="openaip-key"
                  type="password"
                  autoComplete="new-password"
                  required
                  placeholder={
                    openAip?.requiresToken ? '已保存，重新填写即可更新' : '输入你的 OpenAIP 密钥'
                  }
                />
              </label>
              <p className="map-tool-hint">{AUTH_NOTICE}</p>
              <div className="map-tool-actions">
                <button className="map-tool-button primary" type="submit" disabled={busy}>
                  保存密钥
                </button>
                {openAip && (
                  <button
                    className="map-tool-button danger"
                    type="button"
                    disabled={busy}
                    onClick={() => void run(() => overlays.removeTile(openAip.id))}
                  >
                    移除密钥与图层
                  </button>
                )}
              </div>
            </form>
            {openAip?.visible && overlays.tileErrors[openAip.id] && (
              <p className="map-tool-feedback error" role="status">
                {overlays.tileErrors[openAip.id]}
              </p>
            )}
            {openAip && (
              <OpacityControl
                name="OpenAIP"
                opacity={openAip.opacity}
                busy={busy}
                onSave={(opacity) => void run(() => overlays.patchTile(openAip.id, { opacity }))}
              />
            )}
          </div>
        </div>
        </div>
      </AnimatedDisclosureBody>
    </section>
  );
}
