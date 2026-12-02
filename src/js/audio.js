import { Howl, Howler } from 'howler';

export class AudioManager {
    constructor() {
        this.loadedAudio = {};
    }

    async loadAllAudioFor(audioConfig) {
        audioConfig = structuredClone(audioConfig);
        await Promise.all(Object.values(audioConfig).map(singleAudioConf => this.#loadAudio(singleAudioConf)));
    }

    play(key) {
        const audioData = this.#getAudioDataByKey(key);

        const maxInstances = audioData.config.concurrency?.maxInstances ?? Infinity;
        const onLimit = audioData.config.concurrency?.onLimit ?? 'reject';

        if(audioData.voices.size >= maxInstances && onLimit === 'replaceOldest') {
            const oldestVoice = audioData.voices.values().next().value;
            this.stop(oldestVoice);
        }
        if(audioData.voices.size < maxInstances) {
            const voiceId = audioData.audio.play();
            const voice = { id: voiceId, key };
            audioData.voices.set(voiceId, voice);
            return voice;
        }
    }

    playAs3D(key, pixelX, pixelY) {
        const audioData = this.#getAudioDataByKey(key);
        const spatialConfig = this.#getSpatialConfig(audioData);

        if(!audioData.audio.loop()) {
            const listenerPos = Howler.pos();
            if(Array.isArray(listenerPos)) {
                const dx = pixelX - listenerPos[0];
                const dy = -pixelY - listenerPos[1];
                const dz = -spatialConfig.refDistance - listenerPos[2];
                const maxDistance = spatialConfig.maxDistanceInPixel;
                if(dx * dx + dy * dy + dz * dz >= maxDistance * maxDistance) return;
            }
        }

        const voice = this.play(key);
        if(!voice) return;

        audioData.audio.pos(pixelX, -pixelY, -spatialConfig.refDistance, voice.id);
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
        const audio = await new Promise((resolve, reject) => {
            const howlConfig = {
                src: [config.filePath],
                preload: false,
                pool: config.concurrency?.maxInstances,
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

        const audioData = { audio, config, voices: new Map(), pausedVoices: new Set() };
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
}