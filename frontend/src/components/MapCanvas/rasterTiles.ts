// SPDX-License-Identifier: AGPL-3.0-only
import {
  buildCustomTileRequestUrl,
  getCustomTileSourceAuth,
  validateCustomTileUrlTemplate,
  type CustomTileSource,
} from '../../local/overlaySources';

interface TileCoordinate { x: number; y: number; z: number }

function sampleTemplate(template: string): URL {
  return new URL(template.replaceAll('{s}', 'a').replace(/\{[zxy]\}/g, '1'));
}

export function tileTemplateOrigin(template: string): string {
  return sampleTemplate(template).origin;
}

export function validateMapTileTemplate(text: string): string {
  const { urlTemplate, error } = validateCustomTileUrlTemplate(text);
  if (!urlTemplate) throw new Error(error ?? '瓦片地址不合法');
  const url = sampleTemplate(urlTemplate);
  if (/^https:\/\/[^/?#]*\{token\}/i.test(urlTemplate)) {
    throw new Error('请把 {token} 放在瓦片路径或查询参数里');
  }
  for (const [name, value] of url.searchParams) {
    if (/^(?:api[-_]?key|access[-_]?token|token|authorization|key|secret|signature|password)$/i.test(name)
      && value !== '{token}') {
      throw new Error('请在瓦片地址里使用 {token} 占位，并在认证中填写密钥');
    }
  }
  return urlTemplate;
}

export function createTileLoader(
  source: CustomTileSource,
  reportError: (message: string) => void,
) {
  let auth: ReturnType<typeof getCustomTileSourceAuth> | undefined;
  let reported = false;
  return async (tile: TileCoordinate, signal: AbortSignal): Promise<Response> => {
    let message = '瓦片请求失败，请检查网络和服务端的跨域设置';
    try {
      // Never include credentials in the map style or in the map SDK's request/error objects.
      const credentials = source.requiresToken ? await (auth ??= getCustomTileSourceAuth(source.id)) : null;
      if (!credentials?.token && source.urlTemplate.includes('{token}')) {
        message = '请先为该图层填写 Token';
        throw new Error(message);
      }
      const requestUrl = buildCustomTileRequestUrl(source, { ...tile, auth: credentials });
      const url = new URL(requestUrl);
      if (credentials?.token && !source.urlTemplate.includes('{token}')) {
        url.searchParams.set('apiKey', credentials.token);
      }
      const response = await fetch(url, {
        headers: credentials?.headers,
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        cache: credentials ? 'no-store' : 'default',
        signal,
      });
      if (!response.ok) {
        message = '瓦片服务返回 HTTP ' + response.status;
        throw new Error(message);
      }
      return response;
    } catch {
      signal.throwIfAborted();
      if (!reported) {
        reported = true;
        reportError(message);
      }
      throw new Error(message);
    }
  };
}
