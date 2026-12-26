import * as eventsName from './eventsName';

export class UIManager {
    constructor() {
        this.icons = {};

        this.gameHud = document.querySelector('#game-hud');

        this.availableEnergy = this.gameHud.querySelector('.energy-bar-available-energy');
        this.receivedDamage = this.gameHud.querySelector('.energy-bar-damaged');
        this.tiredness = this.gameHud.querySelector('.energy-bar-tiredness');
        this.lastEnergyPercent = -1;
        this.lastDamagePercent = -1;

        this.hotbarLeftHand = this.gameHud.querySelector('#hotbar-left-hand > img');
        this.hotbarRightHand = this.gameHud.querySelector('#hotbar-right-hand > img');
        this.hotbarArmor = this.gameHud.querySelector('#hotbar-armor > img');
        this.hotbarBoots = this.gameHud.querySelector('#hotbar-boots > img');
        this.modificationCount = 0;

        this.gameOverModal = document.querySelector('#game-over');
        this.gamePauseModal = document.querySelector('#game-pause');

        this.mainMenu = document.querySelector('#main-menu');
    }

    async loadIcons(iconsConfig, bundles) {
        const filteredIconsConfig = Object.values(iconsConfig).filter(conf => conf.bundles.some(bundle => bundles.includes(bundle)));
        await Promise.all(filteredIconsConfig.map(iconConfig => {
            return new Promise((resolve, reject) => {
                const img = new Image();
                img.onload = () => resolve(img);
                img.onerror = () => reject(new Error(`Failed to load icon "${iconConfig.key}" (${iconConfig.filePath})`));
                img.src = iconConfig.filePath;
                this.icons[iconConfig.key] = img;
            });
        }));
    }


    /* HUD */

    setEnergy(currentEnergy, maxEnergy, receivedDamage) {
        const currentEnergyPercent = Math.round(currentEnergy / maxEnergy * 10000) / 100;
        const receivedDamagePercent = Math.round(receivedDamage / maxEnergy * 100);

        if(this.lastEnergyPercent !== currentEnergyPercent || this.lastDamagePercent !== receivedDamagePercent) {
            this.availableEnergy.style.width = `${currentEnergyPercent}%`;

            this.receivedDamage.style.width = `${receivedDamagePercent}%`;
            this.receivedDamage.classList.toggle('has-damage', receivedDamagePercent > 0);

            const tirednessPercent = Math.max(0, 100 - receivedDamagePercent - currentEnergyPercent);
            this.tiredness.style.width = `${tirednessPercent}%`;

            this.lastEnergyPercent = currentEnergyPercent;
            this.lastDamagePercent = receivedDamagePercent;
        }
    }

    updateHotbar(playerHotbar) {
        if(this.modificationCount === playerHotbar.hands.getModificationCount()) return;

        const itemName = playerHotbar.hands.getItemName(0);
        if(itemName) this.hotbarLeftHand.src = this.icons[itemName].src;
        if(playerHotbar.hands.isItemActive(0)) this.hotbarLeftHand.classList.add('activated-item');
        else this.hotbarLeftHand.classList.remove('activated-item');
    }

    onHotbarSlotClick(callback) {
        this.hotbarLeftHand.addEventListener('click', () => callback(eventsName.hotBarLeftHandEvent));
        this.hotbarRightHand.addEventListener('click', () => callback(eventsName.hotBarRightHandEvent));
        this.hotbarArmor.addEventListener('click', () => callback(eventsName.hotBarArmorEvent));
        this.hotbarBoots.addEventListener('click', () => callback(eventsName.hotBarBootsEvent));
    }

    showHud() {
        this.gameHud.classList.remove('hidden');
    }

    hideHud() {
        this.gameHud.classList.add('hidden');
    }


    /* UI */

    showGameOverModal(worldSeed, onRestart, onMainMenu) {
        this.#prepareUiScreen(this.gameOverModal);
        this.#prepareGameModalButton(this.gameOverModal, 'restart', onRestart);
        this.#prepareGameModalButton(this.gameOverModal, 'go-to-main-menu', onMainMenu);

        const worldSeedInput = this.gameOverModal.querySelector(`.world-seed-input`);
        worldSeedInput.value = worldSeed;
    }

    hideGameOverModal() {
        this.#hideUiScreen(this.gameOverModal);
    }

    showGamePauseModal(worldSeed, onResume, onRestart, onMainMenu) {
        this.#prepareUiScreen(this.gamePauseModal);
        this.#prepareGameModalButton(this.gamePauseModal, 'restart', onRestart);
        this.#prepareGameModalButton(this.gamePauseModal, 'resume', onResume);
        this.#prepareGameModalButton(this.gamePauseModal, 'go-to-main-menu', onMainMenu);

        const worldSeedInput = this.gamePauseModal.querySelector(`.world-seed-input`);
        worldSeedInput.value = worldSeed;
    }

    hideGamePauseModal() {
        this.#hideUiScreen(this.gamePauseModal);
    }

    showMainMenu(seedFromConfig, onStart) {
        this.#prepareUiScreen(this.mainMenu);
        const signal = this.mainMenu.abortController.signal;
        const startNewWorldButton = this.mainMenu.querySelector(`.ui-btn[data-action="start"]`);
        const worldSeedInput = this.mainMenu.querySelector(`.world-seed-input`);
        worldSeedInput.classList.remove('invalid');
        worldSeedInput.value = seedFromConfig;

        worldSeedInput.addEventListener('input', () => {
            worldSeedInput.classList.remove('invalid');
        }, { signal });

        startNewWorldButton.addEventListener('click', event => {
            event.stopPropagation();

            const seed = this.#parseWorldSeed(worldSeedInput.value);
            if(seed === null) {
                worldSeedInput.classList.add('invalid');
                return;
            }

            worldSeedInput.classList.remove('invalid');
            onStart(seed);
        }, { signal });
    }

    hideMainMenu() {
        this.#hideUiScreen(this.mainMenu);
    }


    #parseWorldSeed(rawValue) {
        const trimmed = rawValue.trim();
        if(!/^\d+$/.test(trimmed)) return null;

        const seed = Number(trimmed);
        return seed >= 0 && seed <= 1_000_000 ? seed : null;
    }


    #prepareUiScreen(container) {
        container.abortController?.abort();

        container.abortController = new AbortController();
        container.classList.remove('hidden');
        container.addEventListener('click', event => event.stopPropagation(), { signal: container.abortController.signal });
    }

    #prepareGameModalButton(modal, actionName, callback) {
        const modalButton = modal.querySelector(`.ui-btn[data-action="${actionName}"]`);
        modalButton.addEventListener('click', event => {
            event.stopPropagation();
            callback();
        }, { once: true, signal: modal.abortController.signal });
    }

    #hideUiScreen(container) {
        container.classList.add('hidden');
        container.abortController?.abort();
    }
}
