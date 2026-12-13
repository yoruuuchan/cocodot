// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, Check, ChevronDown, Copy, ExternalLink, Eye, EyeOff, KeyRound, Save, X } from 'lucide-react';
import { GITHUB_REPO_URL, type MapConfig } from '../api/types';
import {
  clearLocalAmapKeys,
  isNativeApp,
  loadLocalAmapConfig,
  saveLocalAmapConfig,
  type PreferredMapEngine,
} from '../local/amapKeys';
import { resetAmapSdkCache } from '../local/amapSdk';
import { GLASS_SPRING } from '../utils/glassOptics';
import { openExternalUrl } from '../utils/nativeBridge';
import { copyTextToClipboard } from '../utils/sharing';

interface AmapKeyGuideModalProps {
  open: boolean;
  isMobile: boolean;
  mapConfig: MapConfig | null;
  onConfigSaved?: () => void;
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
  onClose,
}: AmapKeyGuideModalProps) {
  const [webJsKey, setWebJsKey] = useState('');
  const [securityJsCode, setSecurityJsCode] = useState('');
  const [webServiceKey, setWebServiceKey] = useState('');
  const [keyVisible, setKeyVisible] = useState(false);
  const [preferredEngine, setPreferredEngine] = useState<PreferredMapEngine>('auto');
  const [guideOpen, setGuideOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const closeTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);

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
    setGuideOpen(!mapConfig?.sdk);
    setAdvancedOpen(false);
    setSavedNotice(false);
    setValidationError(null);
  }, [open, mapConfig?.sdk]);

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
    // Force clean AMap SDK reload so key/security code changes hot-switch without restarting.
    resetAmapSdkCache();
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
    setPreferredEngine('auto');
    clearLocalAmapKeys({ preferredEngine: 'auto' });
    resetAmapSdkCache();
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
          className={`modal-scrim ${isMobile ? 'bottom' : 'center'}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={onClose}
        >
          <motion.section
            className={`am-key-guide-sheet ${isMobile ? 'mobile' : 'desktop'}`}
            aria-label="高德地图配置"
            role="dialog"
            aria-modal="true"
            initial={isMobile ? { y: 48, opacity: 0 } : { scale: 0.96, opacity: 0 }}
            animate={isMobile ? { y: 0, opacity: 1 } : { scale: 1, opacity: 1 }}
            exit={isMobile ? { y: 40, opacity: 0 } : { scale: 0.96, opacity: 0 }}
            transition={GLASS_SPRING}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="am-feedback-head">
              <div className="am-feedback-title-wrap">
                <span className="am-feedback-ico">
                  <KeyRound size={17} strokeWidth={2} />
                </span>
                <h2 className="am-feedback-title">高德地图配置</h2>
              </div>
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

            <div className="am-key-guide-scroll">
              {isUsingAmap ? (
                <div className="am-card am-key-active-banner">
                  <span className="am-key-active-left">
                    <span className="ya-dot success" />
                    <span>已启用高德地图</span>
                  </span>
                  <button
                    type="button"
                    className="am-link-blue-btn"
                    onClick={handleSwitchToOpenMap}
                  >
                    切回开源底图
                  </button>
                </div>
              ) : (
                <div className="am-card am-key-active-banner">
                  <span className="am-key-active-left">
                    <span className="ya-dot primary" />
                    <span>当前使用 OpenFreeMap 开源矢量底图</span>
                  </span>
                </div>
              )}

              {validationError && (
                <p className="form-error-banner" role="alert">
                  <AlertTriangle size={14} strokeWidth={2} />
                  <span>{validationError}</span>
                </p>
              )}

              {/* Key & Security Code Form */}
              <div className="am-card am-key-form">
                <div className="am-key-form-head">
                  <span className="am-key-step-head">
                    <strong>Web 端 Key (JS API)</strong>
                  </span>
                  {hasSavedInput && (
                    <button
                      type="button"
                      className="am-link-blue-btn"
                      onClick={handleClearKeys}
                    >
                      清空
                    </button>
                  )}
                </div>

                <div className="am-key-secret-field">
                  <label className="am-feedback-field">
                    <span>Key</span>
                    <input
                      type={keyVisible ? 'text' : 'password'}
                      className="ya-input ya-mono"
                      placeholder="输入高德 Key"
                      autoComplete="off"
                      spellCheck={false}
                      value={webJsKey}
                      onChange={(e) => {
                        setWebJsKey(e.target.value);
                        if (validationError) setValidationError(null);
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className="am-key-reveal-btn"
                    aria-pressed={keyVisible}
                    aria-label={keyVisible ? '隐藏 Key' : '显示 Key'}
                    onClick={() => setKeyVisible((v) => !v)}
                  >
                    {keyVisible ? <EyeOff size={14} strokeWidth={2} /> : <Eye size={14} strokeWidth={2} />}
                    <span>{keyVisible ? '隐藏' : '显示'}</span>
                  </button>
                </div>

                <label className="am-feedback-field">
                  <span>安全密钥</span>
                  <input
                    type="password"
                    className="ya-input ya-mono"
                    placeholder="输入安全密钥"
                    value={securityJsCode}
                    onChange={(e) => {
                      setSecurityJsCode(e.target.value);
                      if (validationError) setValidationError(null);
                    }}
                  />
                </label>

                <button
                  type="button"
                  className="am-detail-primary-cta compact"
                  onClick={handlePrimarySave}
                >
                  {savedNotice ? <Check size={16} strokeWidth={2.4} /> : <Save size={15} strokeWidth={2.2} />}
                  <span>{savedNotice ? '已保存' : '保存并启用'}</span>
                </button>

                <p className="am-key-privacy-note">
                  仅保存在本机浏览器 / 设备本地，清空后可随时退回 OpenFreeMap 开源底图。
                </p>
              </div>

              {/* Collapsible key tutorial (expanded by default only when not yet configured) */}
              <div className="am-card am-key-advanced-card">
                <button
                  type="button"
                  className="am-key-advanced-toggle"
                  aria-expanded={guideOpen}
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
                  <div className="am-key-advanced-body">
                    <ol className="am-key-simple-list">
                      <li>登录高德开放平台并完成个人实名认证</li>
                      <li>进入「我的应用」→「创建新应用」</li>
                      <li>
                        点「添加 Key」，平台选 <strong>Web 端 (JS API)</strong>，复制{' '}
                        <strong>Key</strong> 和 <strong>安全密钥</strong>
                      </li>
                    </ol>
                    <a
                      href="https://lbs.amap.com/"
                      target="_blank"
                      rel="noreferrer noopener"
                      className="am-key-portal-btn"
                      onClick={(e) => handleOpenLink(e, 'https://lbs.amap.com/')}
                    >
                      <span>前往高德开放平台</span>
                      <ExternalLink size={14} strokeWidth={2.1} />
                    </a>
                  </div>
                )}
              </div>

              {/* Collapsible developer-oriented advanced options */}
              <div className="am-card am-key-advanced-card">
                <button
                  type="button"
                  className="am-key-advanced-toggle"
                  aria-expanded={advancedOpen}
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
                  <div className="am-key-advanced-body">
                    <div className="am-key-adv-section">
                      <div className="am-key-adv-head">
                        <h4 className="am-key-adv-title">底图渲染引擎</h4>
                      </div>
                      <div className="am-engine-pills">
                        {(
                          [
                            { id: 'auto', label: '自动' },
                            { id: 'open', label: '开源矢量底图' },
                            { id: 'amap', label: '仅高德 JS API' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            className={`am-chip ${preferredEngine === opt.id ? 'selected' : ''}`}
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
                        自动模式下填写个人高德 Key 后立即热切高德，清空或选「开源矢量底图」时使用 OpenFreeMap。
                      </p>
                    </div>

                    <div className="am-key-adv-section">
                      <div className="am-key-adv-head">
                        <h4 className="am-key-adv-title">Web 服务 Key</h4>
                        <span className="am-key-adv-tag">仅安卓端原生直连</span>
                      </div>
                      <input
                        type="text"
                        className="am-flat-input ya-mono"
                        placeholder="高德「Web 服务」平台 Key（纯网页端留空）"
                        aria-label="高德 Web 服务 Key"
                        value={webServiceKey}
                        onChange={(e) => setWebServiceKey(e.target.value)}
                      />
                      <p className="am-key-field-hint">
                        用于 POI 搜索、逆地理编码与实时算路。
                      </p>
                      <button
                        type="button"
                        className="am-key-adv-save-btn"
                        onClick={handleAdvancedSave}
                      >
                        保存高级配置
                      </button>
                    </div>

                    <div className="am-key-adv-section">
                      <div className="am-key-adv-head">
                        <h4 className="am-key-adv-title">自部署服务端环境变量</h4>
                      </div>
                      <p className="am-key-field-hint">
                        私有自部署写入后端 .env 即生效；公开 Demo 默认关闭服务端代理，由访客在本机按需自填 Key。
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
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
