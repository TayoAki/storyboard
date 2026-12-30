// Three.js picture for "NeNe", a 100-second short film about NeNe Leakes's 2009 memoir.
// Title (5 s), eight scenes of 10 s with three shots each (wide, medium, close), a finale (5 s)
// and a credits bed (10 s). Every frame is a pure function of its frame number, so frames can
// be rendered in any order and always match.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export const FPS = 30;
const GOLD = 0xe8b04a, MAGENTA = 0xd43d8c, INK = 0x07060a;

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ease = (u) => u * u * (3 - 2 * u);
const lerp = (a, b, u) => a + (b - a) * u;
const clamp01 = (u) => Math.max(0, Math.min(1, u));

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(1920, 1080, false);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
document.body.appendChild(renderer.domElement);
const pmrem = new THREE.PMREMGenerator(renderer);
const ENV = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

function base(bg, fogNear, fogFar, envIntensity = 0.6) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(bg);
  scene.fog = new THREE.Fog(bg, fogNear, fogFar);
  scene.environment = ENV;
  scene.environmentIntensity = envIntensity;
  const camera = new THREE.PerspectiveCamera(35, 16 / 9, 0.1, 400);
  return { scene, camera };
}

/** Move the camera from (p0, l0) to (p1, l1) as u goes 0 -> 1. */
function shoot(camera, p0, p1, l0, l1, u, fov = 35) {
  camera.fov = fov; camera.updateProjectionMatrix();
  camera.position.set(lerp(p0[0], p1[0], u), lerp(p0[1], p1[1], u), lerp(p0[2], p1[2], u));
  camera.lookAt(lerp(l0[0], l1[0], u), lerp(l0[1], l1[1], u), lerp(l0[2], l1[2], u));
}

function glitter(scene, seed, count, spread, color, size = 0.06) {
  size *= 2.2;
  const r = rng(seed);
  const pos = new Float32Array(count * 3);
  const phase = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = (r() - 0.5) * spread[0];
    pos[i * 3 + 1] = (r() - 0.5) * spread[1];
    pos[i * 3 + 2] = (r() - 0.5) * spread[2];
    phase[i] = r() * 6.283;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({
    color, size, transparent: true, opacity: 0.9, depthWrite: false,
    blending: THREE.AdditiveBlending, fog: false,
  });
  const pts = new THREE.Points(geo, mat);
  scene.add(pts);
  const home = pos.slice();
  return (t) => {
    const p = geo.attributes.position.array;
    for (let i = 0; i < count; i++) {
      p[i * 3] = home[i * 3] + Math.sin(t * 0.3 + phase[i]) * 0.25;
      p[i * 3 + 1] = home[i * 3 + 1] + ((t * 0.12 + phase[i]) % 1) * 0.6;
    }
    geo.attributes.position.needsUpdate = true;
    mat.opacity = 0.75 + 0.2 * Math.sin(t * 1.7);
  };
}

function diamond() {
  // Brilliant-cut silhouette: flat table, crown, girdle, pavilion.
  const pts = [
    new THREE.Vector2(0.0, 0.62), new THREE.Vector2(0.58, 0.62),
    new THREE.Vector2(1.0, 0.3), new THREE.Vector2(0.0, -1.0),
  ];
  const geo = new THREE.LatheGeometry(pts, 10).toNonIndexed();
  geo.computeVertexNormals();
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0xf6c868, metalness: 1.0, roughness: 0.16, flatShading: true,
    emissive: GOLD, emissiveIntensity: 0.18,
  });
  return new THREE.Mesh(geo, mat);
}


// ---- Invented people -------------------------------------------------------------------
// Doll-style figures built from capsules, spheres and cones. They are stylised stand-ins,
// not likenesses. A figure is about 3.2 units tall at scale 1, with its feet at y = 0.
const SKIN = 0x8a5a3c, SKIN_DEEP = 0x6e4630, BLONDE = 0xe6c27a, DARK = 0x1c1412, GREY = 0x8d8a86;

function person(o) {
  const g = new THREE.Group();
  const skin = new THREE.MeshStandardMaterial({ color: o.skin ?? SKIN, roughness: 0.65 });
  const cloth = new THREE.MeshStandardMaterial({
    color: o.color, roughness: o.sheen ? 0.3 : 0.75, metalness: o.sheen ? 0.35 : 0.0 });
  const hairM = new THREE.MeshStandardMaterial({ color: o.hairColor ?? DARK, roughness: 0.8 });
  const add = (geo, mat, x, y, z, parent = g) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m;
  };
  if (o.bottom === 'pants') {
    for (const x of [-0.17, 0.17]) {
      add(new THREE.CylinderGeometry(0.14, 0.12, 1.3, 12), cloth, x, 0.72, 0);
      add(new THREE.BoxGeometry(0.2, 0.12, 0.36), new THREE.MeshStandardMaterial({ color: 0x0c0a0a, roughness: 0.4 }), x, 0.06, 0.06);
    }
  } else {
    const long = o.bottom === 'gown';
    const h = long ? 1.42 : 0.95, r = long ? 0.66 : 0.5;
    add(new THREE.CylinderGeometry(0.27, r, h, 24), cloth, 0, 1.42 - h / 2, 0);
    if (!long) for (const x of [-0.14, 0.14]) add(new THREE.CylinderGeometry(0.08, 0.07, 0.5, 10), skin, x, 0.25, 0);
  }
  const torso = add(new THREE.CapsuleGeometry(0.29, 0.5, 6, 16), cloth, 0, 1.74, 0); torso.scale.z = 0.72;
  add(new THREE.CylinderGeometry(0.09, 0.1, 0.2, 10), skin, 0, 2.2, 0);
  const head = new THREE.Group(); head.position.set(0, 2.56, 0); g.add(head);
  const skull = add(new THREE.SphereGeometry(0.34, 28, 20), skin, 0, 0, 0, head); skull.scale.y = 1.08;
  const eyeM = new THREE.MeshStandardMaterial({ color: 0x120c0a, roughness: 0.3 });
  for (const x of [-0.12, 0.12]) add(new THREE.SphereGeometry(0.036, 10, 8), eyeM, x, 0.03, 0.31, head);
  const smile = add(new THREE.TorusGeometry(0.085, 0.014, 6, 16, Math.PI), eyeM, 0, -0.09, 0.305, head);
  smile.rotation.z = Math.PI;
  const cap = (r, theta, tilt) => {
    const c = add(new THREE.SphereGeometry(r, 28, 16, 0, Math.PI * 2, 0, Math.PI * theta), hairM, 0, 0.02, -0.02, head);
    c.rotation.x = tilt; c.scale.y = 1.08; return c;
  };
  if (o.hair === 'puffs') {
    cap(0.36, 0.5, -0.3);
    for (const x of [-0.37, 0.37]) add(new THREE.SphereGeometry(0.2, 16, 12), hairM, x, 0.26, -0.04, head);
  } else if (o.hair === 'afro') {
    add(new THREE.SphereGeometry(0.44, 24, 18), hairM, 0, 0.22, -0.17, head);
  } else if (o.hair === 'bun') {
    cap(0.365, 0.52, -0.35);
    add(new THREE.SphereGeometry(0.17, 16, 12), hairM, 0, 0.36, -0.2, head);
  } else if (o.hair === 'crop') {
    cap(0.365, 0.5, -0.32);
    const fringe = add(new THREE.SphereGeometry(0.2, 16, 12), hairM, 0.08, 0.3, 0.14, head);
    fringe.scale.set(1.35, 0.5, 0.9); fringe.rotation.z = -0.25;
  } else if (o.hair === 'short') {
    cap(0.36, 0.42, -0.3);
  }
  if (o.earrings) for (const x of [-0.345, 0.345]) {
    add(new THREE.SphereGeometry(0.055, 10, 8),
      new THREE.MeshStandardMaterial({ color: 0xf2c15a, metalness: 1, roughness: 0.2 }), x, -0.14, 0.02, head);
  }
  const sleeve = o.sleeves ? cloth : skin;
  const arm = (side) => {
    const piv = new THREE.Group(); piv.position.set(side * 0.37, 2.02, 0); g.add(piv);
    add(new THREE.CapsuleGeometry(0.085, 0.72, 4, 10), sleeve, 0, -0.44, 0, piv);
    add(new THREE.SphereGeometry(0.1, 12, 10), skin, 0, -0.92, 0, piv);
    return piv;
  };
  const L = arm(-1), R = arm(1);
  L.rotation.z = -0.12; R.rotation.z = 0.12;
  g.scale.setScalar(o.h ?? 1);
  return Object.assign(g, { L, R, head });
}

/** NeNe at three ages. Invented stand-ins styled only by age, dress and hair. */
const girl = () => person({ h: 0.6, color: 0xe85a9a, hair: 'puffs' });
const youngWoman = (color = 0xd9a441) => person({ h: 0.95, color, hair: 'afro', earrings: true });
const star = (color = 0xe8b04a) => person({
  h: 1.0, color, bottom: 'gown', sheen: true, hair: 'crop', hairColor: BLONDE, earrings: true });

function stageDisc(scene, x, y, r = 2.4) {
  const d = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.08, 64),
    new THREE.MeshStandardMaterial({ color: 0x14100f, roughness: 0.3, metalness: 0.5 }));
  d.position.set(x, y - 0.04, 0); scene.add(d);
}
const FLOOR = -1.9;

function addKeyLights(scene, key = 0xffe2b0, rim = 0xff7ab8) {
  const k = new THREE.DirectionalLight(key, 3.2); k.position.set(4, 6, 5); scene.add(k);
  const r = new THREE.DirectionalLight(rim, 2.2); r.position.set(-6, 2, -4); scene.add(r);
}

function mesh(geo, mat, x, y, z, parent) {
  const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m;
}
const std = (color, roughness = 0.8, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });

/** Arm swing and a small bounce for a walking figure. */
function walk(p, t, rate = 3.6, amp = 0.45) {
  p.L.rotation.x = amp * Math.sin(t * rate); p.R.rotation.x = -amp * Math.sin(t * rate);
  return 0.04 * Math.abs(Math.sin(t * rate));
}
function rest(p) { p.L.rotation.set(0, 0, -0.12); p.R.rotation.set(0, 0, 0.12); p.head.rotation.set(0, 0, 0); p.rotation.z = 0; }

/** A row of dark head-and-shoulder silhouettes: an audience, guests, photographers. */
function crowd(scene, seed, n, x0, x1, z, y) {
  const r = rng(seed), m = new THREE.MeshBasicMaterial({ color: 0x050406 });
  const heads = [];
  for (let i = 0; i < n; i++) {
    const x = lerp(x0, x1, (i + 0.5) / n) + (r() - 0.5) * 0.3, yy = y + (r() - 0.5) * 0.3;
    mesh(new THREE.CapsuleGeometry(0.42, 0.5, 4, 10), m, x, yy - 0.75, z, scene).rotation.z = Math.PI / 2;
    mesh(new THREE.SphereGeometry(0.33, 14, 10), m, x, yy, z, scene);
    heads.push([x, yy, z]);
  }
  return heads;
}

// ---- Title, finale and credits ------------------------------------------------------------
function titleSection() {
  const { scene, camera } = base(INK, 9, 30, 1.0);
  addKeyLights(scene);
  const gem = diamond(); gem.scale.setScalar(1.15); gem.position.set(0, 1.25, 0); scene.add(gem);
  const g1 = glitter(scene, 11, 900, [24, 12, 14], 0xffd98a, 0.07);
  return { scene, camera, update(u, t) {
    gem.rotation.y = t * 0.7; gem.rotation.z = 0.1 * Math.sin(t * 0.5);
    shoot(camera, [0, 0.2, 12.5], [0, 0.2, 10.2], [0, 0.2, 0], [0, 0.2, 0], ease(u));
    g1(t);
  } };
}

function finaleSection() {
  const { scene, camera } = base(INK, 10, 34, 1.0);
  addKeyLights(scene);
  mesh(new THREE.CylinderGeometry(9, 9, 0.1, 64), std(0x14100f, 0.3, 0.5), 0, -0.05, 0, scene);
  const a = girl(), b = youngWoman(), c = star();
  scene.add(a, b, c);
  const gem = diamond(); gem.scale.setScalar(0.55); scene.add(gem);
  const g1 = glitter(scene, 99, 900, [24, 12, 14], 0xffd98a, 0.07);
  const g2 = glitter(scene, 106, 300, [18, 10, 8], 0xff9ad0, 0.05);
  return { scene, camera, update(u, t) {
    const z = lerp(-5, 0, ease(clamp01(u * 1.5))), moving = u < 0.66;
    [[a, -1.25], [b, 0], [c, 1.3]].forEach(([p, x], k) => {
      rest(p); p.position.set(x, moving ? walk(p, t + k) : 0, z + (k === 1 ? -0.2 : 0));
    });
    const lift = ease(clamp01((u - 0.55) / 0.35));
    c.R.rotation.z = lerp(0.12, 2.8, lift);
    a.L.rotation.z = -lerp(0.12, 2.4, lift);
    gem.position.set(1.75, lerp(5.2, 4.05, lift), z + 0.1); gem.rotation.y = t * 1.2;
    shoot(camera, [0, 2.3, 10.5], [0, 2.4, 8.2], [0, 2.1, 0], [0, 2.3, 0], ease(u));
    g1(t); g2(t + 2);
  } };
}

function creditsSection() {
  const { scene, camera } = base(INK, 9, 30, 0.6);
  const g1 = glitter(scene, 300, 700, [26, 14, 14], 0xffd98a, 0.06);
  return { scene, camera, update(u, t) {
    shoot(camera, [0, 0, 12], [0, 0.6, 11], [0, 0, 0], [0, 0.4, 0], u); g1(t);
  } };
}

// ---- 1. Queens, New York, 1967 ---------------------------------------------------------------
function queens() {
  const { scene, camera } = base(0x070a16, 30, 150, 0.15);
  const r = rng(1967);
  const c = document.createElement('canvas'); c.width = 64; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#05060b'; g.fillRect(0, 0, 64, 256);
  for (let y = 4; y < 252; y += 8) for (let x = 4; x < 60; x += 8) {
    if (r() < 0.42) { g.fillStyle = r() < 0.8 ? '#ffc56e' : '#bfe0ff'; g.fillRect(x, y, 4, 5); }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace; tex.magFilter = THREE.NearestFilter;
  const mat = new THREE.MeshStandardMaterial({
    color: 0x0c0e18, roughness: 0.8, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 1.4 });
  const N = 520, inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, N), m = new THREE.Matrix4();
  for (let i = 0; i < N; i++) {
    const x = (r() - 0.5) * 190, z = -8 - r() * 110;
    const w = 2.2 + r() * 3.5, h = 4 + r() * r() * 34, d = 2.2 + r() * 3.5;
    m.compose(new THREE.Vector3(x, h / 2, z), new THREE.Quaternion(), new THREE.Vector3(w, h, d));
    inst.setMatrixAt(i, m);
  }
  scene.add(inst);
  const ground = mesh(new THREE.PlaneGeometry(600, 600), std(0x04050a, 0.35, 0.6), 0, 0, 0, scene);
  ground.rotation.x = -Math.PI / 2;
  mesh(new THREE.SphereGeometry(5, 32, 16), new THREE.MeshBasicMaterial({ color: 0xfff0d0, fog: false }), 30, 40, -150, scene);
  scene.add(new THREE.HemisphereLight(0x3a4a80, 0x05050a, 1.2));
  // The rooftop she stands on.
  mesh(new THREE.BoxGeometry(16, 8, 9), std(0x15161f, 0.9), 0, 4, 22, scene);
  mesh(new THREE.BoxGeometry(16, 0.5, 0.35), std(0x1d1f2b, 0.9), 0, 8.25, 17.7, scene);
  // A lower neighbouring roof keeps the foreground dark for the opening slate.
  mesh(new THREE.BoxGeometry(26, 10.6, 13), std(0x101119, 0.95), -21, 5.3, 25, scene);
  const tank = mesh(new THREE.CylinderGeometry(1.1, 1.1, 2.2, 16), std(0x2a211c, 0.9), -5.2, 9.9, 20.5, scene);
  mesh(new THREE.ConeGeometry(1.25, 0.8, 16), std(0x1e1815, 0.9), 0, 1.5, 0, tank);
  const lamp = new THREE.PointLight(0xffc98a, 60, 16); lamp.position.set(-1.6, 10.6, 23.2); scene.add(lamp);
  const kid = girl(); scene.add(kid);
  return { scene, camera, update(u, t, shot, su) {
    rest(kid); kid.position.set(0, 8, 20.2);
    if (shot === 0) {
      kid.rotation.y = Math.PI;
      shoot(camera, [-9, 12.5, 41], [-6.5, 12, 38], [0, 10.5, 0], [0, 10.5, 0], su);
    } else if (shot === 1) {
      kid.rotation.y = Math.PI;
      const reach = ease(clamp01(su * 1.6));
      kid.R.rotation.z = lerp(0.12, 2.6, reach); kid.L.rotation.z = -lerp(0.12, 2.3, reach);
      kid.position.y = 8 + 0.06 * Math.abs(Math.sin(t * 3.2)) * reach;
      shoot(camera, [1.6, 9.5, 24.6], [1.0, 9.7, 23.6], [2, 12.5, -40], [3, 13, -40], su);
    } else {
      kid.rotation.y = lerp(Math.PI, Math.PI * 2 - 0.15, ease(clamp01(su * 2.2)));
      kid.head.rotation.z = 0.08 * Math.sin(t * 2);
      shoot(camera, [0.5, 9.5, 23.0], [0.3, 9.52, 22.5], [0, 9.5, 20.2], [0, 9.52, 20.2], su, 28);
    }
  } };
}

// ---- 2. Athens, Georgia ----------------------------------------------------------------------
function athens() {
  const { scene, camera } = base(0x1b1220, 18, 90, 0.2);
  const r = rng(30601);
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(400, 120), new THREE.ShaderMaterial({
    fog: false, depthWrite: false,
    vertexShader: 'varying vec2 v; void main(){ v=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: 'varying vec2 v; void main(){ vec3 a=vec3(.95,.42,.22), b=vec3(.34,.13,.30), c=vec3(.05,.04,.10);' +
      ' float y=v.y; vec3 col=mix(a,b,smoothstep(.36,.56,y)); col=mix(col,c,smoothstep(.52,.9,y)); gl_FragColor=vec4(col,1.); }',
  }));
  sky.position.set(0, 16, -95); scene.add(sky);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 220, 60, 40),
    new THREE.MeshStandardMaterial({ color: 0x1d2a1c, roughness: 1, flatShading: true }));
  const gp = ground.geometry.attributes.position;
  for (let i = 0; i < gp.count; i++) {
    const x = gp.getX(i), y = gp.getY(i);
    gp.setZ(i, (Math.sin(x * 0.07) * 1.1 + Math.cos(y * 0.09 + 1.3) * 0.9 - 0.4) * clamp01((Math.hypot(x - 2, y - 1) - 9) / 14));
  }
  ground.geometry.computeVertexNormals(); ground.rotation.x = -Math.PI / 2; scene.add(ground);
  const house = new THREE.Group();
  mesh(new THREE.BoxGeometry(5, 3.0, 4), std(0xd9c9a8, 0.9), 0, 1.5, 0, house);
  const roof = mesh(new THREE.ConeGeometry(4.3, 2.2, 4), new THREE.MeshStandardMaterial({ color: 0x5a2b24, roughness: 0.8, flatShading: true }), 0, 4.1, 0, house);
  roof.rotation.y = Math.PI / 4; roof.scale.set(1, 1, 0.82);
  const glow = new THREE.MeshBasicMaterial({ color: 0xffc56e, fog: false });
  for (const x of [-1.5, 1.5]) mesh(new THREE.PlaneGeometry(0.95, 1.1), glow, x, 1.8, 2.01, house);
  mesh(new THREE.PlaneGeometry(1.0, 2.2), std(0x3a2018), 0, 1.1, 2.01, house);
  mesh(new THREE.BoxGeometry(3.2, 0.2, 1.4), std(0x6a5a48), 0, 0.1, 2.7, house);
  const lamp = new THREE.PointLight(0xffb866, 70, 22); lamp.position.set(0, 2.4, 3.6); house.add(lamp);
  house.position.set(5.5, 0, -6); house.rotation.y = -0.45; scene.add(house);
  const trunk = std(0x2a1a12, 1), leaf = new THREE.MeshStandardMaterial({ color: 0x14301f, roughness: 1, flatShading: true });
  for (let i = 0; i < 90; i++) {
    const x = (r() - 0.5) * 120, z = -4 - r() * 70;
    if (Math.abs(x - 5.5) < 7 && z > -15) continue;
    const t = new THREE.Group();
    mesh(new THREE.CylinderGeometry(0.12, 0.18, 1.2, 6), trunk, 0, 0.6, 0, t);
    for (let k = 0; k < 3; k++) mesh(new THREE.ConeGeometry(1.2 - k * 0.3, 1.8, 7), leaf, 0, 1.8 + k * 1.1, 0, t);
    t.position.set(x, 0, z); t.scale.setScalar(0.8 + r() * 1.3); scene.add(t);
  }
  scene.add(new THREE.HemisphereLight(0xff9a66, 0x10141c, 1.1));
  const sun = new THREE.DirectionalLight(0xff8a4a, 1.6); sun.position.set(-10, 4, -30); scene.add(sun);
  const face = new THREE.PointLight(0xffd2a0, 0, 9); scene.add(face);
  // Her aunt, and the girl with a small suitcase.
  const aunt = person({ h: 0.78, color: 0x3f6ea8, hair: 'bun', skin: SKIN_DEEP });
  const child = girl(); child.scale.setScalar(0.5);
  mesh(new THREE.BoxGeometry(0.2, 0.5, 0.7), std(0x6a3a22, 0.6), 0, -1.2, 0, child.L);
  const pair = new THREE.Group(); pair.add(aunt, child); aunt.position.x = 0.5; child.position.x = -0.5; scene.add(pair);
  const A = [-1.5, 0, 6.5], B = [4.0, 0, -2.2], heading = Math.atan2(B[0] - A[0], B[2] - A[2]);
  return { scene, camera, update(u, t, shot, su) {
    rest(aunt); rest(child);
    const k = shot === 2 ? 1 : clamp01(u / 0.66);
    const px = lerp(A[0], B[0], k), pz = lerp(A[2], B[2], k);
    pair.rotation.y = heading; pair.position.set(px, 0, pz);
    face.intensity = 0; lamp.intensity = 70;
    if (shot < 2) {
      const bob = walk(aunt, t, 3.6, 0.3); walk(child, t + 0.5, 4.6, 0.4); pair.position.y = bob;
      aunt.L.rotation.set(0, 0, -0.5); child.R.rotation.set(0, 0, 0.85);
    }
    if (shot === 0) shoot(camera, [-9, 3.6, 19], [-7.5, 3.2, 17], [2, 2, -4], [2, 2, -4], su);
    else if (shot === 1) shoot(camera, [px - 2.2, 2.6, pz + 4.6], [px - 2.0, 2.5, pz + 4.4], [px + 1.4, 1.5, pz - 3], [px + 1.4, 1.5, pz - 3], su);
    else {
      // At the porch: the girl looks up; her aunt looks down at her.
      child.head.rotation.set(-0.38, -0.5, 0); aunt.head.rotation.set(0.3, 0.6, 0);
      aunt.L.rotation.set(0, 0, -0.5); child.R.rotation.set(0, 0, 0.85);
      face.position.set(px + 2.6, 2.6, pz - 3.4); face.intensity = 3; lamp.intensity = 2;
      shoot(camera, [px + 2.3, 1.55, pz - 2.9], [px + 2.0, 1.55, pz - 2.6], [px - 0.1, 1.5, pz], [px - 0.1, 1.5, pz], su, 32);
    }
  } };
}

function letterBlock(ch, color) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = color; g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#fff6e0'; g.lineWidth = 10; g.strokeRect(9, 9, 110, 110);
  g.fillStyle = '#fff6e0'; g.font = 'bold 84px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(ch, 64, 70);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 }));
}

// ---- 3. Atlanta: college, then a son ----------------------------------------------------------
function apartment() {
  const { scene, camera } = base(0x0b0810, 14, 44, 0.25);
  const floor = mesh(new THREE.PlaneGeometry(18, 14), std(0x3a2a20, 0.7), 0, 0, 0, scene); floor.rotation.x = -Math.PI / 2;
  mesh(new THREE.PlaneGeometry(18, 7), std(0x2e2836, 0.95), 0, 3.5, -4, scene);
  // Window with a night sky.
  mesh(new THREE.PlaneGeometry(2.4, 2.8), new THREE.MeshBasicMaterial({ color: 0x24407a }), -0.2, 3.7, -3.97, scene);
  mesh(new THREE.CircleGeometry(0.3, 24), new THREE.MeshBasicMaterial({ color: 0xfff0d0 }), 0.35, 4.4, -3.96, scene);
  for (const [w, h, x, y] of [[2.6, 0.1, -0.2, 5.1], [2.6, 0.1, -0.2, 2.3], [0.1, 2.9, -1.4, 3.7], [0.1, 2.9, 1.0, 3.7], [0.08, 2.8, -0.2, 3.7], [2.4, 0.08, -0.2, 3.7]])
    mesh(new THREE.BoxGeometry(w, h, 0.1), std(0xe9dfc8, 0.7), x, y, -3.93, scene);
  // Desk, textbooks and a lamp.
  mesh(new THREE.BoxGeometry(3.2, 0.12, 1.4), std(0x5a3d28, 0.6), -3.6, 1.55, -2.8, scene);
  for (const [x, z] of [[-5.0, -3.3], [-2.2, -3.3], [-5.0, -2.3], [-2.2, -2.3]]) mesh(new THREE.BoxGeometry(0.12, 1.5, 0.12), std(0x4a3020), x, 0.75, z, scene);
  let y = 1.61;
  [0x7a1f3a, 0x1f3f6a, 0xb8862f, 0x24523a].forEach((c, i) => {
    const b = mesh(new THREE.BoxGeometry(1.0, 0.16, 0.72), std(c, 0.5), -4.2, y + 0.08, -2.9, scene); b.rotation.y = (i % 2 ? 0.2 : -0.15); y += 0.16;
  });
  mesh(new THREE.BoxGeometry(0.9, 0.04, 0.66), std(0xf1e7d0, 0.9), -3.0, 1.63, -2.6, scene).rotation.y = 0.1;
  mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.9, 8), std(0x222222, 0.4, 0.8), -2.3, 2.05, -3.2, scene);
  mesh(new THREE.ConeGeometry(0.28, 0.3, 16, 1, true), new THREE.MeshStandardMaterial({ color: 0xd9a441, emissive: 0xffc56e, emissiveIntensity: 0.9, side: THREE.DoubleSide }), -2.3, 2.55, -3.2, scene);
  const desk = new THREE.PointLight(0xffc98a, 26, 9); desk.position.set(-2.6, 2.6, -2.4); scene.add(desk);
  // Crib, a mobile, and blocks on the floor.
  const crib = new THREE.Group(); crib.position.set(3.2, 0, -1.6); scene.add(crib);
  mesh(new THREE.BoxGeometry(2.2, 0.16, 1.2), std(0xf2ede2, 0.8), 0, 0.95, 0, crib);
  for (const z of [-0.6, 0.6]) {
    mesh(new THREE.BoxGeometry(2.2, 0.08, 0.08), std(0xf2ede2, 0.8), 0, 1.75, z, crib);
    for (let i = 0; i <= 8; i++) mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.8, 6), std(0xf2ede2, 0.8), -1.1 + i * 0.275, 1.35, z, crib);
  }
  for (const x of [-1.1, 1.1]) mesh(new THREE.BoxGeometry(0.1, 1.8, 1.25), std(0xf2ede2, 0.8), x, 0.9, 0, crib);
  const mobile = new THREE.Group(); mobile.position.set(0, 3.3, 0); crib.add(mobile);
  [0xe85a9a, 0xe8b04a, 0x2f8f9a, 0xbfe3f2].forEach((c, i) => {
    const a = i * Math.PI / 2;
    mesh(new THREE.SphereGeometry(0.12, 12, 10), std(c, 0.5), Math.cos(a) * 0.5, -0.35 - (i % 2) * 0.15, Math.sin(a) * 0.5, mobile);
  });
  mesh(new THREE.TorusGeometry(0.5, 0.015, 6, 32), std(0xcfc8b8), 0, 0, 0, mobile).rotation.x = Math.PI / 2;
  const blocks = [['A', '#d43d8c', 0.9, 0.2, 0.6], ['B', '#e8b04a', 1.4, 0.2, 0.9], ['C', '#2f8f9a', 1.15, 0.6, 0.75]];
  blocks.forEach(([ch, c, x, yy, z]) => { const b = letterBlock(ch, c); b.position.set(x, yy, z); b.rotation.y = x; scene.add(b); });
  const soft = new THREE.PointLight(0xffe2c0, 30, 11); soft.position.set(3.4, 3.4, 1.4); scene.add(soft);
  scene.add(new THREE.HemisphereLight(0x5a5a90, 0x0a0608, 0.7));
  const mum = youngWoman(); scene.add(mum);
  const baby = new THREE.Group();
  const wrap = mesh(new THREE.CapsuleGeometry(0.17, 0.42, 6, 12), std(0xbfe3f2, 0.9), 0, 0, 0, baby); wrap.rotation.z = Math.PI / 2;
  mesh(new THREE.SphereGeometry(0.16, 16, 12), std(SKIN, 0.65), 0.36, 0.04, 0, baby);
  return { scene, camera, update(u, t, shot, su) {
    rest(mum); mobile.rotation.y = t * 0.6; mobile.visible = shot !== 2;
    if (shot === 0) {
      // Studying at the desk while the baby sleeps.
      mum.position.set(-3.4, 0, -1.5); mum.rotation.y = Math.PI + 0.25;
      mum.head.rotation.x = 0.35; mum.L.rotation.set(-0.9, 0, 0.1); mum.R.rotation.set(-0.9, 0, -0.1);
      crib.add(baby); baby.position.set(0, 1.2, 0); baby.rotation.set(0, 0, 0);
      shoot(camera, [1.2, 3.4, 9.5], [0.6, 3.1, 8.4], [0, 2.0, -2], [0, 2.0, -2], su);
    } else {
      // Rocking her son.
      mum.position.set(3.2, 0, -2.75); mum.rotation.y = -0.15;
      mum.L.rotation.set(-1.15, 0, 0.35); mum.R.rotation.set(-1.15, 0, -0.35);
      mum.rotation.z = 0.05 * Math.sin(t * 1.6); mum.head.rotation.x = 0.3;
      mum.add(baby); baby.position.set(0, 1.72, 0.52); baby.rotation.set(0, 0, 0.12 * Math.sin(t * 1.6));
      if (shot === 1) shoot(camera, [1.2, 2.7, 4.2], [1.8, 2.6, 3.4], [3.1, 2.0, -2.4], [3.1, 2.0, -2.4], su);
      else shoot(camera, [3.9, 2.45, 0.9], [3.7, 2.4, 0.5], [3.2, 2.15, -2.6], [3.2, 2.1, -2.6], su, 28);
    }
  } };
}

// ---- 4. The way out ---------------------------------------------------------------------------
function doorway() {
  const { scene, camera } = base(0x030304, 10, 44, 0.0);
  const wallMat = std(0x16131a, 0.95);
  const DX = 0, DW = 2.4, DH = 5.0;
  const wall = (w, h, x, y) => mesh(new THREE.PlaneGeometry(w, h), wallMat, x, y, 0, scene);
  wall(40, 12, DX - DW / 2 - 20, 6); wall(40, 12, DX + DW / 2 + 20, 6); wall(DW, 12 - DH, DX, DH + (12 - DH) / 2);
  const floor = mesh(new THREE.PlaneGeometry(60, 60), std(0x1a1618, 0.4, 0.2), 0, 0, 0, scene); floor.rotation.x = -Math.PI / 2;
  mesh(new THREE.PlaneGeometry(DW, DH), new THREE.MeshBasicMaterial({ color: 0xfff0cf, fog: false }), DX, DH / 2, -0.05, scene);
  const hinge = new THREE.Group(); hinge.position.set(DX - DW / 2, 0, 0.02); scene.add(hinge);
  mesh(new THREE.BoxGeometry(DW, DH, 0.1), std(0x2a1c18, 0.7), DW / 2, DH / 2, 0, hinge);
  const spill = new THREE.SpotLight(0xffe2b0, 0, 50, 0.55, 0.9);
  spill.position.set(DX, 3, -4); spill.target.position.set(DX, 1, 12); scene.add(spill, spill.target);
  const dim = new THREE.PointLight(0x5a6aa8, 260, 30); dim.position.set(-4, 5, 11); scene.add(dim);
  scene.add(new THREE.HemisphereLight(0x4a55a0, 0x14100e, 1.8));
  const she = youngWoman(0x7a3046); she.scale.setScalar(1.12); scene.add(she);
  return { scene, camera, update(u, t, shot, su) {
    rest(she);
    const open = shot === 0 ? lerp(0.08, 0.16, su) : shot === 1 ? lerp(0.2, 0.9, ease(su)) : 1;
    hinge.rotation.y = -open * 1.9; spill.intensity = shot === 2 ? 130 : 60 + open * 1000;
    if (shot === 0) {
      she.position.set(-0.3, 0, 9); she.rotation.y = Math.PI; she.head.rotation.x = 0.2;
      shoot(camera, [-4.5, 2.8, 17], [-3.5, 2.7, 15.5], [0, 2.4, 0], [0, 2.4, 0], su);
    } else if (shot === 1) {
      const z = lerp(8.5, 3.2, su);
      she.position.set(-0.1, walk(she, t, 3.4), z); she.rotation.y = Math.PI;
      shoot(camera, [-1.3, 3.2, z + 5.2], [-1.1, 3.1, z + 4.8], [0, 2.5, 0], [0, 2.5, 0], su);
    } else {
      // Seen from the other side of the door, walking into the light.
      const z = lerp(2.4, 0.9, su);
      she.position.set(0, walk(she, t, 3.0, 0.3), z); she.rotation.y = Math.PI;
      shoot(camera, [0.5, 2.95, -2.6], [0.35, 2.95, -2.9], [0, 2.9, 1.5], [0, 2.9, 1.5], su, 30);
    }
  } };
}

// ---- 5. "Silk" --------------------------------------------------------------------------------
function silk() {
  const { scene, camera } = base(0x0a040c, 14, 44, 0.5);
  const geo = new THREE.PlaneGeometry(24, 11, 180, 80);
  const cloth = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({
    color: MAGENTA, roughness: 0.32, metalness: 0.15, sheen: 1.0, sheenRoughness: 0.3,
    sheenColor: new THREE.Color(0xffb0e0), side: THREE.DoubleSide }));
  cloth.position.set(0, 5, -3.5); scene.add(cloth);
  const home = geo.attributes.position.array.slice();
  const floor = mesh(new THREE.PlaneGeometry(40, 30), std(0x120810, 0.25, 0.5), 0, 0, 4, scene); floor.rotation.x = -Math.PI / 2;
  const a = new THREE.SpotLight(0xfff0e0, 500, 40, 0.7, 0.8); a.position.set(8, 9, 8); a.target = cloth;
  const b = new THREE.SpotLight(0x8a5cff, 380, 40, 0.8, 0.9); b.position.set(-9, 4, 6); b.target = cloth;
  scene.add(a, b);
  const dancer = person({ h: 1.1, color: 0xf06ab0, bottom: 'gown', sheen: true, hair: 'afro', earrings: true });
  dancer.position.set(0, 0, 1.5); scene.add(dancer);
  const follow = new THREE.SpotLight(0xfff4e6, 700, 30, 0.3, 0.5); follow.position.set(0, 9, 10); follow.target = dancer; scene.add(follow);
  crowd(scene, 5, 9, -6.5, 6.5, 7.6, 1.15);
  const g = glitter(scene, 55, 300, [20, 9, 8], 0xffc0e8, 0.05);
  return { scene, camera, update(u, t, shot, su) {
    const p = geo.attributes.position.array;
    for (let i = 0; i < p.length; i += 3) {
      const x = home[i], y = home[i + 1];
      p[i + 2] = 0.5 * Math.sin(x * 0.9 + t * 1.3) * Math.cos(y * 0.5 - t * 0.6) + 0.25 * Math.sin(x * 2.2 - t * 1.7);
    }
    geo.attributes.position.needsUpdate = true; geo.computeVertexNormals();
    dancer.rotation.y = 0.45 * Math.sin(t * 1.25); dancer.rotation.z = 0.06 * Math.sin(t * 2.5);
    dancer.L.rotation.z = -2.5 + 0.3 * Math.sin(t * 2.5); dancer.R.rotation.z = 2.5 + 0.3 * Math.sin(t * 2.5 + 1.2);
    dancer.position.x = 0.5 * Math.sin(t * 0.625);
    if (shot === 0) shoot(camera, [0, 2.3, 12.5], [0, 2.5, 11.4], [0, 2.7, 0], [0, 2.7, 0], su);
    else if (shot === 1) shoot(camera, [-3.0, 2.4, 6.6], [-1.8, 2.5, 6.0], [0, 2.3, 1.5], [0, 2.3, 1.5], su);
    else shoot(camera, [1.8, 2.9, 6.4], [1.3, 2.9, 5.9], [0, 2.75, 1.5], [0, 2.75, 1.5], su, 30);
    g(t);
  } };
}

// ---- 6. Gregg, 1997 ---------------------------------------------------------------------------
function wedding() {
  const { scene, camera } = base(0x0c0908, 12, 40, 0.9);
  addKeyLights(scene, 0xffe8c0, 0xffb060);
  const floor = mesh(new THREE.PlaneGeometry(40, 30), std(0x1a1512, 0.4, 0.3), 0, 0, 0, scene); floor.rotation.x = -Math.PI / 2;
  const aisle = mesh(new THREE.PlaneGeometry(2.4, 18), std(0xf2ead8, 0.9), 0, 0.01, 5, scene); aisle.rotation.x = -Math.PI / 2;
  // A flowered arch.
  const arch = mesh(new THREE.TorusGeometry(2.9, 0.1, 10, 48, Math.PI), std(0xf6f0e6, 0.6), 0, 1.6, -2.4, scene);
  for (const x of [-2.9, 2.9]) mesh(new THREE.CylinderGeometry(0.1, 0.1, 1.6, 10), std(0xf6f0e6, 0.6), x, 0.8, -2.4, scene);
  const r = rng(1997), petals = [0xffd0e0, 0xfff4e8, 0xf6a8c6, 0xffe2a8];
  for (let i = 0; i < 46; i++) {
    const a = Math.PI * (i + 0.5) / 46;
    mesh(new THREE.SphereGeometry(0.16 + r() * 0.1, 10, 8), std(petals[i % 4], 0.7),
      Math.cos(a) * 2.9 + (r() - 0.5) * 0.25, 1.6 + Math.sin(a) * 2.9 + (r() - 0.5) * 0.25, -2.4 + (r() - 0.5) * 0.3, scene);
  }
  const mat = new THREE.MeshPhysicalMaterial({ color: 0xf2c15a, metalness: 1.0, roughness: 0.14 });
  const A = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.16, 32, 128), mat);
  const B = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.16, 32, 128), mat);
  const stone = diamond(); stone.scale.setScalar(0.32); stone.position.set(0, 1.62, 0); A.add(stone);
  const rings = new THREE.Group(); rings.add(A, B); rings.scale.setScalar(0.24); rings.position.set(0, 3.42, -1.5); scene.add(rings);
  const bride = person({ h: 0.98, color: 0xf6f0e6, bottom: 'gown', sheen: true, hair: 'crop', hairColor: DARK, earrings: true });
  const groom = person({ h: 1.0, color: 0x23262e, bottom: 'pants', sleeves: true, hair: 'short', hairColor: GREY, skin: SKIN_DEEP });
  scene.add(bride, groom);
  crowd(scene, 6, 4, -6.2, -2.0, 4.6, 1.25); crowd(scene, 7, 4, 2.0, 6.2, 4.6, 1.25);
  const g = glitter(scene, 97, 500, [20, 10, 10], 0xffe0a0, 0.06);
  return { scene, camera, update(u, t, shot, su) {
    rest(bride); rest(groom);
    const join = shot === 0 ? ease(su) : 1;
    bride.rotation.y = 1.2; groom.rotation.y = -1.2;
    const bob = shot === 0 && su < 0.95 ? walk(bride, t, 3.2, 0.25) : 0;
    if (shot === 0 && su < 0.95) walk(groom, t + 1, 3.2, 0.25);
    bride.position.set(lerp(-3.4, -0.62, join), bob, -1.5); groom.position.set(lerp(3.4, 0.62, join), bob, -1.5);
    if (join > 0.95) for (const p of [bride, groom]) { p.L.rotation.set(-1.0, 0, 0.1); p.R.rotation.set(-1.0, 0, -0.1); }
    const meet = shot === 0 ? 0 : shot === 1 ? ease(clamp01(su * 1.5)) : 1;
    A.position.x = lerp(-2.6, -0.62, meet); B.position.x = lerp(2.6, 0.62, meet);
    A.rotation.set(0.25, t * 0.6, 0); B.rotation.set(Math.PI / 2 + 0.25, 0, t * 0.6);
    rings.visible = shot > 0;
    if (shot === 0) shoot(camera, [0, 3.0, 12], [0, 2.8, 10.4], [0, 2.3, -1.5], [0, 2.3, -1.5], su);
    else if (shot === 1) shoot(camera, [0.5, 2.7, 5.4], [0.1, 2.75, 4.8], [0, 2.7, -1.5], [0, 2.75, -1.5], su);
    else shoot(camera, [0.3, 3.42, 1.4], [0, 3.42, 0.9], [0, 3.42, -1.5], [0, 3.42, -1.5], su, 30);
    g(t);
  } };
}

// ---- 7. Atlanta, 2008 ---------------------------------------------------------------------------
function redCarpet() {
  const { scene, camera } = base(0x0c0606, 12, 44, 0.7);
  addKeyLights(scene, 0xfff0d8, 0xff6a9a);
  const floor = mesh(new THREE.PlaneGeometry(40, 30), std(0x141012, 0.4, 0.3), 0, 0, 0, scene); floor.rotation.x = -Math.PI / 2;
  const carpet = mesh(new THREE.PlaneGeometry(24, 3.2), std(0x9a1220, 0.85), 0, 0.01, 0, scene); carpet.rotation.x = -Math.PI / 2;
  mesh(new THREE.PlaneGeometry(26, 6.5), std(0x1a1016, 0.9), 0, 3.25, -2.6, scene);
  // Rope posts.
  for (let i = -5; i <= 5; i++) {
    mesh(new THREE.CylinderGeometry(0.06, 0.09, 1.1, 10), std(0xf2c15a, 0.25, 1), i * 2.1, 0.55, 1.9, scene);
    mesh(new THREE.SphereGeometry(0.11, 10, 8), std(0xf2c15a, 0.25, 1), i * 2.1, 1.14, 1.9, scene);
  }
  // A Georgia peach on a pedestal.
  const geo = new THREE.SphereGeometry(1.5, 96, 64), p = geo.attributes.position, col = new Float32Array(p.count * 3);
  const c1 = new THREE.Color(0xffb36b), c2 = new THREE.Color(0xe8452f), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const ang = Math.atan2(z, x), s = 1 - Math.exp(-(ang * ang) / 0.05) * 0.2 * (1 - Math.abs(y) / 1.6);
    x *= s; z *= s; y -= Math.exp(-((1.5 - y) ** 2) / 0.12) * 0.22; y *= 0.94; p.setXYZ(i, x, y, z);
    c.copy(c1).lerp(c2, 0.5 + 0.5 * Math.sin(ang + y * 1.2 + 0.8)); col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.computeVertexNormals();
  const fruit = new THREE.Group(); fruit.scale.setScalar(0.55); fruit.position.set(3.6, 2.5, -1.4); scene.add(fruit);
  fruit.add(new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.62, sheen: 1, sheenRoughness: 0.5, sheenColor: new THREE.Color(0xffe0c0) })));
  mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.45, 8), std(0x4a2f1a, 0.9), 0, 1.35, 0, fruit);
  const ls = new THREE.Shape(); ls.moveTo(0, 0); ls.quadraticCurveTo(0.45, 0.35, 1.1, 0); ls.quadraticCurveTo(0.45, -0.35, 0, 0);
  const leaf = mesh(new THREE.ShapeGeometry(ls, 16), new THREE.MeshStandardMaterial({ color: 0x3f8a3a, roughness: 0.6, side: THREE.DoubleSide }), 0.02, 1.5, 0, fruit);
  leaf.rotation.set(-0.5, 0.2, 0.45); leaf.scale.setScalar(1.7);
  mesh(new THREE.CylinderGeometry(0.5, 0.6, 1.7, 24), std(0xf2ead8, 0.5), 3.6, 0.85, -1.4, scene);
  // Photographers and their flashes.
  const heads = crowd(scene, 8, 9, -7, 7, 5.4, 1.75);
  const flashMat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });
  const bulbs = heads.map(([x, y, z]) => mesh(new THREE.SphereGeometry(0.16, 10, 8), flashMat, x + 0.25, y + 0.1, z - 0.4, scene));
  const flash = new THREE.PointLight(0xffffff, 0, 30); flash.position.set(0, 2.6, 5); scene.add(flash);
  const diva = star(0xff9a6b); scene.add(diva);
  const g = glitter(scene, 2008, 500, [22, 10, 10], 0xffd0a0, 0.06);
  // Each bulb fires once every 2.5 s, staggered, so the frame never strobes.
  const pulse = (t, k) => { const ph = (t + k * 0.277) % 2.5; return ph < 0.12 ? 1 - ph / 0.12 : 0; };
  return { scene, camera, update(u, t, shot, su) {
    rest(diva); fruit.rotation.y = t * 0.4;
    let sum = 0; bulbs.forEach((b, k) => { const v = pulse(t, k); b.scale.setScalar(0.001 + v * 1.6); sum += v; });
    flash.intensity = Math.min(1, sum) * 45;
    if (shot === 0) {
      diva.position.set(lerp(-6.5, -0.4, su), walk(diva, t, 3.2, 0.3), 0); diva.rotation.y = Math.PI / 2 - 0.35;
      shoot(camera, [0, 2.9, 4.6], [0, 2.8, 4.2], [-0.2, 2.2, 0], [0.3, 2.2, 0], su, 62);
    } else {
      diva.position.set(0, 0, 0); diva.rotation.y = 0.12 * Math.sin(t * 0.9);
      diva.L.rotation.set(0.3, 0, -0.75); diva.R.rotation.z = 2.3 + 0.4 * Math.sin(t * 5.5);
      if (shot === 1) shoot(camera, [-2.2, 2.4, 4.4], [-1.5, 2.4, 3.9], [0.3, 2.15, 0], [0.3, 2.15, 0], su, 40);
      else shoot(camera, [0.8, 2.72, 2.7], [0.55, 2.72, 2.4], [0, 2.65, 0], [0, 2.65, 0], su, 28);
    }
    g(t);
  } };
}

// ---- 8. The memoir, 2009 ------------------------------------------------------------------------
function signing() {
  const { scene, camera } = base(0x08060a, 12, 40, 0.7);
  addKeyLights(scene, 0xfff0d8, 0xd070ff);
  const floor = mesh(new THREE.PlaneGeometry(40, 30), std(0x18121a, 0.4, 0.3), 0, 0, 0, scene); floor.rotation.x = -Math.PI / 2;
  mesh(new THREE.PlaneGeometry(26, 7), std(0x1c1420, 0.9), 0, 3.5, -3.2, scene);
  // Bookshelves behind her.
  const r = rng(2009), spines = [0x7a1f3a, 0x1f3f6a, 0xb8862f, 0x24523a, 0x4a2f6a, 0x8a4a2a, 0xd9c9a8];
  for (let row = 0; row < 4; row++) {
    mesh(new THREE.BoxGeometry(22, 0.1, 0.7), std(0x3a2a22, 0.7), 0, 1.3 + row * 1.25, -2.9, scene);
    let x = -10.5;
    while (x < 10.5) {
      const w = 0.12 + r() * 0.16, h = 0.7 + r() * 0.35;
      mesh(new THREE.BoxGeometry(w, h, 0.5), std(spines[Math.floor(r() * 7)], 0.6), x + w / 2, 1.35 + row * 1.25 + h / 2, -2.9, scene);
      x += w + 0.015;
    }
  }
  // Signing table with stacks of the book.
  mesh(new THREE.BoxGeometry(5.6, 1.5, 1.7), std(0x3a1f4a, 0.85), 0.6, 0.75, 0.2, scene);
  const coverTex = (() => {
    const c = document.createElement('canvas'); c.width = 512; c.height = 720;
    const g2 = c.getContext('2d');
    g2.fillStyle = '#1a0d1c'; g2.fillRect(0, 0, 512, 720);
    g2.strokeStyle = '#e8b04a'; g2.lineWidth = 6; g2.strokeRect(28, 28, 456, 664);
    g2.fillStyle = '#e8b04a'; g2.textAlign = 'center'; g2.font = 'bold 54px sans-serif';
    ['NEVER', 'MAKE THE', 'SAME', 'MISTAKE', 'TWICE'].forEach((w, i) => g2.fillText(w, 256, 200 + i * 76));
    g2.font = '26px sans-serif'; g2.fillText('A MEMOIR', 256, 630);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; return tex;
  })();
  const plain = std(0x1a0d1c, 0.45), coverM = new THREE.MeshStandardMaterial({ map: coverTex, roughness: 0.45 });
  const makeBook = () => {
    const W = 2.0, H = 2.8, T = 0.42, book = new THREE.Group();
    mesh(new THREE.BoxGeometry(W - 0.08, H - 0.1, T), std(0xf3ead6, 0.9), 0, 0, 0, book);
    mesh(new THREE.BoxGeometry(W, H, 0.05), plain, 0, 0, -T / 2 - 0.025, book);
    const hinge = new THREE.Group(); hinge.position.set(-W / 2, 0, T / 2 + 0.03); book.add(hinge);
    mesh(new THREE.BoxGeometry(W, H, 0.05), [plain, plain, plain, plain, coverM, plain], W / 2, 0, 0, hinge);
    return Object.assign(book, { hinge });
  };
  for (const [x, n] of [[-1.4, 5], [2.6, 3]]) for (let i = 0; i < n; i++) {
    const b = makeBook(); b.scale.setScalar(0.3); b.rotation.set(-Math.PI / 2, 0, (i % 2 ? 0.1 : -0.08)); b.position.set(x, 1.57 + i * 0.14, 0.2); scene.add(b);
  }
  const hero = makeBook(); hero.scale.setScalar(0.95); hero.position.set(-4.0, 2.4, -0.6); hero.rotation.set(0.05, 0.35, 0); scene.add(hero);
  mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.1, 8), std(0x222222, 0.4, 0.8), -4.0, 0.55, -0.6, scene);
  const author = star(0x8a4fd0); scene.add(author);
  const held = makeBook(); held.scale.setScalar(0.28); held.position.set(0, -1.1, 0.1); held.rotation.set(0, 0, Math.PI); author.R.add(held);
  // Readers waiting in line.
  const fans = [person({ h: 0.9, color: 0x2f8f9a, hair: 'bun' }), person({ h: 0.95, color: 0x7a5a2a, bottom: 'pants', sleeves: true, hair: 'short' }),
    person({ h: 0.88, color: 0xd9a441, hair: 'afro', skin: SKIN_DEEP })];
  fans.forEach((f, i) => { f.position.set(3.4 + i * 1.5, 0, 2.2 + i * 0.25); f.rotation.y = -1.9; scene.add(f); });
  const g = glitter(scene, 2009, 400, [22, 10, 10], 0xffe0a0, 0.05);
  return { scene, camera, update(u, t, shot, su) {
    rest(author); author.position.set(0.6, 0, -1.0); author.rotation.y = 0.15;
    fans.forEach((f, i) => { f.rotation.z = 0.03 * Math.sin(t * 1.5 + i); f.L.rotation.z = -0.12; });
    fans[0].L.rotation.z = -1.6 - 0.5 * (0.5 + 0.5 * Math.sin(t * 5));
    const lift = shot === 0 ? 0 : ease(clamp01(su * 1.8));
    author.R.rotation.set(0, 0, lerp(0.2, 2.7, shot === 2 ? 1 : lift));
    author.L.rotation.set(0.3, 0, -0.75);
    hero.hinge.rotation.y = shot === 2 ? -ease(clamp01((su - 0.2) / 0.7)) * 1.15 : 0;
    if (shot === 0) shoot(camera, [1.2, 3.1, 10.5], [0.9, 2.9, 9.2], [0.6, 2.1, -1], [0.6, 2.1, -1], su);
    else if (shot === 1) shoot(camera, [-0.6, 2.7, 4.6], [-0.2, 2.7, 4.0], [0.8, 2.6, -1.0], [0.8, 2.7, -1.0], su);
    else shoot(camera, [-3.2, 2.45, 4.4], [-3.4, 2.45, 3.6], [-3.9, 2.4, -0.6], [-3.9, 2.4, -0.6], su, 30);
    g(t);
  } };
}

// ---- Timeline ---------------------------------------------------------------------------------
const TIMELINE = [
  [5, titleSection()], [10, queens()], [10, athens()], [10, apartment()], [10, doorway()],
  [10, silk()], [10, wedding()], [10, redCarpet()], [10, signing()], [5, finaleSection()], [10, creditsSection()],
];
const TOTAL_S = TIMELINE.reduce((a, [d]) => a + d, 0);
export const TOTAL_FRAMES = FPS * TOTAL_S;
// Shot changes inside a 10 s scene land on beats 6 and 11 of its 16 beats (96 BPM).
const SHOTS = [3.75, 6.875, 10];
const fade = document.getElementById('fade');
const ramp = (t, a, b) => clamp01((t - a) / (b - a));

window.TOTAL_FRAMES = TOTAL_FRAMES;
window.renderFrame = (n) => {
  const t = n / FPS;
  let i = 0, start = 0;
  while (i < TIMELINE.length - 1 && t >= start + TIMELINE[i][0]) { start += TIMELINE[i][0]; i++; }
  const [dur, s] = TIMELINE[i], local = t - start;
  let shot = 0, su = local / dur;
  if (dur === 10) {
    shot = local < SHOTS[0] ? 0 : local < SHOTS[1] ? 1 : 2;
    const a = shot === 0 ? 0 : SHOTS[shot - 1];
    su = (local - a) / (SHOTS[shot] - a);
  }
  s.update(local / dur, local, shot, su);
  renderer.render(s.scene, s.camera);
  // Fade in, dip between the title and the first scene, fade to the credits, fade out.
  const black = Math.max(1 - ramp(t, 0, 1.2), ramp(t, 4.5, 5) * (1 - ramp(t, 5, 5.6)),
    ramp(t, 89.3, 90) * (1 - ramp(t, 90, 90.8)), ramp(t, TOTAL_S - 1.2, TOTAL_S - 0.1));
  fade.style.opacity = String(black);
  return i;
};
window.renderFrame(0);
window.ready = true;
