// 県全体を表示する縮尺（ズーム8未満）には地理院ベクトルタイルの水域がないため、
// ズーム8の水域から山口県周辺の海の形を public/sea-yamaguchi.json に書き出す。
// 海岸線はほぼ変わらないので、必要なときに手動で実行する: node scripts/build-sea-mask.mjs
import { writeFileSync } from "node:fs";
import { VectorTile } from "@mapbox/vector-tile";
import * as pbf from "pbf";
import { simplify, truncate } from "@turf/turf";

const Reader = pbf.PbfReader ?? pbf.default;
const Z = 8;
const [west, south, east, north] = [129.6, 33.2, 133.4, 35.3];
const tileX = lon => Math.floor((lon + 180) / 360 * 2 ** Z);
const tileY = lat => Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** Z);
const tiles = [];
for (let x = tileX(west); x <= tileX(east); x++) for (let y = tileY(north); y <= tileY(south); y++) tiles.push([x, y]);

const features = (await Promise.all(tiles.map(async ([x, y]) => {
  const res = await fetch(`https://cyberjapandata.gsi.go.jp/xyz/optimal_bvmap-v1/${Z}/${x}/${y}.pbf`);
  if (!res.ok) throw new Error(`${Z}/${x}/${y}: ${res.status}`);
  const layer = new VectorTile(new Reader(new Uint8Array(await res.arrayBuffer()))).layers.WA;
  return Array.from({ length: layer?.length ?? 0 }, (_, i) => {
    const shape = simplify(layer.feature(i).toGeoJSON(x, y, Z), { tolerance: 0.002 });
    return { type: "Feature", properties: {}, geometry: truncate(shape, { precision: 4 }).geometry };
  });
}))).flat();
const json = JSON.stringify({ type: "FeatureCollection", features });
writeFileSync(new URL("../public/sea-yamaguchi.json", import.meta.url), json);
console.log(`${tiles.length}タイル / ${features.length}図形 / ${Math.round(json.length / 1024)}KB`);
