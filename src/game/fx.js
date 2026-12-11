// 먹을 때 튀는 반짝이(색종이) 조각. 점 하나하나를 공 크기에 맞춘 사각 점으로 그린다.
import * as THREE from '../../vendor/three.module.min.js';

const N = 300;
const COLORS = ['#ffe14d', '#ff3d7f', '#3ee0b5', '#ffffff', '#7fb6ff', '#ff9a3d'].map((c) => new THREE.Color(c));

export class Bursts {
  constructor(scene) {
    this.pos = new Float32Array(N * 3);
    this.col = new Float32Array(N * 3);
    this.vel = new Float32Array(N * 3);
    this.life = new Float32Array(N);
    this.next = 0;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.points = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.02, vertexColors: true, sizeAttenuation: true, depthWrite: false }));
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
    for (let i = 0; i < N; i++) this.pos[i * 3 + 1] = -1e6;
    scene.add(this.points);
  }

  // (x,y,z)에서 n개를 speed 빠르기로 위쪽 사방으로 튀긴다
  spawn(x, y, z, n, speed) {
    for (let k = 0; k < n; k++) {
      const i = this.next;
      this.next = (this.next + 1) % N;
      const a = Math.random() * Math.PI * 2, up = 0.6 + Math.random() * 0.9, s = speed * (0.5 + Math.random() * 0.7);
      this.pos.set([x, y, z], i * 3);
      this.vel.set([Math.cos(a) * s, up * s * 1.4, Math.sin(a) * s], i * 3);
      const c = COLORS[(Math.random() * COLORS.length) | 0];
      this.col.set([c.r, c.g, c.b], i * 3);
      this.life[i] = 0.45 + Math.random() * 0.35;
    }
    this.points.geometry.attributes.color.needsUpdate = true;
    this.active = true;
  }

  // size: 조각 크기(m). 공 크기에 맞춰 매 프레임 넘긴다.
  update(dt, size, gravity) {
    this.points.material.size = size;
    if (!this.active) return;
    let any = false;
    for (let i = 0; i < N; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      const j = i * 3;
      if (this.life[i] <= 0) { this.pos[j + 1] = -1e6; continue; }
      any = true;
      this.vel[j + 1] -= gravity * dt;
      this.pos[j] += this.vel[j] * dt;
      this.pos[j + 1] += this.vel[j + 1] * dt;
      this.pos[j + 2] += this.vel[j + 2] * dt;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.active = any;
  }
}
