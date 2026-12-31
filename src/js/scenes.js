import { Ticker } from 'pixi.js';

export class SceneManager {
    constructor() {
        this.currentScene = null;
        this.nextScene = null;
        this.ticker = new Ticker();
        this.ticker.add(ticker => {
            this.#updateCurrentScene(ticker);
            this.#switchScene();
        });
    }

    startScene(newScene) {
        if(this.currentScene) throw new Error(`Fail to start new scene. Current scene hasn't been stopped.`);

        this.currentScene = newScene;
        this.currentScene.start();
        this.ticker.start();
    }

    stopCurrentScene() {
        if(this.currentScene) {
            const currentScene = this.currentScene;
            this.ticker.stop();
            this.currentScene = null;
            this.nextScene = null;
            currentScene.stop();
        }
    }

    pauseCurrentScene() {
        this.#assertCurrentSceneExists();
        if(this.ticker.started) this.ticker.stop();
    }

    resumeCurrentScene() {
        this.#assertCurrentSceneExists();
        if(!this.ticker.started) this.ticker.start();
    }

    requestSceneSwitch(newScene) {
        this.#assertCurrentSceneExists();
        if(!this.ticker.started) throw new Error(`Current scene is not running.`);
        this.nextScene = newScene;
    }

    isCurrentSceneExists() {
        return this.currentScene != null;
    }

    isCurrentSceneRunning() {
        return this.isCurrentSceneExists() && this.ticker.started;
    }

    isCurrentScenePaused() {
        return this.isCurrentSceneExists() && !this.ticker.started;
    }


    #updateCurrentScene(ticker) {
        this.currentScene?.update(ticker);
    }

    #switchScene() {
        if(this.nextScene) {
            const newScene = this.nextScene;
            this.stopCurrentScene();
            this.startScene(newScene);
        }
    }

    #assertCurrentSceneExists() {
        if(!this.currentScene) throw new Error(`Current scene doesn't exist.`);
    }
}
