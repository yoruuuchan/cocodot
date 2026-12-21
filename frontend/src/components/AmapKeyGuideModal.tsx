// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { AlertTriangle, Check, ChevronDown, Copy, ExternalLink, Eye, EyeOff, X } from 'lucide-react';
import { GITHUB_REPO_URL, type MapConfig } from '../api/types';
import {
  clearLocalAmapKeys,
  isNativeApp,
  loadLocalAmapConfig,
  saveLocalAmapConfig,
  type PreferredMapEngine,
} from '../local/amapKeys';
import { resetAmapMcpSession } from '../local/amapMcp';
import { resetAmapSdkCache } from '../local/amapSdk';
import { GLASS_SPRING } from '../utils/glassOptics';
import { openExternalUrl } from '../utils/nativeBridge';
import { copyTextToClipboard } from '../utils/sharing';
import { useDismissibleSheet } from './mobile/useDismissibleSheet';
import '../styles/v14-apple-sheets.css';

export const AMAP_PRIVACY_POLICY_URL = 'https://lbs.amap.com/pages/privacy/';

interface AmapKeyGuideModalProps {
  open: boolean;
  isMobile: boolean;
  mapConfig: MapConfig | null;
  onConfigSaved?: () => void;
  onOpenPrivacy?: () => void;
  onClose: () => void;
}

const ENV_SNIPPET = `URBEX_AMAP_JS_KEY=你的_Web端_JS_API_Key
URBEX_AMAP_JS_SECURITY_CODE=你的_Web端_安全密钥_jscode
URBEX_AMAP_WEB_SERVICE_KEY=你的_Web服务_Key`;

export function AmapKeyGuideModal({
  open,
  isMobile,
  mapConfig,
  onConfigSaved,
  onOpenPrivacy,
  onClose,
}: AmapKeyGuideModalProps) {
  const [webJsKey, setWebJsKey] = useState('');
  const [securityJsCode, setSecurityJsCode] = useState('');
  const [webServiceKey, setWebServiceKey] = useState('');
  const [keyVisible, setKeyVisible] = useState(false);
  const [securityCodeVisible, setSecurityCodeVisible] = useState(false);
  const [preferredEngine, setPreferredEngine] = useState<PreferredMapEngine>('auto');
  const [guideOpen, setGuideOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const closeTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const errorRef = useRef<HTMLParagraphElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const reduceMotion = useReducedMotion();
  const dismiss = useDismissibleSheet({
    enabled: open && isMobile,
    onClose,
    scrollRef,
  });
  const titleId = useId();
  const guideId = useId();
  const advancedId = useId();

  const clearPendingCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearPendingCloseTimer();
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!open) {
      clearPendingCloseTimer();
      return;
    }
    const cfg = loadLocalAmapConfig();
    setWebJsKey(cfg.webJsKey);
    setSecurityJsCode(cfg.securityJsCode);
    setWebServiceKey(cfg.webServiceKey);
    setPreferredEngine(cfg.preferredEngine);
    setKeyVisible(false);
    setSecurityCodeVisible(false);
    setGuideOpen(!mapConfig?.sdk);
    setAdvancedOpen(false);
    setSavedNotice(false);
    setValidationError(null);
  }, [open, mapConfig?.sdk]);

  useEffect(() => {
    if (validationError) errorRef.current?.scrollIntoView({ block: 'nearest' });
  }, [validationError]);

  const commitSave = (
    nextEngine: PreferredMapEngine,
    trimmedKey: string,
    trimmedCode: string,
    trimmedWebServiceKey: string,
  ) => {
    setValidationError(null);
    setPreferredEngine(nextEngine);
    saveLocalAmapConfig({
      webJsKey: trimmedKey,
      securityJsCode: trimmedCode,
      webServiceKey: trimmedWebServiceKey,
      preferredEngine: nextEngine,
    });
    // Force clean AMap SDK & MCP session reload so key/security code changes hot-switch without restarting.
    resetAmapSdkCache();
    resetAmapMcpSession();
    setSavedNotice(true);
    onConfigSaved?.();
    clearPendingCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setSavedNotice(false);
      onClose();
    }, 650);
  };

  const handlePrimarySave = () => {
    const trimmedKey = webJsKey.trim();
    const trimmedCode = securityJsCode.trim();
    const trimmedWebSvc = webServiceKey.trim();
    if ((trimmedKey && !trimmedCode) || (!trimmedKey && trimmedCode)) {
      setValidationError('高德 Web 端 Key 和安全密钥需成对填写');
      return;
    }
    if (!trimmedKey && !trimmedCode && preferredEngine === 'amap') {
      setValidationError('已选择「仅高德 JS API」，请填写 Key 与安全密钥，或在高级选项改回开源底图');
      return;
    }
    // Primary "保存并启用" enables AMap when credentials are provided, or falls back to open map if empty.
    const nextEngine: PreferredMapEngine =
      trimmedKey && trimmedCode
        ? preferredEngine === 'amap'
          ? 'amap'
          : 'auto'
        : preferredEngine;
    commitSave(nextEngine, trimmedKey, trimmedCode, trimmedWebSvc);
  };

  const handleAdvancedSave = () => {
    const trimmedKey = webJsKey.trim();
    const trimmedCode = securityJsCode.trim();
    const trimmedWebSvc = webServiceKey.trim();
    if (preferredEngine === 'amap' && (!trimmedKey || !trimmedCode)) {
      setValidationError('选择「仅高德 JS API」时请先填写高德 Web 端 Key 和安全密钥');
      return;
    }
    if ((trimmedKey && !trimmedCode) || (!trimmedKey && trimmedCode)) {
      setValidationError('高德 Web 端 Key 和安全密钥需成对填写');
      return;
    }
    // Strictly preserve the chosen engine without silently overwriting 'open' back to 'auto'.
    commitSave(preferredEngine, trimmedKey, trimmedCode, trimmedWebSvc);
  };

  const handleSwitchToOpenMap = () => {
    commitSave('open', webJsKey.trim(), securityJsCode.trim(), webServiceKey.trim());
  };

  const handleClearKeys = () => {
    clearPendingCloseTimer();
    setValidationError(null);
    setWebJsKey('');
    setSecurityJsCode('');
    setWebServiceKey('');
    setKeyVisible(false);
    setSecurityCodeVisible(false);
    setPreferredEngine('auto');
    clearLocalAmapKeys({ preferredEngine: 'auto' });
    resetAmapSdkCache();
    resetAmapMcpSession();
    onConfigSaved?.();
  };

  const handleCopySnippet = async () => {
    const ok = await copyTextToClipboard(ENV_SNIPPET);
    if (ok) {
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopied(false);
      }, 1800);
    }
  };

  const handleOpenLink = (event: React.MouseEvent<HTMLAnchorElement>, url: string) => {
    if (!isNativeApp()) return;
    event.preventDefault();
    void openExternalUrl(url);
  };

  const hasSavedInput = Boolean(webJsKey.trim() || securityJsCode.trim() || webServiceKey.trim());
  const isUsingAmap = Boolean(mapConfig?.sdk);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className={`modal-scrim ${isMobile ? 'bottom v14-dismissible-scrim' : 'center'}`}
          style={dismiss.scrimStyle}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0.01 : 0.16 }}
          onClick={onClose}
        >
          <motion.section
            className={`am-key-guide-sheet ${isMobile ? 'mobile' : 'desktop'}`}
            aria-labelledby={titleId}
            role="dialog"
            aria-modal="true"
            style={dismiss.sheetStyle}
            transformTemplate={isMobile ? dismiss.sheetTransformTemplate : undefined}
            initial={
              reduceMotion
                ? { opacity: 0 }
                : isMobile
                  ? { y: 64, opacity: 0 }
                  : { scale: 0.96, opacity: 0 }
            }
            animate={isMobile ? { y: 0, opacity: 1 } : { scale: 1, opacity: 1 }}
            exit={
              reduceMotion
                ? { opacity: 0 }
                : isMobile
                  ? { y: 56, opacity: 0 }
                  : { scale: 0.96, opacity: 0 }
            }
            transition={GLASS_SPRING}
            onClick={(e) => e.stopPropagation()}
          >
            {isMobile && (
              <button
                className="am-key-grabber v14-sheet-grabber"
                aria-label="收起高德地图设置"
                {...dismiss.grabberProps}
              >
                <span className="am-grabber-bar" aria-hidden="true" />
              </button>
            )}
            <div className="settings-head am-key-head v14-sheet-drag-header" {...dismiss.headerProps}>
              <h2 id={titleId} className="settings-title">高德地图设置</h2>
              <button
                type="button"
                className="am-circle-close"
                data-glass-tier="dew"
                onClick={onClose}
                aria-label="关闭窗口"
              >
                <X size={18} strokeWidth={2.2} />
              </button>
            </div>

            <div ref={scrollRef} className="am-key-guide-scroll">
              <div className="am-card am-key-panel">
                <div className="am-key-active-banner">
                  <span className="am-key-active-left">
                    <span className={isUsingAmap ? 'ya-dot success' : 'ya-dot neutral'} aria-hidden="true" />
                    <span>{isUsingAmap ? '已启用高德地图' : '当前使用开源底图'}</span>
                  </span>
                  {isUsingAmap && (
                    <button
                      type="button"
                      className="am-key-text-button"
                      onClick={handleSwitchToOpenMap}
                    >
                      切回开源底图
                    </button>
                  )}
                </div>
                <form
                  className="am-key-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    handlePrimarySave();
                  }}
                >
                  <KeyInput
                    label="Web 端 Key"
                    toggleLabel="Key"
                    placeholder="粘贴高德 Web 端 Key"
                    value={webJsKey}
                    visible={keyVisible}
                    onToggle={() => setKeyVisible((value) => !value)}
                    onChange={(value) => {
                      setWebJsKey(value);
                      setValidationError(null);
                    }}
                  />
                  <KeyInput
                    label="安全密钥"
                    placeholder="粘贴安全密钥"
                    value={securityJsCode}
                    visible={securityCodeVisible}
                    onToggle={() => setSecurityCodeVisible((value) => !value)}
                    onChange={(value) => {
                      setSecurityJsCode(value);
                      setValidationError(null);
                    }}
                  />
                  {validationError && (
                    <p ref={errorRef} className="am-key-error" role="alert">
                      <AlertTriangle size={14} strokeWidth={2} aria-hidden="true" />
                      <span>{validationError}</span>
                    </p>
                  )}
                  <p className="am-key-consent-note">
                    保存高德 Key 即表示你已阅读并同意应用内
                    {onOpenPrivacy ? (
                      <button
                        type="button"
                        className="am-key-inline-link"
                        onClick={() => {
                          onClose();
                          onOpenPrivacy();
                        }}
                      >
                        《隐私说明》
                      </button>
                    ) : (
                      <a
                        href={`${import.meta.env.BASE_URL}legal/PRIVACY.md`}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="am-key-inline-link"
                      >
                        《隐私说明》
                      </a>
                    )}
                    与高德软件有限公司的
                    <a
                      href={AMAP_PRIVACY_POLICY_URL}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="am-key-inline-link"
                      onClick={(e) => handleOpenLink(e, AMAP_PRIVACY_POLICY_URL)}
                    >
                      《高德地图开放平台隐私权政策》
                    </a>
                    。
                  </p>
                  <button type="submit" className="ya-btn v13-settings-primary">
                    {savedNotice && <Check size={16} strokeWidth={2.2} aria-hidden="true" />}
                    <span>{savedNotice ? '已保存' : '保存并启用'}</span>
                  </button>
                  <div className="am-key-form-note">
                    <p className="am-key-privacy-note">仅存于当前设备，随时可清空切回开源底图。</p>
                    {hasSavedInput && (
                      <button type="button" className="am-key-text-button" onClick={handleClearKeys}>
                        清空
                      </button>
                    )}
                  </div>
                </form>
              </div>

              <div className="am-card am-key-panel">
                <div className="am-key-disclosure">
                  <button
                    type="button"
                    className="am-key-advanced-toggle"
                    aria-expanded={guideOpen}
                    aria-controls={guideId}
                    onClick={() => setGuideOpen((v) => !v)}
                  >
                    <span>如何获取 Key</span>
                    <ChevronDown
                      size={16}
                      strokeWidth={2}
                      className={`am-key-advanced-chevron ${guideOpen ? 'open' : ''}`}
                    />
                  </button>

                  {guideOpen && (
                    <div id={guideId} className="am-key-advanced-body am-key-tutorial">
                      <ol className="am-key-simple-list" role="list">
                        {[
                          '登录高德开放平台，完成个人认证。',
                          '新建应用，添加 Key 时选择「Web 端 (JS API)」。',
                          '复制 Key 和安全密钥，粘贴到上方对应的输入框。',
                        ].map((step, index) => (
                          <li key={step}>
                            <span className="am-key-step-num" aria-hidden="true">{index + 1}</span>
                            <span>{step}</span>
                          </li>
                        ))}
                      </ol>
                      <a
                        href="https://lbs.amap.com/"
                        target="_blank"
                        rel="noreferrer noopener"
                        className="ya-btn v13-settings-secondary"
                        onClick={(e) => handleOpenLink(e, 'https://lbs.amap.com/')}
                      >
                        <span>前往高德开放平台</span>
                        <ExternalLink size={14} strokeWidth={2.1} />
                      </a>
                    </div>
                  )}
                </div>

                <div className="am-key-disclosure">
                  <button
                    type="button"
                    className="am-key-advanced-toggle"
                    aria-expanded={advancedOpen}
                    aria-controls={advancedId}
                    onClick={() => setAdvancedOpen((v) => !v)}
                  >
                    <span>高级选项</span>
                    <ChevronDown
                      size={16}
                      strokeWidth={2}
                      className={`am-key-advanced-chevron ${advancedOpen ? 'open' : ''}`}
                    />
                  </button>

                  {advancedOpen && (
                    <div id={advancedId} className="am-key-advanced-body">
                      <div className="am-key-adv-section">
                        <div className="am-key-adv-head">
                          <h3 className="am-key-adv-title">底图引擎</h3>
                        </div>
                        <div className="am-engine-pills">
                          {(
                            [
                              { id: 'auto', label: '自动' },
                              { id: 'open', label: '开源底图' },
                              { id: 'amap', label: '仅高德 JS API' },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              className={`am-chip ${preferredEngine === opt.id ? 'selected' : ''}`}
                              aria-pressed={preferredEngine === opt.id}
                              onClick={() => {
                                setPreferredEngine(opt.id);
                                if (validationError) setValidationError(null);
                              }}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                        <p className="am-key-field-hint">
                          自动模式优先使用已配置的高德地图，也可以手动选用开源底图。
                        </p>
                      </div>

                      <div className="am-key-adv-section">
                        <div className="am-key-adv-head">
                          <h3 className="am-key-adv-title">Web 服务 Key</h3>
                          <span className="am-key-adv-tag">可选 · 解锁高德 MCP 天气与周边</span>
                        </div>
                        <input
                          type="text"
                          className="am-flat-input ya-mono"
                          placeholder="粘贴高德 Web 服务 Key"
                          aria-label="高德 Web 服务 Key"
                          autoComplete="off"
                          spellCheck={false}
                          value={webServiceKey}
                          onChange={(e) => setWebServiceKey(e.target.value)}
                        />
                        <p className="am-key-field-hint">
                          填完即自动启用高德 MCP（实时天气、周边好店发现与地点校对），无需另填 MCP Key；同时也用于地点搜索、地址反查与算路。
                        </p>
                        <button
                          type="button"
                          className="ya-btn v13-settings-secondary"
                          onClick={handleAdvancedSave}
                        >
                          保存高级配置
                        </button>
                      </div>

                      <div className="am-key-adv-section">
                        <div className="am-key-adv-head">
                          <h3 className="am-key-adv-title">自部署配置</h3>
                        </div>
                        <p className="am-key-field-hint">
                          自己搭建服务器时，可把下面的示例复制到服务端的 .env 文件。
                        </p>
                        <div className="am-code-card am-key-adv-code">
                          <div className="am-code-head">
                            <span className="ya-mono">.env</span>
                            <button
                              type="button"
                              className="am-code-copy"
                              onClick={() => void handleCopySnippet()}
                            >
                              {copied ? <Check size={13} /> : <Copy size={13} />}
                              <span>{copied ? '已复制' : '复制'}</span>
                            </button>
                          </div>
                          <pre className="am-code-pre ya-mono">{ENV_SNIPPET}</pre>
                        </div>
                        <a
                          href={`${GITHUB_REPO_URL}/blob/main/docs/amap-key-guide.md`}
                          target="_blank"
                          rel="noreferrer noopener"
                          className="am-inline-link am-key-doc-link"
                          onClick={(e) =>
                            handleOpenLink(e, `${GITHUB_REPO_URL}/blob/main/docs/amap-key-guide.md`)
                          }
                        >
                          <span>查看开发者接入文档</span>
                          <ExternalLink size={13} strokeWidth={2} />
                        </a>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function KeyInput({
  label,
  toggleLabel = label,
  placeholder,
  value,
  visible,
  onToggle,
  onChange,
}: {
  label: string;
  toggleLabel?: string;
  placeholder: string;
  value: string;
  visible: boolean;
  onToggle: () => void;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="am-key-field">
      <label htmlFor={id}>{label}</label>
      <div className="am-key-input-wrap">
        <input
          id={id}
          type={visible ? 'text' : 'password'}
          className="am-key-input ya-mono"
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
        <button
          type="button"
          className="am-key-eye"
          aria-pressed={visible}
          aria-controls={id}
          aria-label={visible ? `隐藏 ${toggleLabel}` : `显示 ${toggleLabel}`}
          onClick={onToggle}
        >
          {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
        </button>
      </div>
    </div>
  );
}
