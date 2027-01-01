export interface FixedCamera {
  id: string;
  type: "fixed";
  subtype: string;
  lat: number;
  lon: number;
  road: string;
  prefecture: string;
  accuracy: "exact" | "town_level" | "city_level" | "failed";
  source: string;
  source_url: string;
  updated_at: string;
}

export interface EnforcementSegment {
  id: string;
  prefecture: string;
  road: string;
  police_station: string;
  police_station_raw: string;
  jurisdiction_municipality: string[];
  jurisdiction_accuracy: "route_x_municipality_approx" | "municipality_only_approx";
  geometry: GeoJSON.Geometry;
  geometry_source: string;
  notes: string | null;
}

// time_bandは県ごとに区分の考え方が異なる（山口: day/night_early、大分: morning/afternoon等）。
// 無理に統一せず、県別の生の値をそのまま保持する。
export interface EnforcementSchedule {
  id: string;
  date: string;
  weekday: string;
  road: string;
  time_band: string;
  police_station_raw: string;
  segment_id: string;
  prefecture: string;
  source: string;
  source_url: string;
  fetched_at: string;
  additional_sources?: { source: string; source_url: string }[];
}

export interface EnforcementNotice {
  id: string;
  prefecture: string;
  kind: "mobile_orbis" | "drink_driving" | "unparsed";
  title: string;
  dates: string[];
  time_band: string;
  location: string;
  location_accuracy: "city_level" | "unspecified";
  text: string;
  published_at: string;
  source: string;
  source_url: string;
  fetched_at: string;
}

export interface XInformation {
  status: "manual_snapshot" | "api" | "unavailable";
  verified_at: string | null;
  api_last_success_at?: string | null;
  schedules: EnforcementSchedule[];
  notices: EnforcementNotice[];
}

export interface AppData {
  schedules: EnforcementSchedule[];
  lastUpdated: string | null;
  xInformation: XInformation;
  hpCoverageDates: string[];
}

/** 地図を開いたときだけ読み込むデータ。 */
export interface MapData {
  segments: EnforcementSegment[];
  fixedCameras: FixedCamera[];
}
