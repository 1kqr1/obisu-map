import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { EnforcementSegment, EnforcementSchedule, FixedCamera, MapData } from "./types";
import { escapeHtml, timeBandLabel } from "./data";
import { dailySchedules, activeSegments } from "./daily";
import { compareStations, groupPlans, roadLabel } from "./plans";
import { bbox, pointOnFeature, feature } from "@turf/turf";

// maplibre-glは実行時にimport.meta.urlから自身のWorkerファイルのURLを逆算する
// （sibling maplibre-gl-worker.mjsを探す）。Viteの本番ビルドは全体を1つのJSに
// バンドルしてしまうため、import.meta.urlがバンドル本体のURLになり、
// 存在しないパスを探しに行って失敗する（GeoJSONソースの処理が止まり、
// 地図に何も描画されなくなる。エラーは出ないため気づきにくい）。
// Worker本体は同ディレクトリのmaplibre-gl-shared.mjsをimportして依存するため、
// `?url`で単体コピーすると依存先が欠けて壊れる（実際に踏んだ）。
// scripts/copy-maplibre-worker.mjsで両ファイルをpublic/maplibre/に
// セットでコピーし、固定パスで明示的に教える。
maplibregl.setWorkerUrl(`${import.meta.env.BASE_URL}maplibre/maplibre-gl-worker.mjs`);

const YAMAGUCHI_CENTER: [number, number] = [131.47, 34.18];

const STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    gsi: {
      type: "raster",
      // 標準地図は国道=赤・高速道路=緑と、こちらのオーバーレイ色と丸かぶりして
      // 見分けがつかなくなるため、オーバーレイ前提の淡色地図に変更。
      tiles: ["https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png"],
      // 高精細画面では1段細かいタイルを使い、地名のぼやけと大きすぎる文字を防ぐ。
      tileSize: window.devicePixelRatio > 1 ? 128 : 256,
      maxzoom: 18,
      attribution:
        '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank">地理院タイル</a>',
    },
    // 市町村の範囲は海域を含むため、水域を上に重ねて陸地だけが色づくようにする。
    water: {
      type: "vector",
      tiles: ["https://cyberjapandata.gsi.go.jp/xyz/optimal_bvmap-v1/{z}/{x}/{y}.pbf"],
      minzoom: 8,
      maxzoom: 16,
    },
    // ズーム8未満には水域のタイルがないため、書き出しておいた海の形を使う。
    sea: { type: "geojson", data: `${import.meta.env.BASE_URL}sea-yamaguchi.json` },
  },
  layers: [{ id: "gsi", type: "raster", source: "gsi" }],
};

// 昼間だけ・夜間だけ・両方を色で区別する。凡例（index.html / style.css）と揃える。
const BAND_COLORS: maplibregl.ExpressionSpecification = [
  "match", ["get", "band"], "day", "#d9650b", "night", "#3949ab", "both", "#8e24aa", "#6b7280",
];
// 強調は予定の色を隠さないよう、線の下に敷く縁取りと面の輪郭で示す。
const HIGHLIGHT_COLOR = "#111827";
const SEGMENT_LAYERS = ["segments-route-line", "segments-municipality-fill"];
// 淡色地図の海の色に合わせる。
const SEA_COLOR = "#bed2ff";
const TAP_TOLERANCE_PX = 8;

type BandKind = "day" | "night" | "both" | "unknown";
function bandKinds(schedules: EnforcementSchedule[]): Map<string, BandKind> {
  const kinds = new Map<string, BandKind>();
  for (const s of schedules) {
    const kind: BandKind = s.time_band === "day" ? "day"
      : ["early", "night_early", "night"].includes(s.time_band) ? "night" : "unknown";
    const current = kinds.get(s.segment_id);
    kinds.set(s.segment_id, !current || current === "unknown" ? kind : kind === "unknown" || kind === current ? current : "both");
  }
  return kinds;
}

// MapLibreはGeoJSONソース内でPolygon/MultiPolygonとMultiLineStringが混在すると、
// geometry-typeフィルタで出し分けようとしても一方のジオメトリが描画されない
// （内部のタイル化処理がジオメトリ種別混在をうまく扱えない模様）。
// そのためソース自体をジオメトリ種別ごとに分ける。
function segmentsToFeatureCollections(segments: EnforcementSegment[], kinds?: Map<string, BandKind>): {
  lines: GeoJSON.FeatureCollection;
  polygons: GeoJSON.FeatureCollection;
} {
  const lines: GeoJSON.Feature[] = [];
  const polygons: GeoJSON.Feature[] = [];
  for (const seg of segments) {
    const isLine = seg.geometry.type === "LineString" || seg.geometry.type === "MultiLineString";
    (isLine ? lines : polygons).push({
      type: "Feature",
      geometry: seg.geometry,
      properties: { id: seg.id, station: seg.police_station_raw, band: kinds?.get(seg.id) ?? "unknown" },
    });
  }
  return {
    lines: { type: "FeatureCollection", features: lines },
    polygons: { type: "FeatureCollection", features: polygons },
  };
}

function camerasToFeatureCollection(cameras: FixedCamera[]): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: cameras.map((cam) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [cam.lon, cam.lat] },
      properties: { id: cam.id },
    })),
  };
}

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

export class ObisuMap {
  readonly map: maplibregl.Map;
  private segments: EnforcementSegment[] = [];
  private cameras: FixedCamera[] = [];
  private schedules: EnforcementSchedule[] = [];
  private selectedSchedules: EnforcementSchedule[] = [];
  private overview = true;
  private popup = new maplibregl.Popup({ closeButton: true, maxWidth: "300px" });

  constructor(container: HTMLElement) {
    this.map = new maplibregl.Map({
      container,
      style: STYLE,
      center: YAMAGUCHI_CENTER,
      zoom: 7,
      attributionControl: false,
      // ページのスクロール中に地図が動かないよう、スマホでは2本指で操作する。
      cooperativeGestures: true,
      locale: {
        "CooperativeGesturesHandler.WindowsHelpText": "Ctrlキーを押しながらスクロールで拡大・縮小",
        "CooperativeGesturesHandler.MacHelpText": "⌘キーを押しながらスクロールで拡大・縮小",
        "CooperativeGesturesHandler.MobileHelpText": "2本の指で地図を動かせます",
      },
    });
    this.map.on("resize", () => { if (this.overview) this.showPrefecture(); });
    this.map.on("dragstart", () => { this.overview = false; });
    this.map.on("error", (e) => console.error("MAP ERROR", e.error));
    this.map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    this.map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: "© OpenStreetMap contributors" }));
  }

  async whenReady(): Promise<void> {
    // "load" は全ソースの初期タイルが揃うまで待つため、ワーカー等の初期化が
    // 少しでも遅いと発火が遅延・停止することがあった（実際に再現）。
    // ソース・レイヤーを追加できるようになるだけなら "style.load" で十分。
    if (this.map.isStyleLoaded()) return;
    await new Promise<void>((resolve) => this.map.once("style.load" as "load", () => resolve()));
  }

  setData(data: MapData, schedules: EnforcementSchedule[]): void {
    this.segments = data.segments;
    this.cameras = data.fixedCameras;
    this.schedules = schedules;
    for (const id of ["segments-polygons", "highlight-polygons", "highlight-lines", "segments-lines", "route", "highlight-points"]) {
      this.ensureSource(id, EMPTY);
    }
    this.ensureSource("cameras", camerasToFeatureCollection(this.cameras));

    // 下から順に重ねる。
    const round = { "line-cap": "round", "line-join": "round" } as const;
    this.map.addLayer({ id: "segments-municipality-fill", type: "fill", source: "segments-polygons",
      paint: { "fill-color": BAND_COLORS, "fill-opacity": 0.22 } });
    this.map.addLayer({ id: "segments-municipality-outline", type: "line", source: "segments-polygons",
      paint: { "line-color": BAND_COLORS, "line-width": 1, "line-opacity": 0.6 } });
    this.map.addLayer({ id: "highlight-polygon-outline", type: "line", source: "highlight-polygons",
      paint: { "line-color": HIGHLIGHT_COLOR, "line-width": 3 } });
    this.map.addLayer({ id: "sea", type: "fill", source: "sea", maxzoom: 8,
      paint: { "fill-color": SEA_COLOR, "fill-antialias": false } });
    this.map.addLayer({ id: "water", type: "fill", source: "water", "source-layer": "WA",
      paint: { "fill-color": SEA_COLOR, "fill-antialias": false } });
    this.map.addLayer({ id: "route-line", type: "line", source: "route", layout: round,
      paint: { "line-color": "#00897b", "line-width": 5, "line-opacity": 0.7 } });
    this.map.addLayer({ id: "highlight-line", type: "line", source: "highlight-lines", layout: round,
      paint: { "line-color": HIGHLIGHT_COLOR, "line-width": 11 } });
    this.map.addLayer({ id: "segments-route-line", type: "line", source: "segments-lines", layout: round,
      paint: { "line-color": BAND_COLORS, "line-width": 5 } });
    this.map.addLayer({ id: "cameras-point", type: "circle", source: "cameras",
      paint: { "circle-radius": 6, "circle-color": "#1d3557", "circle-stroke-color": "#ffffff", "circle-stroke-width": 2 } });
    this.map.addLayer({ id: "highlight-point-halo", type: "circle", source: "highlight-points",
      paint: { "circle-radius": 14, "circle-opacity": 0, "circle-stroke-color": HIGHLIGHT_COLOR, "circle-stroke-width": 3 } });
    this.wireInteractions();
  }

  /** 選択した日（日本時間）の予定だけを地図に出す。 */
  selectDate(date: string): void {
    this.popup.remove();
    this.clearMatches();
    this.selectedSchedules = dailySchedules(this.schedules, date);
    const { lines, polygons } = segmentsToFeatureCollections(
      activeSegments(this.segments, this.selectedSchedules), bandKinds(this.selectedSchedules));
    this.ensureSource("segments-lines", lines);
    this.ensureSource("segments-polygons", polygons);
  }

  showPrefecture(): void {
    this.overview = true;
    this.popup.remove();
    this.map.fitBounds([[130.76, 33.70], [132.50, 34.80]], { padding: 12, duration: 0 });
  }

  /** 一覧で選んだ予定の範囲へ移動する。範囲のデータがなければfalse。 */
  focusSegment(id: string): boolean {
    const segment = activeSegments(this.segments, this.selectedSchedules).find(s => s.id === id);
    if (!segment) return false;
    this.overview = false;
    const shape = feature(segment.geometry);
    const bounds = bbox(shape);
    this.map.fitBounds([[bounds[0], bounds[1]], [bounds[2], bounds[3]]], { padding: 40, maxZoom: 12, duration: 0 });
    this.setMatches({ segmentIds: [id] });
    this.showStations([segment.police_station_raw], pointOnFeature(shape).geometry.coordinates as [number, number]);
    return true;
  }

  /** FR-12/13: 一覧で選んだ予定や、経路沿いの要素を強調する。 */
  setMatches(ids: { segmentIds?: string[]; cameraIds?: string[] }): void {
    const { lines, polygons } = segmentsToFeatureCollections(this.segments.filter(s => ids.segmentIds?.includes(s.id)));
    this.ensureSource("highlight-lines", lines);
    this.ensureSource("highlight-polygons", polygons);
    this.ensureSource("highlight-points", camerasToFeatureCollection(this.cameras.filter(c => ids.cameraIds?.includes(c.id))));
  }

  clearMatches(): void { this.setMatches({}); }

  private ensureSource(id: string, data: GeoJSON.FeatureCollection): void {
    const existing = this.map.getSource(id) as maplibregl.GeoJSONSource | undefined;
    if (existing) existing.setData(data);
    else this.map.addSource(id, { type: "geojson", data });
  }

  private wireInteractions(): void {
    this.map.on("click", (e) => {
      const { x, y } = e.point;
      const camera = this.map.queryRenderedFeatures(e.point, { layers: ["cameras-point"] })[0];
      const found = this.cameras.find(c => c.id === camera?.properties.id);
      if (found) { this.showCameraPopup(found, e.lngLat); return; }
      // 細い路線も指で選べるよう範囲で探す。同じ市を複数の署が担当する所は全署を出す。
      const features = this.map.queryRenderedFeatures(
        [[x - TAP_TOLERANCE_PX, y - TAP_TOLERANCE_PX], [x + TAP_TOLERANCE_PX, y + TAP_TOLERANCE_PX]], { layers: SEGMENT_LAYERS });
      if (!features.length) return;
      this.setMatches({ segmentIds: features.map(f => String(f.properties.id)) });
      this.showStations(features.map(f => String(f.properties.station)), e.lngLat);
    });
    for (const layer of [...SEGMENT_LAYERS, "cameras-point"]) {
      this.map.on("mouseenter", layer, () => { this.map.getCanvas().style.cursor = "pointer"; });
      this.map.on("mouseleave", layer, () => { this.map.getCanvas().style.cursor = ""; });
    }
  }

  private showStations(names: string[], position: maplibregl.LngLatLike): void {
    const html = [...new Set(names)].sort(compareStations).map(name => {
      const plans = groupPlans(this.selectedSchedules.filter(s => s.police_station_raw === name));
      return `<h3>${escapeHtml(name)}署管内</h3><ul>${plans.map(plan =>
        `<li><b>${escapeHtml(timeBandLabel(plan.band))}</b><br>${plan.roads.map(r => escapeHtml(roadLabel(r.road))).join("・")}</li>`).join("")}</ul>`;
    }).join("");
    this.popup.setLngLat(position)
      .setHTML(`<div class="popup">${html}<p>範囲は目安です。正確な地点は公表されていません。</p></div>`).addTo(this.map);
  }

  private showCameraPopup(camera: FixedCamera, lngLat: maplibregl.LngLatLike): void {
    this.popup.setLngLat(lngLat).setHTML(`<div class="popup"><h3>固定式オービス</h3>
      <p>${escapeHtml(camera.road)}</p><p>位置精度: ${escapeHtml(camera.accuracy)}</p>
      <p>出典: <a href="${escapeHtml(camera.source_url)}" target="_blank" rel="noopener">${escapeHtml(camera.source)}</a></p></div>`)
      .addTo(this.map);
  }

  showRoute(line: GeoJSON.LineString): void {
    this.overview = false;
    this.ensureSource("route", { type: "FeatureCollection", features: [{ type: "Feature", geometry: line, properties: {} }] });
    const first = line.coordinates[0] as [number, number];
    const bounds = line.coordinates.reduce((b, c) => b.extend(c as [number, number]), new maplibregl.LngLatBounds(first, first));
    this.map.fitBounds(bounds, { padding: 40, duration: 0 });
  }

  clearRoute(): void {
    this.ensureSource("route", EMPTY);
    this.clearMatches();
  }
}
