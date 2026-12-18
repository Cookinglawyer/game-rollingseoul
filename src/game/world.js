// 지도 데이터(tools/fetch_osm.py 로 만든 JSON)를 3D 장면과 충돌 정보로 바꾼다.
// 좌표계: x = 동쪽(m), z = 남쪽(m). 지도 JSON은 [동, 북] 이므로 z = -북.
import * as THREE from '../../vendor/three.module.min.js';
import { LANDMARK_BUILDINGS, STATUES } from './landmarks.js';
import { koreanBuilding } from './facades.js';
import { findCityLandmark } from './citymarks.js';

const ROAD_COLOR = '#55565c'; // 미니맵 도로색
const BLD_CELL = 32; // 건물 위치 색인 칸 크기(m)
const EMPTY = [];
const AREA_COLORS = {
  plaza: '#cdc4b2',
  grass: '#78a05a',
  park: '#7ba85f',
  water: '#5f97b8',
};

export async function loadMap(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(res.status);
    return await res.json();
  } catch (e) {
    console.warn('지도 데이터를 불러오지 못했습니다:', url, e);
    return null;
  }
}

// 지도 데이터가 없을 때 쓰는 빈 광장 (엔진 테스트용, 실제 지형 아님)
export function emptyMap() {
  return {
    name: '빈 광장',
    play: [-120, -200, 120, 200],
    start: [0, 0],
    buildings: [],
    roads: [],
    areas: [],
    trees: [],
    placeholder: true,
  };
}

// 바닥 삼각형이 위(+y)를 보도록 감는 방향을 맞춘다. 아래를 보면 뒷면으로 그려져 빛을 못 받아 검게 나온다.
function faceUp(pos, uv) {
  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i], az = pos[i + 2];
    const cross = (pos[i + 5] - az) * (pos[i + 6] - ax) - (pos[i + 3] - ax) * (pos[i + 8] - az);
    if (cross >= 0) continue;
    for (let k = 0; k < 3; k++) [pos[i + 3 + k], pos[i + 6 + k]] = [pos[i + 6 + k], pos[i + 3 + k]];
    if (uv) {
      const j = (i / 9) * 6;
      for (let k = 0; k < 2; k++) [uv[j + 2 + k], uv[j + 4 + k]] = [uv[j + 4 + k], uv[j + 2 + k]];
    }
  }
}

// ---------- 지형 ----------
// 지도에 terrain(격자 높이)이 있으면 땅·도로·건물·공이 그 높이를 따른다. 없으면 모두 높이 0.
// 높이는 바닥 메시와 같은 삼각형 분할로 보간해서, 그 위에 얹는 것들이 땅과 어긋나지 않게 한다.
class Terrain {
  constructor({ x0, z0, cell, w, h, data }) {
    Object.assign(this, { x0, z0, cell, w, h });
    const bin = atob(data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const raw = new Uint16Array(bytes.buffer);
    this.hgt = new Float32Array(raw.length);
    for (let i = 0; i < raw.length; i++) this.hgt[i] = raw[i] / 100;
  }

  heightAt(x, z) {
    const { w, h, hgt } = this;
    let fx = Math.min(w - 1.0001, Math.max(0, (x - this.x0) / this.cell));
    let fz = Math.min(h - 1.0001, Math.max(0, (z - this.z0) / this.cell));
    const i = Math.floor(fx), j = Math.floor(fz);
    const tx = fx - i, tz = fz - j, k = j * w + i;
    const a = hgt[k], b = hgt[k + 1], c = hgt[k + w], d = hgt[k + w + 1];
    // 칸을 (i+1, j)–(i, j+1) 대각선으로 나눈 두 삼각형
    return tx + tz <= 1 ? a + (b - a) * tx + (c - a) * tz : d + (c - d) * (1 - tx) + (b - d) * (1 - tz);
  }

  // 바닥 메시: 보도블록 무늬는 월드 좌표 기준(2.5m = 한 장)
  mesh(tex) {
    const { w, h, x0, z0, cell, hgt } = this;
    const pos = new Float32Array(w * h * 3), uv = new Float32Array(w * h * 2);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const k = j * w + i, x = x0 + i * cell, z = z0 + j * cell;
      pos.set([x, hgt[k], z], k * 3);
      uv.set([x / 2.5, -z / 2.5], k * 2);
    }
    const idx = [];
    for (let j = 0; j < h - 1; j++) for (let i = 0; i < w - 1; i++) {
      const a = j * w + i, b = a + 1, c = a + w, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: tex }));
    m.receiveShadow = true;
    return m;
  }
}
let TERRAIN = null; // 지금 만드는 World의 지형 (도로·구역 만들 때 씀)

// 볼록 다각형을 f(v) = c 직선으로 잘라 양쪽 조각을 돌려준다 (꼭짓점 순서 유지)
function splitPoly(poly, f, c) {
  const a = [], b = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const fp = f(p) - c, fq = f(q) - c;
    if (fp <= 0) a.push(p);
    if (fp >= 0) b.push(p); // 선 위의 꼭짓점은 양쪽 모두
    if ((fp < 0 && fq > 0) || (fp > 0 && fq < 0)) {
      const t = fp / (fp - fq);
      const m = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
      a.push(m); b.push(m);
    }
  }
  return [a, b].filter((x) => x.length >= 3);
}

// 평평하게 만든 삼각형들(y = 띄울 높이)을 지형 위에 얹는다.
// 땅 격자의 세로·가로·대각선으로 잘라 조각마다 땅 삼각형 하나 안에 들게 하므로, 땅과 정확히 같은 평면이 된다.
function drape(pos) {
  const T = TERRAIN;
  if (!T) return pos;
  const out = [];
  const fx = (v) => (v[0] - T.x0) / T.cell, fz = (v) => (v[2] - T.z0) / T.cell;
  const cut = (pieces, f, lo, hi) => {
    const next = [];
    for (const poly of pieces) {
      let parts = [poly];
      const vals = poly.map(f);
      const k0 = Math.max(lo, Math.ceil(Math.min(...vals))), k1 = Math.min(hi, Math.floor(Math.max(...vals)));
      for (let k = k0; k <= k1; k++) {
        const keep = [];
        for (const q of parts) keep.push(...splitPoly(q, f, k));
        parts = keep;
      }
      next.push(...parts);
    }
    return next;
  };
  for (let i = 0; i < pos.length; i += 9) {
    let pieces = [[pos.slice(i, i + 3), pos.slice(i + 3, i + 6), pos.slice(i + 6, i + 9)]];
    pieces = cut(pieces, fx, 1, T.w - 2);
    pieces = cut(pieces, fz, 1, T.h - 2);
    pieces = cut(pieces, (v) => fx(v) + fz(v), 1, T.w + T.h - 3);
    for (const poly of pieces) {
      for (let k = 1; k < poly.length - 1; k++) {
        for (const v of [poly[0], poly[k], poly[k + 1]]) out.push(v[0], v[1] + T.heightAt(v[0], v[2]), v[2]);
      }
    }
  }
  return out;
}

function flatGeometry(pos, colors) {
  faceUp(pos);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const nor = new Float32Array(pos.length);
  for (let i = 1; i < nor.length; i += 3) nor[i] = 1;
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  if (colors) g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return g;
}

function toVec2(p) {
  return new THREE.Vector2(p[0], p[1]); // shape 평면: (동, 북)
}

function polygonArea(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j][0] + pts[i][0]) * (pts[j][1] - pts[i][1]);
  return a / 2;
}

function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'));
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function speckle(g, w, h, n, alpha) {
  let seed = 9;
  const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < n; i++) {
    g.fillStyle = `rgba(${r() < 0.5 ? '0,0,0' : '255,255,255'},${r() * alpha})`;
    g.fillRect(r() * w, r() * h, 1 + r() * 3, 1 + r() * 3);
  }
}

// 보도블록 (한 장 = 2.5m)
function sidewalkTexture() {
  return canvasTexture(256, 256, (g) => {
    // 줄눈 + 엇갈려 깐 블록, 몇 장은 붉은·짙은 블록 (서울 보도처럼)
    g.fillStyle = '#9d968a';
    g.fillRect(0, 0, 256, 256);
    let seed = 6;
    const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let y = 0; y < 256; y += 32) for (let x = (y / 32) % 2 ? -32 : 0; x < 256; x += 64) {
      const v = 178 + r() * 20, k = r();
      g.fillStyle = k < 0.04 ? `rgb(${v - 12},${v - 42},${v - 46})` : k < 0.1 ? `rgb(${v - 22},${v - 23},${v - 24})` : `rgb(${v},${v - 6},${v - 16})`;
      g.fillRect(x + 1.5, y + 1.5, 61, 29);
      if (x < 0) { g.fillRect(x + 257.5, y + 1.5, 61, 29); }
    }
    speckle(g, 256, 256, 1500, 0.06);
  });
}

function asphaltTexture() {
  return canvasTexture(256, 256, (g) => {
    g.fillStyle = '#46484b';
    g.fillRect(0, 0, 256, 256);
    speckle(g, 256, 256, 4000, 0.12);
  });
}

// 폴리라인을 폭 w로 넓힌 띠. 아스팔트 무늬는 방향이 없으니 uv는 월드 좌표(8m = 1)로.
function ribbon(pts, w, y = 0) {
  let pos = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, an] = pts[i], [bx, bn] = pts[i + 1];
    const az = -an, bz = -bn, len = Math.hypot(bx - ax, bz - az);
    if (len < 0.01) continue;
    const nx = (-(bz - az) / len) * w / 2, nz = ((bx - ax) / len) * w / 2;
    pos.push(ax + nx, y, az + nz, bx - nx, y, bz - nz, bx + nx, y, bz + nz, ax + nx, y, az + nz, ax - nx, y, az - nz, bx - nx, y, bz - nz);
    // 이음새를 메우는 원판: 꺾이는 곳과 끝에만 (곧게 이어지면 틈이 없고, 아주 가는 선은 틈이 안 보인다)
    if (w < 1) continue;
    if (i + 2 < pts.length) {
      const [cx, cn] = pts[i + 2];
      const d1 = Math.atan2(bz - az, bx - ax), d2 = Math.atan2(-cn - bz, cx - bx);
      if (Math.abs(Math.atan2(Math.sin(d2 - d1), Math.cos(d2 - d1))) < 0.12) continue;
    }
    for (let s = 0; s < 8; s++) {
      const t0 = (s / 8) * Math.PI * 2, t1 = ((s + 1) / 8) * Math.PI * 2, r = w / 2;
      pos.push(bx, y, bz, bx + Math.cos(t1) * r, y, bz + Math.sin(t1) * r, bx + Math.cos(t0) * r, y, bz + Math.sin(t0) * r);
    }
  }
  const uv = [];
  for (let i = 0; i < pos.length; i += 3) uv.push(pos[i] / 8, pos[i + 2] / 8);
  faceUp(pos, uv);
  if (TERRAIN) {
    pos = drape(pos);
    uv.length = 0;
    for (let i = 0; i < pos.length; i += 3) uv.push(pos[i] / 8, pos[i + 2] / 8);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  const nor = new Float32Array(pos.length);
  for (let i = 1; i < nor.length; i += 3) nor[i] = 1;
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  if (TERRAIN) g.computeVertexNormals();
  return g;
}

// 폴리라인을 옆으로 off만큼 평행 이동 (차선 그리기용)
export function offsetLine(pts, off) {
  return pts.map(([x, n], i) => {
    const [ax, an] = pts[Math.max(0, i - 1)], [bx, bn] = pts[Math.min(pts.length - 1, i + 1)];
    const l = Math.hypot(bx - ax, bn - an) || 1;
    return [x - ((bn - an) / l) * off, n + ((bx - ax) / l) * off];
  });
}

function mergeGeoms(list) {
  if (!list.length) return null;
  let n = 0;
  for (const g of list) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  let o = 0;
  for (const g of list) {
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    uv.set(g.attributes.uv.array, o * 2);
    o += g.attributes.position.count;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

// 도로: 아스팔트 + 넓은 길은 노란 중앙선과 흰 차선
function buildRoads(roads) {
  const group = new THREE.Group();
  const flat = (o) => ({ side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: o, polygonOffsetUnits: o });
  const roadGeoms = [], footGeoms = [], center = [], lanes = [];
  for (const r of roads) {
    (r.car === false ? footGeoms : roadGeoms).push(ribbon(r.p, r.w));
    if (r.car !== false && r.w >= 10) {
      center.push(ribbon(r.p, 0.35, 0.02));
      for (const off of [-r.w / 4, r.w / 4]) lanes.push(ribbon(offsetLine(r.p, off), 0.15, 0.02));
    }
  }
  const add = (geoms, mat) => {
    const g = mergeGeoms(geoms);
    if (!g) return;
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    group.add(m);
  };
  add(roadGeoms, new THREE.MeshLambertMaterial({ map: asphaltTexture(), ...flat(-2) }));
  add(footGeoms, new THREE.MeshLambertMaterial({ color: '#b9b2a5', ...flat(-1) }));
  add(center, new THREE.MeshBasicMaterial({ color: '#d9b43c', ...flat(-4) }));
  add(lanes, new THREE.MeshBasicMaterial({ color: '#d8d8d2', ...flat(-4) }));
  return group;
}

function buildAreas(areas) {
  const group = new THREE.Group();
  const byKind = {};
  for (const a of areas) (byKind[a.k] ||= []).push(a);
  for (const [kind, list] of Object.entries(byKind)) {
    const pos = [];
    for (const a of list) {
      let pts = a.p;
      if (pts.length < 3) continue;
      if (polygonArea(pts) < 0) pts = pts.slice().reverse();
      const tris = THREE.ShapeUtils.triangulateShape(pts.map(toVec2), []);
      for (const t of tris) for (const idx of [t[0], t[2], t[1]]) pos.push(pts[idx][0], 0, -pts[idx][1]);
    }
    if (!pos.length) continue;
    faceUp(pos);
    const g = flatGeometry(drape(pos));
    if (TERRAIN) g.computeVertexNormals();
    const order = kind === 'plaza' ? -1 : -3;
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({
      color: AREA_COLORS[kind] || '#cccccc', side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: order, polygonOffsetUnits: order,
    }));
    m.receiveShadow = true;
    group.add(m);
  }
  return group;
}

// 놀이 구역 경계: 바닥에 줄무늬 띠 (지형이 있으면 땅을 따라가는 선)
function buildBoundary([x0, z0, x1, z1]) {
  if (TERRAIN) {
    const pts = [];
    const edge = (ax, az, bx, bz) => {
      const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 8);
      for (let i = 0; i < n; i++) {
        const x = ax + ((bx - ax) * i) / n, z = az + ((bz - az) * i) / n;
        pts.push(new THREE.Vector3(x, TERRAIN.heightAt(x, z) + 0.5, z));
      }
    };
    edge(x0, z0, x1, z0); edge(x1, z0, x1, z1); edge(x1, z1, x0, z1); edge(x0, z1, x0, z0);
    return new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: '#ff3d7f' }));
  }
  const g = new THREE.EdgesGeometry(new THREE.BoxGeometry(x1 - x0, 0.6, z1 - z0));
  const line = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#ff3d7f' }));
  line.position.set((x0 + x1) / 2, 0.3, (z0 + z1) / 2);
  return line;
}

// 서울 전체: 서울 경계선을 분홍 선으로
function buildBorder(border) {
  const pts = border.map(([x, n]) => new THREE.Vector3(x, 2, -n));
  return new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: '#ff3d7f' }));
}

// ---------- 충돌 ----------
// 건물 벽 선분을 격자에 넣어 빠르게 찾는다.
class SegmentGrid {
  constructor(cell = 8) {
    this.cell = cell;
    this.map = new Map();
  }
  key(i, j) { return i * 73856093 ^ j * 19349663; }
  add(seg) {
    const c = this.cell;
    const i0 = Math.floor(Math.min(seg[0], seg[2]) / c), i1 = Math.floor(Math.max(seg[0], seg[2]) / c);
    const j0 = Math.floor(Math.min(seg[1], seg[3]) / c), j1 = Math.floor(Math.max(seg[1], seg[3]) / c);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const k = this.key(i, j);
      if (!this.map.has(k)) this.map.set(k, []);
      this.map.get(k).push(seg);
    }
  }
  query(x, z, r, out) {
    out.length = 0;
    const c = this.cell;
    const seen = new Set();
    for (let i = Math.floor((x - r) / c); i <= Math.floor((x + r) / c); i++) {
      for (let j = Math.floor((z - r) / c); j <= Math.floor((z + r) / c); j++) {
        const list = this.map.get(this.key(i, j));
        if (!list) continue;
        for (const s of list) if (!seen.has(s)) { seen.add(s); out.push(s); }
      }
    }
    return out;
  }
}

function pointInPoly(x, n, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
    if ((yi > n) !== (yj > n) && x < ((xj - xi) * (n - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export class World {
  // facades: facades.js의 facadeMaterial() 결과 (외벽 아틀라스 재질)
  constructor(map, facades) {
    this.map = map;
    this.play = map.play; // [x0, z0, x1, z1] (z = 남쪽)
    this.start = map.start; // [x, z]
    this.group = new THREE.Group();

    const [x0, z0, x1, z1] = this.play;
    this.terrain = TERRAIN = map.terrain ? new Terrain(map.terrain) : null;
    const span = Math.max(x1 - x0, z1 - z0) * 3;
    const tex = sidewalkTexture();
    tex.repeat.set(span / 2.5, span / 2.5); // 보도블록 한 장 = 2.5m
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(span, span), new THREE.MeshLambertMaterial({ map: tex }));
    ground.rotation.x = -Math.PI / 2;
    // 지형이 있으면 지형 격자 밖(멀리 보이는 곳)만 평평한 바닥이 맡는다
    ground.position.set((x0 + x1) / 2, this.terrain ? -0.3 : 0, (z0 + z1) / 2);
    ground.receiveShadow = true;
    this.group.add(ground);
    if (this.terrain) this.group.add(this.terrain.mesh(sidewalkTexture()));

    this.group.add(buildAreas(map.areas || []));
    this.group.add(buildRoads(map.roads || []));
    this.group.add(map.border ? buildBorder(map.border) : buildBoundary(this.play));

    // 건물: 각각 메시 하나 + 충돌 선분. 공보다 충분히 작아지면 먹을 수 있다.
    this.grid = new SegmentGrid(map.giant ? 40 : 8); // 서울 전체는 공이 커서 칸도 크게
    this.buildings = [];
    this.bgrid = new Map();
    const landmarkMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });
    (map.buildings || []).forEach((b, bi) => {
      if (b.p.length < 3) return;
      const city = LANDMARK_BUILDINGS[b.n] ? null : findCityLandmark(b, map.name);
      const model = LANDMARK_BUILDINGS[b.n] || (city && city.build);
      if (model) {
        // 광화문·명동성당·63빌딩 같은 랜드마크: 지도 외곽선에 맞춰 실제 모양 모델로
        const f = footprintFrame(b.p);
        const { geom, h } = model(f.L, f.D, b);
        const mesh = new THREE.Mesh(geom, landmarkMaterial);
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.position.set(f.cx, 0, -f.cn);
        mesh.rotation.y = f.rot;
        this.addBuilding({ pts: b.p, h, name: (city && city.rename) || b.n || '', nameEn: (city && city.rename ? city.renameEn : b.ne) || '', mesh, x: f.cx, z: -f.cn, ext: Math.max(f.L, f.D), landmark: true });
        return;
      }
      const { mesh, cx, cz, ext, h } = koreanBuilding(b, bi, facades);
      this.addBuilding({ pts: b.p, h, name: b.n || '', nameEn: b.ne || '', mesh, x: cx, z: cz, ext, kind: b.k });
      this.buildings[this.buildings.length - 1].src = [b, bi];
    });

    // 지도에 없는 동상들 (지도 데이터에 같은 이름 지점이 있으면 그 위치로)
    if (map.origin) {
      const placed = {};
      for (const st of STATUES) {
        let e, n;
        if (st.follow) {
          if (!placed[st.follow]) continue;
          [e, n] = [placed[st.follow][0] + st.offset[0], placed[st.follow][1] + st.offset[1]];
        } else {
          const pt = (map.points || []).find((q) => q.n.includes(st.osm));
          [e, n] = pt ? pt.p : this.project(st.lonlat);
        }
        if (!this.inPlay(e, -n)) {
          // 놀이 구역 바로 밖(100m 안)이면 안쪽 가장자리로 당겨 넣는다 (예: 명동 지도의 청계광장 스프링)
          const [x0, z0, x1, z1] = this.play, m = 12;
          const cx = Math.min(x1 - m, Math.max(x0 + m, e)), cz = Math.min(z1 - m, Math.max(z0 + m, -n));
          if (Math.hypot(cx - e, cz + n) > 100 || st.follow) continue;
          [e, n] = [cx, -cz];
        }
        placed[st.name] = [e, n];
        const { geom, h, w, d } = st.build();
        const mesh = new THREE.Mesh(geom, landmarkMaterial);
        mesh.position.set(e, 0, -n);
        const pts = [[e - w / 2, n - d / 2], [e + w / 2, n - d / 2], [e + w / 2, n + d / 2], [e - w / 2, n + d / 2]];
        this.addBuilding({ pts, h, name: st.name, nameEn: st.nameEn || '', mesh, x: e, z: -n, ext: Math.max(w, d), landmark: true });
      }
    }
    this.facades = facades;
    this.batchBuildings(facades.material);
    this.group.add(this.buildContactShadows(map.giant ? 3 : 1));
    this._segs = [];
  }

  // 건물 둘레 땅에 번지는 옅은 그림자 띠 (주변 가림 그림자). 전부 합쳐 메시 하나로 그린다.
  // scale: 서울 전체처럼 멀리서 보는 지도는 띠를 넓게
  buildContactShadows(scale) {
    const pos = [], col = [];
    for (const b of this.buildings) {
      if (b.low || b.pts.length < 3 || b.h < 3) continue;
      let pts = b.pts.map(([x, n]) => [x, -n]); // 월드 x, z
      // 시계/반시계에 상관없이 바깥쪽을 알도록 넓이 부호 확인 (x-z 평면)
      let area = 0;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) area += (pts[j][0] - pts[i][0]) * (pts[j][1] + pts[i][1]);
      if (area < 0) pts = pts.reverse();
      const n = pts.length;
      const w = Math.min(8, Math.max(1.5, 1 + b.h * 0.08)) * scale;
      // 꼭짓점마다 양옆 변의 바깥 법선 평균 방향으로 w만큼 (뾰족한 모서리는 너무 길어지지 않게)
      const outer = pts.map((p, i) => {
        const a = pts[(i + n - 1) % n], c = pts[(i + 1) % n];
        const e1 = [p[0] - a[0], p[1] - a[1]], e2 = [c[0] - p[0], c[1] - p[1]];
        const l1 = Math.hypot(...e1) || 1, l2 = Math.hypot(...e2) || 1;
        const n1 = [e1[1] / l1, -e1[0] / l1], n2 = [e2[1] / l2, -e2[0] / l2];
        let mx = n1[0] + n2[0], mz = n1[1] + n2[1];
        const ml = Math.hypot(mx, mz) || 1;
        mx /= ml; mz /= ml;
        const k = w / Math.max(0.6, mx * n2[0] + mz * n2[1]);
        return [p[0] + mx * k, p[1] + mz * k];
      });
      const start = col.length;
      const y = (x, z) => this.groundAt(x, z) + 0.06;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, A = pts[i], B = pts[j], C = outer[j], D = outer[i];
        for (const [q, a] of [[A, 0.5], [B, 0.5], [C, 0], [A, 0.5], [C, 0], [D, 0]]) {
          pos.push(q[0], y(q[0], q[1]), q[1]);
          col.push(0.08, 0.07, 0.1, a);
        }
      }
      b.ao = [start, col.length];
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6,
    }));
    m.renderOrder = 1;
    m.frustumCulled = false;
    this.aoMesh = m;
    return m;
  }

  // 보통 건물은 전부 BatchedMesh 하나로 그린다 (건물마다 그리기 호출을 따로 하면 수천 번이라 느리다).
  // 각 건물의 메시는 버리고, 먹을 때 같은 모양을 다시 만들어 공에 붙인다 (takeBuildingMesh).
  batchBuildings(material) {
    const list = this.buildings.filter((b) => b.src && b.mesh.material === material);
    if (!list.length) return;
    let verts = 0;
    for (const b of list) verts += b.mesh.geometry.attributes.position.count;
    const batch = new THREE.BatchedMesh(list.length, verts, 0, material);
    for (const b of list) {
      const id = batch.addGeometry(b.mesh.geometry);
      b.batchId = batch.addInstance(id);
      b.mesh.updateMatrix();
      batch.setMatrixAt(b.batchId, b.mesh.matrix);
      this.group.remove(b.mesh);
      b.mesh.geometry.dispose();
      b.mesh = null;
    }
    batch.castShadow = batch.receiveShadow = true;
    this.batch = batch;
    this.group.add(batch);
  }

  // 먹힌 건물: 땅에서 지우고, 공에 붙일 메시를 돌려준다
  takeBuildingMesh(b) {
    if (b.batchId === undefined) {
      this.group.remove(b.mesh);
      return b.mesh;
    }
    this.batch.setVisibleAt(b.batchId, false);
    const { mesh } = koreanBuilding(b.src[0], b.src[1], this.facades);
    mesh.position.y = b.base;
    return mesh;
  }

  // 먹힌 건물의 그림자 띠 지우기
  hideContactShadow(b) {
    if (!b.ao || !this.aoMesh) return;
    const attr = this.aoMesh.geometry.attributes.color;
    for (let k = b.ao[0] + 3; k < b.ao[1]; k += 4) attr.array[k] = 0;
    attr.needsUpdate = true;
  }

  addBuilding({ pts, h, name, nameEn = '', mesh, x, z, ext, landmark = false, kind }) {
    const bb = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [px, n] of pts) {
      bb[0] = Math.min(bb[0], px); bb[1] = Math.min(bb[1], n);
      bb[2] = Math.max(bb[2], px); bb[3] = Math.max(bb[3], n);
    }
    // 비탈에 선 건물은 가장 낮은 모서리에 바닥을 둔다 (높은 쪽은 땅에 묻힌다)
    let base = 0;
    if (this.terrain) {
      base = this.terrain.heightAt(x, z);
      for (const [px, n] of pts) base = Math.min(base, this.terrain.heightAt(px, -n));
      mesh.position.y = base;
    }
    const bld = {
      idx: this.buildings.length, name, nameEn, pts, bb, h, base, x, z, mesh, alive: true, landmark,
      low: h < 2, // 아주 낮은 구조물은 밟고 지나갈 수 있음
      // 바닥 길이·높이 중 큰 쪽. 150m 넘는 초고층은 넘는 부분을 40%만 쳐서 스테이지 끝에 먹을 수 있게 한다
      pick: Math.max(h > 150 ? 150 + (h - 150) * 0.4 : h, ext) * 0.65,
      inPlay: this.inPlay(x, z),
    };
    if (kind === 'bridge') {
      // 한강 다리: 길이의 45%면 먹을 수 있고, 성장은 실제 부피(바닥 넓이 × 높이) 기준 (길고 가늘어서)
      bld.pick = ext * 0.45;
      bld.gain = Math.cbrt(Math.abs(polygonArea(pts)) * h) * 1.3;
    }
    this.buildings.push(bld);
    this.group.add(mesh);
    // 위치 색인: 바닥 사각형이 걸치는 칸마다 등록
    const c = BLD_CELL;
    for (let i = Math.floor(bb[0] / c); i <= Math.floor(bb[2] / c); i++) {
      for (let j = Math.floor(bb[1] / c); j <= Math.floor(bb[3] / c); j++) {
        const k = i * 100003 + j;
        if (!this.bgrid.has(k)) this.bgrid.set(k, []);
        this.bgrid.get(k).push(bld);
      }
    }
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], c = pts[(i + 1) % pts.length];
      const seg = [a[0], -a[1], c[0], -c[1]];
      seg.b = bld;
      this.grid.add(seg);
    }
  }

  // (동, 북) 지점 근처(margin 포함)에 걸친 건물들. 건물이 수천 개라 전부 훑지 않도록.
  buildingsNear(x, n, margin = 0) {
    const c = BLD_CELL;
    const i0 = Math.floor((x - margin) / c), i1 = Math.floor((x + margin) / c);
    const j0 = Math.floor((n - margin) / c), j1 = Math.floor((n + margin) / c);
    if (i0 === i1 && j0 === j1) return this.bgrid.get(i0 * 100003 + j0) || EMPTY;
    const out = new Set();
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (const b of this.bgrid.get(i * 100003 + j) || EMPTY) out.add(b);
    return out;
  }

  // 경위도 → 이 지도의 [동, 북] 미터 (변환기와 같은 근사)
  project([lon, lat]) {
    const [lon0, lat0] = this.map.origin;
    return [(lon - lon0) * 111320 * Math.cos((lat0 * Math.PI) / 180), (lat - lat0) * 110540];
  }

  // 건물 안쪽(여유 margin 포함)인지
  isBlocked(x, z, margin = 0) {
    const n = -z;
    for (const f of this.buildingsNear(x, n, margin)) {
      if (!f.alive || f.low) continue;
      const bb = f.bb;
      if (x < bb[0] - margin || x > bb[2] + margin || n < bb[1] - margin || n > bb[3] + margin) continue;
      if (pointInPoly(x, n, f.pts)) return true;
      if (margin > 0 && this.distToWalls(x, z, margin) < margin) return true;
    }
    return false;
  }

  distToWalls(x, z, r) {
    let best = Infinity;
    for (const s of this.grid.query(x, z, r, this._segs)) {
      if (!s.b.alive || s.b.low) continue;
      const d = Math.sqrt(segDist2(x, z, s));
      if (d < best) best = d;
    }
    return best;
  }

  // 땅 높이 (지형이 없으면 0)
  groundAt(x, z) {
    return this.terrain ? this.terrain.heightAt(x, z) : 0;
  }

  inPlay(x, z, margin = 0) {
    const [x0, z0, x1, z1] = this.play;
    return x > x0 + margin && x < x1 - margin && z > z0 + margin && z < z1 - margin;
  }

  // 원(공)이 벽에 박히지 않도록 밀어내기. 부딪힌 벽의 법선을 돌려준다.
  // onTouch(건물)가 true를 돌려주면 그 건물은 먹힌 것으로 보고 밀어내지 않는다.
  // touchR: 이 거리 안에 들어온 건물은 onTouch로 먹을 수 있는지 확인 (충돌 반지름 r보다 클 수 있음)
  resolveCircle(pos, r, onTouch, touchR = r) {
    let hit = null;
    this.trapped = false;
    for (let iter = 0; iter < 3; iter++) {
      let moved = false;
      for (const s of this.grid.query(pos.x, pos.z, Math.max(r, touchR), this._segs)) {
        const b = s.b;
        if (!b.alive) continue;
        const [cx, cz] = closestOnSeg(pos.x, pos.z, s);
        const dx = pos.x - cx, dz = pos.z - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= touchR * touchR && d2 >= r * r) continue;
        if (onTouch && onTouch(b)) continue;
        if (b.low || d2 >= r * r) continue;
        const d = Math.sqrt(d2) || 1e-6;
        pos.x = cx + (dx / d) * r;
        pos.z = cz + (dz / d) * r;
        hit = { x: dx / d, z: dz / d, b };
        moved = true;
      }
      if (!moved) break;
    }
    // 다 밀어내고도 벽에 깊이 박혀 있으면 양쪽 벽 사이에 낀 것
    for (const s of this.grid.query(pos.x, pos.z, r, this._segs)) {
      if (!s.b.alive || s.b.low) continue;
      if (segDist2(pos.x, pos.z, s) < (r * 0.7) ** 2) { this.trapped = true; break; }
    }
    // 놀이 구역 경계
    const [x0, z0, x1, z1] = this.play;
    if (pos.x < x0 + r) { pos.x = x0 + r; hit = { x: 1, z: 0 }; }
    if (pos.x > x1 - r) { pos.x = x1 - r; hit = { x: -1, z: 0 }; }
    if (pos.z < z0 + r) { pos.z = z0 + r; hit = { x: 0, z: 1 }; }
    if (pos.z > z1 - r) { pos.z = z1 - r; hit = { x: 0, z: -1 }; }
    return hit;
  }

  // ---------- 이동 가능 영역 ----------
  // 2m 격자마다 가장 가까운 벽까지 거리(여유 폭)를 계산해 둔다.
  buildNav(cell = 2) {
    const [x0, z0, x1, z1] = this.play;
    const w = Math.ceil((x1 - x0) / cell), h = Math.ceil((z1 - z0) / cell);
    this.nav = { cell, w, h, clear: new Float32Array(w * h) };
    this.computeNav(0, w - 1, 0, h - 1);
  }

  computeNav(i0, i1, j0, j1) {
    const { cell, w, clear } = this.nav;
    const [x0, z0, x1, z1] = this.play;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const x = x0 + (i + 0.5) * cell, z = z0 + (j + 0.5) * cell;
        const edge = Math.min(x - x0, x1 - x, z - z0, z1 - z);
        clear[j * w + i] = this.isBlocked(x, z) ? 0 : Math.min(edge, this.distToWalls(x, z, 12));
      }
    }
  }

  // 건물이 사라진 자리 주변 칸만 다시 계산
  refreshNav(b) {
    if (!this.nav) return;
    const { cell, w, h } = this.nav;
    const [x0, z0] = this.play;
    const m = 12;
    this.computeNav(
      Math.max(0, Math.floor((b.bb[0] - m - x0) / cell)), Math.min(w - 1, Math.floor((b.bb[2] + m - x0) / cell)),
      Math.max(0, Math.floor((-b.bb[3] - m - z0) / cell)), Math.min(h - 1, Math.floor((-b.bb[1] + m - z0) / cell)),
    );
  }

  navIndex(x, z) {
    const { cell, w, h } = this.nav;
    const i = Math.floor((x - this.play[0]) / cell), j = Math.floor((z - this.play[1]) / cell);
    return i < 0 || j < 0 || i >= w || j >= h ? -1 : j * w + i;
  }

  // (x, z)에서 시작해 여유 폭이 radius 이상인 칸으로만 퍼져 나가는 거리(칸 수) 지도
  flood(x, z, radius) {
    const { w, h, clear } = this.nav;
    const dist = new Int32Array(w * h).fill(-1);
    let start = this.navIndex(x, z);
    if (start < 0) return dist;
    const queue = new Int32Array(w * h);
    let head = 0, tail = 0;
    dist[start] = 0;
    queue[tail++] = start;
    while (head < tail) {
      const c = queue[head++];
      const ci = c % w, cj = (c / w) | 0;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ni = ci + di, nj = cj + dj;
        if (ni < 0 || nj < 0 || ni >= w || nj >= h) continue;
        const n = nj * w + ni;
        if (dist[n] >= 0 || clear[n] < radius) continue;
        dist[n] = dist[c] + 1;
        queue[tail++] = n;
      }
    }
    return dist;
  }

  // 미니맵: 도로는 한 번만, 건물은 먹을 수 있는지에 따라 색을 바꿔 매번 그린다
  drawMinimapRoads(ctx, toPx) {
    ctx.strokeStyle = ROAD_COLOR;
    ctx.lineCap = 'round';
    for (const r of this.map.roads || []) {
      ctx.lineWidth = Math.max(1, toPx.scale * r.w);
      ctx.beginPath();
      r.p.forEach(([x, n], i) => {
        const [px, py] = toPx(x, -n);
        if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
      });
      ctx.stroke();
    }
  }

  drawMinimapBuildings(ctx, toPx, edible) {
    for (const f of this.buildings) {
      if (!f.alive) continue;
      ctx.fillStyle = edible(f) ? '#ff3d7f' : 'rgba(43,26,61,0.75)';
      ctx.beginPath();
      f.pts.forEach(([x, n], i) => {
        const [px, py] = toPx(x, -n);
        if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
      });
      ctx.closePath();
      ctx.fill();
    }
  }
}

// 외곽선의 가장 긴 변 방향을 길이 축으로 한 직사각형 틀 (랜드마크 모델 맞추기용)
// rot: 모델의 x축을 길이 축에, 앞면(+z)을 남쪽에 가깝게 돌리는 y축 회전
function footprintFrame(pts) {
  let best = 0, ang = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len > best) { best = len; ang = Math.atan2(b[1] - a[1], b[0] - a[0]); }
  }
  if (Math.cos(ang) < 0) ang += Math.PI;
  const ux = Math.cos(ang), uy = Math.sin(ang);
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const [x, n] of pts) {
    const u = x * ux + n * uy, v = -x * uy + n * ux;
    u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
  }
  const uc = (u0 + u1) / 2, vc = (v0 + v1) / 2;
  return { L: u1 - u0, D: v1 - v0, cx: uc * ux - vc * uy, cn: uc * uy + vc * ux, rot: ang };
}

function closestOnSeg(x, z, s) {
  const [ax, az, bx, bz] = s;
  const vx = bx - ax, vz = bz - az;
  const l2 = vx * vx + vz * vz || 1e-9;
  let t = ((x - ax) * vx + (z - az) * vz) / l2;
  t = Math.max(0, Math.min(1, t));
  return [ax + vx * t, az + vz * t];
}

function segDist2(x, z, s) {
  const [cx, cz] = closestOnSeg(x, z, s);
  return (x - cx) ** 2 + (z - cz) ** 2;
}
