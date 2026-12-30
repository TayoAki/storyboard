// Three.js background plates for the NeNe Leakes memoir film.
// Ten sections of 5 s each (two bars at 96 BPM). Every frame is a pure function of its
// frame number, so frames can be rendered in any order and always match.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export const FPS = 30;
export const SECTION_S = 5;
export const SECTIONS = 10;
export const TOTAL_FRAMES = FPS * SECTION_S * SECTIONS;

const GOLD = 0xe8b04a, PEACH = 0xff9a6b, MAGENTA = 0xd43d8c, INK = 0x07060a;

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

// 0 and 9: the diamond.
function gemSection(seed, big) {
  const { scene, camera } = base(INK, 9, 30, 1.0);
  addKeyLights(scene);
  const gem = diamond();
  const gx = big ? 3.85 : 2.55, gy = big ? 1.75 : 0.5;
  gem.position.set(gx, gy, 0);
  gem.scale.setScalar(big ? 0.62 : 0.95);
  scene.add(gem);
  // Title: the star beside her diamond. Finale: the same woman at three ages.
  const cast = [];
  if (big) {
    stageDisc(scene, 2.5, FLOOR, 2.9);
    const a = girl(); a.position.set(1.3, FLOOR, 0.3); a.rotation.y = 0.25;
    const b = youngWoman(); b.position.set(2.35, FLOOR, 0); b.rotation.y = 0.1;
    const c = star(); c.position.set(3.5, FLOOR, 0.2); c.rotation.y = -0.25;
    cast.push(a, b, c);
  } else {
    stageDisc(scene, 4.3, FLOOR, 1.7);
    const c = star(); c.position.set(4.3, FLOOR, 0); c.rotation.y = -0.45; cast.push(c);
  }
  cast.forEach((c) => scene.add(c));
  const lead = cast[cast.length - 1];
  const g1 = glitter(scene, seed, 900, [22, 12, 14], 0xffd98a, 0.07);
  const g2 = glitter(scene, seed + 7, 300, [18, 10, 8], 0xff9ad0, 0.05);
  return { scene, camera, update(u, t) {
    gem.rotation.y = t * 0.7;
    gem.rotation.z = 0.12 * Math.sin(t * 0.5);
    gem.position.y = gy + 0.12 * Math.sin(t * 0.9);
    cast.forEach((c, k) => { c.rotation.z = 0.02 * Math.sin(t * 1.3 + k); });
    if (big) {
      lead.R.rotation.z = lerp(0.12, 2.75, ease(Math.min(1, u * 2.2)));   // lifts the diamond
      cast[0].L.rotation.z = -0.5 - 0.9 * (0.5 + 0.5 * Math.sin(t * 5));  // the girl waves
    } else {
      lead.L.rotation.z = -0.75; lead.L.rotation.x = 0.3;                  // hand on hip
      lead.R.rotation.z = 0.5 + 0.12 * Math.sin(t * 1.5);
    }
    camera.position.set(lerp(-0.5, 0.5, u), 0.4, lerp(11.5, 9.6, ease(u)));
    camera.lookAt(0.1, 0.1, 0);
    g1(t); g2(t + 3);
  } };
}

// 1: Queens, New York, 1967. A night skyline.
function skyline() {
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
    color: 0x0c0e18, roughness: 0.8, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 1.4,
  });
  const N = 520;
  const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, N);
  const m = new THREE.Matrix4();
  for (let i = 0; i < N; i++) {
    const x = (r() - 0.5) * 190, z = -8 - r() * 110;
    const w = 2.2 + r() * 3.5, h = 4 + r() * r() * 34, d = 2.2 + r() * 3.5;
    m.compose(new THREE.Vector3(x, h / 2, z), new THREE.Quaternion(), new THREE.Vector3(w, h, d));
    inst.setMatrixAt(i, m);
  }
  scene.add(inst);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(600, 600),
    new THREE.MeshStandardMaterial({ color: 0x04050a, roughness: 0.35, metalness: 0.6 }));
  ground.rotation.x = -Math.PI / 2; scene.add(ground);
  const moon = new THREE.Mesh(new THREE.SphereGeometry(5, 32, 16),
    new THREE.MeshBasicMaterial({ color: 0xfff0d0, fog: false }));
  moon.position.set(46, 44, -150); scene.add(moon);
  scene.add(new THREE.HemisphereLight(0x3a4a80, 0x05050a, 1.2));
  // A little girl on a rooftop, reaching for the city.
  const roof = new THREE.Group();
  const slab = new THREE.Mesh(new THREE.BoxGeometry(7, 0.5, 4),
    new THREE.MeshStandardMaterial({ color: 0x15161f, roughness: 0.9 }));
  slab.position.y = -0.25; roof.add(slab);
  const kid = girl(); kid.rotation.y = Math.PI - 0.5; roof.add(kid);
  const lampK = new THREE.PointLight(0xffc98a, 30, 12); lampK.position.set(-1.5, 2.6, 2.2); roof.add(lampK);
  scene.add(roof);
  return { scene, camera, update(u, t) {
    camera.position.set(lerp(-16, 10, u), lerp(9, 12, u), 34);
    camera.lookAt(lerp(-6, 14, u), 13, -40);
    roof.position.set(camera.position.x + 3.3 + lerp(-0.4, 0.4, u), camera.position.y - 1.7, 24.5);
    const reach = ease(Math.min(1, u * 1.8));
    kid.R.rotation.z = lerp(0.12, 2.6, reach); kid.L.rotation.z = -lerp(0.12, 2.2, reach);
    kid.position.y = 0.05 * Math.abs(Math.sin(t * 3.2)) * reach;
  } };
}

// 2: Athens, Georgia. One small house at dusk among pines.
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
    gp.setZ(i, Math.sin(x * 0.07) * 1.1 + Math.cos(y * 0.09 + 1.3) * 0.9 - 0.4);
  }
  ground.geometry.computeVertexNormals();
  ground.rotation.x = -Math.PI / 2; scene.add(ground);
  const house = new THREE.Group();
  const wall = new THREE.Mesh(new THREE.BoxGeometry(4, 2.4, 3.2),
    new THREE.MeshStandardMaterial({ color: 0xd9c9a8, roughness: 0.9 }));
  wall.position.y = 1.2; house.add(wall);
  const roof = new THREE.Mesh(new THREE.ConeGeometry(3.5, 1.8, 4),
    new THREE.MeshStandardMaterial({ color: 0x5a2b24, roughness: 0.8, flatShading: true }));
  roof.position.y = 3.3; roof.rotation.y = Math.PI / 4; roof.scale.set(1, 1, 0.82); house.add(roof);
  const glow = new THREE.MeshBasicMaterial({ color: 0xffc56e, fog: false });
  for (const x of [-1.1, 1.1]) {
    const w = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.9), glow);
    w.position.set(x, 1.4, 1.61); house.add(w);
  }
  const door = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 1.5),
    new THREE.MeshStandardMaterial({ color: 0x3a2018 }));
  door.position.set(0, 0.75, 1.61); house.add(door);
  const lamp = new THREE.PointLight(0xffb866, 40, 18); lamp.position.set(0, 1.6, 3); house.add(lamp);
  house.position.set(5.5, 0.3, -6); house.rotation.y = -0.45; scene.add(house);
  const trunk = new THREE.MeshStandardMaterial({ color: 0x2a1a12, roughness: 1 });
  const leaf = new THREE.MeshStandardMaterial({ color: 0x14301f, roughness: 1, flatShading: true });
  for (let i = 0; i < 90; i++) {
    const x = (r() - 0.5) * 120, z = -4 - r() * 70;
    if (Math.abs(x - 5.5) < 6 && z > -14) continue;
    const s = 0.8 + r() * 1.3;
    const t = new THREE.Group();
    const a = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 1.2, 6), trunk); a.position.y = 0.6; t.add(a);
    for (let k = 0; k < 3; k++) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(1.2 - k * 0.3, 1.8, 7), leaf);
      cone.position.y = 1.8 + k * 1.1; t.add(cone);
    }
    t.position.set(x, 0, z); t.scale.setScalar(s); scene.add(t);
  }
  scene.add(new THREE.HemisphereLight(0xff9a66, 0x10141c, 1.1));
  const sun = new THREE.DirectionalLight(0xff8a4a, 1.6); sun.position.set(-10, 4, -30); scene.add(sun);
  // Her aunt and the little girl walk up to the house hand in hand.
  const aunt = person({ h: 0.72, color: 0x3f6ea8, hair: 'bun', skin: SKIN_DEEP });
  const child = girl(); child.scale.setScalar(0.45);
  const walkers = new THREE.Group(); walkers.add(aunt, child);
  aunt.position.x = 0.45; child.position.x = -0.42;
  aunt.L.rotation.z = -0.55; child.R.rotation.z = 0.9;
  walkers.rotation.y = 2.5; scene.add(walkers);
  return { scene, camera, update(u, t) {
    const e = ease(u);
    walkers.position.set(lerp(1.2, 3.4, u), 0.28 + 0.03 * Math.abs(Math.sin(t * 4)), lerp(3.2, -1.6, u));
    aunt.R.rotation.x = 0.35 * Math.sin(t * 4); child.L.rotation.x = -0.5 * Math.sin(t * 4);
    camera.position.set(lerp(-7, -3.5, e), lerp(3.2, 2.4, e), lerp(17, 11, e));
    camera.lookAt(0.4, 2.0, -6);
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
  return new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.7, 0.7),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 }));
}

// 3: college, then a baby. Textbooks under a lamp with alphabet blocks on top.
function books() {
  const { scene, camera } = base(0x0b0810, 10, 40, 0.35);
  const table = new THREE.Mesh(new THREE.CylinderGeometry(7, 7, 0.3, 48),
    new THREE.MeshStandardMaterial({ color: 0x2a1a14, roughness: 0.55 }));
  table.position.set(2.6, -0.15, 0); scene.add(table);
  const stack = new THREE.Group();
  const cols = [0x7a1f3a, 0x1f3f6a, 0xb8862f, 0x24523a, 0x4a2f6a];
  let y = 0;
  cols.forEach((c, i) => {
    const h = 0.32 + (i % 2) * 0.1;
    const b = new THREE.Group();
    const cover = new THREE.Mesh(new THREE.BoxGeometry(2.3, h, 1.6),
      new THREE.MeshStandardMaterial({ color: c, roughness: 0.5 }));
    const pages = new THREE.Mesh(new THREE.BoxGeometry(2.2, h * 0.78, 1.52),
      new THREE.MeshStandardMaterial({ color: 0xf1e7d0, roughness: 0.9 }));
    pages.position.x = 0.06; b.add(cover); b.add(pages);
    b.position.y = y + h / 2; b.rotation.y = (i % 2 ? 0.16 : -0.12) + i * 0.05;
    stack.add(b); y += h;
  });
  const b1 = letterBlock('A', '#d43d8c'); b1.position.set(-0.45, y + 0.35, 0.1); b1.rotation.y = 0.3;
  const b2 = letterBlock('B', '#e8b04a'); b2.position.set(0.4, y + 0.35, -0.1); b2.rotation.y = -0.25;
  const b3 = letterBlock('C', '#2f8f9a'); b3.position.set(0.0, y + 1.05, 0); b3.rotation.y = 0.6;
  stack.add(b1, b2, b3);
  stack.scale.setScalar(0.55); stack.position.set(1.7, 0, 0.4); scene.add(stack);
  // A young mother rocks her son.
  const mum = youngWoman(); mum.position.set(3.3, 0, 0); mum.rotation.y = -0.35; scene.add(mum);
  mum.L.rotation.set(-1.15, 0, 0.35); mum.R.rotation.set(-1.15, 0, -0.35);
  const baby = new THREE.Group();
  const wrap = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.42, 6, 12),
    new THREE.MeshStandardMaterial({ color: 0xbfe3f2, roughness: 0.9 }));
  wrap.rotation.z = Math.PI / 2; baby.add(wrap);
  const bh = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 12),
    new THREE.MeshStandardMaterial({ color: SKIN, roughness: 0.65 }));
  bh.position.set(0.36, 0.04, 0); baby.add(bh);
  baby.position.set(0, 1.72, 0.52); mum.add(baby);
  const spot = new THREE.SpotLight(0xffd9a0, 260, 30, 0.42, 0.6);
  spot.position.set(4.5, 8, 4); spot.target.position.set(3.0, 1, 0);
  scene.add(spot, spot.target);
  scene.add(new THREE.HemisphereLight(0x5a4a80, 0x0a0608, 0.5));
  return { scene, camera, update(u, t) {
    stack.rotation.y = lerp(-0.5, 0.25, u);
    b3.rotation.y = 0.6 + Math.sin(t * 1.2) * 0.06;
    mum.rotation.z = 0.05 * Math.sin(t * 1.6); baby.rotation.z = 0.12 * Math.sin(t * 1.6);
    mum.head.rotation.x = 0.12;
    camera.position.set(lerp(-1.5, 0.3, u), lerp(3.6, 3.0, u), lerp(11, 9.2, ease(u)));
    camera.lookAt(-0.6, 1.2, 0);
  } };
}

// 4: the way out. A door opens onto light.
function doorway() {
  const { scene, camera } = base(0x030304, 8, 40, 0.0);
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x16131a, roughness: 0.95 });
  const mk = (w, h, x, y) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), wallMat); m.position.set(x, y, 0); scene.add(m);
  };
  const DX = 3.4, DW = 2.2, DH = 4.6;
  mk(40, 12, DX - DW / 2 - 20, 6); mk(40, 12, DX + DW / 2 + 20, 6); mk(DW, 12 - DH, DX, DH + (12 - DH) / 2);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 40),
    new THREE.MeshStandardMaterial({ color: 0x1a1618, roughness: 0.4, metalness: 0.2 }));
  floor.rotation.x = -Math.PI / 2; floor.position.z = 10; scene.add(floor);
  const light = new THREE.Mesh(new THREE.PlaneGeometry(DW, DH),
    new THREE.MeshBasicMaterial({ color: 0xfff0cf, fog: false }));
  light.position.set(DX, DH / 2, -0.05); scene.add(light);
  const hinge = new THREE.Group(); hinge.position.set(DX - DW / 2, 0, 0.02); scene.add(hinge);
  const door = new THREE.Mesh(new THREE.BoxGeometry(DW, DH, 0.1),
    new THREE.MeshStandardMaterial({ color: 0x2a1c18, roughness: 0.7 }));
  door.position.set(DW / 2, DH / 2, 0); hinge.add(door);
  const spill = new THREE.SpotLight(0xffe2b0, 0, 40, 0.5, 0.9);
  spill.position.set(DX, 3, -3); spill.target.position.set(DX - 1.5, 0, 12);
  scene.add(spill, spill.target);
  const beam = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
    color: 0xffd9a0, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
  }));
  beam.rotation.x = -Math.PI / 2; beam.position.set(DX, 0.02, 5); scene.add(beam);
  // She walks toward the light, seen from behind.
  const walker = youngWoman(0x7a3046); walker.scale.setScalar(1.12); walker.rotation.y = Math.PI; scene.add(walker);
  return { scene, camera, update(u, t) {
    walker.position.set(lerp(1.4, DX - 0.1, ease(u)), 0.04 * Math.abs(Math.sin(t * 3.4)), lerp(9.0, 2.2, u));
    walker.L.rotation.x = 0.45 * Math.sin(t * 3.4); walker.R.rotation.x = -0.45 * Math.sin(t * 3.4);
    const open = ease(Math.min(1, u * 1.25));
    hinge.rotation.y = -open * 1.9;
    spill.intensity = 30 + open * 900;
    beam.scale.set(DW * (0.2 + open * 1.6), 10, 1); beam.material.opacity = 0.05 + open * 0.16;
    camera.position.set(lerp(-2.2, -0.6, u), 2.3, lerp(15, 11.5, ease(u)));
    camera.lookAt(1.2, 2.2, 0);
  } };
}

// 5: "Silk". A length of satin under stage light.
function silk() {
  const { scene, camera } = base(0x0a040c, 10, 40, 0.5);
  const geo = new THREE.PlaneGeometry(16, 9, 160, 90);
  const mat = new THREE.MeshPhysicalMaterial({
    color: MAGENTA, roughness: 0.32, metalness: 0.15, sheen: 1.0, sheenRoughness: 0.3,
    sheenColor: new THREE.Color(0xffb0e0), side: THREE.DoubleSide,
  });
  const cloth = new THREE.Mesh(geo, mat);
  cloth.position.set(2.2, 0.4, -1.5); cloth.rotation.set(-0.35, -0.3, 0.12); scene.add(cloth);
  const home = geo.attributes.position.array.slice();
  const a = new THREE.SpotLight(0xfff0e0, 420, 40, 0.6, 0.8); a.position.set(7, 8, 8); a.target = cloth;
  const b = new THREE.SpotLight(0x8a5cff, 300, 40, 0.7, 0.9); b.position.set(-8, 3, 6); b.target = cloth;
  scene.add(a, b);
  const g = glitter(scene, 55, 260, [20, 10, 8], 0xffc0e8, 0.05);
  // On stage in a long gown, arms up.
  const dancer = person({ h: 1.1, color: 0xf06ab0, bottom: 'gown', sheen: true, hair: 'afro', earrings: true });
  dancer.position.set(3.4, -1.95, 2.4); scene.add(dancer);
  const follow = new THREE.SpotLight(0xfff4e6, 500, 30, 0.32, 0.5);
  follow.position.set(1.5, 7, 9); follow.target = dancer; scene.add(follow);
  return { scene, camera, update(u, t) {
    const p = geo.attributes.position.array;
    for (let i = 0; i < p.length; i += 3) {
      const x = home[i], y = home[i + 1];
      p[i + 2] = 0.55 * Math.sin(x * 0.9 + t * 1.3) * Math.cos(y * 0.7 - t * 0.8)
        + 0.3 * Math.sin((x + y) * 1.7 - t * 1.9) + 0.18 * Math.sin(x * 3.1 + y * 0.6 + t * 2.4);
    }
    geo.attributes.position.needsUpdate = true; geo.computeVertexNormals();
    camera.position.set(lerp(-1.2, 0.8, u), 0.6, lerp(12.5, 10.5, ease(u)));
    camera.lookAt(0.2, 0.2, 0); g(t);
    dancer.rotation.y = -0.3 + 0.35 * Math.sin(t * 1.25);
    dancer.rotation.z = 0.06 * Math.sin(t * 2.5);
    dancer.L.rotation.z = -2.5 + 0.3 * Math.sin(t * 2.5); dancer.R.rotation.z = 2.5 + 0.3 * Math.sin(t * 2.5 + 1.2);
  } };
}

// 6: Gregg, 1997. Two rings.
function rings() {
  const { scene, camera } = base(0x0a0806, 9, 34, 1.0);
  addKeyLights(scene, 0xffe8c0, 0xffb060);
  const mat = new THREE.MeshPhysicalMaterial({ color: 0xf2c15a, metalness: 1.0, roughness: 0.14 });
  const A = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.16, 32, 128), mat);
  const B = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.16, 32, 128), mat);
  const pair = new THREE.Group(); pair.add(A, B); pair.scale.setScalar(0.42); pair.position.set(3.25, 2.05, 0); scene.add(pair);
  // The bride and Gregg face each other and join hands.
  stageDisc(scene, 3.25, FLOOR, 2.3);
  const bride = person({ h: 0.98, color: 0xf6f0e6, bottom: 'gown', sheen: true, hair: 'crop', hairColor: DARK, earrings: true });
  const groom = person({ h: 1.0, color: 0x23262e, bottom: 'pants', sleeves: true, hair: 'short', hairColor: GREY, skin: SKIN_DEEP });
  bride.rotation.y = 1.1; groom.rotation.y = -1.1; scene.add(bride, groom);
  for (const p of [bride, groom]) { p.L.rotation.set(-1.0, 0, 0.1); p.R.rotation.set(-1.0, 0, -0.1); }
  const stone = diamond(); stone.scale.setScalar(0.32); stone.position.set(0, 1.62, 0); A.add(stone);
  const g = glitter(scene, 97, 500, [20, 11, 10], 0xffe0a0, 0.06);
  return { scene, camera, update(u, t) {
    const join = ease(Math.min(1, u * 1.6));
    A.position.x = lerp(-2.4, -0.62, join); B.position.x = lerp(2.4, 0.62, join);
    bride.position.set(lerp(1.7, 2.62, join), FLOOR, 0); groom.position.set(lerp(4.8, 3.88, join), FLOOR, 0);
    bride.rotation.z = 0.02 * Math.sin(t * 1.4); groom.rotation.z = -0.02 * Math.sin(t * 1.4);
    A.rotation.set(0.25, t * 0.5, 0); B.rotation.set(Math.PI / 2 + 0.25, 0, t * 0.5);
    pair.rotation.y = 0.3 * Math.sin(t * 0.4);
    camera.position.set(lerp(-0.6, 0.4, u), 0.5, lerp(11.5, 9.8, ease(u)));
    camera.lookAt(0.1, 0.2, 0); g(t);
  } };
}

// 7: Atlanta, 2008. A Georgia peach.
function peach() {
  const { scene, camera } = base(0x120806, 9, 34, 0.7);
  addKeyLights(scene, 0xfff0d8, 0xff6a9a);
  const geo = new THREE.SphereGeometry(1.5, 96, 64);
  const p = geo.attributes.position, col = new Float32Array(p.count * 3);
  const c1 = new THREE.Color(0xffb36b), c2 = new THREE.Color(0xe8452f), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const ang = Math.atan2(z, x);
    const cleft = Math.exp(-(ang * ang) / 0.05) * 0.2 * (1 - Math.abs(y) / 1.6);
    const dimple = Math.exp(-((1.5 - y) ** 2) / 0.12) * 0.22;
    const s = 1 - cleft;
    x *= s; z *= s; y -= dimple; y *= 0.94;
    p.setXYZ(i, x, y, z);
    c.copy(c1).lerp(c2, 0.5 + 0.5 * Math.sin(ang * 1.0 + y * 1.2 + 0.8));
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.computeVertexNormals();
  const fruit = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({
    vertexColors: true, roughness: 0.62, sheen: 1, sheenRoughness: 0.5, sheenColor: new THREE.Color(0xffe0c0),
  }));
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.45, 8),
    new THREE.MeshStandardMaterial({ color: 0x4a2f1a, roughness: 0.9 }));
  stem.position.y = 1.35;
  const leafShape = new THREE.Shape();
  leafShape.moveTo(0, 0); leafShape.quadraticCurveTo(0.45, 0.35, 1.1, 0); leafShape.quadraticCurveTo(0.45, -0.35, 0, 0);
  const leaf = new THREE.Mesh(new THREE.ShapeGeometry(leafShape, 16),
    new THREE.MeshStandardMaterial({ color: 0x3f8a3a, roughness: 0.6, side: THREE.DoubleSide }));
  leaf.position.set(0.02, 1.5, 0); leaf.rotation.set(-0.5, 0.2, 0.45); leaf.scale.setScalar(1.7);
  const grp = new THREE.Group(); grp.add(fruit, stem, leaf); grp.scale.setScalar(0.62); grp.position.set(2.2, 0.9, 0); scene.add(grp);
  // The star arrives, waving, beside a Georgia peach.
  stageDisc(scene, 3.9, FLOOR, 1.8);
  const diva = star(0xff9a6b); diva.position.set(3.9, FLOOR, 0); diva.rotation.y = -0.4; scene.add(diva);
  diva.L.rotation.z = -0.75; diva.L.rotation.x = 0.3;
  const g = glitter(scene, 2008, 700, [22, 12, 12], 0xffd0a0, 0.07);
  return { scene, camera, update(u, t) {
    grp.rotation.y = -1.9 + t * 0.4; grp.rotation.z = 0.1; grp.position.y = 0.9 + 0.1 * Math.sin(t * 1.1);
    diva.R.rotation.z = 2.3 + 0.4 * Math.sin(t * 5.5); diva.rotation.z = 0.02 * Math.sin(t * 1.3);
    camera.position.set(lerp(-0.5, 0.5, u), 0.6, lerp(11.5, 9.6, ease(u)));
    camera.lookAt(0.1, 0.2, 0); g(t);
  } };
}

// 8: the memoir, 2009. A plain gold-lettered book that opens.
function memoir() {
  const { scene, camera } = base(0x08060a, 9, 34, 0.7);
  addKeyLights(scene, 0xfff0d8, 0xd070ff);
  const c = document.createElement('canvas'); c.width = 512; c.height = 720;
  const g2 = c.getContext('2d');
  g2.fillStyle = '#1a0d1c'; g2.fillRect(0, 0, 512, 720);
  g2.strokeStyle = '#e8b04a'; g2.lineWidth = 6; g2.strokeRect(28, 28, 456, 664);
  g2.fillStyle = '#e8b04a'; g2.textAlign = 'center'; g2.font = 'bold 54px sans-serif';
  ['NEVER', 'MAKE THE', 'SAME', 'MISTAKE', 'TWICE'].forEach((w, i) => g2.fillText(w, 256, 200 + i * 76));
  g2.font = '26px sans-serif'; g2.fillText('A MEMOIR', 256, 630);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const W = 2.0, H = 2.8, T = 0.42;
  const book = new THREE.Group();
  const pages = new THREE.Mesh(new THREE.BoxGeometry(W - 0.08, H - 0.1, T),
    new THREE.MeshStandardMaterial({ color: 0xf3ead6, roughness: 0.9 }));
  const back = new THREE.Mesh(new THREE.BoxGeometry(W, H, 0.05),
    new THREE.MeshStandardMaterial({ color: 0x1a0d1c, roughness: 0.5 }));
  back.position.z = -T / 2 - 0.025;
  const hinge = new THREE.Group(); hinge.position.set(-W / 2, 0, T / 2 + 0.03);
  const plain = new THREE.MeshStandardMaterial({ color: 0x1a0d1c, roughness: 0.45 });
  const front = new THREE.Mesh(new THREE.BoxGeometry(W, H, 0.05),
    [plain, plain, plain, plain, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.45 }), plain]);
  front.position.x = W / 2; hinge.add(front);
  book.add(pages, back, hinge); book.scale.setScalar(0.92); book.position.set(2.4, 0.55, 0); scene.add(book);
  // The author presents her book.
  stageDisc(scene, 4.35, FLOOR, 1.7);
  const author = star(0x8a4fd0); author.position.set(4.35, FLOOR, 0); author.rotation.y = -0.5; scene.add(author);
  author.L.rotation.z = -0.75; author.L.rotation.x = 0.3;
  const g = glitter(scene, 2009, 600, [22, 12, 12], 0xffe0a0, 0.06);
  return { scene, camera, update(u, t) {
    book.rotation.set(0.12, lerp(-0.75, -0.2, ease(u)), -0.05);
    hinge.rotation.y = -ease(Math.max(0, (u - 0.55) / 0.45)) * 1.1;
    book.position.y = 0.55 + 0.08 * Math.sin(t * 0.9);
    author.L.rotation.set(0, 0, -lerp(0.2, 1.7, ease(Math.min(1, u * 2)))); author.R.rotation.z = 0.35;
    author.rotation.z = 0.02 * Math.sin(t * 1.3);
    camera.position.set(lerp(-0.5, 0.4, u), 0.5, lerp(11.5, 9.6, ease(u)));
    camera.lookAt(0.1, 0.2, 0); g(t);
  } };
}

const sections = [
  gemSection(11, false), skyline(), athens(), books(), doorway(),
  silk(), rings(), peach(), memoir(), gemSection(99, true),
];

window.TOTAL_FRAMES = TOTAL_FRAMES;
window.renderFrame = (n) => {
  const t = n / FPS;
  const i = Math.min(SECTIONS - 1, Math.floor(t / SECTION_S));
  const local = t - i * SECTION_S;
  const s = sections[i];
  s.update(local / SECTION_S, local);
  renderer.render(s.scene, s.camera);
  return i;
};
window.renderFrame(0);
window.ready = true;
