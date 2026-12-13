// SPDX-License-Identifier: AGPL-3.0-only
import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'dev.yoruandakari.urbexroute',
  appName: 'CocoDot',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  android: {
    allowMixedContent: false,
    backgroundColor: '#e8ecf3',
  },
};

export default config;
