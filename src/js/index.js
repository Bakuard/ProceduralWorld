import { WebGLRenderer, Assets, Container, Sprite, AnimatedSprite, Graphics, Matrix, Texture, Rectangle } from 'pixi.js';
import { objectTypes } from './objectTypes';
import { SizeUnitsConverter } from './sizeUnitsConverter';
import { Border } from './border';
import { GridStore } from './gridStore';
import { MapGenerator } from './mapGenerator';
import { EventManager, InputEvents } from './events';
import { Vector } from './vector';
import { Camera } from './camera';
import { Calendar } from './calendar';
import { PoolManager } from './unorderedPool';
import { IntervalTimer, TimestampIntervalTimer } from './timers';
import { CollisionManager } from './collisions';
import { LightManager } from './lighting';
import { UIManager } from './ui';
import { NoiseGenerator } from './noise';
import * as MathUtil from './mathUtil';
import { TiledParser } from './tiledParser';
import { SceneManager } from './scenes';
import { AudioManager } from './audio';
import * as eventsName from './eventsName';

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


class Inventory {
    #items;
    #maxSize;
    #modificationCounter;

    constructor(maxSize) {
        if(maxSize <= 0 || !Number.isInteger(maxSize)) throw new Error(`maxSize must be integer and > 0. maxSize=${maxSize}`);

        this.#items = new Array(maxSize).fill(null);
        this.#maxSize = maxSize;
        this.#modificationCounter = 0;
    }

    increaseItem(itemName, config, count = 1) {
        const itemConfig = config.items[itemName];
        if(!itemConfig) throw new Error(`Unknown item name '${itemName}'`);
        if(count < 0) throw new Error(`count can't be less than 0. count = ${count}`);

        for(let i = 0; i < this.#maxSize && count > 0; i++) {
            const item = this.#items[i];
            if(!item || item.name !== itemName || item.amount >= item.maxStackSize) continue;

            const freePlace = item.maxStackSize - item.amount;
            const addedItemsToStack = Math.min(count, freePlace);
            item.amount += addedItemsToStack;
            count -= addedItemsToStack;
        }

        for(let i = 0; i < this.#maxSize && count > 0; i++) {
            if(this.#items[i]) continue;
            const addedItemsToStack = Math.min(count, itemConfig.maxStackSize);
            this.#items[i] = { name: itemName, amount: addedItemsToStack, maxStackSize: itemConfig.maxStackSize, activated: itemConfig.activated };
            count -= addedItemsToStack;
        }

        this.#modificationCounter++;
        return count;
    }

    decreaseItem(itemName, count = 1) {
        if(count < 0) throw new Error(`count can't be less than 0. count = ${count}`);

        for(let i = this.#items.length - 1; i >= 0 && count > 0; i--) {
            const item = this.#items[i];
            if(!item || item.name !== itemName) continue;

            const oldAmount = item.amount;
            if(item.amount > count) item.amount -= count;
            else this.#items[i] = null;
            count = Math.max(0, count - oldAmount);
        }

        this.#modificationCounter++;
        return count;
    }

    switchItems(firstIndex, secondIndex) {
        const temp = this.#getItem(firstIndex);
        this.#items[firstIndex] = this.#getItem(secondIndex);
        this.#items[secondIndex] = temp;
        this.#modificationCounter++;
    }

    throwStack(index) {
        const item = this.#getItem(index);
        this.#items[index] = null;
        this.#modificationCounter++;
        return item ? { name: item.name, amount: item.amount } : null;
    }

    toggleItemActive(itemIndex) {
        const item = this.#getItem(itemIndex);
        if(item && item.activated) item.active = !item.active;
    }

    hasActiveItem(itemName) {
        return this.#items.some(item => item && item.name === itemName && item.active);
    }

    isItemActive(index) {
        return this.#getItem(index)?.active ?? false;
    }

    isItemActivated(index) {
        return this.#getItem(index)?.activated ?? false;
    }

    getItemAmount(index) {
        return this.#getItem(index)?.amount ?? 0;
    }

    getItemName(index) {
        return this.#getItem(index)?.name ?? null;
    }

    hasSpaceFor(itemName) {
        for(const item of this.#items) {
            if(!item || (item.name === itemName && item.amount < item.maxStackSize)) return true;
        }
        return false;
    }

    getInventoryFullness() {
        let currentFullness = 0;
        for(let item of this.#items) {
            if(item) currentFullness += item.amount / item.maxStackSize;
        }
        return currentFullness / this.#maxSize;
    }

    getModificationCount() {
        return this.#modificationCounter;
    }


    #getItem(index) {
        if(!Number.isInteger(index) || index < 0 || index >= this.#maxSize) throw new Error(`index must be integer >= 0 and < inventory.maxSize. index=${index}`);
        return this.#items[index];
    }
}

function createDropSprite() {
    const sprite = new Sprite();
    sprite.anchor.set(0.5, 1);
    return sprite;
}

function createDrop(globalBaseX, globalBaseY, dropSpreadMaxRadius, itemKey, count, game, gridStore, calendar, poolManager, sceneGraph, config) {
    const itemConfig = config.items[itemKey];
    if(!itemConfig) throw new Error(`Unknown item key '${itemKey}'`);

    const border = gridStore.getBorder();

    while(count > 0) {
        if(poolManager.getCountUsedItems(config.drop.poolName) >= config.drop.maxCount) removeOldestDrop(game, gridStore, poolManager, config);

        const addedDrops = Math.min(itemConfig.maxStackSize, count);
        count -= addedDrops;

        const angle = Math.random() * Math.PI * 2;
        const x = MathUtil.clamp(globalBaseX + Math.cos(angle) * dropSpreadMaxRadius, border.pixelLeft, border.pixelRight - 1);
        const y = MathUtil.clamp(globalBaseY + Math.sin(angle) * dropSpreadMaxRadius, border.pixelTop, border.pixelBottom - 1);

        const drop = poolManager.acquire(config.drop.poolName, () => ({
            sprite: createDropSprite(),
            velocity: new Vector()
        }));
        drop.type = itemConfig.key;
        drop.x = x;
        drop.y = y;
        drop.velocity.set(0, 0);
        drop.isAttracted = false;
        drop.createdAtMs = calendar.getTotalMs();
        drop.animation = config.drop[itemConfig.drop.animationName];
        drop.animationPhase = Math.random() * Math.PI * 2;
        drop.count = addedDrops;
        drop.sprite.texture = Assets.get(itemConfig.drop.imgKey);
        sceneGraph.setObjSpritePosition(drop.sprite, x, y, border);
        drop.sprite.setSize(itemConfig.drop.spriteSize);

        gridStore.getChunkByPixel(x, y)?.addObj(drop, config.drop.poolName);
        sceneGraph.addObjSprite(drop.sprite, config.drop.graphicLayer);
    }
}

function changeDropChunk(drop, oldX, oldY, newX, newY, gridStore, config) {
    const currentChunk = gridStore.getChunkByPixel(oldX, oldY);
    const nextChunk = gridStore.getChunkByPixel(newX, newY);
    if(currentChunk === nextChunk) return;

    currentChunk?.removeObj(drop, config.drop.poolName);
    nextChunk?.addObj(drop, config.drop.poolName);
}

function moveDrop(drop, gridStore, config) {
    if(drop.velocity.isZero()) return;

    const oldX = drop.x;
    const oldY = drop.y;
    drop.x += drop.velocity.x;
    drop.y += drop.velocity.y;
    changeDropChunk(drop, oldX, oldY, drop.x, drop.y, gridStore, config);
}

function updateAllDrops(game, poolManager, gridStore, player, config, deltaMS) {
    const maxStep = config.drop.magnetSpeed * (deltaMS / 1000);

    poolManager.forEachUsed(config.drop.poolName, drop => {
        const dx = player.x - drop.x;
        const dy = player.y - drop.y;
        const dist = Math.hypot(dx, dy);

        drop.isAttracted = dist <= config.drop.magnetRadius && player.hotbar.hands.hasSpaceFor(drop.type);
        if(!drop.isAttracted) return;

        if(dist > config.drop.pickupRadius) {
            const step = Math.min(dist, maxStep);
            drop.velocity.set(dx / dist, dy / dist).scaleBy(step);
            moveDrop(drop, gridStore, config);
        } else {
            const remaining = player.hotbar.hands.increaseItem(drop.type, config, drop.count);
            drop.count = remaining;
            drop.isAttracted = false;
            drop.velocity.set(0, 0);
            if(remaining === 0) removeDrop(drop, game, gridStore, config);
        }
    });
}

function updateAllDropsView(poolManager, calendar, border, sceneGraph, config) {
    poolManager.forEachUsed(config.drop.poolName, drop => {
        sceneGraph.setObjSpritePosition(drop.sprite, drop.x, drop.y, border);
        if(!drop.isAttracted && drop.animation?.name === 'bob') drop.sprite.y += Math.sin(calendar.getTotalMs() / 1000 * drop.animation.bobSpeedInRadPerSec + drop.animationPhase) * drop.animation.bobAmplitudeInPixels;
    });
}

function removeDrop(drop, game, gridStore, config) {
    game.releaseObj(drop);
    gridStore.getChunkByPixel(drop.x, drop.y)?.removeObj(drop, config.drop.poolName);
}

function removeOldestDrop(game, gridStore, poolManager, config) {
    let oldestDrop = null;
    poolManager.forEachUsed(config.drop.poolName, drop => {
        if(!oldestDrop || drop.createdAtMs < oldestDrop.createdAtMs) oldestDrop = drop;
    });
    if(oldestDrop) removeDrop(oldestDrop, game, gridStore, config);
}


function createPlayerSprite(config) {
    const playerSprite = new AnimatedSprite(Assets.get(config.assets.img.player.key).animations[config.player.startAnimation], false);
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

function createPlayer(globalPixelX, globalPixelY, collisionManager, eventManager, sceneGraph, config) {
    const player = {
        type: objectTypes.player,
        x: globalPixelX,
        y: globalPixelY,
        facingX: 1,
        speed: config.player.speed,
        fireTimer: TimestampIntervalTimer.ofMillis(config.player.fireRateInMillis),
        velocity: new Vector(),
        sprite: createPlayerSprite(config),
        energy: createEnergyBar(config),
        hotbar: {
            armor: null,
            boots: null,
            hands: new Inventory(2)
        }
    };
    player.body = collisionManager.createRectCollider(globalPixelX, globalPixelY, config.player.bodyWidth, config.player.bodyHeight, 0.5, 1, player);
    player.hotbar.hands.increaseItem(config.items.fireballWand.key, config, 2);

    eventManager.registerInbox('Player', InputEvents.KeyW, InputEvents.KeyA, InputEvents.KeyS, InputEvents.KeyD, InputEvents.PointerTap,
        InputEvents.PointerDown, InputEvents.PointerUp, eventsName.hotBarLeftHandClickEvent, eventsName.hotBarRightHandClickEvent, eventsName.hotBarArmorClickEvent,
        eventsName.hotBarBootsClickEvent, eventsName.hotBarDropItemToSlotEvent, eventsName.hotBarDropItemToWorldEvent);
    sceneGraph.addObjSprite(player.sprite, config.player.graphicLayer);
    setAnimation(player, config.assets.img.player.key, 'idle');
    return player;
}

function placePlayerInScene(player, pixelX, pixelY, collisionManager, config) {
    player.x = pixelX;
    player.y = pixelY;
    player.velocity.set(0, 0);
    collisionManager.setPosition(player.body, pixelX, pixelY);
    collisionManager.registerBody(player.body, objectTypes.player);
    setAnimation(player, config.assets.img.player.key, 'idle');
    player.stepSound = null;
}

function destroyPlayer(player, game) {
    game.eventManager.unregisterInbox('Player');
    game.releaseObj(player);
    player.sprite?.destroy();
}

function updatePlayerView(player, border, sceneGraph, config, ticker) {
    sceneGraph.setObjSpritePosition(player.sprite, player.x, player.y, border);

    if(player.velocity.isZero()) setAnimation(player, config.assets.img.player.key, 'idle');
    else if(!player.velocity.isZero()) setAnimation(player, config.assets.img.player.key, 'run');

    player.sprite.scale.set(player.facingX, 1);

    player.sprite.update(ticker);
}

function calculatePlayerVelocityByKeyboard(player, eventManager, deltaMS) {
    player.velocity.x = eventManager.hasEvent('Player', InputEvents.KeyD) - eventManager.hasEvent('Player', InputEvents.KeyA);
    player.velocity.y = eventManager.hasEvent('Player', InputEvents.KeyS) - eventManager.hasEvent('Player', InputEvents.KeyW);
    if(player.velocity.y !== 0 && player.velocity.x !== 0) {
        player.velocity.x *= 0.707106; //sin 45 degree
        player.velocity.y *= 0.707106; //cos 45 degree
    }
    player.velocity.scaleBy(player.speed * (deltaMS / 1000));

    if(player.velocity.x !== 0) player.facingX = player.velocity.x > 0 ? 1 : -1;
}

function adjustPlayerVelocityByTiles(player, gridStore, collisionManager) {
    if(player.velocity.isZero()) return;

    const halfWidth = collisionManager.getWidth(player.body) / 2;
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

function playerAttack(player, eventManager, calendar, camera, poolManager, sceneGraph, lightManager, collisionManager, audioManager, config) {
    const pointerTap = eventManager.pullEvent('Player', InputEvents.PointerTap);
    if(pointerTap && player.hotbar.hands.hasActiveItem(config.items.fireballWand.key) && player.fireTimer.checkThenReset(calendar.getTotalMs()) && consumeEnergyWhileAttack(player, config)) {
        const aimX = camera.toGlobalPixelX(pointerTap.global.x);
        const aimY = camera.toGlobalPixelY(pointerTap.global.y);
        createFireball(player.x, player.y - player.sprite.height / 2, aimX, aimY, config.fireball.lifeTimeInMillis, config.fireball.speed, config.fireball.damage, player, poolManager, sceneGraph, lightManager, collisionManager, config);
        audioManager.play(config.assets.audio.fireballShoot.key);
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
    if(groundTile?.type === objectTypes.grassTile) audioKey = config.assets.audio.stepOnGrass.key;
    else if(groundTile?.type === objectTypes.sandTile) audioKey = config.assets.audio.stepOnSand.key;
    else if(groundTile?.type === objectTypes.rockFloorTile || groundTile?.type === objectTypes.tombFloorTile) audioKey = config.assets.audio.stepOnStone.key;

    if(player.stepSound?.key == audioKey) return;

    audioManager.stop(player.stepSound);
    player.stepSound = null;
    if(audioKey) player.stepSound = audioManager.play(audioKey);
}

function listenHotbarEvents(player, game, eventManager, gridStore, calendar, poolManager, collisionManager, sceneGraph, config) {
    const clickEvent = eventManager.pullEvent('Player', eventsName.hotBarLeftHandClickEvent) ?? eventManager.pullEvent('Player', eventsName.hotBarRightHandClickEvent);
    if(clickEvent && player.hotbar.hands.isItemActivated(clickEvent.index)) player.hotbar.hands.toggleItemActive(clickEvent.index);

    const dropToSlotEvent = eventManager.pullEvent('Player', eventsName.hotBarDropItemToSlotEvent);
    if(dropToSlotEvent && dropToSlotEvent.fromGroup === 'hands' && dropToSlotEvent.toGroup === 'hands') player.hotbar.hands.switchItems(dropToSlotEvent.fromIndex, dropToSlotEvent.toIndex);

    const dropToWorldEvent = eventManager.pullEvent('Player', eventsName.hotBarDropItemToWorldEvent);
    if(dropToWorldEvent && dropToWorldEvent.fromGroup === 'hands') {
        const thrownItem = player.hotbar.hands.throwStack(dropToWorldEvent.fromIndex);
        const x = player.x + config.drop.dropDistanceToPlayer * player.facingX;
        if(thrownItem) createDrop(x, player.y, config.drop.dropSpreadMaxRadius, thrownItem.name, thrownItem.amount, game, gridStore, calendar, poolManager, sceneGraph, config);
    }
}

function updatePlayer(player, game, eventManager, gridStore, collisionManager, calendar, camera, poolManager, sceneGraph, lightManager, audioManager, config, deltaMS) {
    listenHotbarEvents(player, game, eventManager, gridStore, calendar, poolManager, collisionManager, sceneGraph, config);
    calculatePlayerVelocityByKeyboard(player, eventManager, deltaMS);
    adjustPlayerVelocityByTiles(player, gridStore, collisionManager);
    applyPlayerMovement(player, collisionManager, config, deltaMS);
    updatePlayerMoveSounds(player, gridStore, audioManager, config);
    playerAttack(player, eventManager, calendar, camera, poolManager, sceneGraph, lightManager, collisionManager, audioManager, config);
    recoverEnergy(player, config, deltaMS);
}

function checkGameOver(player, game) {
    if(player.energy.receivedDamaged === player.energy.maxEnergy) game.gameOver();
}


function createExplosionSprite(config) {
    const explosionSprite = new AnimatedSprite(Assets.get(config.assets.img.explosion.key).animations['explode'], false);
    explosionSprite.anchor.set(0.5, 1);
    explosionSprite.scale.set(config.explosion.spriteScale);
    return explosionSprite;
}

function createExplosion(globalPixelX, globalPixelY, game, poolManager, border, sceneGraph, lightManager, audioManager, config) {
    const explosion = poolManager.acquire(config.explosion.poolName, () => (
        {
            type: objectTypes.explosion,
            sprite: createExplosionSprite(config),
            lightPoint: lightManager.createLightPointSprite(config.explosion.lightPoint.radius, config.explosion.lightPoint.color)
        }
    ));
    explosion.x = globalPixelX;
    explosion.y = globalPixelY;
    sceneGraph.setObjSpritePosition(explosion.sprite, globalPixelX, globalPixelY, border);
    lightManager.setLightPointPosition(explosion.lightPoint, globalPixelX, globalPixelY, border);
    setAnimation(explosion, config.assets.img.explosion.key, 'explode', () => game.releaseObj(explosion));

    sceneGraph.addObjSprite(explosion.sprite, config.explosion.graphicLayer);
    lightManager.registerLightPointSprite(explosion.lightPoint);
    audioManager.playAs3D(config.assets.audio.fireballExplosion.key, globalPixelX, globalPixelY);
}

function updateAllExplosionsView(poolManager, config, ticker) {
    poolManager.forEachUsed(config.explosion.poolName, explosion => explosion.sprite.update(ticker));
}


function createFireballSprite(config) {
    const fireballSprite = new AnimatedSprite(Assets.get(config.assets.img.fireball.key).animations['fly'], false);
    fireballSprite.anchor.set(1, 0.5);
    fireballSprite.scale.set(config.fireball.spriteScale);
    return fireballSprite;
}

function createFireball(globalPixelX, globalPixelY, globalAimPixelX, globalAimPixelY, lifeTimeInMillis, speed, damage, owner, poolManager, sceneGraph, lightManager, collisionManager, config) {
    let fireball = poolManager.acquire(config.fireball.poolName, () => {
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
    setAnimation(fireball, config.assets.img.fireball.key, 'fly');

    sceneGraph.addObjSprite(fireball.sprite, config.fireball.graphicLayer);
    lightManager.registerLightPointSprite(fireball.lightPoint);
    collisionManager.registerBody(fireball.body, objectTypes.fireball);
}

function updateAllFireballsView(poolManager, lightManager, border, sceneGraph, config, ticker) {
    poolManager.forEachUsed(config.fireball.poolName, fireball => {
        sceneGraph.setObjSpritePosition(fireball.sprite, fireball.x, fireball.y, border, config.fireball.zIndexOffset);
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

function updateAllFireballs(game, poolManager, gridStore, sceneGraph, lightManager, collisionManager, audioManager, config, deltaMS) {
    poolManager.forEachUsed(config.fireball.poolName, fireball => {
        calculateFireballVelocity(fireball, deltaMS);
        adjustFireballVelocityByTiles(fireball, gridStore);

        fireball.lifeTimeInMillis -= deltaMS;
        if(fireball.lifeTimeInMillis <= 0 || fireball.velocity.isZero()) {
            game.releaseObj(fireball);
            createExplosion(fireball.x, fireball.y, game, poolManager, gridStore.getBorder(), sceneGraph, lightManager, audioManager, config);
        } else {
            applyFireballMovement(fireball, collisionManager);
        }
    });
}


function handleFireballAndSlimeCollision(fireball, slime, game, poolManager, gridStore, sceneGraph, lightManager, audioManager, config) {
    game.releaseObj(fireball);
    createExplosion(fireball.x, fireball.y, game, poolManager, gridStore.getBorder(), sceneGraph, lightManager, audioManager, config);

    if(fireball.owner) {
        slime.currentHealth -= fireball.damage;

        const currentChunk = gridStore.getChunkByPixel(slime.x, slime.y);
        gridStore.forEachChunkInChunkRadius(currentChunk.chunkX, currentChunk.chunkY, 1, chunk => {
            chunk.forEachObjWithType(objectTypes.slime, slimeInChunk => {
                slimeInChunk.aim = fireball.owner;
                if(slimeInChunk.state === slimeStates.idle || slimeInChunk.state === slimeStates.roam) slimeInChunk.state = slimeStates.chase;
                setAnimation(slimeInChunk, config.assets.img.slime.key, 'slime_run');
            });
        });
    }
}


function createSlimeSprite(config) {
    const slimeSprite = new AnimatedSprite(Assets.get(config.assets.img.slime.key).animations['slime_idle'], false);
    slimeSprite.anchor.set(0.5, 1);
    slimeSprite.scale.set(config.slime.spriteScale);
    return slimeSprite;
}

function createSlime(globalPixelX, globalPixelY, chunk, poolManager, sceneGraph, collisionManager, config) {
    const slime = poolManager.acquire(config.slime.poolName, () => {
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
    setAnimation(slime, config.assets.img.slime.key, 'slime_idle');

    chunk.addObj(slime, objectTypes.slime);
    sceneGraph.addObjSprite(slime.sprite, config.slime.graphicLayer);
    collisionManager.registerBody(slime.body, objectTypes.slime);
}

function removeSlime(slime, game, gridStore) {
    game.releaseObj(slime);
    gridStore.getChunkByPixel(slime.x, slime.y)?.removeObj(slime, objectTypes.slime);
}

function countSlimesInArea(chunkX, chunkY, gridStore) {
    let slimeCount = 0;
    gridStore.forEachChunkInChunkRadius(chunkX, chunkY, 2, chunk => slimeCount += chunk.countObjsByTypeInChunk(objectTypes.slime));
    return slimeCount;
}

function spawnSlimes(calendar, spawnSlimeTimer, gridStore, poolManager, sceneGraph, collisionManager, config, deltaMS) {
    if(calendar.isCurrentPhaseBetween(config.slime.spawnDayPhaseStart, config.slime.spawnDayPhaseEnd) && spawnSlimeTimer.tick(deltaMS)) {
        for(let chunk of gridStore.chunks) {
            if(!chunk.hasSlimeSpawner || countSlimesInArea(chunk.chunkX, chunk.chunkY, gridStore) >= config.slime.maxSlimesInArea) continue;

            const x = MathUtil.randomIntegerInRange(chunk.pixelLeft, chunk.pixelRight - 1);
            const y = MathUtil.randomIntegerInRange(chunk.pixelTop, chunk.pixelBottom - 1);
            createSlime(x, y, chunk, poolManager, sceneGraph, collisionManager, config);
        }
    }
}

function updateAllSlimesView(poolManager, border, sceneGraph, config, ticker) {
    poolManager.forEachUsed(config.slime.poolName, slime => {
        sceneGraph.setObjSpritePosition(slime.sprite, slime.x, slime.y, border);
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

    if(currentChunk === nextChunk) return;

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
    if(isJumping && !slime.isJumping) audioManager.playAs3D(config.assets.audio.slimeJump.key, slime.x, slime.y);
    slime.isJumping = isJumping;
}

function updateAllSlimes(game, poolManager, gridStore, collisionManager, player, audioManager, config, deltaMS) {
    poolManager.forEachUsed(config.slime.poolName, slime => {
        if(slime.currentHealth <= 0 || !gridStore.getBorder().isPixelInBorder(slime.x, slime.y)) {
            removeSlime(slime, game, gridStore);
            return;
        }

        let isJumping = false;
        if(slime.state === slimeStates.idle) {
            slime.idleDurationInMS -= deltaMS;
            if(slime.idleDurationInMS <= 0) {
                slime.state = slimeStates.roam;
                slime.roamingDurationInMS = config.slime.roamingDurationInSec * 1000;
                setAnimation(slime, config.assets.img.slime.key, 'slime_run');
            }
        } else if(slime.state === slimeStates.roam) {
            isJumping = MathUtil.inRange(slime.sprite.currentFrame, 6, 8);
            if(isJumping) moveSlime(slime, gridStore, collisionManager, deltaMS);
            else choseNextRandomAimIfNeeded(slime, gridStore.getBorder(), config);

            slime.roamingDurationInMS -= deltaMS;
            if(slime.roamingDurationInMS <= 0) {
                slime.state = slimeStates.idle;
                slime.idleDurationInMS = config.slime.idleDurationInSec * 1000;
                setAnimation(slime, config.assets.img.slime.key, 'slime_idle');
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
    const maxDistance = config.assets.audio.surf['3d'].maxDistanceInPixel;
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

    if(!surfVoice) surfVoice = audioManager.playAs3D(config.assets.audio.surf.key, point.x, point.y);
    else audioManager.setVoicePosition(surfVoice, point.x, point.y);
    return surfVoice;
}


function createTile(globalTileX, globalTileY, tileType, poolName, layerName, texture, chunk, poolManager, border, sceneGraph) {
    const sizeUnitsConverter = border.getSizeUnitsConverter();
    const tile = poolManager.acquire(poolName, () => ({
        type: tileType,
        sprite: new Sprite()
    }));
    tile.x = sizeUnitsConverter.leftPixelOfTile(globalTileX);
    tile.y = sizeUnitsConverter.topPixelOfTile(globalTileY);
    tile.layer = layerName;
    tile.sprite.texture = texture;

    const localTileX = globalTileX - chunk.tileLeft;
    const localTileY = globalTileY - chunk.tileTop;
    sceneGraph.addTileSprite(chunk.chunkX, chunk.chunkY, tile.sprite, localTileX, localTileY, border, layerName);
    chunk.setTile(localTileX, localTileY, layerName, tile);
}

function createTreeSprite(treeMeta) {
    const treeSprite = new Sprite(Assets.get(treeMeta.treeType));
    treeSprite.anchor.set(0.5, 1);
    return treeSprite;
}

function createTree(treeMeta, chunk, poolManager, border, sceneGraph, config) {
    const tree = poolManager.acquire(config.tree.poolName, () => ({
        type: treeMeta.treeType,
        sprite: createTreeSprite(treeMeta)
    }));
    tree.x = treeMeta.globalPixelX;
    tree.y = treeMeta.globalPixelY;
    sceneGraph.setObjSpritePosition(tree.sprite, tree.x, tree.y, border);

    chunk.addObj(tree, tree.type);
    sceneGraph.addObjSprite(tree.sprite, config.tree.graphicLayer);
}

function createDungeonEntranceSprite(dungeonEntranceMeta) {
    const tombEntranceSprite = new Sprite(Assets.get(dungeonEntranceMeta.dungeonType));
    tombEntranceSprite.anchor.set(0.5, 1);
    return tombEntranceSprite;
}

function createDungeonEntrance(dungeonEntranceMeta, chunk, poolManager, border, sceneGraph, collisionManager, config) {
    const dungeonEntrance = poolManager.acquire(config.dungeonEntrance.poolName, () => {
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
    sceneGraph.setObjSpritePosition(dungeonEntrance.sprite, dungeonEntrance.x, dungeonEntrance.y, border);

    chunk.addObj(dungeonEntrance, dungeonEntrance.type);
    sceneGraph.addObjSprite(dungeonEntrance.sprite, config.dungeonEntrance.graphicLayer);
    collisionManager.registerBody(dungeonEntrance.body, dungeonEntrance.type);
}

function removeAllObjsOnChunks(removedChunks, game, poolManager) {
    for(let chunk of removedChunks) {
        chunk.forEachTile((globalTileX, globalTileY, localTileXInChunk, localTileYInChunk, layerName, tile) => poolManager.release(tile));
        chunk.forEachObj((obj, objType) => game.releaseObj(obj));
    }
}

function populateChunks(chunks, border, poolManager, mapGenerator, sizeUnitsConverter, noiseGenerator, sceneGraph, collisionManager, config) {
    const mapGenerationOutput = {};
    for(let chunk of chunks) {
        const { tiles, trees, dungeonEntrance } = mapGenerator.generateChunk(chunk.chunkX, chunk.chunkY, mapGenerationOutput);

        for(const tile of tiles) createTile(tile.globalTileX, tile.globalTileY, tile.tileType, tile.tileType, tileLayers.ground, Assets.get(tile.tileType), chunk, poolManager, border, sceneGraph);
        for(const treeMeta of trees) createTree(treeMeta, chunk, poolManager, border, sceneGraph, config);
        if(dungeonEntrance && dungeonEntrance.dungeonType === objectTypes.tomb) createDungeonEntrance(dungeonEntrance, chunk, poolManager, border, sceneGraph, collisionManager, config);

        const countGrassTiles = tiles.filter(tile => tile.tileType === objectTypes.grassTile).length;
        chunk.hasSlimeSpawner = (countGrassTiles / sizeUnitsConverter.chunkAreaInTiles() >= config.slime.minGrassTilePercentForSpawn)
            && noiseGenerator.noise(chunk.chunkX, chunk.chunkY) <= config.slime.spawnerProbabilityInChunk;
    }
}

function recenterWorldOnPixel(pixelX, pixelY, game, gridStore, lightManager, collisionManager, poolManager, mapGenerator, sizeUnitsConverter, noiseGenerator, sceneGraph, config) {
    const result = gridStore.shiftCenterToPixel(pixelX, pixelY);

    sceneGraph.repositionTileChunks(result.newBorder);
    for(let chunk of result.retainedChunks) {
        chunk.forEachObj((obj, objType) => sceneGraph.setObjSpritePosition(obj.sprite, obj.x, obj.y, result.newBorder));
    }
    poolManager.forEachUsed(config.explosion.poolName, obj => {
        sceneGraph.setObjSpritePosition(obj.sprite, obj.x, obj.y, result.newBorder);
        lightManager.setLightPointPosition(obj.lightPoint, obj.x, obj.y, result.newBorder);
    });
    removeAllObjsOnChunks(result.removedChunks, game, poolManager);
    populateChunks(result.createdChunks, result.newBorder, poolManager, mapGenerator, sizeUnitsConverter, noiseGenerator, sceneGraph, collisionManager, config);
    findAllSeaShoreTiles(gridStore);
}


function createMinimap(eventManager, viewportWidth, viewportHeight, sceneGraph, minimapConfig) {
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

    eventManager.registerInbox('Minimap', InputEvents.KeyM, eventsName.scaleMinimapEvent, eventsName.minimapStartDragEvent, eventsName.minimapDropEvent, eventsName.minimapDragEvent, InputEvents.Resize);
    minimap.container.eventMode = 'static';
    minimap.container.on('pointerupoutside', event => eventManager.pushEvent(eventsName.minimapDropEvent, event));
    minimap.container.on('pointerup', event => eventManager.pushEvent(eventsName.minimapDropEvent, event));
    minimap.container.on('pointerdown', event => eventManager.pushEvent(eventsName.minimapStartDragEvent, event));
    minimap.container.on('globalpointermove', event => eventManager.pushEvent(eventsName.minimapDragEvent, event));
    minimap.container.on('wheel', event => eventManager.pushEvent(eventsName.scaleMinimapEvent, event));

    minimap.container.addChild(minimap.staticObjects);
    minimap.container.visible = false;
    resizeMinimap(minimap, viewportWidth, viewportHeight);
    sceneGraph.addObjSprite(minimap.container, minimapConfig.graphicLayer);

    return minimap;
}

function destroyMinimap(minimap, eventManager) {
    eventManager.unregisterInbox('Minimap');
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

function repaintMinimap(minimap, poolManager, border, sizeUnitsConverter, config) {
    if(!minimap.container.visible) return;

    minimap.staticObjects.clear();

    drawTilesOnMinimap(minimap, poolManager, border, sizeUnitsConverter, objectTypes.sandTile, 0xFFFF00);
    drawTilesOnMinimap(minimap, poolManager, border, sizeUnitsConverter, objectTypes.seaTile, 0x000080);
    drawTilesOnMinimap(minimap, poolManager, border, sizeUnitsConverter, objectTypes.grassTile, 0x41980A);
    drawTilesOnMinimap(minimap, poolManager, border, sizeUnitsConverter, objectTypes.rockFloorTile, 0x4C3732);

    drawObjectsOnMinimap(
        minimap, poolManager, border,
        config.tree.poolName,
        config.dungeonEntrance.poolName
    );

    minimap.container.setSize(minimap.sizeInPixel, minimap.sizeInPixel);
}

function drawTilesOnMinimap(minimap, poolManager, border, sizeUnitsConverter, poolName, color) {
    poolManager.forEachUsed(poolName, tile => {
        const viewX = border.localPixelXFromGlobalPixelX(tile.x);
        const viewY = border.localPixelYFromGlobalPixelY(tile.y);
        minimap.staticObjects.rect(viewX, viewY, sizeUnitsConverter.tileWidth, sizeUnitsConverter.tileHeight);
    });
    minimap.staticObjects.fill(color);
}

function drawObjectsOnMinimap(minimap, poolManager, border, ...objPoolNames) {
    const allObjects = [];
    poolManager.copyUsedItemsTo(objPoolNames, allObjects);
    allObjects.sort((a, b) => a.y - b.y);

    const matrixByObjType = {};
    for(let obj of allObjects) {
        const texture = obj.sprite.texture;

        const viewX = border.localPixelXFromGlobalPixelX(obj.x) - texture.width * obj.sprite.anchor.x;
        const viewY = border.localPixelYFromGlobalPixelY(obj.y) - texture.height * obj.sprite.anchor.y;

        const { frame, source } = texture;
        const matrix = matrixByObjType[obj.type] ??= new Matrix(frame.width / source.width, 0, 0, frame.height / source.height, frame.x / source.width, frame.y / source.height).invert();
        minimap.staticObjects.rect(viewX, viewY, texture.width, texture.height).fill({ texture, matrix });
    }
}

function switchMinimapVisibility(minimap, poolManager, border, sizeUnitsConverter, eventManager, config) {
    if(eventManager.pullEvent('Minimap', InputEvents.KeyM)) {
        minimap.container.visible = !minimap.container.visible;
        if(!minimap.container.visible) return;

        repaintMinimap(minimap, poolManager, border, sizeUnitsConverter, config);
        alignMinimapToCenter(minimap);
    }
}

function scaleMinimap(minimap, eventManager) {
    if(!minimap.container.visible) return;

    const event = eventManager.pullEvent('Minimap', eventsName.scaleMinimapEvent);
    if(!event) return;

    minimap.scale += event.deltaY > 0 ? -0.1 : 0.1;
    minimap.scale = MathUtil.clamp(minimap.scale, minimap.minScale, minimap.maxScale);
    resizeMinimap(minimap, minimap.viewportWidth, minimap.viewportHeight);
}

function scrollMinimap(minimap, eventManager) {
    const pointerDownEvent = eventManager.pullEvent('Minimap', eventsName.minimapStartDragEvent);
    if(pointerDownEvent) {
        minimap.scroll.isScrolling = true;
        minimap.scroll.scrollRecentX = pointerDownEvent.global.x;
        minimap.scroll.scrollRecentY = pointerDownEvent.global.y;
    }

    const pointerMoveEvent = eventManager.pullEvent('Minimap', eventsName.minimapDragEvent);
    if(pointerMoveEvent && minimap.scroll.isScrolling) {
        minimap.left += pointerMoveEvent.global.x - minimap.scroll.scrollRecentX;
        minimap.top += pointerMoveEvent.global.y - minimap.scroll.scrollRecentY;
        minimap.container.position.set(minimap.left, minimap.top);
        minimap.scroll.scrollRecentX = pointerMoveEvent.global.x;
        minimap.scroll.scrollRecentY = pointerMoveEvent.global.y;
    }

    const pointerUpEvent = eventManager.pullEvent('Minimap', eventsName.minimapDropEvent);
    if(pointerUpEvent) {
        minimap.scroll.isScrolling = false;
    }
}

function updateMinimapView(minimap, poolManager, border, sizeUnitsConverter, eventManager, config) {
    const resizeEvent = eventManager.pullEvent('Minimap', InputEvents.Resize);
    if(resizeEvent) resizeMinimap(minimap, resizeEvent.windowWidth, resizeEvent.windowHeight);

    switchMinimapVisibility(minimap, poolManager, border, sizeUnitsConverter, eventManager, config);
    scaleMinimap(minimap, eventManager);
    scrollMinimap(minimap, eventManager);
}


function updateHUD(uiManager, player) {
    uiManager.setEnergy(player.energy.currentEnergy, player.energy.maxEnergy, player.energy.receivedDamaged);
    uiManager.updateHotbar(player.hotbar);
}


function setAnimation(obj, spritesheetName, animationName, onComplete = null) {
    if(obj.animationName === animationName && obj.sprite.playing) return;

    const spritesheet = Assets.get(spritesheetName);
    const texture = spritesheet?.animations[animationName];
    if(texture) {
        const animationConfig = spritesheet.data.animationsConfig[animationName];
        obj.sprite.textures = texture;
        obj.sprite.animationSpeed = animationConfig.frameRate;
        obj.sprite.loop = animationConfig.loop;
        obj.sprite.onComplete = onComplete;
        obj.animationName = animationName;

        obj.sprite.gotoAndPlay(0);
    } else {
        throw `Invalid animation name '${animationName}' in spritesheet '${spritesheetName}'`;
    }
}

class SceneGraph {
    #layers;
    #lightableLayerGroup;
    #notLightableLayerGroup;

    constructor(graphicLayersConfig) {
        this.stage = new Container();
        this.#lightableLayerGroup = new Container();
        this.#notLightableLayerGroup = new Container();
        this.stage.addChild(this.#lightableLayerGroup, this.#notLightableLayerGroup);

        this.#layers = new Map();
        this.#registerLayers(graphicLayersConfig.lightable, true);
        this.#registerLayers(graphicLayersConfig.notLightable, false);
    }

    destroyAllTileChunks() {
        for(const layer of this.#layers.values()) {
            if(layer.type !== 'tile') continue;

            for(const chunkEntry of layer.chunkContainers) {
                if(!chunkEntry) continue;
                chunkEntry.container.removeFromParent();
                chunkEntry.container.destroy({ children: false });
            }
            layer.chunkContainers.length = 0;
        }
    }

    repositionTileChunks(newBorder) {
        for(const layer of this.#layers.values()) {
            if(layer.type !== 'tile') continue;

            const nextContainers = [];
            for(const chunkEntry of layer.chunkContainers) {
                if(!chunkEntry) continue;

                if(!newBorder.isChunkInBorder(chunkEntry.chunkX, chunkEntry.chunkY)) {
                    chunkEntry.container.removeFromParent();
                    chunkEntry.container.destroy({ children: false });
                    continue;
                }

                const index = this.#getChunkIndex(chunkEntry.chunkX, chunkEntry.chunkY, newBorder);
                const localLeftOfChunk = newBorder.localLeftPixelOfChunkFromGlobalChunkX(chunkEntry.chunkX);
                const localTopOfChunk = newBorder.localTopPixelOfChunkFromGlobalChunkY(chunkEntry.chunkY);
                chunkEntry.container.position.set(localLeftOfChunk, localTopOfChunk);
                nextContainers[index] = chunkEntry;
            }
            layer.chunkContainers = nextContainers;
        }
    }

    addTileSprite(chunkX, chunkY, sprite, localTileX, localTileY, border, layerName) {
        const layer = this.#getTileLayer(layerName);
        const index = this.#getChunkIndex(chunkX, chunkY, border);
        const container = layer.chunkContainers[index]?.container ?? this.#createTileChunkContainer(layer, chunkX, chunkY, index, border);
        const sizeUnitsConverter = border.getSizeUnitsConverter();
        const leftTilePixel = sizeUnitsConverter.leftPixelOfTile(localTileX);
        const topTilePixel = sizeUnitsConverter.topPixelOfTile(localTileY);
        sprite.setSize(sizeUnitsConverter.tileWidthInPixels(), sizeUnitsConverter.tileHeightInPixels());
        sprite.position.set(leftTilePixel, topTilePixel);
        container.addChild(sprite);
    }


    addObjSprite(sprite, layerName) {
        const layer = this.#getObjectLayer(layerName);
        layer.container.addChild(sprite);
    }

    setObjSpritePosition(sprite, x, y, border, zIndexOffset = 0) {
        const localX = border.localPixelXFromGlobalPixelX(x);
        const localY = border.localPixelYFromGlobalPixelY(y);
        sprite.position.set(localX, localY);
        sprite.zIndex = y + zIndexOffset;
    }


    getLightableLayerGroup() {
        return this.#lightableLayerGroup;
    }

    applyCameraTransform(camera, border) {
        const stageX = camera.toViewportPixelX(border.pixelLeft);
        const stageY = camera.toViewportPixelY(border.pixelTop);
        const scale = camera.getScale();

        for(const layer of this.#layers.values()) {
            if(!layer.scrollable) continue;

            layer.container.position.set(stageX, stageY);
            layer.container.scale.set(scale);
        }
    }


    #registerLayers(layersConfig, lightable) {
        for(const layerConfig of layersConfig ?? []) {
            if(typeof layerConfig.scrollable !== 'boolean') throw new Error(`Layer '${layerConfig.key}': 'scrollable' must be boolean. scrollable=${layerConfig.scrollable}`);
            if(layerConfig.type === 'tile') this.#registerTileLayer(layerConfig.key, layerConfig.scrollable, lightable);
            else if(layerConfig.type === 'object') this.#registerObjectLayer(layerConfig.key, layerConfig.scrollable, lightable);
            else throw new Error(`Layer '${layerConfig.key}': unknown type '${layerConfig.type}'.`);
        }
    }

    #registerTileLayer(name, scrollable, lightable) {
        this.#assertLayerNameIsValidAndNotExists(name);
        const container = new Container();
        const group = lightable ? this.#lightableLayerGroup : this.#notLightableLayerGroup;
        group.addChild(container);
        this.#layers.set(name, { name, type: 'tile', scrollable, lightable, container, chunkContainers: [] });
    }

    #registerObjectLayer(name, scrollable, lightable) {
        this.#assertLayerNameIsValidAndNotExists(name);
        const container = new Container();
        const group = lightable ? this.#lightableLayerGroup : this.#notLightableLayerGroup;
        group.addChild(container);
        this.#layers.set(name, { name, type: 'object', scrollable, lightable, container });
    }

    #getTileLayer(layerName) {
        const layer = this.#layers.get(layerName);
        if(!layer) throw new Error(`Unknown layer '${layerName}'.`);
        if(layer.type !== 'tile') throw new Error(`Layer '${layerName}' is not a tile layer.`);
        return layer;
    }

    #getObjectLayer(layerName) {
        const layer = this.#layers.get(layerName);
        if(!layer) throw new Error(`Unknown layer '${layerName}'.`);
        if(layer.type !== 'object') throw new Error(`Layer '${layerName}' is not an object layer.`);
        return layer;
    }

    #assertLayerNameIsValidAndNotExists(layerName) {
        if(typeof(layerName) !== 'string' || layerName.trim() === '') throw new Error(`Layer name must be a non-empty string. name=${layerName}`);
        if(this.#layers.has(layerName)) throw new Error(`Layer '${layerName}' is already registered.`);
    }


    #createTileChunkContainer(layer, chunkX, chunkY, index, border) {
        const container = new Container();
        container.cullable = true;
        const localLeftOfChunk = border.localLeftPixelOfChunkFromGlobalChunkX(chunkX);
        const localTopOfChunk = border.localTopPixelOfChunkFromGlobalChunkY(chunkY);
        container.position.set(localLeftOfChunk, localTopOfChunk);
        layer.chunkContainers[index] = { chunkX, chunkY, container };
        layer.container.addChild(container);
        return container;
    }

    #getChunkIndex(chunkX, chunkY, border) {
        const localChunkX = border.localChunkXFromGlobalChunkX(chunkX);
        const localChunkY = border.localChunkYFromGlobalChunkY(chunkY);
        return localChunkX + localChunkY * border.getSizeUnitsConverter().worldWidthInChunk;
    }
}

class Game {
    #initialized = false;
    #resizeObserver = null;

    constructor() {
        this.config = {};
        this.poolManager = new PoolManager();
        this.tiledParser = new TiledParser();
        this.uiManager = new UIManager();
        this.lightManager = null;
        this.collisionManager = new CollisionManager();
        this.audioManager = new AudioManager();
        this.sceneManager = new SceneManager();
        this.camera = null;
        this.eventManager = new EventManager();

        this.view = {
            domContainer: null,
            renderer: null,
            sceneGraph: null,
            debugGraphics: null
        };

        this.session = {
            seed: null,
            calendar: null,
            player: null,
            noiseGenerator: null
        };
    }

    async init() {
        if(this.#initialized) throw new Error('Game already initialized.');

        await this.#loadConfig();
        await Promise.all([
            Assets.load(this.#buildPixiAssetDescriptors(this.config, ['mainScene', 'tombScene'])),
            this.audioManager.loadAllAudioFor(this.config.assets.audio, ['mainScene', 'tombScene']),
            this.uiManager.loadIcons(this.config.assets.icons, ['mainScene', 'tombScene'])
        ]);
        await this.#prepareUI();
        this.#subscribeOnEvents();

        this.#initialized = true;
    }

    startNewSession(seed) {
        this.session.calendar = new Calendar(this.config.time);
        this.session.noiseGenerator = new NoiseGenerator(seed);
        this.session.player = createPlayer(0, 0, this.collisionManager, this.eventManager, this.view.sceneGraph, this.config);
        this.sceneManager.startScene(new MainScene(this));
    }

    removeCurrentSession() {
        this.sceneManager.stopCurrentScene();
        destroyPlayer(this.session.player, this);
        this.eventManager.clearAllEvents();
        this.view.debugGraphics.clear();
        this.view.renderer.render(this.view.sceneGraph.stage);

        this.session.calendar = null;
        this.session.noiseGenerator = null;
        this.session.player = null;
    }

    pauseOrResumeGame() {
        if(this.sceneManager.isCurrentSceneRunning()) {
            const currentSeed = this.session.noiseGenerator.getSeed();
            this.sceneManager.pauseCurrentScene();
            this.uiManager.showGamePauseModal(
                currentSeed,
                () => {
                    this.uiManager.hideGamePauseModal();
                    this.sceneManager.resumeCurrentScene();
                    this.audioManager.resumeAll();
                },
                () => {
                    this.uiManager.hideGamePauseModal();
                    this.removeCurrentSession();
                    this.startNewSession(currentSeed);
                },
                () => {
                    this.uiManager.hideGamePauseModal();
                    this.uiManager.hideHud();
                    this.removeCurrentSession();
                    this.uiManager.showMainMenu(
                        this.getNewSeed(),
                        seed => {
                            this.uiManager.hideMainMenu();
                            this.uiManager.showHud();
                            this.startNewSession(seed);
                        }
                    );
                });
            this.audioManager.pauseAll();
        } else if(this.sceneManager.isCurrentScenePaused()) {
            this.uiManager.hideGamePauseModal();
            this.sceneManager.resumeCurrentScene();
            this.audioManager.resumeAll();
        }
    }

    gameOver() {
        const currentSeed = this.session.noiseGenerator.getSeed();
        this.removeCurrentSession();
        this.uiManager.showGameOverModal(
            currentSeed,
            () => {
                this.uiManager.hideGameOverModal();
                this.startNewSession(currentSeed);
            },
            () => {
                this.uiManager.hideGameOverModal();
                this.uiManager.hideHud();
                this.uiManager.showMainMenu(
                    this.getNewSeed(),
                    seed => {
                        this.uiManager.hideMainMenu();
                        this.uiManager.showHud();
                        this.startNewSession(seed);
                    }
                );
            }
        );
    }

    getNewSeed() {
        return game.config.mapGenerator.seed ?? MathUtil.randomIntegerInRange(0, 1_000_000);
    }

    updateCamera(border, globalPixelX, globalPixelY) {
        const scaleEvent = this.eventManager.pullEvent('Camera', eventsName.scaleWorldEvent);
        if(scaleEvent) this.camera.scaleBy(scaleEvent.deltaY > 0 ? -0.1 : 0.1);

        this.camera.followIfOutOfDeadZone(globalPixelX, globalPixelY);
        this.view.sceneGraph.applyCameraTransform(this.camera, border);
        this.lightManager.updateLightPointContainerTransform(this.camera, border);
    }

    releaseObj(obj) {
        obj.sprite?.removeFromParent();
        obj.sprite?.stop?.();
        this.lightManager.unregisterLightPointSprite(obj.lightPoint);
        this.collisionManager.unregisterBody(obj.body);
        this.poolManager.release(obj);
    }


    async #loadConfig() {
        this.config = await Assets.load({ alias: 'config', src: 'config/config.json' });
    }

    #buildPixiAssetDescriptors(config, bundles) {
        const groups = [
            { groupName: 'img', items: config.assets.img },
            { groupName: 'shaders', items: config.assets.shaders, parser: 'text' },
            { groupName: 'tiledMaps', items: config.assets.tiledMaps }
        ];

        const seenKeys = new Set();
        const descriptors = [];

        for(const { groupName, items, parser } of groups) {
            for(const [assetName, item] of Object.entries(items)) {
                if(!item.bundles.some(bundle => bundles.includes(bundle))) continue;

                if(typeof item?.key !== 'string' || item.key.trim() === '') throw new Error(`Asset config "${groupName}.${assetName}": non-empty "key" is required`);
                if(typeof item?.filePath !== 'string' || item.filePath.trim() === '') throw new Error(`Asset config "${groupName}.${assetName}": non-empty "filePath" is required`);
                if(seenKeys.has(item.key)) throw new Error(`Duplicate asset key "${item.key}" in "${groupName}.${assetName}"`);

                seenKeys.add(item.key);
                descriptors.push(parser ? { alias: item.key, src: item.filePath, parser } : { alias: item.key, src: item.filePath });
            }
        }

        return descriptors;
    }

    async #createRenderer(domContainer) {
        const renderer = new WebGLRenderer();
        await renderer.init({
            background: '#1099BB',
            width: domContainer.clientWidth,
            height: domContainer.clientHeight
        });
        domContainer.appendChild(renderer.canvas);
        return renderer;
    }

    async #prepareUI() {
        this.view.domContainer = document.querySelector('#game-canvas-container');
        this.view.renderer = await this.#createRenderer(this.view.domContainer);
        this.view.sceneGraph = new SceneGraph(this.config.graphicLayers);
        this.view.debugGraphics = new DebugGraphics(this.view.sceneGraph, this.config.debug);

        this.camera = new Camera(this.view.domContainer.clientWidth, this.view.domContainer.clientHeight, this.config.camera);
        this.eventManager.registerInbox('Camera', eventsName.scaleWorldEvent);
        this.lightManager = new LightManager(this.view.domContainer.clientWidth, this.view.domContainer.clientHeight, 0.5, this.view.sceneGraph.getLightableLayerGroup(), this.config);
    }

    #resize(width, height) {
        this.camera.resize(width, height);
        this.view.renderer.resize(width, height);
        this.lightManager.resizePointLightingTexture(width, height);
        this.eventManager.pushEvent(InputEvents.Resize, { windowWidth: width, windowHeight: height });
    }

    #subscribeOnEvents() {
        this.#resizeObserver = new ResizeObserver(() => {
            const width = this.view.domContainer.clientWidth;
            const height = this.view.domContainer.clientHeight;
            if(width > 0 && height > 0) this.#resize(width, height);
        });
        this.#resizeObserver.observe(this.view.domContainer);
        document.addEventListener('keydown', event => {
            if(event.key === 'Escape') {
                if(event.repeat) return;
                this.pauseOrResumeGame();
            } else if(this.sceneManager.isCurrentSceneRunning()) {
                this.eventManager.pushEvent(event.code, event);
            }
        });
        document.addEventListener('keyup', event => this.eventManager.clearEventForAll(event.code));

        const lightableLayerGroup = this.view.sceneGraph.getLightableLayerGroup();
        lightableLayerGroup.eventMode = 'static';
        lightableLayerGroup.on('pointertap', event => {
            if(this.sceneManager.isCurrentSceneRunning()) this.eventManager.pushEvent(InputEvents.PointerTap, event);
        });
        lightableLayerGroup.on('pointerdown', event => {
            if(this.sceneManager.isCurrentSceneRunning()) {
                this.eventManager.pushEvent(InputEvents.PointerDown, event);
                this.eventManager.clearEventForAll(InputEvents.PointerUp);
            }
        });
        lightableLayerGroup.on('pointerup', event => {
            if(this.sceneManager.isCurrentSceneRunning()) {
                this.eventManager.pushEvent(InputEvents.PointerUp, event);
                this.eventManager.clearEventForAll(InputEvents.PointerDown);
            }
        });
        lightableLayerGroup.on('wheel', event => {
            if(this.sceneManager.isCurrentSceneRunning()) this.eventManager.pushEvent(eventsName.scaleWorldEvent, event);
        });

        this.uiManager.onHotbarSlotClick(event => this.eventManager.pushEvent(event.eventName, event));
        this.uiManager.onHotbarSlotDropToSlot(event => this.eventManager.pushEvent(event.eventName, event));
        this.uiManager.onHotbarSlotDropToWorld(event => this.eventManager.pushEvent(event.eventName, event));
    }
}


class DebugGraphics {
    constructor(sceneGraph, debugConfig) {
        this.physicsGraphics = new Graphics();
        sceneGraph.addObjSprite(this.physicsGraphics, debugConfig.graphicLayer);
    }

    drawAllPhysicsBodies(border, collisionManager) {
        this.physicsGraphics.clear().setStrokeStyle({ width: 2, color: 0x00ff00 });

        collisionManager.forEachRegisteredBody(body => {
            const width = collisionManager.getWidth(body);
            const height = collisionManager.getHeight(body);

            if(collisionManager.isCircle(body)) {
                const x = border.localPixelXFromGlobalPixelX(collisionManager.getCenterX(body));
                const y = border.localPixelYFromGlobalPixelY(collisionManager.getCenterY(body));
                this.physicsGraphics.circle(x, y, collisionManager.getWidth(body) / 2).stroke();
            } else {
                const x = border.localPixelXFromGlobalPixelX(collisionManager.getLeft(body));
                const y = border.localPixelYFromGlobalPixelY(collisionManager.getTop(body));
                this.physicsGraphics.rect(x, y, width, height).stroke();
            }
        });
    }

    clear() {
        this.physicsGraphics.clear();
    }
}


const tileLayersComposition = {
    createTileLayers(layersMeta, gridStore, onCreateTile) {
        for(const chunk of gridStore.chunks) {
            for(const layerMeta of layersMeta) tileLayersComposition.createTiledLayerInChunk(layerMeta, chunk, onCreateTile);
        }
    },


    createTiledLayerInChunk(layerMeta, chunk, onCreateTile) {
        chunk.forEachTileCoords((globalTileX, globalTileY) => {
            if(globalTileX < 0 || globalTileX >= layerMeta.layerData.widthInTile || globalTileY < 0 || globalTileY >= layerMeta.layerData.heightInTile) return;

            const gid = layerMeta.layerData.tiles[globalTileX + globalTileY * layerMeta.layerData.widthInTile];
            if(gid == null) return;

            const texture = tileLayersComposition.getOrCreateTiledFrameTexture(layerMeta.layerData.frames[gid]);
            onCreateTile(globalTileX, globalTileY, chunk, layerMeta, texture);
        });
    },

    getOrCreateTiledFrameTexture(frameData) {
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
};


class MainScene {
    constructor(game, playerSpawnPoint = null) {
        this.game = game;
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
        this.sizeUnitsConverter = new SizeUnitsConverter(this.game.config.mainScene.sizeUnitsConverter);
        const border = new Border(this.sizeUnitsConverter);
        this.gridStore = new GridStore(border);
        this.mapGenerator = new MapGenerator(this.sizeUnitsConverter, this.game.session.noiseGenerator, this.game.config.mapGenerator);
        this.spawnSlimeTimer = IntervalTimer.ofSeconds(this.game.config.slime.spawnRateInSec);
        this.minimap = createMinimap(this.game.eventManager, this.game.view.domContainer.clientWidth, this.game.view.domContainer.clientHeight, this.game.view.sceneGraph, this.game.config.minimap);

        //Находим точку спавна игрока
        if(!this.playerSpawnPoint) this.playerSpawnPoint = this.#findSpawnPoint();

        //Размещаем игрока и создаем игровые объекты сцены
        placePlayerInScene(this.game.session.player, this.playerSpawnPoint.x, this.playerSpawnPoint.y, this.game.collisionManager, this.game.config);
        this.gridStore.shiftCenterToPixel(this.playerSpawnPoint.x, this.playerSpawnPoint.y);
        this.game.camera.removeBounds().centerOn(this.playerSpawnPoint.x, this.playerSpawnPoint.y);
        this.game.updateCamera(this.gridStore.getBorder(), this.game.session.player.x, this.game.session.player.y);
        populateChunks(this.gridStore.chunks, this.gridStore.getBorder(), this.game.poolManager, this.mapGenerator, this.sizeUnitsConverter, this.game.session.noiseGenerator, this.game.view.sceneGraph, this.game.collisionManager, this.game.config);
        findAllSeaShoreTiles(this.gridStore);

        //Включаем освещение
        this.game.lightManager.enableAmbientLighting();

        //Регистрируем обработку коллизий
        this.game.collisionManager.registerHandler(objectTypes.fireball, objectTypes.slime, (fireball, slime) => {
            handleFireballAndSlimeCollision(fireball, slime, this.game, this.game.poolManager, this.gridStore, this.game.view.sceneGraph, this.game.lightManager, this.game.audioManager, this.game.config);
        });
        this.game.collisionManager.registerHandler(objectTypes.player, objectTypes.tomb, (player, tomb) => {
            const returnPoint = { x: tomb.x, y: tomb.y + this.game.config.player.bodyHeight + 10 };
            this.game.sceneManager.requestSceneSwitch(new TombScene(this.game, returnPoint));
        });
    }

    update(ticker) {
        this.game.updateCamera(this.gridStore.getBorder(), this.game.session.player.x, this.game.session.player.y);

        //Обновляем модель
        this.game.session.calendar.addMs(ticker.deltaMS);
        updatePlayer(this.game.session.player, this.game, this.game.eventManager, this.gridStore, this.game.collisionManager, this.game.session.calendar, this.game.camera, this.game.poolManager, this.game.view.sceneGraph, this.game.lightManager, this.game.audioManager, this.game.config, ticker.deltaMS);
        updateAllFireballs(this.game, this.game.poolManager, this.gridStore, this.game.view.sceneGraph, this.game.lightManager, this.game.collisionManager, this.game.audioManager, this.game.config, ticker.deltaMS);
        spawnSlimes(this.game.session.calendar, this.spawnSlimeTimer, this.gridStore, this.game.poolManager, this.game.view.sceneGraph, this.game.collisionManager, this.game.config, ticker.deltaMS);
        updateAllSlimes(this.game, this.game.poolManager, this.gridStore, this.game.collisionManager, this.game.session.player, this.game.audioManager, this.game.config, ticker.deltaMS);
        updateAllDrops(this.game, this.game.poolManager, this.gridStore, this.game.session.player, this.game.config, ticker.deltaMS);

        //Поиск коллизий
        this.game.collisionManager.handleCollisions();

        //Подгружаем и выгружаем часть карты при необходимости
        if(this.gridStore.getBorder().checkDistanceToBorder(this.game.session.player.x, this.game.session.player.y, this.game.config.mainScene.grid.loadDistanceInChunk)) {
            recenterWorldOnPixel(this.game.session.player.x, this.game.session.player.y, this.game, this.gridStore, this.game.lightManager, this.game.collisionManager, this.game.poolManager, this.mapGenerator, this.sizeUnitsConverter, this.game.session.noiseGenerator, this.game.view.sceneGraph, this.game.config);
            this.game.updateCamera(this.gridStore.getBorder(), this.game.session.player.x, this.game.session.player.y);
            repaintMinimap(this.minimap, this.game.poolManager, this.gridStore.getBorder(), this.sizeUnitsConverter, this.game.config);
        }

        this.surfVoice = updateSurfAmbient(this.gridStore, this.game.audioManager, this.game.session.player, this.surfVoice, this.game.config);

        //Обновляем внешний вид игровых объектов
        updatePlayerView(this.game.session.player, this.gridStore.getBorder(), this.game.view.sceneGraph, this.game.config, ticker);
        updateAllFireballsView(this.game.poolManager, this.game.lightManager, this.gridStore.getBorder(), this.game.view.sceneGraph, this.game.config, ticker);
        updateAllExplosionsView(this.game.poolManager, this.game.config, ticker);
        updateAllSlimesView(this.game.poolManager, this.gridStore.getBorder(), this.game.view.sceneGraph, this.game.config, ticker);
        updateAllDropsView(this.game.poolManager, this.game.session.calendar, this.gridStore.getBorder(), this.game.view.sceneGraph, this.game.config);

        //Обновляем освещение
        this.game.lightManager.updateAmbientLighting(this.game.session.calendar, this.game.view.renderer);

        //Обновляем внешний вид миникарту по необходимости
        updateMinimapView(this.minimap, this.game.poolManager, this.gridStore.getBorder(), this.sizeUnitsConverter, this.game.eventManager, this.game.config);

        //Обновляем видимые границы вокруг физических тел для дебага физики
        //this.game.view.debugGraphics.drawAllPhysicsBodies(this.gridStore.getBorder(), this.game.collisionManager);

        //Отрисовываем игровой мир
        this.game.view.renderer.render(this.game.view.sceneGraph.stage);

        //Отрисовываем UI
        updateHUD(this.game.uiManager, this.game.session.player);

        checkGameOver(this.game.session.player, this.game);
    }

    stop() {
        this.game.view.sceneGraph.destroyAllTileChunks();
        removeAllObjsOnChunks(this.gridStore.chunks, this.game, this.game.poolManager);
        this.game.poolManager.forEachUsed(this.game.config.fireball.poolName, fireball => this.game.releaseObj(fireball));
        this.game.poolManager.forEachUsed(this.game.config.explosion.poolName, explosion => this.game.releaseObj(explosion));
        destroyMinimap(this.minimap, this.game.eventManager);

        this.game.lightManager.disableAmbientLighting();
        this.game.collisionManager.unregisterAllBodies();
        this.game.collisionManager.unregisterAllHandlers();
        this.game.audioManager.stopAll();

        this.surfVoice = null;
        this.game.session.player.stepSound = null;
    }


    #findSpawnPoint() {
        const spawnTileCoords = this.mapGenerator.findNearestTileWithType(this.game.config.mapGenerator.spawnPoint.startTileX, this.game.config.mapGenerator.spawnPoint.startTileY, this.game.config.mapGenerator.spawnPoint.maxRadiusInTile, this.game.config.mapGenerator.spawnPoint.step, objectTypes.grassTile)
            ?? { tileX: this.game.config.mapGenerator.spawnPoint.startTileX, tileY: this.game.config.mapGenerator.spawnPoint.startTileY };
        return {
            x: this.sizeUnitsConverter.centerPixelXOfTile(spawnTileCoords.tileX),
            y: this.sizeUnitsConverter.centerPixelYOfTile(spawnTileCoords.tileY)
        };
    }
}

class TombScene {
    constructor(game, returnPoint) {
        this.game = game;
        this.returnPoint = returnPoint;

        this.sizeUnitsConverter = null;
        this.gridStore = null;
    }

    start() {
        this.#initGrid(this.game.config.tombScene.sizeUnitsConverter);

        const floorLayer = this.game.tiledParser.getTileLayer('tombMap', 'floor_layer');
        const wallsLayer = this.game.tiledParser.getTileLayer('tombMap', 'walls/walls_layer');
        const wallsDecorLayer = this.game.tiledParser.getTileLayer('tombMap', 'walls/walls_decor_layer');
        const spawnPointsLayer = this.game.tiledParser.getObjLayerThenGroup('tombMap', 'spawn_points_layer', 'name');
        const exitLayer = this.game.tiledParser.getObjLayer('tombMap', 'exit_layer');

        const layersMeta = [
            { layerData: floorLayer, tileType: objectTypes.tombFloorTile, layerName: tileLayers.ground },
            { layerData: wallsLayer, tileType: objectTypes.tombWallTile, layerName: tileLayers.wall },
            { layerData: wallsDecorLayer, tileType: objectTypes.tombWallDecorTile, layerName: tileLayers.wallDecor }
        ];
        tileLayersComposition.createTileLayers(layersMeta, this.gridStore,
            (globalTileX, globalTileY, chunk, layerMeta, texture) => {
            createTile(globalTileX, globalTileY, layerMeta.tileType, layerMeta.tileType, layerMeta.layerName, texture, chunk, this.game.poolManager, this.gridStore.getBorder(), this.game.view.sceneGraph);
        });

        const { mapWidthInPixel, mapHeightInPixel, scaleX, scaleY } = this.#calcMapMetrics(floorLayer);

        const playerSpawnPoint = spawnPointsLayer.objectsMap['player'][0];
        const spawnX = playerSpawnPoint.left * scaleX;
        const spawnY = playerSpawnPoint.top * scaleY;
        placePlayerInScene(this.game.session.player, spawnX, spawnY, this.game.collisionManager, this.game.config);
        this.game.camera
            .setBounds(0, 0, mapWidthInPixel, mapHeightInPixel)
            .centerOn(spawnX, spawnY);

        this.game.updateCamera(this.gridStore.getBorder(), this.game.session.player.x, this.game.session.player.y);

        for(const exit of exitLayer.objects) {
            this.#createTombExit(
                exit.left * scaleX,
                exit.top * scaleY,
                exit.width * scaleX,
                exit.height * scaleY,
                this.game.poolManager,
                this.game.collisionManager
            );
        }

        this.game.collisionManager.registerHandler(objectTypes.player, objectTypes.tombExit, () => {
            this.game.sceneManager.requestSceneSwitch(new MainScene(this.game, this.returnPoint));
        });

        //Включаем освещение
        this.game.lightManager.enableDungeonLighting();

        this.game.audioManager.play(this.game.config.assets.audio.dungeonAmbient.key);
    }

    update(ticker) {
        this.game.updateCamera(this.gridStore.getBorder(), this.game.session.player.x, this.game.session.player.y);

        this.game.session.calendar.addMs(ticker.deltaMS);

        updatePlayer(this.game.session.player, this.game, this.game.eventManager, this.gridStore, this.game.collisionManager, this.game.session.calendar, this.game.camera, this.game.poolManager, this.game.view.sceneGraph, this.game.lightManager, this.game.audioManager, this.game.config, ticker.deltaMS);
        updateAllFireballs(this.game, this.game.poolManager, this.gridStore, this.game.view.sceneGraph, this.game.lightManager, this.game.collisionManager, this.game.audioManager, this.game.config, ticker.deltaMS);
        updateAllDrops(this.game, this.game.poolManager, this.gridStore, this.game.session.player, this.game.config, ticker.deltaMS);

        this.game.collisionManager.handleCollisions();

        updatePlayerView(this.game.session.player, this.gridStore.getBorder(), this.game.view.sceneGraph, this.game.config, ticker);
        updateAllFireballsView(this.game.poolManager, this.game.lightManager, this.gridStore.getBorder(), this.game.view.sceneGraph, this.game.config, ticker);
        updateAllExplosionsView(this.game.poolManager, this.game.config, ticker);
        updateAllDropsView(this.game.poolManager, this.game.session.calendar, this.gridStore.getBorder(), this.game.view.sceneGraph, this.game.config);

        this.game.lightManager.updateDungeonLighting(this.game.view.renderer);

        this.game.view.renderer.render(this.game.view.sceneGraph.stage);

        updateHUD(this.game.uiManager, this.game.session.player);

        checkGameOver(this.game.session.player, this.game);
    }

    stop() {
        this.game.view.sceneGraph.destroyAllTileChunks();
        removeAllObjsOnChunks(this.gridStore.chunks, this.game, this.game.poolManager);
        this.game.poolManager.forEachUsed(this.game.config.fireball.poolName, fireball => this.game.releaseObj(fireball));
        this.game.poolManager.forEachUsed(this.game.config.explosion.poolName, explosion => this.game.releaseObj(explosion));

        this.game.lightManager.disableDungeonLighting();
        this.game.collisionManager.unregisterAllBodies();
        this.game.collisionManager.unregisterAllHandlers();
        this.game.audioManager.stopAll();

        this.game.session.player.stepSound = null;
    }


    #initGrid(sizeUnitsConverterConfig) {
        this.sizeUnitsConverter = new SizeUnitsConverter(sizeUnitsConverterConfig);
        const border = new Border(this.sizeUnitsConverter);
        this.gridStore = new GridStore(border);
    }

    #calcMapMetrics(baseLayer) {
        const tileWidthInPixels = this.sizeUnitsConverter.tileWidthInPixels();
        const tileHeightInPixels = this.sizeUnitsConverter.tileHeightInPixels();
        return {
            mapWidthInPixel: baseLayer.mapWidthInTile * tileWidthInPixels,
            mapHeightInPixel: baseLayer.mapHeightInTile * tileHeightInPixels,
            scaleX: tileWidthInPixels / baseLayer.tileWidthInPixel,
            scaleY: tileHeightInPixels / baseLayer.tileHeightInPixel
        };
    }

    #createTombExit(globalPixelX, globalPixelY, width, height, poolManager, collisionManager) {
        const tombExit = poolManager.acquire(this.game.config.tombExit.poolName, () => {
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


const game = new Game();
game.init()
    .then(() => game.uiManager.showMainMenu(
        game.getNewSeed(),
        seed => {
            game.uiManager.hideMainMenu();
            game.uiManager.showHud();
            game.startNewSession(seed);
        }))
    .catch(error => console.error('Failed to start game:', error));
