// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from 'react';
import NumberFlow from '@number-flow/react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  ChevronRight,
  Flag,
  FolderOpen,
  Map as MapIcon,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  Smartphone,
  X,
} from 'lucide-react';
import { PLACE_STATUS_LABELS, type PlaceSummary } from '../api/types';
import { isNativeApp } from '../local/amapKeys';
import { resolveDownloadPageUrl } from '../utils/downloadUrl';
import { GLASS_SPRING } from '../utils/glassOptics';
import { CategoryBadge } from './CategoryBadge';
import { Magnetic } from './glass/Magnetic';
import { TextMorph } from './glass/TextMorph';

interface FloatingControlsProps {
  isMobile: boolean;
  searchText: string;
  onSearchChange: (value: string) => void;
  places: PlaceSummary[];
  loadingPlaces: boolean;
  activeFilterCount: number;
  filterOpen: boolean;
  onToggleFilter: () => void;
  libraryOpen?: boolean;
  onToggleLibrary?: () => void;
  onOpenLibraryPlaces?: () => void;
  onOpenAdd: () => void;
  basketCount: number;
  basketOpen: boolean;
  onToggleBasket: () => void;
  onOpenSettings: () => void;
  onSelectPlace: (placeId: string) => void;
  rightInsetPx: number;
}

export function FloatingControls({
  isMobile,
  searchText,
  onSearchChange,
  places,
  loadingPlaces,
  activeFilterCount,
  filterOpen,
  onToggleFilter,
  libraryOpen = false,
  onToggleLibrary,
  onOpenLibraryPlaces,
  onOpenAdd,
  basketCount,
  basketOpen,
  onToggleBasket,
  onOpenSettings,
  onSelectPlace,
  rightInsetPx,
}: FloatingControlsProps) {
  const [searchFocused, setSearchFocused] = useState(false);
  const [basketPulse, setBasketPulse] = useState(false);
  const prevBasketRef = useRef(basketCount);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    const onDocPointer = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setSearchFocused(false);
      }
    };
    document.addEventListener('pointerdown', onDocPointer);
    return () => document.removeEventListener('pointerdown', onDocPointer);
  }, []);

  // Trigger a Dynamic Island elastic pulse whenever basket count changes
  useEffect(() => {
    if (prevBasketRef.current === basketCount) return;
    prevBasketRef.current = basketCount;
    setBasketPulse(true);
    const timer = window.setTimeout(() => setBasketPulse(false), 380);
    return () => window.clearTimeout(timer);
  }, [basketCount]);

  const showDropdown = searchFocused && (searchText.trim().length > 0 || places.length > 0);
  const showWebDownload = !isMobile && !isNativeApp();
  const downloadUrl = showWebDownload ? resolveDownloadPageUrl() : null;

  return (
    <div
      className={`top-controls ${isMobile ? 'mobile' : 'desktop'}`}
      style={!isMobile && rightInsetPx > 0 ? { right: `${rightInsetPx + 18}px` } : undefined}
    >
      <div className="top-row">
        {/* Crystal-clear refracting search box — searches ONLY user's own places */}
        <div className="search-shell ya-glass-strong" data-glass-tier="prism" data-tour="search-home" ref={wrapRef}>
          <div className={`search-inset ${searchFocused ? 'focused' : ''}`}>
            <Search size={16} strokeWidth={1.75} className="search-ico" />
            <input
              type="text"
              className="search-input"
              placeholder="搜索地点或地址"
              value={searchText}
              onFocus={() => setSearchFocused(true)}
              onChange={(e) => onSearchChange(e.target.value)}
              aria-label="搜索收藏地点"
            />
            {loadingPlaces && <span className="ya-breathe" />}
            {searchText && (
              <button
                type="button"
                className="search-clear"
                onClick={() => onSearchChange('')}
                aria-label="清空搜索"
              >
                <X size={14} strokeWidth={2} />
              </button>
            )}
          </div>

          <AnimatePresence>
            {showDropdown && (
              <motion.div
                className="search-dropdown ya-glass-strong"
                data-glass-tier="veil"
                style={{ transformOrigin: 'top center' }}
                initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={
                  reduceMotion
                    ? { opacity: 0, transition: { duration: 0.08 } }
                    : {
                        opacity: 0,
                        scale: 0.96,
                        y: -4,
                        transition: { ...GLASS_SPRING, opacity: { duration: 0.14 } },
                      }
                }
                transition={{ ...GLASS_SPRING, opacity: { duration: 0.16 } }}
              >
                <div className="search-drop-head">
                  <span>
                    {searchText.trim()
                      ? `${places.length} 个匹配`
                      : `${places.length} 个地点`}
                  </span>
                </div>
                {places.length === 0 ? (
                  <div className="search-empty">
                    <span>无匹配地点</span>
                    <button
                      type="button"
                      className="text-act-btn"
                      style={{ marginLeft: 8 }}
                      onClick={() => {
                        setSearchFocused(false);
                        onOpenAdd();
                      }}
                    >
                      添加地点
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="search-list">
                      {places.slice(0, 8).map((place) => (
                        <button
                          key={place.id}
                          type="button"
                          className="search-item"
                          onClick={() => {
                            onSelectPlace(place.id);
                            setSearchFocused(false);
                          }}
                        >
                          <CategoryBadge category={place.category} status={place.status} size={28} />
                          <span className="search-item-main">
                            <span className="search-item-name">{place.name}</span>
                            <span className="search-item-sub">
                              {place.category || '未分类'} · {PLACE_STATUS_LABELS[place.status]}
                              {place.address ? ` · ${place.address}` : ''}
                            </span>
                          </span>
                        </button>
                      ))}
                    </div>
                    {!isMobile && places.length > 8 && (
                      <button
                        type="button"
                        className="search-drop-footer-btn"
                        onClick={() => {
                          setSearchFocused(false);
                          if (onOpenLibraryPlaces) {
                            onOpenLibraryPlaces();
                          } else {
                            onToggleLibrary?.();
                          }
                        }}
                      >
                        <span>查看全部 {places.length} 个地点</span>
                        <ChevronRight size={14} strokeWidth={2} aria-hidden="true" />
                      </button>
                    )}
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Filter button with magnetic pull, press squash & rolling filter counter */}
        <Magnetic layout>
          <motion.button
            layout
            transition={{ layout: GLASS_SPRING }}
            type="button"
            data-glass-tier="dew"
            className={`ctrl-pill ya-glass-strong ${filterOpen || activeFilterCount > 0 ? 'active' : ''} ${isMobile ? 'icon-only' : ''}`}
            data-tour="search-home"
            onClick={onToggleFilter}
            aria-label="筛选地点"
            aria-expanded={filterOpen}
          >
            <SlidersHorizontal size={16} strokeWidth={1.75} />
            {!isMobile && (
              <span className="pill-inline-metric">
                筛选
                {activeFilterCount > 0 && (
                  <>
                    <span>·</span>
                    <NumberFlow value={activeFilterCount} className="ya-mono" />
                  </>
                )}
              </span>
            )}
            {isMobile && activeFilterCount > 0 && (
              <span className="ctrl-count-dot">
                <NumberFlow value={activeFilterCount} />
              </span>
            )}
          </motion.button>
        </Magnetic>

        {/* Desktop Library pill right next to Filter */}
        {!isMobile && (
          <Magnetic layout>
            <motion.button
              layout
              transition={{ layout: GLASS_SPRING }}
              type="button"
              data-glass-tier="dew"
              className={`ctrl-pill ya-glass-strong ${libraryOpen ? 'active' : ''}`}
              onClick={onToggleLibrary}
              aria-label="地点库"
              aria-expanded={libraryOpen}
            >
              <FolderOpen size={16} strokeWidth={1.75} />
              <span>地点库</span>
            </motion.button>
          </Magnetic>
        )}

        {/* Add place button */}
        <Magnetic layout>
          <motion.button
            layout
            transition={{ layout: GLASS_SPRING }}
            type="button"
            data-glass-tier="dew"
            className={`ctrl-pill ya-glass-strong ${isMobile ? 'icon-only' : ''}`}
            data-tour="add-place"
            onClick={onOpenAdd}
            aria-label="新增地点"
          >
            <Plus size={17} strokeWidth={2} />
            {!isMobile && <span>添加地点</span>}
          </motion.button>
        </Magnetic>

        {/* Desktop Dynamic-Island-style morphing route basket pill */}
        {!isMobile && (
          <Magnetic layout>
            <motion.button
              layout
              transition={{ layout: GLASS_SPRING, scale: GLASS_SPRING }}
              animate={basketPulse ? { scale: [1, 1.07, 1] } : { scale: 1 }}
              type="button"
              data-glass-tier="prism"
              className={`ctrl-pill ya-glass-strong basket-pill ${basketOpen ? 'active' : ''} ${basketPulse ? 'lg-pulse' : ''}`}
              onClick={onToggleBasket}
              aria-expanded={basketOpen}
            >
              <MapIcon size={16} strokeWidth={1.75} />
              <span className="basket-pill-label">待规划</span>
              {basketCount > 0 && (
                <span className="basket-pill-count pill-inline-metric">
                  <NumberFlow value={basketCount} className="ya-mono basket-flow-num" />
                </span>
              )}
            </motion.button>
          </Magnetic>
        )}

        {/* Settings / backup button */}
        <Magnetic layout>
          <motion.button
            layout
            transition={{ layout: GLASS_SPRING }}
            type="button"
            data-glass-tier="dew"
            className="ctrl-pill ya-glass-strong icon-only"
            data-tour="settings"
            onClick={onOpenSettings}
            title="设置"
            aria-label="设置"
          >
            <Settings size={16} strokeWidth={1.75} />
          </motion.button>
        </Magnetic>

        {/* Tasteful Web-only Android download shortcut anchored to the far right */}
        {showWebDownload && downloadUrl && (
          <a
            href={downloadUrl}
            target="_blank"
            rel="noreferrer noopener"
            data-glass-tier="dew"
            className="ctrl-pill ya-glass-strong web-download-pill"
            title="下载 Android 客户端"
            aria-label="下载 Android 版"
          >
            <Smartphone size={15} strokeWidth={1.8} aria-hidden="true" />
            <span className="web-download-pill-label">下载 Android 版</span>
          </a>
        )}
      </div>

      {/* Mobile second row: Dynamic-Island-style route basket pill */}
      {isMobile && (
        <div className="mobile-sub-row">
          <Magnetic layout>
            <motion.button
              layout
              transition={{ layout: GLASS_SPRING, scale: GLASS_SPRING }}
              animate={basketPulse ? { scale: [1, 1.08, 1] } : { scale: 1 }}
              type="button"
              data-glass-tier="prism"
              className={`mobile-basket-pill ya-glass-strong ${basketOpen ? 'active' : ''} ${basketPulse ? 'lg-pulse' : ''}`}
              onClick={onToggleBasket}
            >
              <Flag size={14} strokeWidth={1.85} />
              <span className="pill-inline-metric">
                <TextMorph>{basketCount > 0 ? '已选' : '待规划'}</TextMorph>
                {basketCount > 0 && (
                  <>
                    <NumberFlow value={basketCount} className="ya-mono basket-flow-num" />
                    <span>个地点</span>
                  </>
                )}
              </span>
              <ChevronRight size={14} strokeWidth={1.85} />
            </motion.button>
          </Magnetic>
        </div>
      )}
    </div>
  );
}
