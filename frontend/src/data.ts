import type {
  AppData,
  EnforcementSchedule,
  EnforcementSegment,
  FixedCamera,
  MapData,
  XInformation,
} from "./types";
import { mergeSchedules } from "./schedules";

const DATA_BASE = `${import.meta.env.BASE_URL}data`;

// サイトで取得・表示するのは山口県の公表情報のみ。
export async function loadAppData(): Promise<AppData> {
  const [hpSchedules, xInformation, coverage] = await Promise.all([
    fetchJson<EnforcementSchedule[]>(`${DATA_BASE}/yamaguchi_enforcement_raw.json`),
    fetchJson<XInformation>(`${DATA_BASE}/yamaguchi_x_information.json`).catch(() => ({
      status: "unavailable" as const, verified_at: null, schedules: [], notices: [],
    })),
    fetchJson<{ hp_coverage_dates: string[] }>(`${DATA_BASE}/widget_yamaguchi.json`).catch(() => null),
  ]);
  const schedules = mergeSchedules(hpSchedules, xInformation.schedules).filter(s => s.prefecture === "山口県");
  return {
    schedules, xInformation,
    lastUpdated: schedules.map(s => s.fetched_at).filter(Boolean).sort().at(-1) ?? null,
    hpCoverageDates: coverage?.hp_coverage_dates ?? hpSchedules.map(s => s.date),
  };
}

/** 区間の形状は1MBを超えるため、地図を開いたときだけ取得する。 */
export async function loadMapData(): Promise<MapData> {
  const [segments, fixedCameras] = await Promise.all([
    fetchJson<EnforcementSegment[]>(`${DATA_BASE}/enforcement_segments_yamaguchi.json`),
    fetchJson<FixedCamera[]>(`${DATA_BASE}/fixed_cameras.json`),
  ]);
  return {
    segments: segments.filter(s => s.prefecture === "山口県"),
    fixedCameras: fixedCameras.filter(c => c.prefecture === "山口県"),
  };
}

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`データの取得に失敗しました: ${url} (${res.status})`);
  }
  return res.json() as Promise<T>;
}

const TIME_BAND_LABELS: Record<string, string> = {
  day: "昼間 6:00〜18:00",
  night_early: "夜間 18:00〜翌6:00",
  early: "早朝 0:00〜6:00（前日夜から）",
  morning: "午前",
  afternoon: "午後",
  night: "夜間",
  unspecified: "時間帯不明",
};

export function timeBandLabel(band: string): string {
  return TIME_BAND_LABELS[band] ?? band;
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
}
