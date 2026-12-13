// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useState } from 'react';
import { GlassLayer, type GlassLayerProps } from '../liquid-glass/glass-layer';
import { getBilalOptics, mapAppThemeToGlass, type GlassTier } from '../../utils/glassOptics';

function readAppTheme(): 'akari' | 'yoru' {
  if (typeof document === 'undefined') return 'akari';
  return document.documentElement.getAttribute('data-theme') === 'yoru' ? 'yoru' : 'akari';
}

function readGlassEnabled(): boolean {
  if (typeof document === 'undefined') return true;
  return document.documentElement.getAttribute('data-glass-enabled') !== 'false';
}

function readSatelliteActive(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(document.querySelector('.map-stage[data-map-layer="satellite"]'));
}

interface LiquidGlassLayerProps {
  tier?: GlassTier;
  live?: boolean;
  swell?: boolean;
  pull?: boolean;
  lensInsets?: GlassLayerProps['lensInsets'];
  /** Promote clear prism glass to frosted veil over noisy satellite map imagery. Defaults to true for prism. */
  satelliteVeil?: boolean;
  /** Read the map's own canvas as the backdrop instead of painting one (see GlassLayer). */
  sharedScene?: GlassLayerProps['sharedScene'];
}

/**
 * Authoritative GLASS Design System WebGL2 optical layer (`bilalgursen/liquid-glass`).
 * Uses `getBilalOptics` for real physical bezel refraction, subtle unified dispersion,
 * and Fresnel specular rims; disables cleanly when user turns off liquid glass in Settings.
 */
export function LiquidGlassLayer({
  tier = 'prism',
  live = false,
  swell = false,
  pull = false,
  satelliteVeil,
  lensInsets,
  sharedScene,
}: LiquidGlassLayerProps) {
  const [theme, setTheme] = useState<'akari' | 'yoru'>(readAppTheme);
  const [glassEnabled, setGlassEnabled] = useState<boolean>(readGlassEnabled);
  const [satelliteActive, setSatelliteActive] = useState<boolean>(readSatelliteActive);
  const guardSatellite = satelliteVeil ?? tier === 'prism';

  useEffect(() => {
    const root = document.documentElement;
    const sync = () => {
      setTheme(readAppTheme());
      setGlassEnabled(readGlassEnabled());
      if (guardSatellite) {
        setSatelliteActive(readSatelliteActive());
      }
    };
    sync();
    const obs = new MutationObserver(sync);
    obs.observe(root, {
      attributes: true,
      subtree: guardSatellite,
      attributeFilter: guardSatellite
        ? ['data-theme', 'data-glass-enabled', 'data-map-layer']
        : ['data-theme', 'data-glass-enabled'],
    });
    return () => obs.disconnect();
  }, [guardSatellite]);

  const effectiveTier: GlassTier = guardSatellite && satelliteActive ? 'veil' : tier;

  const preset = useMemo(
    () => getBilalOptics(effectiveTier, mapAppThemeToGlass(theme)),
    [effectiveTier, theme],
  );

  return (
    <GlassLayer
      material="clear"
      blur={preset.blur}
      tint={preset.tint}
      optics={preset.optics}
      live={live}
      swell={swell}
      pull={pull}
      lensInsets={lensInsets}
      sharedScene={sharedScene}
      disabled={!glassEnabled}
    />
  );
}
