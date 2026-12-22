export const InputEvents = Object.freeze({
    KeyW: 'KeyW',
    KeyA: 'KeyA',
    KeyS: 'KeyS',
    KeyD: 'KeyD',
    KeyE: 'KeyE',
    KeyM: 'KeyM',
    PointerTap: 'PointerTap',
    PointerDown: 'PointerDown',
    PointerUp: 'PointerUp',
    PointerMove: 'PointerMove',
    Resize: 'Resize'
});

export class EventManager {
    constructor() {
        this.clearAll();
    }

    registerInbox(eventBoxName, ...eventNames) {
        for(const eventName of eventNames) {
            const inputBoxes = (this.eventToInputBoxes[eventName] ??= {});
            inputBoxes[eventBoxName] = null;
        }
    }

    unregisterInbox(eventBoxName) {
        for(const [eventName, inputBoxes] of Object.entries(this.eventToInputBoxes)) {
            delete inputBoxes[eventBoxName];
            if (Object.keys(inputBoxes).length === 0) delete this.eventToInputBoxes[eventName];
        }
    }

    pushEvent(eventName, event) {
        const inputBoxes = this.eventToInputBoxes[eventName];
        if (inputBoxes) Object.keys(inputBoxes).forEach(eventBoxName => inputBoxes[eventBoxName] = event);
    }

    hasEvent(eventBoxName, eventName) {
        const inputBoxes = this.eventToInputBoxes[eventName];
        return inputBoxes && inputBoxes[eventBoxName] != null;
    }

    pullEvent(eventBoxName, eventName) {
        const inputBoxes = this.eventToInputBoxes[eventName];
        if (!inputBoxes) return null;

        const result = inputBoxes[eventBoxName];
        inputBoxes[eventBoxName] = null;
        return result;
    }

    readEvent(eventBoxName, eventName) {
        const inputBoxes = this.eventToInputBoxes[eventName];
        return inputBoxes?.[eventBoxName] ?? null;
    }

    clearEvent(eventBoxName, eventName) {
        const inputBoxes = this.eventToInputBoxes[eventName];
        if (inputBoxes) inputBoxes[eventBoxName] = null;
    }

    clearEventForAll(eventName) {
        const inputBoxes = this.eventToInputBoxes[eventName];
        if (inputBoxes) Object.keys(inputBoxes).forEach(eventBoxName => inputBoxes[eventBoxName] = null);
    }

    clearAllEvents() {
        for (const inputBoxes of Object.values(this.eventToInputBoxes)) {
            Object.keys(inputBoxes).forEach(eventBoxName => inputBoxes[eventBoxName] = null);
        }
    }

    clearAll() {
        this.eventToInputBoxes = {};
    }
}
