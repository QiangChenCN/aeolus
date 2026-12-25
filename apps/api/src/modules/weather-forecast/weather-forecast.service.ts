import { Injectable } from '@nestjs/common';
import { BizError } from '../../common/biz.error.js';
import { UpstreamHttpException } from '../../common/exceptions/upstream-http.exception.js';
import { GeoLocation, lookupLocation } from './geocode.js';
import { QweatherConfigService } from './qweather-config.service.js';

interface QwLocation {
  id?: string;
  name?: string;
  lat?: string;
  lon?: string;
  adm1?: string;
  adm2?: string;
  country?: string;
  tz?: string;
}

interface QwNow {
  obsTime?: string;
  temp?: string;
  feelsLike?: string;
  icon?: string;
  text?: string;
  windDir?: string;
  windScale?: string;
  windSpeed?: string;
  humidity?: string;
  precip?: string;
  pressure?: string;
  vis?: string;
  cloud?: string;
  dew?: string;
}

interface QwNowResponse {
  code?: string | number;
  location?: QwLocation;
  now?: QwNow;
}

interface QwDaily {
  fxDate?: string;
  date?: string;
  sunrise?: string;
  sunset?: string;
  tempMax?: string;
  tempMin?: string;
  iconDay?: string;
  textDay?: string;
  iconNight?: string;
  textNight?: string;
  windDirDay?: string;
  windScaleDay?: string;
  windSpeedDay?: string;
  humidity?: string;
  precip?: string;
  uvIndex?: string;
  vis?: string;
}

interface Qw3dResponse {
  code?: string | number;
  location?: QwLocation;
  daily?: QwDaily[];
}

interface QwHourly {
  fxTime?: string;
  time?: string;
  temp?: string;
  icon?: string;
  text?: string;
  windDir?: string;
  windScale?: string;
  windSpeed?: string;
  humidity?: string;
  precip?: string;
  pressure?: string;
  vis?: string;
}

interface Qw24hResponse {
  code?: string | number;
  hourly?: QwHourly[];
}

interface WeatherInfo { label: string; icon: string; code?: string }

interface ForecastHour extends WeatherInfo {
  time: string;
  temp: number;
  feelsLike: number;
  precip: number;
  windSpeed: number;
  windDir: string;
  humidity: number;
  pressure: number;
}

interface ForecastDay extends WeatherInfo {
  date: string;
  minTemp: number;
  maxTemp: number;
  avgTemp: number;
  uvIndex: number;
  precip: number;
  sunrise: string;
  sunset: string;
}

export interface ForecastBatchItem {
  city: string;
  ok: boolean;
  data?: ForecastPayload;
  error?: string;
}

export interface StationForecastInput {
  city: string;
  stationId: string;
  stationName?: string;
  address?: string;
}

export interface StationForecastBatchItem {
  key: string;
  city: string;
  stationId: string;
  stationName: string;
  address: string;
  ok: boolean;
  data?: ForecastPayload;
  error?: string;
}

export interface ForecastPayload {
  ok: boolean;
  city: string;
  area: string;
  country: string;
  latitude: string;
  longitude: string;
  source: string;
  fetchedAt: string;
  stale: boolean;
  note: string;
  current: WeatherInfo & {
    temp: number;
    feelsLike: number;
    humidity: number;
    windSpeed: number;
    windDir: string;
    precip: number;
    uvIndex: number;
    visibility: number;
    pressure: number;
    observedAt: string;
  };
  days: ForecastDay[];
  hours: ForecastHour[];
}

const CACHE_TTL_MS = 10 * 60 * 1000;
const UPSTREAM_TIMEOUT_MS = 10 * 1000;
const SOURCE_NAME = '和风天气';
const MAX_BATCH_CITIES = 100;
const BATCH_CONCURRENCY = 2;

/* 和风天气图标码 → 前端图标键；文案直接用接口返回的 text（中文）。 */
const ICON_CODES = {
  sun: [100, 150],
  partly: [101, 151],
  cloudy: [102, 152],
  fog: [109, 115, 116, 159, 165, 166],
  thunder: [104, 105, 117, 118, 154, 155, 167, 168],
  snow: [106, 111, 112, 113, 114, 156, 161, 162, 163, 164],
  rain: [103, 107, 108, 110, 121, 122, 123, 153, 157, 158, 160, 171, 172, 173],
} as const;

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

function num(v: string | number | undefined | null, fallback = 0): number {
  const n = Number(String(v ?? '').trim());
  if (!Number.isFinite(n)) return fallback;
  return Object.is(n, -0) ? 0 : n;
}

function iconOf(code?: string, label = ''): string {
  const n = Number(code);
  if (Number.isFinite(n)) {
    for (const [key, codes] of Object.entries(ICON_CODES)) {
      if ((codes as readonly number[]).includes(n)) return key;
    }
  }
  if (label.includes('雷')) return 'thunder';
  if (label.includes('雪') || label.includes('冰雹')) return 'snow';
  if (label.includes('雨')) return 'rain';
  if (label.includes('雾') || label.includes('沙')) return 'fog';
  if (label.includes('云') || label.includes('阴')) return 'cloudy';
  if (label.includes('晴')) return 'sun';
  return 'unknown';
}

/** 和风 24h 的 time 形如 2026-12-04T03:00+08:00，取 HH 作为展示用小时。 */
function hourOf(v?: string): string {
  const s = String(v || '');
  const m = s.match(/T(\d{2}):\d{2}/);
  if (m) return m[1];
  const m2 = s.match(/(\d{2}):\d{2}/);
  return m2 ? m2[1] : s;
}

/** 和风格点 24h 的 fxTime 形如 2026-12-04T07:00+00:00，换算为北京时间小时后展示。 */
function gridHourOf(v?: string): string {
  const s = String(v || '');
  const m = s.match(/T(\d{2}):\d{2}/);
  if (!m) return hourOf(s);
  if (!/(\+00:00|Z)$/.test(s)) return m[1];
  return String((Number(m[1]) + 8) % 24).padStart(2, '0');
}

function errorText(code: string | number | undefined): string {
  const c = String(code ?? '');
  return QW_ERRORS[c] || `返回码 ${c || '未知'}`;
}

function batchError(e: unknown): string {
  if (e && typeof e === 'object') {
    const body = (e as { upstreamBody?: { error?: string } }).upstreamBody;
    if (body && typeof body.error === 'string') return body.error;
  }
  if (e instanceof BizError) return e.message;
  return e instanceof Error ? e.message : '获取失败';
}

function stationKey(city: string, stationId: string): string {
  return `${city}::${stationId}`;
}

@Injectable()
export class WeatherForecastService {
  private readonly cache = new Map<string, { at: number; data: ForecastPayload }>();
  private readonly inflight = new Map<string, Promise<ForecastPayload>>();

  constructor(private readonly cfg: QweatherConfigService) {}

  /** UI 保存配置后调用：避免 10 分钟缓存继续使用旧 Key / 旧域名的数据。 */
  clearCache(): void {
    this.cache.clear();
  }

  /** 城市看板批量取数：限并发避免打爆上游，单城失败不影响其他城市。 */
  async getBatch(cityInputs: string[], force = false): Promise<ForecastBatchItem[]> {
    const cities = Array.from(new Set(
      (Array.isArray(cityInputs) ? cityInputs : []).map((c) => String(c || '').trim()).filter(Boolean),
    )).slice(0, MAX_BATCH_CITIES);
    if (!cities.length) return [];

    const results: ForecastBatchItem[] = [];
    let cursor = 0;
    const worker = async () => {
      while (cursor < cities.length) {
        const city = cities[cursor++];
        try {
          results.push({ city, ok: true, data: await this.getForecast(city, force) });
        } catch (e) {
          results.push({ city, ok: false, error: batchError(e) });
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(BATCH_CONCURRENCY, cities.length) }, worker));
    const byCity = new Map(results.map((r) => [r.city, r]));
    return cities.map((c) => byCity.get(c)).filter((r): r is ForecastBatchItem => !!r);
  }

  /** 站点看板批量取数：按站点地址精确定位，限并发，单站失败不影响其他站点。 */
  async getStationBatch(inputs: StationForecastInput[], force = false): Promise<StationForecastBatchItem[]> {
    const seen = new Set<string>();
    const stations: StationForecastInput[] = [];
    for (const raw of (Array.isArray(inputs) ? inputs : [])) {
      const city = String(raw && raw.city || '').trim();
      const stationId = String(raw && raw.stationId || '').trim();
      if (!city || !stationId) continue;
      const key = stationKey(city, stationId);
      if (seen.has(key)) continue;
      seen.add(key);
      stations.push({
        city,
        stationId,
        stationName: String(raw && raw.stationName || '').trim() || stationId,
        address: String(raw && raw.address || '').trim(),
      });
    }
    const limited = stations.slice(0, MAX_BATCH_CITIES);
    if (!limited.length) return [];

    const results: StationForecastBatchItem[] = [];
    let cursor = 0;
    const worker = async () => {
      while (cursor < limited.length) {
        const input = limited[cursor++];
        const key = stationKey(input.city, input.stationId);
        try {
          results.push({
            key,
            city: input.city,
            stationId: input.stationId,
            stationName: input.stationName || input.stationId,
            address: input.address || '',
            ok: true,
            data: await this.getStationForecast(input, force),
          });
        } catch (e) {
          results.push({
            key,
            city: input.city,
            stationId: input.stationId,
            stationName: input.stationName || input.stationId,
            address: input.address || '',
            ok: false,
            error: batchError(e),
          });
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(BATCH_CONCURRENCY, limited.length) }, worker));
    const byKey = new Map(results.map((r) => [r.key, r]));
    return limited
      .map((s) => byKey.get(stationKey(s.city, s.stationId)))
      .filter((r): r is StationForecastBatchItem => !!r);
  }

  async getStationForecast(input: StationForecastInput, force = false): Promise<ForecastPayload> {
    const city = String(input && input.city || '').trim();
    const stationId = String(input && input.stationId || '').trim();
    const stationName = String(input && input.stationName || '').trim() || stationId;
    const address = String(input && input.address || '').trim();
    if (!city || !stationId) throw new BizError('站点信息不完整');
    if (!address) throw new BizError('站点未维护地址，无法精确定位');

    const key = `station:${stationKey(city, stationId)}:${address}`.toLowerCase();
    const cached = this.cache.get(key);
    if (!force && cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.data;

    const pending = this.inflight.get(key);
    if (pending) return pending;

    const task = this.fetchStationUpstream(city, stationName, address)
      .then((data) => {
        this.cache.set(key, { at: Date.now(), data });
        return data;
      })
      .catch((error: unknown) => {
        if (cached) {
          return { ...cached.data, stale: true, note: '站点天气暂时不可用，当前展示最近一次缓存结果' };
        }
        const msg = error instanceof Error ? error.message : '未知错误';
        throw new UpstreamHttpException(
          { ok: false, error: `${stationName} 天气预报获取失败：${msg}` },
          502,
        );
      })
      .finally(() => this.inflight.delete(key));
    this.inflight.set(key, task);
    return task;
  }

  async getForecast(cityInput: string, force = false): Promise<ForecastPayload> {
    const city = String(cityInput || '').trim();
    if (!city || city.length > 40 || !/^[\p{L}\p{N}\s,.'\-]+$/u.test(city)) {
      throw new BizError('城市名称不合法（仅支持中文/字母/数字及常见分隔符号，最长 40 字）');
    }
    const key = city.toLowerCase();
    const cached = this.cache.get(key);
    if (!force && cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.data;

    const pending = this.inflight.get(key);
    if (pending) return pending;

    const task = this.fetchUpstream(city)
      .then((data) => {
        this.cache.set(key, { at: Date.now(), data });
        return data;
      })
      .catch((error: unknown) => {
        if (cached) {
          return { ...cached.data, stale: true, note: '和风天气暂时不可用，当前展示最近一次缓存结果' };
        }
        const msg = error instanceof Error ? error.message : '未知错误';
        throw new UpstreamHttpException(
          { ok: false, error: `天气预报获取失败：${msg}` },
          502,
        );
      })
      .finally(() => this.inflight.delete(key));
    this.inflight.set(key, task);
    return task;
  }

  private async fetchUpstream(city: string): Promise<ForecastPayload> {
    const { key: apiKey, geoKey, apiBase, geoBase } = this.cfg.effective();
    if (!apiKey) throw new Error('未配置和风天气 Key，请在「系统设置 → 外部凭证 → 和风天气凭证」填写');
    const location = await lookupLocation(geoBase, geoKey || apiKey, city);

    const query = `location=${encodeURIComponent(location.query)}&key=${encodeURIComponent(apiKey)}`;
    const [now, daily, hourly] = await Promise.all([
      this.getJson<QwNowResponse>(`${apiBase}/v7/weather/now?${query}`),
      this.getJson<Qw3dResponse>(`${apiBase}/v7/weather/30d?${query}`),
      this.getJson<Qw24hResponse>(`${apiBase}/v7/weather/24h?${query}`),
    ]);
    return this.normalize(city, location, now, daily, hourly);
  }

  private async fetchStationUpstream(
    city: string,
    stationName: string,
    address: string,
  ): Promise<ForecastPayload> {
    const { key: apiKey, geoKey, apiBase, geoBase } = this.cfg.effective();
    if (!apiKey) throw new Error('未配置和风天气 Key，请在「系统设置 → 外部凭证 → 和风天气凭证」填写');
    const location = await lookupLocation(geoBase, geoKey || apiKey, city, address);
    if (!location.lat || !location.lon) {
      throw new Error('站点地址未解析到精确坐标，请检查地理编码服务配置');
    }
    const query = `location=${encodeURIComponent(location.query)}&key=${encodeURIComponent(apiKey)}`;
    // 站点前 7 天用格点预报保留站点差异；格点 30 天权限不足，后续天数用区域 30 天预报补齐。
    const [gridDaily, hourly, fallbackDaily] = await Promise.all([
      this.getJson<Qw3dResponse>(`${apiBase}/v7/grid-weather/7d?${query}`),
      this.getJson<Qw24hResponse>(`${apiBase}/v7/grid-weather/24h?${query}`),
      this.getJson<Qw3dResponse>(`${apiBase}/v7/weather/30d?${query}`).catch(() => null),
    ]);
    const byDate = new Map<string, QwDaily>();
    (fallbackDaily && fallbackDaily.daily || []).forEach((d) => {
      const date = d.fxDate || d.date || '';
      if (date) byDate.set(date, d);
    });
    (gridDaily.daily || []).forEach((d) => {
      const date = d.fxDate || d.date || '';
      if (!date) return;
      byDate.set(date, { ...(byDate.get(date) || {}), ...d });
    });
    const daily: Qw3dResponse = {
      code: '200',
      daily: Array.from(byDate.values())
        .sort((a, b) => String(a.fxDate || a.date).localeCompare(String(b.fxDate || b.date)))
        .slice(0, 30),
    };
    const payload = this.normalizeGrid(stationName, location, daily, hourly);
    payload.note = fallbackDaily ? '前7天站点格点预报，8-30天区域预报' : '按经纬度格点预报';
    return payload;
  }

  private async getJson<T>(url: string): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        headers: { Accept: 'application/json', 'User-Agent': 'Aeolus-Workbench/1.0' },
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`和风天气 HTTP ${res.status}`);
      const data = (await res.json()) as T & { code?: string | number };
      if (String(data.code) !== '200') throw new Error(`和风天气 ${errorText(data.code)}`);
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  private normalize(
    city: string,
    location: GeoLocation,
    nowRes: QwNowResponse,
    dailyRes: Qw3dResponse,
    hourlyRes: Qw24hResponse,
  ): ForecastPayload {
    const now = nowRes.now ?? {};
    const daily = dailyRes.daily ?? [];
    const hourly = hourlyRes.hourly ?? [];

    const days: ForecastDay[] = daily.map((d) => {
      const label = d.textDay || '未知';
      const min = num(d.tempMin);
      const max = num(d.tempMax);
      return {
        date: d.fxDate || d.date || '',
        minTemp: min,
        maxTemp: max,
        avgTemp: Number(((min + max) / 2).toFixed(1)),
        uvIndex: num(d.uvIndex),
        precip: num(d.precip),
        sunrise: d.sunrise || '',
        sunset: d.sunset || '',
        label,
        icon: iconOf(d.iconDay, label),
        code: d.iconDay || '',
      };
    });

    const hours: ForecastHour[] = hourly.map((h) => {
      const label = h.text || '未知';
      return {
        time: hourOf(h.fxTime || h.time),
        temp: num(h.temp),
        feelsLike: num(h.temp),
        label,
        icon: iconOf(h.icon, label),
        code: h.icon || '',
        precip: num(h.precip),
        windSpeed: num(h.windSpeed),
        windDir: h.windDir || '',
        humidity: num(h.humidity),
        pressure: num(h.pressure),
      };
    });

    // 市级名称由卡片标题承担，副标题只保留省/区等信息；同时去掉与城市同名的重复项。
    const areaParts = Array.from(new Set(
      [location.admin1, location.admin2, location.name].filter(Boolean),
    )).filter((part) => part !== city);
    return {
      ok: true,
      city,
      area: areaParts.join(' · '),
      country: location.country || '',
      latitude: location.lat || '',
      longitude: location.lon || '',
      source: SOURCE_NAME,
      fetchedAt: new Date().toISOString(),
      stale: false,
      note: '',
      current: {
        label: now.text || '未知',
        icon: iconOf(now.icon, now.text || ''),
        code: now.icon || '',
        temp: num(now.temp),
        feelsLike: num(now.feelsLike),
        humidity: num(now.humidity),
        windSpeed: num(now.windSpeed),
        windDir: now.windDir || '',
        precip: num(now.precip),
        uvIndex: daily[0] ? num(daily[0].uvIndex) : 0,
        visibility: num(now.vis),
        pressure: num(now.pressure),
        observedAt: now.obsTime || '',
      },
      days,
      hours,
    };
  }

  /** 站点格点预报归一化：天气字段来自 /v7/grid-weather/3d 与 /v7/grid-weather/24h。 */
  private normalizeGrid(
    city: string,
    location: GeoLocation,
    dailyRes: Qw3dResponse,
    hourlyRes: Qw24hResponse,
  ): ForecastPayload {
    const daily = dailyRes.daily ?? [];
    const hourly = hourlyRes.hourly ?? [];

    const days: ForecastDay[] = daily.map((d) => {
      const label = d.textDay || '未知';
      const min = num(d.tempMin);
      const max = num(d.tempMax);
      return {
        date: d.fxDate || d.date || '',
        minTemp: min,
        maxTemp: max,
        avgTemp: Number(((min + max) / 2).toFixed(1)),
        uvIndex: num(d.uvIndex),
        precip: num(d.precip),
        sunrise: d.sunrise || '',
        sunset: d.sunset || '',
        label,
        icon: iconOf(d.iconDay, label),
        code: d.iconDay || '',
      };
    });

    const hours: ForecastHour[] = hourly.map((h) => {
      const label = h.text || '未知';
      return {
        time: gridHourOf(h.fxTime || h.time),
        temp: num(h.temp),
        feelsLike: num(h.temp),
        label,
        icon: iconOf(h.icon, label),
        code: h.icon || '',
        precip: num(h.precip),
        windSpeed: num(h.windSpeed),
        windDir: h.windDir || '',
        humidity: num(h.humidity),
        pressure: num(h.pressure),
      };
    });

    const currentHour = hourly[0] || {};
    const currentLabel = currentHour.text || '未知';
    const areaParts = Array.from(new Set(
      [location.admin1, location.admin2, location.name].filter(Boolean),
    )).filter((part) => part !== city);
    return {
      ok: true,
      city,
      area: areaParts.join(' · '),
      country: location.country || '',
      latitude: location.lat || '',
      longitude: location.lon || '',
      source: SOURCE_NAME,
      fetchedAt: new Date().toISOString(),
      stale: false,
      note: '按经纬度格点预报',
      current: {
        label: currentLabel,
        icon: iconOf(currentHour.icon, currentLabel),
        code: currentHour.icon || '',
        temp: num(currentHour.temp),
        feelsLike: num(currentHour.temp),
        humidity: num(currentHour.humidity),
        windSpeed: num(currentHour.windSpeed),
        windDir: currentHour.windDir || '',
        precip: num(currentHour.precip),
        uvIndex: daily[0] ? num(daily[0].uvIndex) : 0,
        visibility: num(currentHour.vis),
        pressure: num(currentHour.pressure),
        observedAt: currentHour.fxTime || '',
      },
      days,
      hours,
    };
  }
}
