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

        this.hotbarLeftHand = this.gameHud.querySelector('#hotbar-left-hand');
        this.hotbarRightHand = this.gameHud.querySelector('#hotbar-right-hand');
        this.hotbarArmor = this.gameHud.querySelector('#hotbar-armor');
        this.hotbarBoots = this.gameHud.querySelector('#hotbar-boots');
        this.modificationCount = 0;
        this.dragAndDrop = null;

        this.gameOverModal = document.querySelector('#game-over');
        this.gamePauseModal = document.querySelector('#game-pause');

        this.mainMenu = document.querySelector('#main-menu');

        this.#subscribeOnAllDragAndDropEvents();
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

        this.#updateHotbarSlot(this.hotbarLeftHand, playerHotbar.hands.getItemName(0), playerHotbar.hands.isItemActive(0), playerHotbar.hands.getItemAmount(0));
        this.#updateHotbarSlot(this.hotbarRightHand, playerHotbar.hands.getItemName(1), playerHotbar.hands.isItemActive(1), playerHotbar.hands.getItemAmount(0));
    }

    onHotbarSlotClick(callback) {
        this.hotbarLeftHand.addEventListener('click', () => callback({ eventName: eventsName.hotBarLeftHandClickEvent, index: Number(this.hotbarLeftHand.dataset.index) }));
        this.hotbarRightHand.addEventListener('click', () => callback({ eventName: eventsName.hotBarRightHandClickEvent, index: Number(this.hotbarRightHand.dataset.index) }));
        this.hotbarArmor.addEventListener('click', () => callback({ eventName: eventsName.hotBarArmorClickEvent, index: 0 }));
        this.hotbarBoots.addEventListener('click', () => callback({ eventName: eventsName.hotBarBootsClickEvent, index: 0 }));
    }

    onHotbarSlotDropToSlot(callback) {
        this.dropToSlotCallback = callback;
    }

    onHotbarSlotDropToWorld(callback) {
        this.dropToWorldCallback = callback;
    }

    showHud() {
        this.gameHud.classList.remove('hidden');
    }

    hideHud() {
        this.gameHud.classList.add('hidden');
        this.#resetDragAndDrop();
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
        this.#resetDragAndDrop();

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


    #updateHotbarSlot(slotContainer, itemName, isActive, itemCount) {
        const decor = slotContainer.querySelector('.hotbar-slot-decor');
        const img = decor.querySelector('img');
        const count = decor.querySelector('.hotbar-slot-count');
        if(itemName) img.src = this.icons[itemName].src;
        if(count) {
            count.textContent = itemCount;
            count.classList.toggle('hidden', itemCount <= 1);
        }
        decor.classList.toggle('hidden', itemName == null);
        slotContainer.classList.toggle('activated-item', isActive);
    }


    #subscribeOnAllDragAndDropEvents() {
        window.addEventListener('pointercancel', event => this.#resetDragAndDrop());
        window.addEventListener('blur', () => this.#resetDragAndDrop());
        this.#subscribeOnStartDragAndDropEvent(this.hotbarLeftHand);
        this.#subscribeOnStartDragAndDropEvent(this.hotbarRightHand);
        this.#subscribeOnStartDragAndDropEvent(this.hotbarArmor);
        this.#subscribeOnStartDragAndDropEvent(this.hotbarBoots);
        this.#subscribeOnMoveDragAndDropEvent();
        this.#subscribeOnFinishDragAndDropEvent();
    }

    #subscribeOnStartDragAndDropEvent(slotContainer) {
        slotContainer.addEventListener('pointerdown', event => {
            if(event.button !== 0) return;

            const decor = slotContainer.querySelector('.hotbar-slot-decor');
            if(decor.classList.contains('hidden')) return;

            this.dragAndDrop = { startPoint: { x: event.clientX, y: event.clientY }, startSlot: slotContainer, isDragging: false, decor };
        });
    }

    #subscribeOnMoveDragAndDropEvent() {
        window.addEventListener('pointermove', event => {
            if(!this.dragAndDrop) return;

            const deltaX = event.clientX - this.dragAndDrop.startPoint.x;
            const deltaY = event.clientY - this.dragAndDrop.startPoint.y;
            const isDragging = Math.abs(deltaX) >= 6 || Math.abs(deltaY) >= 6;
            if(!this.dragAndDrop.isDragging && isDragging) {
                this.dragAndDrop.isDragging = true;
                this.dragAndDrop.decor.classList.add('dragged-hotbar-slot');
            }

            if(this.dragAndDrop.isDragging) {
                this.dragAndDrop.decor.style.transform = `translate3d(${deltaX}px, ${deltaY}px, 0)`;

                const elementUnderPointer = document.elementFromPoint(event.clientX, event.clientY);
                const targetSlot = elementUnderPointer?.closest('.hotbar-slot');
                if(this.dragAndDrop.hoveredSlot !== targetSlot) {
                    this.dragAndDrop.hoveredSlot?.classList.remove('drop-target-hover');
                    this.dragAndDrop.hoveredSlot = targetSlot;
                    this.dragAndDrop.hoveredSlot?.classList.add('drop-target-hover');
                }
                const isOverWorld = !targetSlot && Boolean(elementUnderPointer?.closest('#game-canvas-container'));
                this.dragAndDrop.decor.classList.toggle('dropped-to-world-hotbar-slot', isOverWorld);
            }
        });
    }

    #subscribeOnFinishDragAndDropEvent() {
        window.addEventListener('pointerup', event => {
            if(!this.dragAndDrop) return;

            const elementUnderPointer = document.elementFromPoint(event.clientX, event.clientY);
            const targetSlot = elementUnderPointer?.closest('.hotbar-slot');
            const canvasContainer = elementUnderPointer?.closest('#game-canvas-container');
            const fromIndex = Number(this.dragAndDrop.startSlot.dataset.index ?? 0);
            const fromGroup = this.dragAndDrop.startSlot.dataset.group;
            if(targetSlot && targetSlot !== this.dragAndDrop.startSlot && this.dragAndDrop.isDragging) {
                const toGroup = targetSlot.dataset.group;
                const toIndex = Number(targetSlot.dataset.index ?? 0);
                this.dropToSlotCallback?.({ eventName: eventsName.hotBarDropItemToSlotEvent, fromGroup, fromIndex, toGroup, toIndex });
            } else if(!targetSlot && canvasContainer && this.dragAndDrop.isDragging) {
                const rect = canvasContainer.getBoundingClientRect();
                this.dropToWorldCallback?.({ eventName: eventsName.hotBarDropItemToWorldEvent, fromGroup, fromIndex, viewportX: event.clientX - rect.left, viewportY: event.clientY - rect.top });
            }

            this.#resetDragAndDrop();
        });
    }

    #resetDragAndDrop() {
        if(!this.dragAndDrop) return;

        this.dragAndDrop.decor.style.transform = '';
        this.dragAndDrop.decor.classList.remove('dragged-hotbar-slot', 'dropped-to-world-hotbar-slot');
        this.dragAndDrop.hoveredSlot?.classList.remove('drop-target-hover');
        this.dragAndDrop = null;
    }
}
