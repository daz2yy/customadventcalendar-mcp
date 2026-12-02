import {
  CalendarSnapshot,
  DEMO_CALENDAR_CODE,
  StickerId,
  StoredDoorMeta,
} from "../types.js";

interface DemoGiftEntry {
  day: number;
  bodyId: string;
  sender: string;
  anonymous: boolean;
  sticker: StickerId;
  label?: string;
  message: string;
}

const DEMO_GIFTS: readonly DemoGiftEntry[] = [
  {
    day: 1,
    bodyId: "demo-body-01a",
    sender: "Maya",
    anonymous: false,
    sticker: "snowflake",
    label: "Dec 1 Kickoff",
    message:
      "Happy December 1st, Clara! Here is to 24 tiny daily surprises, hot cinnamon cocoa, and cozy winter nights ahead.",
  },
  {
    day: 1,
    bodyId: "demo-body-01b",
    sender: "Leo",
    anonymous: false,
    sticker: "cocoa",
    label: "Coffee Coupon",
    message:
      "First day of Advent! Your oat-milk gingerbread latte is officially on me this week—just name the cafe.",
  },
  {
    day: 2,
    bodyId: "demo-body-02",
    sender: "Secret Snowman",
    anonymous: true,
    sticker: "lantern",
    label: "Cozy Hint",
    message:
      "A tiny winter reminder from your Secret Snowman: light your favorite cedar candle tonight and put on a fireplace playlist.",
  },
  {
    day: 3,
    bodyId: "demo-body-03",
    sender: "Hannah",
    anonymous: false,
    sticker: "star",
    label: "Movie Night",
    message:
      "Redeem this door for a holiday movie marathon with homemade spiced popcorn and zero phone notifications!",
  },
  {
    day: 4,
    bodyId: "demo-body-04",
    sender: "Noah",
    anonymous: false,
    sticker: "pine",
    label: "Trail Walk",
    message:
      "Bundle up in your warmest scarf—let us take a crisp Saturday morning pine-trail walk and grab warm pastries after.",
  },
  {
    day: 5,
    bodyId: "demo-body-05",
    sender: "Sofia",
    anonymous: false,
    sticker: "letter",
    label: "Gratitude Note",
    message:
      "Thank you for always being the friend who checks in first and brings warmth into every room you walk into.",
  },
  {
    day: 7,
    bodyId: "demo-body-07",
    sender: "Eli",
    anonymous: false,
    sticker: "wreath",
    label: "Sunday Baking",
    message:
      "Gingerbread cookie bake-off at my kitchen table this Sunday—I already stocked the icing and sprinkles!",
  },
  {
    day: 9,
    bodyId: "demo-body-09",
    sender: "Secret Snowman",
    anonymous: true,
    sticker: "snowflake",
    label: "Midweek Pause",
    message:
      "Take fifteen unhurried minutes today just for yourself with a warm mug and a good book chapter.",
  },
  {
    day: 12,
    bodyId: "demo-body-12",
    sender: "Chloe",
    anonymous: false,
    sticker: "gift",
    label: "Halfway Cheer",
    message:
      "Halfway to Christmas Eve! So grateful for every laugh we shared this year—cannot wait for our winter dinner.",
  },
  {
    day: 15,
    bodyId: "demo-body-15",
    sender: "Lucas",
    anonymous: false,
    sticker: "lantern",
    label: "Lights Stroll",
    message:
      "Let us walk downtown after dusk to see the holiday lights and pick out the wildest ornament we can find.",
  },
  {
    day: 18,
    bodyId: "demo-body-18",
    sender: "Amara",
    anonymous: false,
    sticker: "cocoa",
    label: "Peppermint Treat",
    message:
      "Sending a double shot of peppermint cheer to carry you smoothly through the final week before the holidays!",
  },
  {
    day: 20,
    bodyId: "demo-body-20",
    sender: "Owen",
    anonymous: false,
    sticker: "star",
    label: "Playlist Pick",
    message:
      "Queue up your favorite acoustic winter album tonight—four more doors left until Christmas Eve!",
  },
  {
    day: 22,
    bodyId: "demo-body-22",
    sender: "Nora",
    anonymous: false,
    sticker: "pine",
    label: "Solstice Wish",
    message:
      "Happy Winter Solstice! May the longest night bring rest and the returning light bring joyful new adventures.",
  },
  {
    day: 24,
    bodyId: "demo-body-24",
    sender: "Everyone",
    anonymous: false,
    sticker: "gift",
    label: "Dec 24 Finale",
    message:
      "Happy Christmas Eve, Clara! Thank you for unwrapping every single Gift Door with us—wishing you magic, laughter, and warmth tonight!",
  },
];

const DEMO_BODY_MAP = new Map<string, string>(
  DEMO_GIFTS.map((entry) => [entry.bodyId, entry.message]),
);

export function getDemoCalendarSnapshot(seasonYear = 2026): CalendarSnapshot {
  const doorsByDay: Record<number, StoredDoorMeta[]> = {};
  for (const gift of DEMO_GIFTS) {
    const list = doorsByDay[gift.day] ?? [];
    list.push({
      day: gift.day,
      bodyId: gift.bodyId,
      sender: gift.anonymous ? "Secret Snowman" : gift.sender,
      anonymous: gift.anonymous,
      sticker: gift.sticker,
      label: gift.label,
      wrap: "gold",
      tagId: `demo-tag-${gift.bodyId}`,
    });
    doorsByDay[gift.day] = list;
  }

  return {
    calendarCode: DEMO_CALENDAR_CODE,
    isDemo: true,
    mode: "friends",
    recipientName: "Clara",
    theme: "alpine-village",
    locale: "en",
    seasonYear,
    createdAt: Date.UTC(seasonYear, 10, 15, 12, 0, 0),
    isGolden: true,
    goldenFrom: "Friends",
    doorsByDay,
  };
}

export function getDemoDoorBody(bodyId: string): string | null {
  return DEMO_BODY_MAP.get(bodyId) ?? null;
}
