// 天气预报看板接口：后端代理和风天气并做缓存/错误码归一，前端不直连外部数据源。
import { request } from './request.js';

const j = (body) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

export function fetchWeatherForecast(city, refresh = false) {
  const q = 'city=' + encodeURIComponent(city) + (refresh ? '&refresh=1' : '');
  return request('/weather-forecast/forecast?' + q, { timeout: 20000 });
}

/** 城市看板批量取数：后端限并发，单城失败不影响其他卡片。 */
export function fetchWeatherForecastBatch(cities, refresh = false) {
  return request('/weather-forecast/batch', { ...j({ cities, refresh }), timeout: 60000 });
}

/** 站点看板批量取数：按站点地址精确定位，后端限并发，单站失败不影响其他站点。 */
export function fetchWeatherForecastStationBatch(stations, refresh = false) {
  return request('/weather-forecast/station-batch', { ...j({ stations, refresh }), timeout: 120000 });
}
