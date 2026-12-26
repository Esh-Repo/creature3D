import * as THREE from 'three';

export const CONTROL_MODES = Object.freeze({
  AUTO: 'AUTO',
  MANUAL: 'MANUAL',
  ASSISTED: 'ASSISTED',
});

export const LIFE_STAGES = Object.freeze({
  APPROACHING_FLOWER: 'APPROACHING_FLOWER',
  HOVER_FEEDING: 'HOVER_FEEDING',
  TRANSIT_BETWEEN_FLOWERS: 'TRANSIT_BETWEEN_FLOWERS',
  PATROL_LOOP: 'PATROL_LOOP',
  MANUAL_FLIGHT: 'MANUAL_FLIGHT',
  FLOWER_LOCKED_FEEDING: 'FLOWER_LOCKED_FEEDING',
});

export const STAGE_LABELS = Object.freeze({
  [LIFE_STAGES.APPROACHING_FLOWER]: 'Approaching Blossom',
  [LIFE_STAGES.HOVER_FEEDING]: 'Nectar Feeding',
  [LIFE_STAGES.TRANSIT_BETWEEN_FLOWERS]: 'Moving to Blossom',
  [LIFE_STAGES.PATROL_LOOP]: 'Garden Patrol',
  [LIFE_STAGES.MANUAL_FLIGHT]: 'Manual Flight',
  [LIFE_STAGES.FLOWER_LOCKED_FEEDING]: 'Flower-Locked Feeding',
});

const DEFAULT_CONFIG = Object.freeze({
  approachDuration: 2.2,
  transitDuration: 2.6,
  hoverDuration: 3.4,
  patrolDuration: 6.0,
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
  boundsRadius: 1.75,
  boundsMinY: 0.25,
  boundsMaxY: 2.15,
  boundsPullStrength: 6.0,
});

const DEFAULT_FALLBACK_ANCHORS = [
  { id: 'fallback_0', position: new THREE.Vector3(-0.7, 0.95, 0.2), normal: new THREE.Vector3(0.3, 0.2, 0.9) },
  { id: 'fallback_1', position: new THREE.Vector3(0.65, 1.1, -0.15), normal: new THREE.Vector3(-0.35, 0.15, 0.9) },
  { id: 'fallback_2', position: new THREE.Vector3(0.0, 0.85, 0.65), normal: new THREE.Vector3(0.0, 0.25, 0.95) },
];

function smoothstep(t) {
  const c = THREE.MathUtils.clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

/**
 * Decoupled choreography, assisted-perch, and manual-flight controller for the hummingbird.
 * Expects flower anchors in normalized scene coordinates:
 *   { id?: string, position: THREE.Vector3, normal?: THREE.Vector3, dwellSeconds?: number }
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
    this.currentFlowerIndex = 0;
    this.controlMode = CONTROL_MODES.AUTO;
    this.stage = LIFE_STAGES.PATROL_LOOP;
    this.stageElapsed = 0;
    this.stageDuration = this.config.patrolDuration;
    this.paused = false;

    this.position = new THREE.Vector3(0, 1.25, 1.4);
    this.velocity = new THREE.Vector3();
    this.forward = new THREE.Vector3(0, 0, -1);
    this.quaternion = new THREE.Quaternion();

    // Normalized manual input vector: x = strafe/right, y = vertical, z = forward/thrust
    this.manualInput = new THREE.Vector3();
    this._lockedAnchorPos = new THREE.Vector3();
    this._lockedLookTarget = new THREE.Vector3();
    this._assistCooldown = 0;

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
    this.setAnchors([]);
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
  }

  togglePaused() {
    this.setPaused(!this.paused);
    return this.paused;
  }

  setControlMode(mode) {
    const nextMode = Object.values(CONTROL_MODES).includes(mode) ? mode : CONTROL_MODES.AUTO;
    const modeChanged = this.controlMode !== nextMode;
    this.controlMode = nextMode;

    if (nextMode === CONTROL_MODES.AUTO) {
      this.manualInput.set(0, 0, 0);
      this._assistCooldown = 0;
      if (this.anchors.length > 0) {
        this._buildApproachCurve(this.anchors[this.currentFlowerIndex]);
        this._enterStage(LIFE_STAGES.APPROACHING_FLOWER, this.config.approachDuration);
      } else {
        this._enterStage(LIFE_STAGES.PATROL_LOOP, this.config.patrolDuration);
      }
    } else if (nextMode === CONTROL_MODES.MANUAL) {
      this._assistCooldown = 0;
      this._enterStage(LIFE_STAGES.MANUAL_FLIGHT, Number.POSITIVE_INFINITY);
    } else if (nextMode === CONTROL_MODES.ASSISTED) {
      this._syncNearestFlowerIndex();
      if (this._isNearAnchor(this.currentFlowerIndex, this.config.assistLatchRadius)) {
        this._latchToFlower(this.currentFlowerIndex);
      } else {
        this._enterStage(LIFE_STAGES.MANUAL_FLIGHT, Number.POSITIVE_INFINITY);
      }
    }

    if (modeChanged && typeof this.onModeChange === 'function') {
      this.onModeChange(this.controlMode, this.currentFlowerIndex);
    }
  }

  setManualInput(x = 0, y = 0, z = 0) {
    this.manualInput.set(
      THREE.MathUtils.clamp(x, -1, 1),
      THREE.MathUtils.clamp(y, -1, 1),
      THREE.MathUtils.clamp(z, -1, 1)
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

    if (this.controlMode === CONTROL_MODES.AUTO) {
      this._buildTransitCurve(this.anchors[nextIdx]);
      this._enterStage(LIFE_STAGES.TRANSIT_BETWEEN_FLOWERS, this.config.transitDuration);
    } else {
      this._latchToFlower(nextIdx);
    }
  }

  releaseFlowerLock() {
    this._assistCooldown = 0.85;
    if (this.controlMode === CONTROL_MODES.AUTO) {
      this.cycleFlower(1);
    } else {
      this._enterStage(LIFE_STAGES.MANUAL_FLIGHT, Number.POSITIVE_INFINITY);
    }
  }

  getStageLabel() {
    return STAGE_LABELS[this.stage] ?? this.stage;
  }

  getFocusTarget(out = new THREE.Vector3()) {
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
   * Replaces flower anchors derived from bounding-box / blossom-offset normalization.
   * Safe to call if garden-flowers.glb yields zero anchors.
   */
  setAnchors(rawAnchors = []) {
    const source = rawAnchors.length > 0 ? rawAnchors : DEFAULT_FALLBACK_ANCHORS;

    this.anchors = source.map((item, idx) => {
      const position = item.position instanceof THREE.Vector3
        ? item.position.clone()
        : new THREE.Vector3(item.position?.x ?? 0, item.position?.y ?? 1, item.position?.z ?? 0);

      const normal = item.normal instanceof THREE.Vector3
        ? item.normal.clone()
        : new THREE.Vector3(item.normal?.x ?? 0, item.normal?.y ?? 0.2, item.normal?.z ?? 1);

      if (normal.lengthSq() < 1e-6) {
        normal.set(0, 0.2, 1);
      }
      normal.normalize();

      return {
        id: item.id ?? `blossom_${idx}`,
        position,
        normal,
        dwellSeconds: item.dwellSeconds ?? this.config.hoverDuration,
      };
    });

    this.currentFlowerIndex = 0;
    this.reset();
  }

  reset() {
    this.stageElapsed = 0;
    this.velocity.set(0, 0, 0);
    this.manualInput.set(0, 0, 0);
    this._assistCooldown = 0;

    if (this.anchors.length === 0) {
      this._enterStage(LIFE_STAGES.PATROL_LOOP, this.config.patrolDuration);
      return;
    }

    const first = this.anchors[0];
    const startPos = this._computeHoverPoint(first, this._tmpVecA).add(
      new THREE.Vector3(-0.75, 0.35, 0.75)
    );
    this.position.copy(startPos);
    this._lastSamplePos.copy(startPos);
    this._applySoftBoundsAndClearance(0.016, false);

    if (this.controlMode === CONTROL_MODES.MANUAL) {
      this._enterStage(LIFE_STAGES.MANUAL_FLIGHT, Number.POSITIVE_INFINITY);
      return;
    }

    this._buildApproachCurve(first);
    this._enterStage(LIFE_STAGES.APPROACHING_FLOWER, this.config.approachDuration);
  }

  update(dt) {
    if (this.paused) return this;
    const clampedDt = Math.min(Math.max(dt, 0), 0.1);
    if (clampedDt === 0) return this;

    this.stageElapsed += clampedDt;
    if (this._assistCooldown > 0) {
      this._assistCooldown = Math.max(0, this._assistCooldown - clampedDt);
    }

    if (this.controlMode === CONTROL_MODES.MANUAL) {
      this._updateManualFlight(clampedDt, false);
    } else if (this.controlMode === CONTROL_MODES.ASSISTED) {
      this._updateAssistedMode(clampedDt);
    } else {
      this._updateAutoMode(clampedDt);
    }

    this._applySoftBoundsAndClearance(clampedDt, true);
    return this;
  }

  _updateAutoMode(dt) {
    switch (this.stage) {
      case LIFE_STAGES.APPROACHING_FLOWER:
        this._updateCurveStage(dt, () => {
          const anchor = this.anchors[this.currentFlowerIndex];
          this._computeHoverPoint(anchor, this._hoverAnchorPos);
          this._hoverLookTarget.copy(anchor.position);
          this._enterStage(LIFE_STAGES.HOVER_FEEDING, anchor.dwellSeconds);
        });
        break;

      case LIFE_STAGES.HOVER_FEEDING:
      case LIFE_STAGES.FLOWER_LOCKED_FEEDING:
        this._updateHoverStage(dt, this._hoverAnchorPos, this._hoverLookTarget, () => {
          if (this.anchors.length <= 1) {
            this._buildApproachCurve(this.anchors[this.currentFlowerIndex]);
            this._enterStage(LIFE_STAGES.APPROACHING_FLOWER, this.config.approachDuration);
            return;
          }

          this.currentFlowerIndex = (this.currentFlowerIndex + 1) % this.anchors.length;
          this._buildTransitCurve(this.anchors[this.currentFlowerIndex]);
          this._enterStage(LIFE_STAGES.TRANSIT_BETWEEN_FLOWERS, this.config.transitDuration);
        });
        break;

      case LIFE_STAGES.TRANSIT_BETWEEN_FLOWERS:
        this._updateCurveStage(dt, () => {
          this._buildApproachCurve(this.anchors[this.currentFlowerIndex]);
          this._enterStage(LIFE_STAGES.APPROACHING_FLOWER, this.config.approachDuration);
        });
        break;

      case LIFE_STAGES.PATROL_LOOP:
      default:
        this._updatePatrolStage(dt);
        if (this.anchors.length > 0 && this.stageElapsed >= this.stageDuration) {
          this._buildApproachCurve(this.anchors[this.currentFlowerIndex]);
          this._enterStage(LIFE_STAGES.APPROACHING_FLOWER, this.config.approachDuration);
        }
        break;
    }
  }

  _updateAssistedMode(dt) {
    const hasInput = this.manualInput.lengthSq() > 0.015;

    if (this.stage === LIFE_STAGES.FLOWER_LOCKED_FEEDING) {
      if (hasInput && this.manualInput.length() > this.config.assistReleaseDeadzone + 0.25) {
        this._assistCooldown = 0.65;
        this._enterStage(LIFE_STAGES.MANUAL_FLIGHT, Number.POSITIVE_INFINITY);
        this._updateManualFlight(dt, true);
        return;
      }

      const anchor = this.anchors[this.currentFlowerIndex];
      this._computeHoverPoint(anchor, this._lockedAnchorPos);
      this._lockedLookTarget.copy(anchor.position);

      this._updateHoverStage(dt, this._lockedAnchorPos, this._lockedLookTarget, () => {
        // Never stall: advance dwell cycle or gently hand off to next blossom
        if (this.anchors.length > 1) {
          this.currentFlowerIndex = (this.currentFlowerIndex + 1) % this.anchors.length;
        }
        this._enterStage(LIFE_STAGES.MANUAL_FLIGHT, Number.POSITIVE_INFINITY);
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

    // Keep stageElapsed advancing smoothly with no stall condition
    if (this.stage !== LIFE_STAGES.MANUAL_FLIGHT) {
      this._enterStage(LIFE_STAGES.MANUAL_FLIGHT, Number.POSITIVE_INFINITY);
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
    this._enterStage(LIFE_STAGES.FLOWER_LOCKED_FEEDING, lockDuration);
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

  _enterStage(nextStage, duration) {
    const changed = this.stage !== nextStage;
    this.stage = nextStage;
    this.stageElapsed = 0;
    this.stageDuration = Number.isFinite(duration) ? Math.max(duration, 0.25) : Number.POSITIVE_INFINITY;

    if (changed && typeof this.onStageChange === 'function') {
      this.onStageChange(this.stage, this.getStageLabel(), this.currentFlowerIndex);
    }
  }

  /**
   * Beak-aware hover point pulled back along the blossom's outward normal
   * so the hummingbird hovers in front of the petals rather than inside them.
   */
  _computeHoverPoint(anchor, out) {
    const dir = this._tmpVecB.copy(anchor.normal);
    dir.y = Math.max(dir.y, 0.16);
    dir.normalize();
    const standOff = Math.max(this.config.hoverStandOff, this.config.minFlowerClearance + 0.1);
    return out.copy(anchor.position).addScaledVector(dir, standOff);
  }

  _buildApproachCurve(anchor) {
    const start = this.position.clone();
    const end = this._computeHoverPoint(anchor, new THREE.Vector3());

    const mid = start.clone().lerp(end, 0.55);
    mid.y += this.config.arcLift * 0.75;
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
    p1.y += this.config.arcLift;

    const p2 = start.clone().lerp(end, 0.68).subScaledVector(side, 0.5);
    p2.y += this.config.arcLift * 0.85;

    this._segmentCurve = new THREE.CatmullRomCurve3([start, p1, p2, end]);
  }

  _updateCurveStage(dt, onComplete) {
    const rawT = THREE.MathUtils.clamp(this.stageElapsed / this.stageDuration, 0, 1);
    const easedT = smoothstep(rawT);

    this._lastSamplePos.copy(this.position);
    this._segmentCurve.getPoint(easedT, this.position);

    this.velocity.subVectors(this.position, this._lastSamplePos).divideScalar(dt);

    const tangent = this._segmentCurve.getTangent(easedT);
    if (tangent.lengthSq() > 1e-6) {
      this._orientToward(tangent.normalize(), dt, this._computeTurnBank(tangent));
    }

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
    const targetY = anchorPos.y + bob;
    const targetZ = anchorPos.z + swayZ;

    this.position.lerp(this._tmpVecC.set(targetX, targetY, targetZ), 1 - Math.exp(-dt * 8));
    this.velocity.subVectors(this.position, this._lastSamplePos).divideScalar(dt);

    const aimDir = this._tmpVecA.subVectors(lookTarget, this.position);
    if (aimDir.lengthSq() > 1e-6) {
      this._orientToward(aimDir.normalize(), dt, 0);
    }

    if (Number.isFinite(this.stageDuration) && this.stageElapsed >= this.stageDuration) {
      onComplete();
    }
  }

  _updatePatrolStage(dt) {
    const angle = (this.stageElapsed / this.stageDuration) * Math.PI * 2;
    const radius = 1.05;
    const targetX = this.config.boundsCenter.x + Math.cos(angle) * radius;
    const targetZ = this.config.boundsCenter.z + Math.sin(angle) * radius;
    const targetY = THREE.MathUtils.clamp(
      this.config.boundsCenter.y + 0.2 + Math.sin(angle * 2) * 0.16,
      this.config.boundsMinY,
      this.config.boundsMaxY
    );

    this._lastSamplePos.copy(this.position);
    this.position.lerp(this._tmpVecA.set(targetX, targetY, targetZ), 1 - Math.exp(-dt * 4));
    this.velocity.subVectors(this.position, this._lastSamplePos).divideScalar(dt);

    const tangent = this._tmpVecB.set(-Math.sin(angle), Math.cos(angle * 2) * 0.14, Math.cos(angle)).normalize();
    this._orientToward(tangent, dt, -0.25);
  }

  /**
   * Soft spherical/vertical garden volume + per-blossom clearance push-out
   * so manual or assisted flight stays near the blossoms without clipping petals.
   */
  _applySoftBoundsAndClearance(dt, allowVelocityDeflect) {
    const isFeeding =
      this.stage === LIFE_STAGES.HOVER_FEEDING || this.stage === LIFE_STAGES.FLOWER_LOCKED_FEEDING;

    // 1. Soft garden bounds
    const offset = this._tmpVecA.subVectors(this.position, this.config.boundsCenter);
    const dist = offset.length();
    if (dist > this.config.boundsRadius && dist > 1e-5) {
      const pull = Math.min(1, this.config.boundsPullStrength * dt);
      const targetPos = this._tmpVecB
        .copy(this.config.boundsCenter)
        .addScaledVector(offset, this.config.boundsRadius / dist);
      this.position.lerp(targetPos, pull);
      if (allowVelocityDeflect) {
        this.velocity.addScaledVector(offset, (-pull * 1.5) / dist);
      }
    }

    if (this.position.y < this.config.boundsMinY) {
      this.position.y = THREE.MathUtils.lerp(this.position.y, this.config.boundsMinY, Math.min(1, dt * 8));
    } else if (this.position.y > this.config.boundsMaxY) {
      this.position.y = THREE.MathUtils.lerp(this.position.y, this.config.boundsMaxY, Math.min(1, dt * 8));
    }

    // 2. Flower head stand-off (skip strict push-out on the active feeding blossom while still clamping behind petals)
    const minClearance = this.config.minFlowerClearance;
    for (let i = 0; i < this.anchors.length; i++) {
      if (isFeeding && i === this.currentFlowerIndex) continue;
      const anchor = this.anchors[i];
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