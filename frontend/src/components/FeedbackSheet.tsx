// SPDX-License-Identifier: AGPL-3.0-only
import { type FormEvent, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { CheckCircle2, ExternalLink, Send, X } from 'lucide-react';
import { ApiClientError, api, getFriendlyErrorMessage } from '../api/client';
import { GITHUB_REPO_URL } from '../api/types';
import { GLASS_SPRING } from '../utils/glassOptics';
import { useDismissibleSheet } from './mobile/useDismissibleSheet';
import '../styles/v14-apple-sheets.css';

interface FeedbackSheetProps {
  open: boolean;
  isMobile: boolean;
  contextHint?: string;
  onClose: () => void;
}

type SubmitState = 'idle' | 'submitting' | 'success' | 'error';

/**
 * Anti-abuse email feedback sheet mirroring yoruuuchan/is-ai-down:
 * - Never exposes recipient email address in client bundle
 * - Includes hidden honeypot (_trap) field + client-side validation
 * - Handles backend IP rate limiting (429) and disposable email rejection gracefully
 */
export function FeedbackSheet({ open, isMobile, contextHint, onClose }: FeedbackSheetProps) {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [trap, setTrap] = useState('');
  const [state, setState] = useState<SubmitState>('idle');
  const [errorText, setErrorText] = useState('');
  const reduceMotion = useReducedMotion();
  const sheetRef = useRef<HTMLElement | null>(null);

  const resetAndClose = () => {
    setState('idle');
    setErrorText('');
    onClose();
  };

  const dismiss = useDismissibleSheet({
    enabled: open && isMobile,
    onClose: resetAndClose,
    scrollRef: sheetRef,
  });

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state === 'submitting') return;

    const cleanEmail = email.trim();
    const cleanMsg = message.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setErrorText('请填写有效的邮箱');
      setState('error');
      return;
    }
    if (cleanMsg.length < 5) {
      setErrorText('问题描述请至少填写 5 个字');
      setState('error');
      return;
    }

    setState('submitting');
    setErrorText('');
    const fullMessage = contextHint ? `[关联页面：${contextHint}]\n${cleanMsg}` : cleanMsg;

    try {
      await api.submitFeedback({
        email: cleanEmail,
        message: fullMessage,
        _trap: trap,
      });
      setEmail('');
      setMessage('');
      setTrap('');
      setState('success');
    } catch (error) {
      setState('error');
      if (error instanceof ApiClientError) {
        if (error.status === 429) {
          setErrorText('提交过于频繁，请稍后再试');
        } else if (error.status === 404 || error.status === 405) {
          setErrorText('反馈邮件后端尚未启用，可先通过下方 GitHub Issues 提交');
        } else {
          setErrorText(getFriendlyErrorMessage(error, '提交失败，请检查填写内容'));
        }
      } else {
        setErrorText(getFriendlyErrorMessage(error, '提交失败，请稍后重试'));
      }
    }
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className={`modal-scrim am-feedback-scrim ${isMobile ? 'bottom v14-dismissible-scrim' : 'center'}`}
          style={dismiss.scrimStyle}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0.01 : 0.16 }}
          onClick={resetAndClose}
        >
          <motion.section
            ref={sheetRef}
            className={`am-feedback-sheet ${isMobile ? 'mobile' : 'desktop'}`}
            role="dialog"
            aria-modal="true"
            aria-label="报告问题"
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
                className="v14-sheet-grabber"
                aria-label="收起报告问题"
                {...dismiss.grabberProps}
              >
                <span className="am-grabber-bar" aria-hidden="true" />
              </button>
            )}
            <div className="am-sheet-modal-head v14-sheet-drag-header" {...dismiss.headerProps}>
              <div className="am-sheet-modal-title">
                <h3>报告问题</h3>
              </div>
              <button
                type="button"
                className="am-circle-close"
                data-glass-tier="dew"
                onClick={resetAndClose}
                aria-label="关闭反馈弹窗"
              >
                <X size={17} strokeWidth={2.2} />
              </button>
            </div>

            {state === 'success' ? (
              <div className="am-feedback-success">
                <CheckCircle2 size={36} strokeWidth={1.75} className="am-feedback-ok-ico" />
                <h4>已收到你的反馈</h4>
                <p>感谢反馈，我们会尽快查看并回复到你的邮箱。</p>
                <button type="button" className="ya-btn ya-btn-primary" onClick={resetAndClose}>
                  完成
                </button>
              </div>
            ) : (
              <form className="am-feedback-form" onSubmit={handleSubmit}>
                <label className="am-feedback-field">
                  <span>邮箱</span>
                  <input
                    type="email"
                    name="email"
                    className="ya-input"
                    required
                    autoComplete="email"
                    placeholder="your@email.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </label>

                <label className="am-feedback-field">
                  <span>问题描述</span>
                  <textarea
                    name="message"
                    className="ya-textarea"
                    required
                    minLength={5}
                    maxLength={2000}
                    rows={4}
                    placeholder="描述遇到的问题"
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                  />
                </label>

                {/* Anti-bot honeypot field (invisible to humans) */}
                <input
                  type="text"
                  name="_trap"
                  value={trap}
                  onChange={(e) => setTrap(e.target.value)}
                  tabIndex={-1}
                  autoComplete="off"
                  aria-hidden="true"
                  className="am-honeypot"
                />

                {state === 'error' && errorText && (
                  <p className="form-error-banner" role="alert">
                    {errorText}
                  </p>
                )}

                <button
                  type="submit"
                  className="ya-btn ya-btn-primary am-feedback-submit"
                  disabled={state === 'submitting'}
                >
                  {state === 'submitting' ? (
                    <span className="ya-breathe" />
                  ) : (
                    <Send size={15} strokeWidth={2} />
                  )}
                  <span>{state === 'submitting' ? '发送中…' : '发送反馈'}</span>
                </button>

                <div className="am-feedback-foot">
                  <a
                    href={`${GITHUB_REPO_URL}/issues/new`}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="am-feedback-gh-link"
                  >
                    <span>去 GitHub 提 Issue</span>
                    <ExternalLink size={12} strokeWidth={2} />
                  </a>
                </div>
              </form>
            )}
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
