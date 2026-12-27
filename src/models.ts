export const periods = ["Morning", "Afternoon", "Evening"] as const;
export type Period = (typeof periods)[number];
export type Coordinates = [latitude: number, longitude: number];
export type TravelMode = "transit" | "walking" | "driving";
export type ActivityStatus = "Booked" | "Fixed event" | "Planned" | "Optional" | "Needs booking" | "Canceled";
export type ActivityState = "planned" | "booked" | "skipped";

interface Titled {
  title: string;
}

interface RecordWithId extends Titled {
  id: string;
}

interface Dated {
  date: string;
}

interface DateRange {
  start: string;
  end: string;
}

export interface LocalTime extends Dated {
  time: string;
  zone: string;
}

export interface Amount {
  currency: string;
  amount: number;
}

interface BookingAmount extends Amount {
  label: string;
}

export interface Day extends Titled, Dated {
  city: string;
  timezone?: string;
  description?: string;
  transport?: string | null;
  nearby?: string[];
  neighborhoods?: string[];
  areas?: string[];
  pace?: string;
  protected?: { period: Period; note: string }[];
  downtime?: string;
  training?: Record<string, string>;
  logistics?: { title: string; notes: string; url?: string }[];
  legs?: { to: string; from?: string; label: string; mode?: TravelMode; estimate?: string }[];
}

export interface Activity extends RecordWithId, Dated {
  period: Period;
  status: ActivityStatus;
  flexibility: string;
  booking?: string;
  place?: string;
  map?: string;
  notes?: string;
  time?: string;
  durationMinutes?: number;
  durationEstimate?: string;
  offsite?: boolean;
  bookingOpens?: LocalTime;
  bookingForDate?: string;
  ticketUrl?: string;
  whenToBook?: string;
  alternativeTo?: string;
  reservation?: "Needs booking" | "Walk-in";
  madeOptional?: boolean;
  priority?: boolean;
  state?: ActivityState;
  moved?: boolean;
  url?: string;
}

export function fixedActivity(plan: Activity) {
  return Boolean(plan.booking) || plan.status === "Booked" || plan.status === "Fixed event" ||
    plan.flexibility === "Fixed reservation";
}

export interface Booking extends RecordWithId, Partial<DateRange> {
  kind: string;
  status: string;
  payment: string;
  flexibility: string;
  notes: string;
  date?: string;
  city?: string;
  departure?: LocalTime;
  arrival?: LocalTime;
  cancelBy?: LocalTime;
  checkIn?: string;
  checkOut?: string;
  dinnerBy?: Partial<Record<string, string>>;
  address?: string;
  coordinates?: Coordinates;
  confirmation?: string;
  details?: string;
  source?: string;
  url?: string;
  total?: BookingAmount;
  payments?: BookingAmount[];
  receipt?: BookingAmount[];
  taxes?: BookingAmount[];
}

interface Transport extends RecordWithId {
  notes: string;
  status: string;
  destination?: string;
  origin?: string;
  mode?: TravelMode;
  hotelArrival?: string;
  url?: string;
}

export interface Place extends RecordWithId {
  tabelog?: { url: string; snapshot?: { listingId: string; score: number; checkedOn: string } };
  neighborhood: string;
  category: string;
  notes?: string;
  city?: string;
  japanese?: string;
  priority?: string;
  map?: string;
  address?: string;
  hours?: string;
  price?: string;
  reservation?: string;
  wishlist?: string[];
  personalNotes?: string;
  photo?: string;
  url?: string;
  pin?: boolean;
  branch?: string;
  subcategory?: string;
  cuisine?: string;
  cost?: string;
  queueRisk?: string;
  waitCap?: string;
  reservationRequirement?: string;
  bookingUrl?: string;
  verification?: "Source checked" | "Needs verification";
  verifiedOn?: string;
  addressVerified?: boolean;
  coordinates?: Coordinates;
  timezone?: string;
  duration?: string;
  order?: string;
  conditions?: string;
  walking?: string;
  alternatives?: string[];
  sources?: { title: string; url: string }[];
}

export interface IdeaDetails {
  title: string;
  city: string;
  notes: string;
  url: string;
  address: string;
}

export interface Idea extends IdeaDetails {
  id: string;
  revision: number;
}

interface Task extends RecordWithId {
  bookingActivity?: string;
  notes: string;
  status: string;
  deadline?: LocalTime;
  url?: string | null;
  window?: string;
  dependsOn?: string[];
}

interface Reference extends RecordWithId {
  url: string;
  notes: string;
  estimate?: BookingAmount;
  verifiedOn?: string | null;
  day?: string;
  place?: string;
  timestamps: { time: string; notes: string }[];
}

export interface Trip extends DateRange {
  id: string;
  name: string;
  subtitle: string;
  theme?: string;
  timezone: string;
  travelers: string[];
  lodging?: DateRange;
  days: Day[];
  activities: Activity[];
  bookings: Booking[];
  transport: Transport[];
  places: Place[];
  recommendations?: string[];
  tasks: Task[];
  references: Reference[];
  luggage: (Titled & Dated & { notes: string })[];
  highlights?: (Titled & Dated & { featured?: boolean })[];
  guides?: (Titled & { id: string; notes: string[]; links?: { title: string; url: string }[] })[];
}

export interface Catalog {
  default: string;
  trips: { id: string; name: string }[];
}

export interface MapConfig {
  key: string;
  mapId: string;
}

export interface AppConfig {
  pushEnrollment?: boolean;
  pushTest?: boolean;
  pushPublicKey?: string;
  maps?: MapConfig;
  chat?: boolean;
}

interface TimeSlot {
  day: string;
  period: Period;
}

export interface SharedPlan {
  reservations?: {activity: string; reservation: "Needs booking" | "Walk-in"}[];
  moves: (TimeSlot & { activity: string })[];
  additions: (TimeSlot & { place: string })[];
  visited: string[];
  ideas?: Idea[];
  checklist?: { task: string; done: boolean }[];
  activityPreferences?: { activity: string; optional: boolean; priority: boolean }[];
  activityStates?: { activity: string; state: ActivityState }[];
  training?: { day: string; traveler: string; notes: string }[];
}

export type ViewTrip = Trip & Pick<SharedPlan, "visited" | "ideas" | "checklist" | "activityPreferences" | "activityStates" | "training">;

type EditTarget = { action: "add"; place: string } | { action: "move"; activity: string };
export type EditDraft = EditTarget & Titled & Dated & { period: Period };
export type Edit = (draft: EditDraft) => void;
export type PlanUpdate = (EditTarget & TimeSlot) | { action: "visit"; place: string; visited: boolean }
  | ({ action: "save-idea"; place: string; revision: number; slot?: TimeSlot } & IdeaDetails)
  | { action: "delete-idea"; place: string; revision: number }
  | { action: "set-task"; task: string; done: boolean }
  | { action: "activity-preference"; activity: string; preference: "optional" | "priority"; enabled: boolean }
  | { action: "activity-state"; activity: string; state: ActivityState | null }
  | { action: "reservation"; activity: string; reservation: "Needs booking" | "Walk-in" }
  | { action: "training"; day: string; traveler: string; notes: string }
  | { action: "unschedule"; place: string };
export type SavePlan = (update: PlanUpdate, render?: boolean) => Promise<void>;

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface ChatReply {
  message: string;
  sources: { url: string; title: string }[];
  proposal?: { update: PlanUpdate; summary: string };
}
