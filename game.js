/*
  TACTICAL OPERATIONS: URBAN WARFARE
  Client-Side Logic - Rendering, Input, Networking, VFX
*/

const socket = io();
let otherPlayers = {};
let gameState = 'menu';

const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');

const gridSize = 256;
const tileSize = 16;
const renderTileSize = 40;
const screenTiles = Math.ceil(1024 / renderTileSize);

let sensitivity = 1.5;
let map = [];
let terrainGrid = [];

// Tile type constants (must match server)
const TILE_EMPTY = 0;
const TILE_WALL = 1;
const TILE_DESTRUCTIBLE = 2;
const TILE_LOW_COVER = 3;
const TILE_MUD = 4;
const TILE_GRASS = 5;

// Multi-zone capture system
let serverCaptureZones = {
    'alpha': { id: 'alpha', name: 'ALPHA', x: 128*16 - 800, y: 128*16, radius: 300, controllingTeam: 'neutral', captureProgress: 0, status: 'neutral' },
    'bravo': { id: 'bravo', name: 'BRAVO', x: 128*16, y: 128*16, radius: 350, controllingTeam: 'neutral', captureProgress: 0, status: 'neutral' },
    'charlie': { id: 'charlie', name: 'CHARLIE', x: 128*16 + 800, y: 128*16, radius: 300, controllingTeam: 'neutral', captureProgress: 0, status: 'neutral' }
};

const charClasses = {
    assault: { name: 'assault', walkSpeed: 0.8, sprintSpeed: 1.5 },
    juggernaut: { name: 'juggernaut', walkSpeed: 0.5, sprintSpeed: 0.9 }
};

const weapons = {
    pistol: { name: 'pistol', radius: 120, maxAmmo: 7, fireRate: 20, reloadTime: 50, fireMode: 'semi', gunLength: 16, gunColor: '#555' },
    rifle:  { name: 'rifle',  radius: 220, maxAmmo: 30, fireRate: 6, reloadTime: 80, fireMode: 'burst', burstCount: 3, burstDelay: 20, gunLength: 25, gunColor: '#333' },
    mg:     { name: 'mg',     radius: 180,  maxAmmo: 100, fireRate: 5, reloadTime: 120, fireMode: 'auto', gunLength: 28, gunColor: '#222' },
    sniper: { name: 'sniper', radius: 450, maxAmmo: 5, fireRate: 80, reloadTime: 100, fireMode: 'semi', gunLength: 35, gunColor: '#000' }
};

let selectedClass = 'assault';
let selectedWeapon = 'pistol';
let selectedTeam = 'blue';

const knight = {
    x: 128 * 16 - 160, y: 128 * 16, width: 8, height: 8, speed: 0.8,
    hp: 100, maxHp: 100, stamina: 100, maxStamina: 100, isDead: false,
    isAttacking: false, attackTimer: 0, attackAngle: 0, attackRadius: 120,
    currentAmmo: 7, maxAmmo: 7, fireCooldown: 0, isReloading: false, reloadTimer: 0,
    inBurst: false, burstLeft: 0, burstTimer: 0,
    fragGrenades: 1, smokeGrenades: 1,
    isMoving: false, hiddenInGrass: false, terrainModifier: 1.0
};

const virtualMouse = { x: 512, y: 512, isPressed: false, clickHandled: false };

// Visual effects arrays
let tracers = [];
let particles = [];
let clientGrenades = {};
let clientExplosions = {};

// Screen shake system
const screenShake = { intensity: 0, duration: 0 };

// Minimap configuration
const minimapConfig = {
    x: canvas.width - 170,
    y: 10,
    size: 160,
    padding: 5,
    bgColor: 'rgba(10, 15, 26, 0.85)',
    borderColor: '#2d3748',
    wallColor: '#4a5568',
    floorColor: '#1a202c'
};

// ============================================
// AUDIO ENGINE - Web Audio API
// ============================================

let audioCtx = null;
let audioInitialized = false;

function initAudioContext() {
    if (audioInitialized) return;
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    audioInitialized = true;
}

function resumeAudioContext() {
    if (audioCtx && audioCtx.state === 'suspended') {
        audioCtx.resume();
    }
}

function createWhiteNoiseBuffer(duration) {
    const sampleRate = audioCtx.sampleRate;
    const length = duration * sampleRate;
    const buffer = audioCtx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
        data[i] = Math.random() * 2 - 1;
    }
    return buffer;
}

function playGunshotSound(weaponName) {
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    const noiseBuffer = createWhiteNoiseBuffer(0.15);
    const noise = audioCtx.createBufferSource();
    noise.buffer = noiseBuffer;
    const gainNode = audioCtx.createGain();
    gainNode.gain.setValueAtTime(0.4, now);

    if (weaponName === 'sniper') {
        gainNode.gain.setValueAtTime(0.7, now);
        gainNode.gain.exponentialRampToValueAtTime(0.01, now + 0.25);
        const osc = audioCtx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(80, now);
        osc.frequency.exponentialRampToValueAtTime(40, now + 0.15);
        const oscGain = audioCtx.createGain();
        oscGain.gain.setValueAtTime(0.5, now);
        oscGain.gain.exponentialRampToValueAtTime(0.01, now + 0.15);
        osc.connect(oscGain);
        oscGain.connect(audioCtx.destination);
        osc.start(now);
        osc.stop(now + 0.15);
    } else if (weaponName === 'mg') {
        gainNode.gain.setValueAtTime(0.35, now);
        gainNode.gain.exponentialRampToValueAtTime(0.01, now + 0.06);
    } else if (weaponName === 'rifle') {
        gainNode.gain.setValueAtTime(0.45, now);
        gainNode.gain.exponentialRampToValueAtTime(0.01, now + 0.1);
    } else {
        gainNode.gain.setValueAtTime(0.3, now);
        gainNode.gain.exponentialRampToValueAtTime(0.01, now + 0.08);
    }

    const filter = audioCtx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(500, now);
    noise.connect(filter);
    filter.connect(gainNode);
    gainNode.connect(audioCtx.destination);
    noise.start(now);
    noise.stop(now + 0.15);
}

function playReloadSound() {
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    const osc1 = audioCtx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(800, now);
    osc1.frequency.exponentialRampToValueAtTime(400, now + 0.1);
    const gain1 = audioCtx.createGain();
    gain1.gain.setValueAtTime(0.2, now);
    gain1.gain.exponentialRampToValueAtTime(0.01, now + 0.1);
    osc1.connect(gain1);
    gain1.connect(audioCtx.destination);
    osc1.start(now);
    osc1.stop(now + 0.1);

    const osc2 = audioCtx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(400, now + 0.12);
    osc2.frequency.exponentialRampToValueAtTime(900, now + 0.22);
    const gain2 = audioCtx.createGain();
    gain2.gain.setValueAtTime(0.01, now + 0.12);
    gain2.gain.linearRampToValueAtTime(0.25, now + 0.14);
    gain2.gain.exponentialRampToValueAtTime(0.01, now + 0.22);
    osc2.connect(gain2);
    gain2.connect(audioCtx.destination);
    osc2.start(now + 0.12);
    osc2.stop(now + 0.22);
}

let zoneAlarmOscillator = null;
let zoneAlarmGain = null;

function playZoneAlarm() {
    if (!audioCtx || zoneAlarmOscillator) return;
    zoneAlarmOscillator = audioCtx.createOscillator();
    zoneAlarmOscillator.type = 'sine';
    zoneAlarmOscillator.frequency.setValueAtTime(150, audioCtx.currentTime);
    zoneAlarmGain = audioCtx.createGain();
    zoneAlarmGain.gain.setValueAtTime(0.08, audioCtx.currentTime);
    const lfo = audioCtx.createOscillator();
    lfo.frequency.setValueAtTime(2, audioCtx.currentTime);
    const lfoGain = audioCtx.createGain();
    lfoGain.gain.setValueAtTime(0.06, audioCtx.currentTime);
    lfo.connect(lfoGain);
    lfoGain.connect(zoneAlarmGain.gain);
    zoneAlarmOscillator.connect(zoneAlarmGain);
    zoneAlarmGain.connect(audioCtx.destination);
    zoneAlarmOscillator.start();
    lfo.start();
}

function stopZoneAlarm() {
    if (zoneAlarmOscillator) {
        zoneAlarmOscillator.stop();
        zoneAlarmOscillator = null;
        zoneAlarmGain = null;
    }
}

function playDeathSound() {
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    const noiseBuffer = createWhiteNoiseBuffer(0.5);
    const noise = audioCtx.createBufferSource();
    noise.buffer = noiseBuffer;
    const filter = audioCtx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2000, now);
    filter.frequency.exponentialRampToValueAtTime(100, now + 0.4);
    const gainNode = audioCtx.createGain();
    gainNode.gain.setValueAtTime(0.5, now);
    gainNode.gain.exponentialRampToValueAtTime(0.01, now + 0.5);
    noise.connect(filter);
    filter.connect(gainNode);
    gainNode.connect(audioCtx.destination);
    noise.start(now);
    noise.stop(now + 0.5);

    const osc = audioCtx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(100, now);
    osc.frequency.exponentialRampToValueAtTime(30, now + 0.4);
    const oscGain = audioCtx.createGain();
    oscGain.gain.setValueAtTime(0.4, now);
    oscGain.gain.exponentialRampToValueAtTime(0.01, now + 0.4);
    osc.connect(oscGain);
    oscGain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.4);
}

// ============================================
// MOVEMENT INTERPOLATION
// ============================================

const LERP_POSITION = 0.25;
const LERP_ANGLE = 0.3;

function initPlayerInterpolation(player) {
    player.targetX = player.x;
    player.targetY = player.y;
    player.targetAngle = player.angle;
    return player;
}

function updatePlayerInterpolation() {
    Object.keys(otherPlayers).forEach(id => {
        const p = otherPlayers[id];
        if (p.hp <= 0 || p.isDead) return;
        p.x += (p.targetX - p.x) * LERP_POSITION;
        p.y += (p.targetY - p.y) * LERP_POSITION;
        p.angle += (p.targetAngle - p.angle) * LERP_ANGLE;
    });
}

// ============================================
// PARTICLE SYSTEM - Visual Feedback
// ============================================

function spawnMuzzleFlash(x, y, angle, weaponName) {
    const count = 3 + Math.floor(Math.random() * 3);
    const spread = 0.15;
    for (let i = 0; i < count; i++) {
        const particleAngle = angle + (Math.random() - 0.5) * spread;
        const speed = 2 + Math.random() * 2;
        particles.push({
            x: x, y: y,
            vx: Math.cos(particleAngle) * speed,
            vy: Math.sin(particleAngle) * speed,
            color: Math.random() > 0.3 ? '#f39c12' : '#f1c40f',
            alpha: 1,
            size: 1.5 + Math.random() * 1.5,
            decay: 0.15 + Math.random() * 0.1
        });
    }
}

function spawnWallSparks(x, y, impactAngle) {
    const count = 5 + Math.floor(Math.random() * 4);
    for (let i = 0; i < count; i++) {
        const spreadAngle = Math.PI + (Math.random() - 0.5) * Math.PI * 0.6;
        const speed = 1.5 + Math.random() * 2;
        particles.push({
            x: x, y: y,
            vx: Math.cos(impactAngle + spreadAngle) * speed,
            vy: Math.sin(impactAngle + spreadAngle) * speed,
            color: Math.random() > 0.4 ? '#a0aec0' : '#ecc94b',
            alpha: 1,
            size: 1 + Math.random() * 1,
            decay: 0.08 + Math.random() * 0.04,
            friction: 0.85
        });
    }
}

function spawnWoodDebris(x, y, impactAngle) {
    const count = 8 + Math.floor(Math.random() * 5);
    for (let i = 0; i < count; i++) {
        const angle = impactAngle + (Math.random() - 0.5) * Math.PI;
        const speed = 1.5 + Math.random() * 2.5;
        particles.push({
            x: x, y: y,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            color: Math.random() > 0.5 ? '#8B4513' : '#A0522D',
            alpha: 1,
            size: 1.5 + Math.random() * 2,
            decay: 0.06 + Math.random() * 0.03,
            friction: 0.9,
            type: 'debris'
        });
    }
}

function spawnBloodSplatter(x, y, damage) {
    const count = 6 + Math.floor(Math.random() * 5);
    const intensity = Math.min(damage / 20, 1);
    for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = (1.5 + Math.random() * 2.5) * intensity;
        particles.push({
            x: x, y: y,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            color: Math.random() > 0.3 ? '#c0392b' : '#e74c3c',
            alpha: 1,
            size: 1.5 + Math.random() * 2 * intensity,
            decay: 0.04 + Math.random() * 0.02,
            friction: 0.92
        });
    }
}

// ============================================
// SCREEN SHAKE SYSTEM
// ============================================

function triggerScreenShake(intensity) {
    screenShake.intensity = Math.max(screenShake.intensity, intensity);
    screenShake.duration = Math.max(screenShake.duration, 8);
}

function updateScreenShake() {
    if (screenShake.intensity > 0) {
        screenShake.intensity *= 0.85;
        if (screenShake.intensity < 0.3) {
            screenShake.intensity = 0;
            screenShake.duration = 0;
        }
    }
}

function applyScreenShake(ctx) {
    if (screenShake.intensity > 0) {
        const offsetX = (Math.random() - 0.5) * screenShake.intensity * 2;
        const offsetY = (Math.random() - 0.5) * screenShake.intensity * 2;
        ctx.translate(offsetX, offsetY);
    }
}

// ============================================
// MINIMAP SYSTEM
// ============================================

function drawMinimap(ctx) {
    const mm = minimapConfig;
    const scale = mm.size / (gridSize * tileSize);

    ctx.save();
    ctx.fillStyle = mm.bgColor;
    ctx.strokeStyle = mm.borderColor;
    ctx.lineWidth = 2;
    ctx.fillRect(mm.x, mm.y, mm.size, mm.size);
    ctx.strokeRect(mm.x, mm.y, mm.size, mm.size);

    ctx.beginPath();
    ctx.rect(mm.x, mm.y, mm.size, mm.size);
    ctx.clip();

    ctx.translate(mm.x + mm.padding, mm.y + mm.padding);

    const innerSize = mm.size - mm.padding * 2;
    const tileScale = innerSize / gridSize;

    // Draw map tiles
    for (let r = 0; r < gridSize; r += 2) {
        for (let c = 0; c < gridSize; c += 2) {
            const tile = map[r]?.[c] ?? TILE_WALL;
            ctx.fillStyle = tile === TILE_WALL ? mm.wallColor : mm.floorColor;
            ctx.fillRect(c * tileScale, r * tileScale, tileScale * 2, tileScale * 2);
        }
    }

    // Draw capture zones
    Object.values(serverCaptureZones).forEach(zone => {
        const zoneX = zone.x * scale;
        const zoneY = zone.y * scale;
        const zoneRadius = zone.radius * scale;

        ctx.beginPath();
        ctx.arc(zoneX, zoneY, zoneRadius, 0, Math.PI * 2);

        if (zone.controllingTeam === 'blue') {
            ctx.strokeStyle = '#3498db';
            ctx.fillStyle = 'rgba(52, 152, 219, 0.2)';
        } else if (zone.controllingTeam === 'red') {
            ctx.strokeStyle = '#e74c3c';
            ctx.fillStyle = 'rgba(231, 76, 60, 0.2)';
        } else {
            ctx.strokeStyle = '#6b7280';
            ctx.fillStyle = 'rgba(107, 114, 128, 0.1)';
        }

        ctx.lineWidth = 1.5;
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = ctx.strokeStyle;
        ctx.font = 'bold 8px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(zone.name[0], zoneX, zoneY + 3);
    });

    // Draw other players
    Object.keys(otherPlayers).forEach(id => {
        const p = otherPlayers[id];
        if (p.hp <= 0 || p.isDead) return;
        if (p.hiddenInGrass && p.team !== selectedTeam) return; // Hidden enemy

        const px = p.x * scale;
        const py = p.y * scale;
        ctx.fillStyle = p.team === selectedTeam ? '#3498db' : '#e74c3c';
        ctx.beginPath();
        ctx.arc(px, py, 2.5, 0, Math.PI * 2);
        ctx.fill();
    });

    // Draw local player
    const localX = knight.x * scale;
    const localY = knight.y * scale;
    ctx.fillStyle = '#2ecc71';
    ctx.beginPath();
    ctx.arc(localX, localY, 3.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#2ecc71';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(localX, localY);
    ctx.lineTo(
        localX + Math.cos(knight.attackAngle) * 8,
        localY + Math.sin(knight.attackAngle) * 8
    );
    ctx.stroke();

    ctx.restore();
}

// ============================================
// COLLISION & PHYSICS
// ============================================

function isTileSolid(tileType) {
    return tileType === TILE_WALL || tileType === TILE_DESTRUCTIBLE || tileType === TILE_LOW_COVER;
}

function canMoveTo(nx, ny, cw, ch) {
    const pts = [{x: nx, y: ny}, {x: nx + cw, y: ny}, {x: nx, y: ny + ch}, {x: nx + cw, y: ny + ch}];
    for (let p of pts) {
        let tx = Math.floor(p.x / tileSize), ty = Math.floor(p.y / tileSize);
        if (tx < 0 || tx >= gridSize || ty < 0 || ty >= gridSize) return false;
        if (isTileSolid(map[ty]?.[tx])) return false;
    }
    return true;
}

function isLineBlockedByWall(x1, y1, x2, y2) {
    let steps = Math.ceil(Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1)) / 4);
    for (let i = 0; i <= steps; i++) {
        let t = i / steps;
        let tx = Math.floor((x1 + (x2 - x1) * t) / tileSize);
        let ty = Math.floor((y1 + (y2 - y1) * t) / tileSize);
        if (tx >= 0 && tx < gridSize && ty >= 0 && ty < gridSize) {
            const tile = map[ty]?.[tx];
            if (tile === TILE_WALL || tile === TILE_DESTRUCTIBLE) return true;
        }
    }
    return false;
}

function hasLineOfSight(x1, y1, x2, y2) {
    return !isLineBlockedByWall(x1, y1, x2, y2);
}

function getTerrainAt(x, y) {
    const tx = Math.floor(x / tileSize);
    const ty = Math.floor(y / tileSize);
    if (tx < 0 || tx >= gridSize || ty < 0 || ty >= gridSize) return 0;
    return terrainGrid[ty]?.[tx] ?? 0;
}

function getTerrainModifier(x, y) {
    const terrain = getTerrainAt(x, y);
    if (terrain === TILE_MUD) return 0.6;
    return 1.0;
}

function isGrassAt(x, y) {
    return getTerrainAt(x, y) === TILE_GRASS;
}

// ============================================
// PARTICLE COLLISION WITH WALLS
// ============================================

function updateParticlesWithCollision() {
    particles = particles.filter(p => {
        // Predict next position
        const nextX = p.x + p.vx;
        const nextY = p.y + p.vy;

        const tx = Math.floor(nextX / tileSize);
        const ty = Math.floor(nextY / tileSize);

        // Check if next position is inside a wall
        if (tx >= 0 && tx < gridSize && ty >= 0 && ty < gridSize) {
            const tile = map[ty]?.[tx];
            if (tile === TILE_WALL || tile === TILE_DESTRUCTIBLE) {
                // Particle hit wall - either bounce or destroy
                if (Math.random() < 0.3 && p.type !== 'debris') {
                    // Bounce with 50% energy loss
                    // Determine which axis to bounce
                    const currentTx = Math.floor(p.x / tileSize);
                    const currentTy = Math.floor(p.y / tileSize);

                    if (tx !== currentTx) p.vx *= -0.5;
                    if (ty !== currentTy) p.vy *= -0.5;

                    // Continue with bounce
                    p.x += p.vx;
                    p.y += p.vy;
                } else {
                    // Destroy particle
                    p.alpha = 0;
                    return false;
                }
            } else {
                // No collision, move normally
                p.x = nextX;
                p.y = nextY;
            }
        } else {
            // Out of bounds, destroy
            p.alpha = 0;
            return false;
        }

        // Apply friction if defined
        if (p.friction) {
            p.vx *= p.friction;
            p.vy *= p.friction;
        }

        const decayRate = p.decay || 0.03;
        p.alpha -= decayRate;

        return p.alpha > 0;
    });

    // Hard cap particle count
    if (particles.length > 500) {
        particles = particles.slice(-400);
    }
}

// ============================================
// HIT DETECTION WITH STRICT WALL COLLISION
// ============================================

function checkHitDetection() {
    const wpnRange = weapons[selectedWeapon].radius;
    const startX = knight.x + 4, startY = knight.y + 4;

    // Find exact wall intersection
    let endX = startX + Math.cos(knight.attackAngle) * wpnRange;
    let endY = startY + Math.sin(knight.attackAngle) * wpnRange;

    // Check for wall collision along ray
    let hitWall = false;
    let wallHitX = endX, wallHitY = endY;
    const steps = Math.ceil(wpnRange / 4);

    for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const checkX = startX + (endX - startX) * t;
        const checkY = startY + (endY - startY) * t;
        const tx = Math.floor(checkX / tileSize);
        const ty = Math.floor(checkY / tileSize);

        if (tx >= 0 && tx < gridSize && ty >= 0 && ty < gridSize) {
            const tile = map[ty]?.[tx];
            if (tile === TILE_WALL || tile === TILE_DESTRUCTIBLE || tile === TILE_LOW_COVER) {
                hitWall = true;
                wallHitX = checkX;
                wallHitY = checkY;

                // Spawn appropriate effect
                if (tile === TILE_DESTRUCTIBLE) {
                    spawnWoodDebris(checkX, checkY, knight.attackAngle);
                } else {
                    spawnWallSparks(checkX, checkY, knight.attackAngle);
                }
                break;
            }
        }
    }

    // Update tracer to stop at wall
    tracers.push({
        x1: startX, y1: startY,
        x2: hitWall ? wallHitX : endX,
        y2: hitWall ? wallHitY : endY,
        alpha: 0.6, color: '#f1c40f', width: 1.5
    });

    // Only check player hits if we didn't hit a wall first (or enemy is before wall)
    if (hitWall) {
        // Check if any enemy is between shooter and wall
        let closestTargetId = null;
        let closestDist = Math.sqrt((wallHitX - startX) ** 2 + (wallHitY - startY) ** 2);

        Object.keys(otherPlayers).forEach(id => {
            let target = otherPlayers[id];
            if (target.hp <= 0 || target.isDead || target.team === selectedTeam) return;
            if (target.hiddenInGrass && !target.isAttacking) return; // Can't see hidden enemies

            let targetRadius = 5;
            let dx = wallHitX - startX, dy = wallHitY - startY;
            let t = Math.max(0, Math.min(1, ((target.x - startX) * dx + (target.y - startY) * dy) / (dx * dx + dy * dy)));

            let nearestX = startX + t * dx, nearestY = startY + t * dy;
            let distToRay = Math.sqrt((target.x - nearestX) ** 2 + (target.y - nearestY) ** 2);

            if (distToRay <= targetRadius) {
                let distToShooter = Math.sqrt((target.x - startX) ** 2 + (target.y - startY) ** 2);
                if (distToShooter < closestDist && hasLineOfSight(startX, startY, target.x, target.y)) {
                    closestDist = distToShooter;
                    closestTargetId = id;
                }
            }
        });

        if (closestTargetId) socket.emit('playerHit', closestTargetId);
    } else {
        // No wall hit, check all enemies within range
        let closestTargetId = null;
        let closestDist = Infinity;

        Object.keys(otherPlayers).forEach(id => {
            let target = otherPlayers[id];
            if (target.hp <= 0 || target.isDead || target.team === selectedTeam) return;
            if (target.hiddenInGrass && !target.isAttacking) return;

            let targetRadius = 5;
            let dx = endX - startX, dy = endY - startY;
            let t = Math.max(0, Math.min(1, ((target.x - startX) * dx + (target.y - startY) * dy) / (dx * dx + dy * dy)));

            let nearestX = startX + t * dx, nearestY = startY + t * dy;
            let distToRay = Math.sqrt((target.x - nearestX) ** 2 + (target.y - nearestY) ** 2);

            if (distToRay <= targetRadius) {
                let distToShooter = Math.sqrt((target.x - startX) ** 2 + (target.y - startY) ** 2);
                if (distToShooter < closestDist && hasLineOfSight(startX, startY, target.x, target.y)) {
                    closestDist = distToShooter;
                    closestTargetId = id;
                }
            }
        });

        if (closestTargetId) socket.emit('playerHit', closestTargetId);
    }
}

// ============================================
// GAME LOGIC
// ============================================

function openCharacterSelect() {
    gameState = 'char_select';
    document.getElementById('main-menu').classList.add('hidden');
    document.getElementById('char-select-menu').classList.remove('hidden');
}

function selectTeam(teamName) {
    selectedTeam = teamName;
    document.getElementById('team-blue').classList.remove('active');
    document.getElementById('team-red').classList.remove('active');
    document.getElementById(`team-${teamName}`).classList.add('active');
}

function selectCharacter(className) {
    selectedClass = className;
    document.getElementById('card-assault').classList.remove('active');
    document.getElementById('card-juggernaut').classList.remove('active');
    document.getElementById(`card-${className}`).classList.add('active');
}

function selectWeapon(weaponName) {
    selectedWeapon = weaponName;
    ['pistol', 'rifle', 'mg', 'sniper'].forEach(id => document.getElementById(`wpn-${id}`).classList.remove('active'));
    document.getElementById(`wpn-${weaponName}`).classList.add('active');
}

function updateAmmoUI() {
    const ammoUi = document.getElementById('ammo-ui'); if (!ammoUi) return;
    if (knight.isDead) return;
    if (knight.isReloading) { ammoUi.innerText = "RELOADING..."; ammoUi.style.color = "#e74c3c"; }
    else { ammoUi.innerText = `AMMO: ${knight.currentAmmo} / ${knight.maxAmmo}`; ammoUi.style.color = knight.currentAmmo === 0 ? "#e74c3c" : "#f1c40f"; }

    const grenadeUi = document.getElementById('grenade-ui');
    if (grenadeUi) {
        grenadeUi.innerHTML = `FRAG: ${knight.fragGrenades} | SMOKE: ${knight.smokeGrenades}`;
    }
}

function startGame() {
    gameState = 'playing';
    document.getElementById('char-select-menu').classList.add('hidden');
    document.getElementById('ammo-ui').classList.remove('hidden');
    document.getElementById('grenade-ui').classList.remove('hidden');
    document.getElementById('controls-hint').classList.remove('hidden');
    document.getElementById('scoreboard-ui').classList.remove('hidden');

    initAudioContext();
    resumeAudioContext();

    const config = charClasses[selectedClass];
    const wpnConfig = weapons[selectedWeapon];

    knight.hp = 100; knight.isDead = false;
    knight.speed = config.walkSpeed; knight.maxAmmo = wpnConfig.maxAmmo; knight.currentAmmo = wpnConfig.maxAmmo;
    knight.attackRadius = wpnConfig.radius; knight.isReloading = false; knight.inBurst = false; knight.fireCooldown = 0;
    knight.fragGrenades = 1; knight.smokeGrenades = 1;

    knight.x = selectedTeam === 'blue' ? 128*16 - 160 : 128*16 + 160;
    knight.y = 128*16;

    updateAmmoUI();
    canvas.requestPointerLock();
}

function startReload() {
    if (knight.isReloading || knight.isDead || knight.currentAmmo === knight.maxAmmo) return;
    knight.isReloading = true; knight.inBurst = false;
    knight.reloadTimer = weapons[selectedWeapon].reloadTime;
    playReloadSound();
    updateAmmoUI();
}

// ============================================
// ESCAPE PAUSE MENU FUNCTIONS
// ============================================

function openEscapeMenu() {
    if (document.pointerLockElement === canvas) {
        document.exitPointerLock();
    }
    gameState = 'paused';
    document.getElementById('escape-menu').classList.remove('hidden');
}

function closeEscapeMenu() {
    if (knight.isDead) return;
    gameState = 'playing';
    document.getElementById('escape-menu').classList.add('hidden');
    canvas.requestPointerLock();
}

function abandonMatch() {
    // Emit leave event to server before disconnecting
    socket.emit('leaveMatch');

    // Clear all game state
    otherPlayers = {};
    knight.isDead = false;
    knight.hp = 100;
    knight.currentAmmo = knight.maxAmmo;
    knight.inBurst = false;
    knight.isReloading = false;
    knight.isAttacking = false;

    // Hide all in-game UI elements
    document.getElementById('escape-menu').classList.add('hidden');
    document.getElementById('scoreboard-ui').classList.add('hidden');
    document.getElementById('ammo-ui').classList.add('hidden');
    document.getElementById('grenade-ui').classList.add('hidden');
    document.getElementById('controls-hint').classList.add('hidden');
    document.getElementById('respawn-screen').classList.add('hidden');
    document.getElementById('pause-menu').classList.add('hidden');

    // Show main menu
    gameState = 'menu';
    document.getElementById('main-menu').classList.remove('hidden');
}

// Legacy function for old pause menu compatibility
function resumeGame() {
    if (knight.isDead) return;
    gameState = 'playing';
    document.getElementById('pause-menu').classList.add('hidden');
    canvas.requestPointerLock();
}

function goToMainMenu() {
    location.reload();
}

// ============================================
// SENSITIVITY SLIDER HANDLER
// ============================================

function initSensitivitySlider() {
    const slider = document.getElementById('sensitivity-slider');
    const valueDisplay = document.getElementById('sensitivity-value');

    if (slider && valueDisplay) {
        // Set initial value from current sensitivity
        slider.value = sensitivity;
        valueDisplay.textContent = sensitivity.toFixed(1);

        // Update on slider change
        slider.addEventListener('input', (e) => {
            sensitivity = parseFloat(e.target.value);
            valueDisplay.textContent = sensitivity.toFixed(1);
        });
    }
}

// ============================================
// EVENT LISTENERS
// ============================================

// Pointer lock change - handles ESC key press
document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement !== canvas && gameState === 'playing' && !knight.isDead) {
        openEscapeMenu();
    }
});

// ESC key explicit handler (backup)
window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && gameState === 'playing' && !knight.isDead) {
        openEscapeMenu();
    }
});

window.addEventListener('mousemove', (e) => {
    if (gameState !== 'playing' || knight.isDead) return;
    virtualMouse.x = Math.max(0, Math.min(canvas.width, virtualMouse.x + e.movementX * sensitivity));
    virtualMouse.y = Math.max(0, Math.min(canvas.height, virtualMouse.y + e.movementY * sensitivity));
});

canvas.addEventListener('mousedown', (e) => { if (e.button === 0 && !knight.isDead) virtualMouse.isPressed = true; });
window.addEventListener('mouseup', (e) => { if (e.button === 0) { virtualMouse.isPressed = false; virtualMouse.clickHandled = false; } });

const keys = { w: false, a: false, s: false, d: false, shift: false };
window.addEventListener('keydown', (e) => {
    if (knight.isDead) return;
    let k = e.key.toLowerCase(); if (k in keys) keys[k] = true; if (e.key === 'Shift') keys.shift = true;
    if (k === 'r' && gameState === 'playing') startReload();

    if (k === 'g' && gameState === 'playing' && knight.fragGrenades > 0) {
        throwGrenade('frag');
    }
    if (k === 'f' && gameState === 'playing' && knight.smokeGrenades > 0) {
        throwGrenade('smoke');
    }
});

window.addEventListener('keyup', (e) => { let k = e.key.toLowerCase(); if (k in keys) keys[k] = false; if (e.key === 'Shift') keys.shift = false; });

function throwGrenade(type) {
    if (knight.isDead) return;
    let throwAngle = Math.atan2(virtualMouse.y - canvas.height/2, virtualMouse.x - canvas.width/2);
    socket.emit('throwGrenade', { type: type, angle: throwAngle });
    if (type === 'frag') knight.fragGrenades--;
    if (type === 'smoke') knight.smokeGrenades--;
    updateAmmoUI();
}

function executeSingleShot() {
    if (knight.currentAmmo <= 0) { startReload(); return; }
    knight.currentAmmo--; knight.isAttacking = true; knight.attackTimer = 4; updateAmmoUI();

    playGunshotSound(selectedWeapon);

    const wpnConfig = weapons[selectedWeapon];
    const startX = knight.x + 4, startY = knight.y + 4;

    const gunLength = wpnConfig.gunLength + 8;
    const muzzleX = startX + Math.cos(knight.attackAngle) * gunLength;
    const muzzleY = startY + Math.sin(knight.attackAngle) * gunLength;

    spawnMuzzleFlash(muzzleX, muzzleY, knight.attackAngle, selectedWeapon);

    if (selectedWeapon === 'mg') triggerScreenShake(1);
    else if (selectedWeapon === 'sniper') triggerScreenShake(6);
    else if (selectedWeapon === 'rifle') triggerScreenShake(1.5);
    else triggerScreenShake(0.8);

    checkHitDetection();
}

function updateGame() {
    if (gameState !== 'playing' || knight.isDead) return;

    const config = charClasses[selectedClass];
    const wpnConfig = weapons[selectedWeapon];
    let isMoving = keys.w || keys.s || keys.a || keys.d;

    // Get terrain modifier
    knight.terrainModifier = getTerrainModifier(knight.x, knight.y);

    // Update hidden in grass status
    knight.hiddenInGrass = isGrassAt(knight.x, knight.y) && !isMoving && !knight.isAttacking;

    knight.speed = (keys.shift && isMoving && knight.stamina > 0 ? config.sprintSpeed : config.walkSpeed) * knight.terrainModifier;
    knight.stamina = (keys.shift && isMoving && knight.stamina > 0) ? Math.max(0, knight.stamina - 0.6) : Math.min(knight.maxStamina, knight.stamina + 0.2);

    let nx = knight.x, ny = knight.y;
    if (keys.w) ny -= knight.speed; if (keys.s) ny += knight.speed; if (keys.a) nx -= knight.speed; if (keys.d) nx += knight.speed;
    if (canMoveTo(nx, knight.y, knight.width, knight.height)) knight.x = nx;
    if (canMoveTo(knight.x, ny, knight.width, knight.height)) knight.y = ny;

    knight.attackAngle = Math.atan2(virtualMouse.y - canvas.height/2, virtualMouse.x - canvas.width/2);

    if (knight.isAttacking && --knight.attackTimer <= 0) knight.isAttacking = false;
    if (knight.isReloading && --knight.reloadTimer <= 0) { knight.isReloading = false; knight.currentAmmo = knight.maxAmmo; updateAmmoUI(); }
    if (knight.fireCooldown > 0) knight.fireCooldown--;

    if (!knight.isReloading) {
        if (wpnConfig.fireMode === 'burst' && knight.inBurst) {
            if (--knight.burstTimer <= 0) {
                executeSingleShot(); knight.burstLeft--;
                if (knight.burstLeft > 0 && knight.currentAmmo > 0) knight.burstTimer = wpnConfig.fireRate;
                else { knight.inBurst = false; knight.fireCooldown = wpnConfig.burstDelay; }
            }
        } else if (virtualMouse.isPressed && knight.fireCooldown <= 0) {
            if (wpnConfig.fireMode === 'auto') { executeSingleShot(); knight.fireCooldown = wpnConfig.fireRate; }
            else if (wpnConfig.fireMode === 'burst') { knight.inBurst = true; knight.burstLeft = wpnConfig.burstCount; knight.burstTimer = 0; }
            else if (wpnConfig.fireMode === 'semi' && !virtualMouse.clickHandled) { executeSingleShot(); knight.fireCooldown = wpnConfig.fireRate; virtualMouse.clickHandled = true; }
        }
    }

    socket.emit('playerMovement', {
        x: knight.x, y: knight.y, angle: knight.attackAngle,
        class: selectedClass, weapon: selectedWeapon, team: selectedTeam, isAttacking: knight.isAttacking,
        fragGrenades: knight.fragGrenades, smokeGrenades: knight.smokeGrenades,
        isMoving: isMoving, hiddenInGrass: knight.hiddenInGrass
    });
}

// ============================================
// RENDERING
// ============================================

function drawDetailedHero(ctx, cx, cy, radius, type, angle, wpnName, isShooting, team, hp, isTargetDead) {
    if (hp <= 0 || isTargetDead) return;
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(angle);
    const wpn = weapons[wpnName] || weapons.pistol;
    ctx.fillStyle = wpn.gunColor; ctx.fillRect(4, -3, wpn.gunLength, 6);

    if (isShooting) {
        ctx.fillStyle = '#f39c12'; ctx.beginPath(); ctx.arc(4 + wpn.gunLength + 4, 0, 6, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = team === 'red' ? '#e74c3c' : '#3498db';
    ctx.beginPath(); ctx.arc(0, 0, radius, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.2)'; ctx.beginPath(); ctx.arc(0, 0, radius * 0.7, 0, Math.PI * 2); ctx.fill();
    ctx.restore();

    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(cx - 15, cy - radius - 10, 30, 4);
    ctx.fillStyle = team === 'red' ? '#e74c3c' : '#3498db'; ctx.fillRect(cx - 15, cy - radius - 10, 30 * (hp / 100), 4);
}

function drawCaptureZone(ctx, zone, cameraX, cameraY) {
    let zoneVisualX = zone.x * (renderTileSize / tileSize) - cameraX;
    let zoneVisualY = zone.y * (renderTileSize / tileSize) - cameraY;
    let zoneVisualRadius = zone.radius * (renderTileSize / tileSize);

    let zoneColor = 'rgba(156, 163, 175, 0.1)';
    let borderColor = '#4b5563';
    let textColor = '#fff';

    if (zone.controllingTeam === 'blue') {
        zoneColor = 'rgba(52, 152, 219, 0.15)';
        borderColor = '#3498db';
        textColor = '#3498db';
    } else if (zone.controllingTeam === 'red') {
        zoneColor = 'rgba(231, 76, 60, 0.15)';
        borderColor = '#e74c3c';
        textColor = '#e74c3c';
    }

    if (zone.status === 'contested') {
        let pulseIntensity = Math.sin(Date.now() * 0.01) * 0.3 + 0.7;
        zoneColor = `rgba(255, 255, 0, ${0.2 * pulseIntensity})`;
        borderColor = '#f1c40f';
        textColor = '#f1c40f';
    }

    ctx.save();
    ctx.fillStyle = zoneColor;
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = zone.status === 'contested' ? 6 : 4;
    ctx.beginPath();
    ctx.arc(zoneVisualX, zoneVisualY, zoneVisualRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = textColor;
    ctx.font = 'bold 24px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`POINT ${zone.name}`, zoneVisualX, zoneVisualY - 15);

    if (zone.captureProgress !== 0) {
        ctx.font = 'bold 16px monospace';
        ctx.fillText(`${Math.abs(zone.captureProgress)}%`, zoneVisualX, zoneVisualY + 15);
    }

    ctx.restore();
}

function drawGrenade(ctx, grenade, cameraX, cameraY) {
    let grenadeVisualX = grenade.x * (renderTileSize / tileSize) - cameraX;
    let grenadeVisualY = grenade.y * (renderTileSize / tileSize) - cameraY;

    ctx.save();
    ctx.fillStyle = grenade.type === 'frag' ? '#e74c3c' : '#95a5a6';
    ctx.beginPath();
    ctx.arc(grenadeVisualX, grenadeVisualY, 4, 0, Math.PI * 2);
    ctx.fill();

    if (grenade.type === 'frag') {
        ctx.strokeStyle = '#f1c40f';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(grenadeVisualX, grenadeVisualY, 8, 0, Math.PI * 2 * (grenade.timer / 120));
        ctx.stroke();
    }
    ctx.restore();
}

function drawSmokeCloud(ctx, smoke, cameraX, cameraY) {
    let smokeVisualX = smoke.x * (renderTileSize / tileSize) - cameraX;
    let smokeVisualY = smoke.y * (renderTileSize / tileSize) - cameraY;
    let smokeVisualRadius = smoke.radius * (renderTileSize / tileSize);

    ctx.save();
    let gradient = ctx.createRadialGradient(smokeVisualX, smokeVisualY, 0, smokeVisualX, smokeVisualY, smokeVisualRadius);
    gradient.addColorStop(0, 'rgba(200, 200, 200, 0.8)');
    gradient.addColorStop(0.7, 'rgba(150, 150, 150, 0.4)');
    gradient.addColorStop(1, 'rgba(100, 100, 100, 0.1)');
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(smokeVisualX, smokeVisualY, smokeVisualRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
}

function drawTile(ctx, tile, terrain, drawX, drawY, size) {
    // Draw base tile
    if (tile === TILE_WALL) {
        ctx.fillStyle = '#374151';
        ctx.fillRect(drawX, drawY, size, size);
        ctx.strokeStyle = '#1f2937';
        ctx.lineWidth = 2;
        ctx.strokeRect(drawX, drawY, size, size);
    } else if (tile === TILE_DESTRUCTIBLE) {
        // Wooden crate
        ctx.fillStyle = '#8B4513';
        ctx.fillRect(drawX, drawY, size, size);
        ctx.strokeStyle = '#5D3A1A';
        ctx.lineWidth = 2;
        ctx.strokeRect(drawX, drawY, size, size);
        // Draw crate X pattern
        ctx.strokeStyle = '#6B4423';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(drawX, drawY);
        ctx.lineTo(drawX + size, drawY + size);
        ctx.moveTo(drawX + size, drawY);
        ctx.lineTo(drawX, drawY + size);
        ctx.stroke();
    } else if (tile === TILE_LOW_COVER) {
        // Sandbags
        ctx.fillStyle = '#C2B280';
        ctx.fillRect(drawX, drawY, size, size);
        ctx.strokeStyle = '#8B7355';
        ctx.lineWidth = 2;
        ctx.strokeRect(drawX, drawY, size, size);
        // Draw bag texture
        ctx.fillStyle = '#A0926A';
        ctx.fillRect(drawX + 2, drawY + 2, size/2 - 2, size - 4);
        ctx.fillRect(drawX + size/2, drawY + 2, size/2 - 2, size - 4);
    } else {
        // Empty floor - check terrain
        if (terrain === TILE_MUD) {
            ctx.fillStyle = '#4A3728';
            ctx.fillRect(drawX, drawY, size, size);
            ctx.strokeStyle = '#3A2A1E';
            ctx.lineWidth = 0.5;
            ctx.strokeRect(drawX, drawY, size, size);
        } else if (terrain === TILE_GRASS) {
            ctx.fillStyle = '#2D5A27';
            ctx.fillRect(drawX, drawY, size, size);
            ctx.strokeStyle = '#1E4620';
            ctx.lineWidth = 0.5;
            ctx.strokeRect(drawX, drawY, size, size);
            // Draw grass tufts
            ctx.fillStyle = '#3D7A37';
            for (let i = 0; i < 3; i++) {
                const gx = drawX + 5 + Math.random() * (size - 10);
                const gy = drawY + 5 + Math.random() * (size - 10);
                ctx.fillRect(gx, gy, 2, 6);
            }
        } else {
            // Default floor
            ctx.fillStyle = '#1f2937';
            ctx.fillRect(drawX, drawY, size, size);
            ctx.strokeStyle = '#111827';
            ctx.lineWidth = 0.5;
            ctx.strokeRect(drawX, drawY, size, size);
        }
    }
}

function drawTracers(ctx, cameraX, cameraY) {
    tracers.forEach(tracer => {
        let x1 = tracer.x1 * (renderTileSize / tileSize) - cameraX;
        let y1 = tracer.y1 * (renderTileSize / tileSize) - cameraY;
        let x2 = tracer.x2 * (renderTileSize / tileSize) - cameraX;
        let y2 = tracer.y2 * (renderTileSize / tileSize) - cameraY;

        ctx.save();
        ctx.globalAlpha = tracer.alpha;
        ctx.strokeStyle = tracer.color;
        ctx.lineWidth = tracer.width;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.restore();
    });
}

function drawParticles(ctx, cameraX, cameraY) {
    particles.forEach(particle => {
        let px = particle.x * (renderTileSize / tileSize) - cameraX;
        let py = particle.y * (renderTileSize / tileSize) - cameraY;

        ctx.save();
        ctx.globalAlpha = particle.alpha;
        ctx.fillStyle = particle.color;
        ctx.beginPath();
        ctx.arc(px, py, particle.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    });
}

function drawGame() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (gameState !== 'playing' && gameState !== 'paused' && gameState !== 'victory') return;

    let cameraX = knight.x * (renderTileSize / tileSize) - canvas.width / 2;
    let cameraY = knight.y * (renderTileSize / tileSize) - canvas.height / 2;

    ctx.save();
    applyScreenShake(ctx);

    let startC = Math.floor(cameraX / renderTileSize) - 2, endC = startC + screenTiles + 4;
    let startR = Math.floor(cameraY / renderTileSize) - 2, endR = startR + screenTiles + 4;

    // Draw map tiles
    for (let r = startR; r < endR; r++) {
        for (let c = startC; c < endC; c++) {
            if (r >= 0 && r < gridSize && c >= 0 && c < gridSize) {
                let drawX = c * renderTileSize - cameraX, drawY = r * renderTileSize - cameraY;
                const tile = map[r]?.[c] ?? TILE_WALL;
                const terrain = terrainGrid[r]?.[c] ?? 0;
                drawTile(ctx, tile, terrain, drawX, drawY, renderTileSize);
            }
        }
    }

    // Draw capture zones
    Object.values(serverCaptureZones).forEach(zone => {
        drawCaptureZone(ctx, zone, cameraX, cameraY);
    });

    // Draw smoke clouds
    Object.values(clientExplosions).forEach(explosion => {
        if (explosion.type === 'smoke') {
            drawSmokeCloud(ctx, explosion, cameraX, cameraY);
        }
    });

    // Draw grenades
    Object.values(clientGrenades).forEach(grenade => {
        drawGrenade(ctx, grenade, cameraX, cameraY);
    });

    let kVisualRadius = (knight.width * (renderTileSize / tileSize)) / 2;

    // Draw other players
    Object.keys(otherPlayers).forEach((id) => {
        let p = otherPlayers[id];

        // Check if enemy is hidden in grass and we don't have LOS
        if (p.hiddenInGrass && p.team !== selectedTeam && !p.isAttacking) {
            return; // Don't draw hidden enemies
        }

        // Line of Sight check
        if (hasLineOfSight(knight.x + 4, knight.y + 4, p.x + 4, p.y + 4)) {
            drawDetailedHero(ctx, p.x * (renderTileSize / tileSize) - cameraX, p.y * (renderTileSize / tileSize) - cameraY, kVisualRadius, p.class, p.angle, p.weapon, p.isAttacking, p.team, p.hp, p.isDead);
        }
    });

    // Draw local player
    let kCenterX = canvas.width / 2, kCenterY = canvas.height / 2;
    if (gameState !== 'victory' && !knight.isDead) {
        drawDetailedHero(ctx, kCenterX, kCenterY, kVisualRadius, selectedClass, knight.attackAngle, selectedWeapon, knight.isAttacking, selectedTeam, knight.hp, knight.isDead);
        ctx.fillStyle = 'rgba(0,0,0,0.4)'; ctx.fillRect(kCenterX - 15, kCenterY + kVisualRadius + 6, 30, 3);
        ctx.fillStyle = '#f1c40f'; ctx.fillRect(kCenterX - 15, kCenterY + kVisualRadius + 6, 30 * (knight.stamina / knight.maxStamina), 3);

        // Draw grass camouflage indicator
        if (knight.hiddenInGrass) {
            ctx.fillStyle = 'rgba(0, 255, 0, 0.3)';
            ctx.beginPath();
            ctx.arc(kCenterX, kCenterY, kVisualRadius + 5, 0, Math.PI * 2);
            ctx.fill();
        }
    }

    drawTracers(ctx, cameraX, cameraY);
    drawParticles(ctx, cameraX, cameraY);

    ctx.restore();

    // Draw minimap
    if (gameState === 'playing') {
        drawMinimap(ctx);
    }

    // Draw crosshair
    if (!knight.isDead) {
        ctx.strokeStyle = selectedTeam === 'red' ? '#e74c3c' : '#3498db'; ctx.lineWidth = 2; ctx.beginPath();
        ctx.moveTo(virtualMouse.x - 6, virtualMouse.y); ctx.lineTo(virtualMouse.x + 6, virtualMouse.y);
        ctx.moveTo(virtualMouse.x, virtualMouse.y - 6); ctx.lineTo(virtualMouse.x, virtualMouse.y + 6); ctx.stroke();
    }
}

// ============================================
// SOCKET EVENT HANDLERS
// ============================================

// Receive map data from server
socket.on('mapData', (data) => {
    map = data.map;
    terrainGrid = data.terrainGrid;
    console.log('Map data received:', map.length, 'x', terrainGrid.length, 'tiles');
});

socket.on('currentPlayers', (players) => {
    Object.keys(players).forEach(id => {
        if (id !== socket.id) {
            otherPlayers[id] = initPlayerInterpolation(players[id]);
        }
    });
});

socket.on('newPlayer', (data) => {
    otherPlayers[data.playerId] = initPlayerInterpolation(data.playerInfo);
});

socket.on('playerMoved', (data) => {
    if (otherPlayers[data.playerId]) {
        otherPlayers[data.playerId].targetX = data.playerInfo.x;
        otherPlayers[data.playerId].targetY = data.playerInfo.y;
        otherPlayers[data.playerId].targetAngle = data.playerInfo.angle;
        otherPlayers[data.playerId].class = data.playerInfo.class;
        otherPlayers[data.playerId].weapon = data.playerInfo.weapon;
        otherPlayers[data.playerId].team = data.playerInfo.team;
        otherPlayers[data.playerId].isAttacking = data.playerInfo.isAttacking;
        otherPlayers[data.playerId].fragGrenades = data.playerInfo.fragGrenades;
        otherPlayers[data.playerId].smokeGrenades = data.playerInfo.smokeGrenades;
        otherPlayers[data.playerId].hiddenInGrass = data.playerInfo.hiddenInGrass || false;
    }
});

socket.on('playerDisconnected', (id) => {
    delete otherPlayers[id];
});

socket.on('healthUpdate', (data) => {
    if (data.id === socket.id) {
        if (data.hp < knight.hp) {
            const damage = knight.hp - data.hp;
            const shakeIntensity = Math.min(damage / 10, 5);
            triggerScreenShake(shakeIntensity);
            spawnBloodSplatter(knight.x + 4, knight.y + 4, damage);

            const overlay = document.getElementById('damage-overlay');
            if (overlay) {
                overlay.style.boxShadow = 'inset 0 0 100px rgba(231, 76, 60, 0.8)';
                setTimeout(() => overlay.style.boxShadow = 'inset 0 0 80px rgba(231, 76, 60, 0)', 120);
            }
        }
        knight.hp = data.hp;
    } else if (otherPlayers[data.id]) {
        if (data.hp < otherPlayers[data.id].hp) {
            const damage = otherPlayers[data.id].hp - data.hp;
            spawnBloodSplatter(otherPlayers[data.id].x + 4, otherPlayers[data.id].y + 4, damage);
        }
        otherPlayers[data.id].hp = data.hp;
        if (data.hp <= 0) otherPlayers[data.id].isDead = true;
    }
});

socket.on('youDied', () => {
    knight.isDead = true;
    knight.isAttacking = false;
    virtualMouse.isPressed = false;
    document.exitPointerLock();

    playDeathSound();

    let timerVal = 10;
    const respawnScreen = document.getElementById('respawn-screen');
    const timerUi = document.getElementById('respawn-timer');

    respawnScreen.classList.remove('hidden');
    timerUi.innerText = timerVal;

    let countdown = setInterval(() => {
        timerVal--;
        timerUi.innerText = timerVal;
        if (timerVal <= 0) clearInterval(countdown);
    }, 1000);
});

socket.on('youRespawned', (spawnedData) => {
    document.getElementById('respawn-screen').classList.add('hidden');

    knight.x = spawnedData.x;
    knight.y = spawnedData.y;
    knight.hp = 100;
    knight.isDead = false;
    knight.currentAmmo = knight.maxAmmo;
    knight.inBurst = false;
    knight.isReloading = false;

    updateAmmoUI();
    canvas.requestPointerLock();
});

socket.on('zonesState', (data) => { updateZonesUI(data); });
socket.on('zonesUpdate', (data) => { updateZonesUI(data); });

function updateZonesUI(data) {
    serverCaptureZones = data.captureZones;
    document.getElementById('blue-score-val').innerText = data.scores.blue;
    document.getElementById('red-score-val').innerText = data.scores.red;

    let playAlarm = false;
    let stopAlarm = true;

    Object.keys(serverCaptureZones).forEach(zoneId => {
        let zone = serverCaptureZones[zoneId];
        let indicator = document.getElementById(`zone-${zoneId}`);

        if (indicator) {
            indicator.className = 'zone-indicator';
            if (zone.controllingTeam === 'blue') {
                indicator.classList.add('zone-blue');
            } else if (zone.controllingTeam === 'red') {
                indicator.classList.add('zone-red');
            } else {
                indicator.classList.add('zone-neutral');
            }

            if (zone.status === 'contested') {
                indicator.classList.add('zone-contested');
            }
        }

        if (zone.status === 'contested' || zone.status === 'capturing') {
            const dx = knight.x - zone.x;
            const dy = knight.y - zone.y;
            const distance = Math.sqrt(dx * dx + dy * dy);

            if (distance < zone.radius * 1.5) {
                playAlarm = true;
            }
        }

        if (zone.status === 'contested' || zone.status === 'capturing') {
            stopAlarm = false;
        }
    });

    if (playAlarm && !zoneAlarmOscillator) {
        playZoneAlarm();
    } else if (!playAlarm && zoneAlarmOscillator && stopAlarm) {
        stopZoneAlarm();
    }
}

// Tile destruction handler
socket.on('tileDestroyed', (data) => {
    if (map[data.ty]) {
        map[data.ty][data.tx] = TILE_EMPTY;
    }
    // Spawn wood debris effect
    spawnWoodDebris(data.tx * tileSize + tileSize/2, data.ty * tileSize + tileSize/2, 0);
});

// Bullet hit tile handler
socket.on('bulletHitTile', (data) => {
    if (data.type === 'destructible') {
        spawnWoodDebris(data.x, data.y, 0);
    } else if (data.type === 'wall') {
        spawnWallSparks(data.x, data.y, 0);
    }
});

socket.on('victory', (winnerTeamName) => {
    gameState = 'victory'; document.exitPointerLock();
    document.getElementById('victory-text').innerText = `МАТЧ ЗАВЕРШЕНО! ПЕРЕМОГА: ${winnerTeamName}`;
    document.getElementById('victory-menu').classList.remove('hidden');
    document.getElementById('scoreboard-ui').classList.add('hidden');
    document.getElementById('ammo-ui').classList.add('hidden');
    document.getElementById('grenade-ui').classList.add('hidden');
    document.getElementById('respawn-screen').classList.add('hidden');
});

// Grenade handlers
socket.on('grenadesState', (data) => {
    clientGrenades = data.grenades || {};
    clientExplosions = data.explosions || {};
});

socket.on('grenadeThrown', (grenade) => {
    clientGrenades[grenade.id] = grenade;
});

socket.on('explosion', (data) => {
    for (let i = 0; i < 20; i++) {
        let angle = Math.random() * Math.PI * 2;
        let speed = Math.random() * 3 + 1;
        particles.push({
            x: data.x, y: data.y,
            vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
            alpha: 1, color: Math.random() > 0.5 ? '#f39c12' : '#e74c3c',
            size: Math.random() * 3 + 1
        });
    }
});

socket.on('smokeCloud', (data) => {
    clientExplosions[data.id] = { id: data.id, x: data.x, y: data.y, type: 'smoke', radius: data.radius, duration: 600 };
});

socket.on('smokeExpired', (id) => {
    delete clientExplosions[id];
});

// ============================================
// GAME LOOP
// ============================================

function updateEffects() {
    updateScreenShake();

    tracers = tracers.filter(t => { t.alpha -= 0.05; return t.alpha > 0; });

    updateParticlesWithCollision();

    Object.keys(clientGrenades).forEach(id => {
        let g = clientGrenades[id];
        g.x += g.vx; g.y += g.vy;
        g.vx *= 0.96; g.vy *= 0.96;
        g.timer--;
        if (g.timer <= 0) delete clientGrenades[id];
    });

    Object.keys(clientExplosions).forEach(id => {
        let e = clientExplosions[id];
        if (e.type === 'smoke') {
            e.duration--;
            if (e.duration <= 0) delete clientExplosions[id];
        }
    });
}

function gameLoop() {
    updateGame();
    updatePlayerInterpolation();
    updateEffects();
    drawGame();
    requestAnimationFrame(gameLoop);
}

// Initialize
for (let r = 0; r < gridSize; r++) {
    map[r] = [];
    terrainGrid[r] = [];
    for (let c = 0; c < gridSize; c++) {
        map[r][c] = TILE_WALL;
        terrainGrid[r][c] = 0;
    }
}

// ============================================
// ESCAPE MENU BUTTON HANDLERS
// ============================================

document.getElementById('btn-return-game')?.addEventListener('click', () => {
    closeEscapeMenu();
});

document.getElementById('btn-abandon-match')?.addEventListener('click', () => {
    abandonMatch();
});

// Initialize sensitivity slider
initSensitivitySlider();

// Start game loop
gameLoop();
