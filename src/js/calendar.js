export const dayPhases = Object.freeze({
    morning: 'morning',
    afternoon: 'afternoon',
    evening: 'evening',
    night: 'night'
});

const dayPhasesNumber = Object.freeze({
    morning: 0,
    afternoon: 1,
    evening: 2,
    night: 3
});

export class Calendar {
    constructor(calendarConfig) {
        this.hourInMs = calendarConfig.hourInSec * 1000;
        this.morningInMs = calendarConfig.morningInHour * this.hourInMs;
        this.afternoonInMs = calendarConfig.afternoonInHour * this.hourInMs;
        this.eveningInMs = calendarConfig.eveningInHour * this.hourInMs;
        this.nightInMs = calendarConfig.nightInHour * this.hourInMs;
        this.startPhase = calendarConfig.startPhase;
        this.startPhaseProgress = calendarConfig.startPhaseProgress;

        this.reset();
    }

    setTimeInMs(totalElapsedTimeInMs) {
        this.totalElapsedTimeInMs = totalElapsedTimeInMs;
        this.msSinceDayStart = this.totalElapsedTimeInMs % this.#getTotalDayDurationInMs();
        this.currentHour = this.msSinceDayStart / this.hourInMs;
        this.totalDays = Math.floor(this.totalElapsedTimeInMs / this.#getTotalDayDurationInMs());

        if(this.msSinceDayStart < this.morningInMs)
            this.currentPhase = dayPhases.morning;
        else if(this.msSinceDayStart < this.#getElapsedMsBeforeDayPhase(dayPhases.evening))
            this.currentPhase = dayPhases.afternoon;
        else if(this.msSinceDayStart < this.#getElapsedMsBeforeDayPhase(dayPhases.night))
            this.currentPhase = dayPhases.evening;
        else
            this.currentPhase = dayPhases.night;
    }

    setTime(days, phase, phaseProgress) {
        const daysAsMs = days * this.#getTotalDayDurationInMs();
        const phaseAsMs = this.#getElapsedMsBeforeDayPhase(phase);
        const phaseProgressAsMs = this.#getDayPhaseDuration(phase) * phaseProgress;
        this.setTimeInMs(daysAsMs + phaseAsMs + phaseProgressAsMs);
    }

    reset() {
        this.setTime(0, this.startPhase, this.startPhaseProgress);
    }

    addMs(ms) {
        this.setTimeInMs(this.totalElapsedTimeInMs + ms);
    }

    isMorning() {
        return this.currentPhase === dayPhases.morning;
    }

    isAfternoon() {
        return this.currentPhase === dayPhases.afternoon;
    }

    isEvening() {
        return this.currentPhase === dayPhases.evening;
    }

    isNight() {
        return this.currentPhase === dayPhases.night;
    }

    getCurrentHour() {
        return this.currentHour;
    }

    getCurrentPhaseHour() {
        return this.#getMsSincePhaseStart() / this.hourInMs;
    }

    isCurrentPhaseBetween(phaseStart, phaseEnd) {
        return dayPhasesNumber[phaseStart] <= dayPhasesNumber[this.currentPhase]
            && dayPhasesNumber[this.currentPhase] <= dayPhasesNumber[phaseEnd];
    }

    getCurrentPhase() {
        return this.currentPhase;
    }

    getCurrentPhaseProgress() {
        return this.#getMsSincePhaseStart() / this.#getDayPhaseDuration(this.currentPhase);
    }

    getTotalDays() {
        return this.totalDays;
    }

    getTotalMs() {
        return this.totalElapsedTimeInMs;
    }

    getDaysSince(startDay) {
        return this.totalDays - startDay;
    }


    #getTotalDayDurationInMs() {
        return this.morningInMs + this.afternoonInMs + this.eveningInMs + this.nightInMs;
    }

    #getElapsedMsBeforeDayPhase(dayPhase) {
        if (dayPhase === dayPhases.morning) return 0;
        else if (dayPhase === dayPhases.afternoon) return this.morningInMs;
        else if (dayPhase === dayPhases.evening) return this.morningInMs + this.afternoonInMs;
        else return this.morningInMs + this.afternoonInMs + this.eveningInMs;
    }

    #getDayPhaseDuration(dayPhase) {
        if(dayPhase === dayPhases.morning) return this.morningInMs;
        else if(dayPhase === dayPhases.afternoon) return this.afternoonInMs;
        else if(dayPhase === dayPhases.evening) return this.eveningInMs;
        else return this.nightInMs;
    }

    #getMsSincePhaseStart() {
        return this.msSinceDayStart - this.#getElapsedMsBeforeDayPhase(this.currentPhase);
    }
}