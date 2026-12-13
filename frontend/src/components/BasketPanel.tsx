// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react';
import { BookmarkCheck, FolderPlus, Map as MapIcon, MapPin, Route, Trash2, X } from 'lucide-react';
import { api, getFriendlyErrorMessage } from '../api/client';
import { PLACE_STATUS_LABELS, type Basket, type PlaceCollection } from '../api/types';
import { glassHaptics } from '../utils/glassHaptics';
import { GlassConfirmDialog } from './glass/GlassConfirmDialog';
import { basketCollectionDraft } from './routes/routeFlow';
import '../styles/v13-cards-polish.css';

interface BasketPanelProps {
  isMobile: boolean;
  basket: Basket;
  onSelectPlace: (placeId: string) => void;
  onRemovePlace: (placeId: string) => void;
  onPlan: () => void;
  onSavedRoutes: () => void;
  /** Empties the pending queue; wired by the shell because it owns the basket state. */
  onClearBasket?: () => Promise<void>;
  /** Receives the collection created from the pending queue. */
  onCollectionSaved?: (collection: PlaceCollection) => void;
  onNotify?: (message: string, tone?: 'ok' | 'info' | 'error') => void;
  onClose: () => void;
}

export function BasketPanel({
  isMobile,
  basket,
  onSelectPlace,
  onRemovePlace,
  onPlan,
  onSavedRoutes,
  onClearBasket,
  onCollectionSaved,
  onNotify,
  onClose,
}: BasketPanelProps) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [collectionOpen, setCollectionOpen] = useState(false);
  const [collectionName, setCollectionName] = useState('');
  const [savingCollection, setSavingCollection] = useState(false);

  const handleClear = async () => {
    if (clearing || basket.items.length === 0) return;
    setClearing(true);
    try {
      if (onClearBasket) {
        await onClearBasket();
      } else {
        // Fallback while the shell does not own a bulk clear yet.
        for (const item of basket.items) onRemovePlace(item.id);
      }
      setConfirmClear(false);
    } finally {
      setClearing(false);
    }
  };

  const handleSaveCollection = async () => {
    const name = collectionName.trim();
    if (!name || savingCollection) return;
    setSavingCollection(true);
    try {
      const saved = await api.saveCollection(basketCollectionDraft(name, basket));
      onCollectionSaved?.(saved);
      setCollectionOpen(false);
      setCollectionName('');
      glassHaptics.confirm();
      onNotify?.(`已把待规划存成合集「${saved.name}」`, 'ok');
    } catch (failure) {
      glassHaptics.reject();
      onNotify?.(getFriendlyErrorMessage(failure, '无法保存合集'), 'error');
    } finally {
      setSavingCollection(false);
    }
  };

  const inner = (
    <div className={`basket-panel ${isMobile ? 'mobile-sheet-body' : 'desktop-side-panel'}`}>
      {isMobile && <div className="sheet-handle" />}
      <div className="basket-head">
        <div>
          <h2 className="basket-title">待规划</h2>
          <p className="basket-sub">
            已选 {basket.count} 个地点 · 按加入顺序排列
          </p>
        </div>
        <button type="button" className="ya-icon-btn" onClick={onClose} aria-label="关闭待规划">
          <X size={18} strokeWidth={1.75} />
        </button>
      </div>

      <div className="basket-scroll">
        {basket.items.length === 0 ? (
          <div className="basket-empty ya-sunken">
            <MapIcon size={24} strokeWidth={1.6} />
            <div className="basket-empty-title">待规划还是空的</div>
            <div className="basket-empty-sub">
              点开地图上的地点先加入待规划，凑齐后再统一排路线。
            </div>
          </div>
        ) : (
          <ol className="basket-list ya-sunken">
            {basket.items.map((item, idx) => (
              <li key={item.id} className="basket-item">
                <span className="basket-index ya-mono">{idx + 1}</span>
                <button
                  type="button"
                  className="basket-item-main"
                  onClick={() => onSelectPlace(item.id)}
                >
                  <div className="basket-thumb">
                    {item.coverImageUrl ? (
                      <img src={item.coverImageUrl} alt={item.name} />
                    ) : (
                      <MapPin size={15} strokeWidth={1.75} />
                    )}
                  </div>
                  <div className="basket-item-info">
                    <div className="basket-item-name">{item.name}</div>
                    <div className="basket-item-sub">
                      {item.category || '未分类'} · {PLACE_STATUS_LABELS[item.status]}
                      {item.address ? ` · ${item.address}` : ''}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  className="ya-icon-btn"
                  onClick={() => onRemovePlace(item.id)}
                  title="移出待规划"
                  aria-label={`将 ${item.name} 移出待规划`}
                >
                  <Trash2 size={15} strokeWidth={1.75} />
                </button>
              </li>
            ))}
          </ol>
        )}
      </div>

      {collectionOpen && (
        <div className="basket-collection-editor">
          <input
            className="am-flat-input"
            value={collectionName}
            maxLength={160}
            autoFocus
            aria-label="合集名称"
            placeholder="合集名称，如：周末南岸线"
            onChange={(event) => setCollectionName(event.target.value)}
          />
          <div className="basket-collection-editor-actions">
            <button
              type="button"
              className="ya-btn ya-btn-secondary ya-btn-sm"
              disabled={savingCollection}
              onClick={() => setCollectionOpen(false)}
            >
              取消
            </button>
            <button
              type="button"
              className="ya-btn ya-btn-primary ya-btn-sm"
              disabled={!collectionName.trim() || savingCollection}
              onClick={() => void handleSaveCollection()}
            >
              {savingCollection ? '保存中…' : '保存合集'}
            </button>
          </div>
        </div>
      )}

      <div className="panel-footer-bar basket-footer">
        <div className="basket-footer-actions">
          <button
            type="button"
            className="ya-btn ya-btn-primary panel-footer-main"
            onClick={onPlan}
            disabled={!basket.count}
          >
            <Route size={15} strokeWidth={1.85} />
            <span>规划路线</span>
          </button>
          <button type="button" className="ya-btn ya-btn-secondary" onClick={onSavedRoutes}>
            <BookmarkCheck size={15} strokeWidth={1.85} />
            <span>已保存路线</span>
          </button>
        </div>
        <div className="basket-footer-quiet">
          <button
            type="button"
            className="basket-quiet-btn"
            disabled={!basket.count || collectionOpen}
            onClick={() => {
              glassHaptics.selection();
              setCollectionName('');
              setCollectionOpen(true);
            }}
          >
            <FolderPlus size={14} strokeWidth={1.9} />
            <span>存成合集</span>
          </button>
          {basket.items.length > 0 && (
            <button
              type="button"
              className="basket-quiet-btn danger"
              disabled={!basket.count}
              onClick={() => setConfirmClear(true)}
            >
              <Trash2 size={14} strokeWidth={1.9} />
              <span>清空队列</span>
            </button>
          )}
        </div>
      </div>

      <GlassConfirmDialog
        open={confirmClear}
        title="清空待规划队列？"
        description="只清空队列本身，已收藏的地点和路线都不受影响。"
        confirmLabel="确认清空"
        tone="danger"
        busy={clearing}
        onConfirm={handleClear}
        onCancel={() => {
          if (!clearing) setConfirmClear(false);
        }}
      />
    </div>
  );

  if (isMobile) {
    return (
      <div className="modal-scrim bottom" onClick={onClose}>
        <div className="mobile-overlay-sheet" onClick={(e) => e.stopPropagation()}>
          {inner}
        </div>
      </div>
    );
  }

  return inner;
}
