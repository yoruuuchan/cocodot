// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowRight, HardDrive, Layers, ShieldCheck } from 'lucide-react';
import { motion, useReducedMotion, useSpring, useTransform, type MotionStyle } from 'motion/react';
import { GLASS_SPRING } from '../utils/glassOptics';
import {
  getTourBounds,
  measureTourAnchor,
  ONBOARDING_STEPS,
  placeTourCard,
  type OnboardingMobileSnap,
  type OnboardingStatus,
  type TourPlacement,
  type TourSpotlight,
} from '../utils/onboarding';
import '../styles/v13-onboarding.css';

interface OnboardingTourProps {
  isMobile: boolean;
  onMobileSnapRequest: (snap: OnboardingMobileSnap) => void;
  onFinish: (status: OnboardingStatus) => void;
  onConfigureAmap: () => void;
}

interface TourLayout {
  placement: TourPlacement;
  spotlight: TourSpotlight | null;
}

const WELCOME_FEATURES = [
  { icon: Layers, label: '开源底图即用，可配高德 Key' },
  { icon: HardDrive, label: '本机存储，离线与 ZIP 备份' },
  { icon: ShieldCheck, label: '脱敏海报分享，合规飞行空域速查' },
];

export function OnboardingTour({
  isMobile,
  onMobileSnapRequest,
  onFinish,
  onConfigureAmap,
}: OnboardingTourProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [layout, setLayout] = useState<TourLayout | null>(null);
  const step = ONBOARDING_STEPS[stepIndex - 1];
  const lastStep = stepIndex === ONBOARDING_STEPS.length;
  const reducedMotion = useReducedMotion();
  const cardX = useSpring(0, GLASS_SPRING);
  const cardY = useSpring(0, GLASS_SPRING);
  const cardXCss = useTransform(cardX, (x) => x + 'px');
  const cardYCss = useTransform(cardY, (y) => y + 'px');
  const hasPositioned = useRef(false);
  const id = useId();
  const titleId = id + '-title';
  const descId = id + '-description';
  const maskId = id + '-mask';
  const holeId = id + '-hole';
  const overlayRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const positioned = layout !== null;

  useLayoutEffect(() => {
    const previousFocus = document.activeElement;
    const appRoot = document.getElementById('root');
    const wasInert = appRoot?.inert ?? false;
    if (appRoot) appRoot.inert = true;
    return () => {
      if (appRoot) appRoot.inert = wasInert;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, []);

  useLayoutEffect(() => {
    if (isMobile && step) onMobileSnapRequest(step.mobileSnap);
  }, [isMobile, onMobileSnapRequest, step]);

  useLayoutEffect(() => {
    const overlay = overlayRef.current;
    const card = cardRef.current;
    if (!overlay || !card) return;

    const visualViewport = window.visualViewport;
    const sheet = isMobile && step ? document.querySelector('.am-home-sheet') : null;
    let frame: number | null = null;

    const requestMeasure = () => {
      if (frame !== null) return;
      frame = window.requestAnimationFrame(() => {
        frame = null;
        const viewport = {
          x: visualViewport?.offsetLeft ?? 0,
          y: visualViewport?.offsetTop ?? 0,
          width: visualViewport?.width ?? window.innerWidth,
          height: visualViewport?.height ?? window.innerHeight,
        };
        const safeArea = getComputedStyle(overlay);
        const bounds = getTourBounds(viewport, {
          top: Number.parseFloat(safeArea.paddingTop),
          right: Number.parseFloat(safeArea.paddingRight),
          bottom: Number.parseFloat(safeArea.paddingBottom),
          left: Number.parseFloat(safeArea.paddingLeft),
        });
        overlay.style.setProperty('--tour-left', bounds.x + 'px');
        overlay.style.setProperty('--tour-top', bounds.y + 'px');
        overlay.style.setProperty('--tour-right', bounds.x + bounds.width + 'px');
        overlay.style.setProperty('--tour-bottom', bounds.y + bounds.height + 'px');

        // A snap translates the whole sheet without resizing its controls.
        if (sheet?.classList.contains('is-moving')) return;
        const spotlight = step ? measureTourAnchor(step.anchor, viewport) : null;
        const placement = placeTourCard(
          bounds,
          { width: card.offsetWidth, height: card.offsetHeight },
          spotlight,
        );
        if (!hasPositioned.current || reducedMotion) {
          cardX.jump(placement.x);
          cardY.jump(placement.y);
        } else {
          cardX.set(placement.x);
          cardY.set(placement.y);
        }
        hasPositioned.current = true;
        setLayout({ placement, spotlight });
      });
    };

    const sizeObserver = new ResizeObserver(requestMeasure);
    sizeObserver.observe(overlay);
    sizeObserver.observe(card);

    // A resize can rebase the drawer through transforms after the viewport event has fired.
    // Wait for its existing spring to settle before reading the translated controls.
    const positionObserver = new MutationObserver(() => {
      if (!sheet?.classList.contains('is-moving')) requestMeasure();
    });
    const positionAttributes = { attributeFilter: ['class', 'style'] };
    if (sheet) positionObserver.observe(sheet, positionAttributes);
    if (step) {
      for (const element of document.querySelectorAll('[data-tour="' + step.anchor + '"]')) {
        sizeObserver.observe(element);
        positionObserver.observe(element, positionAttributes);
      }
    }

    window.addEventListener('resize', requestMeasure);
    visualViewport?.addEventListener('resize', requestMeasure);
    visualViewport?.addEventListener('scroll', requestMeasure);
    requestMeasure();
    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      window.removeEventListener('resize', requestMeasure);
      visualViewport?.removeEventListener('resize', requestMeasure);
      visualViewport?.removeEventListener('scroll', requestMeasure);
      sizeObserver.disconnect();
      positionObserver.disconnect();
    };
  }, [cardX, cardY, isMobile, reducedMotion, step]);

  useLayoutEffect(() => {
    if (!positioned) return;
    cardRef.current?.scrollTo({ top: 0 });
    headingRef.current?.focus({ preventScroll: true });
  }, [positioned, stepIndex]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onFinish('skipped');
        return;
      }
      if (
        (event.key === 'ArrowLeft' || event.key === 'ArrowRight') &&
        !event.altKey && !event.ctrlKey && !event.metaKey
      ) {
        event.preventDefault();
        const delta = event.key === 'ArrowLeft' ? -1 : 1;
        setStepIndex((index) => Math.max(0, Math.min(ONBOARDING_STEPS.length, index + delta)));
        return;
      }
      if (event.key !== 'Tab') return;

      const buttons = Array.from(cardRef.current?.querySelectorAll('button') ?? []);
      const focused = buttons.findIndex((button) => button === document.activeElement);
      if (focused === -1 || (event.shiftKey ? focused === 0 : focused === buttons.length - 1)) {
        event.preventDefault();
        const next = event.shiftKey ? buttons.at(-1) : buttons[0];
        next?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onFinish]);

  const placement = layout?.placement;
  const spotlight = layout?.spotlight;
  const slide = reducedMotion ? { duration: 0 } : GLASS_SPRING;
  const frameStyle = {
    '--tour-x': cardXCss,
    '--tour-y': cardYCss,
    visibility: positioned ? 'visible' : 'hidden',
  } satisfies MotionStyle & Record<'--tour-x' | '--tour-y', typeof cardXCss>;

  const startOrAdvance = () => {
    if (lastStep) onFinish('completed');
    else setStepIndex(stepIndex + 1);
  };

  return createPortal(
    <div ref={overlayRef} className="cocodot-tour">
      <motion.svg
        className="cocodot-tour__shade"
        aria-hidden="true"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: reducedMotion ? 0 : 0.18 }}
      >
        {spotlight && (
          <defs>
            <motion.rect
              id={holeId}
              initial={false}
              animate={{
                attrX: spotlight.x,
                attrY: spotlight.y,
                width: spotlight.width,
                height: spotlight.height,
                rx: spotlight.radius,
              }}
              transition={slide}
            />
            <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="100%" height="100%">
              <rect width="100%" height="100%" fill="white" />
              <use href={'#' + holeId} fill="black" />
            </mask>
          </defs>
        )}
        <rect
          className="cocodot-tour__dim"
          width="100%"
          height="100%"
          mask={spotlight ? 'url(#' + maskId + ')' : undefined}
        />
        {spotlight && <use href={'#' + holeId} className="cocodot-tour__rim" fill="none" />}
      </motion.svg>

      <motion.div
        className="cocodot-tour__frame"
        data-mobile={isMobile || undefined}
        data-welcome={!step || undefined}
        style={frameStyle}
      >
        {placement && placement.side !== 'center' && (
          <span
            aria-hidden="true"
            className="cocodot-tour__pointer"
            data-side={placement.side}
            style={
              placement.side === 'top' || placement.side === 'bottom'
                ? { left: placement.arrowOffset }
                : { top: placement.arrowOffset }
            }
          />
        )}

        <section
          ref={cardRef}
          className="cocodot-tour__card ya-glass-strong"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={descId}
        >
          {step ? (
            <>
              <div className="cocodot-tour__status">
                <span
                  className="cocodot-tour__progress"
                  role="img"
                  aria-label={'导览第 ' + (stepIndex + 1) + ' 步，共 ' + (ONBOARDING_STEPS.length + 1) + ' 步'}
                >
                  {ONBOARDING_STEPS.map(({ anchor }, index) => (
                    <span
                      key={anchor}
                      aria-hidden="true"
                      className={index === stepIndex - 1 ? 'is-current' : undefined}
                    />
                  ))}
                </span>
                <button
                  type="button"
                  className="ya-btn ya-btn-ghost cocodot-tour__quiet"
                  onClick={() => onFinish('skipped')}
                >
                  跳过
                </button>
              </div>
              <div className="cocodot-tour__copy">
                <h2 ref={headingRef} id={titleId} tabIndex={-1}>{step.title}</h2>
                <p id={descId}>{isMobile ? step.mobileDescription ?? step.description : step.description}</p>
              </div>
              <div className="cocodot-tour__actions">
                <button
                  type="button"
                  className="ya-btn ya-btn-ghost cocodot-tour__quiet"
                  onClick={() => setStepIndex(stepIndex - 1)}
                >
                  上一步
                </button>
                <div className="cocodot-tour__forward">
                  {lastStep && (
                    <button
                      type="button"
                      className="ya-btn ya-btn-secondary cocodot-tour__configure"
                      onClick={onConfigureAmap}
                    >
                      去配置高德 Key
                    </button>
                  )}
                  <button type="button" className="ya-btn ya-btn-primary" onClick={startOrAdvance}>
                    {lastStep ? '开始探索' : '下一步'}
                    {!lastStep && <ArrowRight size={15} strokeWidth={1.75} aria-hidden="true" />}
                  </button>
                </div>
              </div>
            </>
          ) : (
            <>
              <img className="cocodot-tour__icon" src="/icons/app-icon-glass.png" width={64} height={64} alt="" />
              <div className="cocodot-tour__copy">
                <h2 ref={headingRef} id={titleId} tabIndex={-1}>欢迎来到 CocoDot</h2>
                <p id={descId}>收藏你的城市探索点位，顺路规划行程，安心留存每一次出发。</p>
              </div>
              <ul className="cocodot-tour__features">
                {WELCOME_FEATURES.map(({ icon: Icon, label }) => (
                  <li key={label}>
                    <Icon size={17} strokeWidth={1.75} aria-hidden="true" />
                    <span>{label}</span>
                  </li>
                ))}
              </ul>
              <div className="cocodot-tour__welcome-actions">
                <button type="button" className="ya-btn ya-btn-primary" onClick={startOrAdvance}>
                  开始导览（约 30 秒）
                  <ArrowRight size={16} strokeWidth={1.75} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="ya-btn ya-btn-ghost"
                  onClick={() => onFinish('skipped')}
                >
                  先自己逛逛
                </button>
              </div>
            </>
          )}
        </section>
      </motion.div>
    </div>,
    document.body,
  );
}
