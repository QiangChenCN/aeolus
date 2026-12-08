<template>
  <div class="wf">
    <el-card class="wf-page-card" shadow="never">
      <template #header>
        <div class="wf-bar">
          <h1 class="v-title">天气预报</h1>
          <span class="sp" />
          <el-radio-group v-model="viewMode" class="wf-mode" size="small">
            <el-radio-button value="hour">小时</el-radio-button>
            <el-radio-button value="day">天</el-radio-button>
          </el-radio-group>
          <el-button size="small" :loading="loading" @click="refreshAll">
            <el-icon><Refresh /></el-icon>刷新
          </el-button>
        </div>
      </template>

      <el-alert v-if="error" type="error" :closable="false" show-icon class="wf-hint">{{ error }}</el-alert>

      <div v-loading="loading" class="wf-body">
        <div v-if="cityCards.length" class="wf-grid">
          <div v-for="card in cityCards" :key="card.city" class="wf-card" :class="'theme-' + card.theme">
            <el-button
              v-if="card.stations.length"
              class="wf-card-expand"
              link
              size="small"
              :aria-label="expandedCities[card.city] ? '收起站点' : '展开站点'"
              :title="expandedCities[card.city] ? '收起站点' : `展开 ${card.stations.length} 个站点`"
              @click="toggleStations(card.city)"
            >
              <svg
                class="wf-chevron"
                :class="{ 'is-open': expandedCities[card.city] }"
                viewBox="0 0 16 16"
                aria-hidden="true"
              >
                <path d="M6 3.5L10.5 8L6 12.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </el-button>

            <div v-if="!expandedCities[card.city] || !card.stations.length" class="wf-card-main">
              <div class="wf-card-left">
                <div class="wf-card-head">
                  <div>
                    <div class="wf-card-title-row">
                      <span class="wf-card-title">{{ card.city }}</span>
                    </div>
                    <div class="wf-card-area">{{ card.area }}</div>
                  </div>
                  <i
                    v-if="card.data"
                    class="wf-qi wf-card-icon"
                    :class="['qi-' + qiCode(card.data.current), 'ic-' + card.data.current.icon]"
                  />
                </div>
                <template v-if="card.data">
                  <div class="wf-card-now">
                    <strong>{{ fmtTemp(card.data.current.temp) }}<span>°</span></strong>
                    <div>{{ card.data.current.label }} · 体感 {{ fmtTemp(card.data.current.feelsLike) }}°</div>
                  </div>
                  <div class="wf-live-metrics">
                    <span><em>湿度</em>{{ card.data.current.humidity }}%</span>
                    <span><em>风速</em>{{ card.data.current.windDir }} {{ card.data.current.windSpeed }} km/h</span>
                    <span><em>降水</em>{{ card.data.current.precip }} mm</span>
                    <span><em>紫外线</em>{{ card.data.current.uvIndex }}</span>
                    <span><em>能见度</em>{{ card.data.current.visibility }} km</span>
                    <span><em>气压</em>{{ card.data.current.pressure }} hPa</span>
                  </div>
                  <div v-if="card.tips.length" class="wf-card-tips">
                    <span v-for="t in card.tips.slice(0, 2)" :key="t.text" :class="'tone-' + t.tone">{{ t.text }}</span>
                  </div>
                </template>
              </div>

              <div class="wf-card-right">
                <div class="wf-forecast-head">
                  <span>{{ viewMode === 'day' ? '未来30天降水' : '未来 24 小时降水' }}</span>
                </div>
                <template v-if="card.data">
                  <div v-if="card.chart.points.length" class="wf-chart" :style="{ '--wf-chart-width': card.chart.width + 'px' }">
                    <div class="wf-chart-scroll">
                      <div class="wf-chart-ticks">
                        <div v-for="p in card.chart.points" :key="p.key" class="wf-chart-tick">
                          <span v-if="viewMode === 'day'" class="wf-tick-label">{{ p.label }}</span>
                          <i class="wf-qi wf-tick-icon" :class="['qi-' + p.code, 'ic-' + p.icon]" />
                          <span class="wf-tick-desc">{{ p.desc }}</span>
                          <span class="wf-tick-temp">{{ p.tempText }}</span>
                        </div>
                      </div>
                      <div class="wf-chart-plot">
                        <svg class="wf-chart-svg" :viewBox="`0 0 ${card.chart.width} ${card.chart.height}`" preserveAspectRatio="none">
                          <defs>
                            <linearGradient :id="`wf-area-${card.svgKey}`" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" :stop-color="card.chart.stroke" stop-opacity="0.22" />
                              <stop offset="100%" :stop-color="card.chart.stroke" stop-opacity="0" />
                            </linearGradient>
                            <linearGradient
                              v-for="seg in card.chart.segments"
                              :key="seg.key"
                              :id="`wf-line-${card.svgKey}-${seg.index}`"
                              gradientUnits="userSpaceOnUse"
                              :x1="seg.x1"
                              :y1="seg.y1"
                              :x2="seg.x2"
                              :y2="seg.y2"
                            >
                              <stop offset="0%" :stop-color="seg.fromColor" />
                              <stop offset="100%" :stop-color="seg.toColor" />
                            </linearGradient>
                          </defs>
                          <path :d="card.chart.area" :fill="`url(#wf-area-${card.svgKey})`" />
                          <path
                            v-for="seg in card.chart.segments"
                            :key="seg.key"
                            :d="seg.path"
                            fill="none"
                            :stroke="`url(#wf-line-${card.svgKey}-${seg.index})`"
                            stroke-width="2"
                            stroke-linecap="round"
                            vector-effect="non-scaling-stroke"
                          />
                        </svg>
                        <div class="wf-chart-values" aria-hidden="true">
                          <span
                            v-for="p in card.chart.points"
                            :key="p.key"
                            class="wf-chart-value"
                            :style="chartValueStyle(p, card.chart)"
                          >{{ p.precipText }}</span>
                        </div>
                      </div>
                      <div v-if="viewMode === 'hour'" class="wf-chart-hours">
                        <span v-for="p in card.chart.points" :key="p.key" class="wf-hour-label">{{ p.label }}</span>
                      </div>
                    </div>
                  </div>
                  <div v-else class="wf-card-empty">暂无预测数据</div>
                  <div v-if="card.data.stale" class="wf-card-foot">
                    <span class="wf-stale">缓存数据</span>
                  </div>
                </template>
                <div v-else class="wf-card-error">
                  <span>{{ card.error || '正在加载…' }}</span>
                  <el-button size="small" link type="primary" :loading="card.loading" @click="loadCity(card.city, true)">重试</el-button>
                </div>
              </div>
            </div>

            <div
              v-if="card.stations.length && expandedCities[card.city]"
              class="wf-stations is-only"
            >
              <div class="wf-stations-head">
                <span>{{ card.city }} · 站点天气</span>
              </div>
              <div class="wf-station-grid">
                <div v-for="s in card.stations" :key="s.key" class="wf-station-card" :class="'theme-' + s.theme">
                  <div class="wf-station-main">
                    <div class="wf-station-left">
                      <div class="wf-station-head">
                        <div class="wf-station-meta">
                          <div class="wf-station-name">{{ s.name }}</div>
                          <div class="wf-station-address" :title="s.address">{{ s.address || '未维护地址' }}</div>
                        </div>
                      </div>
                      <i
                        v-if="s.data"
                        class="wf-qi wf-station-icon"
                        :class="['qi-' + qiCode(s.data.current), 'ic-' + s.data.current.icon]"
                      />
                      <template v-if="s.data">
                        <div class="wf-station-now">
                          <strong>{{ fmtTemp(s.data.current.temp) }}°</strong>
                          <span>{{ s.data.current.label }} · 体感 {{ fmtTemp(s.data.current.feelsLike) }}°</span>
                        </div>
                      </template>
                    </div>

                    <div class="wf-station-right">
                      <template v-if="s.data">
                        <div class="wf-forecast-head">
                          {{ viewMode === 'day' ? '未来30天降水' : '未来 24 小时降水' }}
                        </div>
                        <div v-if="s.chart.points.length" class="wf-chart wf-station-chart" :style="{ '--wf-chart-width': s.chart.width + 'px' }">
                          <div class="wf-chart-scroll">
                            <div class="wf-chart-ticks">
                              <div v-for="p in s.chart.points" :key="p.key" class="wf-chart-tick">
                                <span v-if="viewMode === 'day'" class="wf-tick-label">{{ p.label }}</span>
                                <i class="wf-qi wf-tick-icon" :class="['qi-' + p.code, 'ic-' + p.icon]" />
                                <span class="wf-tick-desc">{{ p.desc }}</span>
                                <span class="wf-tick-temp">{{ p.tempText }}</span>
                              </div>
                            </div>
                            <div class="wf-chart-plot">
                              <svg class="wf-chart-svg" :viewBox="`0 0 ${s.chart.width} ${s.chart.height}`" preserveAspectRatio="none">
                                <defs>
                                  <linearGradient :id="`wf-area-${s.svgKey}`" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="0%" :stop-color="s.chart.stroke" stop-opacity="0.22" />
                                    <stop offset="100%" :stop-color="s.chart.stroke" stop-opacity="0" />
                                  </linearGradient>
                                  <linearGradient
                                    v-for="seg in s.chart.segments"
                                    :key="seg.key"
                                    :id="`wf-line-${s.svgKey}-${seg.index}`"
                                    gradientUnits="userSpaceOnUse"
                                    :x1="seg.x1"
                                    :y1="seg.y1"
                                    :x2="seg.x2"
                                    :y2="seg.y2"
                                  >
                                    <stop offset="0%" :stop-color="seg.fromColor" />
                                    <stop offset="100%" :stop-color="seg.toColor" />
                                  </linearGradient>
                                </defs>
                                <path :d="s.chart.area" :fill="`url(#wf-area-${s.svgKey})`" />
                                <path
                                  v-for="seg in s.chart.segments"
                                  :key="seg.key"
                                  :d="seg.path"
                                  fill="none"
                                  :stroke="`url(#wf-line-${s.svgKey}-${seg.index})`"
                                  stroke-width="2"
                                  stroke-linecap="round"
                                  vector-effect="non-scaling-stroke"
                                />
                              </svg>
                              <div class="wf-chart-values" aria-hidden="true">
                                <span
                                  v-for="p in s.chart.points"
                                  :key="p.key"
                                  class="wf-chart-value"
                                  :style="chartValueStyle(p, s.chart)"
                                >{{ p.precipText }}</span>
                              </div>
                            </div>
                            <div v-if="viewMode === 'hour'" class="wf-chart-hours">
                              <span v-for="p in s.chart.points" :key="p.key" class="wf-hour-label">{{ p.label }}</span>
                            </div>
                          </div>
                        </div>
                        <div v-else class="wf-card-empty">暂无预测数据</div>
                      </template>
                      <div v-else class="wf-station-error">
                        <span>{{ s.error || '正在加载…' }}</span>
                        <el-button v-if="s.address" size="small" link type="primary" :loading="s.loading" @click="loadStation(s.city, s.id, true)">重试</el-button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <el-empty
          v-else-if="!loading"
          description="站点配置中尚未维护城市"
          :image-size="72"
        />
      </div>
    </el-card>
  </div>
</template>

<script setup>
import { computed, onMounted, reactive, ref } from 'vue';
import { fetchOrgStructure } from '@shared/api/staff.js';
import { fetchStationManagers } from '@shared/api/dashboards.js';
import {
  fetchWeatherForecast,
  fetchWeatherForecastBatch,
  fetchWeatherForecastStationBatch,
} from '@shared/api/weather-forecast.js';
import '../../assets/qweather-icons/qweather-icons.css';

/* 和风官方图标库：qweather-icons，图标名与 API 的 icon 字段一致。 */
const ICON_FALLBACK = {
  sun: '100',
  partly: '101',
  cloudy: '102',
  overcast: '103',
  fog: '109',
  rain: '103',
  snow: '113',
  thunder: '104',
  unknown: '102',
};
function qiCode(info) {
  const code = String((info && info.code) || '');
  return /^\d+$/.test(code) ? code : (ICON_FALLBACK[info && info.icon] || '102');
}

const cities = ref([]);
const cityStations = reactive({});
const expandedCities = reactive({});
const viewMode = ref('hour');
const forecasts = reactive({});
const errors = reactive({});
const busyCities = reactive({});
const stationForecasts = reactive({});
const stationErrors = reactive({});
const busyStations = reactive({});
const loading = ref(false);
const error = ref('');

function pad(n) { return String(n).padStart(2, '0'); }

function fmtTemp(v) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return '--';
  return String(Number(v));
}

function stationKey(city, stationId) { return `${city}::${stationId}`; }
function svgId(v) { return String(v).replace(/[^\w\u4e00-\u9fa5-]/g, '_'); }
function toggleStations(city) { expandedCities[city] = !expandedCities[city]; }
function chartValueStyle(p, chart) {
  const x = Math.round((p.x / (chart.width || 1)) * 10000) / 100;
  const y = Math.round(((p.y - 7) / (chart.height || 1)) * 10000) / 100;
  return { left: `${x}%`, top: `${y}%` };
}

function dayLabel(date, index) {
  if (!date) return `第 ${index + 1} 天`;
  const now = new Date();
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const names = ['今天', '明天', '后天'];
  if (date === today) return names[0];
  const d = new Date(`${now.getFullYear()}, ${now.getMonth() + 1}, ${now.getDate()}`);
  d.setDate(d.getDate() + index);
  const target = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  if (date === target && index < names.length) return names[index];
  const parts = date.split('-');
  const week = new Date(`${date}T00:00:00`).getDay();
  return `${parts[1]}-${parts[2]} 周${'日一二三四五六'[week]}`;
}

function areaOf(data) {
  if (!data) return '';
  const parts = String(data.area || '').split('·').map((s) => s.trim()).filter(Boolean);
  return Array.from(new Set([data.country, ...parts].filter(Boolean)))
    .filter((part) => part !== data.city)
    .join(' · ');
}

function themeOf(data) {
  const icon = data && data.current && data.current.icon;
  if (icon === 'rain' || icon === 'thunder') return 'rain';
  if (icon === 'snow') return 'snow';
  if (icon === 'fog') return 'fog';
  if (icon === 'sun' || icon === 'partly') return 'sun';
  return 'cloud';
}

function tipsOf(data) {
  const c = data && data.current;
  const d = data && data.days && data.days[0];
  if (!c) return [];
  const out = [];
  if (Number(c.precip) > 0 || Number(d && d.precip) > 0) out.push({ text: '有降水，记得带伞', tone: 'blue' });
  if (Number(c.uvIndex) >= 6) out.push({ text: '紫外线较强，注意防晒', tone: 'orange' });
  if (Number(c.windSpeed) >= 20) out.push({ text: '风力较大，注意防风', tone: 'purple' });
  if (Number(c.temp) <= 5) out.push({ text: '气温较低，注意保暖', tone: 'blue' });
  if (Number(c.temp) >= 30) out.push({ text: '气温较高，注意补水', tone: 'orange' });
  if (Number(c.humidity) >= 80) out.push({ text: '湿度较高，体感偏闷', tone: 'gray' });
  if (!out.length) out.push({ text: '天气平稳，适合出行', tone: 'green' });
  return out;
}

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function mixColor(from, to, ratio) {
  const k = Math.max(0, Math.min(1, ratio));
  const a = from.replace('#', '');
  const b = to.replace('#', '');
  const channels = [0, 2, 4].map((i) => {
    const av = parseInt(a.slice(i, i + 2), 16);
    const bv = parseInt(b.slice(i, i + 2), 16);
    return Math.round(av + (bv - av) * k).toString(16).padStart(2, '0');
  });
  return `#${channels.join('')}`;
}

function precipColor(precip, maxPrecip, medianPrecip) {
  if (precip <= 0 || maxPrecip <= 0) return '#3b82f6';
  if (precip >= maxPrecip) return '#ef4444';
  if (medianPrecip > 0 && precip <= medianPrecip) {
    return mixColor('#3b82f6', '#f97316', precip / medianPrecip);
  }
  if (medianPrecip > 0 && maxPrecip > medianPrecip) {
    return mixColor('#f97316', '#ef4444', (precip - medianPrecip) / (maxPrecip - medianPrecip));
  }
  return mixColor('#3b82f6', '#ef4444', precip / maxPrecip);
}

function smoothControls(points, index) {
  const r = (v) => Math.round(v * 10) / 10;
  const p0 = points[Math.max(0, index - 1)];
  const p1 = points[index];
  const p2 = points[index + 1];
  const p3 = points[Math.min(points.length - 1, index + 2)];
  return {
    c1x: r(p1.x + (p2.x - p0.x) / 6),
    c1y: r(p1.y + (p2.y - p0.y) / 6),
    c2x: r(p2.x - (p3.x - p1.x) / 6),
    c2y: r(p2.y - (p3.y - p1.y) / 6),
  };
}

function smoothLinePath(points) {
  if (!points.length) return '';
  let d = `M ${points[0].x},${points[0].y}`;
  points.slice(1).forEach((point, i) => {
    const c = smoothControls(points, i);
    d += ` C ${c.c1x},${c.c1y} ${c.c2x},${c.c2y} ${point.x},${point.y}`;
  });
  return d;
}

function chartOf(data, mode) {
  const empty = { points: [], segments: [], line: '', area: '', width: 320, height: 56, stroke: '#3b82f6' };
  if (!data) return empty;
  const source = mode === 'day'
    ? (data.days || []).map((d, i) => ({
      key: d.date || `d-${i}`,
      label: dayLabel(d.date, i),
      icon: d.icon,
      code: qiCode(d),
      desc: d.label,
      precip: num(d.precip),
      precipText: fmtTemp(d.precip),
      tempText: `${fmtTemp(d.maxTemp)}° / ${fmtTemp(d.minTemp)}°`,
    }))
    : (data.hours || []).map((h, i) => ({
      key: h.time || `h-${i}`,
      label: `${String(h.time || '').slice(0, 5)}`,
      icon: h.icon,
      code: qiCode(h),
      desc: h.label,
      precip: num(h.precip),
      precipText: fmtTemp(h.precip),
      tempText: `${fmtTemp(h.temp)}°`,
    }));
  if (!source.length) return empty;

  const width = Math.max(320, source.length * 56);
  const height = 56;
  const values = source.map((item) => Math.max(0, item.precip));
  const sorted = [...values].sort((a, b) => a - b);
  const maxPrecip = sorted.length ? sorted[sorted.length - 1] : 0;
  const middle = Math.floor(sorted.length / 2);
  const medianPrecip = sorted.length
    ? (sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2)
    : 0;
  const points = source.map((item, i) => {
    const precipRatio = maxPrecip > 0 ? Math.max(0, item.precip) / maxPrecip : 0;
    return {
      ...item,
      x: Math.round((i + 0.5) * (width / source.length)),
      y: Math.round(44 - precipRatio * 30),
    };
  });
  const segments = points.slice(1).map((point, i) => {
    const from = points[i];
    const c = smoothControls(points, i);
    return {
      key: `${from.key}-${point.key}`,
      index: i,
      x1: from.x,
      y1: from.y,
      x2: point.x,
      y2: point.y,
      path: `M ${from.x},${from.y} C ${c.c1x},${c.c1y} ${c.c2x},${c.c2y} ${point.x},${point.y}`,
      fromColor: precipColor(from.precip, maxPrecip, medianPrecip),
      toColor: precipColor(point.precip, maxPrecip, medianPrecip),
    };
  });
  const smoothLine = smoothLinePath(points);
  const area = `${smoothLine} L ${points[points.length - 1].x},${height} L ${points[0].x},${height} Z`;
  return {
    points,
    segments,
    line: smoothLine,
    area,
    width,
    height,
    stroke: '#3b82f6',
  };
}

const cityCards = computed(() => cities.value.map((city) => {
      const data = forecasts[city] || null;
      const stations = (cityStations[city] || [])
        .filter((station) => !!station.address)
        .map((station) => {
        const key = stationKey(city, station.id);
        const stationData = stationForecasts[key] || null;
        return {
          key,
          svgKey: svgId(key),
          city,
          id: station.id,
          name: station.name || station.id,
          address: station.address || '',
          data: stationData,
          area: areaOf(stationData),
          theme: themeOf(stationData),
          chart: chartOf(stationData, viewMode.value),
          error: stationErrors[key] || (station.address ? '' : '站点未维护地址，无法精确定位'),
          loading: !!busyStations[key],
        };
      });
      return {
        city,
        svgKey: svgId(city),
        data,
        day: (data && data.days && data.days[0]) || {},
        area: areaOf(data),
        theme: themeOf(data),
        tips: tipsOf(data),
        chart: chartOf(data, viewMode.value),
        stations,
        error: errors[city] || '',
        loading: !!busyCities[city],
      };
  }));

async function loadAll(force = false) {
  if (!cities.value.length) return;
  loading.value = true;
  error.value = '';
  cities.value.forEach((city) => { busyCities[city] = true; });
  try {
    const res = await fetchWeatherForecastBatch(cities.value, force);
    const items = (res && res.items) || [];
    items.forEach((item) => {
      if (item.ok && item.data) {
        forecasts[item.city] = item.data;
        delete errors[item.city];
      } else {
        errors[item.city] = item.error || '获取失败';
      }
    });
    cities.value.forEach((city) => {
      if (!items.some((item) => item.city === city)) errors[city] = '未返回天气数据';
      busyCities[city] = false;
    });
  } catch (e) {
    error.value = e && e.message ? e.message : '天气预报加载失败，请稍后重试';
    cities.value.forEach((city) => { busyCities[city] = false; });
  } finally {
    loading.value = false;
  }
}

async function loadCity(city, force = false) {
  busyCities[city] = true;
  try {
    const res = await fetchWeatherForecast(city, force);
    forecasts[city] = res;
    delete errors[city];
  } catch (e) {
    errors[city] = e && e.message ? e.message : '获取失败';
  } finally {
    busyCities[city] = false;
  }
}

async function loadStations(force = false) {
  const inputs = [];
  cities.value.forEach((city) => {
    (cityStations[city] || []).forEach((station) => {
      if (!station.address) return;
      const key = stationKey(city, station.id);
      busyStations[key] = true;
      inputs.push({
        city,
        stationId: station.id,
        stationName: station.name || station.id,
        address: station.address,
      });
    });
  });
  if (!inputs.length) return;
  loading.value = true;
  try {
    const res = await fetchWeatherForecastStationBatch(inputs, force);
    const items = (res && res.items) || [];
    items.forEach((item) => {
      const key = stationKey(item.city, item.stationId);
      if (item.ok && item.data) {
        stationForecasts[key] = item.data;
        delete stationErrors[key];
      } else {
        stationErrors[key] = item.error || '获取失败';
      }
    });
    inputs.forEach((input) => {
      const key = stationKey(input.city, input.stationId);
      if (!items.some((item) => stationKey(item.city, item.stationId) === key)) {
        stationErrors[key] = '未返回天气数据';
      }
    });
  } catch (e) {
    error.value = e && e.message ? e.message : '站点天气加载失败，请稍后重试';
  } finally {
    inputs.forEach((input) => { busyStations[stationKey(input.city, input.stationId)] = false; });
    loading.value = false;
  }
}

async function loadStation(city, stationId, force = false) {
  const station = (cityStations[city] || []).find((s) => s.id === stationId);
  if (!station || !station.address) return;
  const key = stationKey(city, stationId);
  busyStations[key] = true;
  try {
    const res = await fetchWeatherForecastStationBatch([{
      city,
      stationId,
      stationName: station.name || stationId,
      address: station.address,
    }], force);
    const item = (res && res.items && res.items[0]) || null;
    if (item && item.ok && item.data) {
      stationForecasts[key] = item.data;
      delete stationErrors[key];
    } else {
      stationErrors[key] = (item && item.error) || '获取失败';
    }
  } catch (e) {
    stationErrors[key] = e && e.message ? e.message : '获取失败';
  } finally {
    busyStations[key] = false;
  }
}

async function refreshAll() {
  await loadAll(true);
  await loadStations(true);
}

async function init() {
  loading.value = true;
  error.value = '';
  try {
    const r = await fetchOrgStructure();
    if (!r || !r.ok) throw new Error((r && r.error) || '读取站点配置失败');

    const list = Object.keys(r.cities || {})
      .sort((a, b) => a.localeCompare(b, 'zh-CN'));
    Object.keys(cityStations).forEach((city) => { delete cityStations[city]; });
    cities.value = list;
    list.forEach((city) => {
      cityStations[city] = (r.cities[city] || [])
        .map((s) => (typeof s === 'object'
          ? { id: String(s.id || ''), name: String(s.name || s.id || '') }
          : { id: String(s || ''), name: String(s || '') }))
        .filter((s) => s.id);
    });

    try {
      const managers = await fetchStationManagers();
      const byId = new Map(
        ((managers && managers.stations) || [])
          .map((s) => [String(s.station_id || s.id || ''), s]),
      );
      list.forEach((city) => {
        (cityStations[city] || []).forEach((station) => {
          const entry = byId.get(station.id);
          if (entry && entry.address) station.address = String(entry.address).trim();
        });
      });
    } catch {
      /* 站点地址读不到时，站点卡片会提示未维护地址 */
    }

    await loadAll(false);
    await loadStations(false);
  } catch (e) {
    error.value = e && e.message ? e.message : '读取站点配置失败';
  } finally {
    loading.value = false;
  }
}

onMounted(init);
</script>

<style scoped>
.wf { padding: var(--sp-20); height: 100%; box-sizing: border-box; font-size: var(--el-font-size-small); }
.wf :deep(.el-button),
.wf :deep(.el-radio-button__inner),
.wf :deep(.el-alert__title),
.wf :deep(.el-alert__description),
.wf :deep(.el-empty__description p) { font-size: var(--el-font-size-small); }
.wf-page-card { box-sizing: border-box; }
.wf-bar { display: flex; align-items: center; gap: var(--sp-12); flex-wrap: wrap; }
.wf-bar .sp { flex: 1; }
.v-title { margin: 0; font-size: var(--el-font-size-extra-large); }
.wf-hint { margin-bottom: var(--sp-12); }

.wf-body { min-height: 240px; }
.wf-grid { display: flex; flex-direction: column; gap: var(--sp-16); }
.wf-card {
  position: relative; width: 100%;
  padding: var(--sp-16); border-radius: 12px;
  border: 1px solid var(--el-border-color-lighter);
  background: linear-gradient(150deg, #f8fafc 0%, #ffffff 70%);
  box-shadow: 0 2px 10px rgba(15, 23, 42, 0.04);
}
/* 左右两栏只做空间划分：无边框、无底色，保持同一张卡片的连续感。 */
.wf-card-main {
  display: grid; grid-template-columns: minmax(220px, 280px) 1fr;
  column-gap: var(--sp-8); align-items: stretch;
}
.wf-card-left {
  display: flex; flex-direction: column; justify-content: space-between;
  gap: var(--sp-12); min-width: 0;
}
.wf-card-right { min-width: 0; display: flex; flex-direction: column; gap: var(--sp-8); }
.wf-card.theme-rain { background: linear-gradient(150deg, #eff6ff 0%, #ffffff 72%); }
.wf-card.theme-snow { background: linear-gradient(150deg, #f0f9ff 0%, #ffffff 72%); }
.wf-card.theme-fog { background: linear-gradient(150deg, #f5f5f4 0%, #ffffff 72%); }
.wf-card.theme-sun { background: linear-gradient(150deg, #fffbeb 0%, #ffffff 72%); }

.wf-card-head {
  display: grid; grid-template-columns: auto 1fr; align-items: center;
  column-gap: var(--sp-12);
}
.wf-card-title-row { display: flex; align-items: center; gap: 4px; min-width: 0; }
.wf-card-title { font-size: 17px; font-weight: 700; color: var(--el-text-color-primary); }
.wf-card-expand {
  position: absolute; top: var(--sp-12); right: var(--sp-12); z-index: 2;
  height: 22px; margin-left: 0; padding: 0 2px;
}
.wf-chevron { display: block; width: 14px; height: 14px; transition: transform 0.18s ease; }
.wf-chevron.is-open { transform: rotate(90deg); }
.wf-card-area { font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary); }
.wf-qi { font-family: qweather-icons !important; font-style: normal; font-weight: normal; line-height: 1; }
.wf-card-icon {
  justify-self: center; transform: translateX(calc(var(--sp-8) / 2));
  font-size: 52px;
}
.wf-card-now { display: flex; align-items: baseline; gap: var(--sp-12); }
.wf-card-now strong { font-size: 38px; line-height: 1; color: #1d4ed8; }
.wf-card-now strong span { font-size: 18px; margin-left: 1px; }
.wf-card-now div { font-size: var(--el-font-size-extra-small); color: var(--el-text-color-regular); }

.wf-live-metrics { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px var(--sp-12); }
.wf-live-metrics span { font-size: var(--el-font-size-extra-small); color: var(--el-text-color-regular); }
.wf-live-metrics em { font-style: normal; color: var(--el-text-color-secondary); margin-right: 4px; }
.wf-forecast-head {
  font-size: var(--el-font-size-extra-small); font-weight: 600; color: var(--el-text-color-secondary);
}
.wf-chart { min-width: 0; }
.wf-card-right .wf-chart { margin-top: auto; }
.wf-chart-scroll { overflow-x: auto; overflow-y: hidden; padding-bottom: 4px; }
.wf-chart-plot { position: relative; overflow: visible; min-width: var(--wf-chart-width); }
.wf-card-right .wf-chart-plot { margin-top: var(--sp-32); }
.wf-chart-svg { display: block; width: 100%; height: 56px; overflow: visible; }
.wf-chart-ticks, .wf-chart-hours {
  display: grid; grid-auto-flow: column; grid-auto-columns: minmax(56px, 1fr);
  min-width: var(--wf-chart-width);
}
.wf-chart-ticks { padding-bottom: 2px; }
.wf-chart-hours { margin-top: 2px; }
.wf-hour-label {
  font-size: 11px; font-weight: 600; color: var(--el-text-color-primary);
  text-align: center; white-space: nowrap;
}
.wf-chart-tick {
  display: flex; flex-direction: column; align-items: center; gap: 2px; min-width: 0;
  font-size: 11px; color: var(--el-text-color-secondary); text-align: center;
}
.wf-chart-values { position: absolute; inset: 0; pointer-events: none; }
.wf-chart-value {
  position: absolute; transform: translate(-50%, -100%);
  font-size: 10px; line-height: 1; font-weight: 700; color: #1d4ed8;
  white-space: nowrap;
  text-shadow: 0 0 3px #fff, 0 0 3px #fff, 0 0 3px #fff;
}
.wf-tick-label { font-weight: 600; color: var(--el-text-color-primary); white-space: nowrap; }
.wf-tick-icon { font-size: 20px; }
.wf-tick-temp { color: var(--el-text-color-secondary); white-space: nowrap; }
.wf-tick-desc {
  max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.wf-card-empty { font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary); }
.wf-card-tips { display: flex; flex-wrap: wrap; gap: 6px; }
.wf-card-tips span { padding: 3px 8px; border-radius: 999px; font-size: var(--el-font-size-extra-small); border: 1px solid transparent; }
.wf-card-tips .tone-blue { color: #1d4ed8; background: #eff6ff; border-color: #dbeafe; }
.wf-card-tips .tone-orange { color: #b45309; background: #fffbeb; border-color: #fde68a; }
.wf-card-tips .tone-purple { color: #7e22ce; background: #faf5ff; border-color: #e9d5ff; }
.wf-card-tips .tone-green { color: #15803d; background: #f0fdf4; border-color: #bbf7d0; }
.wf-card-tips .tone-gray { color: #475569; background: #f8fafc; border-color: #e2e8f0; }

.wf-card-foot {
  display: flex; justify-content: space-between; gap: var(--sp-8);
  font-size: var(--el-font-size-extra-small); color: var(--el-text-color-secondary);
}
.wf-stale { color: #b45309; }
.wf-card-error {
  display: flex; flex-direction: column; align-items: flex-start; gap: var(--sp-8);
  min-height: 100px; font-size: var(--el-font-size-extra-small); color: var(--el-color-danger);
}

.wf-stations {
  margin-top: var(--sp-16); padding-top: var(--sp-12);
  border-top: 1px dashed var(--el-border-color-lighter);
}
.wf-stations.is-only {
  margin-top: 0; padding-top: 0; border-top: 0;
}
.wf-stations.is-only .wf-stations-head { padding-right: 36px; }
.wf-stations-head {
  display: flex; align-items: center; gap: var(--sp-8); flex-wrap: wrap;
  font-size: var(--el-font-size-large); font-weight: 700; color: var(--el-text-color-regular);
}
.wf-station-grid {
  display: grid; grid-template-columns: 1fr;
  gap: var(--sp-12); margin-top: var(--sp-8);
}
.wf-station-card {
  min-width: 0; padding: var(--sp-12); border-radius: 10px;
  border: 1px solid var(--el-border-color-lighter);
  background: rgba(255, 255, 255, 0.78);
}
.wf-station-card.theme-rain { background: linear-gradient(150deg, #eff6ff 0%, #ffffff 78%); }
.wf-station-card.theme-snow { background: linear-gradient(150deg, #f0f9ff 0%, #ffffff 78%); }
.wf-station-card.theme-fog { background: linear-gradient(150deg, #f5f5f4 0%, #ffffff 78%); }
.wf-station-card.theme-sun { background: linear-gradient(150deg, #fffbeb 0%, #ffffff 78%); }
.wf-station-main {
  display: grid; grid-template-columns: minmax(220px, 280px) 1fr;
  column-gap: var(--sp-8); align-items: stretch;
}
.wf-station-left {
  position: relative; padding-right: 64px;
  display: flex; flex-direction: column; justify-content: space-between;
  gap: var(--sp-8); min-width: 0;
}
.wf-station-right { min-width: 0; display: flex; flex-direction: column; gap: var(--sp-8); }
.wf-station-head { display: block; }
.wf-station-meta { min-width: 0; }
.wf-station-name { font-size: var(--el-font-size-small); font-weight: 700; color: var(--el-text-color-primary); }
.wf-station-address {
  max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: 11px; color: var(--el-text-color-secondary);
}
.wf-station-icon {
  position: absolute; top: 50%; right: var(--sp-12);
  transform: translateY(-50%);
  font-size: 48px;
}
.wf-station-now { display: flex; align-items: baseline; gap: var(--sp-8); margin: 6px 0; }
.wf-station-now strong { font-size: 24px; line-height: 1; color: #1d4ed8; }
.wf-station-now span { font-size: 11px; color: var(--el-text-color-secondary); }
.wf-station-chart .wf-chart-svg { height: 44px; }
.wf-station-error {
  display: flex; align-items: center; justify-content: space-between; gap: var(--sp-8);
  min-height: 56px; font-size: var(--el-font-size-extra-small); color: var(--el-color-danger);
}

.ic-sun { color: #f59e0b; }
.ic-partly { color: #eab308; }
.ic-cloudy, .ic-overcast, .ic-unknown { color: #94a3b8; }
.ic-fog { color: #a1a1aa; }
.ic-rain { color: #3b82f6; }
.ic-snow { color: #60a5fa; }
.ic-thunder { color: #8b5cf6; }

@media (max-width: 900px) {
  .wf-card-main { grid-template-columns: 1fr; row-gap: var(--sp-16); }
  .wf-station-grid { grid-template-columns: 1fr; }
  .wf-station-main { grid-template-columns: 1fr; row-gap: var(--sp-12); }
}
</style>
