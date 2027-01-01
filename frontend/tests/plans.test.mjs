import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import ts from "typescript";
const source = readFileSync(new URL("../src/plans.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { groupPlans, bandState, addDays, dateLabel, parseFavorites, STATIONS } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);
const hp = JSON.parse(readFileSync(new URL("../../tests/fixtures/yamaguchi_hp_20261013.json", import.meta.url)));
const row = (time_band, road, police_station_raw) => ({ time_band, road, police_station_raw, segment_id: `${road}-${police_station_raw}` });

test("時間帯・路線・署の順にまとめる", () => {
  const plans = groupPlans([
    row("night_early", "国道2号", "光"), row("day", "その他道路", "萩"), row("day", "国道その他", "萩"),
    row("day", "国道191号", "萩"), row("day", "国道2号", "長府"), row("day", "国道2号", "岩国"), row("early", "国道9号", "山口"),
  ]);
  assert.deepEqual(plans.map(p => p.band), ["early", "day", "night_early"]);
  assert.deepEqual(plans[1].roads.map(r => r.road), ["国道2号", "国道191号", "国道その他", "その他道路"]);
  assert.deepEqual(plans[1].roads[0].stations.map(s => s.name), ["岩国", "長府"]);
  assert.equal(plans[1].roads[0].stations[0].segmentId, "国道2号-岩国");
});
test("実データの予定を1件も落とさず、署名もすべて既知", () => {
  const day = hp.filter(s => s.date === "2026-10-13");
  const count = groupPlans(day).flatMap(b => b.roads).reduce((n, r) => n + r.stations.length, 0);
  assert.equal(count, day.length);
  assert.ok(hp.every(s => STATIONS.includes(s.police_station_raw)));
});
test("知らない署・時間帯も落とさず末尾に出す", () => {
  const plans = groupPlans([row("謎", "国道2号", "新署"), row("day", "国道2号", "新署"), row("day", "国道2号", "萩")]);
  assert.deepEqual(plans.map(p => p.band), ["day", "謎"]);
  assert.deepEqual(plans[0].roads[0].stations.map(s => s.name), ["萩", "新署"]);
});
test("時間帯の状態は日本時間の境界で切り替わり、夜間は翌朝6時まで続く", () => {
  const at = iso => new Date(iso);
  assert.equal(bandState("2027-01-14", "day", at("2027-01-14T05:59:00+09:00")), "upcoming");
  assert.equal(bandState("2027-01-14", "day", at("2027-01-14T06:00:00+09:00")), "now");
  assert.equal(bandState("2027-01-14", "day", at("2027-01-14T18:00:00+09:00")), "done");
  assert.equal(bandState("2027-01-14", "night_early", at("2027-01-15T05:59:00+09:00")), "now");
  assert.equal(bandState("2027-01-14", "night_early", at("2027-01-15T06:00:00+09:00")), "done");
  assert.equal(bandState("2027-01-14", "unspecified"), null);
});
test("日付の移動と表示、壊れた保存値", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2027-01-01", -1), "2026-12-31");
  assert.equal(dateLabel("2027-01-01", "2027-01-01"), "今日 1月1日（金）");
  assert.equal(dateLabel("2027-01-02", "2027-01-01"), "明日 1月2日（土）");
  assert.deepEqual(parseFavorites('["萩","光",3,"光"]'), ["光", "萩"]);
  for (const bad of [null, "{", "{}", "1"]) assert.deepEqual(parseFavorites(bad), []);
});
