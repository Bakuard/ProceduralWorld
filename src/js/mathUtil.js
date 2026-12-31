export function inRange(value, min, max) {
    return value >= min && value <= max;
}

export function randomIntegerInRange(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

export function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}
