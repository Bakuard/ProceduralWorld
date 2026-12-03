import { Howl, Howler } from 'howler';

const onLimitPolicies = Object.freeze({
    reject: 'reject',
    replaceOldest: 'replaceOldest',
    replaceQuietest: 'replaceQuietest'
});

export class AudioManager {
    constructor() {
        this.loadedAudio = {};
        this.masterLimiter = null;
    }

    async loadAllAudioFor(audioConfig) {
        audioConfig = structuredClone(audioConfig);
        await Promise.all(Object.values(audioConfig).map(singleAudioConf => this.#loadAudio(singleAudioConf)));
        this.#connectMasterLimiter();
    }

    play(key) {
        const audioData = this.#getAudioDataByKey(key);
        return this.#play(audioData);
    }

    playAs3D(key, pixelX, pixelY) {
        const audioData = this.#getAudioDataByKey(key);
        const spatialConfig = this.#getSpatialConfig(audioData);
        const pos = [pixelX, -pixelY, -spatialConfig.refDistance];

        if(!audioData.audio.loop()) {
            const distance = this.#calculateDistanceToListener(pos);
            if(distance !== null && distance >= spatialConfig.maxDistanceInPixel) return;
        }

        const voice = this.#play(audioData, pos);
        if(!voice) return;

        audioData.audio.pos(pos[0], pos[1], pos[2], voice.id);
        return voice;
    }

    setVoicePosition(voice, pixelX, pixelY) {
        const audioData = this.#getAudioDataByVoice(voice);
        if(!audioData) return;

        const spatialConfig = this.#getSpatialConfig(audioData);
        audioData.audio.pos(pixelX, -pixelY, -spatialConfig.refDistance, voice.id);
    }

    setListenerPosition(pixelX, pixelY) {
        Howler.pos(pixelX, -pixelY, 0);
    }

    stop(voice) {
        const audioData = this.#getAudioDataByVoice(voice);
        if(!audioData) return;

        audioData.audio.stop(voice.id);
        audioData.voices.delete(voice.id);
        audioData.pausedVoices.delete(voice.id);
    }

    stopWithFade(voice, fadeInMs) {
        const audioData = this.#getAudioDataByVoice(voice);
        if(!audioData) return;

        audioData.voices.delete(voice.id);
        audioData.pausedVoices.delete(voice.id);

        const audio = audioData.audio;
        const currentVolume = audio.volume(voice.id);
        if(!audio.playing(voice.id) || currentVolume <= 0 || fadeInMs <= 0) {
            audio.stop(voice.id);
            return;
        }

        const onFade = () => {
            audio.off('end', onEnd, voice.id);
            if(audio.playing(voice.id)) audio.stop(voice.id);
        };
        const onEnd = () => {
            if(!audio.loop(voice.id)) {
                audio.off('fade', onFade, voice.id);
                audio.off('end', onEnd, voice.id);
                audio.stop(voice.id);
            }
        };
        audio.once('fade', onFade, voice.id);
        audio.on('end', onEnd, voice.id);
        audio.fade(currentVolume, 0, fadeInMs, voice.id);
    }

    stopAllFor(key) {
        const audioData = this.#getAudioDataByKey(key);
        this.#stopAllForAudioData(audioData);
    }

    stopAll() {
        for(const audioData of Object.values(this.loadedAudio)) {
            this.#stopAllForAudioData(audioData);
        }
    }

    pauseAll() {
        for(const audioData of Object.values(this.loadedAudio)) {
            for(const voiceId of audioData.voices.keys()) {
                if(audioData.audio.playing(voiceId)) {
                    audioData.audio.pause(voiceId);
                    audioData.pausedVoices.add(voiceId);
                }
            }
        }
    }

    resumeAll() {
        for(const audioData of Object.values(this.loadedAudio)) {
            for(const voiceId of audioData.pausedVoices) {
                audioData.audio.play(voiceId);
            }
            audioData.pausedVoices.clear();
        }
    }

    getOldestVoiceFor(key) {
        const audioData = this.#getAudioDataByKey(key);
        return audioData.voices.values().next().value;
    }


    async #loadAudio(config) {
        this.#validateConfig(config);

        const audio = await new Promise((resolve, reject) => {
            const howlConfig = {
                src: [config.filePath],
                preload: false,
                pool: config.concurrency.maxInstances,
                loop: config.loop,
                volume: config.volume
            };
            const spatialConfig = config['3d'];
            if(spatialConfig) {
                spatialConfig.refDistance = spatialConfig.maxDistanceInPixel * 0.2;
                howlConfig.panningModel = 'equalpower';
                howlConfig.distanceModel = 'linear';
                howlConfig.refDistance = spatialConfig.refDistance;
                howlConfig.maxDistance = spatialConfig.maxDistanceInPixel;
                howlConfig.rolloffFactor = 1;
            }
            const audio = new Howl(howlConfig);
            audio.once('load', () => resolve(audio));
            audio.once('loaderror', (id, error) => reject(new Error(`Failed to load audio "${config.key}" (${config.filePath}): ${error}`)));
            audio.load();
        });

        const audioData = { audio, config, voices: new Map(), pausedVoices: new Set(), lastPlayTimestamp: -Infinity };
        this.loadedAudio[config.key] = audioData;

        audio.on('end', id => {
            if (!audio.loop(id)) {
                audioData.voices.delete(id);
                audioData.pausedVoices.delete(id);
            }
        });
        audio.on('stop', id => {
            audioData.voices.delete(id);
            audioData.pausedVoices.delete(id);
        });
        audio.on('playerror', id => {
            audioData.voices.delete(id);
            audioData.pausedVoices.delete(id);
        });
    }

    #play(audioData, newPos = null) {
        if(this.#isOnCooldown(audioData)) return;

        const { maxInstances, onLimit } = audioData.config.concurrency;

        if(audioData.voices.size >= maxInstances) this.#resolveConcurrencyLimit(audioData, onLimit, newPos);
        if(audioData.voices.size < maxInstances) {
            const voiceId = audioData.audio.play();
            this.#applyPitchJitter(audioData, voiceId);
            const voice = { id: voiceId, key: audioData.config.key };
            audioData.voices.set(voiceId, voice);
            audioData.lastPlayTimestamp = performance.now();
            return voice;
        }
    }

    #resolveConcurrencyLimit(audioData, onLimit, newPos) {
        if(onLimit === onLimitPolicies.replaceOldest) {
            const oldestVoice = audioData.voices.values().next().value;
            this.stop(oldestVoice);
        } else if(onLimit === onLimitPolicies.replaceQuietest) {
            const newLoudness = this.#estimateLoudness(audioData, audioData.config.volume, newPos);
            let quietestVoice = null;
            let quietestLoudness = Infinity;

            for(const voice of audioData.voices.values()) {
                const voiceVolume = audioData.audio.volume(voice.id);
                const voicePos = this.#getVoicePosition(audioData, voice.id);
                const voiceLoudness = this.#estimateLoudness(audioData, voiceVolume, voicePos);
                if(voiceLoudness < quietestLoudness) {
                    quietestLoudness = voiceLoudness;
                    quietestVoice = voice;
                }
            }

            if(quietestVoice && newLoudness >= quietestLoudness) this.stop(quietestVoice);
        }
    }

    #getVoicePosition(audioData, voiceId) {
        const pos = audioData.audio.pos(null, null, null, voiceId);
        return Array.isArray(pos) ? pos : null;
    }

    #calculateDistanceToListener(pos) {
        const listenerPos = Howler.pos();
        if(!Array.isArray(listenerPos) || !pos) return null;

        const dx = pos[0] - listenerPos[0];
        const dy = pos[1] - listenerPos[1];
        const dz = pos[2] - listenerPos[2];
        return Math.sqrt(dx * dx + dy * dy + dz * dz);
    }

    #estimateLoudness(audioData, volume, pos) {
        if(!pos) return volume;

        const distance = this.#calculateDistanceToListener(pos);
        if(distance === null) return volume;

        const spatialConfig = this.#getSpatialConfig(audioData);
        const refDistance = spatialConfig.refDistance;
        const maxDistance = spatialConfig.maxDistanceInPixel;
        if(distance <= refDistance) return volume;
        if(distance >= maxDistance) return 0;

        const attenuation = 1 - (distance - refDistance) / (maxDistance - refDistance);
        return volume * attenuation;
    }


    #getAudioDataByKey(key) {
        const audioData = this.loadedAudio[key];
        if(!audioData) throw new Error(`Audio not found: ${key}`);
        return audioData;
    }

    #getAudioDataByVoice(voice) {
        if(!voice) return null;
        const audioData = this.#getAudioDataByKey(voice.key);
        if(!audioData.voices.has(voice.id)) return null;
        return audioData;
    }

    #getSpatialConfig(audioData) {
        const spatialConfig = audioData.config['3d'];
        if(!spatialConfig) throw new Error(`Audio is not configured for 3D: ${audioData.config.key}`);
        return spatialConfig;
    }


    #stopAllForAudioData(audioData) {
        audioData.audio.stop();
        audioData.voices.clear();
        audioData.pausedVoices.clear();
    }

    #isOnCooldown(audioData) {
        return performance.now() < audioData.lastPlayTimestamp + audioData.config.concurrency.cooldownInMs;
    }

    #applyPitchJitter(audioData, voiceId) {
        const pitchJitter = audioData.config.pitchJitter;
        if(pitchJitter <= 0) return;

        const offset = (Math.random() * 2 - 1) * pitchJitter;
        const rate = Math.max(0.5, Math.min(4, 1 + offset));
        audioData.audio.rate(rate, voiceId);
    }

    #validateConfig(config) {
        if(config == null) throw new Error('Audio config is required');
        if(config.key == null) throw new Error('Audio config "key" is required');
        if(config.filePath == null) throw new Error(`Audio config "${config.key}": "filePath" is required`);
        if(config.volume == null) throw new Error(`Audio config "${config.key}": "volume" is required`);
        if(config.loop == null) throw new Error(`Audio config "${config.key}": "loop" is required`);
        if(config.pitchJitter == null) throw new Error(`Audio config "${config.key}": "pitchJitter" is required`);
        if(config.concurrency == null) throw new Error(`Audio config "${config.key}": "concurrency" is required`);
        if(config.concurrency.maxInstances == null) throw new Error(`Audio config "${config.key}": "concurrency.maxInstances" is required`);
        if(config.concurrency.onLimit == null) throw new Error(`Audio config "${config.key}": "concurrency.onLimit" is required`);
        if(config.concurrency.cooldownInMs == null) throw new Error(`Audio config "${config.key}": "concurrency.cooldownInMs" is required`);
        if(config['3d'] != null && config['3d'].maxDistanceInPixel == null) throw new Error(`Audio config "${config.key}": "3d.maxDistanceInPixel" is required`);
    }


    #createMasterLimiter() {
        const limiter = Howler.ctx.createDynamicsCompressor();
        limiter.threshold.value = -3;
        limiter.knee.value = 6;
        limiter.ratio.value = 12;
        limiter.attack.value = 0.003;
        limiter.release.value = 0.15;
        return limiter;
    }

    #connectMasterLimiter() {
        if(!Howler.ctx || !Howler.masterGain) return;
        if(this.masterLimiter && this.masterLimiter.context === Howler.ctx) return;

        this.masterLimiter = this.#createMasterLimiter();
        Howler.masterGain.disconnect();
        Howler.masterGain.connect(this.masterLimiter);
        this.masterLimiter.connect(Howler.ctx.destination);
    }
}