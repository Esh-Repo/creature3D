import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CONTROL_MODES, HummingbirdLifeCycle } from './life-cycle.js';

const ASSET_PATHS = {
  flowers: './models/generic_ranunculus_flower.glb',
  hummingbird: './models/hummingbird___flying020.glb',
};

const CAMERA_PRESETS = {
  overview: {
    position: new THREE.Vector3(0, 1.45, 3.2),
    target: new THREE.Vector3(0, 0.95, 0),
  },
  hummingbird: {
    offset: new THREE.Vector3(0.55, 0.25, 0.95),
    target: new THREE.Vector3(0, 1.1, 0),
  },
  flowers: {
    position: new THREE.Vector3(0.95, 1.25, 1.45),
    target: new THREE.Vector3(0, 0.9, 0),
  },
};

const container = document.getElementById('canvas-container');
const stageBadge = document.getElementById('life-stage-badge');
const playPauseBtn = document.getElementById('btn-play-pause');
const presetButtons = Array.from(document.querySelectorAll('[data-camera-preset]'));
const modeButtons = Array.from(document.querySelectorAll('[data-control-mode]'));
const latchFlowerBtn = document.getElementById('btn-latch-flower');
const nextFlowerBtn = document.getElementById('btn-next-flower');
const releaseLockBtn = document.getElementById('btn-release-lock');
const controlPadButtons = Array.from(document.querySelectorAll('[data-control-axis]'));
const loadingOverlay = document.getElementById('loading-overlay');
const loadingMessage = document.getElementById('loading-message');
const errorOverlay = document.getElementById('error-overlay');
const errorMessage = document.getElementById('error-message');

// Renderer setup
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
container.appendChild(renderer.domElement);

// Scene & IBL environment
const scene = new THREE.Scene();

const pmremGenerator = new THREE.PMREMGenerator(renderer);
const envTexture = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environment = envTexture;
scene.environmentIntensity = 0.7;

// Camera & OrbitControls
const camera = new THREE.PerspectiveCamera(
  45,
  (container.clientWidth || window.innerWidth) / (container.clientHeight || window.innerHeight),
  0.05,
  100
);
camera.position.copy(CAMERA_PRESETS.overview.position);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.target.copy(CAMERA_PRESETS.overview.target);
controls.minDistance = 0.4;
controls.maxDistance = 9.0;

// Lighting
const hemiLight = new THREE.HemisphereLight(0xeafaf3, 0x22382f, 0.85);
scene.add(hemiLight);

const keyLight = new THREE.DirectionalLight(0xfff7e6, 1.8);
keyLight.position.set(2.8, 4.2, 3.1);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(1024, 1024);
keyLight.shadow.camera.near = 0.5;
keyLight.shadow.camera.far = 14;
keyLight.shadow.bias = -0.0005;
scene.add(keyLight);

const rimLight = new THREE.DirectionalLight(0x9be7d0, 0.65);
rimLight.position.set(-3.0, 2.2, -2.5);
scene.add(rimLight);

// Scene roots
const flowersRoot = new THREE.Group();
flowersRoot.name = 'FlowersNormalizedRoot';
scene.add(flowersRoot);

const hummingbirdRoot = new THREE.Group();
hummingbirdRoot.name = 'HummingbirdNormalizedRoot';
scene.add(hummingbirdRoot);

// Choreography & flight controller
const lifeCycle = new HummingbirdLifeCycle({
  hoverStandOff: 0.4,
  minFlowerClearance: 0.28,
});

// State
const loader = new GLTFLoader();
let activeCameraPreset = 'overview';
let cameraTransitionActive = false;
const desiredCamPos = new THREE.Vector3();
const desiredCamTarget = new THREE.Vector3();
let hummingbirdMixer = null;
let hummingbirdActions = [];
let proceduralWings = null;
let isDisposed = false;

// Input state (keyboard + on-screen pads)
const pressedKeys = new Set();
const padInput = new THREE.Vector3();
let userSteerActive = false;

function formatHudStatus(label) {
  const flowerNum =
    lifeCycle.anchors.length > 0 ? ` · Bloom ${lifeCycle.currentFlowerIndex + 1}/${lifeCycle.anchors.length}` : '';
  const modeSuffix =
    lifeCycle.controlMode === CONTROL_MODES.AUTO
      ? ''
      : ` [${lifeCycle.controlMode === CONTROL_MODES.MANUAL ? 'Manual' : 'Assisted'}]`;
  return `${label}${modeSuffix}${flowerNum}`;
}

function syncHudState() {
  if (stageBadge) {
    stageBadge.textContent = formatHudStatus(lifeCycle.getStageLabel());
  }

  for (const btn of modeButtons) {
    const mode = btn.dataset.controlMode;
    const active = mode === lifeCycle.controlMode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  }

  if (playPauseBtn) {
    playPauseBtn.textContent = lifeCycle.paused ? 'Resume' : 'Pause';
    playPauseBtn.setAttribute('aria-pressed', String(lifeCycle.paused));
  }
}

lifeCycle.onStageChange = (label) => {
  syncHudState();
};

lifeCycle.onModeChange = () => {
  syncHudState();
};

function setLoadingMessage(text) {
  if (loadingMessage) {
    loadingMessage.textContent = text;
  }
}

function hideLoadingOverlay() {
  if (loadingOverlay) {
    loadingOverlay.hidden = true;
  }
}

function showErrorOverlay(message) {
  if (loadingOverlay) {
    loadingOverlay.hidden = true;
  }
  if (errorMessage) {
    errorMessage.textContent = message;
  }
  if (errorOverlay) {
    errorOverlay.hidden = false;
  }
}

function enableShadows(object) {
  object.traverse((node) => {
    if (node.isMesh) {
      node.castShadow = true;
      node.receiveShadow = true;
    }
  });
}

/**
 * Normalizes a GLB scene into a target max dimension and grounds its base at y = 0.
 * Handles nested FBX/GLTF scales (such as generic_ranunculus_flower.glb's nested transforms).
 */
function normalizeModel(modelScene, { targetMaxSize = 1.6, groundToZero = true } = {}) {
  const wrapper = new THREE.Group();
  wrapper.add(modelScene);

  wrapper.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(wrapper);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();

  if (!box.isEmpty()) {
    box.getSize(size);
    const maxDim = Math.max(size.x, size.y, size.z, 1e-5);
    const scale = targetMaxSize / maxDim;
    modelScene.scale.multiplyScalar(scale);

    wrapper.updateMatrixWorld(true);
    box.setFromObject(wrapper);
    box.getCenter(center);

    modelScene.position.x -= center.x;
    modelScene.position.z -= center.z;
    modelScene.position.y -= groundToZero ? box.min.y : center.y;
  }

  enableShadows(wrapper);
  return wrapper;
}

/**
 * Aligns hummingbird pivot so the beak tip approaches the flower center without burying the head,
 * and ensures forward nose points along +Z in normalized hummingbirdRoot space.
 */
function prepareHummingbirdPivot(normalizedBird) {
  const pivot = new THREE.Group();
  pivot.name = 'HummingbirdBeakPivot';

  normalizedBird.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(normalizedBird);
  if (!box.isEmpty()) {
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);

    // Pull body slightly back along -Z so the beak/head sits closer to the local origin
    normalizedBird.position.x -= center.x;
    normalizedBird.position.y -= center.y;
    normalizedBird.position.z -= center.z + size.z * 0.16;
  }

  pivot.add(normalizedBird);
  return pivot;
}

/**
 * Extracts blossom anchors placed slightly in front of and above the petal rims
 * (white left, purple/yellow center, pink/red right) to prevent petal clipping.
 */
function extractFlowerAnchors(root) {
  root.updateMatrixWorld(true);
  const rootBox = new THREE.Box3().setFromObject(root);
  if (rootBox.isEmpty()) {
    return [];
  }

  const rootCenter = rootBox.getCenter(new THREE.Vector3());
  const rootSize = rootBox.getSize(new THREE.Vector3());

  const candidateMeshes = [];
  root.traverse((node) => {
    if (!node.isMesh || !node.geometry) return;
    const box = new THREE.Box3().setFromObject(node);
    if (box.isEmpty()) return;
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    // Keep upper bloom clusters, ignoring slender stems if separated
    if (center.y >= rootBox.min.y + rootSize.y * 0.55) {
      candidateMeshes.push({ node, box, center, size });
    }
  });

  // Cluster upper petal meshes into distinct left/center/right blossom rims if present
  const clusters = [];
  const clusterRadius = Math.max(rootSize.x * 0.2, 0.22);

  for (const item of candidateMeshes) {
    let matched = null;
    for (const c of clusters) {
      if (c.center.distanceTo(item.center) <= clusterRadius) {
        matched = c;
        break;
      }
    }
    if (matched) {
      matched.box.union(item.box);
      matched.count += 1;
      matched.center.copy(matched.box.getCenter(new THREE.Vector3()));
    } else {
      clusters.push({
        box: item.box.clone(),
        center: item.center.clone(),
        count: 1,
      });
    }
  }

  clusters.sort((a, b) => a.center.x - b.center.x);

  if (clusters.length >= 2) {
    return clusters.slice(0, 4).map((cluster, idx) => {
      const size = cluster.box.getSize(new THREE.Vector3());
      const rimY = cluster.box.max.y - Math.min(size.y * 0.14, 0.08);
      const radialX = cluster.center.x - rootCenter.x;
      const normal = new THREE.Vector3(radialX * 0.55, 0.34, 0.92).normalize();

      const position = new THREE.Vector3(
        cluster.center.x + normal.x * 0.07,
        rimY + 0.05,
        cluster.center.z + Math.max(size.z * 0.32, 0.12)
      );

      return {
        id: `ranunculus_bloom_${idx}`,
        position,
        normal,
        dwellSeconds: 3.4 + (idx % 2) * 0.6,
      };
    });
  }

  // Fallback 3-bloom rim layout tailored to the white, purple/yellow, and pink/red cluster
  const rimY = rootBox.max.y - rootSize.y * 0.12;
  const spanX = Math.max(rootSize.x * 0.34, 0.36);
  const frontZ = Math.max(rootSize.z * 0.28, 0.16);

  return [
    {
      id: 'bloom_white_left',
      position: new THREE.Vector3(rootCenter.x - spanX, rimY + 0.03, rootCenter.z + frontZ * 0.7),
      normal: new THREE.Vector3(-0.38, 0.32, 0.87).normalize(),
      dwellSeconds: 3.4,
    },
    {
      id: 'bloom_purple_center',
      position: new THREE.Vector3(rootCenter.x, rimY + 0.11, rootCenter.z + frontZ * 1.15),
      normal: new THREE.Vector3(0.0, 0.38, 0.92).normalize(),
      dwellSeconds: 3.8,
    },
    {
      id: 'bloom_pink_right',
      position: new THREE.Vector3(rootCenter.x + spanX, rimY + 0.05, rootCenter.z + frontZ * 0.75),
      normal: new THREE.Vector3(0.38, 0.32, 0.87).normalize(),
      dwellSeconds: 3.4,
    },
  ];
}

/**
 * Lightweight placeholder hummingbird used only if hummingbird___flying020.glb fails to load.
 */
function createFallbackHummingbird() {
  const group = new THREE.Group();

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x1e8f6b,
    metalness: 0.35,
    roughness: 0.32,
  });
  const wingMat = new THREE.MeshStandardMaterial({
    color: 0x99d8c9,
    metalness: 0.1,
    roughness: 0.4,
    transparent: true,
    opacity: 0.78,
    side: THREE.DoubleSide,
  });

  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.038, 0.1, 6, 12), bodyMat);
  body.rotation.x = Math.PI / 2;
  group.add(body);

  const beak = new THREE.Mesh(new THREE.ConeGeometry(0.01, 0.095, 8), bodyMat);
  beak.rotation.x = Math.PI / 2;
  beak.position.set(0, 0.005, 0.098);
  group.add(beak);

  const leftWing = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.007, 0.048), wingMat);
  leftWing.position.set(-0.075, 0.018, 0.01);
  group.add(leftWing);

  const rightWing = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.007, 0.048), wingMat);
  rightWing.position.set(0.075, 0.018, 0.01);
  group.add(rightWing);

  enableShadows(group);
  return { group, leftWing, rightWing };
}

function loadGltf(url) {
  return new Promise((resolve, reject) => {
    loader.load(url, resolve, undefined, reject);
  });
}

// Controller input assembly
function recomputeManualInput() {
  let x = padInput.x;
  let y = padInput.y;
  let z = padInput.z;

  if (pressedKeys.has('KeyA') || pressedKeys.has('ArrowLeft')) x -= 1;
  if (pressedKeys.has('KeyD') || pressedKeys.has('ArrowRight')) x += 1;
  if (pressedKeys.has('KeyW') || pressedKeys.has('ArrowUp')) z += 1;
  if (pressedKeys.has('KeyS') || pressedKeys.has('ArrowDown')) z -= 1;
  if (pressedKeys.has('KeyE') || pressedKeys.has('Space')) y += 1;
  if (pressedKeys.has('KeyQ') || pressedKeys.has('ShiftLeft') || pressedKeys.has('ShiftRight')) y -= 1;

  const steering = Math.hypot(x, y, z) > 0.01;

  // Yield automatic spline choreography seamlessly while the user is steering
  if (steering && lifeCycle.controlMode === CONTROL_MODES.AUTO) {
    lifeCycle.setControlMode(CONTROL_MODES.ASSISTED);
  }

  if (steering && !userSteerActive) {
    userSteerActive = true;
    cameraTransitionActive = false;
  } else if (!steering) {
    userSteerActive = false;
  }

  lifeCycle.setManualInput(x, y, z);
}

window.addEventListener('keydown', (event) => {
  if (event.target && /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName)) return;

  if (
    ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(event.code)
  ) {
    event.preventDefault();
  }

  if (event.repeat) return;

  if (event.code === 'KeyF') {
    if (lifeCycle.controlMode === CONTROL_MODES.AUTO) {
      lifeCycle.setControlMode(CONTROL_MODES.ASSISTED);
    }
    lifeCycle.latchToFlower(lifeCycle.currentFlowerIndex);
    syncHudState();
    return;
  }

  if (event.code === 'KeyN') {
    lifeCycle.cycleFlower(1);
    syncHudState();
    return;
  }

  if (event.code === 'KeyR') {
    lifeCycle.releaseFlowerLock();
    syncHudState();
    return;
  }

  if (event.code === 'KeyM') {
    const order = [CONTROL_MODES.AUTO, CONTROL_MODES.ASSISTED, CONTROL_MODES.MANUAL];
    const next = order[(order.indexOf(lifeCycle.controlMode) + 1) % order.length];
    lifeCycle.setControlMode(next);
    syncHudState();
    return;
  }

  pressedKeys.add(event.code);
  recomputeManualInput();
});

window.addEventListener('keyup', (event) => {
  pressedKeys.delete(event.code);
  recomputeManualInput();
});

window.addEventListener('blur', () => {
  pressedKeys.clear();
  padInput.set(0, 0, 0);
  recomputeManualInput();
});

for (const btn of controlPadButtons) {
  const axis = btn.dataset.controlAxis;
  const sign = Number(btn.dataset.controlSign || 1);

  const setAxis = (active) => {
    const val = active ? sign : 0;
    if (axis === 'x') padInput.x = val;
    if (axis === 'y') padInput.y = val;
    if (axis === 'z') padInput.z = val;
    recomputeManualInput();
  };

  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    btn.setPointerCapture?.(e.pointerId);
    setAxis(true);
  });
  btn.addEventListener('pointerup', () => setAxis(false));
  btn.addEventListener('pointercancel', () => setAxis(false));
  btn.addEventListener('lostpointercapture', () => setAxis(false));
}

// HUD bindings
function setCameraPreset(presetName) {
  if (!CAMERA_PRESETS[presetName]) return;
  activeCameraPreset = presetName;

  for (const btn of presetButtons) {
    const isMatch = btn.dataset.cameraPreset === presetName;
    btn.classList.toggle('is-active', isMatch);
    btn.setAttribute('aria-pressed', String(isMatch));
  }

  if (presetName === 'overview') {
    desiredCamPos.copy(CAMERA_PRESETS.overview.position);
    desiredCamTarget.copy(CAMERA_PRESETS.overview.target);
    cameraTransitionActive = true;
  } else if (presetName === 'flowers') {
    const box = new THREE.Box3().setFromObject(flowersRoot);
    const center = box.isEmpty() ? CAMERA_PRESETS.flowers.target : box.getCenter(new THREE.Vector3());
    desiredCamTarget.copy(center);
    desiredCamPos.copy(center).add(new THREE.Vector3(0.85, 0.45, 1.35));
    cameraTransitionActive = true;
  } else if (presetName === 'hummingbird') {
    const focus = lifeCycle.getFocusTarget(new THREE.Vector3());
    desiredCamTarget.copy(focus);
    desiredCamPos.copy(focus).add(CAMERA_PRESETS.hummingbird.offset);
    cameraTransitionActive = true;
  }
}

playPauseBtn?.addEventListener('click', () => {
  lifeCycle.togglePaused();
  syncHudState();
});

for (const btn of modeButtons) {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.controlMode;
    if (mode && Object.values(CONTROL_MODES).includes(mode)) {
      lifeCycle.setControlMode(mode);
      syncHudState();
    }
  });
}

latchFlowerBtn?.addEventListener('click', () => {
  if (lifeCycle.controlMode === CONTROL_MODES.AUTO) {
    lifeCycle.setControlMode(CONTROL_MODES.ASSISTED);
  }
  lifeCycle.latchToFlower(lifeCycle.currentFlowerIndex);
  syncHudState();
});

nextFlowerBtn?.addEventListener('click', () => {
  lifeCycle.cycleFlower(1);
  syncHudState();
});

releaseLockBtn?.addEventListener('click', () => {
  lifeCycle.releaseFlowerLock();
  syncHudState();
});

for (const btn of presetButtons) {
  btn.addEventListener('click', () => {
    setCameraPreset(btn.dataset.cameraPreset);
  });
}

controls.addEventListener('start', () => {
  // Never snap camera back while orbiting/zooming manually
  cameraTransitionActive = false;
});

// Resize handler
function handleResize() {
  if (isDisposed) return;
  const width = container.clientWidth || window.innerWidth;
  const height = container.clientHeight || window.innerHeight;
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height);
}

window.addEventListener('resize', handleResize);

// Asset loading
async function initScene() {
  try {
    setLoadingMessage('Loading ranunculus flowers…');
    const flowersGltf = await loadGltf(ASSET_PATHS.flowers);
    const normalizedFlowers = normalizeModel(flowersGltf.scene, {
      targetMaxSize: 1.55,
      groundToZero: true,
    });
    flowersRoot.add(normalizedFlowers);

    const rootBox = new THREE.Box3().setFromObject(flowersRoot);
    if (!rootBox.isEmpty()) {
      const center = rootBox.getCenter(new THREE.Vector3());
      lifeCycle.config.boundsCenter.set(center.x, center.y + 0.12, center.z);
      lifeCycle.config.boundsMinY = Math.max(rootBox.min.y + 0.25, 0.35);
      lifeCycle.config.boundsMaxY = rootBox.max.y + 0.65;
    }

    const anchors = extractFlowerAnchors(flowersRoot);
    lifeCycle.setAnchors(anchors);

    setLoadingMessage('Loading hummingbird…');
    try {
      const birdGltf = await loadGltf(ASSET_PATHS.hummingbird);
      const normalizedBird = normalizeModel(birdGltf.scene, {
        targetMaxSize: 0.26,
        groundToZero: false,
      });
      const pivotedBird = prepareHummingbirdPivot(normalizedBird);
      hummingbirdRoot.add(pivotedBird);

      if (birdGltf.animations && birdGltf.animations.length > 0) {
        hummingbirdMixer = new THREE.AnimationMixer(pivotedBird);
        const preferred = birdGltf.animations.filter((a) => /wing|flap|fly|hover/i.test(a.name));
        const clips = preferred.length > 0 ? preferred : [birdGltf.animations[0]];
        hummingbirdActions = clips.map((clip) => {
          const action = hummingbirdMixer.clipAction(clip);
          action.play();
          return action;
        });
      } else {
        const wingNodes = [];
        pivotedBird.traverse((node) => {
          if (node.isMesh && /wing/i.test(node.name)) {
            wingNodes.push(node);
          }
        });
        if (wingNodes.length > 0) {
          proceduralWings = { nodes: wingNodes, phase: 0 };
        }
      }
    } catch (_birdError) {
      const fallback = createFallbackHummingbird();
      hummingbirdRoot.add(fallback.group);
      proceduralWings = {
        left: fallback.leftWing,
        right: fallback.rightWing,
        phase: 0,
      };
    }

    syncHudState();
    hideLoadingOverlay();
    setCameraPreset('overview');
    cameraTransitionActive = false;
  } catch (err) {
    showErrorOverlay(
      `Failed to load ${ASSET_PATHS.flowers}: ${err?.message || 'Check file path and local server.'}`
    );
  }
}

// Render loop
const clock = new THREE.Clock();
const tmpFocus = new THREE.Vector3();
const tmpDelta = new THREE.Vector3();

function animate() {
  if (isDisposed) return;
  requestAnimationFrame(animate);

  const dt = Math.min(clock.getDelta(), 0.1);

  // Flight/choreography pauses cleanly, while wing flap stays gently alive when paused
  lifeCycle.update(dt);
  hummingbirdRoot.position.copy(lifeCycle.position);
  hummingbirdRoot.quaternion.copy(lifeCycle.quaternion);

  const wingDt = lifeCycle.paused ? dt * 0.25 : dt;
  if (hummingbirdMixer) {
    for (const action of hummingbirdActions) {
      action.timeScale = lifeCycle.paused ? 0.25 : 1.0;
    }
    hummingbirdMixer.update(wingDt);
  } else if (proceduralWings) {
    const flapSpeed = lifeCycle.paused ? 14 : 42;
    const flapAmp = lifeCycle.paused ? 0.22 : 0.55;
    proceduralWings.phase += wingDt * flapSpeed;
    const flap = Math.sin(proceduralWings.phase) * flapAmp;
    if (proceduralWings.left && proceduralWings.right) {
      proceduralWings.left.rotation.z = flap;
      proceduralWings.right.rotation.z = -flap;
    } else if (proceduralWings.nodes) {
      proceduralWings.nodes.forEach((node, i) => {
        node.rotation.z = (i % 2 === 0 ? 1 : -1) * flap;
      });
    }
  }

  if (activeCameraPreset === 'hummingbird') {
    lifeCycle.getFocusTarget(tmpFocus);
    desiredCamTarget.lerp(tmpFocus, 1 - Math.exp(-dt * 6));

    if (cameraTransitionActive) {
      desiredCamPos.copy(tmpFocus).add(CAMERA_PRESETS.hummingbird.offset);
      camera.position.lerp(desiredCamPos, 1 - Math.exp(-dt * 4.5));
      controls.target.lerp(desiredCamTarget, 1 - Math.exp(-dt * 6));
      if (
        camera.position.distanceToSquared(desiredCamPos) < 0.0004 &&
        controls.target.distanceToSquared(desiredCamTarget) < 0.0004
      ) {
        cameraTransitionActive = false;
      }
    } else {
      // Translate camera by the hummingbird's displacement without fighting user orbit/zoom
      tmpDelta.subVectors(tmpFocus, controls.target);
      camera.position.addScaledVector(tmpDelta, 1 - Math.exp(-dt * 6));
      controls.target.lerp(tmpFocus, 1 - Math.exp(-dt * 6));
    }
  } else if (cameraTransitionActive) {
    camera.position.lerp(desiredCamPos, 1 - Math.exp(-dt * 4.5));
    controls.target.lerp(desiredCamTarget, 1 - Math.exp(-dt * 5.5));
    if (
      camera.position.distanceToSquared(desiredCamPos) < 0.0004 &&
      controls.target.distanceToSquared(desiredCamTarget) < 0.0004
    ) {
      cameraTransitionActive = false;
    }
  }

  controls.update();
  renderer.render(scene, camera);
}

initScene();
animate();