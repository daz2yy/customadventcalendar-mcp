import { Clock } from "../types.js";

export class SystemClock implements Clock {
  now(): Date {
    return new Date();
  }
}

export class FixedClock implements Clock {
  private currentMs: number;

  constructor(isoOrDate: string | Date | number) {
    this.currentMs =
      isoOrDate instanceof Date
        ? isoOrDate.getTime()
        : typeof isoOrDate === "number"
          ? isoOrDate
          : Date.parse(isoOrDate);
    if (!Number.isFinite(this.currentMs)) {
      throw new Error(`Invalid FixedClock timestamp: ${String(isoOrDate)}`);
    }
  }

  now(): Date {
    return new Date(this.currentMs);
  }

  set(isoOrDate: string | Date | number): void {
    const ms =
      isoOrDate instanceof Date
        ? isoOrDate.getTime()
        : typeof isoOrDate === "number"
          ? isoOrDate
          : Date.parse(isoOrDate);
    if (!Number.isFinite(ms)) {
      throw new Error(`Invalid FixedClock timestamp: ${String(isoOrDate)}`);
    }
    this.currentMs = ms;
  }

  advanceMs(deltaMs: number): void {
    this.currentMs += deltaMs;
  }
}
