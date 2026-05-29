/*
  TACTICAL OPERATIONS: URBAN WARFARE
  Server-Side Logic - Map Generation, Physics, Networking

  Features:
  - Procedural map generation with rooms and corridors
  - Terrain types (default, mud, grass) with movement modifiers
  - Destructible cover (crates) and low cover (sandbags)
  - Multi-zone capture system
  - Full collision verification authority
*/

const express = require('express');
const app = express();
const http = require('http').createServer(app);
const io = require('socket.io')(http, { cors: { origin: "*" } });

app.use(express.static(__dirname));

// ============================================
// CONSTANTS & CONFIGURATION
// ============================================

let players = {};
const gridSize = 256;
const tileSize = 16;

// Tile type constants
const TILE_EMPTY = 0;
const TILE_WALL = 1;
const TILE_DESTRUCTIBLE = 2;  // Wooden crates/barrels
const TILE_LOW_COVER = 3;     // Sandbags - blocks movement, not LOS
const TILE_MUD = 4;          // Swamp/mud terrain
const TILE_GRASS = 5;        // Tall grass/bushes

// Multi-zone capture system
let captureZones = {
    'alpha': {
        id: 'alpha',
        name: 'ALPHA',
        x: 128 * 16 - 800,
        y: 128 * 16,
        radius: 300,
        controllingTeam: 'neutral',
        captureProgress: 0,
        status: 'neutral'
    },
    'bravo': {
        id: 'bravo',
        name: 'BRAVO',
        x: 128 * 16,
        y: 128 * 16,
        radius: 350,
        controllingTeam: 'neutral',
        captureProgress: 0,
        status: 'neutral'
    },
    'charlie': {
        id: 'charlie',
        name: 'CHARLIE',
        x: 128 * 16 + 800,
        y: 128 * 16,
        radius: 300,
        controllingTeam: 'neutral',
        captureProgress: 0,
        status: 'neutral'
    }
};

let scores = { blue: 0, red: 0 };
let gameOver = false;
const MAX_SCORE = 100;

const classDefense = { assault: 1.0, juggernaut: 0.5 };

// Map arrays
let map = Array(gridSize).fill().map(() => Array(gridSize).fill(0));
let terrainGrid = Array(gridSize).fill().map(() => Array(gridSize).fill(0));
let destructibles = {}; // { "row_col": { hp: 50, maxHp: 50 } }

// Grenade system
let grenades = {};
let explosions = {};
let grenadeIdCounter = 0;
const GRENADE_SPEED = 4;
const GRENADE_FRICTION = 0.96;
const FRAG_DAMAGE_RADIUS = 160;
const FRAG_TIMER = 120;
const SMOKE_TIMER = 90;
const SMOKE_RADIUS = 100;
const SMOKE_DURATION = 600;

// Spawn points (will be set during map generation)
let blueSpawnZone = { x: 0, y: 0, width: 0, height: 0 };
let redSpawnZone = { x: 0, y: 0, width: 0, height: 0 };

// ============================================
// PROCEDURAL MAP GENERATION
// ============================================

// Room and Corridor Algorithm for Tactical Urban CQB Layouts
function generateServerMap() {
    // Initialize all tiles as walls (we'll carve out rooms)
    for (let r = 0; r < gridSize; r++) {
        for (let c = 0; c < gridSize; c++) {
            map[r][c] = TILE_WALL;
            terrainGrid[r][c] = 0;
        }
    }

    // Create rooms array
    const rooms = [];
    const numRooms = 40 + Math.floor(Math.random() * 15);

    // Generate rooms with varying sizes
    for (let i = 0; i < numRooms; i++) {
        const roomWidth = 8 + Math.floor(Math.random() * 20);
        const roomHeight = 8 + Math.floor(Math.random() * 20);
        const roomX = 5 + Math.floor(Math.random() * (gridSize - roomWidth - 10));
        const roomY = 5 + Math.floor(Math.random() * (gridSize - roomHeight - 10));

        // Check for overlap with existing rooms
        let overlaps = false;
        for (const existing of rooms) {
            if (roomX < existing.x + existing.width + 3 &&
                roomX + roomWidth + 3 > existing.x &&
                roomY < existing.y + existing.height + 3 &&
                roomY + roomHeight + 3 > existing.y) {
                overlaps = true;
                break;
            }
        }

        if (!overlaps) {
            rooms.push({ x: roomX, y: roomY, width: roomWidth, height: roomHeight });
            carveRoom(roomX, roomY, roomWidth, roomHeight);
        }
    }

    // Connect rooms with corridors
    for (let i = 1; i < rooms.length; i++) {
        const roomA = rooms[i - 1];
        const roomB = rooms[i];
        connectRoomsWithCorridor(roomA, roomB);
    }

    // Guarantee central area is open for capture zones
    carveRoom(118, 118, 20, 20);

    // Set spawn zones far from center
    blueSpawnZone = { x: 10, y: 10, width: 20, height: 20 };
    redSpawnZone = { x: gridSize - 30, y: gridSize - 30, width: 20, height: 20 };

    // Guarantee spawn zones are open
    carveRoom(blueSpawnZone.x, blueSpawnZone.y, blueSpawnZone.width, blueSpawnZone.height);
    carveRoom(redSpawnZone.x, redSpawnZone.y, redSpawnZone.width, redSpawnZone.height);

    // Add terrain variety
    addTerrainVariety(rooms);

    // Add destructible cover
    addDestructibleCover(rooms);

    // Add low cover (sandbags)
    addLowCover(rooms);

    // Final flood-fill to ensure key areas are accessible
    ensureConnectivity();

    console.log(`Map generated: ${rooms.length} rooms, ${Object.keys(destructibles).length} destructibles`);
}

function carveRoom(x, y, width, height) {
    for (let r = y; r < y + height; r++) {
        for (let c = x; c < x + width; c++) {
            if (r > 0 && r < gridSize - 1 && c > 0 && c < gridSize - 1) {
                map[r][c] = TILE_EMPTY;
            }
        }
    }
}

function connectRoomsWithCorridor(roomA, roomB) {
    // Find center points
    const centerA = {
        x: Math.floor(roomA.x + roomA.width / 2),
        y: Math.floor(roomA.y + roomA.height / 2)
    };
    const centerB = {
        x: Math.floor(roomB.x + roomB.width / 2),
        y: Math.floor(roomB.y + roomB.height / 2)
    };

    // Carve L-shaped corridor
    if (Math.random() < 0.5) {
        // Horizontal first, then vertical
        carveHorizontalCorridor(centerA.x, centerB.x, centerA.y);
        carveVerticalCorridor(centerA.y, centerB.y, centerB.x);
    } else {
        // Vertical first, then horizontal
        carveVerticalCorridor(centerA.y, centerB.y, centerA.x);
        carveHorizontalCorridor(centerA.x, centerB.x, centerB.y);
    }
}

function carveHorizontalCorridor(x1, x2, y) {
    const minX = Math.min(x1, x2);
    const maxX = Math.max(x1, x2);
    for (let x = minX; x <= maxX; x++) {
        if (y > 2 && y < gridSize - 3) {
            map[y][x] = TILE_EMPTY;
            // Add corridor width
            if (y > 3) map[y-1][x] = TILE_EMPTY;
            if (y < gridSize - 4) map[y+1][x] = TILE_EMPTY;
        }
    }
}

function carveVerticalCorridor(y1, y2, x) {
    const minY = Math.min(y1, y2);
    const maxY = Math.max(y1, y2);
    for (let y = minY; y <= maxY; y++) {
        if (x > 2 && x < gridSize - 3) {
            map[y][x] = TILE_EMPTY;
            // Add corridor width
            if (x > 3) map[y][x-1] = TILE_EMPTY;
            if (x < gridSize - 4) map[y][x+1] = TILE_EMPTY;
        }
    }
}

function addTerrainVariety(rooms) {
    // Add mud patches in some rooms
    for (const room of rooms) {
        if (Math.random() < 0.3) {
            const mudWidth = Math.floor(room.width * 0.4);
            const mudHeight = Math.floor(room.height * 0.4);
            const mudX = room.x + Math.floor(Math.random() * (room.width - mudWidth));
            const mudY = room.y + Math.floor(Math.random() * (room.height - mudHeight));

            for (let r = mudY; r < mudY + mudHeight && r < gridSize - 1; r++) {
                for (let c = mudX; c < mudX + mudWidth && c < gridSize - 1; c++) {
                    if (map[r][c] === TILE_EMPTY) {
                        terrainGrid[r][c] = TILE_MUD;
                    }
                }
            }
        }

        // Add grass patches in other rooms
        if (Math.random() < 0.25) {
            const grassWidth = Math.floor(room.width * 0.5);
            const grassHeight = Math.floor(room.height * 0.5);
            const grassX = room.x + Math.floor(Math.random() * (room.width - grassWidth));
            const grassY = room.y + Math.floor(Math.random() * (room.height - grassHeight));

            for (let r = grassY; r < grassY + grassHeight && r < gridSize - 1; r++) {
                for (let c = grassX; c < grassX + grassWidth && c < gridSize - 1; c++) {
                    if (map[r][c] === TILE_EMPTY && terrainGrid[r][c] === 0) {
                        terrainGrid[r][c] = TILE_GRASS;
                    }
                }
            }
        }
    }

    // Ensure central capture zone has no terrain modifiers
    for (let r = 115; r < 141; r++) {
        for (let c = 115; c < 141; c++) {
            terrainGrid[r][c] = 0;
        }
    }
}

function addDestructibleCover(rooms) {
    for (const room of rooms) {
        // Add 1-3 destructible crates per room
        const numCrates = Math.floor(Math.random() * 3) + 1;

        for (let i = 0; i < numCrates; i++) {
            const crateX = room.x + 2 + Math.floor(Math.random() * (room.width - 4));
            const crateY = room.y + 2 + Math.floor(Math.random() * (room.height - 4));

            if (map[crateY][crateX] === TILE_EMPTY && !isNearCaptureZone(crateX, crateY)) {
                map[crateY][crateX] = TILE_DESTRUCTIBLE;
                destructibles[`${crateY}_${crateX}`] = { hp: 50, maxHp: 50 };
            }
        }
    }
}

function addLowCover(rooms) {
    for (const room of rooms) {
        // Add sandbag lines along some walls
        if (Math.random() < 0.4) {
            const side = Math.floor(Math.random() * 4);
            const length = 2 + Math.floor(Math.random() * 4);

            for (let i = 0; i < length; i++) {
                let sx, sy;
                switch (side) {
                    case 0: // Top wall
                        sx = room.x + 2 + i;
                        sy = room.y + 1;
                        break;
                    case 1: // Bottom wall
                        sx = room.x + 2 + i;
                        sy = room.y + room.height - 2;
                        break;
                    case 2: // Left wall
                        sx = room.x + 1;
                        sy = room.y + 2 + i;
                        break;
                    case 3: // Right wall
                        sx = room.x + room.width - 2;
                        sy = room.y + 2 + i;
                        break;
                }

                if (sx > 0 && sx < gridSize - 1 && sy > 0 && sy < gridSize - 1) {
                    if (map[sy][sx] === TILE_EMPTY) {
                        map[sy][sx] = TILE_LOW_COVER;
                    }
                }
            }
        }
    }
}

function isNearCaptureZone(x, y) {
    const centerX = 128, centerY = 128;
    return Math.abs(x - centerX) < 15 && Math.abs(y - centerY) < 15;
}

function ensureConnectivity() {
    // Flood fill from center to verify reachability
    const visited = new Set();
    const queue = [{ x: 128, y: 128 }];
    visited.add('128_128');

    while (queue.length > 0) {
        const { x, y } = queue.shift();

        const neighbors = [
            { x: x + 1, y }, { x: x - 1, y },
            { x, y: y + 1 }, { x, y: y - 1 }
        ];

        for (const n of neighbors) {
            const key = `${n.x}_${n.y}`;
            if (!visited.has(key) && n.x > 0 && n.x < gridSize - 1 && n.y > 0 && n.y < gridSize - 1) {
                if (map[n.y][n.x] !== TILE_WALL) {
                    visited.add(key);
                    queue.push(n);
                }
            }
        }
    }

    // If spawn zones not reachable, create direct corridors
    const blueReachable = visited.has(`${blueSpawnZone.x + 10}_${blueSpawnZone.y + 10}`);
    const redReachable = visited.has(`${redSpawnZone.x + 10}_${redSpawnZone.y + 10}`);

    if (!blueReachable) {
        carveVerticalCorridor(blueSpawnZone.y + 10, 128, blueSpawnZone.x + 10);
        carveHorizontalCorridor(blueSpawnZone.x + 10, 128, 128);
    }
    if (!redReachable) {
        carveVerticalCorridor(redSpawnZone.y + 10, 128, redSpawnZone.x + 10);
        carveHorizontalCorridor(redSpawnZone.x + 10, 128, 128);
    }
}

// Initialize map on server start
generateServerMap();

// ============================================
// COLLISION & PHYSICS UTILITIES
// ============================================

// Check if a tile blocks movement
function isTileSolid(tileType) {
    return tileType === TILE_WALL || tileType === TILE_DESTRUCTIBLE || tileType === TILE_LOW_COVER;
}

// Check if a tile blocks line of sight
function isTileBlockingLOS(tileType) {
    return tileType === TILE_WALL || tileType === TILE_DESTRUCTIBLE;
}

// Check if a tile blocks bullets (but might be destructible)
function isTileBlockingBullet(tileType) {
    return tileType === TILE_WALL || tileType === TILE_DESTRUCTIBLE || tileType === TILE_LOW_COVER;
}

function isPositionSafe(x, y) {
    let tx = Math.floor(x / tileSize);
    let ty = Math.floor(y / tileSize);
    if (tx < 0 || tx >= gridSize || ty < 0 || ty >= gridSize) return false;
    return !isTileSolid(map[ty][tx]);
}

function getRespawnCoords(team) {
    let spawned = false;
    let rx = 0, ry = 0;
    let attempts = 0;
    const maxAttempts = 1000;

    while (!spawned && attempts < maxAttempts) {
        attempts++;
        if (team === 'blue') {
            rx = (blueSpawnZone.x + 5 + Math.random() * blueSpawnZone.width) * tileSize;
            ry = (blueSpawnZone.y + 5 + Math.random() * blueSpawnZone.height) * tileSize;
        } else {
            rx = (redSpawnZone.x + 5 + Math.random() * redSpawnZone.width) * tileSize;
            ry = (redSpawnZone.y + 5 + Math.random() * redSpawnZone.height) * tileSize;
        }
        if (isPositionSafe(rx, ry)) spawned = true;
    }

    // Fallback to center if spawn fails
    if (!spawned) {
        rx = 128 * tileSize;
        ry = 128 * tileSize;
    }

    return { x: rx, y: ry };
}

// Get terrain modifier for position
function getTerrainModifier(x, y) {
    const tx = Math.floor(x / tileSize);
    const ty = Math.floor(y / tileSize);
    if (tx < 0 || tx >= gridSize || ty < 0 || ty >= gridSize) return 1.0;

    const terrain = terrainGrid[ty][tx];
    if (terrain === TILE_MUD) return 0.6;
    return 1.0;
}

// Check if player is hidden in grass
function isPlayerHiddenInGrass(x, y, isMoving) {
    const tx = Math.floor(x / tileSize);
    const ty = Math.floor(y / tileSize);
    if (tx < 0 || tx >= gridSize || ty < 0 || ty >= gridSize) return false;
    return terrainGrid[ty][tx] === TILE_GRASS && !isMoving;
}

// ============================================
// BULLET RAYCASTING WITH PRECISION COLLISION
// ============================================

// Raycast to find exact wall intersection point
function raycastBullet(startX, startY, angle, maxRange) {
    const stepSize = 2; // Precision step
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);

    let currentX = startX;
    let currentY = startY;
    let distance = 0;

    while (distance < maxRange) {
        // Step forward
        currentX += dx * stepSize;
        currentY += dy * stepSize;
        distance += stepSize;

        // Check bounds
        if (currentX < 0 || currentX >= gridSize * tileSize ||
            currentY < 0 || currentY >= gridSize * tileSize) {
            return {
                hit: true,
                x: currentX,
                y: currentY,
                tileX: -1,
                tileY: -1,
                type: 'bounds',
                distance: distance
            };
        }

        const tx = Math.floor(currentX / tileSize);
        const ty = Math.floor(currentY / tileSize);

        if (tx >= 0 && tx < gridSize && ty >= 0 && ty < gridSize) {
            const tile = map[ty][tx];

            // Check for wall collision
            if (tile === TILE_WALL) {
                return {
                    hit: true,
                    x: currentX,
                    y: currentY,
                    tileX: tx,
                    tileY: ty,
                    type: 'wall',
                    distance: distance
                };
            }

            // Check for destructible collision
            if (tile === TILE_DESTRUCTIBLE) {
                return {
                    hit: true,
                    x: currentX,
                    y: currentY,
                    tileX: tx,
                    tileY: ty,
                    type: 'destructible',
                    distance: distance
                };
            }

            // Check for low cover collision
            if (tile === TILE_LOW_COVER) {
                return {
                    hit: true,
                    x: currentX,
                    y: currentY,
                    tileX: tx,
                    tileY: ty,
                    type: 'low_cover',
                    distance: distance
                };
            }
        }
    }

    return {
        hit: false,
        x: currentX,
        y: currentY,
        tileX: -1,
        tileY: -1,
        type: 'max_range',
        distance: distance
    };
}

// Damage a destructible tile
function damageDestructible(tx, ty, damage) {
    const key = `${ty}_${tx}`;
    if (destructibles[key]) {
        destructibles[key].hp -= damage;

        if (destructibles[key].hp <= 0) {
            // Destroy the tile
            map[ty][tx] = TILE_EMPTY;
            delete destructibles[key];

            // Notify all clients about the destruction
            io.emit('tileDestroyed', { tx, ty });

            return true; // Tile was destroyed
        }
        return false; // Tile damaged but not destroyed
    }
    return false;
}

// ============================================
// LINE OF SIGHT CHECKING
// ============================================

function hasLineOfSight(x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const distance = Math.sqrt(dx * dx + dy * dy);

    if (distance === 0) return true;

    const steps = Math.ceil(distance / 8);

    for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const checkX = x1 + dx * t;
        const checkY = y1 + dy * t;

        const tx = Math.floor(checkX / tileSize);
        const ty = Math.floor(checkY / tileSize);

        if (tx >= 0 && tx < gridSize && ty >= 0 && ty < gridSize) {
            if (isTileBlockingLOS(map[ty][tx])) {
                return false;
            }
        }
    }

    return true;
}

// ============================================
// HIT DETECTION WITH COLLISION
// ============================================

function checkBulletHitPlayer(shooterId, angle, weaponRange, damage, weaponName) {
    const shooter = players[shooterId];
    if (!shooter || shooter.isDead) return null;

    const startX = shooter.x + 4;
    const startY = shooter.y + 4;

    // Cast the bullet ray
    const rayResult = raycastBullet(startX, startY, angle, weaponRange);

    // Check for wall/doodad hits first
    if (rayResult.hit) {
        if (rayResult.type === 'destructible') {
            // Damage the destructible
            damageDestructible(rayResult.tileX, rayResult.tileY, damage);
            io.emit('bulletHitTile', {
                tx: rayResult.tileX,
                ty: rayResult.tileY,
                type: 'destructible',
                x: rayResult.x,
                y: rayResult.y
            });
        } else if (rayResult.type === 'wall') {
            io.emit('bulletHitTile', {
                tx: rayResult.tileX,
                ty: rayResult.tileY,
                type: 'wall',
                x: rayResult.x,
                y: rayResult.y
            });
        }
    }

    // Now check for player hits along the ray path (but stop at wall)
    let closestTarget = null;
    let closestDistance = rayResult.distance;

    for (const targetId in players) {
        if (targetId === shooterId) continue;

        const target = players[targetId];
        if (target.hp <= 0 || target.isDead) continue;
        if (target.team === shooter.team) continue;

        // Calculate distance from bullet ray to target
        const dx = rayResult.x - startX;
        const dy = rayResult.y - startY;
        const rayLength = Math.sqrt(dx * dx + dy * dy);

        if (rayLength === 0) continue;

        // Project target position onto ray
        const t = Math.max(0, Math.min(1,
            ((target.x - startX) * dx + (target.y - startY) * dy) / (dx * dx + dy * dy)
        ));

        const nearestX = startX + t * dx;
        const nearestY = startY + t * dy;

        const distToRay = Math.sqrt((target.x - nearestX) ** 2 + (target.y - nearestY) ** 2);
        const distFromShooter = Math.sqrt((target.x - startX) ** 2 + (target.y - startY) ** 2);

        // Check if target is hit (within 5 units)
        if (distToRay <= 5 && distFromShooter < closestDistance) {
            // Check line of sight to target
            if (hasLineOfSight(startX, startY, target.x, target.y)) {
                closestTarget = targetId;
                closestDistance = distFromShooter;
            }
        }
    }

    return closestTarget;
}

// ============================================
// GRENADE SYSTEM
// ============================================

function updateGrenades() {
    Object.keys(grenades).forEach(grenadeId => {
        let grenade = grenades[grenadeId];

        // Check wall collision for grenade
        let newX = grenade.x + grenade.vx;
        let newY = grenade.y + grenade.vy;
        let tx = Math.floor(newX / tileSize);
        let ty = Math.floor(newY / tileSize);

        // Bounce off walls
        if (tx >= 0 && tx < gridSize && ty >= 0 && ty < gridSize) {
            if (isTileSolid(map[ty][tx])) {
                // Check horizontal collision
                let txH = Math.floor(grenade.x + grenade.vx) / tileSize;
                if (isTileSolid(map[Math.floor(grenade.y / tileSize)][Math.floor(txH)])) {
                    grenade.vx *= -0.5;
                }
                // Check vertical collision
                let tyV = Math.floor(grenade.y + grenade.vy) / tileSize;
                if (isTileSolid(map[Math.floor(tyV)][Math.floor(grenade.x / tileSize)])) {
                    grenade.vy *= -0.5;
                }
                newX = grenade.x + grenade.vx;
                newY = grenade.y + grenade.vy;
            }
        }

        grenade.x = newX;
        grenade.y = newY;
        grenade.vx *= GRENADE_FRICTION;
        grenade.vy *= GRENADE_FRICTION;

        grenade.timer--;

        if (grenade.timer <= 0) {
            if (grenade.type === 'frag') {
                // Frag explosion
                Object.values(players).forEach(player => {
                    if (player.hp <= 0 || player.isDead) return;

                    let dx = player.x - grenade.x;
                    let dy = player.y - grenade.y;
                    let distance = Math.sqrt(dx * dx + dy * dy);

                    if (distance <= FRAG_DAMAGE_RADIUS) {
                        let damageRatio = 1 - (distance / FRAG_DAMAGE_RADIUS);
                        let damage = Math.floor(60 * damageRatio);

                        const defenseModifier = classDefense[player.class] || 1.0;
                        player.hp = Math.max(0, player.hp - (damage * defenseModifier));

                        let playerId = Object.keys(players).find(id => players[id] === player);
                        if (playerId) {
                            io.emit('healthUpdate', { id: playerId, hp: player.hp, x: player.x, y: player.y });

                            if (player.hp <= 0) {
                                player.isDead = true;
                                player.isAttacking = false;

                                if (grenade.throwerTeam === 'blue') scores.blue = Math.min(MAX_SCORE, scores.blue + 2);
                                if (grenade.throwerTeam === 'red') scores.red = Math.min(MAX_SCORE, scores.red + 2);

                                io.emit('zonesUpdate', { captureZones, scores });
                                io.to(playerId).emit('youDied');

                                setTimeout(() => {
                                    if (players[playerId]) {
                                        let respCoords = getRespawnCoords(player.team);
                                        player.x = respCoords.x;
                                        player.y = respCoords.y;
                                        player.hp = 100;
                                        player.isDead = false;

                                        io.to(playerId).emit('youRespawned', player);
                                        io.emit('healthUpdate', { id: playerId, hp: 100 });
                                    }
                                }, 10 * 1000);
                            }
                        }
                    }
                });

                io.emit('explosion', {
                    x: grenade.x,
                    y: grenade.y,
                    type: 'frag',
                    radius: FRAG_DAMAGE_RADIUS
                });

            } else if (grenade.type === 'smoke') {
                let smokeId = 'smoke_' + grenadeIdCounter++;
                explosions[smokeId] = {
                    id: smokeId,
                    x: grenade.x,
                    y: grenade.y,
                    type: 'smoke',
                    radius: SMOKE_RADIUS,
                    duration: SMOKE_DURATION
                };

                io.emit('smokeCloud', {
                    id: smokeId,
                    x: grenade.x,
                    y: grenade.y,
                    radius: SMOKE_RADIUS
                });
            }

            delete grenades[grenadeId];
        }
    });

    // Update smoke clouds
    Object.keys(explosions).forEach(explosionId => {
        let explosion = explosions[explosionId];
        if (explosion.type === 'smoke') {
            explosion.duration--;
            if (explosion.duration <= 0) {
                io.emit('smokeExpired', explosion.id);
                delete explosions[explosionId];
            }
        }
    });
}

// ============================================
// CAPTURE ZONE LOGIC
// ============================================

function calculateCaptureSpeed(playerCount) {
    if (playerCount === 0) return 0;
    if (playerCount === 1) return 8;
    if (playerCount === 2) return 12;
    if (playerCount >= 3) return 16;
    return 8;
}

function processZoneCapture() {
    if (gameOver) return;

    Object.keys(captureZones).forEach(zoneId => {
        let zone = captureZones[zoneId];
        let blueInZone = 0, redInZone = 0;

        Object.values(players).forEach(p => {
            if (p.hp <= 0 || p.isDead) return;

            let dx = p.x - zone.x;
            let dy = p.y - zone.y;
            let distance = Math.sqrt(dx * dx + dy * dy);

            if (distance <= zone.radius) {
                if (p.team === 'blue') blueInZone++;
                if (p.team === 'red') redInZone++;
            }
        });

        if (blueInZone > 0 && redInZone === 0) {
            zone.status = 'capturing';
            let captureSpeed = calculateCaptureSpeed(blueInZone);
            zone.captureProgress = Math.min(100, zone.captureProgress + captureSpeed);
        } else if (redInZone > 0 && blueInZone === 0) {
            zone.status = 'capturing';
            let captureSpeed = calculateCaptureSpeed(redInZone);
            zone.captureProgress = Math.max(-100, zone.captureProgress - captureSpeed);
        } else if (blueInZone > 0 && redInZone > 0) {
            zone.status = 'contested';
            if (blueInZone > redInZone) {
                zone.captureProgress = Math.min(100, zone.captureProgress + 3);
            } else if (redInZone > blueInZone) {
                zone.captureProgress = Math.max(-100, zone.captureProgress - 3);
            }
        } else {
            zone.status = 'neutral';
            if (zone.captureProgress > 0) {
                zone.captureProgress = Math.max(0, zone.captureProgress - 2);
            } else if (zone.captureProgress < 0) {
                zone.captureProgress = Math.min(0, zone.captureProgress + 2);
            }
        }

        if (zone.captureProgress >= 100) {
            zone.controllingTeam = 'blue';
            zone.status = 'locked';
        } else if (zone.captureProgress <= -100) {
            zone.controllingTeam = 'red';
            zone.status = 'locked';
        } else if (zone.captureProgress === 0) {
            zone.controllingTeam = 'neutral';
        }
    });

    let blueZones = 0, redZones = 0;
    Object.values(captureZones).forEach(zone => {
        if (zone.controllingTeam === 'blue') blueZones++;
        if (zone.controllingTeam === 'red') redZones++;
    });

    if (blueZones > 0) {
        let blueBonus = blueZones === 1 ? 1 : (blueZones === 2 ? 2 : 4);
        scores.blue = Math.min(MAX_SCORE, scores.blue + blueBonus);
    }
    if (redZones > 0) {
        let redBonus = redZones === 1 ? 1 : (redZones === 2 ? 2 : 4);
        scores.red = Math.min(MAX_SCORE, scores.red + redBonus);
    }

    if (scores.blue >= MAX_SCORE || scores.red >= MAX_SCORE) {
        gameOver = true;
        io.emit('victory', scores.blue >= MAX_SCORE ? 'СИНІ (Альфа)' : 'ЧЕРВОНІ (Браво)');
    }

    io.emit('zonesUpdate', { captureZones, scores });
}

// ============================================
// SOCKET.IO CONNECTION HANDLING
// ============================================

io.on('connection', (socket) => {
    console.log(`Player connected: ${socket.id}`);

    let startCoords = getRespawnCoords('blue');
    players[socket.id] = {
        x: startCoords.x,
        y: startCoords.y,
        angle: 0,
        class: 'assault',
        weapon: 'pistol',
        team: 'blue',
        isAttacking: false,
        hp: 100,
        isDead: false,
        fragGrenades: 1,
        smokeGrenades: 1,
        isMoving: false,
        hiddenInGrass: false
    };

    // Send comprehensive initial state
    socket.emit('currentPlayers', players);
    socket.emit('mapData', {
        map: map,
        terrainGrid: terrainGrid,
        destructibles: destructibles
    });
    socket.emit('zonesState', { captureZones, scores });
    socket.emit('grenadesState', { grenades, explosions });
    socket.broadcast.emit('newPlayer', { playerId: socket.id, playerInfo: players[socket.id] });

    // Handle player movement
    socket.on('playerMovement', (movementData) => {
        if (players[socket.id] && !gameOver && !players[socket.id].isDead) {
            players[socket.id].x = movementData.x;
            players[socket.id].y = movementData.y;
            players[socket.id].angle = movementData.angle;
            players[socket.id].class = movementData.class;
            players[socket.id].weapon = movementData.weapon;
            players[socket.id].team = movementData.team;
            players[socket.id].isAttacking = movementData.isAttacking;
            players[socket.id].fragGrenades = movementData.fragGrenades;
            players[socket.id].smokeGrenades = movementData.smokeGrenades;
            players[socket.id].isMoving = movementData.isMoving || false;
            players[socket.id].hiddenInGrass = isPlayerHiddenInGrass(
                movementData.x, movementData.y, movementData.isMoving
            );

            socket.broadcast.emit('playerMoved', { playerId: socket.id, playerInfo: players[socket.id] });
        }
    });

    // Handle shooting with proper raycasting
    socket.on('playerShoot', (data) => {
        if (gameOver) return;
        const shooter = players[socket.id];
        if (!shooter || shooter.isDead) return;

        let damage = 15;
        if (shooter.weapon === 'rifle') damage = 12;
        if (shooter.weapon === 'mg') damage = 10;
        if (shooter.weapon === 'sniper') damage = 65;

        const weaponConfig = {
            pistol: { radius: 120 },
            rifle: { radius: 220 },
            mg: { radius: 180 },
            sniper: { radius: 450 }
        };

        const range = weaponConfig[shooter.weapon]?.radius || 120;

        const targetId = checkBulletHitPlayer(socket.id, data.angle, range, damage, shooter.weapon);

        if (targetId) {
            // Reveal hidden player when shot
            if (players[targetId].hiddenInGrass) {
                players[targetId].hiddenInGrass = false;
            }

            const target = players[targetId];
            const defenseModifier = classDefense[target.class] || 1.0;
            target.hp = Math.max(0, target.hp - (damage * defenseModifier));

            io.emit('healthUpdate', {
                id: targetId,
                hp: target.hp,
                x: target.x,
                y: target.y
            });

            if (target.hp <= 0) {
                target.isDead = true;
                target.isAttacking = false;

                if (shooter.team === 'blue') scores.blue = Math.min(MAX_SCORE, scores.blue + 2);
                if (shooter.team === 'red') scores.red = Math.min(MAX_SCORE, scores.red + 2);

                io.emit('zonesUpdate', { captureZones, scores });
                io.to(targetId).emit('youDied');

                setTimeout(() => {
                    if (players[targetId]) {
                        let respCoords = getRespawnCoords(target.team);
                        target.x = respCoords.x;
                        target.y = respCoords.y;
                        target.hp = 100;
                        target.isDead = false;

                        io.to(targetId).emit('youRespawned', target);
                        io.emit('healthUpdate', { id: targetId, hp: 100 });
                    }
                }, 10 * 1000);
            }
        }
    });

    // Legacy hit handler for backwards compatibility
    socket.on('playerHit', (targetId) => {
        if (gameOver) return;
        const shooter = players[socket.id];
        const target = players[targetId];

        if (shooter && target && !shooter.isDead && !target.isDead && shooter.team !== target.team) {
            // Check if target is hidden in grass and shooter has no LOS
            if (target.hiddenInGrass && !hasLineOfSight(shooter.x, shooter.y, target.x, target.y)) {
                return; // Can't hit hidden player without LOS
            }

            let damage = 15;
            if (shooter.weapon === 'rifle') damage = 12;
            if (shooter.weapon === 'mg') damage = 10;
            if (shooter.weapon === 'sniper') damage = 65;

            const defenseModifier = classDefense[target.class] || 1.0;
            target.hp = Math.max(0, target.hp - (damage * defenseModifier));

            io.emit('healthUpdate', { id: targetId, hp: target.hp, x: target.x, y: target.y });

            if (target.hp <= 0) {
                target.isDead = true;
                target.isAttacking = false;

                if (shooter.team === 'blue') scores.blue = Math.min(MAX_SCORE, scores.blue + 2);
                if (shooter.team === 'red') scores.red = Math.min(MAX_SCORE, scores.red + 2);

                io.emit('zonesUpdate', { captureZones, scores });
                io.to(targetId).emit('youDied');

                setTimeout(() => {
                    if (players[targetId]) {
                        let respCoords = getRespawnCoords(target.team);
                        target.x = respCoords.x;
                        target.y = respCoords.y;
                        target.hp = 100;
                        target.isDead = false;

                        io.to(targetId).emit('youRespawned', target);
                        io.emit('healthUpdate', { id: targetId, hp: 100 });
                    }
                }, 10 * 1000);
            }
        }
    });

    // Handle grenade throwing
    socket.on('throwGrenade', (data) => {
        if (gameOver) return;
        const thrower = players[socket.id];
        if (!thrower || thrower.isDead) return;

        if (data.type === 'frag' && thrower.fragGrenades <= 0) return;
        if (data.type === 'smoke' && thrower.smokeGrenades <= 0) return;

        if (data.type === 'frag') thrower.fragGrenades--;
        if (data.type === 'smoke') thrower.smokeGrenades--;

        let grenadeId = 'grenade_' + grenadeIdCounter++;
        grenades[grenadeId] = {
            id: grenadeId,
            x: thrower.x + 4,
            y: thrower.y + 4,
            vx: Math.cos(data.angle) * GRENADE_SPEED,
            vy: Math.sin(data.angle) * GRENADE_SPEED,
            type: data.type,
            timer: data.type === 'frag' ? FRAG_TIMER : SMOKE_TIMER,
            throwerTeam: thrower.team,
            throwerId: socket.id
        };

        io.emit('grenadeThrown', grenades[grenadeId]);
        socket.broadcast.emit('playerMoved', { playerId: socket.id, playerInfo: thrower });
    });

    // Handle explicit match abandonment
    socket.on('leaveMatch', () => {
        console.log(`Player left match: ${socket.id}`);
        if (players[socket.id]) {
            delete players[socket.id];
            io.emit('playerDisconnected', socket.id);
        }
    });

    socket.on('disconnect', () => {
        console.log(`Player disconnected: ${socket.id}`);
        if (players[socket.id]) {
            delete players[socket.id];
            io.emit('playerDisconnected', socket.id);
        }
    });
});

// Game loops
setInterval(processZoneCapture, 1000);
setInterval(updateGrenades, 1000 / 60);

const PORT = 3000;
http.listen(PORT, () => {
    console.log(`Tactical Server with Procedural Maps running on port ${PORT}`);
});
