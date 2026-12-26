import * as THREE from 'three';

export const CONTROL_MODES = Object.freeze({
  AUTO: 'AUTO',
  MANUAL: 'MANUAL',
  ASSISTED: 'ASSISTED',
  DIRECTOR: 'DIRECTOR',
});

export const DIRECTOR_ACTIONS = Object.freeze({
  SIP_NECTAR: 'SIP_NECTAR',
  CIRCULAR_TOUR: 'CIRCULAR_TOUR',
  MEET_COMPANIONS: 'MEET_COMPANIONS',
});

export const COMPANION_STATES = Object.freeze({
  ENTERING: 'ENTERING',
  GREETING_DANCE: 'GREETING_DANCE',
  FORAGING: 'FORAGING',
  EXITING: 'EXITING',
});

export const LIFE_STAGES = Object.freeze({
  APPROACHING_FLOWER: 'APPROACHING_FLOWER',
  HOVER_FEEDING: 'HOVER_FEEDING',
  TRANSIT_BETWEEN_FLOWERS: 'TRANSIT_BETWEEN_FLOWERS',
  PATROL_LOOP: 'PATROL_LOOP',
  MANUAL_FLIGHT: 'MANUAL_FLIGHT',
  FLOWER_LOCKED_FEEDING: 'FLOWER_LOCKED_FEEDING',
  SIP_NECTAR: 'SIP_NECTAR',
  CIRCULAR_TOUR: 'CIRCULAR_TOUR',
  MEET_COMPANIONS: 'MEET_COMPANIONS',
});

export const STAGE_LABELS = Object.freeze({
  [LIFE_STAGES.APPROACHING_FLOWER]: 'Approaching Blossom',
  [LIFE_STAGES.HOVER_FEEDING]: 'Nectar Feeding',
  [LIFE_STAGES.TRANSIT_BETWEEN_FLOWERS]: 'Moving to Blossom',
  [LIFE_STAGES.PATROL_LOOP]: 'Garden Patrol',
  [LIFE_STAGES.MANUAL_FLIGHT]: 'Manual Flight',
  [LIFE_STAGES.FLOWER_LOCKED_FEEDING]: 'Flower-Locked Feeding',
  [LIFE_STAGES.SIP_NECTAR]: 'Sipping Nectar',
  [LIFE_STAGES.CIRCULAR_TOUR]: 'Circular Tour',
  [LIFE_STAGES.MEET_COMPANIONS]: 'Meeting Friends',
});

const DEFAULT_CONFIG = Object.freeze({
  approachDuration: 2.2,
  transitDuration: 2.6,
  hoverDuration: 3.4,
  patrolDuration: 6.0,
  sipDuration: 5.8,
  sipApproachFraction: 0.24,
  sipPulseAmplitude: 0.055,
  sipPulseFrequency: 3.2,
  tourDuration: 8.5,
  tourRevolutions: 1.0,
  tourRadiusPadding: 0.42,
  tourAltitudeWave: 0.16,
  tourMinGrassClearance: 0.48,
  companionEncounterDuration: 9.0,
  companionCount: 2,
  blendDuration: 0.58,
  hoverStandOff: 0.36,
  minFlowerClearance: 0.24,
  arcLift: 0.45,
  hoverBobAmplitude: 0.035,
  hoverSwayAmplitude: 0.025,
  turnResponsiveness: 7.5,
  maxBankAngle: 0.42,
  manualSpeed: 1.55,
  manualAcceleration: 8.5,
  manualDamping: 5.5,
  assistLatchRadius: 0.52,
  assistReleaseDeadzone: 0.14,
  assistLockDuration: 4.5,
  boundsCenter: new THREE.Vector3(0, 1.0, 0),
  boundsRadius: 1.85,
  boundsMinY: 0.36,
  boundsMaxY: 2.2,
  boundsPullStrength: 6.0,
});

const DEFAULT_FALLBACK_ANCHORS = [
  { id: 'fallback_0', source: 'primary', position: new THREE.Vector3(-0.7, 0.95, 0.2), normal: new THREE.Vector3(0.3, 0.2, 0.9) },
  { id: 'fallback_1', source: 'primary', position: new THREE.Vector3(0.65, 1.1, -0.15), normal: new THREE.Vector3(-0.35, 0.15, 0.9) },
  { id: 'fallback_2', source: 'primary', position: new THREE.Vector3(0.0, 0.85, 0.65), normal: new THREE.Vector3(0.0, 0.25, 0.95) },
];

function smoothstep(t) {
  const c = THREE.MathUtils.clamp(Number.isFinite(t) ? t : 0, 0, 1);
  return c * c * (3 - 2 * c);
}

function sanitizeDt(dt) {
  if (!Number.isFinite(dt) || dt <= 0) return 0;
  return Math.min(dt, 0.05);
}

function ensureFiniteVector(vec, fallback) {
  if (!Number.isFinite(vec.x) || !Number.isFinite(vec.y) || !Number.isFinite(vec.z)) {
    vec.copy(fallback);
  }
  return vec;
}

function normalizeAnchorItem(item, idx, fallbackSource = 'primary') {
  const position =
    item.position instanceof THREE.Vector3
      ? item.position.clone()
      : new THREE.Vector3(item.position?.x ?? 0, item.position?.y ?? 1, item.position?.z ?? 0);

  const normal =
    item.normal instanceof THREE.Vector3
      ? item.normal.clone()
      : new THREE.Vector3(item.normal?.x ?? 0, item.normal?.y ?? 0.2, item.normal?.z ?? 1);

  if (!Number.isFinite(normal.lengthSq()) || normal.lengthSq() < 1e-6) {
    normal.set(0, 0.2, 1);
  }
  normal.normalize();

  const source = item.source ?? item.kind ?? fallbackSource;
  const clearanceRadius =
    typeof item.clearanceRadius === 'number' && Number.isFinite(item.clearanceRadius)
      ? item.clearanceRadius
      : source === 'cluster'
        ? 0.28
        : 0.24;

  return {
    id: item.id ?? `${source}_blossom_${idx}`,
    source,
    clearanceRadius,
    position,
    normal,
    dwellSeconds: item.dwellSeconds ?? (source === 'cluster' ? 2.4 : 3.4),
  };
}

/**
 * Decoupled choreography, director-action, assisted-perch, and manual-flight controller.
 * Expects flower anchors in normalized scene coordinates:
 *   { id?: string, source?: 'primary'|'cluster', clearanceRadius?: number, position: THREE.Vector3, normal?: THREE.Vector3, dwellSeconds?: number }
 */
export class HummingbirdLifeCycle {
  constructor(config = {}) {
    this.config = {
      ...DEFAULT_CONFIG,
      ...config,
      boundsCenter: config.boundsCenter
        ? config.boundsCenter.clone()
        : DEFAULT_CONFIG.boundsCenter.clone(),
    };

    this.anchors = [];
    this.primaryAnchors = [];
    this.clusterAnchors = [];
    this.currentFlowerIndex = 0;
    this.controlMode = CONTROL_MODES.AUTO;
    this.stage = LIFE_STAGES.PATROL_LOOP;
    this.stageElapsed = 0;
    this.stageDuration = this.config.patrolDuration;
    this.paused = false;

    // Camera framing hint for main.js: 'default' | 'macro' | 'orbit' | 'bird_panorama' | 'group'
    this.preferredCameraMode = 'default';

    // Bird-relative framing metadata for CIRCULAR_TOUR ("partial bird + top-down vision")
    this.circularTourCameraHint = Object.freeze({
      style: 'bird_shoulder_panorama',
      localOffset: new THREE.Vector3(0.06, 0.24, -0.52),
      birdFrameCoverage: 0.24,
      lookAheadDistance: 1.35,
      lookDownBias: -0.34,
      fovHint: 58,
    });

    // One-slot queued director action { action, opts }
    this.queuedAction = null;
    this.activeDirectorAction = null;

    this.position = new THREE.Vector3(0, 1.25, 1.4);
    this.velocity = new THREE.Vector3();
    this.forward = new THREE.Vector3(0, 0, -1);
    this.quaternion = new THREE.Quaternion();

    // Smooth entry blend state on stage/action transitions
    this._blendFromPos = new THREE.Vector3().copy(this.position);
    this._blendFromQuat = new THREE.Quaternion().copy(this.quaternion);
    this._blendElapsed = this.config.blendDuration;
    this._blendDuration = this.config.blendDuration;

    // Normalized manual input vector: x = strafe/right, y = vertical, z = forward/thrust
    this.manualInput = new THREE.Vector3();
    this._lockedAnchorPos = new THREE.Vector3();
    this._lockedLookTarget = new THREE.Vector3();
    this._assistCooldown = 0;

    // Tour parameters
    this._tourStartAngle = 0;
    this._tourRadius = 1.15;
    this._tourBaseY = 1.15;

    // Companion hummingbird state slots
    this.companions = [];
    this._initCompanions(this.config.companionCount);

    this._segmentCurve = null;
    this._hoverAnchorPos = new THREE.Vector3();
    this._hoverLookTarget = new THREE.Vector3();
    this._tmpVecA = new THREE.Vector3();
    this._tmpVecB = new THREE.Vector3();
    this._tmpVecC = new THREE.Vector3();
    this._tmpMat = new THREE.Matrix4();
    this._tmpQuat = new THREE.Quaternion();
    this._bankQuat = new THREE.Quaternion();
    this._lastSamplePos = new THREE.Vector3().copy(this.position);

    this.onStageChange = null;
    this.onModeChange = null;
    this.onCompanionsChange = null;
    this.setAnchors([]);
  }

  _initCompanions(count) {
    this.companions = Array.from({ length: count }, (_, idx) => ({
      id: `companion_${idx}`,
      state: COMPANION_STATES.EXITING,
      active: false,
      position: new THREE.Vector3(0, 1.3, -2.5),
      velocity: new THREE.Vector3(),
      forward: new THREE.Vector3(0, 0, 1),
      quaternion: new THREE.Quaternion(),
      entryOrigin: new THREE.Vector3(idx === 0 ? -1.9 : 1.9, 1.45, -1.4),
      orbitPhase: idx * Math.PI,
      orbitRadius: 0.44 + idx * 0.12,
      flowerIndex: (idx + 1) % Math.max(this.anchors.length, 1),
      stateElapsed: 0,
      wingPhaseOffset: idx * 1.35,
      scaleFactor: idx === 0 ? 0.92 : 0.86,
    }));
  }

  getActiveCompanionCount() {
    return this.companions.filter((c) => c.active).length;
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
  }

  togglePaused() {
    this.setPaused(!this.paused);
    return this.paused;
  }

  /**
   * Returns bird-relative camera offset and look target for CIRCULAR_TOUR:
   * behind-and-above shoulder framing showing wings/tail in the lower frame plus
   * the garden panorama ahead and below.
   */
  getCircularTourCameraHint(outPosition = new THREE.Vector3(), outLookTarget = new THREE.Vector3()) {
    const hint = this.circularTourCameraHint;
    const right = this._tmpVecA.crossVectors(this.forward, THREE.Object3D.DEFAULT_UP);
    if (right.lengthSq() < 1e-5) {
      right.set(1, 0, 0);
    } else {
      right.normalize();
    }
    const up = this._tmpVecB.crossVectors(right, this.forward).normalize();

    outPosition
      .copy(this.position)
      .addScaledVector(this.forward, hint.localOffset.z)
      .addScaledVector(right, hint.localOffset.x)
      .addScaledVector(up, hint.localOffset.y);

    const grassFloor = Math.max(this.config.boundsMinY - 0.08, this.config.tourMinGrassClearance * 0.55);
    if (outPosition.y < grassFloor) {
      outPosition.y = grassFloor;
    }

    outLookTarget
      .copy(this.position)
      .addScaledVector(this.forward, hint.lookAheadDistance)
      .lerp(this.config.boundsCenter, 0.25);
    outLookTarget.y += hint.lookDownBias;

    return {
      mode: 'bird_panorama',
      style: hint.style,
      fovHint: hint.fovHint,
      birdFrameCoverage: hint.birdFrameCoverage,
      position: outPosition,
      lookTarget: outLookTarget,
    };
  }

  /**
   * Triggers a signature director action immediately with smooth entry blending,
   * or queues a one-slot follow-up if { queue: true } is supplied.
   */
  triggerAction(action, opts = {}) {
    if (!Object.values(DIRECTOR_ACTIONS).includes(action)) return false;

    if (opts.queue) {
      this.queuedAction = { action, opts: { ...opts, queue: false } };
      return true;
    }

    this.queuedAction = null;
    if (typeof opts.flowerIndex === 'number' && this.anchors.length > 0) {
      this.currentFlowerIndex =
        ((opts.flowerIndex % this.anchors.length) + this.anchors.length) % this.anchors.length;
    } else if (action === DIRECTOR_ACTIONS.SIP_NECTAR && opts.preferCluster && this.clusterAnchors.length > 0) {
      const clusterStart = this.primaryAnchors.length;
      const offset = Math.floor(Math.random() * this.clusterAnchors.length);
      this.currentFlowerIndex = (clusterStart + offset) % this.anchors.length;
    }

    const prevMode = this.controlMode;
    this.controlMode = CONTROL_MODES.DIRECTOR;
    this.activeDirectorAction = action;
    this.manualInput.set(0, 0, 0);

    if (action === DIRECTOR_ACTIONS.SIP_NECTAR) {
      this._beginSipNectar(opts.duration ?? this.config.sipDuration);
    } else if (action === DIRECTOR_ACTIONS.CIRCULAR_TOUR) {
      this._beginCircularTour(opts.duration ?? this.config.tourDuration);
    } else if (action === DIRECTOR_ACTIONS.MEET_COMPANIONS) {
      this._beginMeetCompanions(opts.duration ?? this.config.companionEncounterDuration);
    }

    if (prevMode !== this.controlMode && typeof this.onModeChange === 'function') {
      this.onModeChange(this.controlMode, this.currentFlowerIndex);
    }
    return true;
  }

  clearQueuedAction() {
    this.queuedAction = null;
  }

  /**
   * Dismisses companions cleanly (sending them through EXITING rather than popping).
   */
  dismissCompanions() {
    for (const comp of this.companions) {
      if (comp.active && comp.state !== COMPANION_STATES.EXITING) {
        comp.state = COMPANION_STATES.EXITING;
        comp.stateElapsed = 0;
      }
    }
  }

  setControlMode(mode) {
    const nextMode = Object.values(CONTROL_MODES).includes(mode) ? mode : CONTROL_MODES.AUTO;
    const modeChanged = this.controlMode !== nextMode;
    this.controlMode = nextMode;

    if (nextMode !== CONTROL_MODES.DIRECTOR) {
      this.activeDirectorAction = null;
      this.queuedAction = null;
      this.preferredCameraMode = 'default';
      this.dismissCompanions();
    }

    if (nextMode === CONTROL_MODES.AUTO) {
      this.manualInput.set(0, 0, 0);
      this._assistCooldown = 0;
      if (this.anchors.length > 0) {
        this._buildApproachCurve(this.anchors[this.currentFlowerIndex]);
        this._enterStage(LIFE_STAGES.APPROACHING_FLOWER, this.config.approachDuration, 'default');
      } else {
        this._enterStage(LIFE_STAGES.PATROL_LOOP, this.config.patrolDuration, 'default');
      }
    } else if (nextMode === CONTROL_MODES.MANUAL) {
      this._assistCooldown = 0;
      this._enterStage(LIFE_STAGES.MANUAL_FLIGHT, Number.POSITIVE_INFINITY, 'default');
    } else if (nextMode === CONTROL_MODES.ASSISTED) {
      this._syncNearestFlowerIndex();
      if (this._isNearAnchor(this.currentFlowerIndex, this.config.assistLatchRadius)) {
        this._latchToFlower(this.currentFlowerIndex);
      } else {
        this._enterStage(LIFE_STAGES.MANUAL_FLIGHT, Number.POSITIVE_INFINITY, 'default');
      }
    }

    if (modeChanged && typeof this.onModeChange === 'function') {
      this.onModeChange(this.controlMode, this.currentFlowerIndex);
    }
  }

  setManualInput(x = 0, y = 0, z = 0) {
    this.manualInput.set(
      THREE.MathUtils.clamp(Number.isFinite(x) ? x : 0, -1, 1),
      THREE.MathUtils.clamp(Number.isFinite(y) ? y : 0, -1, 1),
      THREE.MathUtils.clamp(Number.isFinite(z) ? z : 0, -1, 1)
    );
    if (this.manualInput.lengthSq() > 1) {
      this.manualInput.normalize();
    }
  }

  latchToFlower(index = this.currentFlowerIndex) {
    if (this.anchors.length === 0) return;
    const safeIdx = ((index % this.anchors.length) + this.anchors.length) % this.anchors.length;
    this._latchToFlower(safeIdx);
  }

  cycleFlower(step = 1) {
    if (this.anchors.length === 0) return;
    const nextIdx =
      (((this.currentFlowerIndex + step) % this.anchors.length) + this.anchors.length) %
      this.anchors.length;
    this.currentFlowerIndex = nextIdx;

    if (this.controlMode === CONTROL_MODES.DIRECTOR && this.activeDirectorAction === DIRECTOR_ACTIONS.SIP_NECTAR) {
      this._beginSipNectar(this.config.sipDuration);
      return;
    }

    if (this.controlMode === CONTROL_MODES.AUTO || this.controlMode === CONTROL_MODES.DIRECTOR) {
      this.activeDirectorAction = null;
      this.controlMode = CONTROL_MODES.AUTO;
      this._buildTransitCurve(this.anchors[nextIdx]);
      this._enterStage(LIFE_STAGES.TRANSIT_BETWEEN_FLOWERS, this.config.transitDuration, 'default');
    } else {
      this._latchToFlower(nextIdx);
    }
  }

  releaseFlowerLock() {
    this._assistCooldown = 0.85;
    if (this.controlMode === CONTROL_MODES.AUTO) {
      this.cycleFlower(1);
    } else {
      this._enterStage(LIFE_STAGES.MANUAL_FLIGHT, Number.POSITIVE_INFINITY, 'default');
    }
  }

  getStageLabel() {
    return STAGE_LABELS[this.stage] ?? this.stage;
  }

  getFocusTarget(out = new THREE.Vector3()) {
    if (this.stage === LIFE_STAGES.SIP_NECTAR && this.anchors.length > 0) {
      const anchor = this.anchors[this.currentFlowerIndex];
      return out.copy(anchor.position).lerp(this.position, 0.35);
    }
    if (this.stage === LIFE_STAGES.CIRCULAR_TOUR) {
      const hint = this.getCircularTourCameraHint(this._tmpVecA, out);
      return hint.lookTarget;
    }
    if (this.stage === LIFE_STAGES.MEET_COMPANIONS) {
      out.copy(this.position);
      let count = 1;
      for (const comp of this.companions) {
        if (comp.active) {
          out.add(comp.position);
          count += 1;
        }
      }
      return out.divideScalar(count);
    }
    if (
      (this.stage === LIFE_STAGES.HOVER_FEEDING || this.stage === LIFE_STAGES.FLOWER_LOCKED_FEEDING) &&
      this.anchors.length > 0
    ) {
      const anchor = this.anchors[this.currentFlowerIndex];
      return out.copy(this.position).lerp(anchor.position, 0.45);
    }
    return out.copy(this.position);
  }

  /**
   * Accepts:
   *  - setAnchors(primaryArray, clusterArray)
   *  - setAnchors({ primary, clusters })
   *  - setAnchors(combinedArrayWithSourceTags)
   */
  setAnchors(rawAnchors = [], extraClusterAnchors = []) {
    let primaryInput = [];
    let clusterInput = [];

    if (rawAnchors && !Array.isArray(rawAnchors) && typeof rawAnchors === 'object') {
      primaryInput = Array.isArray(rawAnchors.primary)
        ? rawAnchors.primary
        : Array.isArray(rawAnchors.anchors)
          ? rawAnchors.anchors
          : [];
      clusterInput = Array.isArray(rawAnchors.clusters)
        ? rawAnchors.clusters
        : Array.isArray(rawAnchors.clusterAnchors)
          ? rawAnchors.clusterAnchors
          : [];
    } else if (Array.isArray(rawAnchors)) {
      primaryInput = rawAnchors;
      clusterInput = Array.isArray(extraClusterAnchors) ? extraClusterAnchors : [];
    }

    const combinedRaw = [...primaryInput, ...clusterInput];
    const source = combinedRaw.length > 0 ? combinedRaw : DEFAULT_FALLBACK_ANCHORS;

    this.primaryAnchors = [];
    this.clusterAnchors = [];
    this.anchors = source.map((item, idx) => {
      const defaultSource = idx < primaryInput.length ? 'primary' : 'cluster';
      const normalized = normalizeAnchorItem(item, idx, defaultSource);
      if (normalized.source === 'cluster') {
        this.clusterAnchors.push(normalized);
      } else {
        this.primaryAnchors.push(normalized);
      }
      return normalized;
    });

    let maxExtent = this.config.boundsRadius;
    for (const anchor of this.anchors) {
      const dist = Math.hypot(
        anchor.position.x - this.config.boundsCenter.x,
        anchor.position.z - this.config.boundsCenter.z
      );
      if (Number.isFinite(dist) && dist + 0.55 > maxExtent) {
        maxExtent = dist + 0.55;
      }
    }
    this.config.boundsRadius = THREE.MathUtils.clamp(maxExtent, 1.85, 3.2);

    this.currentFlowerIndex = 0;
    this.reset();
  }

  reset() {
    this.stageElapsed = 0;
    this.velocity.set(0, 0, 0);
    this.manualInput.set(0, 0, 0);
    this.queuedAction = null;
    this.activeDirectorAction = null;
    this.preferredCameraMode = 'default';
    this._assistCooldown = 0;
    this.dismissCompanions();

    if (this.anchors.length === 0) {
      this._enterStage(LIFE_STAGES.PATROL_LOOP, this.config.patrolDuration, 'default');
      return;
    }

    const first = this.anchors[0];
    const startPos = this._computeHoverPoint(first, this._tmpVecA).add(
      new THREE.Vector3(-0.75, 0.35, 0.75)
    );
    this.position.copy(startPos);
    this._lastSamplePos.copy(startPos);
    this._blendFromPos.copy(this.position);
    this._blendFromQuat.copy(this.quaternion);
    this._blendElapsed = this._blendDuration;
    this._applySoftBoundsAndClearance(0.016, false);

    if (this.controlMode === CONTROL_MODES.MANUAL) {
      this._enterStage(LIFE_STAGES.MANUAL_FLIGHT, Number.POSITIVE_INFINITY, 'default');
      return;
    }

    this._buildApproachCurve(first);
    this._enterStage(LIFE_STAGES.APPROACHING_FLOWER, this.config.approachDuration, 'default');
  }

  update(dt) {
    if (this.paused) return this;
    const clampedDt = sanitizeDt(dt);
    if (clampedDt === 0) return this;

    ensureFiniteVector(this.position, this.config.boundsCenter);
    ensureFiniteVector(this.velocity, new THREE.Vector3());
    ensureFiniteVector(this.forward, new THREE.Vector3(0, 0, -1));

    this.stageElapsed += clampedDt;
    if (this._blendElapsed < this._blendDuration) {
      this._blendElapsed = Math.min(this._blendDuration, this._blendElapsed + clampedDt);
    }
    if (this._assistCooldown > 0) {
      this._assistCooldown = Math.max(0, this._assistCooldown - clampedDt);
    }

    if (this.controlMode === CONTROL_MODES.MANUAL) {
      this._updateManualFlight(clampedDt, false);
    } else if (this.controlMode === CONTROL_MODES.ASSISTED) {
      this._updateAssistedMode(clampedDt);
    } else if (this.controlMode === CONTROL_MODES.DIRECTOR) {
      this._updateDirectorMode(clampedDt);
    } else {
      this._updateAutoMode(clampedDt);
    }

    this._applySoftBoundsAndClearance(clampedDt, true);
    this._updateCompanions(clampedDt);
    return this;
  }

  _beginSipNectar(duration) {
    const anchor = this.anchors[this.currentFlowerIndex] ?? DEFAULT_FALLBACK_ANCHORS[0];
    this._computeSipApproachPoint(anchor, this._hoverAnchorPos);
    this._hoverLookTarget.copy(anchor.position);
    this._buildSipCurve(anchor);
    this._enterStage(LIFE_STAGES.SIP_NECTAR, duration, 'macro');
  }

  _beginCircularTour(duration) {
    const center = this.config.boundsCenter;
    const dx = this.position.x - center.x;
    const dz = this.position.z - center.z;
    this._tourStartAngle = Math.atan2(dz, dx);

    let maxAnchorRadius = 0.65;
    for (const anchor of this.anchors) {
      const r = Math.hypot(anchor.position.x - center.x, anchor.position.z - center.z);
      if (r > maxAnchorRadius) maxAnchorRadius = r;
    }

    this._tourRadius = THREE.MathUtils.clamp(
      maxAnchorRadius + this.config.tourRadiusPadding,
      0.85,
      Math.max(1.05, this.config.boundsRadius - 0.12)
    );
    const minSafeY = Math.max(this.config.boundsMinY + 0.18, this.config.tourMinGrassClearance);
    this._tourBaseY = THREE.MathUtils.clamp(
      center.y + 0.34,
      minSafeY,
      this.config.boundsMaxY - 0.12
    );
    this._enterStage(LIFE_STAGES.CIRCULAR_TOUR, duration, 'bird_panorama');
  }

  _beginMeetCompanions(duration) {
    const anchor = this.anchors[this.currentFlowerIndex] ?? DEFAULT_FALLBACK_ANCHORS[0];
    this._computeHoverPoint(anchor, this._hoverAnchorPos);
    this._hoverLookTarget.copy(anchor.position);

    this.companions.forEach((comp, idx) => {
      const side = idx % 2 === 0 ? -1 : 1;
      comp.active = true;
      comp.state = COMPANION_STATES.ENTERING;
      comp.stateElapsed = 0;
      comp.orbitPhase = idx * Math.PI + 0.4;
      comp.flowerIndex = (this.currentFlowerIndex + idx + 1) % Math.max(this.anchors.length, 1);
      comp.entryOrigin.set(
        this.config.boundsCenter.x + side * (this.config.boundsRadius + 0.75),
        THREE.MathUtils.clamp(this.position.y + 0.25 + idx * 0.14, this.config.boundsMinY, this.config.boundsMaxY),
        this.config.boundsCenter.z - 0.9
      );
      comp.position.copy(comp.entryOrigin);
      comp.velocity.set(0, 0, 0);
    });

    this._enterStage(LIFE_STAGES.MEET_COMPANIONS, duration, 'group');
    if (typeof this.onCompanionsChange === 'function') {
      this.onCompanionsChange(this.getActiveCompanionCount());
    }
  }

  /**
   * Keeps running in the selected Director mode when a timer completes (cycling blooms
   * for SIP_NECTAR, chaining laps for CIRCULAR_TOUR, or renewing encounter for
   * MEET_COMPANIONS) unless a queued action is waiting or the user switches modes.
   */
  _completeDirectorAction() {
    const finishedAction = this.activeDirectorAction;

    if (this.queuedAction) {
      const next = this.queuedAction;
      this.queuedAction = null;
      this.triggerAction(next.action, next.opts);
      return;
    }

    if (this.controlMode === CONTROL_MODES.DIRECTOR && finishedAction) {
      if (finishedAction === DIRECTOR_ACTIONS.SIP_NECTAR) {
        if (this.anchors.length > 0) {
          this.currentFlowerIndex = (this.currentFlowerIndex + 1) % this.anchors.length;
        }
        this._beginSipNectar(this.config.sipDuration);
        return;
      }

      if (finishedAction === DIRECTOR_ACTIONS.CIRCULAR_TOUR) {
        this._beginCircularTour(this.config.tourDuration);
        return;
      }

      if (finishedAction === DIRECTOR_ACTIONS.MEET_COMPANIONS) {
        this._beginMeetCompanions(this.config.companionEncounterDuration);
        return;
      }
    }

    this.activeDirectorAction = null;
    this.dismissCompanions();
    this.controlMode = CONTROL_MODES.AUTO;
    this.preferredCameraMode = 'default';

    if (this.anchors.length > 0) {
      this.currentFlowerIndex = (this.currentFlowerIndex + 1) % this.anchors.length;
      this._buildTransitCurve(this.anchors[this.currentFlowerIndex]);
      this._enterStage(LIFE_STAGES.TRANSIT_BETWEEN_FLOWERS, this.config.transitDuration, 'default');
    } else {
      this._enterStage(LIFE_STAGES.PATROL_LOOP, this.config.patrolDuration, 'default');
    }

    if (typeof this.onModeChange === 'function') {
      this.onModeChange(this.controlMode, this.currentFlowerIndex);
    }
  }

  _updateDirectorMode(dt) {
    if (this.stage === LIFE_STAGES.SIP_NECTAR) {
      this._updateSipNectarStage(dt);
    } else if (this.stage === LIFE_STAGES.CIRCULAR_TOUR) {
      this._updateCircularTourStage(dt);
    } else if (this.stage === LIFE_STAGES.MEET_COMPANIONS) {
      this._updateMeetCompanionsStage(dt);
    } else if (this.activeDirectorAction) {
      this.triggerAction(this.activeDirectorAction, { flowerIndex: this.currentFlowerIndex });
    } else {
      this._completeDirectorAction();
    }
  }

  _updateSipNectarStage(dt) {
    const anchor = this.anchors[this.currentFlowerIndex] ?? DEFAULT_FALLBACK_ANCHORS[0];
    const duration = Math.max(this.stageDuration, 0.25);
    const progress = THREE.MathUtils.clamp(this.stageElapsed / duration, 0, 1);
    const approachFrac = this.config.sipApproachFraction;

    this._lastSamplePos.copy(this.position);

    if (progress < approachFrac && this._segmentCurve) {
      const t = smoothstep(progress / approachFrac);
      this._segmentCurve.getPoint(t, this.position);
      const tangent = this._segmentCurve.getTangent(t);
      if (tangent.lengthSq() > 1e-6) {
        this._orientToward(tangent.normalize(), dt, this._computeTurnBank(tangent));
      }
    } else {
      const sipPhase = (this.stageElapsed - duration * approachFrac) * this.config.sipPulseFrequency;
      const sipWave = (Math.sin(sipPhase) * 0.5 + 0.5) * this.config.sipPulseAmplitude;
      const bob = Math.sin(this.stageElapsed * 6.5) * (this.config.hoverBobAmplitude * 0.55);
      const sway = Math.cos(this.stageElapsed * 3.1) * (this.config.hoverSwayAmplitude * 0.4);

      const dir = this._tmpVecA.copy(anchor.normal);
      dir.y = Math.max(dir.y, 0.14);
      dir.normalize();

      const minSafeDist = Math.max(this.config.minFlowerClearance, anchor.clearanceRadius) + 0.04;
      const standOff = Math.max(minSafeDist, this.config.hoverStandOff * 0.82 - sipWave);

      const targetPos = this._tmpVecB.copy(anchor.position).addScaledVector(dir, standOff);
      targetPos.y += bob;
      targetPos.x += sway;

      this.position.lerp(targetPos, 1 - Math.exp(-dt * 9));

      const aimDir = this._tmpVecC.subVectors(anchor.position, this.position);
      if (aimDir.lengthSq() > 1e-6) {
        this._orientToward(aimDir.normalize(), dt, 0);
      }
    }

    this._applyEntryBlend();
    this.velocity.subVectors(this.position, this._lastSamplePos).divideScalar(dt);

    if (this.stageElapsed >= duration) {
      this._completeDirectorAction();
    }
  }

  _updateCircularTourStage(dt) {
    const duration = Math.max(this.stageDuration, 0.25);
    const progress = THREE.MathUtils.clamp(this.stageElapsed / duration, 0, 1);
    const eased = smoothstep(Math.min(1, progress * 1.08));
    const totalAngle = Math.PI * 2 * this.config.tourRevolutions;
    const angle = this._tourStartAngle + eased * totalAngle;

    const minSafeY = Math.max(this.config.boundsMinY + 0.18, this.config.tourMinGrassClearance);
    const center = this.config.boundsCenter;
    const targetPos = this._tmpVecA.set(
      center.x + Math.cos(angle) * this._tourRadius,
      THREE.MathUtils.clamp(
        this._tourBaseY + Math.sin(angle * 2) * this.config.tourAltitudeWave,
        minSafeY,
        this.config.boundsMaxY
      ),
      center.z + Math.sin(angle) * this._tourRadius
    );

    this._lastSamplePos.copy(this.position);
    this.position.lerp(targetPos, 1 - Math.exp(-dt * 7.5));
    this.velocity.subVectors(this.position, this._lastSamplePos).divideScalar(dt);

    const tangent = this._tmpVecB
      .set(-Math.sin(angle), Math.cos(angle * 2) * 0.18, Math.cos(angle))
      .normalize();
    this._orientToward(tangent, dt, -this.config.maxBankAngle * 0.78);
    this._applyEntryBlend();

    if (this.stageElapsed >= duration) {
      this._completeDirectorAction();
    }
  }

  _updateMeetCompanionsStage(dt) {
    const anchor = this.anchors[this.currentFlowerIndex] ?? DEFAULT_FALLBACK_ANCHORS[0];
    this._computeHoverPoint(anchor, this._hoverAnchorPos);

    const bob = Math.sin(this.stageElapsed * 6.8) * this.config.hoverBobAmplitude;
    const sway = Math.cos(this.stageElapsed * 2.6) * 0.14;
    const targetPos = this._tmpVecA.set(
      this._hoverAnchorPos.x + sway,
      this._hoverAnchorPos.y + bob,
      this._hoverAnchorPos.z + 0.12
    );

    this._lastSamplePos.copy(this.position);
    this.position.lerp(targetPos, 1 - Math.exp(-dt * 5.5));
    this.velocity.subVectors(this.position, this._lastSamplePos).divideScalar(dt);

    const lookTarget = this._tmpVecB.copy(this.config.boundsCenter);
    lookTarget.y = this.position.y;
    const aimDir = this._tmpVecC.subVectors(lookTarget, this.position);
    if (aimDir.lengthSq() > 1e-6) {
      this._orientToward(aimDir.normalize(), dt, 0);
    }
    this._applyEntryBlend();

    const duration = Math.max(this.stageDuration, 0.25);
    if (this.stageElapsed >= duration * 0.86) {
      this.dismissCompanions();
    }
    if (this.stageElapsed >= duration) {
      this._completeDirectorAction();
    }
  }

  _updateCompanions(dt) {
    let activeChanged = false;
    const prevActive = this.getActiveCompanionCount();

    for (let i = 0; i < this.companions.length; i++) {
      const comp = this.companions[i];
      if (!comp.active) continue;

      comp.stateElapsed += dt;
      const targetPos = this._tmpVecA.set(0, 0, 0);

      if (comp.state === COMPANION_STATES.ENTERING) {
        const t = THREE.MathUtils.clamp(comp.stateElapsed / 1.45, 0, 1);
        const angle = comp.orbitPhase + t * 1.2;
        const greetSlot = this._tmpVecB.set(
          this.position.x + Math.cos(angle) * comp.orbitRadius,
          this.position.y + Math.sin(angle * 2) * 0.12,
          this.position.z + Math.sin(angle) * comp.orbitRadius
        );
        targetPos.copy(comp.entryOrigin).lerp(greetSlot, smoothstep(t));
        if (t >= 1) {
          comp.state = COMPANION_STATES.GREETING_DANCE;
          comp.stateElapsed = 0;
        }
      } else if (comp.state === COMPANION_STATES.GREETING_DANCE) {
        const angle = comp.orbitPhase + comp.stateElapsed * 2.1;
        targetPos.set(
          this.position.x + Math.cos(angle) * comp.orbitRadius,
          this.position.y + 0.08 + Math.sin(comp.stateElapsed * 5.2) * 0.07,
          this.position.z + Math.sin(angle) * comp.orbitRadius
        );
        if (comp.stateElapsed >= 3.2) {
          comp.state = COMPANION_STATES.FORAGING;
          comp.stateElapsed = 0;
        }
      } else if (comp.state === COMPANION_STATES.FORAGING) {
        const flower = this.anchors[comp.flowerIndex] ?? DEFAULT_FALLBACK_ANCHORS[0];
        this._computeHoverPoint(flower, targetPos);
        targetPos.x += Math.sin(comp.stateElapsed * 2.8 + comp.orbitPhase) * 0.08;
        targetPos.y += Math.cos(comp.stateElapsed * 6.0 + comp.orbitPhase) * 0.04;
        if (comp.stateElapsed >= 3.2) {
          comp.state = COMPANION_STATES.EXITING;
          comp.stateElapsed = 0;
        }
      } else if (comp.state === COMPANION_STATES.EXITING) {
        const exitTarget = this._tmpVecB.copy(comp.entryOrigin);
        exitTarget.y += 0.35;
        targetPos.copy(comp.position).lerp(exitTarget, 1 - Math.exp(-dt * 2.6));
        if (comp.position.distanceTo(exitTarget) < 0.25 || comp.stateElapsed > 2.4) {
          comp.active = false;
          activeChanged = true;
          continue;
        }
      }

      const sepFromLead = this._tmpVecB.subVectors(targetPos, this.position);
      if (sepFromLead.length() < 0.34) {
        sepFromLead.normalize().multiplyScalar(0.34);
        targetPos.copy(this.position).add(sepFromLead);
      }

      for (let j = 0; j < this.companions.length; j++) {
        if (i === j || !this.companions[j].active) continue;
        const delta = this._tmpVecC.subVectors(targetPos, this.companions[j].position);
        if (delta.length() < 0.3) {
          delta.normalize().multiplyScalar(0.3);
          targetPos.copy(this.companions[j].position).add(delta);
        }
      }

      const offset = this._tmpVecB.subVectors(targetPos, this.config.boundsCenter);
      const maxR = this.config.boundsRadius + 0.55;
      if (offset.length() > maxR) {
        offset.setLength(maxR);
        targetPos.copy(this.config.boundsCenter).add(offset);
      }
      targetPos.y = THREE.MathUtils.clamp(targetPos.y, this.config.boundsMinY, this.config.boundsMaxY + 0.25);

      const prevPos = this._tmpVecC.copy(comp.position);
      comp.position.lerp(targetPos, 1 - Math.exp(-dt * 5.2));
      comp.velocity.subVectors(comp.position, prevPos).divideScalar(dt);

      const aim = this._tmpVecB.subVectors(targetPos, comp.position);
      if (aim.lengthSq() > 1e-5) {
        aim.normalize();
        comp.forward.lerp(aim, 1 - Math.exp(-dt * 7)).normalize();
        const targetQuat = new THREE.Quaternion().setFromUnitVectors(
          new THREE.Vector3(0, 0, 1),
          comp.forward
        );
        comp.quaternion.slerp(targetQuat, 1 - Math.exp(-dt * 7));
      }
    }

    if (activeChanged || this.getActiveCompanionCount() !== prevActive) {
      if (typeof this.onCompanionsChange === 'function') {
        this.onCompanionsChange(this.getActiveCompanionCount());
      }
    }
  }

  _updateAutoMode(dt) {
    switch (this.stage) {
      case LIFE_STAGES.APPROACHING_FLOWER:
        this._updateCurveStage(dt, () => {
          const anchor = this.anchors[this.currentFlowerIndex] ?? DEFAULT_FALLBACK_ANCHORS[0];
          this._computeHoverPoint(anchor, this._hoverAnchorPos);
          this._hoverLookTarget.copy(anchor.position);
          this._enterStage(LIFE_STAGES.HOVER_FEEDING, anchor.dwellSeconds, 'default');
        });
        break;

      case LIFE_STAGES.HOVER_FEEDING:
      case LIFE_STAGES.FLOWER_LOCKED_FEEDING:
        this._updateHoverStage(dt, this._hoverAnchorPos, this._hoverLookTarget, () => {
          if (this.anchors.length <= 1) {
            this._buildApproachCurve(this.anchors[this.currentFlowerIndex] ?? DEFAULT_FALLBACK_ANCHORS[0]);
            this._enterStage(LIFE_STAGES.APPROACHING_FLOWER, this.config.approachDuration, 'default');
            return;
          }

          this.currentFlowerIndex = (this.currentFlowerIndex + 1) % this.anchors.length;
          this._buildTransitCurve(this.anchors[this.currentFlowerIndex]);
          this._enterStage(LIFE_STAGES.TRANSIT_BETWEEN_FLOWERS, this.config.transitDuration, 'default');
        });
        break;

      case LIFE_STAGES.TRANSIT_BETWEEN_FLOWERS:
        this._updateCurveStage(dt, () => {
          this._buildApproachCurve(this.anchors[this.currentFlowerIndex] ?? DEFAULT_FALLBACK_ANCHORS[0]);
          this._enterStage(LIFE_STAGES.APPROACHING_FLOWER, this.config.approachDuration, 'default');
        });
        break;

      case LIFE_STAGES.PATROL_LOOP:
      default:
        this._updatePatrolStage(dt);
        if (this.anchors.length > 0 && this.stageElapsed >= this.stageDuration) {
          this.currentFlowerIndex = (this.currentFlowerIndex + 1) % this.anchors.length;
          this._buildTransitCurve(this.anchors[this.currentFlowerIndex]);
          this._enterStage(LIFE_STAGES.TRANSIT_BETWEEN_FLOWERS, this.config.transitDuration, 'default');
        }
        break;
    }
  }

  _updateAssistedMode(dt) {
    const hasInput = this.manualInput.lengthSq() > 0.015;

    if (this.stage === LIFE_STAGES.FLOWER_LOCKED_FEEDING) {
      if (hasInput && this.manualInput.length() > this.config.assistReleaseDeadzone + 0.25) {
        this._assistCooldown = 0.65;
        this._enterStage(LIFE_STAGES.MANUAL_FLIGHT, Number.POSITIVE_INFINITY, 'default');
        this._updateManualFlight(dt, true);
        return;
      }

      const anchor = this.anchors[this.currentFlowerIndex] ?? DEFAULT_FALLBACK_ANCHORS[0];
      this._computeHoverPoint(anchor, this._lockedAnchorPos);
      this._lockedLookTarget.copy(anchor.position);

      this._updateHoverStage(dt, this._lockedAnchorPos, this._lockedLookTarget, () => {
        if (this.anchors.length > 1) {
          this.currentFlowerIndex = (this.currentFlowerIndex + 1) % this.anchors.length;
        }
        this._enterStage(LIFE_STAGES.MANUAL_FLIGHT, Number.POSITIVE_INFINITY, 'default');
      });
      return;
    }

    this._updateManualFlight(dt, true);

    if (this._assistCooldown <= 0 && this.anchors.length > 0) {
      this._syncNearestFlowerIndex();
      if (this._isNearAnchor(this.currentFlowerIndex, this.config.assistLatchRadius)) {
        this._latchToFlower(this.currentFlowerIndex);
      }
    }
  }

  _updateManualFlight(dt, allowGentleDrift) {
    const flatForward = this._tmpVecA.set(this.forward.x, 0, this.forward.z);
    if (flatForward.lengthSq() < 1e-5) {
      flatForward.set(0, 0, -1);
    } else {
      flatForward.normalize();
    }
    const flatRight = this._tmpVecB.crossVectors(flatForward, THREE.Object3D.DEFAULT_UP).normalize();

    const wishDir = this._tmpVecC
      .set(0, 0, 0)
      .addScaledVector(flatRight, this.manualInput.x)
      .addScaledVector(flatForward, this.manualInput.z);
    wishDir.y += this.manualInput.y;

    if (wishDir.lengthSq() > 1) {
      wishDir.normalize();
    }

    const hasInput = wishDir.lengthSq() > 1e-4;
    if (hasInput) {
      this.velocity.addScaledVector(wishDir, this.config.manualAcceleration * dt);
      if (this.velocity.length() > this.config.manualSpeed) {
        this.velocity.setLength(this.config.manualSpeed);
      }
    } else {
      const damp = Math.exp(-this.config.manualDamping * dt);
      this.velocity.multiplyScalar(damp);
    }

    this._lastSamplePos.copy(this.position);
    this.position.addScaledVector(this.velocity, dt);

    if (allowGentleDrift && !hasInput && this.velocity.lengthSq() < 0.002) {
      this.position.y += Math.sin(this.stageElapsed * 4.5) * this.config.hoverBobAmplitude * dt * 3.0;
    }

    let desiredDir = null;
    let bank = 0;

    if (this.velocity.lengthSq() > 0.015) {
      desiredDir = this._tmpVecA.copy(this.velocity).normalize();
      bank = this._computeTurnBank(desiredDir);
    } else if (this.anchors.length > 0) {
      this._syncNearestFlowerIndex();
      desiredDir = this._tmpVecA
        .subVectors(this.anchors[this.currentFlowerIndex].position, this.position)
        .normalize();
    }

    if (desiredDir && desiredDir.lengthSq() > 1e-5) {
      this._orientToward(desiredDir, dt, bank);
    }

    if (this.stage !== LIFE_STAGES.MANUAL_FLIGHT) {
      this._enterStage(LIFE_STAGES.MANUAL_FLIGHT, Number.POSITIVE_INFINITY, 'default');
    }
  }

  _latchToFlower(index) {
    const anchor = this.anchors[index];
    if (!anchor) return;
    this.currentFlowerIndex = index;
    this._computeHoverPoint(anchor, this._lockedAnchorPos);
    this._lockedLookTarget.copy(anchor.position);
    this._hoverAnchorPos.copy(this._lockedAnchorPos);
    this._hoverLookTarget.copy(this._lockedLookTarget);
    this.velocity.multiplyScalar(0.2);

    const lockDuration = Math.max(anchor.dwellSeconds || this.config.hoverDuration, this.config.assistLockDuration);
    this._enterStage(LIFE_STAGES.FLOWER_LOCKED_FEEDING, lockDuration, 'default');
  }

  _syncNearestFlowerIndex() {
    if (this.anchors.length === 0) return;
    let bestIdx = this.currentFlowerIndex;
    let bestDistSq = Number.POSITIVE_INFINITY;

    for (let i = 0; i < this.anchors.length; i++) {
      const distSq = this.position.distanceToSquared(this.anchors[i].position);
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        bestIdx = i;
      }
    }
    this.currentFlowerIndex = bestIdx;
  }

  _isNearAnchor(index, radius) {
    const anchor = this.anchors[index];
    if (!anchor) return false;
    return this.position.distanceTo(anchor.position) <= radius;
  }

  _enterStage(nextStage, duration, cameraMode = 'default') {
    const changed = this.stage !== nextStage;
    this.stage = nextStage;
    this.stageElapsed = 0;
    this.stageDuration = Number.isFinite(duration) ? Math.max(duration, 0.25) : Number.POSITIVE_INFINITY;
    this.preferredCameraMode = cameraMode;

    this._blendFromPos.copy(this.position);
    this._blendFromQuat.copy(this.quaternion);
    this._blendElapsed = 0;
    this._blendDuration = this.config.blendDuration;

    if (changed && typeof this.onStageChange === 'function') {
      this.onStageChange(this.stage, this.getStageLabel(), this.currentFlowerIndex);
    }
  }

  _applyEntryBlend() {
    if (this._blendElapsed >= this._blendDuration) return;
    const alpha = smoothstep(this._blendElapsed / this._blendDuration);
    this.position.lerpVectors(this._blendFromPos, this.position, alpha);
    this.quaternion.slerpQuaternions(this._blendFromQuat, this.quaternion, alpha);
  }

  _computeHoverPoint(anchor, out) {
    const dir = this._tmpVecB.copy(anchor.normal);
    dir.y = Math.max(dir.y, 0.16);
    dir.normalize();
    const standOff = Math.max(this.config.hoverStandOff, anchor.clearanceRadius + 0.12);
    return out.copy(anchor.position).addScaledVector(dir, standOff);
  }

  _computeSipApproachPoint(anchor, out) {
    const dir = this._tmpVecB.copy(anchor.normal);
    dir.y = Math.max(dir.y, 0.14);
    dir.normalize();
    const standOff = Math.max(anchor.clearanceRadius + 0.04, this.config.hoverStandOff * 0.82);
    return out.copy(anchor.position).addScaledVector(dir, standOff);
  }

  _buildSipCurve(anchor) {
    const start = this.position.clone();
    const end = this._computeSipApproachPoint(anchor, new THREE.Vector3());
    const mid = start.clone().lerp(end, 0.52);
    mid.y = Math.max(mid.y + this.config.arcLift * 0.45, this.config.boundsMinY + 0.12);
    this._segmentCurve = new THREE.CatmullRomCurve3([start, mid, end]);
  }

  _buildApproachCurve(anchor) {
    const start = this.position.clone();
    const end = this._computeHoverPoint(anchor, new THREE.Vector3());

    const mid = start.clone().lerp(end, 0.55);
    mid.y = Math.max(mid.y + this.config.arcLift * 0.75, this.config.boundsMinY + 0.16);
    mid.x += (this.currentFlowerIndex % 2 === 0 ? 1 : -1) * 0.2;

    const preHover = end.clone().addScaledVector(anchor.normal, 0.16);
    preHover.y += 0.08;

    this._segmentCurve = new THREE.CatmullRomCurve3([start, mid, preHover, end]);
  }

  _buildTransitCurve(nextAnchor) {
    const start = this.position.clone();
    const end = this._computeHoverPoint(nextAnchor, new THREE.Vector3());

    const delta = end.clone().sub(start);
    const side = new THREE.Vector3(-delta.z, 0, delta.x).normalize().multiplyScalar(0.35);

    const p1 = start.clone().lerp(end, 0.33).add(side);
    p1.y = Math.max(p1.y + this.config.arcLift, this.config.boundsMinY + 0.2);

    const p2 = start.clone().lerp(end, 0.68).subScaledVector(side, 0.5);
    p2.y = Math.max(p2.y + this.config.arcLift * 0.85, this.config.boundsMinY + 0.2);

    this._segmentCurve = new THREE.CatmullRomCurve3([start, p1, p2, end]);
  }

  _updateCurveStage(dt, onComplete) {
    if (!this._segmentCurve) {
      onComplete();
      return;
    }

    const duration = Math.max(this.stageDuration, 0.25);
    const rawT = THREE.MathUtils.clamp(this.stageElapsed / duration, 0, 1);
    const easedT = smoothstep(rawT);

    this._lastSamplePos.copy(this.position);
    this._segmentCurve.getPoint(easedT, this.position);

    this.velocity.subVectors(this.position, this._lastSamplePos).divideScalar(dt);

    const tangent = this._segmentCurve.getTangent(easedT);
    if (tangent.lengthSq() > 1e-6) {
      this._orientToward(tangent.normalize(), dt, this._computeTurnBank(tangent));
    }
    this._applyEntryBlend();

    if (rawT >= 1) {
      onComplete();
    }
  }

  _updateHoverStage(dt, anchorPos, lookTarget, onComplete) {
    const t = this.stageElapsed;
    const bob = Math.sin(t * 7.2) * this.config.hoverBobAmplitude;
    const swayX = Math.sin(t * 3.4) * this.config.hoverSwayAmplitude;
    const swayZ = Math.cos(t * 5.1) * (this.config.hoverSwayAmplitude * 0.65);

    this._lastSamplePos.copy(this.position);
    const targetX = anchorPos.x + swayX;
    const targetY = Math.max(anchorPos.y + bob, this.config.boundsMinY);
    const targetZ = anchorPos.z + swayZ;

    this.position.lerp(this._tmpVecC.set(targetX, targetY, targetZ), 1 - Math.exp(-dt * 8));
    this.velocity.subVectors(this.position, this._lastSamplePos).divideScalar(dt);

    const aimDir = this._tmpVecA.subVectors(lookTarget, this.position);
    if (aimDir.lengthSq() > 1e-6) {
      this._orientToward(aimDir.normalize(), dt, 0);
    }
    this._applyEntryBlend();

    if (Number.isFinite(this.stageDuration) && this.stageElapsed >= this.stageDuration) {
      onComplete();
    }
  }

  _updatePatrolStage(dt) {
    const duration = Math.max(this.stageDuration, 0.25);
    const angle = (this.stageElapsed / duration) * Math.PI * 2;
    const radius = Math.min(1.25, this.config.boundsRadius * 0.65);
    const targetX = this.config.boundsCenter.x + Math.cos(angle) * radius;
    const targetZ = this.config.boundsCenter.z + Math.sin(angle) * radius;
    const targetY = THREE.MathUtils.clamp(
      this.config.boundsCenter.y + 0.24 + Math.sin(angle * 2) * 0.16,
      this.config.boundsMinY,
      this.config.boundsMaxY
    );

    this._lastSamplePos.copy(this.position);
    this.position.lerp(this._tmpVecA.set(targetX, targetY, targetZ), 1 - Math.exp(-dt * 4));
    this.velocity.subVectors(this.position, this._lastSamplePos).divideScalar(dt);

    const tangent = this._tmpVecB.set(-Math.sin(angle), Math.cos(angle * 2) * 0.14, Math.cos(angle)).normalize();
    this._orientToward(tangent, dt, -0.25);
    this._applyEntryBlend();
  }

  _applySoftBoundsAndClearance(dt, allowVelocityDeflect) {
    const isFeeding =
      this.stage === LIFE_STAGES.HOVER_FEEDING ||
      this.stage === LIFE_STAGES.FLOWER_LOCKED_FEEDING ||
      this.stage === LIFE_STAGES.SIP_NECTAR;

    const effectiveRadius =
      this.stage === LIFE_STAGES.CIRCULAR_TOUR
        ? Math.max(this.config.boundsRadius, this._tourRadius + 0.25)
        : this.config.boundsRadius;

    const offset = this._tmpVecA.subVectors(this.position, this.config.boundsCenter);
    const dist = offset.length();
    if (dist > effectiveRadius && dist > 1e-5) {
      const pull = Math.min(1, this.config.boundsPullStrength * dt);
      const targetPos = this._tmpVecB
        .copy(this.config.boundsCenter)
        .addScaledVector(offset, effectiveRadius / dist);
      this.position.lerp(targetPos, pull);
      if (allowVelocityDeflect) {
        this.velocity.addScaledVector(offset, (-pull * 1.5) / dist);
      }
    }

    const floorY =
      this.stage === LIFE_STAGES.CIRCULAR_TOUR
        ? Math.max(this.config.boundsMinY, this.config.tourMinGrassClearance)
        : this.config.boundsMinY;

    if (this.position.y < floorY) {
      this.position.y = THREE.MathUtils.lerp(this.position.y, floorY, Math.min(1, dt * 8));
    } else if (this.position.y > this.config.boundsMaxY) {
      this.position.y = THREE.MathUtils.lerp(this.position.y, this.config.boundsMaxY, Math.min(1, dt * 8));
    }

    for (let i = 0; i < this.anchors.length; i++) {
      if (isFeeding && i === this.currentFlowerIndex) continue;
      const anchor = this.anchors[i];
      const minClearance = Math.max(this.config.minFlowerClearance, anchor.clearanceRadius);
      const delta = this._tmpVecB.subVectors(this.position, anchor.position);
      const d = delta.length();
      if (d < minClearance) {
        const pushDir = d > 1e-5 ? delta.divideScalar(d) : this._tmpVecC.copy(anchor.normal);
        const target = this._tmpVecC.copy(anchor.position).addScaledVector(pushDir, minClearance);
        this.position.lerp(target, Math.min(1, dt * 10));
        if (allowVelocityDeflect) {
          this.velocity.addScaledVector(pushDir, 0.35);
        }
      }
    }
  }

  _computeTurnBank(tangent) {
    const lateral = this.forward.clone().cross(tangent).y;
    return THREE.MathUtils.clamp(-lateral * 1.4, -this.config.maxBankAngle, this.config.maxBankAngle);
  }

  _orientToward(desiredDir, dt, bankAngle) {
    this.forward.lerp(desiredDir, 1 - Math.exp(-dt * this.config.turnResponsiveness)).normalize();

    const up = this._tmpVecA.set(0, 1, 0);
    const right = this._tmpVecB.crossVectors(up, this.forward);
    if (right.lengthSq() < 1e-5) {
      right.set(1, 0, 0);
    } else {
      right.normalize();
    }
    const orthoUp = up.crossVectors(this.forward, right).normalize();

    this._tmpMat.makeBasis(right, orthoUp, this.forward);
    this._tmpQuat.setFromRotationMatrix(this._tmpMat);

    this._bankQuat.setFromAxisAngle(this.forward, bankAngle);
    this._tmpQuat.premultiply(this._bankQuat);

    this.quaternion.slerp(this._tmpQuat, 1 - Math.exp(-dt * this.config.turnResponsiveness));
  }
}