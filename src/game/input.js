// 키보드(WASD/방향키) + 터치 조이스틱
// 키는 글자(e.key)가 아니라 자리(e.code)로 본다: 프랑스 AZERTY 키보드에서도 같은 자리의 ZQSD로 움직이게
// forward: -1~1 (앞/뒤), turn: -1~1 (왼쪽/오른쪽 회전)
export class Input {
  constructor(touchLayer, stickEl, knobEl) {
    this.keys = new Set();
    this.forward = 0;
    this.turn = 0;
    this.touch = null;
    this.stickEl = stickEl;
    this.knobEl = knobEl;

    this._down = (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
      this.keys.add(e.code);
      this.touched = true;
    };
    this._up = (e) => this.keys.delete(e.code);
    this._blur = () => this.keys.clear();
    window.addEventListener('keydown', this._down);
    window.addEventListener('keyup', this._up);
    window.addEventListener('blur', this._blur);

    const R = 60;
    touchLayer.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      this.touched = true;
      this.touch = { id: e.pointerId, x0: e.clientX, y0: e.clientY, dx: 0, dy: 0 };
      touchLayer.setPointerCapture(e.pointerId);
      stickEl.style.left = `${e.clientX}px`;
      stickEl.style.top = `${e.clientY}px`;
      stickEl.hidden = false;
      knobEl.style.transform = 'translate(-50%, -50%)';
    });
    touchLayer.addEventListener('pointermove', (e) => {
      if (!this.touch || e.pointerId !== this.touch.id) return;
      let dx = e.clientX - this.touch.x0, dy = e.clientY - this.touch.y0;
      const d = Math.hypot(dx, dy);
      if (d > R) { dx = (dx / d) * R; dy = (dy / d) * R; }
      this.touch.dx = dx / R;
      this.touch.dy = dy / R;
      knobEl.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    });
    const end = (e) => {
      if (!this.touch || e.pointerId !== this.touch.id) return;
      this.touch = null;
      stickEl.hidden = true;
    };
    touchLayer.addEventListener('pointerup', end);
    touchLayer.addEventListener('pointercancel', end);
  }

  update() {
    const k = this.keys;
    let f = 0, t = 0;
    if (k.has('KeyW') || k.has('ArrowUp')) f += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) f -= 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) t += 1;
    if (k.has('KeyD') || k.has('ArrowRight')) t -= 1;
    if (this.touch) {
      f = -this.touch.dy;
      t = -this.touch.dx;
    }
    this.forward = Math.max(-1, Math.min(1, f));
    this.turn = Math.max(-1, Math.min(1, t));
  }

  dispose() {
    window.removeEventListener('keydown', this._down);
    window.removeEventListener('keyup', this._up);
    window.removeEventListener('blur', this._blur);
  }
}
