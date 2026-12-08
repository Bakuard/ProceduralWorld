import {WebGLRenderer, Assets, Container, Sprite, AnimatedSprite, Graphics, Matrix, Texture, Rectangle} from 'pixi.js';
import {objectTypes} from './objectTypes';
import {SizeUnitsConverter} from './sizeUnitsConverter';
import {Border} from './border';
import {GridStore} from './gridStore';
import {MapGenerator} from './mapGenerator';
import {DOMEventUtil, EventManager, InputEvents} from './events';
import {Vector} from './vector';
import {Camera} from './camera';
import {Calendar} from './calendar';
import {UnorderedPool} from './unorderedPool';
import {IntervalTimer, TimestampIntervalTimer} from './timers';
import {CollisionManager} from './collisions';
import {LightManager} from "./lighting";
import {UIManager} from "./ui";
import {NoiseGenerator} from "./noise";
import * as MathUtil from './mathUtil';
import {TiledParser} from "./tiledParser";
import {SceneManager} from "./scenes";
import {AudioManager} from "./audio";

let globalGameData = {
    config: {},
    allPools: {},
    tiledParser: null,
    uiManager: null,
    lightManager: null,
    collisionManager: null,

    view: {
        domContainer: null,
        renderer: null,
        stage: null,
        allTileSpritesContainer: null,
        objectsSpriteContainer: null,
        debugPhysicsGraphics: null,
        gameObjects: null
    }
}

let sessionData = {
    calendar: null,
    player: null,
    noiseGenerator: null,
    eventManager: null,
    domEventUtil: null,
    camera: null,
    sceneManager: null
}


const slimeStates = Object.freeze({
    idle: 'idle',
    roam: 'roam',
    chase: 'chase',
    attack: 'attack'
});

const tileLayers = Object.freeze({
    ground: 'ground',
    wall: 'wall',
    wallDecor: 'wallDecor'
});


function setSpritePosition(sprite, x, y, border, zIndexOffset = 0) {
    const localX = border.localPixelXFromGlobalPixelX(x);
    const localY = border.localPixelYFromGlobalPixelY(y);
    sprite.position.set(localX, localY);
    sprite.zIndex = y + zIndexOffset;
}

function setAnimation(obj, animationName, onComplete = null) {
    if(obj.animationName === animationName && obj.sprite.playing) return;

    const spritesheet = Assets.get(obj.type);
    const texture = spritesheet.animations[animationName];
    if(texture) {
        const animationConfig = spritesheet.data.animationsConfig[animationName];
        obj.sprite.textures = texture;
        obj.sprite.animationSpeed = animationConfig.frameRate;
        obj.sprite.loop = animationConfig.loop;
        obj.sprite.onComplete = onComplete;
        obj.animationName = animationName;

        obj.sprite.gotoAndPlay(0);
    } else {
        throw `Invalid ${obj.type} animation name: ${animationName}`;
    }
}


function removeGameObj(obj, allPools, lightManager, collisionManager) {
    obj.sprite?.removeFromParent();
    obj.sprite?.stop?.();
    lightManager.unregisterLightPointSprite(obj.lightPoint);
    collisionManager.unregisterBody(obj.body);
    allPools[obj.type]?.release(obj);
}


function debugDrawAllPhysicsBodies(debugPhysicsGraphics, collisionManager, border) {
    debugPhysicsGraphics.clear().setStrokeStyle({ width: 2, color: 0x00ff00 });

    collisionManager.forEachRegisteredBody(body => {
        const width = body.bounds.max.x - body.bounds.min.x;
        const height = body.bounds.max.y - body.bounds.min.y;

        if(body.circleRadius > 0) {
            const centerX = body.bounds.min.x + width / 2;
            const centerY = body.bounds.min.y + height / 2;
            const x = border.localPixelXFromGlobalPixelX(centerX);
            const y = border.localPixelYFromGlobalPixelY(centerY);
            debugPhysicsGraphics.circle(x, y, body.circleRadius).stroke();
        } else {
            const x = border.localPixelXFromGlobalPixelX(body.bounds.min.x);
            const y = border.localPixelYFromGlobalPixelY(body.bounds.min.y);
            debugPhysicsGraphics.rect(x, y, width, height).stroke();
        }
    });
}

function handleFireballAndSlimeCollision(fireball, slime, allPools, gridStore, objectsSpriteContainer, lightManager, collisionManager, audioManager, config) {
    removeGameObj(fireball, allPools, lightManager, collisionManager);
    createExplosion(fireball.x, fireball.y, allPools, gridStore.getBorder(), objectsSpriteContainer, lightManager, collisionManager, audioManager, config);

    if(fireball.owner) {
        slime.currentHealth -= fireball.damage;

        const currentChunk = gridStore.getChunkByPixel(slime.x, slime.y);
        gridStore.forEachChunkInChunkRadius(currentChunk.chunkX, currentChunk.chunkY, 1, chunk => {
            chunk.forEachObjWithType(objectTypes.slime, slimeInChunk => {
                slimeInChunk.aim = fireball.owner;
                if(slimeInChunk.state === slimeStates.idle || slimeInChunk.state === slimeStates.roam) slimeInChunk.state = slimeStates.chase;
                setAnimation(slimeInChunk, 'slime_run');
            });
        });
    }
}


function createPlayerSprite(startAnimationName) {
    const playerSprite = new AnimatedSprite(Assets.get(objectTypes.player).animations[startAnimationName], false);
    playerSprite.anchor.set(0.5, 1);
    return playerSprite;
}

function createEnergyBar(config) {
    return {
        maxEnergy: config.player.energy.maxEnergy,
        currentEnergyLimit: config.player.energy.maxEnergy,
        currentEnergy: config.player.energy.maxEnergy,
        receivedDamaged: 0,
        recoveryTimerPauseInMs: 0
    };
}

function createPlayer(globalPixelX, globalPixelY, collisionManager, eventManager, objectsSpriteContainer, config) {
    const player = {
        type: objectTypes.player,
        x: globalPixelX,
        y: globalPixelY,
        speed: config.player.speed,
        fireTimer: TimestampIntervalTimer.ofMillis(config.player.fireRateInMillis),
        velocity: new Vector(),
        sprite: createPlayerSprite(config.player.startAnimation),
        energy: createEnergyBar(config)
    };
    player.body = collisionManager.createRectCollider(globalPixelX, globalPixelY, config.player.bodyWidth, config.player.bodyHeight, 0.5, 1, player);

    eventManager.registerInbox('Player', InputEvents.KeyW, InputEvents.KeyA, InputEvents.KeyS, InputEvents.KeyD, InputEvents.PointerTap);
    objectsSpriteContainer.addChild(player.sprite);
    setAnimation(player, 'idle');
    return player;
}

function placePlayerInScene(player, pixelX, pixelY, collisionManager) {
    player.x = pixelX;
    player.y = pixelY;
    player.velocity.set(0, 0);
    collisionManager.setPosition(player.body, pixelX, pixelY);
    collisionManager.registerBody(player.body, objectTypes.player);
    setAnimation(player, 'idle');
    player.stepSound = null;
}

function destroyPlayer(player, collisionManager) {
    collisionManager.unregisterBody(player.body);
    player.sprite?.removeFromParent();
    player.sprite?.stop?.();
    player.sprite?.destroy();
}

function updatePlayerView(player, border, ticker) {
    setSpritePosition(player.sprite, player.x, player.y, border);

    if(player.velocity.isZero()) setAnimation(player, 'idle');
    else if(!player.velocity.isZero()) setAnimation(player, 'run');

    if(player.velocity.x !== 0) player.sprite.scale.set(player.velocity.x >= 0 ? 1 : -1, 1);

    player.sprite.update(ticker);
}

function calculatePlayerVelocity(player, eventManager, deltaMS) {
    player.velocity.x = eventManager.hasEvent('Player', InputEvents.KeyD) - eventManager.hasEvent('Player', InputEvents.KeyA);
    player.velocity.y = eventManager.hasEvent('Player', InputEvents.KeyS) - eventManager.hasEvent('Player', InputEvents.KeyW);
    if(player.velocity.y !== 0 && player.velocity.x !== 0) {
        player.velocity.x *= 0.707106; //sin 45 degree
        player.velocity.y *= 0.707106; //cos 45 degree
    }
    player.velocity.scaleBy(player.speed * (deltaMS / 1000));
}

function adjustPlayerVelocityByTiles(player, gridStore, config) {
    if(player.velocity.isZero()) return;

    const halfWidth = config.player.bodyWidth / 2;
    const nextX = player.x + player.velocity.x;
    const nextY = player.y + player.velocity.y;

    const leftFootWall = gridStore.getTileByPixel(nextX - halfWidth, nextY, tileLayers.wall);
    const rightFootWall = gridStore.getTileByPixel(nextX + halfWidth, nextY, tileLayers.wall);
    if(leftFootWall || rightFootWall) player.velocity.set(0, 0);
}

function consumeEnergyWhileMoving(player, config, deltaMS) {
    const energyLossAmount = config.player.energy.runningEnergyLossPerSec * (deltaMS / 1000);
    if(player.energy.currentEnergy < energyLossAmount) return false;

    player.energy.currentEnergy -= energyLossAmount;
    resetRecoverEnergyTimer(player, config);
    return true;
}

function applyPlayerMovement(player, collisionManager, config, deltaMS) {
    if(player.velocity.isZero()) return;

    if(!consumeEnergyWhileMoving(player, config, deltaMS)) {
        player.velocity.set(0, 0);
        return;
    }

    player.x += player.velocity.x;
    player.y += player.velocity.y;
    collisionManager.setPosition(player.body, player.x, player.y);
}

function consumeEnergyWhileAttack(player, config) {
    if(player.energy.currentEnergy < config.player.energy.attackEnergyLossAmount) return false;

    player.energy.currentEnergy -= config.player.energy.attackEnergyLossAmount;
    resetRecoverEnergyTimer(player, config);
    return true;
}

function playerAttack(player, eventManager, calendar, camera, allPools, objectsSpriteContainer, lightManager, collisionManager, audioManager, config) {
    const pointerTap = eventManager.pullEvent('Player', InputEvents.PointerTap);
    if(pointerTap && player.fireTimer.checkThenReset(calendar.getTotalMs()) && consumeEnergyWhileAttack(player, config)) {
        const aimX = camera.toGlobalPixelX(pointerTap.global.x);
        const aimY = camera.toGlobalPixelY(pointerTap.global.y);
        createFireball(player.x, player.y - player.sprite.height / 2, aimX, aimY, config.fireball.lifeTimeInMillis, config.fireball.speed, config.fireball.damage, player, allPools, objectsSpriteContainer, lightManager, collisionManager, config);
        audioManager.play(config.audio.fireballShoot.key);
    }
}

function resetRecoverEnergyTimer(player, config) {
    const currentEnergyPercent = player.energy.currentEnergy / player.energy.maxEnergy;
    player.energy.recoveryTimerPauseInMs = currentEnergyPercent > 0.01 ?
        config.player.energy.recoverEnergyPauseInSec * 1000 : config.player.energy.recoverEnergyPenaltyInSec * 1000;
}

function recoverEnergy(player, config, deltaMS) {
    if(player.energy.recoveryTimerPauseInMs === 0 && player.energy.currentEnergy < player.energy.currentEnergyLimit) {
        const updatedEnergyAmount = player.energy.currentEnergy + config.player.energy.recoverEnergyRatePerSec * (deltaMS / 1000);
        player.energy.currentEnergy = Math.min(updatedEnergyAmount, player.energy.currentEnergyLimit);
    }
    player.energy.recoveryTimerPauseInMs = Math.max(0, player.energy.recoveryTimerPauseInMs - deltaMS);
}

function damagePlayer(player, damage) {
    player.energy.receivedDamaged = Math.min(player.energy.maxEnergy, player.energy.receivedDamaged + damage);
    player.energy.currentEnergyLimit = Math.max(0, player.energy.currentEnergyLimit - damage);
    player.energy.currentEnergy = Math.max(0, player.energy.currentEnergy - damage);
}

function updatePlayerMoveSounds(player, gridStore, audioManager, config) {
    audioManager.setListenerPosition(player.x, player.y);

    if(player.velocity.isZero()) {
        audioManager.stop(player.stepSound);
        player.stepSound = null;
        return;
    }

    const groundTile = gridStore.getTileByPixel(player.x, player.y, tileLayers.ground);

    let audioKey = null;
    if(groundTile?.type === objectTypes.grassTile) audioKey = config.audio.stepOnGrass.key;
    else if(groundTile?.type === objectTypes.sandTile) audioKey = config.audio.stepOnSand.key;
    else if(groundTile?.type === objectTypes.rockFloorTile || groundTile?.type === objectTypes.tombFloorTile) audioKey = config.audio.stepOnStone.key;

    if(player.stepSound?.key == audioKey) return;

    audioManager.stop(player.stepSound);
    player.stepSound = null;
    if(audioKey) player.stepSound = audioManager.play(audioKey);
}

function updatePlayer(player, eventManager, gridStore, collisionManager, calendar, camera, allPools, objectsSpriteContainer, lightManager, audioManager, config, deltaMS) {
    calculatePlayerVelocity(player, eventManager, deltaMS);
    adjustPlayerVelocityByTiles(player, gridStore, config);
    applyPlayerMovement(player, collisionManager, config, deltaMS);
    updatePlayerMoveSounds(player, gridStore, audioManager, config);
    playerAttack(player, eventManager, calendar, camera, allPools, objectsSpriteContainer, lightManager, collisionManager, audioManager, config);
    recoverEnergy(player, config, deltaMS);
}

function checkGameOver(player, uiManager, globalGameData) {
    if(player.energy.receivedDamaged === player.energy.maxEnergy) {
        sessionData.sceneManager.stopCurrentScene();
        removeSession();

        uiManager.showGameOverModal(() => {
            uiManager.hideGameOverModal();
            createSession();
            sessionData.sceneManager.startScene(new MainScene(globalGameData, sessionData));
        });
    }
}


function createExplosionSprite(config) {
    const explosionSprite = new AnimatedSprite(Assets.get(objectTypes.explosion).animations['explode'], false);
    explosionSprite.anchor.set(0.5, 1);
    explosionSprite.scale.set(config.explosion.spriteScale);
    return explosionSprite;
}

function createExplosion(globalPixelX, globalPixelY, allPools, border, objectsSpriteContainer, lightManager, collisionManager, audioManager, config) {
    const explosion = allPools[objectTypes.explosion].acquire(() => (
        {
            type: objectTypes.explosion,
            sprite: createExplosionSprite(config),
            lightPoint: lightManager.createLightPointSprite(config.explosion.lightPoint.radius, config.explosion.lightPoint.color)
        }
    ));
    explosion.x = globalPixelX;
    explosion.y = globalPixelY;
    setSpritePosition(explosion.sprite, globalPixelX, globalPixelY, border);
    lightManager.setLightPointPosition(explosion.lightPoint, globalPixelX, globalPixelY, border);
    setAnimation(explosion, 'explode', () => removeGameObj(explosion, allPools, lightManager, collisionManager));

    objectsSpriteContainer.addChild(explosion.sprite);
    lightManager.registerLightPointSprite(explosion.lightPoint);
    audioManager.playAs3D(config.audio.fireballExplosion.key, globalPixelX, globalPixelY);
}

function updateAllExplosionsView(allPools, ticker) {
    allPools[objectTypes.explosion].forEachUsed(explosion => explosion.sprite.update(ticker));
}


function createFireballSprite(config) {
    const fireballSprite = new AnimatedSprite(Assets.get(objectTypes.fireball).animations['fly'], false);
    fireballSprite.anchor.set(1, 0.5);
    fireballSprite.scale.set(config.fireball.spriteScale);
    return fireballSprite;
}

function createFireball(globalPixelX, globalPixelY, globalAimPixelX, globalAimPixelY, lifeTimeInMillis, speed, damage, owner, allPools, objectsSpriteContainer, lightManager, collisionManager, config) {
    let fireball = allPools[objectTypes.fireball].acquire(() => {
        const newFireball = {
            type: objectTypes.fireball,
            velocity: new Vector(),
            sprite: createFireballSprite(config),
            lightPoint: lightManager.createLightPointSprite(config.fireball.lightPoint.radius, config.fireball.lightPoint.color)
        };
        newFireball.body = collisionManager.createCircleCollider(globalPixelX, globalPixelY, config.fireball.bodyRadius, 1, 0.5, newFireball);
        return newFireball;
    });
    fireball.x = globalPixelX;
    fireball.y = globalPixelY;
    fireball.lifeTimeInMillis = lifeTimeInMillis;
    fireball.speed = speed;
    fireball.damage = damage;
    fireball.owner = owner;
    fireball.velocity.set(globalAimPixelX - globalPixelX, globalAimPixelY - globalPixelY);
    collisionManager.setPosition(fireball.body, globalPixelX, globalPixelY);
    setAnimation(fireball, 'fly');

    objectsSpriteContainer.addChild(fireball.sprite);
    lightManager.registerLightPointSprite(fireball.lightPoint);
    collisionManager.registerBody(fireball.body, objectTypes.fireball);
}

function updateAllFireballsView(allPools, lightManager, border, config, ticker) {
    allPools[objectTypes.fireball].forEachUsed(fireball => {
        setSpritePosition(fireball.sprite, fireball.x, fireball.y, border, config.fireball.zIndexOffset);
        lightManager.setLightPointPosition(fireball.lightPoint, fireball.x, fireball.y, border);
        fireball.sprite.rotation = fireball.velocity.getAngleInRadian();

        fireball.sprite.update(ticker);
    });
}

function calculateFireballVelocity(fireball, deltaMS) {
    fireball.velocity.normalize().scaleBy(fireball.speed * (deltaMS / 1000));
}

function adjustFireballVelocityByTiles(fireball, gridStore) {
    const nextX = fireball.x + fireball.velocity.x;
    const nextY = fireball.y + fireball.velocity.y;

    if(gridStore.getTileByPixel(nextX, nextY, tileLayers.wall)) fireball.velocity.set(0, 0);
}

function applyFireballMovement(fireball, collisionManager) {
    fireball.x += fireball.velocity.x;
    fireball.y += fireball.velocity.y;

    collisionManager.setPositionAndAngle(fireball.body, fireball.x, fireball.y, fireball.velocity.getAngleInRadian());
}

function updateAllFireballs(allPools, gridStore, objectsSpriteContainer, lightManager, collisionManager, audioManager, config, deltaMS) {
    allPools[objectTypes.fireball].forEachUsed(fireball => {
        calculateFireballVelocity(fireball, deltaMS);
        adjustFireballVelocityByTiles(fireball, gridStore);

        fireball.lifeTimeInMillis -= deltaMS;
        if(fireball.lifeTimeInMillis <= 0 || fireball.velocity.isZero()) {
            removeGameObj(fireball, allPools, lightManager, collisionManager);
            createExplosion(fireball.x, fireball.y, allPools, gridStore.getBorder(), objectsSpriteContainer, lightManager, collisionManager, audioManager, config);
        } else {
            applyFireballMovement(fireball, collisionManager);
        }
    });
}


function createSlimeSprite(config) {
    const slimeSprite = new AnimatedSprite(Assets.get(objectTypes.slime).animations['slime_idle'], false);
    slimeSprite.anchor.set(0.5, 1);
    slimeSprite.scale.set(config.slime.spriteScale);
    return slimeSprite;
}

function createSlime(globalPixelX, globalPixelY, chunk, allPools, objectsSpriteContainer, collisionManager, config) {
    const slime = allPools[objectTypes.slime].acquire(() => {
        const result = {
            type: objectTypes.slime,
            speed: config.slime.speed,
            velocity: new Vector(),
            sprite: createSlimeSprite(config)
        };
        result.body = collisionManager.createRectCollider(globalPixelX, globalPixelY, config.slime.bodyWidth, config.slime.bodyHeight, 0.5, 1, result);
        return result;
    });
    slime.x = globalPixelX;
    slime.y = globalPixelY;
    slime.spawnPointX = globalPixelX;
    slime.spawnPointY = globalPixelY;
    slime.aim = { x: globalPixelX, y: globalPixelY };
    slime.state = slimeStates.idle;
    slime.currentHealth = config.slime.maxHealth;
    slime.attackTimer = IntervalTimer.ofSeconds(config.slime.attackRateInSec);
    slime.damage = config.slime.damage;
    slime.idleDurationInMS = config.slime.idleDurationInSec * 1000;
    slime.roamingDurationInMS = config.slime.roamingDurationInSec * 1000;
    slime.isJumping = false;
    slime.velocity.set(0, 0);
    collisionManager.setPosition(slime.body, globalPixelX, globalPixelY);
    setAnimation(slime, 'slime_idle');

    chunk.addObj(slime, objectTypes.slime);
    objectsSpriteContainer.addChild(slime.sprite);
    collisionManager.registerBody(slime.body, objectTypes.slime);
}

function removeSlime(slime, allPools, gridStore, lightManager, collisionManager) {
    removeGameObj(slime, allPools, lightManager, collisionManager);
    gridStore.getChunkByPixel(slime.x, slime.y)?.removeObj(slime, objectTypes.slime);
}

function countSlimesInArea(chunkX, chunkY, gridStore) {
    let slimeCount = 0;
    gridStore.forEachChunkInChunkRadius(chunkX, chunkY, 2, chunk => slimeCount += chunk.countObjsByTypeInChunk(objectTypes.slime));
    return slimeCount;
}

function spawnSlimes(calendar, spawnSlimeTimer, gridStore, allPools, objectsSpriteContainer, collisionManager, config, deltaMS) {
    if(calendar.isCurrentPhaseBetween(config.slime.spawnDayPhaseStart, config.slime.spawnDayPhaseEnd) && spawnSlimeTimer.tick(deltaMS)) {
        for(let chunk of gridStore.chunks) {
            if(!chunk.hasSlimeSpawner || countSlimesInArea(chunk.chunkX, chunk.chunkY, gridStore) >= config.slime.maxSlimesInArea) continue;

            const x = MathUtil.randomIntegerInRange(chunk.pixelLeft, chunk.pixelRight - 1);
            const y = MathUtil.randomIntegerInRange(chunk.pixelTop, chunk.pixelBottom - 1);
            createSlime(x, y, chunk, allPools, objectsSpriteContainer, collisionManager, config);
        }
    }
}

function updateAllSlimesView(allPools, border, ticker) {
    allPools[objectTypes.slime].forEachUsed(slime => {
        setSpritePosition(slime.sprite, slime.x, slime.y, border);
        slime.sprite.update(ticker);
    });
}

function isSlimeNearAim(slime) {
    const distanceX = Math.abs(slime.x - slime.aim.x);
    const distanceY = Math.abs(slime.y - slime.aim.y);
    return distanceX <= 20 && distanceY <= 20;
}

function choseNextRandomAimIfNeeded(slime, border, config) {
    if(isSlimeNearAim(slime)) {
        let nextAimX = MathUtil.randomIntegerInRange(slime.spawnPointX - config.slime.roamingRadiusInPixels, slime.spawnPointX + config.slime.roamingRadiusInPixels);
        let nextAimY = MathUtil.randomIntegerInRange(slime.spawnPointY - config.slime.roamingRadiusInPixels, slime.spawnPointY + config.slime.roamingRadiusInPixels);
        nextAimX = MathUtil.clamp(nextAimX, border.pixelLeft, border.pixelRight - 1);
        nextAimY = MathUtil.clamp(nextAimY, border.pixelTop, border.pixelBottom - 1);
        slime.aim = { x: nextAimX, y: nextAimY };
    }
}

function changeChunk(slime, oldX, oldY, newX, newY, gridStore) {
    const currentChunk = gridStore.getChunkByPixel(oldX, oldY);
    const nextChunk = gridStore.getChunkByPixel(newX, newY);

    if (currentChunk === nextChunk) return;

    currentChunk?.removeObj(slime, objectTypes.slime);
    nextChunk?.addObj(slime, objectTypes.slime);
}

function moveSlime(slime, gridStore, collisionManager, deltaMS) {
    const oldX = slime.x;
    const oldY = slime.y;
    slime.velocity.set(slime.aim.x - slime.x, slime.aim.y - slime.y).normalize().scaleBy(slime.speed * (deltaMS / 1000));
    slime.x += slime.velocity.x;
    slime.y += slime.velocity.y;
    changeChunk(slime, oldX, oldY, slime.x, slime.y, gridStore);

    collisionManager.setPosition(slime.body, slime.x, slime.y);
}

function updateSlimeJumpSound(slime, isJumping, audioManager, config) {
    if(isJumping && !slime.isJumping) audioManager.playAs3D(config.audio.slimeJump.key, slime.x, slime.y);
    slime.isJumping = isJumping;
}

function updateAllSlimes(allPools, gridStore, lightManager, collisionManager, player, audioManager, config, deltaMS) {
    allPools[objectTypes.slime].forEachUsed(slime => {
        if(slime.currentHealth <= 0 || !gridStore.getBorder().isPixelInBorder(slime.x, slime.y)) {
            removeSlime(slime, allPools, gridStore, lightManager, collisionManager);
            return;
        }

        let isJumping = false;
        if(slime.state === slimeStates.idle) {
            slime.idleDurationInMS -= deltaMS;
            if(slime.idleDurationInMS <= 0) {
                slime.state = slimeStates.roam;
                slime.roamingDurationInMS = config.slime.roamingDurationInSec * 1000;
                setAnimation(slime, 'slime_run');
            }
        } else if(slime.state === slimeStates.roam) {
            isJumping = MathUtil.inRange(slime.sprite.currentFrame, 6, 8);
            if(isJumping) moveSlime(slime, gridStore, collisionManager, deltaMS);
            else choseNextRandomAimIfNeeded(slime, gridStore.getBorder(), config);

            slime.roamingDurationInMS -= deltaMS;
            if(slime.roamingDurationInMS <= 0) {
                slime.state = slimeStates.idle;
                slime.idleDurationInMS = config.slime.idleDurationInSec * 1000;
                setAnimation(slime, 'slime_idle');
            }
        } else if(slime.state === slimeStates.chase) {
            isJumping = MathUtil.inRange(slime.sprite.currentFrame, 6, 8);
            if(isJumping) moveSlime(slime, gridStore, collisionManager, deltaMS);
            else if(isSlimeNearAim(slime)) slime.state = slimeStates.attack;
        } else if(slime.state === slimeStates.attack) {
            if(slime.attackTimer.tick(deltaMS)) damagePlayer(player, slime.damage);
            else if(!isSlimeNearAim(slime)) slime.state = slimeStates.chase;
        }

        updateSlimeJumpSound(slime, isJumping, audioManager, config);
    });
}


function isNotSeaTile(gridStore, globalTileX, globalTileY) {
    let neighborTile = gridStore.getTile(globalTileX, globalTileY, tileLayers.ground);
    return neighborTile && neighborTile.type !== objectTypes.seaTile;
}

function findSeaShoreTiles(chunk, gridStore) {
    const seaShoreTiles = [];

    chunk.forEachTileCoords((globalTileX, globalTileY, localTileX, localTileY) => {
        const tile = chunk.getTile(localTileX, localTileY, tileLayers.ground);
        if(tile?.type !== objectTypes.seaTile) return;

        if(isNotSeaTile(gridStore, globalTileX - 1, globalTileY)) seaShoreTiles.push(tile);
        else if(isNotSeaTile(gridStore, globalTileX + 1, globalTileY)) seaShoreTiles.push(tile);
        else if(isNotSeaTile(gridStore, globalTileX, globalTileY - 1)) seaShoreTiles.push(tile);
        else if(isNotSeaTile(gridStore, globalTileX, globalTileY + 1)) seaShoreTiles.push(tile);
    });

    return seaShoreTiles;
}

function findWeightedCenterForShoreTiles(listenerPixelX, listenerPixelY, gridStore, config) {
    const sizeUnitsConverter = gridStore.getBorder().getSizeUnitsConverter();
    const chunkX = sizeUnitsConverter.chunkXFromPixelX(listenerPixelX);
    const chunkY = sizeUnitsConverter.chunkYFromPixelY(listenerPixelY);
    const maxDistance = config.audio.surf['3d'].maxDistanceInPixel;
    const radiusInChunk = Math.ceil(maxDistance / Math.min(sizeUnitsConverter.chunkWidthInPixels(), sizeUnitsConverter.chunkHeightInPixels()));
    const halfTileWidth = sizeUnitsConverter.tileWidth / 2;
    const halfTileHeight = sizeUnitsConverter.tileHeight / 2;

    let sumWeight = 0, sumX = 0, sumY = 0;
    gridStore.forEachChunkInChunkRadius(chunkX, chunkY, radiusInChunk, chunk => {
        for(const tile of chunk.seaShoreTiles) {
            const tileCenterX = tile.x + halfTileWidth;
            const tileCenterY = tile.y + halfTileHeight;
            const distance = Math.hypot(tileCenterX - listenerPixelX, tileCenterY - listenerPixelY);
            if(distance >= maxDistance) continue;

            const weight = Math.pow((1 - distance / maxDistance), 3);
            sumWeight += weight;
            sumX += tileCenterX * weight;
            sumY += tileCenterY * weight;
        }
    });
    return sumWeight > 0 ? { x: sumX / sumWeight, y: sumY / sumWeight } : null;
}

function findAllSeaShoreTiles(gridStore) {
    for(const chunk of gridStore.chunks) chunk.seaShoreTiles = findSeaShoreTiles(chunk, gridStore);
}

function updateSurfAmbient(gridStore, audioManager, player, surfVoice, config) {
    const point = findWeightedCenterForShoreTiles(player.x, player.y, gridStore, config);
    if(!point) {
        audioManager.stop(surfVoice);
        return null;
    }

    if(!surfVoice) surfVoice = audioManager.playAs3D(config.audio.surf.key, point.x, point.y);
    else audioManager.setVoicePosition(surfVoice, point.x, point.y);
    return surfVoice;
}


function createTile(localTileX, localTileY, tileType, layerName, texture, chunk, allPools, sizeUnitsConverter) {
    const tile = allPools[tileType].acquire(() => ({
        type: tileType,
        sprite: new Sprite()
    }));
    const leftTilePixel = sizeUnitsConverter.leftPixelOfTile(localTileX);
    const topTilePixel = sizeUnitsConverter.topPixelOfTile(localTileY);
    tile.x = chunk.pixelLeft + leftTilePixel;
    tile.y = chunk.pixelTop + topTilePixel;
    tile.layer = layerName;
    tile.sprite.texture = texture;
    tile.sprite.setSize(sizeUnitsConverter.tileWidthInPixels(), sizeUnitsConverter.tileHeightInPixels());
    tile.sprite.position.set(leftTilePixel, topTilePixel);

    chunk.tileSpritesContainer.addChild(tile.sprite);
    chunk.setTile(localTileX, localTileY, layerName, tile);
}

function createTreeSprite(treeMeta) {
    const treeSprite = new Sprite(Assets.get(treeMeta.treeType));
    treeSprite.anchor.set(0.5, 1);
    return treeSprite;
}

function createTree(treeMeta, chunk, allPools, border, objectsSpriteContainer) {
    const tree = allPools[treeMeta.treeType].acquire(() => ({
        type: treeMeta.treeType,
        sprite: createTreeSprite(treeMeta)
    }));
    tree.x = treeMeta.globalPixelX;
    tree.y = treeMeta.globalPixelY;
    setSpritePosition(tree.sprite, tree.x, tree.y, border);

    chunk.addObj(tree, tree.type);
    objectsSpriteContainer.addChild(tree.sprite);
}

function createDungeonEntranceSprite(dungeonEntranceMeta) {
    const tombEntranceSprite = new Sprite(Assets.get(dungeonEntranceMeta.dungeonType));
    tombEntranceSprite.anchor.set(0.5, 1);
    return tombEntranceSprite;
}

function createDungeonEntrance(dungeonEntranceMeta, chunk, allPools, border, objectsSpriteContainer, collisionManager, config) {
    const dungeonEntrance = allPools[objectTypes.tomb].acquire(() => {
        const result = {
            type: dungeonEntranceMeta.dungeonType,
            sprite: createDungeonEntranceSprite(dungeonEntranceMeta)
        };
        const bodyWidth = result.sprite.width * config.mapGenerator.dungeons.bodyWidthNormalized;
        const bodyHeight = result.sprite.height * config.mapGenerator.dungeons.bodyHeightNormalized;
        result.body = collisionManager.createRectCollider(dungeonEntranceMeta.globalPixelX, dungeonEntranceMeta.globalPixelY, bodyWidth, bodyHeight, 0.5, 1, result);
        return result;
    });
    dungeonEntrance.x = dungeonEntranceMeta.globalPixelX;
    dungeonEntrance.y = dungeonEntranceMeta.globalPixelY;
    collisionManager.setPosition(dungeonEntrance.body, dungeonEntrance.x, dungeonEntrance.y);
    setSpritePosition(dungeonEntrance.sprite, dungeonEntrance.x, dungeonEntrance.y, border);

    chunk.addObj(dungeonEntrance, dungeonEntrance.type);
    objectsSpriteContainer.addChild(dungeonEntrance.sprite);
    collisionManager.registerBody(dungeonEntrance.body, dungeonEntrance.type);
}

function updateChunkTileContainerPosition(chunk, border) {
    const localLeftOfChunk = border.localLeftPixelOfChunkFromGlobalChunkX(chunk.chunkX);
    const localTopOfChunk = border.localTopPixelOfChunkFromGlobalChunkY(chunk.chunkY);
    chunk.tileSpritesContainer.position.set(localLeftOfChunk, localTopOfChunk);
}

function initChunkTileContainer(chunk, border, allTileSpritesContainer) {
    chunk.tileSpritesContainer = new Container();
    chunk.tileSpritesContainer.cullable = true;
    updateChunkTileContainerPosition(chunk, border);
    allTileSpritesContainer.addChild(chunk.tileSpritesContainer);
}

function removeChunksWithAllObjs(removedChunks, allPools, lightManager, collisionManager) {
    for(let chunk of removedChunks) {
        chunk.tileSpritesContainer.removeFromParent();
        chunk.tileSpritesContainer.destroy({ children: false });

        chunk.forEachObj((obj, objType) => removeGameObj(obj, allPools, lightManager, collisionManager));
        chunk.forEachTile((globalTileX, globalTileY, localTileXInChunk, localTileYInChunk, layerName, tile) => allPools[tile.type]?.release(tile));
    }
}

function populateChunks(chunks, border, allPools, mapGenerator, sizeUnitsConverter, noiseGenerator, allTileSpritesContainer, objectsSpriteContainer, collisionManager, config) {
    const mapGenerationOutput = {};
    for(let chunk of chunks) {
        initChunkTileContainer(chunk, border, allTileSpritesContainer);

        const { tiles, trees, dungeonEntrance } = mapGenerator.generateChunk(chunk.chunkX, chunk.chunkY, mapGenerationOutput);

        for(const tile of tiles) createTile(tile.localTileX, tile.localTileY, tile.tileType, tileLayers.ground, Assets.get(tile.tileType), chunk, allPools, sizeUnitsConverter);
        for(const treeMeta of trees) createTree(treeMeta, chunk, allPools, border, objectsSpriteContainer);
        if(dungeonEntrance && dungeonEntrance.dungeonType === objectTypes.tomb) createDungeonEntrance(dungeonEntrance, chunk, allPools, border, objectsSpriteContainer, collisionManager, config);

        const countGrassTiles = tiles.filter(tile => tile.tileType === objectTypes.grassTile).length;
        chunk.hasSlimeSpawner = (countGrassTiles / sizeUnitsConverter.chunkAreaInTiles() >= config.slime.minGrassTilePercentForSpawn)
            && noiseGenerator.noise(chunk.chunkX, chunk.chunkY) <= config.slime.spawnerProbabilityInChunk;
    }
}

function recenterWorldOnPixel(pixelX, pixelY, player, gridStore, lightManager, collisionManager, allPools, mapGenerator, sizeUnitsConverter, noiseGenerator, camera, eventManager, gameObjects, allTileSpritesContainer, objectsSpriteContainer, config) {
    const result = gridStore.shiftCenterToPixel(pixelX, pixelY);
    updateCamera(camera, player, result.newBorder, gameObjects, lightManager, eventManager);

    for(let chunk of result.retainedChunks) {
        updateChunkTileContainerPosition(chunk, result.newBorder);
        chunk.forEachObj((obj, objType) => setSpritePosition(obj.sprite, obj.x, obj.y, result.newBorder));
    }
    allPools[objectTypes.explosion].forEachUsed(obj => {
        setSpritePosition(obj.sprite, obj.x, obj.y, result.newBorder);
        lightManager.setLightPointPosition(obj.lightPoint, obj.x, obj.y, result.newBorder);
    });
    removeChunksWithAllObjs(result.removedChunks, allPools, lightManager, collisionManager);
    populateChunks(result.createdChunks, result.newBorder, allPools, mapGenerator, sizeUnitsConverter, noiseGenerator, allTileSpritesContainer, objectsSpriteContainer, collisionManager, config);
    findAllSeaShoreTiles(gridStore);
}


function createMinimap(eventManager, viewportWidth, viewportHeight, container, minimapConfig) {
    const minimap = {
        container: new Container(),
        staticObjects: new Graphics(),
        viewportWidth,
        viewportHeight,
        scale: minimapConfig.defaultScale,
        minScale: minimapConfig.minScale,
        maxScale: minimapConfig.maxScale,
        scroll: { isScrolling: false, scrollRecentX: 0, scrollRecentY: 0 }
    };

    eventManager.registerInbox('Minimap', InputEvents.KeyM, 'scaleMinimap', InputEvents.PointerDown, InputEvents.PointerUp, InputEvents.PointerMove, InputEvents.Resize);
    minimap.container.eventMode = 'static';
    minimap.container.on('pointerupoutside', event => eventManager.pushEvent(InputEvents.PointerUp, event));
    minimap.container.on('pointerup', event => eventManager.pushEvent(InputEvents.PointerUp, event));
    minimap.container.on('pointerdown', event => eventManager.pushEvent(InputEvents.PointerDown, event));
    minimap.container.on('globalpointermove', event => eventManager.pushEvent(InputEvents.PointerMove, event));
    minimap.container.on('wheel', event => eventManager.pushEvent('scaleMinimap', event));

    minimap.container.addChild(minimap.staticObjects);
    minimap.container.visible = false;
    resizeMinimap(minimap, viewportWidth, viewportHeight);
    container.addChild(minimap.container);

    return minimap;
}

function destroyMinimap(minimap) {
    minimap.container?.destroy({ children: true });
}

function resizeMinimap(minimap, viewportWidth, viewportHeight) {
    if(!minimap?.container || minimap.container.destroyed) return;
    minimap.viewportWidth = viewportWidth;
    minimap.viewportHeight = viewportHeight;
    const prevSizeInPixel = minimap.sizeInPixel;
    minimap.sizeInPixel = Math.min(viewportWidth, viewportHeight) * minimap.scale;
    minimap.container.setSize(minimap.sizeInPixel, minimap.sizeInPixel);
    keepMinimapCenter(minimap, prevSizeInPixel);
}

function alignMinimapToCenter(minimap) {
    minimap.left = (minimap.viewportWidth - minimap.sizeInPixel) / 2;
    minimap.top = (minimap.viewportHeight - minimap.sizeInPixel) / 2;
    minimap.container.position.set(minimap.left, minimap.top);
}

function keepMinimapCenter(minimap, prevSizeInPixel) {
    if(prevSizeInPixel != null) {
        const sizeDelta = minimap.sizeInPixel - prevSizeInPixel;
        minimap.left -= sizeDelta / 2;
        minimap.top -= sizeDelta / 2;
        minimap.container.position.set(minimap.left, minimap.top);
    }
}

function repaintMinimap(minimap, allPools, border, sizeUnitsConverter) {
    if(!minimap.container.visible) return;

    minimap.staticObjects.clear();

    drawTilesOnMinimap(minimap, allPools, border, sizeUnitsConverter, objectTypes.sandTile, 0xFFFF00);
    drawTilesOnMinimap(minimap, allPools, border, sizeUnitsConverter, objectTypes.seaTile, 0x000080);
    drawTilesOnMinimap(minimap, allPools, border, sizeUnitsConverter, objectTypes.grassTile, 0x41980A);
    drawTilesOnMinimap(minimap, allPools, border, sizeUnitsConverter, objectTypes.rockFloorTile, 0x4C3732);

    drawObjectsOnMinimap(
        minimap, allPools, border,
        objectTypes.littleOak,
        objectTypes.heightOak,
        objectTypes.bigOak,
        objectTypes.deadLittleOak,
        objectTypes.deadHeightOak,
        objectTypes.deadBigOak,
        objectTypes.tomb
    );

    minimap.container.setSize(minimap.sizeInPixel, minimap.sizeInPixel);
}

function drawTilesOnMinimap(minimap, allPools, border, sizeUnitsConverter, tileType, color) {
    allPools[tileType].forEachUsed(tile => {
        const viewX = border.localPixelXFromGlobalPixelX(tile.x);
        const viewY = border.localPixelYFromGlobalPixelY(tile.y);
        minimap.staticObjects.rect(viewX, viewY, sizeUnitsConverter.tileWidth, sizeUnitsConverter.tileHeight);
    });
    minimap.staticObjects.fill(color);
}

function drawObjectsOnMinimap(minimap, allPools, border, ...objTypes) {
    const allObjects = [];
    objTypes.forEach(objType => allPools[objType].copyUsedItemsTo(allObjects));
    allObjects.sort((a, b) => a.y - b.y);

    const matrixByObjType = {};
    for(let obj of allObjects) {
        const texture = Assets.get(obj.type);

        const viewX = border.localPixelXFromGlobalPixelX(obj.x) - texture.width * obj.sprite.anchor.x;
        const viewY = border.localPixelYFromGlobalPixelY(obj.y) - texture.height * obj.sprite.anchor.y;

        const { frame, source } = texture;
        const matrix = matrixByObjType[obj.type] ??= new Matrix(frame.width / source.width, 0, 0, frame.height / source.height, frame.x / source.width, frame.y / source.height).invert();
        minimap.staticObjects.rect(viewX, viewY, texture.width, texture.height).fill({ texture, matrix });
    }
}

function switchMinimapVisibility(minimap, allPools, border, sizeUnitsConverter, eventManager) {
    if(eventManager.pullEvent('Minimap', InputEvents.KeyM)) {
        minimap.container.visible = !minimap.container.visible;
        if(!minimap.container.visible) return;

        repaintMinimap(minimap, allPools, border, sizeUnitsConverter);
        alignMinimapToCenter(minimap);
    }
}

function scaleMinimap(minimap, eventManager) {
    if(!minimap.container.visible) return;

    const event = eventManager.pullEvent('Minimap', 'scaleMinimap');
    if(!event) return;

    minimap.scale += event.deltaY > 0 ? -0.1 : 0.1;
    minimap.scale = MathUtil.clamp(minimap.scale, minimap.minScale, minimap.maxScale);
    resizeMinimap(minimap, minimap.viewportWidth, minimap.viewportHeight);
}

function scrollMinimap(minimap, eventManager) {
    const pointerDownEvent = eventManager.pullEvent('Minimap', InputEvents.PointerDown);
    if(pointerDownEvent) {
        minimap.scroll.isScrolling = true;
        minimap.scroll.scrollRecentX = pointerDownEvent.global.x;
        minimap.scroll.scrollRecentY = pointerDownEvent.global.y;
    }

    const pointerMoveEvent = eventManager.pullEvent('Minimap', InputEvents.PointerMove);
    if(pointerMoveEvent && minimap.scroll.isScrolling) {
        minimap.left += pointerMoveEvent.global.x - minimap.scroll.scrollRecentX;
        minimap.top += pointerMoveEvent.global.y - minimap.scroll.scrollRecentY;
        minimap.container.position.set(minimap.left, minimap.top);
        minimap.scroll.scrollRecentX = pointerMoveEvent.global.x;
        minimap.scroll.scrollRecentY = pointerMoveEvent.global.y;
    }

    const pointerUpEvent = eventManager.pullEvent('Minimap', InputEvents.PointerUp);
    if(pointerUpEvent) {
        minimap.scroll.isScrolling = false;
    }
}

function updateMinimapView(minimap, allPools, border, sizeUnitsConverter, eventManager) {
    const resizeEvent = eventManager.pullEvent('Minimap', InputEvents.Resize);
    if(resizeEvent) resizeMinimap(minimap, resizeEvent.windowWidth, resizeEvent.windowHeight);

    switchMinimapVisibility(minimap, allPools, border, sizeUnitsConverter, eventManager);
    scaleMinimap(minimap, eventManager);
    scrollMinimap(minimap, eventManager);
}


function updateCamera(camera, player, gridStoreBorder, gameObjects, lightManager, eventManager) {
    const scaleEvent = eventManager.pullEvent('Camera', 'scaleWorld');
    if(scaleEvent) camera.scaleBy(scaleEvent.deltaY > 0 ? -0.1 : 0.1);

    camera.followIfOutOfDeadZone(player.x, player.y);
    const stageX = camera.toViewportPixelX(gridStoreBorder.pixelLeft);
    const stageY = camera.toViewportPixelY(gridStoreBorder.pixelTop);
    gameObjects.position.set(stageX, stageY);
    gameObjects.scale.set(camera.getScale());
    lightManager.updateLightPointContainerTransform(camera, gridStoreBorder);
}


function updateHUD(uiManager, player) {
    uiManager.setEnergy(player.energy.currentEnergy, player.energy.maxEnergy, player.energy.receivedDamaged);
}


async function loadTextures() {
    await Assets.load({ alias: objectTypes.seaTile, src: 'img/sea_tile.jpg' });
    await Assets.load({ alias: objectTypes.sandTile, src: 'img/sand_tile.jpg' });
    await Assets.load({ alias: objectTypes.grassTile, src: 'img/grass_tile.jpg' });
    await Assets.load({ alias: objectTypes.rockFloorTile, src: 'img/rock_tile.png' });
    await Assets.load('img/trees.json');
    await Assets.load({ alias: objectTypes.tomb, src: 'img/tomb-entrance.png' });
    await Assets.load({ alias: 'tomb_walls_floors', src: 'img/tomb_walls_floor.png' });
    await Assets.load({ alias: objectTypes.player, src: 'img/character.json' });
    await Assets.load({ alias: objectTypes.fireball, src: 'img/fireball.json' });
    await Assets.load({ alias: objectTypes.explosion, src: 'img/explosion.json' });
    await Assets.load({ alias: objectTypes.slime, src: 'img/slime.json' });
    await LightManager.loadTextures();
}

async function loadConfig() {
    globalGameData.config = await Assets.load({alias: 'config', src: 'config/config.json'});
}

async function loadTiledMaps() {
    await Assets.load({ alias: 'tombMap', src: 'tiled/tomb.json' });
}

async function loadAssets() {
    await loadTextures();
    await loadConfig();
    await LightManager.loadShaders();
    await loadTiledMaps();
    await globalGameData.audioManager.loadAllAudioFor(globalGameData.config.audio);
}


async function createRenderer(domContainer) {
    const renderer = new WebGLRenderer();
    await renderer.init({
        background: '#1099BB',
        width: domContainer.clientWidth,
        height: domContainer.clientHeight
    });
    domContainer.appendChild(renderer.canvas);
    return renderer;
}

function createPools() {
    return Object.fromEntries(
        Object.values(objectTypes)
            .filter(objType => objType !== objectTypes.player)
            .map(objType => [objType, new UnorderedPool()])
    );
}

function createSceneGraph() {
    globalGameData.view.stage = new Container();
    globalGameData.view.gameObjects = new Container();
    globalGameData.view.allTileSpritesContainer = new Container();
    globalGameData.view.objectsSpriteContainer = new Container();
    globalGameData.view.debugPhysicsGraphics = new Graphics();
    globalGameData.view.gameObjects.addChild(globalGameData.view.allTileSpritesContainer, globalGameData.view.objectsSpriteContainer, globalGameData.view.debugPhysicsGraphics);
    globalGameData.view.stage.addChild(globalGameData.view.gameObjects);
}

async function prepareUI() {
    globalGameData.view.domContainer = document.querySelector('.game-canvas-container');
    globalGameData.view.renderer = await createRenderer(globalGameData.view.domContainer);
    createSceneGraph();
    globalGameData.lightManager = new LightManager(globalGameData.view.domContainer.clientWidth, globalGameData.view.domContainer.clientHeight, 0.5, globalGameData.config.time);
    globalGameData.lightManager.prepareGlobalLighting(globalGameData.view.gameObjects);
}

async function initGlobalGameData() {
    //Подготавливаем контекст WebGL
    globalGameData.uiManager = new UIManager();
    globalGameData.allPools = createPools();
    globalGameData.collisionManager = new CollisionManager();
    globalGameData.tiledParser = new TiledParser();
    globalGameData.audioManager = new AudioManager();
}


function subscribeOnEvents() {
    sessionData.domEventUtil.on(window, 'resize', () => {
        sessionData.camera.resize(globalGameData.view.domContainer.clientWidth, globalGameData.view.domContainer.clientHeight);
        globalGameData.view.renderer.resize(globalGameData.view.domContainer.clientWidth, globalGameData.view.domContainer.clientHeight);
        globalGameData.lightManager.resizePointLightingTexture(globalGameData.view.domContainer.clientWidth, globalGameData.view.domContainer.clientHeight);
        sessionData.eventManager.pushEvent(InputEvents.Resize, { windowWidth: globalGameData.view.domContainer.clientWidth, windowHeight: globalGameData.view.domContainer.clientHeight });
    });
    sessionData.domEventUtil.on(document, 'keydown', event => {
        if(event.key === 'Escape') {
            if(event.repeat) return;
            if (sessionData.sceneManager.isCurrentSceneRunning()) {
                sessionData.sceneManager.pauseCurrentScene();
                globalGameData.uiManager.showGamePauseModal(
                    () => {
                        globalGameData.uiManager.hideGamePauseModal();
                        sessionData.sceneManager.resumeCurrentScene();
                        globalGameData.audioManager.resumeAll();
                    },
                    () => {
                        globalGameData.uiManager.hideGamePauseModal();
                        removeSession();
                        createSession();
                        sessionData.sceneManager.startScene(new MainScene(globalGameData, sessionData));
                    });
                globalGameData.audioManager.pauseAll();
            } else if(sessionData.sceneManager.isCurrentScenePaused()) {
                globalGameData.uiManager.hideGamePauseModal();
                sessionData.sceneManager.resumeCurrentScene();
                globalGameData.audioManager.resumeAll();
            }
        } else {
            sessionData.eventManager.pushEvent(event.code, event);
        }
    });
    sessionData.domEventUtil.on(document, 'keyup', event => sessionData.eventManager.clearEventForAll(event.code));

    globalGameData.view.gameObjects.eventMode = 'static';
    globalGameData.view.gameObjects.on('pointertap', event => sessionData.eventManager.pushEvent(InputEvents.PointerTap, event));
    globalGameData.view.gameObjects.on('wheel', event => sessionData.eventManager.pushEvent('scaleWorld', event));
}

function createSession() {
    sessionData.calendar = new Calendar(globalGameData.config.time);
    sessionData.noiseGenerator = new NoiseGenerator(globalGameData.config.mapGenerator.seed);
    sessionData.eventManager = new EventManager();
    sessionData.domEventUtil = new DOMEventUtil();
    sessionData.camera = new Camera(globalGameData.view.domContainer.clientWidth, globalGameData.view.domContainer.clientHeight, globalGameData.config.camera);
    sessionData.eventManager.registerInbox('Camera', 'scaleWorld');
    sessionData.player = createPlayer(0, 0, globalGameData.collisionManager, sessionData.eventManager, globalGameData.view.objectsSpriteContainer, globalGameData.config);
    sessionData.sceneManager = new SceneManager();

    subscribeOnEvents();
}

function removeSession() {
    sessionData.sceneManager.stopCurrentScene();
    sessionData.domEventUtil.removeAllListeners();
    globalGameData.view.gameObjects.removeAllListeners();
    destroyPlayer(sessionData.player, globalGameData.collisionManager);
}


class MainScene {
    constructor(globalGameData, sessionData, playerSpawnPoint = null) {
        this.globalGameData = globalGameData;
        this.sessionData = sessionData;
        this.playerSpawnPoint = playerSpawnPoint;

        this.sizeUnitsConverter = null;
        this.mapGenerator = null;
        this.gridStore = null;
        this.spawnSlimeTimer = null;
        this.minimap = null;
        this.surfVoice = null;
    }

    start() {
        //Инициализируем основные хранилища данных и модель сцены
        this.sizeUnitsConverter = new SizeUnitsConverter(this.globalGameData.config.mainScene.sizeUnitsConverter);
        const border = new Border(this.sizeUnitsConverter);
        this.gridStore = new GridStore(border);
        this.mapGenerator = new MapGenerator(this.sizeUnitsConverter, this.sessionData.noiseGenerator, this.globalGameData.config.mapGenerator);
        this.spawnSlimeTimer = IntervalTimer.ofSeconds(this.globalGameData.config.slime.spawnRateInSec);
        this.minimap = createMinimap(this.sessionData.eventManager, this.globalGameData.view.domContainer.clientWidth, this.globalGameData.view.domContainer.clientHeight, this.globalGameData.view.stage, this.globalGameData.config.minimap);

        //Находим точку спавна игрока
        if(!this.playerSpawnPoint) this.playerSpawnPoint = this.#findSpawnPoint();

        //Размещаем игрока и создаем игровые объекты сцены
        placePlayerInScene(this.sessionData.player, this.playerSpawnPoint.x, this.playerSpawnPoint.y, this.globalGameData.collisionManager);
        this.gridStore.shiftCenterToPixel(this.playerSpawnPoint.x, this.playerSpawnPoint.y);
        this.sessionData.camera.removeBounds().centerOn(this.playerSpawnPoint.x, this.playerSpawnPoint.y);
        updateCamera(this.sessionData.camera, this.sessionData.player, this.gridStore.getBorder(), this.globalGameData.view.gameObjects, this.globalGameData.lightManager, this.sessionData.eventManager);
        populateChunks(this.gridStore.chunks, this.gridStore.getBorder(), this.globalGameData.allPools, this.mapGenerator, this.sizeUnitsConverter, this.sessionData.noiseGenerator, this.globalGameData.view.allTileSpritesContainer, this.globalGameData.view.objectsSpriteContainer, this.globalGameData.collisionManager, this.globalGameData.config);
        findAllSeaShoreTiles(this.gridStore);

        //Включаем освещение
        this.globalGameData.lightManager.enableAmbientLighting();

        //Регистрируем обработку коллизий
        this.globalGameData.collisionManager.registerHandler(objectTypes.fireball, objectTypes.slime, (fireball, slime) => {
            handleFireballAndSlimeCollision(fireball, slime, this.globalGameData.allPools, this.gridStore, this.globalGameData.view.objectsSpriteContainer, this.globalGameData.lightManager, this.globalGameData.collisionManager, this.globalGameData.audioManager, this.globalGameData.config);
        });
        this.globalGameData.collisionManager.registerHandler(objectTypes.player, objectTypes.tomb, (player, tomb) => {
            const returnPoint = { x: tomb.x, y: tomb.y + this.globalGameData.config.player.bodyHeight + 10 };
            this.sessionData.sceneManager.requestSceneSwitch(new TombScene(this.globalGameData, this.sessionData, returnPoint));
        });
    }

    update(ticker) {
        updateCamera(this.sessionData.camera, this.sessionData.player, this.gridStore.getBorder(), this.globalGameData.view.gameObjects, this.globalGameData.lightManager, this.sessionData.eventManager);

        //Обновляем модель
        this.sessionData.calendar.addMs(ticker.deltaMS);
        updatePlayer(this.sessionData.player, this.sessionData.eventManager, this.gridStore, this.globalGameData.collisionManager, this.sessionData.calendar, this.sessionData.camera, this.globalGameData.allPools, this.globalGameData.view.objectsSpriteContainer, this.globalGameData.lightManager, this.globalGameData.audioManager, this.globalGameData.config, ticker.deltaMS);
        updateAllFireballs(this.globalGameData.allPools, this.gridStore, this.globalGameData.view.objectsSpriteContainer, this.globalGameData.lightManager, this.globalGameData.collisionManager, this.globalGameData.audioManager, this.globalGameData.config, ticker.deltaMS);
        spawnSlimes(this.sessionData.calendar, this.spawnSlimeTimer, this.gridStore, this.globalGameData.allPools, this.globalGameData.view.objectsSpriteContainer, this.globalGameData.collisionManager, this.globalGameData.config, ticker.deltaMS);
        updateAllSlimes(this.globalGameData.allPools, this.gridStore, this.globalGameData.lightManager, this.globalGameData.collisionManager, this.sessionData.player, this.globalGameData.audioManager, this.globalGameData.config, ticker.deltaMS);

        //Поиск коллизий
        this.globalGameData.collisionManager.handleCollisions();

        //Подгружаем и выгружаем часть карты при необходимости
        if(this.gridStore.getBorder().checkDistanceToBorder(this.sessionData.player.x, this.sessionData.player.y, this.globalGameData.config.mainScene.grid.loadDistanceInChunk)) {
            recenterWorldOnPixel(this.sessionData.player.x, this.sessionData.player.y, this.sessionData.player, this.gridStore, this.globalGameData.lightManager, this.globalGameData.collisionManager, this.globalGameData.allPools, this.mapGenerator, this.sizeUnitsConverter, this.sessionData.noiseGenerator, this.sessionData.camera, this.sessionData.eventManager, this.globalGameData.view.gameObjects, this.globalGameData.view.allTileSpritesContainer, this.globalGameData.view.objectsSpriteContainer, this.globalGameData.config);
            repaintMinimap(this.minimap, this.globalGameData.allPools, this.gridStore.getBorder(), this.sizeUnitsConverter);
        }

        this.surfVoice = updateSurfAmbient(this.gridStore, this.globalGameData.audioManager, this.sessionData.player, this.surfVoice, this.globalGameData.config);

        //Обновляем внешний вид игровых объектов
        updatePlayerView(this.sessionData.player, this.gridStore.getBorder(), ticker);
        updateAllFireballsView(this.globalGameData.allPools, this.globalGameData.lightManager, this.gridStore.getBorder(), this.globalGameData.config, ticker);
        updateAllExplosionsView(this.globalGameData.allPools, ticker);
        updateAllSlimesView(this.globalGameData.allPools, this.gridStore.getBorder(), ticker);

        //Обновляем освещение
        this.globalGameData.lightManager.updateAmbientLighting(this.sessionData.calendar, this.globalGameData.view.renderer);

        //Обновляем внешний вид миникарту по необходимости
        updateMinimapView(this.minimap, this.globalGameData.allPools, this.gridStore.getBorder(), this.sizeUnitsConverter, this.sessionData.eventManager);

        //Обновляем видимые границы вокруг физических тел для дебага физики
        //debugDrawAllPhysicsBodies(this.globalGameData.view.debugPhysicsGraphics, this.globalGameData.collisionManager, this.gridStore.getBorder());

        //Отрисовываем игровой мир
        this.globalGameData.view.renderer.render(this.globalGameData.view.stage);

        //Отрисовываем UI
        updateHUD(this.globalGameData.uiManager, this.sessionData.player);

        checkGameOver(this.sessionData.player, this.globalGameData.uiManager, this.globalGameData);
    }

    stop() {
        removeChunksWithAllObjs(this.gridStore.chunks, this.globalGameData.allPools, this.globalGameData.lightManager, this.globalGameData.collisionManager);
        this.globalGameData.allPools[objectTypes.fireball].forEachUsed(fireball => removeGameObj(fireball, this.globalGameData.allPools, this.globalGameData.lightManager, this.globalGameData.collisionManager));
        this.globalGameData.allPools[objectTypes.explosion].forEachUsed(fireball => removeGameObj(fireball, this.globalGameData.allPools, this.globalGameData.lightManager, this.globalGameData.collisionManager));
        destroyMinimap(this.minimap);

        this.globalGameData.lightManager.disableAmbientLighting();
        this.globalGameData.collisionManager.unregisterAllBodies();
        this.globalGameData.collisionManager.unregisterAllHandlers();
        this.globalGameData.audioManager.stopAll();

        this.surfVoice = null;
        this.sessionData.player.stepSound = null;
    }


    #findSpawnPoint() {
        const spawnTileCoords = this.mapGenerator.findNearestTileWithType(this.globalGameData.config.mapGenerator.spawnPoint.startTileX, this.globalGameData.config.mapGenerator.spawnPoint.startTileY, this.globalGameData.config.mapGenerator.spawnPoint.maxRadiusInTile, this.globalGameData.config.mapGenerator.spawnPoint.step, objectTypes.grassTile)
            ?? { tileX: this.globalGameData.config.mapGenerator.spawnPoint.startTileX, tileY: this.globalGameData.config.mapGenerator.spawnPoint.startTileY };
        return {
            x: this.sizeUnitsConverter.centerPixelXOfTile(spawnTileCoords.tileX),
            y: this.sizeUnitsConverter.centerPixelYOfTile(spawnTileCoords.tileY)
        };
    }
}

class TombScene {
    constructor(globalGameData, sessionData, returnPoint) {
        this.globalGameData = globalGameData;
        this.sessionData = sessionData;
        this.returnPoint = returnPoint;

        this.sizeUnitsConverter = null;
        this.gridStore = null;
        this.mapWidthInPixel = 0;
        this.mapHeightInPixel = 0;
    }

    start() {
        this.sizeUnitsConverter = new SizeUnitsConverter(this.globalGameData.config.tombScene.sizeUnitsConverter);
        const border = new Border(this.sizeUnitsConverter);
        this.gridStore = new GridStore(border);

        const floorLayer = this.globalGameData.tiledParser.getTileLayer('tombMap', 'floor_layer');
        const wallsLayer = this.globalGameData.tiledParser.getTileLayer('tombMap', 'walls/walls_layer');
        const wallsDecorLayer = this.globalGameData.tiledParser.getTileLayer('tombMap', 'walls/walls_decor_layer');
        const spawnPointsLayer = this.globalGameData.tiledParser.getObjLayerThenGroup('tombMap', 'spawn_points_layer', 'name');
        const exitLayer = this.globalGameData.tiledParser.getObjLayer('tombMap', 'exit_layer');

        this.mapWidthInPixel = floorLayer.mapWidthInTile * this.sizeUnitsConverter.tileWidthInPixels();
        this.mapHeightInPixel = floorLayer.mapHeightInTile * this.sizeUnitsConverter.tileHeightInPixels();

        const scaleX = this.sizeUnitsConverter.tileWidthInPixels() / floorLayer.tileWidthInPixel;
        const scaleY = this.sizeUnitsConverter.tileHeightInPixels() / floorLayer.tileHeightInPixel;

        const playerSpawnPoint = spawnPointsLayer.objectsMap['player'][0];
        const spawnX = playerSpawnPoint.left * scaleX;
        const spawnY = playerSpawnPoint.top * scaleY;
        placePlayerInScene(this.sessionData.player, spawnX, spawnY, this.globalGameData.collisionManager);
        this.sessionData.camera
            .setBounds(0, 0, this.mapWidthInPixel, this.mapHeightInPixel)
            .centerOn(spawnX, spawnY);

        updateCamera(this.sessionData.camera, this.sessionData.player, this.gridStore.getBorder(), this.globalGameData.view.gameObjects, this.globalGameData.lightManager, this.sessionData.eventManager);

        for(let chunk of this.gridStore.chunks) {
            initChunkTileContainer(chunk, this.gridStore.getBorder(), this.globalGameData.view.allTileSpritesContainer);

            this.#createTiledLayerInChunk(floorLayer, objectTypes.tombFloorTile, tileLayers.ground, chunk, this.globalGameData.allPools, this.sizeUnitsConverter);
            this.#createTiledLayerInChunk(wallsLayer, objectTypes.tombWallTile, tileLayers.wall, chunk, this.globalGameData.allPools, this.sizeUnitsConverter);
            this.#createTiledLayerInChunk(wallsDecorLayer, objectTypes.tombWallDecorTile, tileLayers.wallDecor, chunk, this.globalGameData.allPools, this.sizeUnitsConverter);
        }

        for(const exit of exitLayer.objects) {
            this.#createTombExit(
                exit.left * scaleX,
                exit.top * scaleY,
                exit.width * scaleX,
                exit.height * scaleY,
                this.globalGameData.allPools,
                this.globalGameData.collisionManager
            );
        }

        this.globalGameData.collisionManager.registerHandler(objectTypes.player, objectTypes.tombExit, () => {
            this.sessionData.sceneManager.requestSceneSwitch(new MainScene(this.globalGameData, this.sessionData, this.returnPoint));
        });

        //Включаем освещение
        this.globalGameData.lightManager.enableDungeonLighting();

        this.globalGameData.audioManager.play(this.globalGameData.config.audio.dungeonAmbient.key)
    }

    update(ticker) {
        updateCamera(this.sessionData.camera, this.sessionData.player, this.gridStore.getBorder(), this.globalGameData.view.gameObjects, this.globalGameData.lightManager, this.sessionData.eventManager);

        this.sessionData.calendar.addMs(ticker.deltaMS);

        updatePlayer(this.sessionData.player, this.sessionData.eventManager, this.gridStore, this.globalGameData.collisionManager, this.sessionData.calendar, this.sessionData.camera, this.globalGameData.allPools, this.globalGameData.view.objectsSpriteContainer, this.globalGameData.lightManager, this.globalGameData.audioManager, this.globalGameData.config, ticker.deltaMS);
        updateAllFireballs(this.globalGameData.allPools, this.gridStore, this.globalGameData.view.objectsSpriteContainer, this.globalGameData.lightManager, this.globalGameData.collisionManager, this.globalGameData.audioManager, this.globalGameData.config, ticker.deltaMS);

        this.globalGameData.collisionManager.handleCollisions();

        updatePlayerView(this.sessionData.player, this.gridStore.getBorder(), ticker);
        updateAllFireballsView(this.globalGameData.allPools, this.globalGameData.lightManager, this.gridStore.getBorder(), this.globalGameData.config, ticker);
        updateAllExplosionsView(this.globalGameData.allPools, ticker);

        this.globalGameData.lightManager.updateDungeonLighting(this.globalGameData.view.renderer);

        this.globalGameData.view.renderer.render(this.globalGameData.view.stage);

        updateHUD(this.globalGameData.uiManager, this.sessionData.player);

        checkGameOver(this.sessionData.player, this.globalGameData.uiManager, this.globalGameData);
    }

    stop() {
        removeChunksWithAllObjs(this.gridStore.chunks, this.globalGameData.allPools, this.globalGameData.lightManager, this.globalGameData.collisionManager);
        this.globalGameData.allPools[objectTypes.fireball].forEachUsed(fireball => removeGameObj(fireball, this.globalGameData.allPools, this.globalGameData.lightManager, this.globalGameData.collisionManager));
        this.globalGameData.allPools[objectTypes.explosion].forEachUsed(fireball => removeGameObj(fireball, this.globalGameData.allPools, this.globalGameData.lightManager, this.globalGameData.collisionManager));

        this.globalGameData.lightManager.disableDungeonLighting();
        this.globalGameData.collisionManager.unregisterAllBodies();
        this.globalGameData.collisionManager.unregisterAllHandlers();
        this.globalGameData.audioManager.stopAll();

        this.sessionData.player.stepSound = null;
    }


    #getOrCreateTiledFrameTexture(frameData) {
        const cacheKey = `${frameData.tilesetName}_${frameData.tileTextureLeft}_${frameData.tileTextureTop}_${frameData.tileTextureWidth}_${frameData.tileTextureHeight}`;
        let texture = Assets.cache.get(cacheKey);
        if(!texture) {
            const tilesetTexture = Assets.get(frameData.tilesetName);
            const frame = new Rectangle(frameData.tileTextureLeft, frameData.tileTextureTop, frameData.tileTextureWidth, frameData.tileTextureHeight);
            texture = new Texture({ source: tilesetTexture.source, frame });
            Assets.cache.set(cacheKey, texture);
        }
        return texture;
    }

    #createTiledLayerInChunk(tileLayerData, tileType, layerName, chunk, allPools, sizeUnitsConverter) {
        chunk.forEachTileCoords((globalTileX, globalTileY, localTileX, localTileY) => {
            if(globalTileX < 0 || globalTileX >= tileLayerData.widthInTile || globalTileY < 0 || globalTileY >= tileLayerData.heightInTile) return;

            const gid = tileLayerData.tiles[globalTileX + globalTileY * tileLayerData.widthInTile];
            if(gid == null) return;

            const texture = this.#getOrCreateTiledFrameTexture(tileLayerData.frames[gid]);
            createTile(localTileX, localTileY, tileType, layerName, texture, chunk, allPools, sizeUnitsConverter);
        });
    }

    #createTombExit(globalPixelX, globalPixelY, width, height, allPools, collisionManager) {
        const tombExit = allPools[objectTypes.tombExit].acquire(() => {
            const exitObj = { type: objectTypes.tombExit };
            exitObj.body = collisionManager.createRectCollider(globalPixelX, globalPixelY, width, height, 0, 0, exitObj);
            return exitObj;
        });
        tombExit.x = globalPixelX;
        tombExit.y = globalPixelY;
        tombExit.width = width;
        tombExit.height = height;
        collisionManager.setPosition(tombExit.body, globalPixelX, globalPixelY);
        collisionManager.registerBody(tombExit.body, objectTypes.tombExit);
        return tombExit;
    }
}


initGlobalGameData()
    .then(() => loadAssets())
    .then(() => prepareUI())
    .then(() => createSession())
    .then(() => sessionData.sceneManager.startScene(new MainScene(globalGameData, sessionData)));