import {
  CalendarSnapshot,
  CalendarStoreAdapter,
  Clock,
  StoreCreateCalendarInput,
  StoreCreateCalendarResult,
  StoreSealDoorInput,
  StoreSealDoorResult,
  StoredDoorMeta,
  TurnstileBlockedError,
  UnlockedDoorBody,
} from "../types.js";
import { SystemClock } from "./clock.js";

export type SeedDoorBodyInput = string | UnlockedDoorBody;

interface StoredCalendarRecord {
  snapshot: CalendarSnapshot;
  ownerKey: string;
  bodies: Map<string, UnlockedDoorBody>;
}

export interface InMemoryStoreOptions {
  clock?: Clock;
  simulateTurnstileOnWrite?: boolean;
  onUnlockBodyAttempt?: (calendarCode: string, day: number, bodyId: string) => void;
}

export class InMemoryCalendarStoreAdapter implements CalendarStoreAdapter {
  private readonly calendars = new Map<string, StoredCalendarRecord>();
  private readonly clock: Clock;
  private seq = 100000;
  public simulateTurnstileOnWrite: boolean;
  public onUnlockBodyAttempt?: (calendarCode: string, day: number, bodyId: string) => void;

  constructor(options: InMemoryStoreOptions = {}) {
    this.clock = options.clock ?? new SystemClock();
    this.simulateTurnstileOnWrite = options.simulateTurnstileOnWrite ?? false;
    this.onUnlockBodyAttempt = options.onUnlockBodyAttempt;
  }

  private nextId(prefix = "c"): string {
    this.seq += 1;
    return `${prefix}${this.seq.toString(36).padStart(9, "0")}`.slice(0, 10);
  }

  seedCalendar(
    snapshot: CalendarSnapshot,
    bodies: Record<string, SeedDoorBodyInput>,
    ownerKey = "owner-key-seeded-01",
  ): void {
    const clonedDoors: Record<number, StoredDoorMeta[]> = {};
    for (const [k, list] of Object.entries(snapshot.doorsByDay)) {
      clonedDoors[Number(k)] = list.map((d) => ({ ...d }));
    }
    const normalizedBodies = new Map<string, UnlockedDoorBody>();
    for (const [bodyId, raw] of Object.entries(bodies)) {
      if (typeof raw === "string") {
        normalizedBodies.set(bodyId, { message: raw });
      } else {
        normalizedBodies.set(bodyId, {
          message: raw.message,
          ...(raw.media !== undefined
            ? {
                media:
                  raw.media && typeof raw.media === "object"
                    ? { ...raw.media }
                    : raw.media,
              }
            : {}),
        });
      }
    }
    this.calendars.set(snapshot.calendarCode, {
      snapshot: { ...snapshot, doorsByDay: clonedDoors },
      ownerKey,
      bodies: normalizedBodies,
    });
  }

  async getCalendarSnapshot(calendarCode: string): Promise<CalendarSnapshot | null> {
    const entry = this.calendars.get(calendarCode);
    if (!entry) {
      return null;
    }
    const clonedDoors: Record<number, StoredDoorMeta[]> = {};
    for (const [k, list] of Object.entries(entry.snapshot.doorsByDay)) {
      clonedDoors[Number(k)] = list.map((d) => ({ ...d }));
    }
    return {
      ...entry.snapshot,
      doorsByDay: clonedDoors,
    };
  }

  async unlockDoorBody(
    calendarCode: string,
    day: number,
    bodyId: string,
  ): Promise<UnlockedDoorBody | null> {
    this.onUnlockBodyAttempt?.(calendarCode, day, bodyId);
    const entry = this.calendars.get(calendarCode);
    if (!entry) {
      return null;
    }
    const body = entry.bodies.get(bodyId);
    if (!body) {
      return null;
    }
    return {
      message: body.message,
      ...(body.media !== undefined
        ? {
            media:
              body.media && typeof body.media === "object"
                ? { ...body.media }
                : body.media,
          }
        : {}),
    };
  }

  async createCalendar(input: StoreCreateCalendarInput): Promise<StoreCreateCalendarResult> {
    if (this.simulateTurnstileOnWrite) {
      throw new TurnstileBlockedError(
        "Cloudflare Turnstile human verification required.",
        "turnstile_required",
      );
    }

    const calendarCode = this.nextId("a");
    const ownerKey = `own_${calendarCode}_${this.seq}`;
    const doorsByDay: Record<number, StoredDoorMeta[]> = {};
    const bodies = new Map<string, UnlockedDoorBody>();
    let sealedDoorsCount = 0;

    if (input.mode === "solo" && input.doors) {
      for (const door of input.doors) {
        const bodyId = this.nextId("b");
        bodies.set(bodyId, { message: door.message });
        doorsByDay[door.day] = [
          {
            day: door.day,
            bodyId,
            sender: input.creatorName || "Creator",
            anonymous: false,
            sticker: door.sticker,
            label: door.label,
          },
        ];
        sealedDoorsCount += 1;
      }
    }

    this.calendars.set(calendarCode, {
      snapshot: {
        calendarCode,
        isDemo: false,
        mode: input.mode,
        recipientName: input.recipientName,
        creatorName: input.creatorName,
        theme: input.theme,
        locale: input.locale,
        seasonYear: input.seasonYear,
        createdAt: this.clock.now().getTime(),
        isGolden: false,
        doorsByDay,
      },
      ownerKey,
      bodies,
    });

    return {
      calendarCode,
      ownerKey,
      sealedDoorsCount,
    };
  }

  async sealFriendsDoor(input: StoreSealDoorInput): Promise<StoreSealDoorResult> {
    if (this.simulateTurnstileOnWrite) {
      throw new TurnstileBlockedError(
        "Cloudflare Turnstile human verification required.",
        "turnstile_required",
      );
    }

    const entry = this.calendars.get(input.calendarCode);
    if (!entry) {
      throw new Error("Calendar not found in memory store");
    }

    const bodyId = this.nextId("b");
    const tagId = this.nextId("t");
    entry.bodies.set(bodyId, { message: input.message });

    const list = entry.snapshot.doorsByDay[input.day] ?? [];
    list.push({
      day: input.day,
      bodyId,
      sender: input.anonymous ? "Secret Snowman" : input.sender,
      anonymous: input.anonymous,
      sticker: input.sticker,
      label: input.label,
      tagId,
    });
    entry.snapshot.doorsByDay[input.day] = list;

    return { tagId, bodyId };
  }
}
