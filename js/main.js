import * as THREE from '../lib/three.module.js';
import { World, parseLevel, newRecording, record, quantize, DT, LOOP_TICKS, MAX_BODIES, HIGH, BODY_H, STUN_TICKS, CRUMBLE_TICKS } from './sim.js';
import { LEVELS, CHAPTERS } from './levels.js';
import { createBgm } from './bgm.js';

const $ = id => document.getElementById(id);
const SAVE_KEY = 'oreloop-v1';
let save = { stars: {}, sound: true, bgm: true };
try { save = { ...save, ...JSON.parse(localStorage.getItem(SAVE_KEY) || '{}') }; } catch (e) { /* 無視 */ }
// ゼニス共和国（国家運営ゲーム）の「国立研究所」として呼ばれたとき：1面だけ。ふだんのセーブには触らない
const REP = parent !== window && /[?&]republic=1/.test(location.search), tell = o => parent.postMessage(Object.assign({ game: 'oreloop' }, o), '*');
const REP_D = +(new URLSearchParams(location.hash.slice(1)).get('d') || 5); let repSent = false;
const repSend = (sc, text) => { if (repSent) return; repSent = true; tell({ type: 'zenith-result', score: sc, text }); };
const persist = () => { if (REP) return; try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) { /* 無視 */ } };

// ───────── 音 ─────────
let actx = null;
function getCtx() {
  try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; }
  return actx;
}
const bgm = createBgm(getCtx);
function startAudio() {
  const c = getCtx();
  if (!c) return;
  if (c.state === 'suspended') c.resume();
  bgm.setOn(save.bgm);
  bgm.start();
}
// さわらなくても鳴らす：開いたらすぐ試す（ホーム画面に追加したAndroidなど、許される端末ではそのまま鳴る）。スマホは「指を離したとき」しか音を許さないので pointerup・touchend・click も見る
['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'].forEach(e => addEventListener(e, startAudio, { capture: true, passive: true }));
setTimeout(() => { if (!document.hidden) startAudio(); }, 0);
function beep(f0, f1, dur, type = 'square', vol = 0.08) {
  if (!save.sound) return;
  try {
    getCtx();
    const t = actx.currentTime;
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(actx.destination); o.start(t); o.stop(t + dur);
  } catch (e) { /* 無視 */ }
}
const sfx = {
  jump: () => beep(380, 760, 0.12, 'square', 0.05),
  death: () => beep(300, 50, 0.35, 'sawtooth', 0.08),
  rewind: () => { beep(900, 120, 0.5, 'triangle', 0.1); },
  clear: () => { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, f, 0.18, 'square', 0.06), i * 90)); },
  click: () => beep(600, 600, 0.05, 'square', 0.04),
  count: () => beep(660, 660, 0.12, 'square', 0.07),
  go: () => beep(1320, 1320, 0.25, 'square', 0.07),
  lever: () => beep(200, 400, 0.1, 'square', 0.06),
};

// ───────── 描画の準備 ─────────
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
$('view').appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0d0d14);
scene.fog = new THREE.Fog(0x0d0d14, 30, 60);
const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
scene.add(new THREE.HemisphereLight(0xb8b4ff, 0x1a1530, 1.1));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.bias = -0.0008;
scene.add(sun, sun.target);

let levelGroup = new THREE.Group();
scene.add(levelGroup);

const MAT = {
  floorA: new THREE.MeshStandardMaterial({ color: 0x5d5a9c, roughness: 0.9 }),
  wall: new THREE.MeshStandardMaterial({ color: 0x1d1b38, roughness: 0.8 }),
  wallTop: new THREE.MeshStandardMaterial({ color: 0x2e2b57, roughness: 0.8 }),
  high: new THREE.MeshStandardMaterial({ color: 0x2b8aa0, roughness: 0.7 }),
  crumble: new THREE.MeshStandardMaterial({ color: 0xb07a4a, roughness: 1 }),
  goal: new THREE.MeshBasicMaterial({ color: 0x39ff88 }),
  beam: new THREE.MeshBasicMaterial({ color: 0x39ff88, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide }),
  robot: new THREE.MeshStandardMaterial({ color: 0xc8c8d8, roughness: 0.4, metalness: 0.4 }),
  visor: new THREE.MeshBasicMaterial({ color: 0xff3344 }),
  blade: new THREE.MeshStandardMaterial({ color: 0xeeeeee, roughness: 0.3, metalness: 0.8, emissive: 0x440000 }),
  hub: new THREE.MeshStandardMaterial({ color: 0x555566, metalness: 0.6, roughness: 0.4 }),
  me: new THREE.MeshStandardMaterial({ color: 0x39ff88, emissive: 0x0f5a2c, roughness: 0.5 }),
  past: new THREE.MeshStandardMaterial({ color: 0x7a5cff, emissive: 0x24135e, roughness: 0.5, transparent: true, opacity: 0.85 }),
  eye: new THREE.MeshBasicMaterial({ color: 0x111111 }),
  lever: new THREE.MeshStandardMaterial({ color: 0xff9f3f }),
};
const GROUP_COLORS = [0, 0xffd23f, 0x3de0ff, 0xff5ab4];
const DOOR_COLORS = { lever: 0xff9f3f, timed: 0xff4a4a };

let L = null, world = null, recs = [], rec = null;
let view = {};
let phase = 'idle';
let phaseT = 0;
let levelIndex = 0;
let camState = { dist: 20, follow: false, cx: 0, cz: 0 };
const particles = [];

function makeLabel(n) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#7a5cff'; g.beginPath(); g.arc(32, 32, 26, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#fff'; g.font = 'bold 36px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(n), 32, 34);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false }));
  s.scale.set(0.42, 0.42, 1); s.position.y = 1.35; s.renderOrder = 5;
  return s;
}

function makeBody(isMe, n) {
  const g = new THREE.Group();
  const mat = isMe ? MAT.me : MAT.past;
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.34, 6, 12), mat);
  body.position.y = 0.45; body.castShadow = true;
  g.add(body);
  for (const s of [-1, 1]) {
    const e = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), MAT.eye);
    e.position.set(0.24, 0.62, s * 0.1);
    g.add(e);
  }
  if (!isMe) g.add(makeLabel(n));
  else {
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.34, 0.42, 24), new THREE.MeshBasicMaterial({ color: 0x39ff88, transparent: true, opacity: 0.7, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02;
    g.add(ring);
  }
  return g;
}

function buildLevel() {
  scene.remove(levelGroup);
  levelGroup.traverse(o => { if (o.geometry) o.geometry.dispose(); });
  levelGroup = new THREE.Group();
  scene.add(levelGroup);
  view = { crumble: new Map(), doors: [], plates: [], levers: [], robots: [], blades: [], bodies: [] };

  const tileGeo = new THREE.BoxGeometry(0.98, 0.3, 0.98);
  const wallGeo = new THREE.BoxGeometry(1, 0.45, 1);
  const highGeo = new THREE.BoxGeometry(1, HIGH, 1);
  const floors = [], walls = [], highs = [];
  for (let z = 0; z < L.h; z++) for (let x = 0; x < L.w; x++) {
    const c = L.cells[z][x];
    if (c.t === 'wall') walls.push([x, z]);
    else if (c.t === 'high') highs.push([x, z, c.goal]);
    else if (c.t === 'crumble') {
      const m = new THREE.Mesh(tileGeo, MAT.crumble);
      m.position.set(x, -0.15, z); m.receiveShadow = true;
      levelGroup.add(m);
      view.crumble.set(x + ',' + z, m);
    } else if (c.t !== 'pit') floors.push([x, z, c]);
  }
  const inst = (geo, mat, list, y, colorFn) => {
    if (!list.length) return;
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    const m4 = new THREE.Matrix4(); const col = new THREE.Color();
    list.forEach((p, i) => {
      m4.makeTranslation(p[0], y, p[1]); im.setMatrixAt(i, m4);
      if (colorFn) { col.set(colorFn(p)); im.setColorAt(i, col); }
    });
    im.receiveShadow = true; im.castShadow = y > 0;
    levelGroup.add(im);
  };
  const white = () => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 });
  inst(tileGeo, white(), floors, -0.15, p => ((p[0] + p[1]) & 1 ? 0x5d5a9c : 0x555293));
  inst(wallGeo, white(), walls, 0.225, p => ((p[0] + p[1]) & 1 ? 0x2a2752 : 0x26234b));
  inst(highGeo, white(), highs, HIGH / 2 - 0.3 + 0.3 - 0.0, p => ((p[0] + p[1]) & 1 ? 0x2b8aa0 : 0x267b8f));

  // ゴール・スイッチ・扉・レバー
  for (let z = 0; z < L.h; z++) for (let x = 0; x < L.w; x++) {
    const c = L.cells[z][x];
    const gy = c.t === 'high' ? HIGH : 0;
    if (c.goal) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.06, 8, 24), MAT.goal);
      ring.rotation.x = -Math.PI / 2; ring.position.set(x, gy + 0.05, z);
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 1.4, 20, 1, true), MAT.beam);
      beam.position.set(x, gy + 0.7, z);
      levelGroup.add(ring, beam);
      view.goal = ring;
    }
    if (c.t === 'plate') {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.4, 0.08, 20),
        new THREE.MeshStandardMaterial({ color: GROUP_COLORS[c.g], emissive: GROUP_COLORS[c.g], emissiveIntensity: 0.2 }));
      p.position.set(x, 0.04, z); p.receiveShadow = true;
      levelGroup.add(p);
      view.plates.push({ m: p, x, z });
    }
    if (c.t === 'door') {
      const d = L.doors[c.di];
      const color = d.kind === 'plate' ? GROUP_COLORS[d.g] : DOOR_COLORS[d.kind];
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.96, 1.1, 0.96),
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.25, transparent: true, opacity: 0.92 }));
      m.position.set(x, 0.55, z); m.castShadow = true;
      const base = new THREE.Mesh(tileGeo, MAT.floorA);
      base.position.set(x, -0.15, z); base.receiveShadow = true;
      levelGroup.add(m, base);
      view.doors.push(m);
    }
    if (c.lever) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 0.3, 10), MAT.hub);
      post.position.set(x, 0.15, z);
      const arm = new THREE.Group();
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.7, 8), MAT.lever);
      stick.position.y = 0.35;
      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 10), MAT.lever);
      knob.position.y = 0.72;
      arm.add(stick, knob); arm.position.set(x, 0.25, z);
      levelGroup.add(post, arm);
      view.levers.push(arm);
    }
  }
  // ロボ
  for (let i = 0; i < L.robots.length; i++) {
    const g = new THREE.Group();
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.05, 0.62), MAT.robot.clone());
    b.position.y = 0.58; b.castShadow = true;
    const v = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.16, 0.5), MAT.visor);
    v.position.set(0.32, 0.88, 0);
    const ant = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 8), MAT.visor);
    ant.position.y = 1.2;
    g.add(b, v, ant);
    levelGroup.add(g);
    view.robots.push({ g, body: b, ant });
  }
  // 刃
  for (const bl of L.blades) {
    const g = new THREE.Group();
    const armY = bl.h > 1 ? 0.95 : 0.28;
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, armY + 0.12, 12), MAT.hub);
    hub.position.y = (armY + 0.12) / 2 - 0.05; hub.castShadow = true;
    const rot = new THREE.Group(); rot.position.y = armY;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(bl.len, 0.07, 0.2), MAT.blade.clone());
    arm.position.x = bl.len / 2; arm.castShadow = true;
    const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.05, 12), MAT.blade.clone());
    tip.position.x = bl.len; tip.material.emissive.setHex(0x880000);
    rot.add(arm, tip);
    g.add(hub, rot);
    g.position.set(bl.cx, 0, bl.cz);
    if (L.cells[Math.round(bl.cz)]?.[Math.round(bl.cx)]?.t === 'pit') {
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.3, 12), MAT.hub);
      pad.position.y = -0.15; g.add(pad);
    }
    levelGroup.add(g);
    view.blades.push({ g, rot, arm });
  }
  // 影の範囲
  const cx = (L.w - 1) / 2, cz = (L.h - 1) / 2;
  const span = Math.max(L.w, L.h) * 0.75 + 2;
  sun.position.set(cx - 6, 14, cz + 8);
  sun.target.position.set(cx, 0, cz);
  Object.assign(sun.shadow.camera, { left: -span, right: span, top: span, bottom: -span, near: 1, far: 50 });
  sun.shadow.camera.updateProjectionMatrix();
  fitCamera();
}

function fitCamera() {
  if (!L) return;
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.fov = w < h ? 50 : 40;
  camera.updateProjectionMatrix();
  const cx = (L.w - 1) / 2, cz = (L.h - 1) / 2;
  const pts = [];
  for (let z = 0; z < L.h; z++) for (let x = 0; x < L.w; x++) {
    if (L.cells[z][x].t !== 'pit') pts.push(new THREE.Vector3(x, 0, z));
  }
  const corners = [];
  for (const p of pts) {
    corners.push(new THREE.Vector3(p.x - 0.5, 0, p.z - 0.5), new THREE.Vector3(p.x + 0.5, 0.5, p.z + 0.5));
  }
  const bottom = w < h ? -0.5 : -0.72;
  let lo = 4, hi = 80;
  const v = new THREE.Vector3();
  for (let it = 0; it < 22; it++) {
    const d = (lo + hi) / 2;
    placeCam(cx, cz, d);
    let ok = true;
    for (const c of corners) {
      v.copy(c).project(camera);
      if (Math.abs(v.x) > 0.92 || v.y > 0.62 || v.y < bottom) { ok = false; break; }
    }
    if (ok) hi = d; else lo = d;
  }
  const maxD = w < h ? 18 : 24;
  camState = { dist: Math.min(hi, maxD), follow: hi > maxD, cx, cz, bx: cx, bz: cz };
  placeCam(cx, cz, camState.dist);
}

function placeCam(x, z, d) {
  camera.position.set(x, d * 0.9, z + d * 0.44);
  camera.lookAt(x, 0, z - d * 0.03);
  camera.updateMatrixWorld();
}

// ───────── 進行 ─────────
function startLevel(i, keepRecs = false) {
  levelIndex = i;
  L = parseLevel(LEVELS[i]);
  if (!keepRecs) recs = [];
  buildLevel();
  $('lvName').textContent = `${LEVELS[i].id}　${LEVELS[i].name}`;
  const hint = $('hint');
  hint.textContent = LEVELS[i].hint;
  hint.classList.remove('hide');
  clearTimeout(hint._t);
  hint._t = setTimeout(() => hint.classList.add('hide'), 5000);
  showScreen('hud');
  newLoop(true);
}

function newLoop(first = false) {
  world = new World(L, recs);
  rec = newRecording();
  for (const b of view.bodies) levelGroup.remove(b.g);
  view.bodies = world.bodies.map((b, k) => {
    const g = makeBody(!b.ghost, k + 1);
    levelGroup.add(g);
    return { g, b };
  });
  for (const m of view.crumble.values()) { m.position.y = -0.15; m.visible = true; m.material = MAT.crumble; }
  phase = 'count'; phaseT = 0; acc = 0;
  countLen = first ? 2.4 : 0.8; countShown = -1;
  jumpBuf = 0; actPress = false;
  updateSelves();
}

function updateSelves() {
  const el = $('selves');
  let h = '';
  for (let i = 0; i < MAX_BODIES; i++) h += `<span class="p ${i < recs.length ? 'used' : i === recs.length ? 'cur' : ''}"></span>`;
  h += `<span class="par">★3：${LEVELS[levelIndex].par}人</span>`;
  el.innerHTML = h;
}

function banner(text, color = '#fff', ms = 900, big = false) {
  const b = $('banner');
  b.classList.toggle('count', big);
  b.textContent = text; b.style.color = color;
  b.classList.add('show');
  clearTimeout(b._t);
  b._t = setTimeout(() => b.classList.remove('show'), ms);
}

function commitLoop() {
  if (phase !== 'play' && phase !== 'dead') return;
  if (rec.len === 0) { record(rec, 0, { mx: 0, mz: 0, jump: false, act: false }); }
  if (recs.length + 1 >= MAX_BODIES) {
    phase = 'fail';
    showModal('fail');
    return;
  }
  recs.push(rec);
  phase = 'rewind'; phaseT = 0;
  sfx.rewind();
  bgm.duck();
  const f = $('flash'); f.classList.remove('on'); void f.offsetWidth; f.classList.add('on');
  banner('⟲ 巻き戻し', '#b8a8ff', 700);
}

function redoLoop() { closeModals(); newLoop(); }
let countLen = 0, countShown = -1;
function runCount(dt) {
  phaseT += dt;
  const left = countLen - phaseT;
  if (left <= 0) { phase = 'play'; jumpBuf = 0; actPress = false; sfx.go(); banner('スタート！', '#39ff88', 600, true); return; }
  if (countLen > 1) {
    const n = Math.ceil(left / 0.8);
    if (n !== countShown) { countShown = n; sfx.count(); banner(String(n), '#fff', 700, true); }
  } else if (countShown !== 0) { countShown = 0; banner('よーい…', '#b8a8ff', 700, true); }
}
function undoGhost() { closeModals(); recs.pop(); newLoop(); }
function resetAll() { closeModals(); recs = []; newLoop(); }

function onClear() {
  phase = 'clear';
  sfx.clear();
  const n = recs.length + 1;
  const par = LEVELS[levelIndex].par;
  const stars = n <= par ? 3 : n === par + 1 ? 2 : 1;
  const id = LEVELS[levelIndex].id;
  if (!(save.stars[id] >= stars)) { save.stars[id] = stars; persist(); }
  banner('クリア！', '#39ff88', 1200);
  if (REP) { repSend([0, 60, 80, 100][stars], `${LEVELS[levelIndex].name}を${n}人でクリア（★${stars}）`); setTimeout(() => { $('clearStars').innerHTML = '★'.repeat(stars) + '<i>' + '★'.repeat(3 - stars) + '</i>'; $('clearInfo').textContent = `${n}人でクリア（★3は${par}人）`; const c = $('clear'); c.querySelector('[data-act=next]').style.display = 'none'; c.querySelector('[data-act=retry]').style.display = 'none'; const b = c.querySelector('[data-act=select]'); b.textContent = '国へ報告する'; b.onclick = e => { e.stopImmediatePropagation(); tell({ type: 'zenith-close' }); }; showModal('clear'); }, 900); return; }
  setTimeout(() => {
    $('clearStars').innerHTML = '★'.repeat(stars) + '<i>' + '★'.repeat(3 - stars) + '</i>';
    $('clearInfo').textContent = `${n}人でクリア（★3は${par}人）`;
    $('clear').querySelector('[data-act=next]').style.display = levelIndex < LEVELS.length - 1 ? '' : 'none';
    showModal('clear');
  }, 900);
}

// ───────── 入力 ─────────
const keys = new Set();
let stick = { id: null, ox: 0, oy: 0, x: 0, y: 0 };
let jumpBuf = 0, actPress = false;
addEventListener('keydown', e => {
  if (e.repeat) return;
  keys.add(e.code);
  if (phase === 'play' || phase === 'dead') {
    if (e.code === 'Space' || e.code === 'KeyK') { jumpBuf = 6; e.preventDefault(); }
    if (e.code === 'KeyJ' || e.code === 'KeyE') actPress = true;
    if (e.code === 'KeyR') commitLoop();
    if (e.code === 'Backspace') redoLoop();
  }
  if (e.code === 'Escape' && $('hud').classList.contains('show')) togglePause();
});
addEventListener('keyup', e => keys.delete(e.code));

const zone = $('stickZone');
zone.addEventListener('pointerdown', e => {
  if (stick.id !== null) return;
  stick = { id: e.pointerId, ox: e.clientX, oy: e.clientY, x: 0, y: 0 };
  zone.setPointerCapture(e.pointerId);
  const s = $('stick'); s.style.display = 'block'; s.style.left = e.clientX + 'px'; s.style.top = e.clientY + 'px';
  $('knob').style.transform = '';
});
zone.addEventListener('pointermove', e => {
  if (e.pointerId !== stick.id) return;
  let dx = e.clientX - stick.ox, dy = e.clientY - stick.oy;
  const d = Math.hypot(dx, dy), R = 50;
  if (d > R) { dx *= R / d; dy *= R / d; }
  stick.x = dx / R; stick.y = dy / R;
  $('knob').style.transform = `translate(${dx}px,${dy}px)`;
});
const endStick = e => {
  if (e.pointerId !== stick.id) return;
  stick = { id: null, x: 0, y: 0 };
  $('stick').style.display = 'none';
};
zone.addEventListener('pointerup', endStick);
zone.addEventListener('pointercancel', endStick);

function padBtn(el, fn) {
  el.addEventListener('pointerdown', e => { e.preventDefault(); el.classList.add('on'); fn(); });
  const off = () => el.classList.remove('on');
  el.addEventListener('pointerup', off); el.addEventListener('pointercancel', off); el.addEventListener('pointerleave', off);
}
padBtn($('btnJump'), () => { jumpBuf = 6; });
padBtn($('btnAct'), () => { actPress = true; });
$('btnCommit').addEventListener('click', () => { commitLoop(); });
$('btnPause').addEventListener('click', togglePause);

function readInput() {
  let mx = 0, mz = 0;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) mx -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) mx += 1;
  if (keys.has('KeyW') || keys.has('ArrowUp')) mz -= 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) mz += 1;
  if (stick.id !== null) {
    const m = Math.hypot(stick.x, stick.y);
    if (m > 0.18) { const k = Math.min(1, (m - 0.18) / 0.62) / m; mx += stick.x * k; mz += stick.y * k; }
  }
  const m = Math.hypot(mx, mz);
  if (m > 1) { mx /= m; mz /= m; }
  const inp = quantize({ mx, mz, jump: jumpBuf > 0, act: actPress });
  actPress = false;
  if (jumpBuf > 0) jumpBuf--;
  return inp;
}

// ───────── 画面 ─────────
function showScreen(id) {
  bgm.setIntense(id === 'hud');
  for (const s of document.querySelectorAll('.screen')) s.classList.toggle('show', s.id === id);
  if (id !== 'hud') { phase = 'idle'; }
  if (id === 'select') renderSelect();
}
function showModal(id) { closeModals(); $(id).classList.add('show'); }
function closeModals() { for (const m of document.querySelectorAll('.modal')) m.classList.remove('show'); }
let pausedPhase = null;
function togglePause() {
  if ($('pause').classList.contains('show')) { closeModals(); if (pausedPhase) phase = pausedPhase; pausedPhase = null; return; }
  if (phase === 'play' || phase === 'dead' || phase === 'rewind' || phase === 'count') { pausedPhase = phase; phase = 'paused'; showModal('pause'); }
}

function unlockedIndex() {
  let i = 0;
  while (i < LEVELS.length && save.stars[LEVELS[i].id]) i++;
  return i;
}
function renderSelect() {
  const box = $('chapters');
  const un = unlockedIndex();
  let total = 0;
  let html = '';
  CHAPTERS.forEach((name, ci) => {
    html += `<div class="chapter"><h3>${name}</h3><div class="grid">`;
    for (let k = 0; k < 6; k++) {
      const i = ci * 6 + k, lv = LEVELS[i];
      const s = save.stars[lv.id] || 0; total += s;
      html += `<button class="lv ${i > un ? 'locked' : ''}" data-i="${i}"><span class="no">${lv.id}</span><span class="nm">${lv.name}</span><span class="st">${'★'.repeat(s)}<i>${'★'.repeat(3 - s)}</i></span></button>`;
    }
    html += '</div></div>';
  });
  box.innerHTML = html;
  $('starTotal').textContent = `★ ${total} / ${LEVELS.length * 3}`;
  for (const b of box.querySelectorAll('.lv')) b.addEventListener('click', () => { sfx.click(); startLevel(+b.dataset.i); });
}

$('btnStart').addEventListener('click', () => { sfx.click(); if (REP) return startLevel(Math.floor(Math.random() * 6) + (REP_D >= 7 ? 6 : 0)); showScreen('select'); });
if (REP) { document.querySelector('#title .tag').textContent = '国立研究所の時間ループ実験。10秒の自分を重ねて、出口までたどり着け（★の数が評価）'; $('btnStart').textContent = '実験を始める'; document.querySelectorAll('[data-act=select]').forEach(b => { if (!b.closest('#clear')) b.textContent = '実験をやめて報告する'; }); tell({ type: 'zenith-ready' }); }
$('btnHow').addEventListener('click', () => showModal('how'));
const soundLabel = () => { $('btnSound').textContent = '音：' + (save.sound ? 'オン' : 'オフ'); };
soundLabel();
$('btnSound').addEventListener('click', () => { save.sound = !save.sound; persist(); soundLabel(); sfx.click(); });
const bgmLabel = () => { for (const b of document.querySelectorAll('.btnBgm')) b.textContent = 'BGM：' + (save.bgm ? 'オン' : 'オフ'); };
bgmLabel();
for (const b of document.querySelectorAll('.btnBgm')) b.addEventListener('click', () => { save.bgm = !save.bgm; persist(); bgmLabel(); startAudio(); bgm.setOn(save.bgm); });
for (const b of document.querySelectorAll('[data-go]')) b.addEventListener('click', () => showScreen(b.dataset.go));
for (const b of document.querySelectorAll('[data-act]')) b.addEventListener('click', () => {
  sfx.click();
  const a = b.dataset.act;
  if (a === 'resume') togglePause();
  else if (a === 'redo') redoLoop();
  else if (a === 'undo') undoGhost();
  else if (a === 'reset') resetAll();
  else if (a === 'how') showModal('how');
  else if (a === 'close') { closeModals(); if (pausedPhase) { phase = pausedPhase; pausedPhase = null; } }
  else if (a === 'select' && REP) { repSend(20, `${LEVELS[levelIndex].name}をあきらめた`); tell({ type: 'zenith-close' }); }
  else if (a === 'select') { closeModals(); pausedPhase = null; showScreen('select'); }
  else if (a === 'next') { closeModals(); startLevel(levelIndex + 1); }
  else if (a === 'retry') { closeModals(); recs = []; newLoop(); }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && (phase === 'play' || phase === 'dead' || phase === 'count')) togglePause();
});
addEventListener('resize', fitCamera);

// ───────── ループ ─────────
let acc = 0, last = performance.now();
function stepGame() {
  const inp = readInput();
  if (phase === 'play') record(rec, world.tick, inp);
  world.step(phase === 'play' ? inp : { mx: 0, mz: 0, jump: false, act: false });
  for (const e of world.events) {
    if (e.type === 'jump' && e.b === world.cur) { sfx.jump(); jumpBuf = 0; }
    if (e.type === 'death') {
      burst(e.b);
      sfx.death();
      if (e.b === world.cur && phase === 'play') { phase = 'dead'; phaseT = 0; banner('アウト！', '#ff5a5a', 800); }
    }
    if (e.type === 'lever') sfx.lever();
  }
  if (world.cleared && (phase === 'play' || phase === 'dead')) { onClear(); return; }
  if (phase === 'dead') { phaseT += DT; if (phaseT > 0.9) commitLoop(); }
  else if (world.tick >= LOOP_TICKS) commitLoop();
}

function burst(b) {
  const color = b.ghost ? 0x7a5cff : 0x39ff88;
  for (let i = 0; i < 14; i++) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshBasicMaterial({ color, transparent: true }));
    m.position.set(b.x, b.y + 0.5, b.z);
    levelGroup.add(m);
    const a = Math.random() * Math.PI * 2, s = 2 + Math.random() * 3;
    particles.push({ m, vx: Math.cos(a) * s, vz: Math.sin(a) * s, vy: 3 + Math.random() * 3, life: 0.8 });
  }
}

function draw(dt, time) {
  if (!world) return;
  const t = world.tick;
  // 体
  for (const v of view.bodies) {
    const b = v.b;
    v.g.visible = b.alive;
    if (!b.alive) continue;
    v.g.position.set(b.x, b.y, b.z);
    v.g.rotation.y = -b.face;
    const bob = b.moving && b.onGround ? Math.abs(Math.sin(time * 14)) * 0.05 : 0;
    v.g.children[0].position.y = 0.45 + bob;
  }
  // 扉
  world.doors.forEach((d, i) => {
    d.vis += ((d.open ? 1 : 0) - d.vis) * Math.min(1, dt * 14);
    const m = view.doors[i];
    m.scale.y = Math.max(0.02, 1 - d.vis);
    m.position.y = 0.55 * m.scale.y;
    if (d.kind === 'timed' && d.open) {
      const left = L.tc - t * DT;
      m.material.emissiveIntensity = left < 1 && left > 0 ? 0.3 + 0.5 * (Math.sin(time * 30) * 0.5 + 0.5) : 0.25;
    }
  });
  // スイッチ
  for (const p of view.plates) {
    const on = world.bodies.some(b => b.alive && b.onGround && !b.on && Math.round(b.x) === p.x && Math.round(b.z) === p.z && b.y < 0.05);
    p.m.position.y = on ? 0.015 : 0.04;
    p.m.material.emissiveIntensity = on ? 0.9 : 0.2;
  }
  for (const a of view.levers) a.rotation.z = world.leverOn ? -0.7 : 0.7;
  // 崩れる床
  for (const [key, m] of view.crumble) {
    const tt = world.crumble.get(key);
    if (tt === undefined) { m.position.y = -0.15; m.position.x = +key.split(',')[0]; continue; }
    const age = t - tt;
    const bx = +key.split(',')[0];
    if (age < CRUMBLE_TICKS) { m.position.x = bx + Math.sin(time * 60) * 0.03; m.position.y = -0.15; }
    else { m.position.x = bx; m.position.y = -0.15 - (age - CRUMBLE_TICKS) * DT * 6; m.visible = m.position.y > -6; }
  }
  // ロボ
  world.robots.forEach((r, i) => {
    const v = view.robots[i];
    v.g.position.set(r.x, 0, r.z);
    v.g.rotation.y = -r.face;
    const stun = r.stun > 0;
    v.body.material.color.setHex(stun ? 0x6a6a7a : 0xc8c8d8);
    v.g.rotation.z = stun ? Math.sin(time * 40) * 0.05 : 0;
    v.ant.visible = !stun || Math.sin(time * 20) > 0;
  });
  world.blades.forEach((bl, i) => {
    const v = view.blades[i];
    v.rot.rotation.y = -bl.a;
    v.arm.material.emissive.setHex(bl.stun > 0 ? 0x000000 : 0x440000);
  });
  if (view.goal) view.goal.rotation.z = time * 2;
  // 破片
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt; p.vy -= 12 * dt;
    p.m.position.x += p.vx * dt; p.m.position.y += p.vy * dt; p.m.position.z += p.vz * dt;
    p.m.material.opacity = Math.max(0, p.life / 0.8);
    if (p.life <= 0) { levelGroup.remove(p.m); p.m.geometry.dispose(); particles.splice(i, 1); }
  }
  // カメラ
  if (camState.follow && world.cur) {
    const b = world.cur.alive ? world.cur : world.bodies.find(x => x.alive) || world.cur;
    camState.bx += (b.x - camState.bx) * Math.min(1, dt * 4);
    camState.bz += (b.z - camState.bz) * Math.min(1, dt * 4);
    const vh = Math.tan(camera.fov * Math.PI / 360) * camState.dist;
    const hx = Math.max(0, (L.w - 1) / 2 - vh * camera.aspect + 1), hz = Math.max(0, (L.h - 1) / 2 - vh * 0.5 + 1);
    const x = Math.max(camState.cx - hx, Math.min(camState.cx + hx, camState.bx));
    const z = Math.max(camState.cz - hz, Math.min(camState.cz + hz, camState.bz));
    placeCam(x, z, camState.dist);
  }
  // 表示
  const left = Math.max(0, (LOOP_TICKS - t) * DT);
  $('timerBar').style.transform = `scaleX(${left / 10})`;
  $('timerBar').classList.toggle('low', left < 2);
  $('timerText').textContent = left.toFixed(1);
}

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (phase === 'play' || phase === 'dead') {
    acc += dt;
    let n = 0;
    while (acc >= DT && n++ < 6 && (phase === 'play' || phase === 'dead')) { stepGame(); acc -= DT; }
    if (n >= 6) acc = 0;
  } else if (phase === 'rewind') {
    phaseT += dt;
    if (phaseT > 0.65) newLoop();
  } else if (phase === 'count') {
    runCount(dt);
  }
  if (L) draw(dt, now / 1000);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

// タイトル背景用に1-1を表示
L = parseLevel(LEVELS[0]);
buildLevel();
world = new World(L, []);
for (const b of view.bodies) levelGroup.remove(b.g);
requestAnimationFrame(frame);

if (!REP && 'serviceWorker' in navigator) {
  addEventListener('load', () => navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {}));
}
