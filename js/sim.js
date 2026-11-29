// オレループ：決定論シミュレーション（描画なし）
export const DT = 1 / 60;
export const LOOP_SEC = 10;
export const LOOP_TICKS = 600;
export const MAX_BODIES = 5;
export const R = 0.3;          // 体の半径
export const BODY_H = 0.9;     // 体の高さ
export const SPEED = 3.0;
export const GRAV = 30;
export const JUMP_V = 8.12;    // 頂点 約1.1
export const HIGH = 1.5;       // 高台の高さ
export const ROBOT_H = 1.2;
export const STUN_TICKS = 180;
export const CRUMBLE_TICKS = 30;

// 地図の文字
// # 壁  . 床  (空白) 穴  S スタート  G ゴール  ^ 高台  E 高台の上のゴール
// C 崩れる床  1 2 3 スイッチ → a b c 扉  L レバー → X 扉  T 時間で閉まる扉
export function parseLevel(def) {
  const rows = def.map;
  const h = rows.length;
  const w = Math.max(...rows.map(r => r.length));
  const cells = [];
  const doors = [];
  const levers = [];
  let start = null;
  for (let z = 0; z < h; z++) {
    const row = [];
    for (let x = 0; x < w; x++) {
      const ch = rows[z][x] ?? '#';
      let c;
      switch (ch) {
        case '#': c = { t: 'wall' }; break;
        case ' ': c = { t: 'pit' }; break;
        case '^': c = { t: 'high' }; break;
        case 'E': c = { t: 'high', goal: true }; break;
        case 'G': c = { t: 'floor', goal: true }; break;
        case 'S': c = { t: 'floor' }; start = { x, z }; break;
        case 'C': c = { t: 'crumble' }; break;
        case '1': case '2': case '3': c = { t: 'plate', g: +ch }; break;
        case 'a': case 'b': case 'c': {
          c = { t: 'door', kind: 'plate', g: ch.charCodeAt(0) - 96 };
          break;
        }
        case 'X': c = { t: 'door', kind: 'lever' }; break;
        case 'T': c = { t: 'door', kind: 'timed' }; break;
        case 'L': c = { t: 'floor', lever: true }; levers.push({ x, z }); break;
        default: c = { t: 'floor' };
      }
      if (c.t === 'door') { c.di = doors.length; doors.push({ x, z, kind: c.kind, g: c.g || 0 }); }
      row.push(c);
    }
    cells.push(row);
  }
  return {
    def, w, h, cells, doors, levers, start,
    tc: def.tc ?? 3,
    robots: (def.robots || []).map(r => {
      let pts = r.path.map(p => [p[0], p[1]]);
      if (!r.loop && pts.length > 1) pts = pts.concat(pts.slice(1, -1).reverse());
      return { pts, speed: r.speed ?? 2, offset: r.offset ?? 0 };
    }),
    blades: (def.blades || []).map(b => ({
      cx: b.c[0], cz: b.c[1], len: b.len ?? 2.5, w: b.w ?? 2, a0: b.a0 ?? 0, h: b.h ?? 0.45,
    })),
  };
}

export function newRecording() {
  return { mx: new Int8Array(LOOP_TICKS), mz: new Int8Array(LOOP_TICKS), f: new Uint8Array(LOOP_TICKS), len: 0 };
}

export class World {
  constructor(L, recs) {
    this.L = L;
    this.tick = 0;
    this.recs = recs;
    this.bodies = [];
    for (let i = 0; i <= recs.length; i++) {
      this.bodies.push({
        i, ghost: i < recs.length, x: L.start.x, z: L.start.z, y: 0, vy: 0,
        onGround: true, on: null, alive: true, deathTick: -1, ldx: 0, ldz: 0, face: Math.PI / 2, moving: false,
      });
    }
    this.cur = this.bodies[this.bodies.length - 1];
    this.doors = L.doors.map(d => ({ ...d, open: d.kind === 'timed', vis: d.kind === 'timed' ? 1 : 0 }));
    this.leverOn = false;
    this.crumble = new Map(); // key -> touch tick
    this.robots = L.robots.map(r => {
      const o = { pts: r.pts, speed: r.speed, seg: 0, x: r.pts[0][0], z: r.pts[0][1], stun: 0, face: 0 };
      // 開始位置をずらす
      let d = r.offset;
      while (d > 0) d -= this._advance(o, Math.min(d, 0.05));
      return o;
    });
    this.blades = L.blades.map(b => ({ ...b, a: b.a0, stun: 0 }));
    this.cleared = false;
    this.events = [];
  }

  _advance(o, dist) {
    const n = o.pts.length;
    if (n < 2) return dist;
    const tgt = o.pts[(o.seg + 1) % n];
    const dx = tgt[0] - o.x, dz = tgt[1] - o.z;
    const d = Math.hypot(dx, dz);
    if (d > 1e-6) o.face = Math.atan2(dz, dx);
    if (d <= dist) { o.x = tgt[0]; o.z = tgt[1]; o.seg = (o.seg + 1) % n; return Math.max(d, 1e-4); }
    o.x += dx / d * dist; o.z += dz / d * dist;
    return dist;
  }

  cell(x, z) {
    const cx = Math.round(x), cz = Math.round(z);
    if (cz < 0 || cz >= this.L.h || cx < 0 || cx >= this.L.w) return { t: 'pit' };
    return this.L.cells[cz][cx];
  }

  crumbleBroken(cx, cz) {
    const t = this.crumble.get(cx + ',' + cz);
    return t !== undefined && this.tick - t >= CRUMBLE_TICKS;
  }

  groundAt(x, z) {
    const cx = Math.round(x), cz = Math.round(z);
    const c = this.cell(x, z);
    switch (c.t) {
      case 'wall': case 'pit': return -Infinity;
      case 'high': return HIGH;
      case 'crumble': return this.crumbleBroken(cx, cz) ? -Infinity : 0;
      case 'door': return this.doors[c.di].open ? 0 : -Infinity;
      default: return 0;
    }
  }

  solidAt(x, z, y) {
    for (let k = 0; k < 4; k++) {
      const px = x + (k & 1 ? R : -R), pz = z + (k & 2 ? R : -R);
      const c = this.cell(px, pz);
      if (c.t === 'wall') return true;
      if (c.t === 'door' && !this.doors[c.di].open && y < 2) return true;
      if (c.t === 'high' && y < HIGH - 0.3) return true;
    }
    return false;
  }

  tryMove(b, dx, dz) {
    const nx = b.x + dx, nz = b.z + dz;
    if (this.solidAt(nx, nz, b.y)) return false;
    for (const o of this.bodies) {
      if (o === b || !o.alive) continue;
      if (Math.abs(o.y - b.y) >= BODY_H - 0.02) continue;
      const d0 = Math.hypot(b.x - o.x, b.z - o.z);
      const d1 = Math.hypot(nx - o.x, nz - o.z);
      if (d1 < 2 * R && d1 < d0) return false;
    }
    b.x = nx; b.z = nz;
    return true;
  }

  support(b) {
    let s = this.groundAt(b.x, b.z), on = null;
    for (const o of this.bodies) {
      if (o === b || !o.alive) continue;
      if (Math.hypot(b.x - o.x, b.z - o.z) >= 2 * R * 0.95) continue;
      const top = o.y + BODY_H;
      if (top <= b.y + 0.31 && top > s) { s = top; on = o; }
    }
    return { s, on };
  }

  inputFor(b, curInput) {
    if (!b.ghost) return curInput;
    const r = this.recs[b.i];
    const t = this.tick;
    if (t >= r.len) return { mx: 0, mz: 0, jump: false, act: false };
    return { mx: r.mx[t] / 100, mz: r.mz[t] / 100, jump: !!(r.f[t] & 1), act: !!(r.f[t] & 2) };
  }

  kill(b, why) {
    if (!b.alive) return;
    b.alive = false;
    b.deathTick = this.tick;
    this.events.push({ type: 'death', b, why });
  }

  occupied(d) {
    for (const b of this.bodies) {
      if (!b.alive || b.y > 1.9) continue;
      if (Math.abs(b.x - d.x) < 0.5 + R - 0.02 && Math.abs(b.z - d.z) < 0.5 + R - 0.02) return true;
    }
    return false;
  }

  step(curInput) {
    this.events = [];
    const t = this.tick;
    // 仕掛け
    for (const r of this.robots) {
      if (r.stun > 0) { r.stun--; continue; }
      let d = r.speed * DT;
      let guard = 0;
      while (d > 1e-6 && guard++ < 8) d -= this._advance(r, d);
    }
    for (const bl of this.blades) {
      if (bl.stun > 0) { bl.stun--; continue; }
      bl.a += bl.w * DT;
    }
    // スイッチ
    const plateOn = [false, false, false, false];
    for (const b of this.bodies) {
      if (!b.alive || !b.onGround || b.on || b.y > 0.05) continue;
      const c = this.cell(b.x, b.z);
      if (c.t === 'plate') plateOn[c.g] = true;
    }
    // 入力
    const inputs = this.bodies.map(b => this.inputFor(b, curInput));
    this.bodies.forEach((b, k) => {
      if (b.alive && inputs[k].act) {
        for (const l of this.L.levers) {
          if (Math.hypot(b.x - l.x, b.z - l.z) < 0.9) { this.leverOn = !this.leverOn; this.events.push({ type: 'lever' }); break; }
        }
      }
    });
    // 扉
    for (const d of this.doors) {
      let want;
      if (d.kind === 'plate') want = plateOn[d.g];
      else if (d.kind === 'lever') want = this.leverOn;
      else want = t < this.L.tc * 60;
      if (want) d.open = true;
      else if (d.open && !this.occupied(d)) d.open = false;
    }
    // 体
    this.bodies.forEach((b, k) => {
      if (!b.alive) return;
      const inp = inputs[k];
      const x0 = b.x, z0 = b.z;
      if (b.onGround && b.on && b.on.alive) {
        if (b.on.ldx) this.tryMove(b, b.on.ldx, 0);
        if (b.on.ldz) this.tryMove(b, 0, b.on.ldz);
      }
      let mx = inp.mx, mz = inp.mz;
      const m = Math.hypot(mx, mz);
      if (m > 1) { mx /= m; mz /= m; }
      b.moving = m > 0.1;
      if (b.moving) b.face = Math.atan2(mz, mx);
      if (mx) this.tryMove(b, mx * SPEED * DT, 0);
      if (mz) this.tryMove(b, 0, mz * SPEED * DT);
      if (inp.jump && b.onGround) { b.vy = JUMP_V; b.onGround = false; b.on = null; this.events.push({ type: 'jump', b }); }
      const { s, on } = this.support(b);
      b.vy -= GRAV * DT;
      let ny = b.y + b.vy * DT;
      if (b.vy <= 0 && ny <= s && b.y >= s - 0.31) {
        if (!b.onGround) this.events.push({ type: 'land', b });
        ny = s; b.vy = 0; b.onGround = true; b.on = on;
      } else { b.onGround = false; b.on = null; }
      b.y = ny;
      b.ldx = b.x - x0; b.ldz = b.z - z0;
      if (b.onGround && !b.on) {
        const c = this.cell(b.x, b.z);
        if (c.t === 'crumble') {
          const key = Math.round(b.x) + ',' + Math.round(b.z);
          if (!this.crumble.has(key)) this.crumble.set(key, t);
        }
      }
      if (b.y < -3) this.kill(b, 'fall');
    });
    // 危険
    for (const r of this.robots) {
      if (r.stun > 0) continue;
      for (const b of this.bodies) {
        if (!b.alive || b.y >= ROBOT_H) continue;
        if (Math.hypot(b.x - r.x, b.z - r.z) < 0.62) { this.kill(b, 'robot'); r.stun = STUN_TICKS; break; }
      }
    }
    for (const bl of this.blades) {
      if (bl.stun > 0) continue;
      const ex = Math.cos(bl.a) * bl.len, ez = Math.sin(bl.a) * bl.len;
      for (const b of this.bodies) {
        if (!b.alive || b.y >= bl.h) continue;
        const px = b.x - bl.cx, pz = b.z - bl.cz;
        let u = (px * ex + pz * ez) / (bl.len * bl.len);
        u = Math.max(0, Math.min(1, u));
        if (u * bl.len < 0.35) continue; // 軸の真ん中は安全
        if (Math.hypot(px - ex * u, pz - ez * u) < R + 0.1) { this.kill(b, 'blade'); bl.stun = STUN_TICKS; break; }
      }
    }
    // ゴール
    for (const b of this.bodies) {
      if (!b.alive || !b.onGround) continue;
      const c = this.cell(b.x, b.z);
      if (c.goal && !b.on) { this.cleared = true; this.events.push({ type: 'clear', b }); break; }
    }
    this.tick++;
  }
}

// 入力を記録する
export function record(rec, tick, inp) {
  rec.mx[tick] = Math.round(Math.max(-1, Math.min(1, inp.mx)) * 100);
  rec.mz[tick] = Math.round(Math.max(-1, Math.min(1, inp.mz)) * 100);
  rec.f[tick] = (inp.jump ? 1 : 0) | (inp.act ? 2 : 0);
  rec.len = tick + 1;
}

// 記録した値で動かす（ゴーストと同じ丸めにする）
export function quantize(inp) {
  return {
    mx: Math.round(Math.max(-1, Math.min(1, inp.mx)) * 100) / 100,
    mz: Math.round(Math.max(-1, Math.min(1, inp.mz)) * 100) / 100,
    jump: !!inp.jump, act: !!inp.act,
  };
}
