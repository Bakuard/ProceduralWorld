import { Vector } from './vector';
import * as MathUtil from './mathUtil';

export class Camera {
    constructor(viewportWidth, viewportHeight, cameraConfig) {
        this.offsetVector = new Vector();
        this.targetGlobalPixelX = 0;
        this.targetGlobalPixelY = 0;
        this.deadZoneLeftIndent = cameraConfig.deadZoneLeftIndent;
        this.deadZoneRightIndent = cameraConfig.deadZoneRightIndent;
        this.deadZoneTopIndent = cameraConfig.deadZoneTopIndent;
        this.deadZoneBottomIndent = cameraConfig.deadZoneBottomIndent;
        this.deadZoneLeft = 0;
        this.deadZoneRight = 0;
        this.deadZoneTop = 0;
        this.deadZoneBottom = 0;
        this.minScale = cameraConfig.minScale;
        this.maxScale = cameraConfig.maxScale;
        this.currentScale = cameraConfig.defaultScale;
        this.bounds = null;

        this.resize(viewportWidth, viewportHeight);
    }

    setBounds(left, top, width, height) {
        this.bounds = { left, top, width, height, right: left + width, bottom: top + height };
        this.#applyBounds();
        return this;
    }

    removeBounds() {
        this.bounds = null;
        return this;
    }

    centerOn(targetGlobalPixelX, targetGlobalPixelY) {
        this.targetGlobalPixelX = targetGlobalPixelX;
        this.targetGlobalPixelY = targetGlobalPixelY;
        const viewportCenterX = this.scaledViewportWidth * 0.5;
        const viewportCenterY = this.scaledViewportHeight * 0.5;
        this.offsetVector.set(viewportCenterX - targetGlobalPixelX, viewportCenterY - targetGlobalPixelY);
        this.#applyBounds();
        return this;
    }

    followIfOutOfDeadZone(targetGlobalPixelX, targetGlobalPixelY) {
        this.targetGlobalPixelX = targetGlobalPixelX;
        this.targetGlobalPixelY = targetGlobalPixelY;

        const viewportX = targetGlobalPixelX + this.offsetVector.x;
        if(viewportX < this.deadZoneLeft) this.offsetVector.x += this.deadZoneLeft - viewportX;
        else if(viewportX > this.deadZoneRight) this.offsetVector.x += this.deadZoneRight - viewportX;

        const viewportY = targetGlobalPixelY + this.offsetVector.y;
        if(viewportY < this.deadZoneTop) this.offsetVector.y += this.deadZoneTop - viewportY;
        else if(viewportY > this.deadZoneBottom) this.offsetVector.y += this.deadZoneBottom - viewportY;

        this.#applyBounds();
        return this;
    }

    resize(viewportWidth, viewportHeight) {
        const prevScaledWidth = this.scaledViewportWidth ?? (viewportWidth / this.currentScale);
        const prevScaledHeight = this.scaledViewportHeight ?? (viewportHeight / this.currentScale);

        this.viewportWidth = viewportWidth;
        this.viewportHeight = viewportHeight;
        this.scaledViewportWidth = viewportWidth / this.currentScale;
        this.scaledViewportHeight = viewportHeight / this.currentScale;

        this.deadZoneLeft = this.scaledViewportWidth * this.deadZoneLeftIndent;
        this.deadZoneRight = this.scaledViewportWidth - this.scaledViewportWidth * this.deadZoneRightIndent;
        this.deadZoneTop = this.scaledViewportHeight * this.deadZoneTopIndent;
        this.deadZoneBottom = this.scaledViewportHeight - this.scaledViewportHeight * this.deadZoneBottomIndent;

        const ratioX = (this.targetGlobalPixelX + this.offsetVector.x) / prevScaledWidth;
        const ratioY = (this.targetGlobalPixelY + this.offsetVector.y) / prevScaledHeight;
        this.offsetVector.x += (this.scaledViewportWidth - prevScaledWidth) * ratioX;
        this.offsetVector.y += (this.scaledViewportHeight - prevScaledHeight) * ratioY;

        this.followIfOutOfDeadZone(this.targetGlobalPixelX, this.targetGlobalPixelY);
        return this;
    }

    scaleTo(newScale) {
        this.currentScale = MathUtil.clamp(newScale, this.minScale, this.maxScale);
        this.resize(this.viewportWidth, this.viewportHeight);
        return this;
    }

    scaleBy(scaleDelta) {
        return this.scaleTo(this.currentScale + scaleDelta);
    }

    getScale() {
        return this.currentScale;
    }

    toViewportPixelX(globalPixelX) {
        return (globalPixelX + this.offsetVector.x) * this.currentScale;
    }

    toViewportPixelY(globalPixelY) {
        return (globalPixelY + this.offsetVector.y) * this.currentScale;
    }

    toGlobalPixelX(viewportPixelX) {
        return viewportPixelX / this.currentScale - this.offsetVector.x;
    }

    toGlobalPixelY(viewportPixelY) {
        return viewportPixelY / this.currentScale - this.offsetVector.y;
    }


    #applyBounds() {
        if(!this.bounds) return;

        if(this.bounds.width <= this.scaledViewportWidth) this.offsetVector.x = (this.scaledViewportWidth - this.bounds.width) / 2 - this.bounds.left;
        else this.offsetVector.x = MathUtil.clamp(this.offsetVector.x, this.scaledViewportWidth - this.bounds.right, -this.bounds.left);

        if(this.bounds.height <= this.scaledViewportHeight) this.offsetVector.y = (this.scaledViewportHeight - this.bounds.height) / 2 - this.bounds.top;
        else this.offsetVector.y = MathUtil.clamp(this.offsetVector.y, this.scaledViewportHeight - this.bounds.bottom, -this.bounds.top);
    }
}
