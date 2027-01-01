import type { EnforcementSchedule } from "./types";

// 県警の計画表の並びに近い、県東部から西部への順。一覧・選択肢の表示順に使う。
export const STATIONS = [
  "岩国", "柳井", "光", "下松", "周南", "防府", "山口南", "山口",
  "宇部", "山陽小野田", "美祢", "小串", "長府", "下関", "長門", "萩",
];
const BAND_ORDER = ["early", "morning", "day", "afternoon", "night_early", "night", "unspecified"];

export interface RoadPlan { road: string; stations: { name: string; segmentId: string }[] }
export interface BandPlan { band: string; roads: RoadPlan[] }

function rank(list: string[], value: string): number {
  const index = list.indexOf(value);
  return index < 0 ? list.length : index;
}
export function compareStations(a: string, b: string): number {
  return rank(STATIONS, a) - rank(STATIONS, b) || a.localeCompare(b, "ja");
}
/** 国道は番号順、「国道その他」「その他道路」は最後。 */
function roadRank(road: string): number {
  const number = road.match(/^国道(\d+)号$/);
  return number ? Number(number[1]) : road === "国道その他" ? 10_000 : road === "その他道路" ? 10_002 : 10_001;
}
export function compareRoads(a: string, b: string): number {
  return roadRank(a) - roadRank(b) || a.localeCompare(b, "ja");
}
export function roadLabel(road: string): string {
  return road === "国道その他" ? "その他の国道" : road === "その他道路" ? "その他の道路" : road;
}

/** 1日分の予定を 時間帯 → 路線 → 警察署 にまとめる。 */
export function groupPlans(schedules: EnforcementSchedule[]): BandPlan[] {
  const bands = new Map<string, Map<string, Map<string, string>>>();
  for (const s of schedules) {
    const roads = bands.get(s.time_band) ?? new Map<string, Map<string, string>>();
    const stations = roads.get(s.road) ?? new Map<string, string>();
    stations.set(s.police_station_raw, s.segment_id);
    roads.set(s.road, stations);
    bands.set(s.time_band, roads);
  }
  return [...bands]
    .sort(([a], [b]) => rank(BAND_ORDER, a) - rank(BAND_ORDER, b))
    .map(([band, roads]) => ({
      band,
      roads: [...roads].sort(([a], [b]) => compareRoads(a, b)).map(([road, stations]) => ({
        road,
        stations: [...stations].sort(([a], [b]) => compareStations(a, b)).map(([name, segmentId]) => ({ name, segmentId })),
      })),
    }));
}

export type BandState = "upcoming" | "now" | "done" | null;
const BAND_HOURS: Record<string, [number, number]> = { early: [0, 6], day: [6, 18], night_early: [18, 30] };

/** 日本時間で、その時間帯がこれからか・今か・終わったか。時間が不明な区分はnull。 */
export function bandState(date: string, band: string, now = new Date()): BandState {
  const hours = BAND_HOURS[band];
  if (!hours) return null;
  const elapsed = (now.getTime() - Date.parse(`${date}T00:00:00+09:00`)) / 3_600_000;
  return elapsed < hours[0] ? "upcoming" : elapsed < hours[1] ? "now" : "done";
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}
export function dateLabel(date: string, today: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  const label = `${d.getUTCMonth() + 1}月${d.getUTCDate()}日（${"日月火水木金土"[d.getUTCDay()]}）`;
  return date === today ? `今日 ${label}` : date === addDays(today, 1) ? `明日 ${label}` : label;
}

/** 端末に保存した署の一覧。壊れた値は無視する。 */
export function parseFavorites(raw: string | null): string[] {
  try {
    const value: unknown = JSON.parse(raw ?? "[]");
    if (!Array.isArray(value)) return [];
    return [...new Set(value.filter((v): v is string => typeof v === "string" && v.length > 0))].sort(compareStations);
  } catch { return []; }
}
