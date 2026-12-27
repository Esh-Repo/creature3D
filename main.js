import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import {
  CONTROL_MODES,
  DIRECTOR_ACTIONS,
  LIFE_STAGES,
  HummingbirdLifeCycle,
} from './life-cycle.js';

const ASSET_PATHS = {
  flowers: './models/generic_ranunculus_flower.glb',
  hummingbird: './models/hummingbird___flying020.glb',
  garden: './models/fairytale_garden.glb',
  cairnsBirdwing: './models/cairns_birdwing.glb',
  nineSpottedMoth: './models/nine_spotted_moth.glb',
};

const DAYLIGHT_PRESET = Object.freeze({
  skyColor: 0xd8eef9,
  fogColor: 0xdbeff8,
  fogDensity: 0.022,
  hemiSky: 0xf4fbff,
  hemiGround: 0x6f9466,
  hemiIntensity: 1.15,
  keyColor: 0xfff3d6,
  keyIntensity: 2.35,
  keyPos: [3.6, 5.4, 3.4],
  rimColor: 0xb7e8ff,
  rimIntensity: 0.95,
  envIntensity: 0.88,
  exposure: 1.08,
  meadowColor: 0x5c8c58,
});

const CAMERA_PRESETS = {
  overview: {
    position: new THREE.Vector3(0, 1.48, 3.25),
    target: new THREE.Vector3(0, 0.92, 0),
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
const actionButtons = Array.from(document.querySelectorAll('[data-director-action]'));
const nextFlowerBtn = document.getElementById('btn-next-flower');
const autoCycleBtn = document.getElementById('btn-auto-cycle');
const loadingOverlay = document.getElementById('loading-overlay');
const loadingMessage = document.getElementById('loading-message');
const errorOverlay = document.getElementById('error-overlay');
const errorMessage = document.getElementById('error-message');

// Renderer setup
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = DAYLIGHT_PRESET.exposure;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
container.appendChild(renderer.domElement);

// Scene
const scene = new THREE.Scene();
scene.background = new THREE.Color(DAYLIGHT_PRESET.skyColor);
scene.fog = new THREE.FogExp2(DAYLIGHT_PRESET.fogColor, DAYLIGHT_PRESET.fogDensity);

const pmremGenerator = new THREE.PMREMGenerator(renderer);
const envTexture = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environment = envTexture;
scene.environmentIntensity = DAYLIGHT_PRESET.envIntensity;

// Camera
const camera = new THREE.PerspectiveCamera(
  45,
  (container.clientWidth || window.innerWidth) / (container.clientHeight || window.innerHeight),
  0.05,
  140
);
camera.position.copy(CAMERA_PRESETS.overview.position);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.target.copy(CAMERA_PRESETS.overview.target);
controls.minDistance = 0.35;
controls.maxDistance = 12.0;

// Lighting
const hemiLight = new THREE.HemisphereLight(
  DAYLIGHT_PRESET.hemiSky,
  DAYLIGHT_PRESET.hemiGround,
  DAYLIGHT_PRESET.hemiIntensity
);
scene.add(hemiLight);

const keyLight = new THREE.DirectionalLight(DAYLIGHT_PRESET.keyColor, DAYLIGHT_PRESET.keyIntensity);
keyLight.position.set(...DAYLIGHT_PRESET.keyPos);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(1024, 1024);
keyLight.shadow.camera.near = 0.5;
keyLight.shadow.camera.far = 18;
keyLight.shadow.camera.left = -4.5;
keyLight.shadow.camera.right = 4.5;
keyLight.shadow.camera.top = 4.5;
keyLight.shadow.camera.bottom = -4.5;
keyLight.shadow.bias = -0.0004;
keyLight.shadow.normalBias = 0.025;
scene.add(keyLight);

const rimLight = new THREE.DirectionalLight(DAYLIGHT_PRESET.rimColor, DAYLIGHT_PRESET.rimIntensity);
rimLight.position.set(-3.4, 2.8, -3.0);
scene.add(rimLight);

// Meadow
const meadowMaterial = new THREE.MeshStandardMaterial({
  color: DAYLIGHT_PRESET.meadowColor,
  roughness: 0.92,
  metalness: 0.02,
});

const meadowDisc = new THREE.Mesh(
  new THREE.CircleGeometry(5.5, 64),
  meadowMaterial
);
meadowDisc.rotation.x = -Math.PI / 2;
meadowDisc.position.y = 0;
meadowDisc.receiveShadow = true;
meadowDisc.name = 'GardenMeadowDisc';
scene.add(meadowDisc);

// Garden bed ring
const bedRing = new THREE.Mesh(
  new THREE.RingGeometry(1.22, 1.32, 48),
  new THREE.MeshStandardMaterial({
    color: 0x77a86b,
    roughness: 0.88,
    metalness: 0.03,
    transparent: true,
    opacity: 0.36,
    side: THREE.DoubleSide,
  })
);
bedRing.rotation.x = -Math.PI / 2;
bedRing.position.y = 0.004;
bedRing.receiveShadow = true;
scene.add(bedRing);

// Scene roots
const gardenShellRoot = new THREE.Group();
gardenShellRoot.name = 'GardenShellNormalizedRoot';
scene.add(gardenShellRoot);

const flowersRoot = new THREE.Group();
flowersRoot.name = 'FlowersNormalizedRoot';
scene.add(flowersRoot);

const flowerClustersRoot = new THREE.Group();
flowerClustersRoot.name = 'FlowerInstancesRoot';
scene.add(flowerClustersRoot);

const grassRoot = new THREE.Group();
grassRoot.name = 'GrassInstancesRoot';
scene.add(grassRoot);

const hummingbirdRoot = new THREE.Group();
hummingbirdRoot.name = 'HummingbirdNormalizedRoot';
scene.add(hummingbirdRoot);

const companionsRoot = new THREE.Group();
companionsRoot.name = 'CompanionsRoot';
scene.add(companionsRoot);

const butterfliesRoot = new THREE.Group();
butterfliesRoot.name = 'ButterfliesRoot';
scene.add(butterfliesRoot);

// Lifecycle
const lifeCycle = new HummingbirdLifeCycle({
  hoverStandOff: 0.4,
  minFlowerClearance: 0.28,
  companionCount: 3,
});

// State
const loader = new GLTFLoader();

let activeCameraPreset = 'overview';
let cameraTransitionActive = false;
let userTookCameraControl = false;
let lastCameraHint = 'default';

const desiredCamPos = new THREE.Vector3();
const desiredCamTarget = new THREE.Vector3();
const tourHintPos = new THREE.Vector3();
const tourHintTarget = new THREE.Vector3();

let birdTemplateSource = null;
let birdClips = [];
let hummingbirdMixer = null;
let hummingbirdActions = [];
let proceduralWings = null;
let companionVisuals = [];
let butterflyRigs = [];
let grassWindMaterial = null;
let isDisposed = false;

const butterflyTmpPos = new THREE.Vector3();
const butterflyTmpNext = new THREE.Vector3();

// Safe animation delta
function safeDelta(dt) {
  if (!Number.isFinite(dt) || dt < 0) return 0;
  return Math.min(dt, 0.1);
}

// HUD
function formatHudStatus(label) {
  const bloomInfo =
    lifeCycle.anchors.length > 0
      ? `  | Flower ${lifeCycle.currentFlowerIndex + 1}/${lifeCycle.anchors.length}`
      : '';

  const activeCompanions = lifeCycle.getActiveCompanionCount();
  const friendInfo = activeCompanions > 0 ? ` · ${activeCompanions} Friends` : '';

  return `${label}${bloomInfo}${friendInfo}`;
}

function syncHudState() {
  if (stageBadge) {
    stageBadge.textContent = formatHudStatus(lifeCycle.getStageLabel());
  }

  const activeFriends = lifeCycle.getActiveCompanionCount();

  for (const btn of actionButtons) {
    const action = btn.dataset.directorAction;
    const isRunning = lifeCycle.activeDirectorAction === action;

    btn.classList.toggle('is-running', isRunning);
    btn.classList.toggle('is-active', isRunning);

    if (action === DIRECTOR_ACTIONS.MEET_COMPANIONS) {
      btn.setAttribute('aria-pressed', String(activeFriends > 0 || isRunning));
    } else {
      btn.setAttribute('aria-pressed', String(isRunning));
    }
  }

  if (autoCycleBtn) {
    const isAuto = lifeCycle.controlMode === CONTROL_MODES.AUTO;
    autoCycleBtn.classList.toggle('is-active', isAuto);
    autoCycleBtn.setAttribute('aria-pressed', String(isAuto));
  }

  if (playPauseBtn) {
    playPauseBtn.textContent = lifeCycle.paused ? 'Resume' : 'Pause';
    playPauseBtn.setAttribute('aria-pressed', String(lifeCycle.paused));
  }
}

lifeCycle.onStageChange = syncHudState;
lifeCycle.onModeChange = syncHudState;
lifeCycle.onCompanionsChange = syncHudState;

function setLoadingMessage(text) {
  if (loadingMessage) loadingMessage.textContent = text;
}

function hideLoadingOverlay() {
  if (loadingOverlay) loadingOverlay.hidden = true;
}

function showErrorOverlay(message) {
  if (loadingOverlay) loadingOverlay.hidden = true;
  if (errorMessage) errorMessage.textContent = message;
  if (errorOverlay) errorOverlay.hidden = false;
}

function enableShadows(object, { cast = true, receive = true } = {}) {
  object.traverse((node) => {
    if (node.isMesh) {
      node.castShadow = cast;
      node.receiveShadow = receive;
    }
  });
}

/**
 * Normalize static models.
 * This version intentionally flattens meshes and is used for
 * static assets such as the garden and flowers.
 */
function normalizeModel(
  modelScene,
  { targetMaxSize = 1.6, groundToZero = true, castShadow = true, receiveShadow = true } = {}
) {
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

  wrapper.updateMatrixWorld(true);

  const collapsed = new THREE.Group();
  const meshes = [];

  wrapper.traverse((node) => {
    if (node.isMesh && node.geometry) {
      meshes.push(node);
    }
  });

  for (const mesh of meshes) {
    const bakedGeo = mesh.geometry.clone();
    bakedGeo.applyMatrix4(mesh.matrixWorld);
    bakedGeo.computeVertexNormals();

    const bakedMesh = new THREE.Mesh(bakedGeo, mesh.material);
    bakedMesh.name = mesh.name || 'CollapsedMesh';
    bakedMesh.castShadow = castShadow;
    bakedMesh.receiveShadow = receiveShadow;

    collapsed.add(bakedMesh);
  }

  return collapsed.children.length > 0 ? collapsed : wrapper;
}

/**
 * Normalize animated models without flattening their hierarchy.
 *
 * Animation tracks in a GLTF may target parent groups as well as
 * individual meshes. Keeping the original hierarchy allows the
 * AnimationMixer to resolve those tracks correctly.
 */
function normalizeAnimatedModel(
  modelScene,
  { targetMaxSize = 1.6, groundToZero = true, castShadow = true, receiveShadow = true } = {}
) {
  const wrapper = new THREE.Group();
  wrapper.name = 'AnimatedModelNormalizedWrapper';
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

  // Preserve every original node and parent-child relationship.
  enableShadows(wrapper, {
    cast: castShadow,
    receive: receiveShadow,
  });

  wrapper.updateMatrixWorld(true);

  return wrapper;
}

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

    normalizedBird.position.x -= center.x;
    normalizedBird.position.y -= center.y;
    normalizedBird.position.z -= center.z + size.z * 0.16;
  }

  pivot.add(normalizedBird);
  return pivot;
}

function extractFlowerAnchors(root) {
  root.updateMatrixWorld(true);

  const rootBox = new THREE.Box3().setFromObject(root);

  if (rootBox.isEmpty()) return [];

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

    if (center.y >= rootBox.min.y + rootSize.y * 0.55) {
      candidateMeshes.push({ node, box, center, size });
    }
  });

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
        source: 'primary',
        clearanceRadius: 0.25,
        position,
        normal,
        dwellSeconds: 3.4 + (idx % 2) * 0.6,
      };
    });
  }

  const rimY = rootBox.max.y - rootSize.y * 0.12;
  const spanX = Math.max(rootSize.x * 0.34, 0.36);
  const frontZ = Math.max(rootSize.z * 0.28, 0.16);

  return [
    {
      id: 'bloom_white_left',
      source: 'primary',
      clearanceRadius: 0.25,
      position: new THREE.Vector3(
        rootCenter.x - spanX,
        rimY + 0.03,
        rootCenter.z + frontZ * 0.7
      ),
      normal: new THREE.Vector3(-0.38, 0.32, 0.87).normalize(),
      dwellSeconds: 3.4,
    },
    {
      id: 'bloom_purple_center',
      source: 'primary',
      clearanceRadius: 0.25,
      position: new THREE.Vector3(
        rootCenter.x,
        rimY + 0.11,
        rootCenter.z + frontZ * 1.15
      ),
      normal: new THREE.Vector3(0.0, 0.38, 0.92).normalize(),
      dwellSeconds: 3.8,
    },
    {
      id: 'bloom_pink_right',
      source: 'primary',
      clearanceRadius: 0.25,
      position: new THREE.Vector3(
        rootCenter.x + spanX,
        rimY + 0.05,
        rootCenter.z + frontZ * 0.75
      ),
      normal: new THREE.Vector3(0.38, 0.32, 0.87).normalize(),
      dwellSeconds: 3.4,
    },
  ];
}

/**
 * Instanced ranunculus ring.
 */
function buildInstancedRanunculusRing(normalizedFlowersRoot, primaryAnchors) {
  flowerClustersRoot.clear();

  const clusterAnchors = [];
  const sourceMeshes = [];

  normalizedFlowersRoot.traverse((node) => {
    if (node.isMesh && node.geometry && node.material) {
      sourceMeshes.push(node);
    }
  });

  if (sourceMeshes.length === 0) return clusterAnchors;

  const rootBox = new THREE.Box3().setFromObject(normalizedFlowersRoot);
  const rootHeight = Math.max(rootBox.max.y - rootBox.min.y, 0.4);

  const ringCount = 10;
  const radiusX = 1.48;
  const radiusZ = 1.28;

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  const tintPalette = [
    0xfff6f9,
    0xffe4ec,
    0xf2e3ff,
    0xfff3d6,
    0xffece0,
  ];

  const instancedMeshes = sourceMeshes.map((src) => {
    const inst = new THREE.InstancedMesh(src.geometry, src.material, ringCount);

    inst.castShadow = true;
    inst.receiveShadow = true;
    inst.name = `RanunculusInstance_${src.name || 'Part'}`;

    flowerClustersRoot.add(inst);
    return inst;
  });

  for (let i = 0; i < ringCount; i++) {
    const t = i / ringCount;
    const angle = t * Math.PI * 2 + 0.32;

    const jitterR = 0.88 + ((i * 37) % 19) * 0.014;

    const x = Math.cos(angle) * radiusX * jitterR;
    const z = Math.sin(angle) * radiusZ * jitterR;

    const scale = 0.56 + ((i * 13) % 7) * 0.045;
    const yaw = -angle + Math.PI * 0.5 + (((i % 3) - 1) * 0.22);

    dummy.position.set(x, 0, z);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.setScalar(scale);
    dummy.updateMatrix();

    for (const inst of instancedMeshes) {
      inst.setMatrixAt(i, dummy.matrix);

      color.setHex(tintPalette[i % tintPalette.length]);
      inst.setColorAt(i, color);
    }

    if (i % 2 === 0) {
      const radialDir = new THREE.Vector3(x, 0, z).normalize();

      const normal = new THREE.Vector3(
        radialDir.x * 0.65,
        0.48,
        radialDir.z * 0.65
      ).normalize();

      clusterAnchors.push({
        id: `cluster_bloom_${clusterAnchors.length}`,
        source: 'cluster',
        clearanceRadius: 0.29,
        position: new THREE.Vector3(
          x,
          rootHeight * scale * 0.78 + 0.08,
          z
        ),
        normal,
        dwellSeconds: 2.5,
      });
    }
  }

  for (const inst of instancedMeshes) {
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  }

  return primaryAnchors.length > 0 ? clusterAnchors : [];
}

/**
 * Instanced grass with wind.
 */
function buildInstancedGrass(anchors) {
  grassRoot.clear();

  const bladeGeo = new THREE.ConeGeometry(0.022, 0.22, 3, 2, true);
  bladeGeo.translate(0, 0.11, 0);

  const grassMat = new THREE.MeshStandardMaterial({
    color: 0x7cb363,
    roughness: 0.85,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });

  grassMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = { value: 0 };
    grassWindMaterial = shader;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uTime;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vec4 grassWorldPos = vec4(transformed, 1.0);
         #ifdef USE_INSTANCING
           grassWorldPos = instanceMatrix * grassWorldPos;
         #endif
         float tipFactor = clamp(position.y / 0.22, 0.0, 1.0);
         float gust = sin(uTime * 1.9 + grassWorldPos.x * 2.4 + grassWorldPos.z * 1.7) * 0.032;
         transformed.x += gust * tipFactor * tipFactor;
         transformed.z += cos(uTime * 1.45 + grassWorldPos.z * 2.1) * 0.018 * tipFactor * tipFactor;`
      );
  };

  const count = 260;

  const grassMesh = new THREE.InstancedMesh(bladeGeo, grassMat, count);
  grassMesh.receiveShadow = true;
  grassMesh.name = 'GardenGrassTufts';

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  const palette = [
    0x6ca358,
    0x7fb866,
    0x5c914b,
    0x90c472,
  ];

  let idx = 0;

  for (const anchor of anchors) {
    for (let k = 0; k < 14 && idx < count; k++) {
      const a = (k / 14) * Math.PI * 2 + idx * 0.37;
      const r = 0.14 + ((k * 7) % 10) * 0.025;

      dummy.position.set(
        anchor.position.x + Math.cos(a) * r,
        0.002,
        anchor.position.z + Math.sin(a) * r
      );

      dummy.rotation.set(
        Math.sin(idx) * 0.12,
        a,
        Math.cos(idx) * 0.14
      );

      const s = 0.65 + ((idx * 17) % 9) * 0.08;

      dummy.scale.set(
        s,
        s * (0.8 + (k % 3) * 0.25),
        s
      );

      dummy.updateMatrix();

      grassMesh.setMatrixAt(idx, dummy.matrix);

      color.setHex(palette[idx % palette.length]);
      grassMesh.setColorAt(idx, color);

      idx++;
    }
  }

  while (idx < count) {
    const angle = idx * 2.39996323;
    const radius = 0.65 + Math.sqrt(Math.max(0, idx - 40) / count) * 1.95;

    dummy.position.set(
      Math.cos(angle) * radius,
      0.002,
      Math.sin(angle) * radius
    );

    dummy.rotation.set(
      0,
      angle,
      (idx % 5 - 2) * 0.05
    );

    const s = 0.6 + ((idx * 11) % 10) * 0.085;

    dummy.scale.set(
      s,
      s * (0.75 + (idx % 4) * 0.18),
      s
    );

    dummy.updateMatrix();

    grassMesh.setMatrixAt(idx, dummy.matrix);

    color.setHex(palette[idx % palette.length]);
    grassMesh.setColorAt(idx, color);

    idx++;
  }

  grassMesh.instanceMatrix.needsUpdate = true;

  if (grassMesh.instanceColor) {
    grassMesh.instanceColor.needsUpdate = true;
  }

  grassRoot.add(grassMesh);
}

// Fallback hummingbird
function createFallbackHummingbird(tintHex = 0x1e8f6b) {
  const group = new THREE.Group();

  const bodyMat = new THREE.MeshStandardMaterial({
    color: tintHex,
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

  const body = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.038, 0.1, 6, 12),
    bodyMat
  );

  body.rotation.x = Math.PI / 2;
  group.add(body);

  const beak = new THREE.Mesh(
    new THREE.ConeGeometry(0.01, 0.095, 8),
    bodyMat
  );

  beak.rotation.x = Math.PI / 2;
  beak.position.set(0, 0.005, 0.098);
  group.add(beak);

  const leftWing = new THREE.Mesh(
    new THREE.BoxGeometry(0.14, 0.007, 0.048),
    wingMat
  );

  leftWing.position.set(-0.075, 0.018, 0.01);
  group.add(leftWing);

  const rightWing = new THREE.Mesh(
    new THREE.BoxGeometry(0.14, 0.007, 0.048),
    wingMat
  );

  rightWing.position.set(0.075, 0.018, 0.01);
  group.add(rightWing);

  enableShadows(group);

  return { group, leftWing, rightWing };
}

function applySubtleTint(root, hueShift, saturationBoost = 1.08) {
  root.traverse((node) => {
    if (!node.isMesh || !node.material) return;

    const mats = Array.isArray(node.material)
      ? node.material
      : [node.material];

    const cloned = mats.map((m) => {
      const copy = m.clone();

      if (copy.color) {
        copy.color.offsetHSL(
          hueShift,
          (saturationBoost - 1) * 0.25,
          0
        );
      }

      return copy;
    });

    node.material = Array.isArray(node.material)
      ? cloned
      : cloned[0];
  });
}

// Companion visuals
function buildCompanionVisuals() {
  disposeCompanionVisuals();

  const hues = [0.09, -0.14];

  companionVisuals = lifeCycle.companions.map((comp, idx) => {
    const root = new THREE.Group();
    root.visible = false;

    companionsRoot.add(root);

    let mixer = null;
    let actions = [];
    let wings = null;

    if (birdTemplateSource) {
      const cloned = SkeletonUtils.clone(birdTemplateSource);

      cloned.scale.multiplyScalar(comp.scaleFactor);

      applySubtleTint(cloned, hues[idx % hues.length]);
      enableShadows(cloned);

      root.add(cloned);

      if (birdClips.length > 0) {
        mixer = new THREE.AnimationMixer(cloned);

        actions = birdClips.map((clip) => {
          const action = mixer.clipAction(clip);

          action.enabled = true;
          action.setLoop(THREE.LoopRepeat, Infinity);
          action.clampWhenFinished = false;
          action.play();

          action.time = comp.wingPhaseOffset;

          return action;
        });
      }
    } else {
      const fallback = createFallbackHummingbird(
        idx === 0 ? 0x3ba39c : 0xc46d5e
      );

      fallback.group.scale.setScalar(comp.scaleFactor);
      root.add(fallback.group);

      wings = {
        left: fallback.leftWing,
        right: fallback.rightWing,
        phase: comp.wingPhaseOffset * 12,
      };
    }

    return {
      comp,
      root,
      mixer,
      actions,
      wings,
    };
  });
}

function disposeCompanionVisuals() {
  for (const entry of companionVisuals) {
    entry.mixer?.stopAllAction();

    entry.root.traverse((node) => {
      if (node.isMesh) {
        const mats = Array.isArray(node.material)
          ? node.material
          : [node.material];

        for (const m of mats) {
          m?.dispose?.();
        }
      }
    });

    companionsRoot.remove(entry.root);
  }

  companionVisuals = [];
}

// Realistic butterflies & moth flight rigs (cairns_birdwing.glb + nine_spotted_moth.glb)
async function buildButterflyFlock() {
  butterflyRigs = [];
  butterfliesRoot.clear();

  const specs = [
    {
      path: ASSET_PATHS.cairnsBirdwing,
      name: 'CairnsBirdwing_1',
      targetMaxSize: 0.22,
      scale: 1.0,
      phase: 0.0,
      speed: 0.42,
      radiusX: 1.08,
      radiusZ: 0.88,
      baseY: 1.24,
      bobAmp: 0.14,
      timeScale: 1.15,
    },
    {
      path: ASSET_PATHS.cairnsBirdwing,
      name: 'CairnsBirdwing_2',
      targetMaxSize: 0.22,
      scale: 0.88,
      phase: 2.2,
      speed: 0.36,
      radiusX: 1.32,
      radiusZ: 1.04,
      baseY: 1.44,
      bobAmp: 0.17,
      timeScale: 1.06,
    },
    {
      path: ASSET_PATHS.nineSpottedMoth,
      name: 'NineSpottedMoth_1',
      targetMaxSize: 0.18,
      scale: 1.0,
      phase: 4.3,
      speed: 0.52,
      radiusX: 0.92,
      radiusZ: 1.12,
      baseY: 1.12,
      bobAmp: 0.12,
      timeScale: 1.38,
    },
  ];

  const loadedTemplates = new Map();

  for (const spec of specs) {
    let template = loadedTemplates.get(spec.path);

    if (!template) {
      try {
        const gltf = await loadGltf(spec.path);
        const normalized = normalizeAnimatedModel(gltf.scene, {
          targetMaxSize: spec.targetMaxSize,
          groundToZero: false,
          castShadow: true,
          receiveShadow: false,
        });
        template = {
          scene: normalized,
          clip: gltf.animations?.[0] ?? null,
        };
        loadedTemplates.set(spec.path, template);
      } catch (_err) {
        loadedTemplates.set(spec.path, null);
        continue;
      }
    }

    if (!template) continue;

    const root = new THREE.Group();
    root.name = spec.name;

    const cloned = SkeletonUtils.clone(template.scene);
    cloned.rotation.y = Math.PI;
    cloned.scale.multiplyScalar(spec.scale);
    root.add(cloned);
    butterfliesRoot.add(root);

    let mixer = null;
    let action = null;

    if (template.clip) {
      mixer = new THREE.AnimationMixer(cloned);
      action = mixer.clipAction(template.clip);
      action.enabled = true;
      action.paused = false;
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.clampWhenFinished = false;
      action.time = spec.phase * 0.7;
      action.play();
    }

    butterflyRigs.push({
      root,
      mixer,
      action,
      phase: spec.phase,
      speed: spec.speed,
      radiusX: spec.radiusX,
      radiusZ: spec.radiusZ,
      baseY: spec.baseY,
      bobAmp: spec.bobAmp,
      timeScale: spec.timeScale,
    });
  }
}

function updateButterflyFlock(dt) {
  if (butterflyRigs.length === 0) return;

  const bDt = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.05) : 0.016;
  const stepDt = lifeCycle.paused ? bDt * 0.35 : bDt;
  const center = lifeCycle.config.boundsCenter;
  const minY = Math.max(lifeCycle.config.boundsMinY, 0.45);
  const maxY = Math.min(lifeCycle.config.boundsMaxY, 2.2);

  for (const b of butterflyRigs) {
    b.phase = (b.phase + stepDt * b.speed) % (Math.PI * 2000);
    const t = b.phase;
    const tNext = t + 0.06;

    butterflyTmpPos.set(
      center.x + Math.cos(t) * b.radiusX,
      THREE.MathUtils.clamp(b.baseY + Math.sin(t * 2.1) * b.bobAmp, minY, maxY),
      center.z + Math.sin(t) * b.radiusZ
    );

    butterflyTmpNext.set(
      center.x + Math.cos(tNext) * b.radiusX,
      THREE.MathUtils.clamp(b.baseY + Math.sin(tNext * 2.1) * b.bobAmp, minY, maxY),
      center.z + Math.sin(tNext) * b.radiusZ
    );

    b.root.position.copy(butterflyTmpPos);
    b.root.lookAt(butterflyTmpNext);

    if (b.mixer && b.action) {
      b.action.enabled = true;
      b.action.paused = false;
      b.action.timeScale = lifeCycle.paused ? b.timeScale * 0.35 : b.timeScale;
      if (!b.action.isRunning()) {
        b.action.reset();
        b.action.setLoop(THREE.LoopRepeat, Infinity);
        b.action.play();
      }
      b.mixer.update(stepDt);
    }
  }
}

function loadGltf(url) {
  return new Promise((resolve, reject) => {
    loader.load(url, resolve, undefined, reject);
  });
}

// Director actions
function triggerDirectorAction(action) {
  userTookCameraControl = false;

  if (action === DIRECTOR_ACTIONS.MEET_COMPANIONS) {
    if (
      lifeCycle.activeDirectorAction === DIRECTOR_ACTIONS.MEET_COMPANIONS ||
      lifeCycle.getActiveCompanionCount() > 0
    ) {
      lifeCycle.dismissCompanions();
      lifeCycle.setControlMode(CONTROL_MODES.AUTO);
      syncHudState();
      return;
    }
  }

  lifeCycle.triggerAction(action, {
    flowerIndex: lifeCycle.currentFlowerIndex,
    preferCluster:
      action === DIRECTOR_ACTIONS.SIP_NECTAR &&
      lifeCycle.clusterAnchors.length > 0,
  });

  cameraTransitionActive = true;
  syncHudState();
}

for (const btn of actionButtons) {
  btn.addEventListener('click', () => {
    const action = btn.dataset.directorAction;

    if (action) {
      playSceneAudio(action); // Play corresponding audio
      triggerDirectorAction(action);
    }
  });
}

nextFlowerBtn?.addEventListener('click', () => {
  lifeCycle.cycleFlower(1);
  syncHudState();
});

autoCycleBtn?.addEventListener('click', () => {
  userTookCameraControl = false;

  lifeCycle.setControlMode(CONTROL_MODES.AUTO);
  cameraTransitionActive = true;

  syncHudState();
});

// Camera presets
function setCameraPreset(presetName) {
  if (!CAMERA_PRESETS[presetName]) return;
  activeCameraPreset = presetName;
  userTookCameraControl = false;
  cameraTransitionActive = true;

  // Release any Director camera lock so Overview / Hummingbird / Flowers actually take effect
  if (lifeCycle.preferredCameraMode !== 'default') {
    lifeCycle.preferredCameraMode = 'default';
    lastCameraHint = 'default';
  }

  for (const btn of presetButtons) {
    const isMatch = btn.dataset.cameraPreset === presetName;
    btn.classList.toggle('is-active', isMatch);
    btn.setAttribute('aria-pressed', String(isMatch));
  }

  if (presetName === 'overview') {
    desiredCamPos.set(0, 1.55, 3.6);
    desiredCamTarget.set(0, 0.9, 0);
  } else if (presetName === 'flowers') {
    const box = new THREE.Box3().setFromObject(flowersRoot);
    const center = box.isEmpty() ? CAMERA_PRESETS.flowers.target : box.getCenter(new THREE.Vector3());
    desiredCamTarget.copy(center);
    desiredCamPos.copy(center).add(new THREE.Vector3(0.85, 0.45, 1.35));
  } else if (presetName === 'hummingbird') {
    const focus = lifeCycle.getFocusTarget(new THREE.Vector3());
    desiredCamTarget.copy(focus);
    desiredCamPos.copy(focus).add(CAMERA_PRESETS.hummingbird.offset);
  }
}

playPauseBtn?.addEventListener('click', () => {
  lifeCycle.togglePaused();
  syncHudState();
});

for (const btn of presetButtons) {
  btn.addEventListener('click', () => {
    setCameraPreset(btn.dataset.cameraPreset);
  });
}

// Manual camera control
controls.addEventListener('start', () => {
  cameraTransitionActive = false;
  userTookCameraControl = true;
});

// Resize
function handleResize() {
  if (isDisposed) return;

  const width = container.clientWidth || window.innerWidth;
  const height = container.clientHeight || window.innerHeight;

  camera.aspect = width / Math.max(height, 1);
  camera.updateProjectionMatrix();

  renderer.setSize(width, height);
}

window.addEventListener('resize', handleResize);

// Asset loading
async function initScene() {
  try {
    setLoadingMessage('Loading fairytale garden backdrop…');

    try {
      const gardenGltf = await loadGltf(ASSET_PATHS.garden);

      const normalizedGarden = normalizeModel(gardenGltf.scene, {
        targetMaxSize: 13.5,
        groundToZero: false,
        castShadow: false,
        receiveShadow: true,
      });

      const gBox = new THREE.Box3().setFromObject(normalizedGarden);

      if (!gBox.isEmpty()) {
        normalizedGarden.position.y -= gBox.min.y + 0.42;
      }

      gardenShellRoot.add(normalizedGarden);
    } catch (_gardenError) {
      // Optional backdrop.
    }

    setLoadingMessage('Loading ranunculus flowers…');

    const flowersGltf = await loadGltf(ASSET_PATHS.flowers);

    const normalizedFlowers = normalizeModel(flowersGltf.scene, {
      targetMaxSize: 1.55,
      groundToZero: true,
      castShadow: true,
      receiveShadow: true,
    });

    flowersRoot.add(normalizedFlowers);

    const rootBox = new THREE.Box3().setFromObject(flowersRoot);

    if (!rootBox.isEmpty()) {
      const center = rootBox.getCenter(new THREE.Vector3());

      lifeCycle.config.boundsCenter.set(
        center.x,
        center.y + 0.12,
        center.z
      );

      lifeCycle.config.boundsMinY = Math.max(
        rootBox.min.y + 0.28,
        0.36
      );

      lifeCycle.config.boundsMaxY = rootBox.max.y + 0.72;
    }

    const primaryAnchors = extractFlowerAnchors(flowersRoot);

    const clusterAnchors = buildInstancedRanunculusRing(
      flowersRoot,
      primaryAnchors
    );

    lifeCycle.setAnchors({
      primary: primaryAnchors,
      clusters: clusterAnchors,
    });

    buildInstancedGrass(lifeCycle.anchors);

    setLoadingMessage('Loading hummingbird…');

    try {
      const birdGltf = await loadGltf(ASSET_PATHS.hummingbird);

      // IMPORTANT:
      // Use normalizeAnimatedModel for the hummingbird.
      // Do not flatten its meshes: GLTF animation tracks need
      // the original node hierarchy to animate the wings.
      const normalizedBird = normalizeAnimatedModel(birdGltf.scene, {
        targetMaxSize: 0.26,
        groundToZero: false,
        castShadow: true,
        receiveShadow: true,
      });

      const pivotedBird = prepareHummingbirdPivot(normalizedBird);

      hummingbirdRoot.add(pivotedBird);

      birdTemplateSource = pivotedBird;

      if (birdGltf.animations && birdGltf.animations.length > 0) {
        const preferred = birdGltf.animations.filter((a) =>
          /wing|flap|fly|hover/i.test(a.name)
        );

        birdClips = preferred.length > 0
          ? preferred
          : [birdGltf.animations[0]];

        hummingbirdMixer = new THREE.AnimationMixer(pivotedBird);

        hummingbirdActions = birdClips.map((clip) => {
          const action = hummingbirdMixer.clipAction(clip);

          action.enabled = true;
          action.setLoop(THREE.LoopRepeat, Infinity);
          action.clampWhenFinished = false;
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
          proceduralWings = {
            nodes: wingNodes,
            phase: 0,
          };
        }
      }
    } catch (_birdError) {
      const fallback = createFallbackHummingbird(0x1e8f6b);

      hummingbirdRoot.add(fallback.group);

      proceduralWings = {
        left: fallback.leftWing,
        right: fallback.rightWing,
        phase: 0,
      };
    }

    buildCompanionVisuals();

    setLoadingMessage('Loading butterflies and moth…');
    await buildButterflyFlock();

    syncHudState();
    hideLoadingOverlay();

    setCameraPreset('overview');
    cameraTransitionActive = false;
  } catch (err) {
    showErrorOverlay(
      `Failed to load ${ASSET_PATHS.flowers}: ${err?.message || 'Check file path and local server.'
      }`
    );
  }
}

// Render loop
const clock = new THREE.Clock();

const tmpFocus = new THREE.Vector3();
const tmpDelta = new THREE.Vector3();
const tmpNormal = new THREE.Vector3();

function updateCameraChoreography(dt) {
  dt = safeDelta(dt);

  if (userTookCameraControl) return;

  const hint = lifeCycle.preferredCameraMode;

  if (hint !== lastCameraHint) {
    lastCameraHint = hint;
    cameraTransitionActive = true;
  }

  lifeCycle.getFocusTarget(tmpFocus);

  if (
    !Number.isFinite(tmpFocus.x) ||
    !Number.isFinite(tmpFocus.y) ||
    !Number.isFinite(tmpFocus.z)
  ) {
    return;
  }

  if (hint === 'macro' && lifeCycle.anchors.length > 0) {
    const anchor = lifeCycle.anchors[lifeCycle.currentFlowerIndex];

    if (
      anchor?.position &&
      anchor?.normal &&
      Number.isFinite(anchor.position.x) &&
      Number.isFinite(anchor.position.y) &&
      Number.isFinite(anchor.position.z)
    ) {
      tmpNormal.copy(anchor.normal).normalize();

      desiredCamTarget
        .copy(anchor.position)
        .lerp(lifeCycle.position, 0.45);

      desiredCamPos
        .copy(desiredCamTarget)
        .addScaledVector(tmpNormal, 0.68)
        .add(new THREE.Vector3(0.14, 0.14, 0.12));

      camera.position.lerp(
        desiredCamPos,
        1 - Math.exp(-dt * 3.8)
      );

      controls.target.lerp(
        desiredCamTarget,
        1 - Math.exp(-dt * 5.2)
      );

      return;
    }
  }

  if (
    lifeCycle.stage === LIFE_STAGES.CIRCULAR_TOUR ||
    hint === 'bird_panorama' ||
    hint === 'orbit'
  ) {
    const tourHint = lifeCycle.getCircularTourCameraHint(
      tourHintPos,
      tourHintTarget
    );

    if (
      tourHint?.position &&
      tourHint?.lookTarget &&
      Number.isFinite(tourHint.position.x) &&
      Number.isFinite(tourHint.position.y) &&
      Number.isFinite(tourHint.position.z)
    ) {
      desiredCamPos.copy(tourHint.position);
      desiredCamTarget.copy(tourHint.lookTarget);

      camera.position.lerp(
        desiredCamPos,
        1 - Math.exp(-dt * 5.4)
      );

      controls.target.lerp(
        desiredCamTarget,
        1 - Math.exp(-dt * 6.8)
      );

      return;
    }
  }

  if (hint === 'group') {
    desiredCamTarget.copy(tmpFocus);

    desiredCamPos
      .copy(tmpFocus)
      .add(new THREE.Vector3(0.25, 0.55, 2.25));

    camera.position.lerp(
      desiredCamPos,
      1 - Math.exp(-dt * 3.2)
    );

    controls.target.lerp(
      desiredCamTarget,
      1 - Math.exp(-dt * 4.8)
    );

    return;
  }

  if (activeCameraPreset === 'hummingbird') {
    desiredCamTarget.lerp(
      tmpFocus,
      1 - Math.exp(-dt * 6)
    );

    if (cameraTransitionActive) {
      desiredCamPos
        .copy(tmpFocus)
        .add(CAMERA_PRESETS.hummingbird.offset);

      camera.position.lerp(
        desiredCamPos,
        1 - Math.exp(-dt * 4.5)
      );

      controls.target.lerp(
        desiredCamTarget,
        1 - Math.exp(-dt * 6)
      );

      if (
        camera.position.distanceToSquared(desiredCamPos) < 0.0004 &&
        controls.target.distanceToSquared(desiredCamTarget) < 0.0004
      ) {
        cameraTransitionActive = false;
      }
    } else {
      tmpDelta.subVectors(tmpFocus, controls.target);

      camera.position.addScaledVector(
        tmpDelta,
        1 - Math.exp(-dt * 6)
      );

      controls.target.lerp(
        tmpFocus,
        1 - Math.exp(-dt * 6)
      );
    }
  } else if (cameraTransitionActive) {
    camera.position.lerp(
      desiredCamPos,
      1 - Math.exp(-dt * 4.5)
    );

    controls.target.lerp(
      desiredCamTarget,
      1 - Math.exp(-dt * 5.5)
    );

    if (
      camera.position.distanceToSquared(desiredCamPos) < 0.0004 &&
      controls.target.distanceToSquared(desiredCamTarget) < 0.0004
    ) {
      cameraTransitionActive = false;
    }
  }
}

function animate() {
  if (isDisposed) return;

  requestAnimationFrame(animate);

  const dt = Math.min(Math.max(clock.getDelta(), 0.001), 0.05);
  const elapsed = clock.elapsedTime;

  // Grass wind
  if (grassWindMaterial?.uniforms?.uTime) {
    grassWindMaterial.uniforms.uTime.value =
      lifeCycle.paused ? elapsed * 0.25 : elapsed;
  }

  // Lifecycle update
  lifeCycle.update(dt);

  // Butterflies & moth continuous flight
  updateButterflyFlock(dt);

  // Hummingbird movement
  hummingbirdRoot.position.copy(lifeCycle.position);
  hummingbirdRoot.quaternion.copy(lifeCycle.quaternion);

  const wingDt = lifeCycle.paused ? dt * 0.25 : dt;
  const wingScale = lifeCycle.paused ? 0.25 : 1.0;

  // Advance the original GLTF animation continuously.
  if (hummingbirdMixer) {
    for (const action of hummingbirdActions) {
      action.enabled = true;
      action.paused = false;
      action.timeScale = wingScale;

      if (!action.isRunning()) {
        action.reset();
        action.setLoop(THREE.LoopRepeat, Infinity);
        action.play();
      }
    }

    hummingbirdMixer.update(wingDt);

    // Refresh animated transforms after mixer updates.
    hummingbirdRoot.updateMatrixWorld(true);
  }

  // Procedural wing fallback.
  if (proceduralWings) {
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

  // Companion updates
  for (const entry of companionVisuals) {
    const { comp, root, mixer, actions, wings } = entry;

    root.visible = comp.active;

    if (!comp.active) continue;

    root.position.copy(comp.position);
    root.quaternion.copy(comp.quaternion);

    if (mixer) {
      for (const action of actions) {
        action.enabled = true;
        action.paused = false;
        action.timeScale = wingScale * 1.04;

        if (!action.isRunning()) {
          action.reset();
          action.setLoop(THREE.LoopRepeat, Infinity);
          action.play();
        }
      }

      mixer.update(wingDt);
      root.updateMatrixWorld(true);
    } else if (wings) {
      wings.phase += wingDt * (lifeCycle.paused ? 15 : 44);

      const flap = Math.sin(wings.phase) *
        (lifeCycle.paused ? 0.22 : 0.55);

      wings.left.rotation.z = flap;
      wings.right.rotation.z = -flap;
    }
  }

  // Camera choreography
  updateCameraChoreography(dt);

  controls.update();
  renderer.render(scene, camera);
}

// Audio setup
const audio = {
  nectar: new Audio("./audio/nectar.m4a"),
  hummingbird: new Audio("./audio/hummingbird.m4a"),
  ambient: new Audio("./audio/ambient.m4a"),
};

Object.values(audio).forEach((sound) => {
  sound.loop = true;
  sound.volume = 0.7;
});

function playSceneAudio(action) {
  // Stop previous sounds
  Object.values(audio).forEach((sound) => {
    sound.pause();
    sound.currentTime = 0;
  });

  if (action === "SIP_NECTAR") {
    audio.nectar.volume = 0.8;
    audio.hummingbird.volume = 0.5;
    audio.nectar.play();
    audio.hummingbird.play();
  } 
  else if (action === "MEET_COMPANIONS") {
    audio.hummingbird.volume = 1.0; // More chirping
    audio.ambient.volume = 0.35;
    audio.hummingbird.play();
    audio.ambient.play();
  } 
  else if (action === "CIRCULAR_TOUR") {
    audio.ambient.volume = 0.8; // Gentle windy music
    audio.hummingbird.volume = 0.25;
    audio.ambient.play();
    audio.hummingbird.play();
  }
}

initScene().then(() => {
  triggerDirectorAction(DIRECTOR_ACTIONS.SIP_NECTAR);
});
animate();