import * as THREE from '../vendor/three.module.min.js';

const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const fineHover = matchMedia('(hover: hover) and (pointer: fine)').matches;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/* ------------------------------------------------------------------ */
/* The lens: one spring-driven cursor shared by the roof and the photo */
/* ------------------------------------------------------------------ */
const lensEl = $('.lens');
const lens = { x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0, r: 0, vr: 0, tr: 0, zone: null };
function springStep(dt) {
  // critically damped, so the ring trails the hand a little and never overshoots
  const k = 320, c = 2 * Math.sqrt(k);
  for (const [p, v, t] of [['x', 'vx', 'tx'], ['y', 'vy', 'ty'], ['r', 'vr', 'tr']]) {
    if (reduced) { lens[p] = lens[t]; continue; }
    lens[v] += (k * (lens[t] - lens[p]) - c * lens[v]) * dt;
    lens[p] += lens[v] * dt;
  }
  if (lens.r > 1) {
    lensEl.style.setProperty('--d', (lens.r * 2).toFixed(1) + 'px');
    lensEl.style.transform = `translate3d(${lens.x.toFixed(1)}px,${lens.y.toFixed(1)}px,0)`;
  }
}
function lensOn(zone, radius, label) {
  if (lens.zone !== zone) {
    if (lens.r < 2) { lens.x = lens.tx; lens.y = lens.ty; }
    lens.zone = zone;
    $('.lens__label').textContent = label;
    $('.lens__label').hidden = !label;
  }
  lens.tr = radius;
  lensEl.classList.add('is-on');
}
function lensOff(zone) {
  if (lens.zone !== zone) return;
  lens.last = zone; lens.zone = null; lens.tr = 0;
  lensEl.classList.remove('is-on');
}
addEventListener('pointermove', e => { lens.tx = e.clientX; lens.ty = e.clientY; }, { passive: true });

/* ---------------------------- */
/* The roof                     */
/* ---------------------------- */
const stage = $('.stage');
const sticky = $('.stage__sticky');
const canvas = $('.stage__canvas');
let roof = null;
document.documentElement.classList.add('js-3d');   // layout first, so the canvas is measured at its real size
try { roof = buildRoof(); }
catch (err) { document.documentElement.classList.remove('js-3d'); console.warn('3D roof unavailable, showing the still picture.', err); }

function buildRoof() {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: location.hash === '#poster' });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 100);

  scene.add(new THREE.HemisphereLight(0xffffff, 0xaab2bb, 1.25));
  const sun = new THREE.DirectionalLight(0xfff6e8, 2.4);
  sun.position.set(-5, 9, 6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, near: 1, far: 30 });
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
  scene.add(sun);

  const W = 6.4, L = 4.3, K = 0.34;           // eave width, slope length, slant of the cut-back edges
  const PITCH = THREE.MathUtils.degToRad(27);
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  const tex = (w, h, draw) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    return t;
  };
  const px = (w, h) => (x, y) => [(x + W / 2) / W * w, (1 - y / L) * h];   // roof units to canvas pixels

  // The lens cuts a hole through the upper layers; each layer gets a smaller hole than the one above
  const lensU = { value: new THREE.Vector3(0, 0, 0) };
  const withLens = (mat, factor) => {
    mat.onBeforeCompile = sh => {
      sh.uniforms.uLens = lensU;
      sh.fragmentShader = 'uniform vec3 uLens;\n' + sh.fragmentShader.replace('#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>\n if (uLens.z > 1.0 && distance(gl_FragCoord.xy, uLens.xy) < uLens.z * ${factor.toFixed(2)}) discard;`);
    };
    return mat;
  };

  // A sheet cut back on a slant at its right-hand edge
  const sheet = (cut, y0, y1, thick, mat) => {
    const s = new THREE.Shape();
    s.moveTo(-W / 2, y0); s.lineTo(cut + K * y0, y0); s.lineTo(cut + K * y1, y1); s.lineTo(-W / 2, y1); s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: false });
    const p = g.attributes.position, uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) + W / 2) / W, p.getY(i) / L);
    const m = new THREE.Mesh(g, mat); m.castShadow = m.receiveShadow = true;
    return m;
  };

  const root = new THREE.Group(); scene.add(root);
  const slope = new THREE.Group(); slope.rotation.x = -(Math.PI / 2 - PITCH); root.add(slope);
  root.position.set(0.15, -0.55, 1.75);

  /* 0 rafters */
  const rafters = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: 0xd9b57d, roughness: 0.85, map: tex(256, 1024, (c, w, h) => {
    c.fillStyle = '#d9b57d'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) { c.strokeStyle = `rgba(120,80,30,${0.05 + rnd() * 0.1})`; c.lineWidth = 1 + rnd() * 2; const x = rnd() * w; c.beginPath(); c.moveTo(x, 0); c.bezierCurveTo(x + 12, h * .3, x - 12, h * .6, x + 6, h); c.stroke(); }
  }) });
  for (let i = 0; i < 6; i++) {
    const r = new THREE.Mesh(new THREE.BoxGeometry(0.11, L + 0.25, 0.36), wood);
    r.position.set(-W / 2 + 0.35 + i * ((W - 0.7) / 5), L / 2 - 0.1, -0.18);
    r.castShadow = r.receiveShadow = true; rafters.add(r);
  }

  /* 1 plywood deck, with the soft patch near the eave */
  const SOFT = [2.05, 0.62];
  const deckMat = withLens(new THREE.MeshStandardMaterial({ roughness: 0.9, map: tex(1536, 1032, (c, w, h) => {
    const P = px(w, h);
    c.fillStyle = '#cba562'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 520; i++) {       // grain
      c.strokeStyle = rnd() > .5 ? `rgba(150,105,50,${rnd() * .16})` : `rgba(240,215,160,${rnd() * .18})`;
      c.lineWidth = 1 + rnd() * 3; const y = rnd() * h, x = rnd() * w, len = 80 + rnd() * 420;
      c.beginPath(); c.moveTo(x, y); c.bezierCurveTo(x + len * .3, y + 6 - rnd() * 12, x + len * .6, y + 6 - rnd() * 12, x + len, y); c.stroke();
    }
    c.strokeStyle = 'rgba(70,45,15,.55)'; c.lineWidth = 3;    // sheet seams, 8 ft by 4 ft, staggered
    for (let r = 0; r * 1.22 < L; r++) {
      const [, y] = P(0, r * 1.22); c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke();
      for (let x = -W / 2 + (r % 2 ? 1.22 : 0); x < W / 2; x += 2.44) { const [X] = P(x, 0), [, y2] = P(0, (r + 1) * 1.22); c.beginPath(); c.moveTo(X, y); c.lineTo(X, y2); c.stroke(); }
    }
    c.fillStyle = 'rgba(60,60,60,.6)';     // nail heads
    for (let x = -W / 2 + 0.35; x < W / 2; x += (W - 0.7) / 5) for (let y = 0.15; y < L; y += 0.31) { const [X, Y] = P(x, y); c.beginPath(); c.arc(X, Y, 2.4, 0, 7); c.fill(); }
    const [sx, sy] = P(...SOFT);            // water stain
    for (let i = 0; i < 46; i++) {
      const a = rnd() * 7, d = rnd() * 105, r = 22 + rnd() * 62;
      const g = c.createRadialGradient(sx + Math.cos(a) * d * 1.25, sy + Math.sin(a) * d * .8, 0, sx + Math.cos(a) * d * 1.25, sy + Math.sin(a) * d * .8, r);
      g.addColorStop(0, `rgba(58,36,18,${.16 + rnd() * .2})`); g.addColorStop(1, 'rgba(58,36,18,0)');
      c.fillStyle = g; c.fillRect(sx - 260, sy - 220, 520, 440);
    }
  }) }), 0.2);
  const deck = sheet(2.55, 0, L, 0.05, deckMat);

  /* 2 ice and water shield along the eave */
  const iceMat = withLens(new THREE.MeshStandardMaterial({ color: 0x191b1f, roughness: 0.42, metalness: 0.1, map: tex(512, 512, (c, w, h) => {
    c.fillStyle = '#fff'; c.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 26) { c.fillStyle = 'rgba(0,0,0,.14)'; c.fillRect(0, y, w, 2); }
  }) }), 0.42);
  const ice = sheet(1.55, 0, 1.55, 0.014, iceMat); ice.position.z = 0.05;

  /* 3 synthetic underlayment over the rest of the deck */
  const underMat = withLens(new THREE.MeshStandardMaterial({ roughness: 0.8, map: tex(1536, 1032, (c, w, h) => {
    const P = px(w, h);
    c.fillStyle = '#aab2b9'; c.fillRect(0, 0, w, h);
    for (let y = 0.3; y < L; y += 0.3) {     // printed lap and nail lines
      const [, Y] = P(0, y); const lap = Math.round(y / 0.3) % 4 === 0;
      c.strokeStyle = lap ? 'rgba(40,50,60,.55)' : 'rgba(40,50,60,.22)'; c.lineWidth = lap ? 3 : 1.5; c.setLineDash(lap ? [] : [14, 12]);
      c.beginPath(); c.moveTo(0, Y); c.lineTo(w, Y); c.stroke();
    }
    c.setLineDash([]); c.fillStyle = 'rgba(40,50,60,.3)';
    for (let x = -W / 2 + 0.3; x < W / 2; x += 0.6) for (let y = 0.15; y < L; y += 0.6) { const [X, Y] = P(x, y); c.fillRect(X - 5, Y - 1, 10, 2); c.fillRect(X - 1, Y - 5, 2, 10); }
  }) }), 0.7);
  const under = sheet(0.72, 1.3, L, 0.012, underMat); under.position.z = 0.066;
  const underLow = sheet(0.72, 0, 1.3, 0.012, underMat); underLow.position.z = 0.066;
  const underG = new THREE.Group(); underG.add(under, underLow);

  /* 4 shingles: real overlapping tabs, three of them lifted */
  const shMat = withLens(new THREE.MeshStandardMaterial({ roughness: 0.96, map: tex(256, 256, (c, w, h) => {
    c.fillStyle = '#9a9a9a'; c.fillRect(0, 0, w, h);
    const d = c.getImageData(0, 0, w, h);
    for (let i = 0; i < d.data.length; i += 4) { const n = 105 + rnd() * 150; d.data[i] = d.data[i + 1] = d.data[i + 2] = n; }
    c.putImageData(d, 0, 0);
    const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, 'rgba(0,0,0,.28)'); g.addColorStop(.25, 'rgba(0,0,0,0)');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
  }) }), 1);
  const tab = new THREE.BoxGeometry(1, 1, 1); tab.translate(0.5, -0.5, 0.5);   // pivot on the top-left edge
  const TABW = 0.64, EXPO = 0.265, TABH = 0.4, CUT = -0.28;
  const tabs = [];
  const LIFT = [-1.55, 2.05];
  for (let r = 0; r * EXPO < L - 0.05; r++) {
    const yb = r * EXPO, yt = Math.min(yb + TABH, L + 0.04);
    for (let x = -W / 2 - (r % 2 ? TABW / 2 : 0) - (r % 3) * 0.11; x < W / 2; x += TABW) {
      const left = Math.max(x, -W / 2), right = Math.min(x + TABW - 0.012, CUT + K * yb + (rnd() - .5) * 0.05);
      if (right - left < 0.06) continue;
      const near = Math.hypot((left + right) / 2 - LIFT[0], (yb - LIFT[1]) * 1.6);
      tabs.push({ left, yt, w: right - left, h: yt - yb, lift: near < 0.5 ? 0.16 + (0.5 - near) * 0.75 : 0, shade: rnd() });
    }
  }
  const shingles = new THREE.InstancedMesh(tab, shMat, tabs.length);
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), col = new THREE.Color();
  tabs.forEach((t, i) => {
    E.set(-0.045 - t.lift, 0, t.lift ? (t.shade - .5) * 0.08 : 0); Q.setFromEuler(E);
    M.compose(new THREE.Vector3(t.left, t.yt, 0.08), Q, new THREE.Vector3(t.w, t.h, 0.03));
    shingles.setMatrixAt(i, M);
    shingles.setColorAt(i, col.setHSL(0.6, 0.06, 0.2 + t.shade * 0.1));
  });
  shingles.castShadow = shingles.receiveShadow = true;

  /* the house under it: fascia, eavestrough, a strip of siding */
  const white = new THREE.MeshStandardMaterial({ color: 0xf3f4f5, roughness: 0.6 });
  const fascia = new THREE.Mesh(new THREE.BoxGeometry(W + 0.1, 0.36, 0.05), white); fascia.position.set(0, -0.22, -0.03);
  const trough = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, W + 0.1, 24, 1, true, 0, Math.PI), new THREE.MeshStandardMaterial({ color: 0xf3f4f5, roughness: 0.5, side: THREE.DoubleSide }));
  trough.rotation.set(0, 0, Math.PI / 2); trough.rotation.x = Math.PI; trough.position.set(0, -0.13, 0.1);
  const siding = new THREE.Mesh(new THREE.BoxGeometry(W - 0.3, 2.6, 0.1), new THREE.MeshStandardMaterial({ roughness: 0.75, map: tex(64, 512, (c, w, h) => {
    c.fillStyle = '#f1f2f3'; c.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 40) { const g = c.createLinearGradient(0, y, 0, y + 40); g.addColorStop(0, 'rgba(0,0,0,.2)'); g.addColorStop(.18, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(0, y, w, 40); }
  }) }));
  siding.position.set(0, -1.62, -0.55);
  for (const m of [fascia, trough, siding]) { m.castShadow = m.receiveShadow = true; }
  const house = new THREE.Group(); house.add(fascia, trough, siding); root.add(house);

  const order = ['rafters', 'deck', 'ice', 'underlay', 'shingles'];
  const groups = { rafters, deck: new THREE.Group().add(deck), ice: new THREE.Group().add(ice), underlay: underG, shingles: new THREE.Group().add(shingles) };
  order.forEach(k => slope.add(groups[k]));

  // Points the page pins things to, in slope coordinates
  const anchors = {
    lifted: new THREE.Vector3(LIFT[0], LIFT[1] + 0.05, 0.2),
    eave: new THREE.Vector3(-1.2, 0.0, 0.08),
    soft: new THREE.Vector3(SOFT[0], SOFT[1], 0.06),
  };
  const chipAt = { shingles: [CUT + K * 3.4, 3.4], underlay: [0.72 + K * 3.0, 3.0], ice: [1.55 + K * 1.3, 1.3], deck: [2.55 + K * 2.4, 2.4], rafters: [W / 2 - 0.3, 3.7] };

  const state = { e: 0, step: 0, pull: order.map(() => 0), cam: new THREE.Vector3(), look: new THREE.Vector3(), ox: 0, oy: 0, w: 0, h: 0 };
  const HERO = { cam: new THREE.Vector3(6.3, 5.6, 9.4), look: new THREE.Vector3(0.35, -0.05, 0) };
  const TOUR = { cam: new THREE.Vector3(12.5, 6.4, 5.2), look: new THREE.Vector3(0.9, 0.5, -0.5) };
  if (location.search.includes('tune')) window.__roof = { HERO, TOUR };
  state.cam.copy(HERO.cam); state.look.copy(HERO.look);

  const v = new THREE.Vector3();
  const project = (local, group) => {
    v.copy(local); (group || slope).localToWorld(v); v.project(camera);
    return [(v.x * .5 + .5) * state.w, (-v.y * .5 + .5) * state.h];
  };

  function resize() {
    const r = sticky.getBoundingClientRect();
    state.w = r.width; state.h = r.height;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(r.width, r.height, false);
    camera.aspect = r.width / r.height;
  }

  function frame(e, step, dt) {
    const k = reduced ? 1 : 1 - Math.exp(-dt * 7);
    const narrow = state.w < 900;
    state.e += (e - state.e) * k;
    // where the roof sits in the frame: low and wide for the hero, pushed aside to make room for the text on the tour
    const dist = narrow ? 2.1 - state.e * 0.45 : 1.3 + Math.max(0, 1.5 - camera.aspect) * 0.55;
    state.cam.lerpVectors(HERO.cam, TOUR.cam, state.e).multiplyScalar(dist);
    state.look.lerpVectors(HERO.look, TOUR.look, state.e);
    camera.position.copy(state.cam); camera.lookAt(state.look);
    const ox = narrow ? 0 : 0.08 - 0.28 * state.e, oy = narrow ? -0.09 + 0.28 * state.e : -0.115 + 0.115 * state.e;
    camera.setViewOffset(state.w, state.h, ox * state.w, oy * state.h, state.w, state.h);
    camera.updateProjectionMatrix();

    order.forEach((name, i) => {
      const g = groups[name];
      const active = state.e > 0.5 && order.length - 1 - step === i;
      state.pull[i] += ((active ? 1 : 0) - state.pull[i]) * k;
      g.position.z = (i - 1.6) * 0.7 * state.e + state.pull[i] * 0.12;
      g.position.x = state.pull[i] * 0.55;
    });
    house.visible = state.e < 0.98;
    house.position.y = -state.e * 1.4;
    house.scale.setScalar(1 - state.e * 0.25);

    // lens: only while the roof is assembled
    const rect = canvas.getBoundingClientRect(), dpr = renderer.getPixelRatio();
    const mine = (lens.zone || lens.last) === 'roof';
    lensU.value.set((lens.x - rect.left) * dpr, (rect.height - (lens.y - rect.top)) * dpr, mine ? lens.r * dpr * (1 - smooth(0.02, 0.2, state.e)) : 0);
    renderer.render(scene, camera);
  }

  resize();
  new ResizeObserver(resize).observe(sticky);
  return { frame, project, anchors, chipAt, groups, order, state, slope };
}

/* ---------------------------------------- */
/* Scroll: hero, then one layer at a time    */
/* ---------------------------------------- */
const STEP = 0.82, FIRST = 1.15;            // in viewport heights
const layerEls = $$('.layer'), railBtns = $$('.layers__rail button'), chipEls = $$('.chip');
const findingEls = $$('.finding'), leaders = $('.stage__leaders');
const layersBox = $('.layers'), hint = $('.lens-hint');
let step = -1, running = false, last = 0;

function setStep(i) {
  if (i === step) return; step = i;
  layerEls.forEach((el, n) => el.classList.toggle('is-active', n === i));
  railBtns.forEach((b, n) => b.setAttribute('aria-current', n === i ? 'true' : 'false'));
  const name = layerEls[i].dataset.layer;
  chipEls.forEach(c => c.classList.toggle('is-active', c.dataset.layer === name));
}

if (roof) {
  findingEls.forEach(() => {
    leaders.insertAdjacentHTML('beforeend', '<line/><circle r="4.5"/>');
  });
  const lines = $$('line', leaders), dots = $$('circle', leaders);
  setStep(0);

  railBtns.forEach((b, i) => b.addEventListener('click', () => {
    const vh = innerHeight;
    scrollTo({ top: stage.offsetTop + (FIRST + i * STEP) * vh, behavior: reduced ? 'auto' : 'smooth' });
  }));

  // the lens belongs to the roof while the pointer is over it and nothing clickable is under it
  if (fineHover) {
    sticky.addEventListener('pointermove', e => {
      const free = !e.target.closest('a,button,.layers');
      if (free && roof.state.e < 0.1) { lensOn('roof', 92, ''); sticky.classList.add('lens-zone'); hint.classList.add('is-used'); }
      else { lensOff('roof'); sticky.classList.remove('lens-zone'); }
    });
    sticky.addEventListener('pointerleave', () => { lensOff('roof'); sticky.classList.remove('lens-zone'); });
  }

  const tick = now => {
    if (!innerHeight) return requestAnimationFrame(tick);   // tab opened in the background has no height yet
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016); last = now;
    const vh = innerHeight, s = clamp((scrollY - stage.offsetTop) / vh, 0, 20);
    const e = smooth(0.12, 0.95, s);
    setStep(clamp(Math.round((s - FIRST) / STEP), 0, layerEls.length - 1));
    springStep(dt);
    roof.frame(e, step, dt);
    sticky.style.setProperty('--e', roof.state.e.toFixed(3));
    layersBox.classList.toggle('is-live', roof.state.e > 0.6);
    if (roof.state.e > 0.1 && lens.zone === 'roof') { lensOff('roof'); sticky.classList.remove('lens-zone'); }

    if (roof.state.e < 0.4) {
      findingEls.forEach((el, i) => {
        const [x, y] = roof.project(roof.anchors[el.dataset.anchor]);
        el.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`;
        const tag = el.querySelector('.finding__tag');
        const tx = x + clamp(0, tag.offsetLeft, tag.offsetLeft + tag.offsetWidth), ty = y + clamp(0, tag.offsetTop, tag.offsetTop + tag.offsetHeight);
        lines[i].setAttribute('x1', x); lines[i].setAttribute('y1', y); lines[i].setAttribute('x2', tx); lines[i].setAttribute('y2', ty);
        dots[i].setAttribute('cx', x); dots[i].setAttribute('cy', y);
      });
    }
    leaders.style.opacity = clamp(1 - roof.state.e * 3.2, 0, 1);
    if (roof.state.e > 0.5) {
      chipEls.forEach(c => {
        const [lx, ly] = roof.chipAt[c.dataset.layer];
        const [x, y] = roof.project(new THREE.Vector3(lx, ly, 0.05), roof.groups[c.dataset.layer]);
        c.style.transform = `translate3d(${(x + 14).toFixed(1)}px,${(y - 14).toFixed(1)}px,0)`;
      });
    }
    if (running) requestAnimationFrame(tick);
  };
  // render only while the stage is on screen
  new IntersectionObserver(([en]) => {
    if (en.isIntersecting && !running) { running = true; last = performance.now(); requestAnimationFrame(tick); }
    else if (!en.isIntersecting) running = false;
  }).observe(stage);
} else {
  // no 3D: keep the lens spring alive for the photo
  const tick = now => { springStep(Math.min(0.05, (now - last) / 1000 || 0.016)); last = now; requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
}

/* ---------------------------- */
/* Before and after             */
/* ---------------------------- */
const ba = $('.ba'), before = $('.ba__before'), toggle = $('.ba__toggle');
toggle.addEventListener('click', () => {
  const on = !ba.classList.contains('is-before');
  ba.classList.remove('is-lens'); before.style.clipPath = '';
  ba.classList.toggle('is-before', on);
  toggle.setAttribute('aria-pressed', on);
  toggle.textContent = on ? 'Show after' : 'Show before';
});
if (fineHover) {
  let raf = 0;
  const paint = () => {
    const r = ba.getBoundingClientRect();
    before.style.clipPath = `circle(${lens.r.toFixed(1)}px at ${(lens.x - r.left).toFixed(1)}px ${(lens.y - r.top).toFixed(1)}px)`;
    if (!roof || !running) springStep(0.016);
    if (lens.zone === 'photo' || lens.r > 1) raf = requestAnimationFrame(paint); else { before.style.clipPath = ''; ba.classList.remove('is-lens'); }
  };
  ba.addEventListener('pointermove', e => {
    if (ba.classList.contains('is-before') || e.target === toggle) { lensOff('photo'); ba.classList.remove('lens-zone'); return; }
    if (lens.zone !== 'photo') { lensOn('photo', 120, 'Before'); ba.classList.add('is-lens', 'lens-zone'); cancelAnimationFrame(raf); raf = requestAnimationFrame(paint); }
  });
  ba.addEventListener('pointerleave', () => { lensOff('photo'); ba.classList.remove('lens-zone'); });
}

/* ---------------------------- */
/* Price estimate               */
/* ---------------------------- */
const size = $('#calc-size'), sizeOut = $('#calc-size-out'), lowEl = $('#calc-low'), highEl = $('#calc-high');
const money = n => '$' + (Math.round(n / 100) * 100).toLocaleString('en-CA');
function price() {
  const sq = +size.value;
  const pitch = +$('input[name=pitch]:checked').value, grade = +$('input[name=grade]:checked').value;
  const extra = $('#calc-layers').checked ? 0.65 : 0;
  // sample rates per square foot of roof; Up Top sets the real ones
  lowEl.textContent = money(sq * (5.0 * pitch * grade + extra));
  highEl.textContent = money(sq * (7.75 * pitch * grade + extra));
  sizeOut.textContent = sq.toLocaleString('en-CA') + ' sq ft';
}
$('.calc').addEventListener('input', price); price();

/* ---------------------------- */
/* Booking form (demo)          */
/* ---------------------------- */
const form = $('#book-form'), done = $('.form__done');
form.addEventListener('submit', e => {
  e.preventDefault();
  let first = null;
  $$('.field input[required]', form).forEach(inp => {
    const bad = !inp.value.trim() || (inp.type === 'tel' && inp.value.replace(/\D/g, '').length < 10);
    const f = inp.closest('.field');
    f.classList.toggle('is-bad', bad); f.querySelector('.field__err').hidden = !bad;
    inp.setAttribute('aria-invalid', bad);
    if (bad && !first) first = inp;
  });
  if (first) { first.focus(); done.hidden = true; return; }
  done.hidden = false;
  done.textContent = `This is a demo, so nothing was sent. On the live site, ${form.elements.name.value.trim().split(' ')[0]} would get a call back the same day.`;
});
