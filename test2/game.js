
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';


// ==================================================
// CONFIGURATION
// ==================================================

const CONFIG = {
    birdHeight: 0.8,
    flowerHeight: 0.65,

    flightSpeed: 2.0,
    acceleration: 3.0,
    drag: 2.0,
    turnSpeed: 4.5,

    minHeight: 0.7,
    maxHeight: 5.0,
    worldBounds: 8,

    flowerDetectionDistance: 1.8,
    flowerHoverDistance: 0.65,

    drinkingDuration: 4.0,
    flowerCooldown: 12.0
};


// ==================================================
// DOM ELEMENTS
// ==================================================

const sceneElement = document.getElementById('scene');
const loadingElement = document.getElementById('loading');
const loadingText = document.getElementById('loading-text');
const loadingProgress = document.getElementById('loading-progress');

const nectarValue = document.getElementById('nectar-value');
const interactionTitle = document.getElementById('interaction-title');
const interactionDescription = document.getElementById('interaction-description');

const nectarIndicator = document.getElementById('nectar-indicator');
const nectarProgress = document.getElementById('nectar-progress');

const flightStatusText = document.getElementById('flight-status-text');
const errorElement = document.getElementById('error');


// ==================================================
// THREE.JS SCENE
// ==================================================

const scene = new THREE.Scene();

scene.background = new THREE.Color(0x9bc8dc);

scene.fog = new THREE.Fog(
    0x9bc8dc,
    14,
    38
);


// ==================================================
// CAMERA
// ==================================================

const camera = new THREE.PerspectiveCamera(
    45,
    window.innerWidth / window.innerHeight,
    0.1,
    100
);

camera.position.set(0, 3.5, 8);


// ==================================================
// RENDERER
// ==================================================

const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance'
});

renderer.setSize(
    window.innerWidth,
    window.innerHeight
);

renderer.setPixelRatio(
    Math.min(window.devicePixelRatio, 1.5)
);

renderer.outputColorSpace = THREE.SRGBColorSpace;

renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;

renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

sceneElement.appendChild(renderer.domElement);


// ==================================================
// LIGHTING
// ==================================================

const hemisphereLight = new THREE.HemisphereLight(
    0xd9efff,
    0x64733c,
    2
);

scene.add(hemisphereLight);


const sunlight = new THREE.DirectionalLight(
    0xffedcf,
    3
);

sunlight.position.set(-5, 9, 5);

sunlight.castShadow = true;

sunlight.shadow.mapSize.set(1024, 1024);

sunlight.shadow.camera.left = -10;
sunlight.shadow.camera.right = 10;
sunlight.shadow.camera.top = 10;
sunlight.shadow.camera.bottom = -10;

scene.add(sunlight);


// ==================================================
// GROUND
// ==================================================

const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(60, 60),

    new THREE.MeshStandardMaterial({
        color: 0x526b37,
        roughness: 1
    })
);

ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.05;
ground.receiveShadow = true;

scene.add(ground);


// ==================================================
// LOADERS
// ==================================================

const loader = new GLTFLoader();

let birdLoaded = false;
let flowersLoaded = false;

function updateLoading() {

    if (birdLoaded && flowersLoaded) {

        loadingProgress.style.width = '100%';
        loadingText.textContent = 'Your garden is ready!';

        setTimeout(() => {
            loadingElement.classList.add('hidden');
        }, 400);

    } else if (birdLoaded) {

        loadingProgress.style.width = '65%';
        loadingText.textContent = 'Growing your garden...';

    } else if (flowersLoaded) {

        loadingProgress.style.width = '35%';
        loadingText.textContent = 'Welcoming your hummingbird...';

    }

}


// ==================================================
// FLOWERS
// ==================================================

const flowers = [];

const flowerPositions = [
    [-2.2, -1.5],
    [-1.0, -2.0],
    [0.7, -1.8],
    [2.0, -1.2],
    [-2.5, 0.5],
    [2.5, 0.6],
    [-1.5, 1.8],
    [1.3, 1.8]
];

loader.load(

    './models/generic_ranunculus_flower.glb',

    function (gltf) {

        const originalFlower = gltf.scene;

        // Measure original flower dimensions
        const originalBounds = new THREE.Box3()
            .setFromObject(originalFlower);

        const originalSize = new THREE.Vector3();

        originalBounds.getSize(originalSize);

        if (originalSize.y <= 0) {
            showError('The flower model has invalid dimensions.');
            return;
        }

        // Normalize flower height
        const baseScale = CONFIG.flowerHeight / originalSize.y;

        flowerPositions.forEach((position, index) => {

            const flower = originalFlower.clone(true);

            const sizeVariation =
                0.85 + (index % 3) * 0.12;

            const finalScale = baseScale * sizeVariation;

            flower.scale.setScalar(finalScale);

            // Reposition flower so its base touches the ground
            flower.position.set(
                position[0],
                -originalBounds.min.y * finalScale,
                position[1]
            );

            flower.rotation.y = index * 1.7;

            flower.traverse(child => {

                if (child.isMesh) {

                    child.castShadow = true;
                    child.receiveShadow = true;

                }

            });

            scene.add(flower);

            // Record the actual flower position
            const flowerBounds = new THREE.Box3()
                .setFromObject(flower);

            const flowerTop = flowerBounds.max.y;

            flowers.push({

                object: flower,

                position: new THREE.Vector3(
                    position[0],
                    flowerTop,
                    position[1]
                ),

                cooldown: 0,
                drinking: false

            });

        });

        flowersLoaded = true;
        updateLoading();

    },

    undefined,

    function (error) {

        console.error('Flower loading error:', error);

        showError(
            'Could not load flowers. Check the flower filename and models folder.'
        );

    }

);


// ==================================================
// HUMMINGBIRD
// ==================================================

let bird = null;
let mixer = null;

const birdHolder = new THREE.Group();

scene.add(birdHolder);

birdHolder.position.set(0, 1.5, 2);


// Flight data

const flight = {

    velocity: new THREE.Vector3(),

    speed: CONFIG.flightSpeed,

    state: 'flying',

    targetFlower: null,

    drinkingTimer: 0,

    nectar: 0

};


loader.load(

    './models/hummingbird___flying020.glb',

    function (gltf) {

        bird = gltf.scene;

        // Measure the model
        const bounds = new THREE.Box3()
            .setFromObject(bird);

        const size = new THREE.Vector3();
        const center = new THREE.Vector3();

        bounds.getSize(size);
        bounds.getCenter(center);

        if (size.y <= 0) {
            showError('The hummingbird model has invalid dimensions.');
            return;
        }

        // Automatically resize bird
        const scale = CONFIG.birdHeight / size.y;

        bird.scale.setScalar(scale);

        // Center bird inside its movement container
        bird.position.set(
            -center.x * scale,
            -center.y * scale,
            -center.z * scale
        );

        bird.traverse(child => {

            if (child.isMesh) {

                child.castShadow = true;
                child.receiveShadow = true;

            }

        });

        birdHolder.add(bird);


        // Start hummingbird animation
        if (gltf.animations.length > 0) {

            mixer = new THREE.AnimationMixer(bird);

            const action = mixer.clipAction(
                gltf.animations[0]
            );

            action.setLoop(
                THREE.LoopRepeat,
                Infinity
            );

            action.play();

        }

        birdLoaded = true;

        updateLoading();

    },

    undefined,

    function (error) {

        console.error('Hummingbird loading error:', error);

        showError(
            'Could not load hummingbird. Check the model filename and models folder.'
        );

    }

);


// ==================================================
// VEGETATION
// ==================================================

const plantGeometry = new THREE.ConeGeometry(
    0.09,
    0.65,
    5
);

const plantMaterial = new THREE.MeshStandardMaterial({
    color: 0x355b2c,
    roughness: 1
});

for (let i = 0; i < 45; i++) {

    const plant = new THREE.Mesh(
        plantGeometry,
        plantMaterial
    );

    plant.position.set(
        (Math.random() - 0.5) * 11,
        0.25,
        (Math.random() - 0.5) * 9
    );

    plant.rotation.z =
        (Math.random() - 0.5) * 0.35;

    plant.scale.setScalar(
        0.6 + Math.random() * 0.8
    );

    scene.add(plant);

}


// ==================================================
// KEYBOARD CONTROLS
// ==================================================

const keys = {};

window.addEventListener('keydown', event => {

    keys[event.code] = true;

    if ([
        'Space',
        'ArrowUp',
        'ArrowDown',
        'ArrowLeft',
        'ArrowRight'
    ].includes(event.code)) {

        event.preventDefault();

    }

});

window.addEventListener('keyup', event => {

    keys[event.code] = false;

});

window.addEventListener('blur', () => {

    Object.keys(keys).forEach(key => {
        keys[key] = false;
    });

});


// ==================================================
// MOVEMENT VECTORS
// ==================================================

const desiredDirection = new THREE.Vector3();

const cameraForward = new THREE.Vector3();

const cameraRight = new THREE.Vector3();

const targetVelocity = new THREE.Vector3();

const tempVector = new THREE.Vector3();


// ==================================================
// FLOWER DETECTION
// ==================================================

function findNearbyFlower() {

    let closestFlower = null;

    let closestDistance = Infinity;

    for (const flower of flowers) {

        if (flower.cooldown > 0 || flower.drinking) {
            continue;
        }

        const dx =
            flower.position.x - birdHolder.position.x;

        const dz =
            flower.position.z - birdHolder.position.z;

        const distance = Math.sqrt(
            dx * dx + dz * dz
        );

        if (
            distance < CONFIG.flowerDetectionDistance &&
            distance < closestDistance
        ) {

            closestDistance = distance;

            closestFlower = flower;

        }

    }

    return closestFlower;

}


// ==================================================
// FLOWER APPROACH
// ==================================================

function beginFlowerVisit(flower) {

    flight.targetFlower = flower;

    flight.state = 'approaching';

    interactionTitle.textContent = 'A flower nearby';

    interactionDescription.textContent =
        'Moving closer to collect nectar...';

    flightStatusText.textContent = 'Approaching flower';

}


// ==================================================
// START NECTAR DRINKING
// ==================================================

function startDrinking(flower) {

    flight.state = 'drinking';

    flight.drinkingTimer = 0;

    flight.velocity.set(0, 0, 0);

    flower.drinking = true;

    nectarIndicator.classList.add('visible');

    nectarProgress.style.width = '0%';

    interactionTitle.textContent = 'Drinking nectar';

    interactionDescription.textContent =
        'Your hummingbird is feeding.';

    flightStatusText.textContent = 'Collecting nectar';

}


// ==================================================
// FINISH NECTAR DRINKING
// ==================================================

function finishDrinking() {

    const flower = flight.targetFlower;

    if (flower) {

        flower.drinking = false;

        flower.cooldown = CONFIG.flowerCooldown;

    }

    flight.nectar++;

    nectarValue.textContent = flight.nectar;

    flight.targetFlower = null;

    flight.state = 'flying';

    nectarIndicator.classList.remove('visible');

    nectarProgress.style.width = '0%';

    interactionTitle.textContent = 'Nectar collected!';

    interactionDescription.textContent =
        'Find another flower to visit.';

    flightStatusText.textContent = 'Ready to fly';

}


// ==================================================
// NORMAL FLIGHT
// ==================================================

function updateNormalFlight(delta) {

    desiredDirection.set(0, 0, 0);

    // Camera-relative direction
    camera.getWorldDirection(cameraForward);

    cameraForward.y = 0;
    cameraForward.normalize();

    cameraRight.crossVectors(
        cameraForward,
        camera.up
    ).normalize();


    if (keys['KeyW']) {
        desiredDirection.add(cameraForward);
    }

    if (keys['KeyS']) {
        desiredDirection.sub(cameraForward);
    }

    if (keys['KeyA']) {
        desiredDirection.sub(cameraRight);
    }

    if (keys['KeyD']) {
        desiredDirection.add(cameraRight);
    }


    // Vertical controls
    if (keys['Space']) {
        desiredDirection.y += 1;
    }

    if (keys['ShiftLeft'] || keys['ShiftRight']) {
        desiredDirection.y -= 1;
    }


    if (desiredDirection.lengthSq() > 0) {

        desiredDirection.normalize();

        targetVelocity.copy(desiredDirection)
            .multiplyScalar(flight.speed);

        flight.velocity.x = THREE.MathUtils.damp(
            flight.velocity.x,
            targetVelocity.x,
            CONFIG.acceleration,
            delta
        );

        flight.velocity.z = THREE.MathUtils.damp(
            flight.velocity.z,
            targetVelocity.z,
            CONFIG.acceleration,
            delta
        );

        flight.velocity.y = THREE.MathUtils.damp(
            flight.velocity.y,
            targetVelocity.y,
            CONFIG.acceleration,
            delta
        );

    } else {

        flight.velocity.x = THREE.MathUtils.damp(
            flight.velocity.x,
            0,
            CONFIG.drag,
            delta
        );

        flight.velocity.z = THREE.MathUtils.damp(
            flight.velocity.z,
            0,
            CONFIG.drag,
            delta
        );

        flight.velocity.y = THREE.MathUtils.damp(
            flight.velocity.y,
            0,
            CONFIG.drag,
            delta
        );

    }


    birdHolder.position.addScaledVector(
        flight.velocity,
        delta
    );


    // World boundaries
    birdHolder.position.x = THREE.MathUtils.clamp(
        birdHolder.position.x,
        -CONFIG.worldBounds,
        CONFIG.worldBounds
    );

    birdHolder.position.z = THREE.MathUtils.clamp(
        birdHolder.position.z,
        -CONFIG.worldBounds,
        CONFIG.worldBounds
    );

    birdHolder.position.y = THREE.MathUtils.clamp(
        birdHolder.position.y,
        CONFIG.minHeight,
        CONFIG.maxHeight
    );


    // Face direction of travel
    const horizontalSpeed = Math.hypot(
        flight.velocity.x,
        flight.velocity.z
    );

    if (horizontalSpeed > 0.12) {

        const targetRotation = Math.atan2(
            -flight.velocity.x,
            -flight.velocity.z
        );

        birdHolder.rotation.y = THREE.MathUtils.damp(
            birdHolder.rotation.y,
            targetRotation,
            CONFIG.turnSpeed,
            delta
        );

    }

}


// ==================================================
// APPROACH FLOWER AUTOMATICALLY
// ==================================================

function updateFlowerApproach(delta) {

    const flower = flight.targetFlower;

    if (!flower) {
        flight.state = 'flying';
        return;
    }

    // Hover slightly beside the flower
    const approachTarget = new THREE.Vector3(
        flower.position.x + CONFIG.flowerHoverDistance,
        Math.max(
            CONFIG.minHeight,
            flower.position.y + 0.55
        ),
        flower.position.z
    );

    tempVector.copy(approachTarget)
        .sub(birdHolder.position);

    const distance = tempVector.length();

    if (distance > 0.01) {

        tempVector.normalize();

        const approachSpeed = Math.min(
            1.3,
            distance * 1.5
        );

        const desiredVelocity = tempVector.multiplyScalar(
            approachSpeed
        );

        flight.velocity.lerp(
            desiredVelocity,
            1 - Math.exp(-2.5 * delta)
        );

        birdHolder.position.addScaledVector(
            flight.velocity,
            delta
        );

    }

    // Face towards the flower
    const targetRotation = Math.atan2(
        -(flower.position.x - birdHolder.position.x),
        -(flower.position.z - birdHolder.position.z)
    );

    birdHolder.rotation.y = THREE.MathUtils.damp(
        birdHolder.rotation.y,
        targetRotation,
        3,
        delta
    );

    if (distance < 0.16) {

        birdHolder.position.copy(approachTarget);

        startDrinking(flower);

    }

}


// ==================================================
// DRINKING BEHAVIOUR
// ==================================================

function updateDrinking(delta, time) {

    flight.drinkingTimer += delta;

    const progress = Math.min(
        flight.drinkingTimer / CONFIG.drinkingDuration,
        1
    );

    nectarProgress.style.width =
        (progress * 100) + '%';


    // Gentle hovering while feeding
    birdHolder.position.y +=
        Math.sin(time * 5) * 0.0015;

    birdHolder.position.x +=
        Math.sin(time * 3) * 0.0008;


    if (progress >= 1) {

        finishDrinking();

    }

}


// ==================================================
// FLOWER COOLDOWNS
// ==================================================

function updateFlowerCooldowns(delta) {

    for (const flower of flowers) {

        if (flower.cooldown > 0) {

            flower.cooldown = Math.max(
                0,
                flower.cooldown - delta
            );

        }

    }

}


// ==================================================
// CAMERA FOLLOW
// ==================================================

const cameraOffset = new THREE.Vector3(
    0,
    2.2,
    5.5
);

const desiredCameraPosition = new THREE.Vector3();

const cameraLookTarget = new THREE.Vector3();

const worldUp = new THREE.Vector3(0, 1, 0);

function updateCamera(delta) {

    if (!bird) return;

    desiredCameraPosition.copy(cameraOffset);

    desiredCameraPosition.applyAxisAngle(
        worldUp,
        birdHolder.rotation.y
    );

    desiredCameraPosition.add(
        birdHolder.position
    );

    camera.position.lerp(
        desiredCameraPosition,
        1 - Math.exp(-2.5 * delta)
    );

    cameraLookTarget.copy(
        birdHolder.position
    );

    cameraLookTarget.y += 0.2;

    camera.lookAt(cameraLookTarget);

}


// ==================================================
// NATURAL BODY MOVEMENT
// ==================================================

function updateBirdBody(time, delta) {

    if (!bird) return;

    if (flight.state === 'drinking') {

        // Small feeding movement
        bird.rotation.x = THREE.MathUtils.damp(
            bird.rotation.x,
            -0.08,
            3,
            delta
        );

        return;

    }

    if (flight.state === 'approaching') {

        bird.rotation.x = THREE.MathUtils.damp(
            bird.rotation.x,
            0.04,
            3,
            delta
        );

        return;

    }

    const speed = flight.velocity.length();

    const targetLean = THREE.MathUtils.clamp(
        flight.velocity.x * -0.08,
        -0.12,
        0.12
    );

    birdHolder.rotation.z = THREE.MathUtils.damp(
        birdHolder.rotation.z,
        targetLean,
        3,
        delta
    );

    // Subtle body bob while flying
    bird.position.y =
        Math.sin(time * 4) * 0.008;

}


// ==================================================
// AUTOMATIC FLOWER DETECTION
// ==================================================

function updateInteraction(delta) {

    if (flight.state === 'flying') {

        const nearbyFlower = findNearbyFlower();

        if (nearbyFlower) {

            beginFlowerVisit(nearbyFlower);

        } else {

            interactionTitle.textContent =
                'Explore the garden';

            interactionDescription.textContent =
                'Find a flower and approach it.';

            flightStatusText.textContent =
                'Ready to fly';

        }

    }

}


// ==================================================
// MAIN GAME LOOP
// ==================================================

const clock = new THREE.Clock();

function animate() {

    requestAnimationFrame(animate);

    const delta = Math.min(
        clock.getDelta(),
        0.04
    );

    const time = clock.elapsedTime;


    // Hummingbird wing animation
    if (mixer) {
        mixer.update(delta);
    }


    // Flower cooldowns
    updateFlowerCooldowns(delta);


    // Bird behaviour
    if (bird) {

        if (flight.state === 'flying') {

            updateNormalFlight(delta);

        }

        else if (flight.state === 'approaching') {

            // Allow manual steering to cancel the automatic approach
            const manualInput =
                keys['KeyW'] ||
                keys['KeyA'] ||
                keys['KeyS'] ||
                keys['KeyD'] ||
                keys['Space'] ||
                keys['ShiftLeft'] ||
                keys['ShiftRight'];

            if (manualInput) {

                flight.state = 'flying';
                flight.targetFlower = null;

                nectarIndicator.classList.remove('visible');

            } else {

                updateFlowerApproach(delta);

            }

        }

        else if (flight.state === 'drinking') {

            updateDrinking(delta, time);

        }


        updateBirdBody(time, delta);

        updateInteraction(delta);

        updateCamera(delta);

    }


    renderer.render(scene, camera);

}

animate();


// ==================================================
// WINDOW RESIZE
// ==================================================

window.addEventListener('resize', () => {

    camera.aspect =
        window.innerWidth / window.innerHeight;

    camera.updateProjectionMatrix();

    renderer.setSize(
        window.innerWidth,
        window.innerHeight
    );

    renderer.setPixelRatio(
        Math.min(window.devicePixelRatio, 1.5)
    );

});


// ==================================================
// ERROR DISPLAY
// ==================================================

function showError(message) {

    console.error(message);

    errorElement.textContent = message;

    errorElement.style.display = 'block';

}
