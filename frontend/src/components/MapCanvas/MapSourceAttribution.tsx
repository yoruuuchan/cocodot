// SPDX-License-Identifier: AGPL-3.0-only
import { Fragment } from 'react';

const OPENFREEMAP_CREDITS = [
  { label: 'OpenFreeMap', url: 'https://openfreemap.org/' },
  { label: '© OpenMapTiles', url: 'https://openmaptiles.org/' },
  { label: '© OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright' },
] as const;
const AMAP_CREDITS = [{ label: '地图数据来源于高德地图', url: null }] as const;

export function mapAttributions(engine: 'open' | 'amap', extra: readonly string[] = []) {
  const credits: Array<{ label: string; url: string | null }> = [
    ...(engine === 'open' ? OPENFREEMAP_CREDITS : AMAP_CREDITS),
  ];
  const normalize = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();
  const seen = new Set(credits.map(({ label }) => normalize(label)));
  seen.add(normalize(credits.map(({ label }) => label).join(' ')));
  for (const text of extra) {
    const label = text.trim();
    const key = normalize(label);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    credits.push({ label, url: null });
  }
  return credits;
}

export function MapSourceAttribution({
  engine,
  extra,
}: {
  engine: 'open' | 'amap';
  extra?: readonly string[];
}) {
  const credits = mapAttributions(engine, extra);
  return (
    <div className="map-tool-attribution" aria-label="地图数据来源">
      {credits.map(({ label, url }, index) => (
        <Fragment key={label}>
          {index > 0 && <span aria-hidden="true"> · </span>}
          {url ? <a href={url} target="_blank" rel="noreferrer">{label}</a> : <span>{label}</span>}
        </Fragment>
      ))}
    </div>
  );
}
