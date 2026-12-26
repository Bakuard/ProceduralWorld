export class Border {
    constructor(sizeUnitsConverter, chunkLeft = 0, chunkTop = 0) {
        this.chunkTop = chunkTop;
        this.chunkLeft = chunkLeft;
        this.chunkBottom = chunkTop + sizeUnitsConverter.worldHeightInChunk;
        this.chunkRight = chunkLeft + sizeUnitsConverter.worldWidthInChunk;
        this.pixelTop = sizeUnitsConverter.topPixelOfChunk(this.chunkTop);
        this.pixelLeft = sizeUnitsConverter.leftPixelOfChunk(this.chunkLeft);
        this.pixelBottom = sizeUnitsConverter.topPixelOfChunk(this.chunkBottom);
        this.pixelRight = sizeUnitsConverter.leftPixelOfChunk(this.chunkRight);
        this.sizeUnitsConverter = sizeUnitsConverter;
    }

    copyThenShiftCenterToPixel(pixelX, pixelY) {
        const leftChunk = this.sizeUnitsConverter.leftChunkOfWorldFromPixelX(pixelX);
        const topChunk = this.sizeUnitsConverter.topChunkOfWorldFromPixelY(pixelY);
        return new Border(this.sizeUnitsConverter, leftChunk, topChunk);
    }

    localChunkXFromGlobalChunkX(globalChunkX) {
        return globalChunkX - this.chunkLeft;
    }

    localChunkYFromGlobalChunkY(globalChunkY) {
        return globalChunkY - this.chunkTop;
    }

    localPixelXFromGlobalPixelX(globalPixelX) {
        return globalPixelX - this.pixelLeft;
    }

    localPixelYFromGlobalPixelY(globalPixelY) {
        return globalPixelY - this.pixelTop;
    }

    localLeftPixelOfChunkFromGlobalChunkX(chunkX) {
        const globalLeftPixelOfChunk = this.sizeUnitsConverter.leftPixelOfChunk(chunkX);
        return this.localPixelXFromGlobalPixelX(globalLeftPixelOfChunk);
    }

    localTopPixelOfChunkFromGlobalChunkY(chunkY) {
        const globalTopPixelOfChunk = this.sizeUnitsConverter.topPixelOfChunk(chunkY);
        return this.localPixelYFromGlobalPixelY(globalTopPixelOfChunk);
    }

    isPixelInBorder(globalPixelX, globalPixelY) {
        return globalPixelX >= this.pixelLeft
            && globalPixelX < this.pixelRight
            && globalPixelY >= this.pixelTop
            && globalPixelY < this.pixelBottom;
    }

    isChunkInBorder(globalChunkX, globalChunkY) {
        return globalChunkY >= this.chunkTop
            && globalChunkY < this.chunkBottom
            && globalChunkX >= this.chunkLeft
            && globalChunkX < this.chunkRight;
    }

    checkDistanceToBorder(globalPixelX, globalPixelY, distanceInChunks) {
        const horizontalDistanceInPixels = distanceInChunks * this.sizeUnitsConverter.chunkWidthInPixels();
        const verticalDistanceInPixels = distanceInChunks * this.sizeUnitsConverter.chunkHeightInPixels();
        return globalPixelX - this.pixelLeft < horizontalDistanceInPixels
            || this.pixelRight - globalPixelX < horizontalDistanceInPixels
            || globalPixelY - this.pixelTop < verticalDistanceInPixels
            || this.pixelBottom - globalPixelY < verticalDistanceInPixels;
    }

    getSizeUnitsConverter() {
        return this.sizeUnitsConverter;
    }
}
