export class GridStore {
    constructor(border) {
        this.border = border;
        this.chunks = [];
        shiftToBorder(this, this.border);
    }

    getChunk(chunkX, chunkY) {
        return getChunk(this, this.border, chunkX, chunkY);
    }

    getChunkByPixel(pixelX, pixelY) {
        const sizeUnitsConverter = this.border.getSizeUnitsConverter();
        const chunkX = sizeUnitsConverter.chunkXFromPixelX(pixelX);
        const chunkY = sizeUnitsConverter.chunkYFromPixelY(pixelY);
        return getChunk(this, this.border, chunkX, chunkY);
    }

    getTile(globalTileX, globalTileY, layerName) {
        const sizeUnitsConverter = this.border.getSizeUnitsConverter();
        const chunkX = sizeUnitsConverter.chunkXFromTileX(globalTileX);
        const chunkY = sizeUnitsConverter.chunkYFromTileY(globalTileY);
        const chunk = getChunk(this, this.border, chunkX, chunkY);
        if(!chunk) return null;

        return chunk.getTile(globalTileX - chunk.tileLeft, globalTileY - chunk.tileTop, layerName) ?? null;
    }

    getTileByPixel(pixelX, pixelY, layerName) {
        const chunk = this.getChunkByPixel(pixelX, pixelY);
        if(!chunk) return null;

        const sizeUnitsConverter = this.border.getSizeUnitsConverter();
        const localTileX = sizeUnitsConverter.tileXFromPixelX(pixelX - chunk.pixelLeft);
        const localTileY = sizeUnitsConverter.tileYFromPixelY(pixelY - chunk.pixelTop);
        return chunk.getTile(localTileX, localTileY, layerName) ?? null;
    }

    shiftCenterToPixel(pixelX, pixelY) {
        const newBorder = this.border.copyThenShiftCenterToPixel(pixelX, pixelY);
        return shiftToBorder(this, newBorder);
    }

    forEachChunkInChunkRadius(centerChunkX, centerChunkY, radiusInChunk, callback) {
        for(let x = centerChunkX - radiusInChunk; x <= centerChunkX + radiusInChunk; x++) {
            for(let y = centerChunkY - radiusInChunk; y <= centerChunkY + radiusInChunk; y++) {
                const chunk = getChunk(this, this.border, x, y);
                if(chunk) callback(chunk);
            }
        }
    }

    getBorder() {
        return this.border;
    }
}

function getChunk(grid, border, chunkX, chunkY) {
    if(!border.isChunkInBorder(chunkX, chunkY)) return null;

    const localChunkX = border.localChunkXFromGlobalChunkX(chunkX);
    const localChunkY = border.localChunkYFromGlobalChunkY(chunkY);
    return grid.chunks[localChunkX + localChunkY * grid.border.getSizeUnitsConverter().worldWidthInChunk];
}

function shiftToBorder(grid, newBorder) {
    const allChunks = [], createdChunks = [], removedChunks = [], retainedChunks = [];

    const sizeUnitsConverter = grid.border.getSizeUnitsConverter();
    for(let y = 0; y < sizeUnitsConverter.worldHeightInChunk; y++) {
        for(let x = 0; x < sizeUnitsConverter.worldWidthInChunk; x++) {
            let chunk = getChunk(grid, grid.border, x + newBorder.chunkLeft, y + newBorder.chunkTop);
            if(!chunk) {
                chunk = new Chunk(sizeUnitsConverter, x + newBorder.chunkLeft, y + newBorder.chunkTop);
                createdChunks.push(chunk);
            } else {
                retainedChunks.push(chunk);
            }
            allChunks.push(chunk);
        }
    }

    const oldBorder = grid.border;
    grid.border = newBorder;

    for(const chunk of grid.chunks)
        if(!newBorder.isChunkInBorder(chunk.chunkX, chunk.chunkY))
            removedChunks.push(chunk);

    grid.chunks = allChunks;

    return { newBorder, oldBorder, createdChunks, removedChunks, retainedChunks };
}


export class Chunk {
    constructor(sizeUnitsConverter, chunkX, chunkY) {
        this.chunkY = chunkY;
        this.chunkX = chunkX;
        this.sizeInTile = sizeUnitsConverter.chunkSizeInTile;
        this.tileLeft = sizeUnitsConverter.leftTileOfChunk(chunkX);
        this.tileTop = sizeUnitsConverter.topTileOfChunk(chunkY);
        this.pixelTop = sizeUnitsConverter.topPixelOfChunk(chunkY);
        this.pixelLeft = sizeUnitsConverter.leftPixelOfChunk(chunkX);
        this.pixelBottom = sizeUnitsConverter.bottomPixelOfChunk(chunkY);
        this.pixelRight = sizeUnitsConverter.rightPixelOfChunk(chunkX);
        this.objectsByType = {};
        this.tiles = [];
    }

    addObj(obj, objType) {
        this.objectsByType[objType] ??= [];
        this.objectsByType[objType].push(obj);
    }

    removeObj(obj, objType) {
        const array = this.objectsByType[objType];
        if(!array) return;

        const index = array.indexOf(obj);
        if (index > -1) array.splice(index, 1);
    }

    countObjsByTypeInChunk(objType) {
        return this.objectsByType[objType]?.length ?? 0;
    }

    forEachObj(callback) {
        for(const objType of Object.keys(this.objectsByType))
            this.forEachObjWithType(objType, callback);
    }

    forEachObjWithType(objType, callback) {
        const objects = this.objectsByType[objType] ??= [];
        for(let i = objects.length - 1; i >= 0; --i) callback(objects[i], objType);
    }


    getTile(localTileX, localTileY, layerName) {
        const index = getTileContainerIndex(this, localTileX, localTileY);
        return this.tiles[index]?.[layerName];
    }

    setTile(localTileX, localTileY, layerName, tile) {
        const index = getTileContainerIndex(this, localTileX, localTileY);
        this.tiles[index] ??= {};
        this.tiles[index][layerName] = tile;
    }

    forEachTile(callback) {
        this.forEachTileCoords((globalTileX, globalTileY, localTileX, localTileY) => {
            const index = getTileContainerIndex(this, localTileX, localTileY);
            const tileContainer = this.tiles[index];
            for (const layerName of Object.keys(tileContainer ?? {}))
                callback(globalTileX, globalTileY, localTileX, localTileY, layerName, tileContainer[layerName]);
        });
    }

    forEachTileCoords(callback) {
        for(let y = 0; y < this.sizeInTile; y++)
            for (let x = 0; x < this.sizeInTile; x++)
                callback(this.tileLeft + x, this.tileTop + y, x, y);
    }
}

function getTileContainerIndex(chunk, localTileX, localTileY) {
    return localTileX + localTileY * chunk.sizeInTile;
}