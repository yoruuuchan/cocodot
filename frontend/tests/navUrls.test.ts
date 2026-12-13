// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { buildExternalNavUrl, NAV_APP_LABELS } from '../src/utils/routes';

describe('buildExternalNavUrl', () => {
  // Chongqing Jiefangbei approximate GCJ-02 coordinate
  const dest = {
    name: '解放碑',
    amapCoordinate: { lng: 106.583541, lat: 29.563761 },
  };
  const origin = {
    name: '沙坪坝',
    amapCoordinate: { lng: 106.463821, lat: 29.546821 },
  };

  it('registers all five supported navigation labels including Google and Tencent', () => {
    expect(Object.keys(NAV_APP_LABELS)).toEqual(['amap', 'baidu', 'google', 'tencent', 'apple']);
  });

  it('builds Google Maps navigation URLs in WGS-84 instead of raw GCJ-02 inside China', () => {
    const url = buildExternalNavUrl('google', dest, 'walking', origin);
    expect(url).toBeTruthy();
    const parsed = new URL(url!);
    expect(parsed.origin).toBe('https://www.google.com');
    expect(parsed.pathname).toBe('/maps/dir/');
    expect(parsed.searchParams.get('api')).toBe('1');
    expect(parsed.searchParams.get('travelmode')).toBe('walking');

    const [latStr, lngStr] = (parsed.searchParams.get('destination') ?? '').split(',');
    const wgsLat = Number(latStr);
    const wgsLng = Number(lngStr);
    // GCJ-02 -> WGS-84 shift in Chongqing should be noticeable (hundreds of meters)
    expect(Math.abs(wgsLng - dest.amapCoordinate.lng)).toBeGreaterThan(0.001);
    expect(Math.abs(wgsLat - dest.amapCoordinate.lat)).toBeGreaterThan(0.001);
    expect(parsed.searchParams.get('origin')).toBeTruthy();
  });

  it('builds Tencent Maps navigation URLs in GCJ-02 with mapped travel modes', () => {
    const url = buildExternalNavUrl('tencent', dest, 'transit', origin);
    expect(url).toBeTruthy();
    const parsed = new URL(url!);
    expect(parsed.hostname).toBe('apis.map.qq.com');
    expect(parsed.searchParams.get('type')).toBe('bus');
    expect(parsed.searchParams.get('tocoord')).toBe('29.563761,106.583541');
    expect(parsed.searchParams.get('fromcoord')).toBe('29.546821,106.463821');
    expect(parsed.searchParams.get('referer')).toBe('CocoDot');
  });

  it('preserves AMap and Baidu GCJ-02 navigation URLs', () => {
    const amapUrl = buildExternalNavUrl('amap', dest, 'driving');
    const baiduUrl = buildExternalNavUrl('baidu', dest, 'transit');
    expect(amapUrl).toContain('https://uri.amap.com/navigation');
    expect(new URL(amapUrl!).searchParams.get('to')).toBe('106.583541,29.563761,解放碑');
    expect(baiduUrl).toContain('https://api.map.baidu.com/direction');
    expect(baiduUrl).toContain('coord_type=gcj02');
  });
});
