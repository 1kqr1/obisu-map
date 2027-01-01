import "./style.css";
import type { ObisuMap } from "./map";
import { dailySchedules, todayInJapan } from "./daily";
import { escapeHtml, loadAppData, loadMapData, timeBandLabel } from "./data";
import { addDays, bandState, dateLabel, groupPlans, parseFavorites, roadLabel, STATIONS, type BandPlan } from "./plans";
import type { AppData, EnforcementSchedule, MapData } from "./types";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const dateInput = $<HTMLInputElement>("date-input");
const todayButton = $<HTMLButtonElement>("today-button");
const favoritesEl = $("favorites");
const resultsEl = $("daily-results");
const statusEl = $("daily-status");
const mapSection = $("map-section");
const mapBody = $("map-body");
const mapToggle = $<HTMLButtonElement>("map-toggle");
const mapStatus = $("map-status");
const routeForm = $<HTMLFormElement>("route-form");
const routeStatus = $("route-status");
const routeResults = $("route-results");
const clearRouteButton = $<HTMLButtonElement>("clear-route-button");

const FAVORITES_KEY = "favorite-stations";
function readFavorites(): string[] {
  try { return parseFavorites(localStorage.getItem(FAVORITES_KEY)); } catch { return []; }
}
let favorites = readFavorites();
let appData: AppData | null = null;
let followingToday = true;
let routeLine: GeoJSON.LineString | null = null;
dateInput.value = todayInJapan();

// ---- 一覧 ----

function render(): void {
  const today = todayInJapan();
  const date = dateInput.value;
  $("daily-heading").textContent = dateLabel(date, today);
  todayButton.hidden = date === today;
  if (!appData) return;
  const schedules = dailySchedules(appData.schedules, date);
  const covered = appData.hpCoverageDates.includes(date);
  renderFavorites(schedules, covered);
  renderPlans(schedules, covered);
  renderXInformation();
}

const BAND_NAMES: Record<string, [string, string]> = {
  early: ["早朝", "0〜6時（前日の夜から）"], day: ["昼間", "6〜18時"], night_early: ["夜間", "18時〜翌6時"],
};
function bandHeading(band: string): string {
  const [name, hours] = BAND_NAMES[band] ?? [timeBandLabel(band), ""];
  const state = dateInput.value === todayInJapan() ? bandState(dateInput.value, band) : null;
  const tag = state === "now" ? `<span class="tag tag-now">いま</span>` : state === "done" ? `<span class="tag">終了</span>` : "";
  return `<h3>${escapeHtml(name)}<small>${escapeHtml(hours)}</small>${tag}</h3>`;
}

function renderPlans(schedules: EnforcementSchedule[], covered: boolean): void {
  statusEl.textContent = !covered
    ? `この日の計画表はまだ取得できていません。${schedules.length ? "確認できた予定だけを表示しています。" : "予定がないという意味ではありません。"}`
    : schedules.length ? ""
    : "公表予定なし。県警の計画表に、この日の予定は載っていません。公表外の取締りが行われる場合があります。";
  statusEl.hidden = !statusEl.textContent;
  const plans: BandPlan[] = groupPlans(schedules);
  if (covered && schedules.length) {
    for (const band of ["day", "night_early"]) if (!plans.some(p => p.band === band)) plans.push({ band, roads: [] });
    const order = ["early", "day", "night_early"];
    plans.sort((a, b) => (order.indexOf(a.band) + 1 || 9) - (order.indexOf(b.band) + 1 || 9));
  }
  const links = sourceLinks(schedules);
  resultsEl.innerHTML = plans.map(plan => `<section class="band band-${escapeHtml(plan.band)}">${bandHeading(plan.band)}
    ${plan.roads.length ? `<dl>${plan.roads.map(r => `<div><dt>${escapeHtml(roadLabel(r.road))}</dt><dd>${r.stations.map(s =>
      `<button type="button" class="station${favorites.includes(s.name) ? " is-favorite" : ""}" data-segment-id="${escapeHtml(s.segmentId)}"
        aria-label="${escapeHtml(`${s.name}署管内 ${roadLabel(r.road)}を地図で見る`)}">${escapeHtml(s.name)}</button>`).join("")}</dd></div>`).join("")}</dl>`
      : `<p class="empty">公表予定なし</p>`}</section>`).join("")
    + (schedules.length ? `<p class="note">警察署の名前を押すと、地図でおおよその範囲を表示します。${links ? `出典: ${links}` : ""}</p>` : "");
}

function renderFavorites(schedules: EnforcementSchedule[], covered: boolean): void {
  if (!favorites.length) {
    favoritesEl.innerHTML = `<p class="note">よく走る署を選ぶと、その署の予定がいつも一番上に出ます。</p>`;
    return;
  }
  favoritesEl.innerHTML = `<ul>${favorites.map(name => {
    const plans = groupPlans(schedules.filter(s => s.police_station_raw === name));
    const detail = plans.length
      ? plans.map(p => `<span><b>${escapeHtml(BAND_NAMES[p.band]?.[0] ?? timeBandLabel(p.band))}</b>${p.roads.map(r => `<i>${escapeHtml(roadLabel(r.road))}</i>`).join("・")}</span>`).join("")
      : `<span class="empty">${covered ? "公表予定なし" : "計画表は未取得"}</span>`;
    return `<li class="${plans.length ? "has-plan" : ""}"><strong>${escapeHtml(name)}</strong><div>${detail}</div></li>`;
  }).join("")}</ul>`;
}

$("favorite-options").innerHTML = STATIONS.map(name =>
  `<label><input type="checkbox" value="${name}"${favorites.includes(name) ? " checked" : ""} /><span>${name}</span></label>`).join("");
$("favorite-options").addEventListener("change", () => {
  const checked = [...document.querySelectorAll<HTMLInputElement>("#favorite-options input:checked")].map(i => i.value);
  favorites = parseFavorites(JSON.stringify(checked));
  try { localStorage.setItem(FAVORITES_KEY, JSON.stringify(favorites)); } catch { /* 保存できない端末でも、この画面では使える */ }
  render();
});

const OFFICIAL_SOURCE = /^https:\/\/(?:www\.pref\.yamaguchi\.lg\.jp\/|x\.com\/YamaguchiPolice\/status\/\d+$)/;
function sourceLinks(rows: EnforcementSchedule[]): string {
  const sources = new Map<string, string>();
  for (const row of rows) for (const { source_url } of [row, ...(row.additional_sources ?? [])]) {
    if (OFFICIAL_SOURCE.test(source_url)) sources.set(source_url, source_url.includes("x.com") ? "公式X" : "県警HP");
  }
  return [...sources].map(([url, label]) => `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`).join(" · ");
}

// ---- 公式X ----

function renderXInformation(): void {
  if (!appData) return;
  const info = appData.xInformation;
  const verified = info.verified_at?.slice(0, 10) ?? "不明";
  $("x-information-status").textContent = info.status === "api" ? `公式X 最終取得: ${verified}`
    : info.status === "manual_snapshot" ? `${verified}に確認した投稿までを表示しています。自動更新は準備中です。`
    : "公式Xの情報を読み込めませんでした。";
  const notices = info.notices
    .filter(n => n.prefecture === "山口県" && (!n.dates.length || n.dates.includes(dateInput.value)))
    .sort((a, b) => b.published_at.localeCompare(a.published_at));
  // 市内予告は場所を特定できないため、地図の点や特定国道へ変換しない。
  $("x-notices").innerHTML = notices.map(n => `<article class="x-notice">
      <h3>${escapeHtml(n.title)}</h3>
      <p>${n.dates.length ? "" : "日付は原投稿を確認 / "}${escapeHtml(n.location)} / ${escapeHtml(timeBandLabel(n.time_band))}</p>
      ${n.location_accuracy === "city_level" ? "<p>市内の具体的な場所は公表されていません。</p>" : ""}
      <details><summary>投稿内容</summary><p class="x-notice-text">${escapeHtml(n.text)}</p></details>
      <p>${OFFICIAL_SOURCE.test(n.source_url) ? `<a href="${escapeHtml(n.source_url)}" target="_blank" rel="noopener noreferrer">公式Xの原投稿</a>` : "出典を確認できません"}</p>
    </article>`).join("") || `<p class="empty">この日の追加情報はありません。</p>`;
}

// ---- 日付 ----

function setDate(date: string): void {
  dateInput.value = date || todayInJapan();
  followingToday = dateInput.value === todayInJapan();
  render();
  void updateMapDate();
}
dateInput.addEventListener("change", () => setDate(dateInput.value));
$("previous-day").addEventListener("click", () => setDate(addDays(dateInput.value, -1)));
$("next-day").addEventListener("click", () => setDate(addDays(dateInput.value, 1)));
todayButton.addEventListener("click", () => setDate(todayInJapan()));
function refresh(): void {
  if (followingToday && dateInput.value !== todayInJapan()) setDate(todayInJapan());
}
let renderedHour = new Date().getHours();
setInterval(() => {
  refresh();
  // 「いま」「終了」の表示を時間帯の変わり目で更新する。
  if (renderedHour !== new Date().getHours()) { renderedHour = new Date().getHours(); render(); }
}, 60_000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) { refresh(); render(); } });

// ---- 地図（開いたときだけ読み込む） ----

interface LoadedMap { view: ObisuMap; data: MapData }
let mapPromise: Promise<LoadedMap> | null = null;

async function createMap(): Promise<LoadedMap> {
  if (!appData) throw new Error("予定データが読み込まれていません");
  const [{ ObisuMap }, data] = await Promise.all([import("./map"), loadMapData()]);
  const container = $("map");
  container.replaceChildren();
  const view = new ObisuMap(container);
  await view.whenReady();
  view.setData(data, appData.schedules);
  view.selectDate(dateInput.value);
  view.showPrefecture();
  return { view, data };
}

async function openMap(): Promise<LoadedMap | null> {
  mapBody.hidden = false;
  mapToggle.setAttribute("aria-expanded", "true");
  mapToggle.textContent = "地図を閉じる";
  if (!mapPromise) mapStatus.textContent = "地図を読み込んでいます…";
  try {
    mapPromise ??= createMap();
    const loaded = await mapPromise;
    mapStatus.textContent = "";
    loaded.view.map.resize();
    return loaded;
  } catch (err) {
    console.error(err);
    mapPromise = null;
    mapStatus.textContent = "地図を読み込めませんでした。一覧はそのまま使えます。";
    return null;
  }
}
function closeMap(): void {
  mapBody.hidden = true;
  mapToggle.setAttribute("aria-expanded", "false");
  mapToggle.textContent = "地図で見る";
}
async function updateMapDate(): Promise<void> {
  if (!mapPromise) return;
  const loaded = await mapPromise.catch(() => null);
  if (!loaded) return;
  mapStatus.textContent = "";
  loaded.view.selectDate(dateInput.value);
  if (routeLine) await renderMatches(routeLine, loaded);
}
mapToggle.addEventListener("click", () => { if (mapBody.hidden) void openMap(); else closeMap(); });
$("reset-map-button").addEventListener("click", async () => { (await mapPromise?.catch(() => null))?.view.showPrefecture(); });
resultsEl.addEventListener("click", async (e) => {
  const button = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-segment-id]");
  if (!button) return;
  const loading = openMap();
  mapSection.scrollIntoView({ block: "start" });
  const loaded = await loading;
  if (loaded && !loaded.view.focusSegment(button.dataset.segmentId!)) {
    mapStatus.textContent = "この予定は、地図に出せる範囲のデータがありません。";
  }
});

// ---- 経路 ----

routeForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  setRouteStatus("経路を検索しています…");
  routeResults.innerHTML = "";
  clearRouteButton.hidden = true;
  routeLine = null;
  try {
    const [loaded, { geocode, fetchRoute }] = await Promise.all([openMap(), import("./route")]);
    if (!loaded) throw new Error("地図を読み込めませんでした");
    loaded.view.clearRoute();
    const [from, to] = await Promise.all([
      geocode($<HTMLInputElement>("from-input").value), geocode($<HTMLInputElement>("to-input").value)]);
    const route = await fetchRoute(from, to);
    loaded.view.showRoute(route.line);
    routeLine = route.line;
    clearRouteButton.hidden = false;
    setRouteStatus(`${from.label} → ${to.label}（約${route.distanceKm.toFixed(1)}km、${Math.round(route.durationMin)}分）`);
    await renderMatches(route.line, loaded);
  } catch (err) {
    setRouteStatus(`検索に失敗しました: ${(err as Error).message}`, true);
  }
});
clearRouteButton.addEventListener("click", async () => {
  routeLine = null;
  clearRouteButton.hidden = true;
  routeResults.innerHTML = "";
  setRouteStatus("");
  (await mapPromise?.catch(() => null))?.view.clearRoute();
});

async function renderMatches(line: GeoJSON.LineString, { view, data }: LoadedMap): Promise<void> {
  if (!appData) return;
  const { segmentsAlongRoute, pointsAlongRoute, routeProgressKm, segmentRouteProgressKm } = await import("./route");
  const schedules = dailySchedules(appData.schedules, dateInput.value);
  const active = new Set(schedules.map(s => s.segment_id));
  // FR-13: 出発地からの経路上の順序で並べる。
  const byProgress = <T>(items: T[], progress: (item: T) => number) =>
    items.map(item => ({ item, at: progress(item) })).sort((a, b) => a.at - b.at).map(x => x.item);
  const segments = byProgress(segmentsAlongRoute(line, data.segments.filter(s => active.has(s.id))), s => segmentRouteProgressKm(line, s));
  const cameras = byProgress(pointsAlongRoute(line, data.fixedCameras), c => routeProgressKm(line, c.lat, c.lon));
  view.setMatches({ segmentIds: segments.map(s => s.id), cameraIds: cameras.map(c => c.id) });
  const bandsFor = (id: string) => groupPlans(schedules.filter(s => s.segment_id === id)).map(p => BAND_NAMES[p.band]?.[0] ?? timeBandLabel(p.band)).join("・");
  routeResults.innerHTML = !segments.length && !cameras.length ? "<p>経路沿いの公表予定は見つかりませんでした。</p>"
    : (cameras.length ? `<h3>固定式オービス（${cameras.length}件）</h3><ul>${cameras.map(c => `<li>${escapeHtml(c.road)}</li>`).join("")}</ul>` : "")
    + (segments.length ? `<h3>経路沿いの予定（${segments.length}件、出発地に近い順）</h3><ul>${segments.map(s =>
      `<li>${escapeHtml(roadLabel(s.road))} / ${escapeHtml(s.police_station_raw)}署管内（${escapeHtml(bandsFor(s.id))}）</li>`).join("")}</ul>` : "");
}
function setRouteStatus(message: string, isError = false): void {
  routeStatus.textContent = message;
  routeStatus.classList.toggle("error", isError);
}

// ---- 起動 ----

render();
try {
  appData = await loadAppData();
  render();
  mapToggle.disabled = false;
  if (appData.lastUpdated) {
    $("last-updated").textContent = `データ最終更新: ${new Date(appData.lastUpdated).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })}`;
  }
} catch (err) {
  console.error(err);
  statusEl.hidden = false;
  statusEl.textContent = "データを読み込めませんでした。通信状況を確認して、ページを再読み込みしてください。";
}
