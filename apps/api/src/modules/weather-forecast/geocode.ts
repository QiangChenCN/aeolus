import * as http from 'http';
import * as https from 'https';
import * as zlib from 'zlib';

/**
 * 城市搜索适配层：天气接口仍走和风天气，但「城市 → 和风 location 参数」这一步
 * 不再写死和风 GeoAPI。支持：
 *   · 和风 GeoAPI：https://geoapi.qweather.com（自动补 /v2/city/lookup，返回 location[0].id）
 *   · Open-Meteo：https://geocoding-api.open-meteo.com/v1/search（返回 results[0].latitude/longitude）
 *   · 高德：https://restapi.amap.com/v3/geocode/geo（返回 geocodes[0].location=经度,纬度）
 *   · 百度：https://api.map.baidu.com/geocoding/v3/（返回 result.location={lat,lng}）
 *   · 任意接口：写完整 URL 并用 {city} / {key} 占位符，后端只做替换与通用结果解析。
 *
 * 归一化结果 query 直接作为和风天气的 location 参数：优先和风城市 ID，否则用「经度,纬度」
 * （和风天气坐标顺序是 lon,lat，已实测验证）。
 */

export interface GeoLocation {
  /** 传给和风天气 /v7/weather/* 的 location 值：城市 ID 或 经度,纬度 */
  query: string;
  name?: string;
  lat?: string;
  lon?: string;
  country?: string;
  admin1?: string;
  admin2?: string;
}

type GeoJson = Record<string, unknown>;
type Provider = 'qweather' | 'open-meteo' | 'amap' | 'baidu' | 'generic';

const TIMEOUT_MS = 10 * 1000;

/** 上游 QPS 限流：可重试；其他错误（如 Key 无效）直接失败。 */
class GeoRateLimitError extends Error {}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const QW_ERRORS: Record<string, string> = {
  '204': '查询无结果',
  '400': '请求参数无效',
  '401': 'Key 无效或未授权',
  '402': '服务余额不足',
  '403': '访问被禁止或超限',
  '404': '查询无结果',
  '405': '请求频率超限',
  '406': '不支持的请求',
  '500': '服务内部错误',
};

function str(v: unknown): string {
  return v === null || v === undefined ? '' : String(v).trim();
}

function asObjects(v: unknown): GeoJson[] {
  if (Array.isArray(v)) return v.filter((x): x is GeoJson => !!x && typeof x === 'object');
  if (v && typeof v === 'object') return [v as GeoJson];
  return [];
}

function detectProvider(raw: string): Provider {
  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase();
    const path = u.pathname.toLowerCase();
    if (host.includes('qweather') || path.includes('city/lookup')) return 'qweather';
    if (host.includes('open-meteo') || path.includes('geocoding-api')) return 'open-meteo';
    if (host.includes('amap.com')) return 'amap';
    if (host.includes('baidu.com')) return 'baidu';
  } catch {
    /* 模板 URL 或非法 URL 走通用分支 */
  }
  return 'generic';
}

function buildUrl(raw: string, provider: Provider, city: string, key: string, address = ''): string {
  const query = address ? (address.includes(city) ? address : `${city}${address}`) : city;
  // 显式模板优先：用户写什么就请求什么，只替换占位符，不再自动追加任何参数。
  if (raw.includes('{city}') || raw.includes('{address}') || raw.includes('{query}')) {
    return raw
      .replace(/\{city\}/g, encodeURIComponent(city))
      .replace(/\{address\}/g, encodeURIComponent(address))
      .replace(/\{query\}/g, encodeURIComponent(query))
      .replace(/\{key\}/g, encodeURIComponent(key));
  }

  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(`城市搜索接口 URL 不合法：${raw}`);
  }
  const path = u.pathname.toLowerCase();
  if (provider === 'qweather') {
    if (!path.endsWith('/v2/city/lookup')) {
      u.pathname = `${u.pathname.replace(/\/+$/, '')}/v2/city/lookup`;
    }
    u.searchParams.set('location', query);
    u.searchParams.set('key', key);
    u.searchParams.set('number', '1');
  } else if (provider === 'open-meteo') {
    if (u.pathname === '/' || !u.pathname) u.pathname = '/v1/search';
    u.searchParams.set('name', query);
    u.searchParams.set('count', '1');
    u.searchParams.set('language', 'zh');
    u.searchParams.set('format', 'json');
  } else if (provider === 'amap') {
    if (u.pathname === '/' || !u.pathname) u.pathname = '/v3/geocode/geo';
    u.searchParams.set('address', query);
    if (address) u.searchParams.set('city', city);
    u.searchParams.set('key', key);
    u.searchParams.set('output', 'json');
  } else if (provider === 'baidu') {
    if (u.pathname === '/' || !u.pathname) u.pathname = '/geocoding/v3/';
    u.searchParams.set('address', query);
    if (address) u.searchParams.set('city', city);
    u.searchParams.set('output', 'json');
    u.searchParams.set('ak', key);
  } else {
    u.searchParams.set('city', city);
    if (address) u.searchParams.set('address', address);
    if (key) u.searchParams.set('key', key);
  }
  return u.toString();
}

function assertSuccess(data: GeoJson, provider: Provider): void {
  if (provider === 'qweather' && data.code !== undefined) {
    const c = str(data.code);
    if (c !== '200') throw new Error(`城市搜索失败：和风天气 ${QW_ERRORS[c] || `返回码 ${c}`}`);
  }
  if (provider === 'amap' && data.status !== undefined) {
    const c = str(data.status);
    const info = str(data.info);
    if (c !== '1') {
      if (info.includes('CUQPS') || info.includes('QPS')) {
        throw new GeoRateLimitError('高德城市搜索 QPS 超限，稍后重试');
      }
      throw new Error(`城市搜索失败：高德返回码 ${c}${info ? `（${info}）` : ''}`);
    }
  }
  if (provider === 'baidu' && data.status !== undefined) {
    const c = str(data.status);
    if (c !== '0') throw new Error(`城市搜索失败：百度返回码 ${c}`);
  }
}

function pick(item: GeoJson, provider: Provider): GeoLocation | null {
  const name = str(item.name || item.city || item.district || item.formatted_address);
  let lat = str(item.latitude ?? item.lat);
  let lon = str(item.longitude ?? item.lon ?? item.lng);

  const embedded = item.location;
  if ((!lat || !lon) && typeof embedded === 'string' && embedded.includes(',')) {
    // 高德 geocodes[].location = "经度,纬度"；通用场景也按 lon,lat 处理。
    const parts = embedded.split(',').map((s) => s.trim());
    lon = parts[0] || '';
    lat = parts[1] || '';
  } else if ((!lat || !lon) && embedded && typeof embedded === 'object') {
    const o = embedded as GeoJson;
    lat = str(o.lat ?? o.latitude);
    lon = str(o.lng ?? o.lon ?? o.longitude);
  }

  const country = str(item.country);
  const admin1 = str(item.admin1 || item.state || item.province);
  const admin2 = str(item.admin2 || item.city);

  if (lat && lon) {
    return { query: `${lon},${lat}`, name, lat, lon, country, admin1, admin2 };
  }
  // 和风 GeoAPI 返回城市 ID，直接给天气接口用最稳。
  if (provider === 'qweather') {
    const id = str(item.id || item.code || item.adcode);
    if (id) return { query: id, name, country, admin1, admin2 };
  }
  return null;
}

function findLocation(data: GeoJson, provider: Provider): GeoLocation | null {
  const buckets = [
    ...asObjects(data.location),
    ...asObjects(data.results),
    ...asObjects(data.geocodes),
    ...asObjects(data.places),
    ...asObjects(data.data),
  ];
  for (const item of buckets) {
    const hit = pick(item, provider);
    if (hit) return hit;
  }
  // 通用兜底：再扫一层对象/数组，取第一个能识别出坐标或城市 ID 的条目。
  for (const value of Object.values(data)) {
    for (const item of asObjects(value)) {
      const hit = pick(item, provider);
      if (hit) return hit;
    }
  }
  return null;
}

/** 用 Node 原生客户端并强制 IPv4：部分海外服务在本机 Node fetch 下会因 IPv6 挂死。 */
function getJson(rawUrl: string, timeoutMs = TIMEOUT_MS): Promise<GeoJson> {
  return new Promise((resolve, reject) => {
    let u: URL;
    try {
      u = new URL(rawUrl);
    } catch {
      reject(new Error(`城市搜索接口 URL 不合法：${rawUrl}`));
      return;
    }
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.get(
      u,
      {
        family: 4,
        timeout: timeoutMs,
        // 原生 http 不会自动解压：明确要求不压缩，避免和风 GeoAPI 返回 gzip 乱码。
        headers: { Accept: 'application/json', 'Accept-Encoding': 'identity', 'User-Agent': 'Aeolus-Workbench/1.0' },
      },
      (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          resolve(getJson(new URL(res.headers.location, u).toString(), timeoutMs));
          return;
        }
        if (status < 200 || status >= 300) {
          res.resume();
          reject(new Error(`城市搜索 HTTP ${status}`));
          return;
        }
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
        res.on('end', () => {
          let buf = Buffer.concat(chunks);
          const enc = String(res.headers['content-encoding'] || '').toLowerCase();
          try {
            if (enc.includes('gzip')) buf = zlib.gunzipSync(buf);
            else if (enc.includes('deflate')) buf = zlib.inflateSync(buf);
            else if (enc.includes('br')) buf = zlib.brotliDecompressSync(buf);
          } catch {
            reject(new Error('城市搜索响应解压失败'));
            return;
          }
          try {
            resolve(JSON.parse(buf.toString('utf8')) as GeoJson);
          } catch {
            reject(new Error('城市搜索接口返回非 JSON 内容'));
          }
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('城市搜索请求超时')));
    req.on('error', reject);
  });
}

export async function lookupLocation(
  geoBase: string,
  key: string,
  city: string,
  address = '',
): Promise<GeoLocation> {
  const provider = detectProvider(geoBase);
  const url = buildUrl(geoBase, provider, city, key, address);
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const data = await getJson(url);
      assertSuccess(data, provider);
      const hit = findLocation(data, provider);
      if (!hit) {
        throw new Error('城市搜索接口未返回可识别的城市坐标或 ID（支持和风 / Open-Meteo / 高德 / 百度，或用 {city}/{key} 模板）');
      }
      return hit;
    } catch (e) {
      lastError = e;
      if (e instanceof GeoRateLimitError && attempt < 2) {
        await sleep(600 * (attempt + 1));
        continue;
      }
      throw e;
    }
  }
  throw lastError;
}
