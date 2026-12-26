import Matter from 'matter-js';
import { DenseArray } from './unorderedPool';
import { Vector } from './vector';

export class CollisionManager {
    constructor() {
        this.collisionDetector = Matter.Detector.create({});
        this.allPhysicsBodies = new DenseArray();
        this.physicsBodiesListWasChanged = false;
        this.handlers = {};
    }

    createCircleCollider(pixelX, pixelY, radius, anchorX, anchorY, owner) {
        const body = this.#createBody(pixelX, pixelY, anchorX, anchorY, radius * 2, radius * 2);
        body.owner = owner;

        const matterBody = Matter.Bodies.circle(body.center.x, body.center.y, radius);
        matterBody.wrapper = body;
        body.matterBody = matterBody;

        return body;
    }

    createRectCollider(pixelX, pixelY, width, height, anchorX, anchorY, owner) {
        const body = this.#createBody(pixelX, pixelY, anchorX, anchorY, width, height);
        body.owner = owner;

        const matterBody = Matter.Bodies.rectangle(body.center.x, body.center.y, width, height);
        matterBody.wrapper = body;
        body.matterBody = matterBody;

        return body;
    }

    setPosition(body, x, y) {
        if(body.anchor.x !== x || body.anchor.y !== y) this.#syncPosition(body, x, y);
    }

    setPositionAndAngle(body, x, y, angle) {
        const angleChanged = body.matterBody.angle !== angle;

        if(angleChanged) {
            Matter.Body.setAngle(body.matterBody, angle);
            body.anchor.offsetFromCenter
                .copyFrom(body.anchor.baseOffsetFromCenter)
                .rotateBy(angle);
        }

        if(angleChanged || body.anchor.x !== x || body.anchor.y !== y) this.#syncPosition(body, x, y);
    }

    setSize(body, width, height) {
        if(width <= 0 || height <= 0) throw new Error(`width and height must be greater than 0. width=${width}, height=${height}`);
        if(body.width === width && body.height === height) return;

        const angle = body.matterBody.angle;
        if(angle !== 0) Matter.Body.setAngle(body.matterBody, 0);
        Matter.Body.scale(body.matterBody, width / body.width, height / body.height);
        if(angle !== 0) Matter.Body.setAngle(body.matterBody, angle);

        body.width = width;
        body.height = height;
        this.#recalculateAnchorOffset(body.anchor, width, height, angle);
        this.#syncPosition(body, body.anchor.x, body.anchor.y);
    }

    getWidth(body) {
        return body.width;
    }

    getHeight(body) {
        return body.height;
    }

    getX(body) {
        return body.anchor.x;
    }

    getY(body) {
        return body.anchor.y;
    }

    getCenterX(body) {
        return body.center.x;
    }

    getCenterY(body) {
        return body.center.y;
    }

    getTop(body) {
        return body.center.y - body.height / 2;
    }

    getLeft(body) {
        return body.center.x - body.width / 2;
    }

    isCircle(body) {
        return body.matterBody.circleRadius > 0;
    }


    registerBody(body, groupName) {
        const wasAdded = this.allPhysicsBodies.addLast(body);
        if(wasAdded) {
            body.groupName = groupName;
            this.physicsBodiesListWasChanged = true;
        }
    }

    unregisterBody(body) {
        const wasRemoved = this.allPhysicsBodies.quickRemove(body);
        this.physicsBodiesListWasChanged ||= wasRemoved;
    }

    unregisterAllBodies() {
        this.physicsBodiesListWasChanged ||= this.allPhysicsBodies.getSize() > 0;
        this.allPhysicsBodies.clear();
    }

    forEachRegisteredBody(callback) {
        this.allPhysicsBodies.forEach(callback);
    }


    registerHandler(groupName1, groupName2, callback) {
        if(this.handlers[groupName2]?.[groupName1]) this.handlers[groupName2][groupName1] = null;

        this.handlers[groupName1] ??= {};
        this.handlers[groupName1][groupName2] = callback;
    }

    unregisterAllHandlers() {
        this.handlers = {};
    }


    handleCollisions() {
        if(this.physicsBodiesListWasChanged) {
            const bodies = this.allPhysicsBodies.copyAsArray().map(body => body.matterBody);
            Matter.Detector.setBodies(this.collisionDetector, bodies);
            this.physicsBodiesListWasChanged = false;
        }

        Matter.Detector.collisions(this.collisionDetector).forEach(collision => {
            const { bodyA, bodyB } = collision;
            const wrapperA = bodyA.wrapper;
            const wrapperB = bodyB.wrapper;

            const handlerAB = this.handlers[wrapperA.groupName]?.[wrapperB.groupName];
            if(handlerAB) {
                handlerAB(wrapperA.owner, wrapperB.owner);
                return;
            }

            const handlerBA = this.handlers[wrapperB.groupName]?.[wrapperA.groupName];
            if(handlerBA) {
                handlerBA(wrapperB.owner, wrapperA.owner);
            }
        });
    }


    #syncPosition(body, x, y) {
        body.anchor.x = x;
        body.anchor.y = y;
        body.center.x = body.anchor.x + body.anchor.offsetFromCenter.x;
        body.center.y = body.anchor.y + body.anchor.offsetFromCenter.y;
        Matter.Body.setPosition(body.matterBody, body.center);
    }

    #createBody(pixelX, pixelY, anchorX, anchorY, width, height) {
        const body = { width, height };
        body.anchor = { normalX: anchorX, normalY: anchorY, x: pixelX, y: pixelY, baseOffsetFromCenter: new Vector(), offsetFromCenter: new Vector() };
        this.#recalculateAnchorOffset(body.anchor, width, height);
        body.center = { x: pixelX + body.anchor.offsetFromCenter.x, y: pixelY + body.anchor.offsetFromCenter.y };
        return body;
    }

    #recalculateAnchorOffset(anchor, width, height, angle = 0) {
        anchor.baseOffsetFromCenter.set((0.5 - anchor.normalX) * width, (0.5 - anchor.normalY) * height);
        anchor.offsetFromCenter.copyFrom(anchor.baseOffsetFromCenter);
        if(angle !== 0) anchor.offsetFromCenter.rotateBy(angle);
    }
}
