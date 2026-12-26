import { objectTypes } from './objectTypes.js';

export class MapGenerator {
    constructor(sizeUnitsConverter, noiseGenerator, mapGeneratorConfig) {
        this.octaves = mapGeneratorConfig.octaves;
        this.persistence = mapGeneratorConfig.persistence;
        this.frequency = mapGeneratorConfig.frequency;
        this.frequencyMod = mapGeneratorConfig.frequencyMod;
        this.distanceBetweenTreesInTile = mapGeneratorConfig.distanceBetweenTreesInTile;
        this.treeJitter = mapGeneratorConfig.treeJitter;
        this.seaMaxHeight = mapGeneratorConfig.terrainHeights.seaMax;
        this.sandMaxHeight = mapGeneratorConfig.terrainHeights.sandMax;
        this.grassMaxHeight = mapGeneratorConfig.terrainHeights.grassMax;
        this.treeMinHeight = mapGeneratorConfig.trees.minHeight;
        this.treeMaxHeight = mapGeneratorConfig.trees.maxHeight;
        this.littleOakMaxNoise = mapGeneratorConfig.trees.littleOakMaxNoise;
        this.bigOakMaxNoise = mapGeneratorConfig.trees.bigOakMaxNoise;
        this.heightOakMaxNoise = mapGeneratorConfig.trees.heightOakMaxNoise;
        this.deadLittleOakMaxNoise = mapGeneratorConfig.trees.deadLittleOakMaxNoise;
        this.deadBigOakMaxNoise = mapGeneratorConfig.trees.deadBigOakMaxNoise;
        this.dungeonsCellSizeInChunk = mapGeneratorConfig.dungeons.cellSizeInChunk;
        this.dungeonsAttemptNumber = mapGeneratorConfig.dungeons.attemptNumber;
        this.dungeonsMinHeight = mapGeneratorConfig.dungeons.minHeight;
        this.dungeonsMaxHeight = mapGeneratorConfig.dungeons.maxHeight;
        this.sizeUnitsConverter = sizeUnitsConverter;
        this.noiseGenerator = noiseGenerator;
    }

    generateChunk(chunkX, chunkY, outputContainer) {
        outputContainer ??= {};
        outputContainer.tiles ??= [];
        outputContainer.trees ??= [];
        outputContainer.tiles.length = 0;
        outputContainer.trees.length = 0;

        const tileLeft = this.sizeUnitsConverter.leftTileOfChunk(chunkX);
        const tileTop = this.sizeUnitsConverter.topTileOfChunk(chunkY);
        const chunkSizeInTile = this.sizeUnitsConverter.chunkSizeInTile;

        for(let localTileY = 0; localTileY < chunkSizeInTile; localTileY++) {
            for(let localTileX = 0; localTileX < chunkSizeInTile; localTileX++) {
                const globalTileX = tileLeft + localTileX;
                const globalTileY = tileTop + localTileY;
                const height = this.#generateHeight(globalTileX, globalTileY);
                const tileType = this.#generateTileType(height);
                const treeMeta = this.#generateTree(globalTileX, globalTileY, height);

                outputContainer.tiles.push({ tileType, globalTileX, globalTileY, localTileX, localTileY });

                if(treeMeta) outputContainer.trees.push(treeMeta);
            }
        }
        outputContainer.dungeonEntrance = this.#generateDungeonEntrance(chunkX, chunkY);

        return outputContainer;
    }

    findNearestTileWithType(startTileX, startTileY, maxSteps, step, tileType) {
        return this.#findNearest(
            startTileX,
            startTileY,
            maxSteps,
            step,
            (tileX, tileY) => this.#generateTileType(this.#generateHeight(tileX, tileY)) === tileType ? { tileX, tileY } : null
        );
    }

    findNearestDungeonWithType(startChunkX, startChunkY, maxRadiusInCells, dungeonType) {
        const startCellX = Math.floor(startChunkX / this.dungeonsCellSizeInChunk);
        const startCellY = Math.floor(startChunkY / this.dungeonsCellSizeInChunk);

        return this.#findNearest(
            startCellX,
            startCellY,
            maxRadiusInCells,
            1,
            (cellX, cellY) => {
                const { candidateChunkX, candidateChunkY } = this.#chooseDungeonChunkCandidate(cellX, cellY);
                const dungeonEntrance = this.#generateDungeonEntranceInChunk(cellX, cellY, candidateChunkX, candidateChunkY);
                return dungeonEntrance?.dungeonType === dungeonType ? dungeonEntrance : null;
            }
        );
    }


    #generateHeight(tileX, tileY) {
        return this.noiseGenerator.multipleOctavesNoise(tileX, tileY, this.octaves, this.persistence, this.frequency, this.frequencyMod);
    }

    #generateTileType(height) {
        if(height < this.seaMaxHeight)
            return objectTypes.seaTile;
        else if(height < this.sandMaxHeight)
            return objectTypes.sandTile;
        else if(height < this.grassMaxHeight)
            return objectTypes.grassTile;
        else
            return objectTypes.rockFloorTile;
    }

    #chooseTreeType(noiseForTree) {
        if(noiseForTree < this.littleOakMaxNoise) {
            return objectTypes.littleOak;
        } else if(noiseForTree < this.bigOakMaxNoise) {
            return objectTypes.bigOak;
        } else if(noiseForTree < this.heightOakMaxNoise) {
            return objectTypes.heightOak;
        } else if(noiseForTree < this.deadLittleOakMaxNoise) {
            return objectTypes.deadLittleOak;
        } else if(noiseForTree < this.deadBigOakMaxNoise) {
            return objectTypes.deadBigOak;
        } else {
            return objectTypes.deadHeightOak;
        }
    }

    #generateTree(tileX, tileY, height) {
        if(tileX % this.distanceBetweenTreesInTile !== 0
            || tileY % this.distanceBetweenTreesInTile !== 0
            || height < this.treeMinHeight
            || height > this.treeMaxHeight) return null;

        const noiseForXPos = this.noiseGenerator.noise(tileX, tileY, 1) - 0.5;
        const globalPixelX = this.sizeUnitsConverter.centerPixelXOfTile(tileX) + this.sizeUnitsConverter.tileWidthInPixels() * this.distanceBetweenTreesInTile * this.treeJitter * noiseForXPos;

        const noiseForYPos = this.noiseGenerator.noise(tileX, tileY, 2) - 0.5;
        const globalPixelY = this.sizeUnitsConverter.centerPixelYOfTile(tileY) + this.sizeUnitsConverter.tileHeightInPixels() * this.distanceBetweenTreesInTile * this.treeJitter * noiseForYPos;

        const noiseForTreeType = this.noiseGenerator.noise(tileX, tileY);
        return { globalPixelX, globalPixelY, treeType: this.#chooseTreeType(noiseForTreeType) };
    }

    #chooseDungeonChunkCandidate(cellX, cellY) {
        const leftChunk = this.dungeonsCellSizeInChunk * cellX;
        const topChunk = this.dungeonsCellSizeInChunk * cellY;
        const noiseX = this.noiseGenerator.noise(cellX, cellY);
        const noiseY = this.noiseGenerator.noise(cellX, cellY, 1);
        const candidateChunkX = this.#mapNormalizedToInteger(noiseX, leftChunk, leftChunk + this.dungeonsCellSizeInChunk);
        const candidateChunkY = this.#mapNormalizedToInteger(noiseY, topChunk, topChunk + this.dungeonsCellSizeInChunk);
        return { candidateChunkX, candidateChunkY };
    }

    #generateDungeonEntrance(chunkX, chunkY) {
        const cellX = Math.floor(chunkX / this.dungeonsCellSizeInChunk);
        const cellY = Math.floor(chunkY / this.dungeonsCellSizeInChunk);
        const { candidateChunkX, candidateChunkY } = this.#chooseDungeonChunkCandidate(cellX, cellY);

        if(candidateChunkX !== chunkX || candidateChunkY !== chunkY) return null;

        return this.#generateDungeonEntranceInChunk(cellX, cellY, candidateChunkX, candidateChunkY);
    }

    #generateDungeonEntranceInChunk(cellX, cellY, candidateChunkX, candidateChunkY) {
        const leftTile = this.sizeUnitsConverter.leftTileOfChunk(candidateChunkX);
        const topTile = this.sizeUnitsConverter.topTileOfChunk(candidateChunkY);

        for(let i = 0; i < this.dungeonsAttemptNumber; ++i) {
            const noiseX = this.noiseGenerator.noise(cellX, cellY, 2 + i * 2);
            const noiseY = this.noiseGenerator.noise(cellX, cellY, 3 + i * 2);
            const candidateTileX = this.#mapNormalizedToInteger(noiseX, leftTile, leftTile + this.sizeUnitsConverter.chunkSizeInTile);
            const candidateTileY = this.#mapNormalizedToInteger(noiseY, topTile, topTile + this.sizeUnitsConverter.chunkSizeInTile);

            const height = this.#generateHeight(candidateTileX, candidateTileY);
            if(height >= this.dungeonsMinHeight && height <= this.dungeonsMaxHeight) {
                const globalPixelX = this.sizeUnitsConverter.centerPixelXOfTile(candidateTileX);
                const globalPixelY = this.sizeUnitsConverter.centerPixelYOfTile(candidateTileY);
                return { globalPixelX, globalPixelY, dungeonType: objectTypes.tomb };
            }
        }

        return null;
    }


    #mapNormalizedToInteger(normalized, min, max) {
        return Math.floor(normalized * (max - min)) + min;
    }

    #findNearest(startUnitX, startUnitY, maxSteps, step, mapper) {
        let result = mapper(startUnitX, startUnitY);
        if(result != null) return result;

        const directions = [
            { dx: step, dy: step },
            { dx: step, dy: -step },
            { dx: -step, dy: -step },
            { dx: -step, dy: step }
        ];

        for(let radius = 1; radius <= maxSteps; radius++) {
            let x = startUnitX - radius * step;
            let y = startUnitY;

            for(const { dx, dy } of directions) {
                for(let i = 0; i < radius; i++) {
                    result = mapper(x, y);
                    if(result != null) return result;
                    x += dx;
                    y += dy;
                }
            }
        }

        return null;
    }
}
