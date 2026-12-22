import * as THREE from 'three';
import { Cycling } from './cycling.js';
import { resetRide, launch, ride } from './riding.js';
import { groundY, groundNormal } from './terrain.js';
import { makeMountains } from './effects.js';
import { GameAudio } from './audio.js';
import { onProgress } from './real/assets.js';
import { Pipeline } from './real/post.js';
import { SnowWorld, SNOW_WEATHER } from './real/snowworld.js';

// ---------- 渲染 ----------
const app = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMappingExposure = 1.15;
app.appendChild(renderer.domElement);

const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 3000);
camera.position.set(0, 8, 14);
const audio = new GameAudio();
let snow = null, snowPipe = null;

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  snowPipe?.resize(window.innerWidth, window.innerHeight);
});

// ---------- UI 引用 ----------
const $ = (id) => document.getElementById(id);
const ui = {
  menu: $('menu'), gameover: $('gameover'), hud: $('hud'), loading: $('loading'),
  dist: $('hudDist'), score: $('hudScore'), speed: $('hudSpeed'), arc: $('speedArc'),
  toast: $('toast'), goDist: $('goDist'), goScore: $('goScore'), goMax: $('goMax'),
  goTitle: $('goTitle'), newBest: $('newBest'), mute: $('muteBtn'), weather: $('weatherBtn'),
};

// ---------- 游戏状态 ----------
const G = {
  state: 'menu',        // menu | playing | crashed
  mode: 'ski', player: null, pos: new THREE.Vector3(), heading: 0, speed: 0, vy: 0,
  grounded: true, airTime: 0, score: 0, maxKmh: 0, crashT: 0, time: 0, steerCur: 0, edge: 0, tuck: 0,
};
const SUB = { ski: '自由滑降　/　无尽雪道', board: '自由滑降　/　无尽雪道', skate: '山路速降　/　实时天气', bike: '夏日山谷　/　自由骑行' };
let selected = 'ski', cycling, road = null, roadPipe = null, roadJob = null, endTimer, viewMode = 0;
const isSnow = (m) => m === 'ski' || m === 'board';
const ready = (m) => (m === 'bike' ? true : m === 'skate' ? !!road : !!snow);

function loadRoad() {
  return roadJob ??= import('./real/roadworld.js').then(async ({ RoadWorld }) => {
    const w = await new RoadWorld(renderer, camera, audio).load();
    roadPipe = new Pipeline(renderer, w.scene, camera, w.sky.air);
    applyQuality(roadPipe);
    w.pipeline = roadPipe;
    await roadPipe.warm();
    road = w;
    if (selected === 'skate') selectRider('skate');
    status();
  }).catch((err) => { console.error(err); roadJob = null; ui.loading.textContent = '公路场景加载失败，点击滑板重试'; });
}

function status() {
  if (!ready(selected)) return;
  ui.loading.textContent = selected === 'skate' ? '选择装备出发　/　T 切换天气' : '选择装备出发　/　过旗门 +100　雪晶 +10';
}

function selectRider(mode) {
  selected = mode;
  if (mode === 'bike' && !cycling) cycling = new Cycling(makeMountains(new THREE.Scene()));
  if (mode === 'skate' && !road) { loadRoad(); ui.loading.textContent = '公路场景加载中…'; }
  $('menu').classList.toggle('bike', mode === 'bike');
  $('menu').classList.toggle('skate', mode === 'skate');
  $('subtitle').textContent = SUB[mode];
  for (const id of ['ski', 'board', 'skate', 'bike']) $('pick' + id[0].toUpperCase() + id.slice(1)).classList.toggle('selected', id === mode);
  if (snow) for (const [id, r] of Object.entries(snow.riders)) r.root.visible = id === (isSnow(mode) ? mode : 'ski');
  G.player = mode === 'bike' ? cycling.rider : mode === 'skate' ? road?.rider : snow?.riders[mode];
  ui.weather.hidden = mode === 'bike';
  weatherLabel();
  status();
}

function weatherLabel() {
  const w = selected === 'skate' ? road : isSnow(selected) ? snow : null;
  if (w) ui.weather.textContent = '天气 ' + w.label;
}
function nextWeather() {
  if (selected === 'skate' && road) { road.nextWeather(); toast(road.label, '#ffffff'); }
  else if (isSnow(selected) && snow) {
    snow.setWeather(SNOW_WEATHER[(SNOW_WEATHER.indexOf(snow.weather) + 1) % SNOW_WEATHER.length]);
    snow.film(snowPipe);
    toast(snow.label, '#ffffff');
  }
  weatherLabel();
}
ui.weather.addEventListener('click', nextWeather);

const keys = {};
window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  if (e.code === 'Space' && G.state === 'playing') G.jumpBuffer = 0.15;
  if (e.code === 'Escape' && G.state !== 'menu') returnToMenu();
  if (e.code === 'KeyT') nextWeather();
  if (G.state === 'playing' && G.mode === 'bike') {
    if (['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.code)) $('bikeNotice').textContent = '';
    if (e.code === 'KeyC') {
      const message = cycling.cruise(G);
      $('bikePlace').textContent = message;
      $('bikeNotice').textContent = message;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => $('bikeNotice').textContent = '', 1700);
    }
    if (e.code === 'KeyV') cycling.firstPerson = !cycling.firstPerson;
    if (e.code === 'KeyH') document.body.classList.toggle('quiet');
  } else if (G.state === 'playing') {
    if (e.code === 'KeyV') { viewMode = (viewMode + 1) % 3; cut(); }
    if (e.code === 'KeyH') document.body.classList.toggle('quiet');
  }
  keys[e.code] = true;
  if (['Space', 'ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp'].includes(e.code)) e.preventDefault();
  if (e.code === 'KeyR' && (G.state === 'crashed' || G.state === 'playing')) startGame(G.mode);
  if (e.code === 'KeyM') toggleMute();
});
window.addEventListener('keyup', (e) => (keys[e.code] = false));
window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; });

function toggleMute() {
  audio.setMuted(!audio.muted);
  ui.mute.textContent = audio.muted ? '音效 关' : '音效 开';
}
ui.mute.addEventListener('click', toggleMute);

let toastTimer = 0;
function toast(text, color = '#ffe066') {
  ui.toast.textContent = text;
  ui.toast.style.color = color;
  ui.toast.classList.add('pop');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ui.toast.classList.remove('pop'), 900);
}

/** A camera cut must not smear across the previous view. */
function cut() {
  if (snowPipe) snowPipe.shutter.cut = true;
  if (roadPipe) roadPipe.shutter.cut = true;
}

// ---------- 开始 / 结束 ----------
function startGame(mode) {
  if (!ready(mode)) { selectRider(mode); return; }
  G.mode = mode;
  G.state = 'playing';
  previewYaw = 0;
  clearTimeout(endTimer);
  clearTimeout(toastTimer);
  ui.toast.classList.remove('pop');
  G.score = G.maxKmh = G.crashT = 0;
  camYaw = camRoll = 0;
  selectRider(mode);
  $('bikeHud').hidden = mode !== 'bike';
  $('bikeNotice').textContent = '';
  document.body.classList.remove('quiet');
  ui.menu.classList.add('hidden');
  ui.gameover.classList.add('hidden');
  audio.resume();
  if (mode === 'bike') {
    cycling.start(G);
    camera.fov = 58;
    ui.hud.classList.remove('on');
    return;
  }
  ui.hud.classList.add('on');
  ui.newBest.style.display = 'none';
  $('keysHint').textContent = mode === 'skate' ? 'W 蹬地　A D 压弯　S 横滑刹车　Shift 低蹲　空格 跳跃　T 天气　V 视角' : 'A D 压弯　S 刹车　Shift 低蹲　空格 跳跃　T 天气　V 视角';
  hintT = 9;
  if (mode === 'skate') { road.start(G); cut(); return; }
  resetRide(G);
  G.player.reset();
  snow.reset();
  snow.course.populate(40, -60, 0, true);
  for (let z = -60; z > -660; z -= 90) snow.course.populate(z, z - 90, difficulty(-z));
  G.lift = 0;
  cut();
}

const difficulty = (dist) => Math.min(1, dist / 2600);

function endGame() {
  G.state = 'crashed';
  G.crashT = 0;
  audio.crash();
  audio.updateLoops(0, 0);
  const skate = G.mode === 'skate', dist = Math.floor(skate ? G.distance : -G.pos.z);
  const finalScore = Math.floor(G.score) + Math.floor(dist / 10);
  ui.goTitle.textContent = '摔倒了！';
  ui.goDist.textContent = `${dist} m`;
  ui.goScore.textContent = finalScore;
  ui.goMax.textContent = `${Math.round(G.maxKmh)} km/h`;
  const bestKey = skate ? 'skateBest' : 'skiBest';
  const best = Number(localStorage.getItem(bestKey) || 0);
  if (finalScore > best) {
    localStorage.setItem(bestKey, String(finalScore));
    ui.newBest.style.display = 'block';
  }
  endTimer = setTimeout(() => ui.gameover.classList.remove('hidden'), 1900);
}

for (const [id, mode] of [['pickSki', 'ski'], ['pickBoard', 'board'], ['pickSkate', 'skate'], ['pickBike', 'bike']]) {
  for (const event of ['pointerenter', 'focus']) $(id).addEventListener(event, () => {
    if (G.state === 'menu' && selected !== mode) { selectRider(mode); cut(); }
  });
  $(id).addEventListener('click', () => startGame(mode));
}
$('btnRetry').addEventListener('click', () => startGame(G.mode));
$('btnMenu').addEventListener('click', returnToMenu);
$('bikeExit').addEventListener('click', returnToMenu);
function returnToMenu() {
  clearTimeout(endTimer);
  clearTimeout(toastTimer);
  audio.updateLoops(0, 0);
  audio.quietRoad?.();
  $('bikeHud').hidden = true;
  document.body.classList.remove('quiet');
  ui.gameover.classList.add('hidden');
  ui.hud.classList.remove('on');
  ui.menu.classList.remove('hidden');
  G.state = 'menu';
  cut();
  if (G.mode === 'bike') { cycling.dragging = false; return; }
  if (G.mode === 'skate') { road.idle(); return; }
  G.player.reset();
  snow.reset();
}

// ---------- 滑雪：物理、碰撞、喷雪 ----------
const _dir = new THREE.Vector3(), _side = new THREE.Vector3(), _n = new THREE.Vector3(), _tmp = new THREE.Vector3(), _v = new THREE.Vector3();
const headingDir = (out) => out.set(-Math.sin(G.heading), 0, -Math.cos(G.heading));

function controls() {
  const on = (...k) => k.some((c) => keys[c]);
  return {
    steer: Number(on('ArrowLeft', 'KeyA')) - Number(on('ArrowRight', 'KeyD')),
    brake: on('ArrowDown', 'KeyS'), tuck: on('ShiftLeft', 'ShiftRight'), push: on('ArrowUp', 'KeyW'),
  };
}

function updatePlaying(dt, input) {
  const before = G.pos.z;
  if (ride(G, input, dt)) { G.pos.y += G.lift; audio.whoosh(); }
  const speed01 = Math.min(1, G.speed / 38);
  const { course, spray } = snow;
  headingDir(_dir);
  _side.set(-_dir.z, 0, _dir.x);
  const gy = groundY(G.pos.x, G.pos.z);
  if (G.impact) {
    G.player.land(G.impact);
    audio.touchdown(G.impact);
    _tmp.copy(G.pos);
    spray.emit(_tmp, _v.set(_dir.x * G.speed * 0.35, 1.6, _dir.z * G.speed * 0.35), Math.round(60 + G.impact * 60), { spread: 2.8, size: 0.26, life: 1.3, alpha: 0.5, jitter: 0.6 });
    spray.emit(_tmp, _v.set(_dir.x * G.speed * 0.5, 2.6, _dir.z * G.speed * 0.5), 60, { spread: 3.2, size: 0.009, life: 0.9, alpha: 0.9, kind: 1, jitter: 0.5 });
    if (G.airTime > 0.6) {
      const bonus = Math.round(G.airTime * 120);
      G.score += bonus;
      toast(`滞空 ${G.airTime.toFixed(1)}s  +${bonus}`, '#aef3ff');
      audio.ding();
    }
  }

  const heightAbove = G.pos.y - gy;
  for (let i = course.items.length - 1; i >= 0; i--) {
    const it = course.items[i];
    if (it.z > G.pos.z + 6 || it.z < G.pos.z - 30) continue;
    const dx = it.x - G.pos.x, dz = it.z - G.pos.z, d2 = dx * dx + dz * dz;
    if (it.kind === 'gate') {
      if (!it.passed && G.pos.z < it.z) {
        it.passed = true;
        if (Math.abs(G.pos.x - it.x) < it.r) { G.score += 100; toast('穿过旗门 +100'); audio.gateChime(); }
        else toast('错过旗门', '#9db8dc');
      }
    } else if (it.kind === 'flake') {
      if (d2 < it.r * it.r && heightAbove < 3) {
        G.score += 10;
        audio.ding();
        course.take(i);
      }
    } else if (it.kind === 'ramp') {
      if (G.grounded && before > it.z && G.pos.z <= it.z && Math.abs(dx) < 2.6) {
        launch(G, true);
        G.pos.y += 0.86;
        audio.whoosh();
      }
    } else if (it.kind === 'crash') {
      const rr = it.r + 0.4;
      if (d2 < rr * rr && heightAbove < it.h) { endGame(); return; }
    }
  }
  G.lift = G.grounded ? course.lift0(G.pos.x, G.pos.z) : 0;

  // ---- 板刃扬起的雪 ----
  if (G.grounded && G.speed > 1) {
    const carve = Math.abs(G.edge), skid = Math.abs(G.slip) + G.brake;
    const load = Math.min(1.6, carve * 0.85 + skid);
    G.sprayCount += (60 + speed01 * 1500) * load * load * dt;
    const count = Math.floor(G.sprayCount);
    G.sprayCount -= count;
    const out = -Math.sign(Math.abs(G.edge) > 0.12 ? G.edge : (G.player.side || 1));     // 雪向弯外飞
    const twin = G.mode === 'ski' ? 0.2 : 0;
    if (count) {
      const throw_ = (1.6 + speed01 * 6.5) * (0.6 + 0.7 * load);
      const forward = G.speed * (0.30 + 0.35 * G.brake);
      const at = _tmp.copy(G.pos).addScaledVector(_dir, -0.25 - 0.4 * Math.random()).addScaledVector(_side, out * (0.12 + twin));
      at.y = groundY(at.x, at.z) + 0.03;
      const vel = _v.copy(_side).multiplyScalar(out * throw_).addScaledVector(_dir, forward);
      vel.y = 0.7 + speed01 * 2.4 * load;
      spray.emit(at, vel, count, { spread: 0.8 + speed01 * 1.4, size: 0.13 + speed01 * 0.16, life: 0.8 + speed01 * 0.6, alpha: 0.5, jitter: 0.3 });
      spray.emit(at, vel.multiplyScalar(1.15), Math.ceil(count * 1.1), { spread: 1.3 + speed01, size: 0.007, life: 0.8, alpha: 0.9, kind: 1, jitter: 0.3 });
    }
    if (speed01 > 0.25 && Math.random() < dt * 46 * speed01) {   // 高速直滑时板尾拖出的雪雾
      _tmp.copy(G.pos).addScaledVector(_dir, -0.8).addScaledVector(_side, (Math.random() - 0.5) * 0.5); _tmp.y = groundY(_tmp.x, _tmp.z) + 0.03;
      spray.emit(_tmp, _v.copy(_dir).multiplyScalar(G.speed * 0.45).setY(0.35), 1, { spread: 0.6, size: 0.12, life: 0.9, alpha: 0.20, jitter: 0.2 });
    }
    const yaw = G.heading + G.slip + G.brake * 1.1 * (G.player.side || 1), hx = -Math.sin(yaw), hz = -Math.cos(yaw), ways = G.mode === 'ski' ? [-1, 1] : [0];
    for (const [i, s] of ways.entries()) {
      const inside = Math.sign(G.edge) === s;
      const strength = Math.min(1, 0.34 + carve * 0.6 + G.brake * 0.3) * (inside && carve > 0.3 ? 0.62 : 1);
      snow.tracks.drag(i, G.pos.x + _side.x * s * 0.165 - (G.mode === 'board' ? _side.x * G.edge * 0.10 : 0), G.pos.z + _side.z * s * 0.165, hx, hz,
        G.mode === 'ski' ? 0.034 - carve * 0.010 : 0.13 - carve * 0.10, strength, skid);
    }
  } else { snow.tracks.lift(0); snow.tracks.lift(1); }

  const fresh = snow.terrain.update(G.pos.z);
  if (fresh) course.populate(fresh.zTop, fresh.zBottom, difficulty(-G.pos.z));
  G.maxKmh = Math.max(G.maxKmh, G.speed * 3.6);
}

function hud(kmh, dist, top) {
  ui.dist.textContent = Math.floor(dist);
  ui.score.textContent = Math.floor(G.score) + Math.floor(dist / 10);
  ui.speed.textContent = Math.round(kmh);
  const frac = Math.min(1, kmh / top);
  ui.arc.style.strokeDashoffset = String(326.7 * (1 - frac));
  ui.arc.style.stroke = frac > 0.8 ? '#ff8a5c' : '#ffffff';
}

function updateRider(dt, { brake, tuck }) {
  const steer = G.grounded ? G.edge : G.steerCur, speed01 = Math.min(1, G.speed / 38), pl = G.player;
  G.liftY = damp(G.liftY ?? 0, G.lift, 30, dt);
  pl.root.position.copy(G.pos);
  pl.root.position.y += G.grounded ? G.liftY : 0;
  pl.root.rotation.y = G.heading;
  pl.update({ steer, brake, tuck, air: !G.grounded, speed01, normal: groundNormal(G.pos.x, G.pos.z, _n), slip: G.slip, landing: G.landing, heading: G.heading, dt });
  hud(G.speed * 3.6, -G.pos.z, 165);
  audio.updateLoops(speed01, G.grounded ? Math.min(1, Math.abs(steer) * 0.75 + G.brake * 0.85 + Math.abs(G.slip)) : 0, G.grounded);
}

// ---------- 摄像机 ----------
const camTarget = new THREE.Vector3();
let camRoll = 0, camYaw = 0, camLag = 0, hintT = 0;
const damp = THREE.MathUtils.damp, SHELF = 24;
let previewYaw = 0, dragStart = null;
const turntable = $('turntable');
turntable.addEventListener('pointerdown', (e) => { turntable.setPointerCapture(e.pointerId); dragStart = { x: e.clientX, yaw: previewYaw }; });
turntable.addEventListener('pointermove', (e) => { if (dragStart) previewYaw = dragStart.yaw + (e.clientX - dragStart.x) * 0.012; });
turntable.addEventListener('lostpointercapture', () => { dragStart = null; });
turntable.addEventListener('dblclick', () => { previewYaw = 0; });
const view = renderer.domElement;
view.addEventListener('pointerdown', (e) => {
  if (G.state !== 'playing' || G.mode !== 'bike') return;
  view.setPointerCapture(e.pointerId);
  cycling.dragging = true;
});
view.addEventListener('pointermove', (e) => {
  if (!cycling?.dragging) return;
  cycling.orbit = THREE.MathUtils.clamp(cycling.orbit - e.movementX * .008, -Math.PI, Math.PI);
  cycling.orbitHeight = THREE.MathUtils.clamp(cycling.orbitHeight + e.movementY * .011, -1.15, 3.8);
});
view.addEventListener('lostpointercapture', () => { if (cycling) cycling.dragging = false; });
view.addEventListener('dblclick', () => { if (cycling) cycling.orbit = cycling.orbitHeight = 0; });

/** Shared menu framing: figure right of centre, long lens. */
function menuCamera(x, y, z) {
  const narrow = camera.aspect < 1.12, offset = narrow ? 0 : -0.50 * camera.aspect;
  camera.fov = narrow ? 47 : 30;
  const dist = narrow ? 3.85 : Math.max(4.7, 6.6 / camera.aspect);
  camera.position.set(x + offset, y + 0.98, z + dist);
  camera.lookAt(x + offset, y + (narrow ? 0.35 : 0.86), z);
}

function preview(dt) {
  const player = G.player, angle = 2.49 + previewYaw + 0.15 * Math.sin(G.time * 0.42);
  player.root.position.set(0, groundY(0, SHELF), SHELF);
  player.root.rotation.y = selected === 'ski' ? angle : angle + 0.97;
  player.update({ dt, heading: player.root.rotation.y, normal: groundNormal(0, SHELF, _n), speed01: 0.16, steer: 0.10 + Math.sin(G.time * 0.85) * 0.05, brake: 0, tuck: false, air: false, slip: 0 });
}

function snowCamera(dt) {
  if (G.state === 'menu') { menuCamera(0, groundY(0, SHELF), SHELF); G.player.human.headVisible(true); return; }
  // Smooth only the relative boom: damping world position would leave the
  // rider farther behind the reticle as downhill speed increases.
  const v = Math.min(1, G.speed / 38), crash = G.state === 'crashed', first = viewMode === 2 && !crash, low = viewMode === 1;
  camYaw = damp(camYaw, G.heading * 0.88, 5.2, dt);
  camLag = damp(camLag, G.edge, 3.4, dt);
  G.player.human.headVisible(!first);
  G.player.eyes = first;                // hands ride a little higher so the lens sees them
  const shake = G.grounded && !crash ? v * v : 0, t = G.time;
  if (first) {
    G.player.root.updateMatrixWorld(true);
    const H = G.player.human, eye = _tmp.copy(H.eye).applyQuaternion(H.D.Head).add(H.P.Head);
    H.group.localToWorld(eye);
    camera.position.copy(eye);
    _dir.set(-Math.sin(G.heading + G.edge * 0.16), -0.60, -Math.cos(G.heading + G.edge * 0.16));
    camera.lookAt(camTarget.copy(eye).add(_dir));
    camera.rotateZ(G.edge * (0.10 + 0.22 * v));
    camera.fov = damp(camera.fov, 80 + v * 10, 6, dt);
    return;
  }
  const back = crash ? 3.9 + Math.min(1, G.crashT) * 2.2 : (low ? 2.7 : 3.55) + 0.55 * v - 0.2 * G.tuck;
  const yaw = camYaw - camLag * 0.10;
  _dir.set(-Math.sin(yaw), 0, -Math.cos(yaw));
  _side.set(-_dir.z, 0, _dir.x);
  camera.position.copy(G.pos).addScaledVector(_dir, -back).addScaledVector(_side, camLag * 0.35 + shake * 0.010 * Math.sin(t * 29));
  const floor = groundY(camera.position.x, camera.position.z), height = G.pos.y - groundY(G.pos.x, G.pos.z);
  camera.position.y = Math.max(floor + (low ? 0.42 : 0.85), G.pos.y + (low ? 1.25 : 1.92) + v * 0.22 - height * 0.36 - 0.2 * G.tuck);
  camTarget.copy(G.pos).addScaledVector(_dir, 1.9).addScaledVector(_side, -camLag * 0.42);
  camTarget.y += (low ? 0.82 : 0.86) - 0.24 * height - 0.2 * G.tuck;
  camera.position.y += shake * 0.010 * (Math.sin(t * 51) + 0.6 * Math.sin(t * 23));
  camera.lookAt(camTarget);
  camera.rotateX(shake * 0.0016 * Math.sin(t * 43));
  camRoll = damp(camRoll, crash ? 0 : G.edge * (0.030 + v * 0.055), 4.5, dt);
  camera.rotateZ(camRoll);
  camera.fov = damp(camera.fov, 52 + v * 13 + G.tuck * 4 + Math.min(1, G.player.absorb * 6) * 2, 5, dt);
}

// ---------- 主循环 ----------
const clock = new THREE.Clock();
let slow = 0, frames = 0, level = 2;
function applyQuality(p) { p.quality(level); }
function adapt(dt) {
  // Step down once if a machine clearly cannot hold 40 fps.
  if (document.hidden || G.time < 6 || selected === 'bike') return;
  frames++; slow += dt > 0.026 ? 1 : 0;
  if (frames < 150) return;
  if (slow > 110 && level > 0) {
    level--;
    for (const p of [snowPipe, roadPipe]) if (p) p.quality(level);
    renderer.setPixelRatio(level === 1 ? 1 : 0.75);
    window.dispatchEvent(new Event('resize'));
  }
  frames = slow = 0;
}
function loop() {
  requestAnimationFrame(loop);
  const raw = clock.getDelta();
  adapt(raw);
  step(Math.min(raw, 0.05));
}

function step(dt) {
  G.time += dt;
  if (hintT > 0) { hintT -= dt; $('keysHint').classList.toggle('faded', hintT <= 0); }
  if (selected === 'bike' && cycling) {
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    cycling.frame(G, camera, dt, keys, audio, previewYaw);
    renderer.autoClear = true;          // the composer turns this off for itself
    renderer.render(cycling.scene, camera);
    return;
  }
  renderer.autoClear = false;
  camera.layers.disable(1);
  if (selected === 'skate' && road) { stepRoad(dt); return; }
  if (!snow) return;

  if (G.state === 'playing') {
    const input = controls(), n = Math.max(1, Math.ceil(dt * 120));
    for (let i = 0; i < n && G.state === 'playing'; i++) updatePlaying(dt / n, input);
    if (G.state === 'playing') updateRider(dt, input);
  }
  if (G.state === 'crashed') {
    G.crashT += dt;
    G.speed = Math.max(0, G.speed - (7 + G.speed * 0.9) * dt);
    headingDir(_dir);
    G.pos.addScaledVector(_dir, G.speed * dt);
    const y = groundY(G.pos.x, G.pos.z);
    G.pos.y = Math.max(y, G.pos.y - 6 * dt);
    G.player.root.position.copy(G.pos);
    G.player.tumble(Math.min(G.crashT, 1.4), dt);
    if (G.crashT < 0.9 && G.speed > 0.6) {
      snow.spray.emit(_tmp.copy(G.pos), _v.copy(_dir).multiplyScalar(G.speed * 0.7).setY(1.8), Math.ceil(dt * 420), { spread: 2.6, size: 0.24, life: 1.2, alpha: 0.5, jitter: 0.7 });
      snow.spray.emit(_tmp, _v, Math.ceil(dt * 260), { spread: 3, size: 0.009, life: 0.9, alpha: 0.9, kind: 1, jitter: 0.6 });
    }
  }
  if (G.state === 'menu') preview(dt);
  snowCamera(dt);
  camera.updateProjectionMatrix();
  if (G.state === 'menu') _tmp.set(0, groundY(0, SHELF), SHELF); else _tmp.copy(G.pos);
  snow.update(dt, _tmp, G.state === 'menu' ? 0.12 : Math.min(0.6, 0.12 + -G.pos.z / 5000));
  snow.film(snowPipe);
  snowPipe.shutter.amount = G.state === 'menu' ? 0 : 1;
  snowPipe.render(dt);
}

function stepRoad(dt) {
  const menu = G.state === 'menu';
  const event = road.frame(G, dt, menu ? null : controls(), { previewYaw, viewMode, menuCamera, state: G.state });
  if (event?.toast) toast(...event.toast);
  if (event?.crash) endGame();
  if (!menu) hud(G.speed * 3.6, G.distance, 100);
  weatherLabel();
  roadPipe.shutter.amount = menu ? 0 : 1;
  roadPipe.render(dt);
}

// ---------- 启动 ----------
onProgress((k) => { if (!ready(selected)) ui.loading.textContent = `实景素材加载中 ${Math.round(k * 100)}%`; });
new SnowWorld(renderer, camera).load()
  .then(async (w) => {
    snowPipe = new Pipeline(renderer, w.scene, camera, w.sky.air);
    applyQuality(snowPipe);
    await snowPipe.warm();
    snow = w;
    document.body.classList.add('ready');
    selectRider(selected);
    // The road is worth having ready by the time somebody looks at the menu.
    setTimeout(loadRoad, 1200);
  })
  .catch((err) => {
    console.error(err);
    ui.loading.textContent = '素材加载失败，请刷新重试';
  });

selectRider('ski');
loop();

window.__game = {
  renderer, camera, G, startGame, step, keys, selectRider, nextWeather,
  get snow() { return snow; }, get road() { return road; }, get cycling() { return cycling; }, get snowPipe() { return snowPipe; }, get roadPipe() { return roadPipe; },
  set view(v) { viewMode = v; },
};
