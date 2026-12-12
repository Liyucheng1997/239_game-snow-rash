import { Cycling } from './cycling.js';
import { resetRide, launch, ride } from './riding.js';
import * as THREE from 'three';
import { Terrain, groundY, groundNormal, SLOPE } from './terrain.js';
import { Player } from './player.js';
import { loadModels, ObstacleManager, Forest } from './obstacles.js';
import { Snowfall, SnowSpray, Trail, makeSky, makeMountains } from './effects.js';
import { GameAudio } from './audio.js';

// ---------- 基础场景 ----------
const app = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xc2d7ef, 0.0045);

const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 3000);
camera.position.set(0, 8, 14);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// 光照：低角度暖阳 + 蓝天/雪地半球光
const SUN_DIR = new THREE.Vector3(0.82, 0.54, 0.25).normalize();
const hemi = new THREE.HemisphereLight(0xb8d8ff, 0xd4e7ff, 1.21);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffedd7, 2.68);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -28; sun.shadow.camera.right = 28;
sun.shadow.camera.top = 28; sun.shadow.camera.bottom = -28;
sun.shadow.camera.near = 1; sun.shadow.camera.far = 260;
sun.shadow.bias = -0.000085;
sun.shadow.normalBias = 0.022;
scene.add(sun, sun.target);
const rim = new THREE.DirectionalLight(0xbadfff,0.82);
rim.position.set(-5,3,-4);
scene.add(rim);

const sky = makeSky(scene, SUN_DIR);
const mountains = makeMountains(scene);
const terrain = new Terrain(scene, SUN_DIR);
const forest = new Forest(scene);
const snowfall = new Snowfall(scene);
const spray = new SnowSpray(scene);
const audio = new GameAudio();

// ---------- UI 引用 ----------
const $ = (id) => document.getElementById(id);
const ui = {
  menu: $('menu'), gameover: $('gameover'), hud: $('hud'), loading: $('loading'),
  dist: $('hudDist'), score: $('hudScore'), speed: $('hudSpeed'), arc: $('speedArc'),
  toast: $('toast'), combo: $('combo'),
  goDist: $('goDist'), goScore: $('goScore'), goMax: $('goMax'),
  goTitle: $('goTitle'), newBest: $('newBest'), mute: $('muteBtn'),
};

// ---------- 游戏状态 ----------
const G = {
  state: 'menu',        // menu | playing | crashed
  mode: 'ski',
  models: null,
  player: null,
  obstacles: null,
  trails: [],
  pos: new THREE.Vector3(0, 0, 0),
  heading: 0,           // 0 = 正下坡(-Z)
  speed: 0,
  vy: 0,
  grounded: true,
  airTime: 0,
  score: 0,
  maxKmh: 0,
  crashT: 0,
  time: 0,
  steerCur: 0,
};

const riders = { ski: new Player(scene,'ski'), board: new Player(scene,'board') };
let selected = 'ski';
let cycling;
let endTimer;
function selectRider(mode) {
  selected = mode;
  const isBike=mode==='bike';
  if(isBike && !cycling) {
    cycling=new Cycling(mountains);
    riders.bike=cycling.rider;
  }
  $('menu').classList.toggle('bike',isBike);
  $('subtitle').textContent=isBike?'夏日山谷　/　自由骑行':'自由滑降　/　无尽雪道';
  for (const [id,rider] of Object.entries(riders)) {
    rider.root.visible = id===mode;
    $('pick'+id[0].toUpperCase()+id.slice(1)).classList.toggle('selected',id===mode);
  }
  G.player = riders[mode];
}
selectRider('ski');

const keys = {};
window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  if (e.code==='Space' && G.state==='playing') G.jumpBuffer=0.15;
  if (e.code==='Escape' && G.state!=='menu') returnToMenu();
  if (G.state==='playing' && G.mode==='bike') {
    if (['KeyW','KeyS','KeyA','KeyD','ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.code)){
      $('bikeNotice').textContent='';
    }
    if (e.code==='KeyC') {
      const message=cycling.cruise(G);
      $('bikePlace').textContent=message;
      $('bikeNotice').textContent=message;
      clearTimeout(toastTimer);
      toastTimer=setTimeout(()=>$('bikeNotice').textContent='',1700);
    }
    if (e.code==='KeyV') cycling.firstPerson=!cycling.firstPerson;
    if (e.code==='KeyH') document.body.classList.toggle('quiet');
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

// ---------- 开始 / 重开 ----------
function startGame(mode) {
  G.mode = mode;
  G.state = 'playing';
  previewYaw=0;
  clearTimeout(endTimer);
  clearTimeout(toastTimer);
  ui.toast.classList.remove('pop');
  resetRide(G);
  G.score = G.maxKmh = G.crashT = 0;
  camYaw = camRoll = 0;
  camera.fov = 58;
  selectRider(mode);
  $('bikeHud').hidden=mode!=='bike';
  $('bikeNotice').textContent='';
  document.body.classList.remove('quiet');
  if(mode==='bike') {
    cycling.start(G);
    ui.menu.classList.add('hidden');
    ui.gameover.classList.add('hidden');
    ui.hud.classList.remove('on');
    audio.resume();
    return;
  }
  G.player.reset();
  terrain.reset();
  forest.reset();
  spray.clear();

  if (G.obstacles) for (const it of G.obstacles.items) it.obj && scene.remove(it.obj);
  G.obstacles = new ObstacleManager(scene, G.models);
  G.obstacles.populate(40,-60,0,true);
  for (let z = -60; z > -660; z -= 90) G.obstacles.populate(z, z - 90, difficulty(-z));

  for (const t of G.trails) {
    scene.remove(t.mesh);
    t.mesh.geometry.dispose();
    t.mesh.material.dispose();
  }
  G.trails = mode === 'ski'
    ? [new Trail(scene, 0.11), new Trail(scene, 0.11)]
    : [new Trail(scene, 0.3)];

  ui.menu.classList.add('hidden');
  ui.gameover.classList.add('hidden');
  ui.hud.classList.add('on');
  ui.newBest.style.display = 'none';
  audio.resume();
}

function difficulty(dist) {
  return Math.min(1, dist / 2600);
}

function endGame() {
  G.state = 'crashed';
  G.crashT = 0;
  audio.crash();
  audio.updateLoops(0, 0);
  const dist = Math.floor(-G.pos.z);
  const finalScore = G.score + Math.floor(dist / 10);
  ui.goDist.textContent = `${dist} m`;
  ui.goScore.textContent = finalScore;
  ui.goMax.textContent = `${Math.round(G.maxKmh)} km/h`;
  const bestKey = 'skiBest';
  const best = Number(localStorage.getItem(bestKey) || 0);
  if (finalScore > best) {
    localStorage.setItem(bestKey, String(finalScore));
    ui.newBest.style.display = 'block';
  }
  endTimer = setTimeout(() => ui.gameover.classList.remove('hidden'), 1100);
}

for (const [id,mode] of [['pickSki','ski'],['pickBoard','board'],['pickBike','bike']]) {
  for (const event of ['pointerenter','focus']) $(id).addEventListener(event,()=>{
    if (G.state==='menu') selectRider(mode);
  });
}
$('pickBike').addEventListener('click',()=> startGame('bike'));
$('pickSki').addEventListener('click', () => G.models && startGame('ski'));
$('pickBoard').addEventListener('click', () => G.models && startGame('board'));
$('btnRetry').addEventListener('click', () => startGame(G.mode));
$('btnMenu').addEventListener('click',returnToMenu);
$('bikeExit').addEventListener('click',returnToMenu);
function returnToMenu() {
  clearTimeout(endTimer);
  clearTimeout(toastTimer);
  audio.updateLoops(0,0);
  $('bikeHud').hidden=true;
  document.body.classList.remove('quiet');
  ui.gameover.classList.add('hidden');
  ui.hud.classList.remove('on');
  ui.menu.classList.remove('hidden');
  G.state = 'menu';
  if(G.mode==='bike'){cycling.dragging=false;return;}
  G.player.reset();
  terrain.reset();
  forest.reset();
  spray.clear();
  for (const it of G.obstacles.items) if (it.obj) scene.remove(it.obj);
  G.obstacles = null;
  for (const t of G.trails) t.mesh.visible=false;
}

// ---------- 物理更新 ----------
const _dir = new THREE.Vector3();
const _side = new THREE.Vector3();
const _n = new THREE.Vector3();
const _tmp = new THREE.Vector3();
const _tmp2 = new THREE.Vector3();
function _tmp2Set(x, y, z) { return _tmp2.set(x, y, z); }

function headingDir(out) {
  return out.set(-Math.sin(G.heading), 0, -Math.cos(G.heading));
}

function controls() {
  const steerIn = (keys['ArrowLeft'] || keys['KeyA'] ? 1 : 0) - (keys['ArrowRight'] || keys['KeyD'] ? 1 : 0);
  const brake = keys['ArrowDown'] || keys['KeyS'] ? 1 : 0;
  const tuck = keys['ShiftLeft'] || keys['ShiftRight'] ? 1 : 0;
  return {steer:steerIn,brake:!!brake,tuck:!!tuck};
}

function updatePlaying(dt,input) {
  if (ride(G,input,dt)) audio.whoosh();
  const speed01 = Math.min(1,G.speed/38);
  const steer = G.grounded ? G.edge : G.steerCur;
  headingDir(_dir);
  _side.set(-_dir.z, 0, _dir.x);
  const gy = groundY(G.pos.x, G.pos.z);
  if (G.impact) {
    G.player.land(G.impact);
    audio.touchdown(G.impact);
    spray.emit(G.pos, _tmp2Set(-_dir.x * 2, 2.5, -_dir.z * 2), Math.round(18 + G.impact * 18), 2.6, 0.48);
    if (G.airTime > 0.6) {
      const bonus = Math.round(G.airTime * 120);
      G.score += bonus;
      toast(`滞空 ${G.airTime.toFixed(1)}s  +${bonus}`, '#aef3ff');
      audio.ding();
    }
  }

  // ---- 碰撞 / 拾取 ----
  const heightAbove = G.pos.y - gy;
  for (let i = G.obstacles.items.length - 1; i >= 0; i--) {
    const it = G.obstacles.items[i];
    if (it.z > G.pos.z + 6 || it.z < G.pos.z - 60) continue;
    const dx = it.x - G.pos.x, dz = it.z - G.pos.z;
    const d2 = dx * dx + dz * dz;
    if (it.kind === 'gate') {
      if (!it.passed && G.pos.z < it.z) {
        it.passed = true;
        if (Math.abs(G.pos.x - it.x) < it.r) {
          G.score += 100;
          toast('穿过旗门 +100');
          audio.gateChime();
        } else {
          toast('错过旗门', '#9db8dc');
        }
      }
      continue;
    }
    if (it.kind === 'flake') {
      if (d2 < it.r * it.r && heightAbove < 3) {
        G.score += 10;
        audio.ding();
        spray.emit(_tmp.copy(it.obj.position), _tmp2Set(0, 3, 0), 8, 1.6, 0.4);
        scene.remove(it.obj);
        G.obstacles.items.splice(i, 1);
      }
      continue;
    }
    if (it.kind === 'ramp') {
      const rr = it.r;
      if (G.grounded && d2 < rr * rr) {
        launch(G,true);
        it.kind = 'deco';
        audio.whoosh();
        spray.emit(_tmp.copy(G.pos), _tmp2Set(0, 4, 0), 16, 2.5, 0.7);
      }
      continue;
    }
    if (it.kind === 'crash') {
      const rr = it.r + 0.45;
      if (d2 < rr * rr && heightAbove < it.h) {
        endGame();
        return;
      }
    }
  }

  // ---- 喷雪 / 尾迹 ----
  if (G.grounded && G.speed > 1) {
    const carve = Math.abs(steer);
    const load = Math.min(1.45,carve + G.brake + Math.abs(G.slip));
    G.sprayCount += (12+speed01*135+load*130)*load*dt;
    const count = Math.floor(G.sprayCount);
    G.sprayCount -= count;
    if (count) {
      const side = G.brake>0.4 && carve<0.25 ? (Math.random()<0.5?-1:1) : Math.sign(steer);
      const rear = _tmp.copy(G.pos).addScaledVector(_dir,-0.56).addScaledVector(_side,side*0.16);
      rear.y=groundY(rear.x,rear.z)+0.04;
      const lateral = side*(2.2+speed01*4.8);
      spray.emit(rear,_tmp2Set(_side.x*lateral-_dir.x,0.45+speed01*1.6,_side.z*lateral-_dir.z),
        count,1.9+speed01*2,0.27+speed01*0.18);
    }
    const width = 0.78 + carve*0.42 + G.brake*1.15;
    for (let i=0;i<G.trails.length;i++) {
      const offset=G.mode==='ski' ? (i?1:-1)*(0.17+G.brake*0.07-G.tuck*0.04) : 0;
      const c=_tmp.copy(G.pos).addScaledVector(_side,offset);
      c.y=groundY(c.x,c.z);
      G.trails[i].push(c,_side,width);
    }
  } else {
    for (const t of G.trails) t.connected=false;
  }

  const fresh = terrain.update(G.pos.z);
  if (fresh) G.obstacles.populate(fresh.zTop, fresh.zBottom, difficulty(-G.pos.z));
  forest.update(G.pos.z);
  G.maxKmh = Math.max(G.maxKmh, G.speed*3.6);
}

function updateRider(dt,{brake,tuck}) {
  const steer = G.grounded ? G.edge : G.steerCur;
  const speed01 = Math.min(1,G.speed/38);
  // ---- 玩家姿态 ----
  const pl = G.player;
  pl.root.position.copy(G.pos);
  pl.root.rotation.y = G.heading;
  pl.update({
    steer, brake, tuck, air: !G.grounded, speed01,
    normal: groundNormal(G.pos.x, G.pos.z, _n), slip:G.slip, landing:G.landing,
    heading: G.heading, dt,
  });

  // ---- 计分与 HUD ----
  const kmh = G.speed * 3.6;

  ui.dist.textContent = Math.floor(-G.pos.z);
  ui.score.textContent = G.score + Math.floor(-G.pos.z / 10);
  ui.speed.textContent = Math.round(kmh);
  const frac = Math.min(1, kmh / 165);
  ui.arc.style.strokeDashoffset = String(326.7 * (1 - frac));
  ui.arc.style.stroke = frac > 0.75 ? '#ff8a5c' : '#dbff4d';

  audio.updateLoops(speed01, G.grounded ? Math.min(1,Math.abs(steer) * 0.75 + G.brake * 0.85 + Math.abs(G.slip)) : 0, G.grounded);

  G.obstacles.cull(G.pos.z);
}

// ---------- 摄像机 ----------
const camTarget = new THREE.Vector3();
let camRoll = 0, camYaw = 0;
const damp = THREE.MathUtils.damp;
const SHELF = 24;
let previewYaw=0, dragStart=null;
const turntable=$('turntable');
turntable.addEventListener('pointerdown',e=>{
  turntable.setPointerCapture(e.pointerId);
  dragStart={x:e.clientX, yaw:previewYaw};
});
turntable.addEventListener('pointermove',e=>{
  if (dragStart) previewYaw=dragStart.yaw+(e.clientX-dragStart.x)*0.012;
});
turntable.addEventListener('lostpointercapture',()=>{dragStart=null;});
turntable.addEventListener('dblclick',()=>{previewYaw=0;});
const view=renderer.domElement;
view.addEventListener('pointerdown',e=>{
  if(G.state!=='playing'||G.mode!=='bike')return;
  view.setPointerCapture(e.pointerId);
  cycling.dragging=true;
});
view.addEventListener('pointermove',e=>{
  if(!cycling?.dragging)return;
  cycling.orbit=THREE.MathUtils.clamp(cycling.orbit-e.movementX*.008,-Math.PI,Math.PI);
  cycling.orbitHeight=THREE.MathUtils.clamp(cycling.orbitHeight+e.movementY*.011,-1.15,3.8);
});
view.addEventListener('lostpointercapture',()=>{if(cycling)cycling.dragging=false;});
view.addEventListener('dblclick',()=>{
  if(cycling)cycling.orbit=cycling.orbitHeight=0;
});

function preview(dt) {
  const player = G.player;
  const angle = 2.49 + previewYaw + 0.15*Math.sin(G.time*0.42);
  player.root.position.set(0,groundY(0,SHELF),SHELF);
  player.root.rotation.y = selected==='ski' ? angle : angle + 0.97;
  player.update({
    dt, heading:player.root.rotation.y, normal:groundNormal(0,SHELF,_n),
    speed01:0.22, steer:0.094+Math.sin(G.time*0.85)*0.042, brake:0, tuck:false, air:false
  });
}

function updateCamera(dt) {
  if (G.state==='menu') {
    const narrow = camera.aspect<1.12;
    const offset = narrow ? 0 : -0.53*camera.aspect;
    const y = groundY(0,SHELF);
    camera.fov = narrow ? 47 : 36;
    camera.position.set(offset,y+1.01,SHELF+(narrow?3.85:Math.max(3.8,5.3/camera.aspect)));
    camera.lookAt(offset,y+(narrow?0.35:0.815),SHELF);
  } else {
    // Smooth only the relative boom. Damping world position would leave
    // the rider farther behind the reticle as downhill speed increases.
    const v=Math.min(1,G.speed/38);
    const crash=G.state==='crashed';
    camYaw=damp(camYaw,G.heading*0.88,5.6,dt);
    const back=crash ? 3.65+Math.min(1,G.crashT)*2.1 : 3.34+0.38*v-0.18*G.tuck;
    const yaw=camYaw-G.edge*0.105;
    _dir.set(-Math.sin(yaw),0,-Math.cos(yaw));
    _side.set(-_dir.z,0,_dir.x);
    camera.position.copy(G.pos).addScaledVector(_dir,-back);
    const vibration = G.grounded && !crash ? 0.008*v*v : 0;
    camera.position.addScaledVector(_side,vibration*Math.sin(G.time*33));
    const floor=groundY(camera.position.x,camera.position.z);
    const height=G.pos.y-groundY(G.pos.x,G.pos.z);
    camera.position.y=Math.max(floor+0.91,G.pos.y+2.01+v*0.26-height*0.39-0.21*G.tuck);
    camTarget.copy(G.pos).addScaledVector(_dir,1.7).addScaledVector(_side,-G.edge*0.39);
    camTarget.y+=0.95-0.24*height-0.22*G.tuck;
    camera.position.y+=vibration*(Math.sin(G.time*57)+0.58*Math.sin(G.time*24));
    camera.lookAt(camTarget);
    camRoll=damp(camRoll,crash?0:-G.edge*(0.035+v*0.048),6,dt);
    camera.rotateZ(camRoll);
    camera.fov=damp(camera.fov,57+v*12+G.tuck*5+Math.min(1,G.player.absorb)*2,6,dt);
  }
  camera.updateProjectionMatrix();
}

// ---------- 主循环 ----------
const clock = new THREE.Clock();
function loop() {
  requestAnimationFrame(loop);
  step(Math.min(clock.getDelta(), 0.05));
}

function step(dt) {
  G.time += dt;
  if(selected==='bike') {
    cycling.frame(G,camera,dt,keys,audio,previewYaw);
    renderer.render(cycling.scene,camera);
    return;
  }

  if (G.state === 'playing') {
    const input=controls();
    const n=Math.max(1,Math.ceil(dt*120));
    for (let i=0;i<n && G.state==='playing';i++) updatePlaying(dt/n,input);
    if (G.state==='playing') updateRider(dt,input);
  } else if (G.state === 'crashed') {
    G.crashT += dt;
    G.speed = Math.max(0, G.speed - 18 * dt);
    headingDir(_dir);
    G.pos.addScaledVector(_dir, G.speed * dt);
    G.pos.y = groundY(G.pos.x, G.pos.z);
    G.player.root.position.copy(G.pos);
    G.player.tumble(Math.min(G.crashT, 1.0));
    if (G.crashT < 0.5) spray.emit(_tmp.copy(G.pos), _tmp2Set(0, 3, 2), 8, 2.8, 0.8);
  }

  if (G.state==='menu') preview(dt);
  updateCamera(dt);

  // 环境跟随
  const anchorZ = G.state === 'menu' ? SHELF : G.pos.z;
  sky.position.copy(camera.position);
  sky.material.uniforms.uTime.value = G.time;
  mountains.position.set(0, anchorZ * SLOPE - 30, anchorZ);
  snowfall.update(camera.position, dt, G.time);
  spray.update(dt);
  for (const t of G.trails) t.fade(dt);
  if (G.obstacles) G.obstacles.animate(G.time);

  // 太阳光跟随玩家保证阴影
  const lx = G.state === 'menu' ? 0 : G.pos.x;
  const ly = G.state === 'menu' ? groundY(0, SHELF) : G.pos.y;
  sun.position.set(lx + SUN_DIR.x * 90, ly + SUN_DIR.y * 90, anchorZ - 12 + SUN_DIR.z * 90);
  sun.target.position.set(lx, ly, anchorZ - 12);

  renderer.render(scene, camera);
}

// ---------- 启动 ----------
loadModels(forest.tree)
  .then((models) => {
    G.models = models;
    ui.loading.textContent = '选择装备出发　/　过旗门 +100　雪花 +10';
  })
  .catch((err) => {
    console.error(err);
    ui.loading.textContent = '模型加载失败，请刷新重试';
  });

loop();

window.__game = { renderer, scene, camera, G, startGame, step, keys, get cycling(){return cycling;} };
