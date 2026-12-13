// SPDX-License-Identifier: AGPL-3.0-only
import { AlertTriangle, Clock, RotateCcw } from 'lucide-react';
import { getRouteIssueMessage } from '../../api/client';
import type { RoutePlan } from '../../api/types';
import { formatDistance } from '../../utils/format';
import { formatRouteDuration, OFFLINE_ROUTE_LABEL } from '../../utils/routes';

interface Props {
  plan: RoutePlan;
  retrying: number | null;
  onRetry: (index: number) => void;
  onFocusCoordinate?: (lng: number, lat: number) => void;
}

export function RouteResults({ plan, retrying, onRetry, onFocusCoordinate }: Props) {
  const estimates = plan.legs.flatMap((leg) => (leg.estimate ? [leg.estimate] : []));
  const seconds = estimates.reduce((total, estimate) => total + estimate.durationSeconds, 0);
  const meters = estimates.reduce((total, estimate) => total + estimate.distanceMeters, 0);
  const failed = plan.legs.length - estimates.length;
  const allOffline = estimates.length > 0 && estimates.every((est) => est.source === 'offline');

  return (
    <section className="am-route-results" aria-label="算路结果" aria-live="polite">
      {plan.omittedStopIds.length > 0 && (
        <div className="route-omitted-banner">
          <AlertTriangle size={14} strokeWidth={2} />
          <span>已自动跳过 {plan.omittedStopIds.length} 个已删除的地点</span>
        </div>
      )}

      {plan.legs.length === 0 ? (
        <div className="am-route-card am-route-empty-card">
          <span>没有可计算的路段，请添加或替换途经地点</span>
        </div>
      ) : (
        <div className="am-route-card am-route-results-card">
          {/* Decision summary header */}
          <div className="am-route-summary-block">
            <div className="am-route-summary-top">
              <span className="am-route-summary-label">
                <Clock size={14} strokeWidth={2} />
                <span>{failed ? '已知路段' : '预计耗时'}</span>
              </span>
              {failed > 0 ? (
                <span className="am-route-pill-tag warn">
                  {estimates.length} / {plan.legs.length} 段
                </span>
              ) : allOffline ? (
                <span className="am-route-pill-tag warn">离线估算</span>
              ) : null}
            </div>

            {estimates.length > 0 ? (
              <div className="am-route-summary-metrics">
                <strong className="am-route-summary-duration">{formatRouteDuration(seconds)}</strong>
                <span className="am-route-summary-distance ya-mono">{formatDistance(meters)}</span>
              </div>
            ) : (
              <div className="am-route-summary-warn">暂未算出路段，可点击下方重试</div>
            )}

            {failed > 0 && estimates.length > 0 && (
              <p className="am-route-summary-warn">
                另有 {failed} 段未算出
              </p>
            )}
          </div>

          {/* Leg breakdown timeline */}
          <ol className="am-route-legs-list">
            {plan.legs.map((leg, index) => {
              const hasEstimate = Boolean(leg.estimate);
              const isRetrying = retrying === index;
              const destCoord = leg.destination.amapCoordinate;
              return (
                <li
                  key={`${leg.origin.name}-${leg.destination.name}-${index}`}
                  className={`am-route-leg-row ${hasEstimate ? 'ok' : 'failed'}`}
                >
                  <span
                    className={`am-route-leg-dot ${hasEstimate ? 'ok' : 'warn'}`}
                    aria-hidden="true"
                  />
                  <div className="am-route-leg-body">
                    <div className="am-route-leg-head">
                      {destCoord && onFocusCoordinate ? (
                        <button
                          type="button"
                          className="am-route-leg-title-btn"
                          onClick={() => onFocusCoordinate(destCoord.lng, destCoord.lat)}
                          title={`在地图定位「${leg.destination.name}」`}
                        >
                          <span>{leg.origin.name}</span>
                          <span className="am-route-leg-arrow">→</span>
                          <span>{leg.destination.name}</span>
                        </button>
                      ) : (
                        <div className="am-route-leg-title">
                          <span>{leg.origin.name}</span>
                          <span className="am-route-leg-arrow">→</span>
                          <span>{leg.destination.name}</span>
                        </div>
                      )}

                      {leg.estimate && (
                        <span className="am-route-leg-time ya-mono">
                          {formatRouteDuration(leg.estimate.durationSeconds)}
                        </span>
                      )}
                    </div>

                    {leg.waypoints.length > 0 && (
                      <div className="am-route-leg-sub">
                        经 {leg.waypoints.map((point) => point.name).join(' → ')}
                      </div>
                    )}

                    {leg.estimate ? (
                      <div className="am-route-leg-meta">
                        <span className="ya-mono">{formatDistance(leg.estimate.distanceMeters)}</span>
                        {!allOffline && leg.estimate.source === 'offline' && <span>{OFFLINE_ROUTE_LABEL}</span>}
                        {leg.estimate.transitLines.length > 0 && (
                          <div className="am-route-transit-chips">
                            {leg.estimate.transitLines.map((line, i) => (
                              <span key={`${line}-${i}`} className="am-route-transit-chip">
                                {line}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="am-route-leg-error">
                        <span className="am-route-leg-issue">
                          <AlertTriangle size={13} strokeWidth={2} />
                          <span>
                            {leg.issue ? getRouteIssueMessage(leg.issue.code) : '暂时没有算出路线'}
                          </span>
                        </span>
                        <button
                          type="button"
                          className="am-route-retry-btn"
                          aria-label={`重试第 ${index + 1} 段`}
                          disabled={retrying !== null}
                          onClick={() => onRetry(index)}
                        >
                          {isRetrying ? (
                            <span className="ya-breathe" />
                          ) : (
                            <RotateCcw size={13} strokeWidth={2} />
                          )}
                          <span>{isRetrying ? '重试中…' : '重试'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </section>
  );
}
