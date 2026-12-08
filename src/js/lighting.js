import {Assets, Container, defaultFilterVert, Filter, RenderTexture, Sprite} from 'pixi.js';
import {dayPhases} from "./calendar";

export class LightManager {
    static ambientLightingCode = 'ambientLightingCode';
    static dungeonLightingCode = 'dungeonLightingCode';
    static pointLightTexture = 'point_light_texture';

    static async loadShaders() {
        await Assets.load({ alias: LightManager.ambientLightingCode, src: 'shaders/ambient-and-point-lighting.glsl',  parser: 'text' });
        await Assets.load({ alias: LightManager.dungeonLightingCode, src: 'shaders/dungeon-and-point-lighting.glsl',  parser: 'text' });
    }

    static async loadTextures() {
        await Assets.load({ alias: LightManager.pointLightTexture, src: 'img/point_light_texture.png' });
    }


    constructor(viewportWidth, viewportHeight, resolution, targetContainer, timeConfig) {
        this.resolution = resolution;
        this.viewportWidth = viewportWidth;
        this.viewportHeight = viewportHeight;
        this.morningPhaseTransitionFraction = timeConfig.morningPhaseTransitionFraction;
        this.afternoonPhaseTransitionFraction = timeConfig.afternoonPhaseTransitionFraction;
        this.eveningPhaseTransitionFraction = timeConfig.eveningPhaseTransitionFraction;
        this.nightPhaseTransitionFraction = timeConfig.nightPhaseTransitionFraction;

        this.#prepareGlobalLighting(targetContainer);
    }

    enableAmbientLighting() {
        this.ambientLightingShader.enabled = true;
    }

    disableAmbientLighting() {
        this.ambientLightingShader.enabled = false;
        this.lightPointContainer?.removeChildren();
    }

    enableDungeonLighting() {
        this.dungeonLightingShader.enabled = true;
    }

    disableDungeonLighting() {
        this.dungeonLightingShader.enabled = false;
        this.lightPointContainer?.removeChildren();
    }


    createLightPointSprite(radius, color) {
        const light = new Sprite(Assets.get(LightManager.pointLightTexture));
        light.anchor.set(0.5, 0.5);
        light.blendMode = 'screen';
        light.width = radius * 2;
        light.height = radius * 2;
        light.tint = color;
        return light;
    }

    registerLightPointSprite(lightPointSprite) {
        if(lightPointSprite) this.lightPointContainer.addChild(lightPointSprite);
    }

    unregisterLightPointSprite(lightPointSprite) {
        if(lightPointSprite) lightPointSprite.removeFromParent();
    }

    setLightPointPosition(lightPointSprite, x, y, border) {
        const spriteX = border.localPixelXFromGlobalPixelX(x);
        const spriteY = border.localPixelYFromGlobalPixelY(y);
        lightPointSprite.position.set(spriteX, spriteY);
    }

    updateLightPointContainerTransform(camera, border) {
        const containerX = camera.toViewportPixelX(border.pixelLeft);
        const containerY = camera.toViewportPixelY(border.pixelTop);
        this.lightPointContainer.position.set(containerX, containerY);
        this.lightPointContainer.scale.set(camera.getScale());
    }

    resizePointLightingTexture(viewportWidth, viewportHeight) {
        this.viewportWidth = viewportWidth;
        this.viewportHeight = viewportHeight;
        this.lightPointTexture.resize(viewportWidth, viewportHeight, this.resolution);
    }


    updateAmbientLighting(calendar, renderer) {
        this.#updateGlobalLightShader(calendar);
        const { uLocalLightStrength } = this.ambientLightingShader.resources.timeUniforms.uniforms;
        if(uLocalLightStrength > 0) this.#renderPointLightingToTexture(renderer);
    }

    updateDungeonLighting(renderer) {
        this.#renderPointLightingToTexture(renderer);
    }


    #prepareGlobalLighting(targetContainer) {
        this.lightPointContainer = new Container();

        this.lightPointTexture = RenderTexture.create({
            width: this.viewportWidth,
            height: this.viewportHeight,
            resolution: this.resolution,
            scaleMode: 'linear'
        });

        this.ambientLightingShader = Filter.from({
            gl: {
                fragment: Assets.get(LightManager.ambientLightingCode),
                vertex: defaultFilterVert
            },
            resources: {
                timeUniforms: {
                    uIntensity: { value: 0.0, type: 'f32' },
                    uDayPhase: { value: 1, type: 'i32' },
                    uLocalLightStrength: { value: 0.0, type: 'f32' }
                },
                uLightPointTexture: this.lightPointTexture.source
            },
        });
        this.disableAmbientLighting();

        this.dungeonLightingShader = Filter.from({
            gl: {
                fragment: Assets.get(LightManager.dungeonLightingCode),
                vertex: defaultFilterVert
            },
            resources: {
                dungeonUniforms: {
                    uLocalLightStrength: { value: 1.0, type: 'f32' }
                },
                uLightPointTexture: this.lightPointTexture.source
            }
        });
        this.disableDungeonLighting();

        const existingFilters = targetContainer.filters ?? [];
        targetContainer.filters = [...existingFilters, this.ambientLightingShader, this.dungeonLightingShader];
    }

    #renderPointLightingToTexture(renderer) {
        renderer.render({
            container: this.lightPointContainer,
            target: this.lightPointTexture,
            clear: true
        });
    }

    #calculateLocalLightStrength(currentPhase, intensity) {
        if(currentPhase === dayPhases.evening) return intensity;
        if(currentPhase === dayPhases.night) return 1.0 - intensity;
        return 0;
    }

    #updateGlobalLightShader(calendar) {
        const currentDayPhaseProgress = calendar.getCurrentPhaseProgress();
        const timeUniforms = this.ambientLightingShader.resources.timeUniforms.uniforms;
        let transitionFraction = 0;
        switch(calendar.getCurrentPhase()) {
            case dayPhases.morning:
                timeUniforms.uDayPhase = 1;
                transitionFraction = this.morningPhaseTransitionFraction;
                break;
            case dayPhases.afternoon:
                timeUniforms.uDayPhase = 2;
                transitionFraction = this.afternoonPhaseTransitionFraction;
                break;
            case dayPhases.evening:
                timeUniforms.uDayPhase = 3;
                transitionFraction = this.eveningPhaseTransitionFraction;
                break;
            case dayPhases.night:
                timeUniforms.uDayPhase = 4;
                transitionFraction = this.nightPhaseTransitionFraction;
                break;
        }
        timeUniforms.uIntensity = Math.max(0, (currentDayPhaseProgress - (1 - transitionFraction)) / transitionFraction);
        timeUniforms.uLocalLightStrength = this.#calculateLocalLightStrength(calendar.getCurrentPhase(), timeUniforms.uIntensity);
    }
}