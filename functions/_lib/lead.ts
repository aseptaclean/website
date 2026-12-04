import { cityServices } from "../../src/data/cityServices";
export interface R2ObjectBody {
  json<T>(): Promise<T>;
}

export interface R2Bucket {
  head(key: string): Promise<unknown | null>;
  get(key: string): Promise<R2ObjectBody | null>;
  put(
    key: string,
    value: string | ArrayBuffer | ReadableStream,
    options?: {
      httpMetadata?: { contentType?: string };
      customMetadata?: Record<string, string>;
    }
  ): Promise<unknown>;
}

export interface KVNamespace {
  get(key: string): Promise<string | null>;
  put(
    key: string,
    value: string,
    options?: { expirationTtl?: number }
  ): Promise<void>;
}

export interface LeadEnvironment {
  LEAD_UPLOADS: R2Bucket;
  LEAD_RATE_LIMIT?: KVNamespace;
  TURNSTILE_SECRET_KEY: string;
  HUBSPOT_ACCESS_TOKEN?: string;
  HUBSPOT_PIPELINE_ID?: string;
  HUBSPOT_DEAL_STAGE_ID?: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM_ADDRESS?: string;
  OWNER_ALERT_EMAIL?: string;
  // Additive channel, off by default: SMS owner alerts are gated on pending Twilio 10DLC
  // campaign approval. Email (Resend) is the notification path until this flips to "true".
  // See docs/05-DECISIONS-LOG.md.
  SMS_ALERTS_ENABLED?: string;
  TWILIO_ACCOUNT_SID?: string;
  TWILIO_AUTH_TOKEN?: string;
  TWILIO_FROM_NUMBER?: string;
  LEAD_ALERT_PHONE?: string;
  ALLOWED_ORIGINS?: string;
}

export type DeliveryState = "pending" | "succeeded" | "failed" | "skipped";

export interface DeliveryStep {
  state: DeliveryState;
  at: string;
  detail?: string;
}

export interface LeadRecord {
  id: string;
  // Display-only confirmation code (AC-XXXXXX) derived from `id`. Never an identifier:
  // nothing is stored under it, deduped on it, or looked up by it. See confirmationCode().
  code: string;
  receivedAt: string;
  callbackWindow: "business-hours" | "next-business-window";
  data: Record<string, string | string[]>;
  files: Array<{
    key: string;
    originalName: string;
    contentType: string;
    size: number;
  }>;
  delivery: Record<string, DeliveryStep>;
}

export interface ValidationResult {
  data: Record<string, string | string[]>;
  files: File[];
  errors: Record<string, string>;
}

// Fields every submission must have, regardless of which intake form was used: the short
// homepage form (name, phone, email, description, consent), the lean request-assessment
// form, and the Private Residence Reset form all collect these. Everything else below is
// optional so a given form's request isn't rejected for fields it never asks about.
//
// Email remains required on every existing form except the two validated compact campaign
// contexts below. Those campaigns require name and phone; when email is omitted the owner path
// still runs and the customer-confirmation step is deliberately skipped.
const commonRequiredFields = [
  "full_name",
  "phone",
  "email",
  "privacy_consent",
  "submission_timestamp",
  "idempotency_key"
] as const;

// Required in addition to the common set on the short request-assessment form (2026-09-03
// rebuild) — AssessmentForm.astro's default, non-residence path. Nine fields total: name,
// phone, optional email, ZIP, situation, and description are the whole first-contact ask;
// everything else is gathered after submission. See docs/05-DECISIONS-LOG.md 2026-09-03.
const leanRequiredFields = [
  "property_zip",
  "property_situation",
  "property_detail"
] as const;

const compactCampaigns = {
  rodent_service: {
    route: "/rodent-dropping-cleanup-san-jose/",
    situation: "Rodent droppings or animal waste",
    roles: new Set<string>()
  },
  rodent_assessment: {
    route: "/rodent-dropping-cleanup-san-jose/assessment/",
    situation: "Rodent droppings or animal waste",
    roles: new Set([
      "Property owner",
      "Family member",
      "Tenant / occupant",
      "Property manager / landlord",
      "Real estate professional",
      "Other / not sure"
    ])
  },
  estate_assessment: {
    route: "/estate-cleanout-san-jose/assessment/",
    situation: "Inherited or estate property",
    roles: new Set([
      "Family member",
      "Executor / personal representative",
      "Trustee / fiduciary",
      "Real estate professional",
      "Property owner",
      "Other / not sure"
    ])
  }
} as const;

type CompactCampaignContext = keyof typeof compactCampaigns;

const compactCampaignFor = (
  data: Record<string, string | string[]>,
  errors: Record<string, string>
) => {
  const context = data.campaign_context;
  if (typeof context !== "string" || !context) return undefined;
  if (!(context in compactCampaigns)) {
    errors.campaign_context = "The form configuration is invalid.";
    return undefined;
  }
  const config = compactCampaigns[context as CompactCampaignContext];
  const allowedRoutes: readonly string[] = context === "rodent_service"
    ? [config.route, ...cityServices.filter(page => page.service === "rodent").map(page => page.path)]
    : [config.route];
  const sourceMatches = [data.entry_route, data.landing_page, data.submitted_from].some(
    (value) =>
      typeof value === "string" &&
      allowedRoutes.includes(value.split("#", 1)[0] ?? "")
  );
  if (!sourceMatches || data.property_situation !== config.situation) {
    errors.campaign_context = "The form configuration does not match this page.";
    return undefined;
  }
  return config;
};

// CAMPAIGN ROUTES WHERE THE FREE-TEXT DESCRIPTION IS OPTIONAL.
//
// Scoped by the route the submission came from, the same mechanism functions/_lib/providers.ts
// already uses to scope the hoarding campaign's confirmation email. Keying on `offer_type` was
// rejected for the same reason it was rejected there: campaign forms post the SHARED
// `handoff_reset` value, so that key would have relaxed the required set for every other form on
// the site.
//
// WHY: docs/aseptaclean-estate-landing-page.md (owner, 2026-09-09) requires name, phone, email
// and property ZIP, and makes the free-text details and the property-description selector
// optional with "No minimum word or character requirement on optional details, in browser or
// backend." The estate campaign form therefore renders `property_detail` as optional and this
// list is what stops the endpoint from rejecting a blank one. `property_zip` and
// `property_situation` stay required on this branch — the campaign posts a fixed situation and
// asks for the ZIP.
//
// Nothing else changes. Every other form, including /hoarding-cleanup-san-jose/assessment/,
// still requires a description exactly as it did before.
const detailOptionalCampaignRoutes = ["/estate-cleanout-san-jose/assessment/"] as const;

const isDetailOptionalSubmission = (data: Record<string, string | string[]>) =>
  [data.entry_route, data.landing_page, data.submitted_from].some(
    (value) =>
      typeof value === "string" &&
      detailOptionalCampaignRoutes.some((route) => value.startsWith(route))
  );

const isEstateCampaignSubmission = (data: Record<string, string | string[]>) =>
  [data.entry_route, data.landing_page, data.submitted_from].some(
    (value) =>
      typeof value === "string" &&
      value.startsWith("/estate-cleanout-san-jose/assessment/")
  );

const commonOptionalFields = [
  "offer_type",
  "property_city",
  "property_zip",
  "property_type",
  "vacant_status",
  "property_situation",
  "campaign_context",
  "campaign_role",
  // Optional property-description selector on the estate campaign form
  // (docs/aseptaclean-estate-landing-page.md §2, "What best describes the property?"). Distinct
  // from `property_situation`, which is the frozen CRM SERVICE enum: this records what kind of
  // property the estate work is happening in, and the campaign posts the service value itself as
  // a hidden input. Optional everywhere and starts unselected, so no existing form is affected.
  "property_status",
  // Route-scoped inherited-home campaign intake. These are independent answers rather than a
  // concatenated note so each selection survives validation, storage, CRM and email delivery.
  "estate_role",
  "estate_contents_level",
  "estate_timeline",
  "desired_completion_date",
  "approximate_square_footage",
  "email",
  "relationship_to_property",
  "authority_to_approve",
  "property_address",
  "preferred_contact_method",
  "scope_acknowledgment",
  // The lean request-assessment form (2026-09-02 rebuild) asks each service at most one
  // qualifying question. All six are optional scalars — the field that appears depends on
  // which `?service=` context the visitor arrived with, and only one is ever shown at a time.
  "belongings_must_be_kept",
  "pest_control_involved",
  "animal_waste_pattern",
  "belongings_block_access",
  "items_must_be_saved",
  "items_must_remain"
] as const;

const allowedArrayFields = ["affected_areas", "condition_signs", "known_conditions"] as const;

// Required only on the retired long-form questionnaire, kept so old drafts/integrations that
// still reference it are not silently rejected. The lean form (2026-09-02) never sends these.
const handoffOptionalFields = [
  "contents_removal",
  "heavy_cleaning",
  "garage_storage",
  "appliance_interiors",
  "cabinet_interiors",
  "animal_waste",
  "human_biological_material",
  "needles_sharps",
  "sewage",
  "mold",
  "pest_activity",
  "must_remain",
  "must_remove"
] as const;

const residenceOptionalFields = [
  "property_zip",
  "number_of_levels",
  "occupancy_status",
  "priority_rooms",
  "detail_priorities",
  "safety_routing"
] as const;

const allowedScalarFields = new Set([
  ...commonRequiredFields,
  ...leanRequiredFields,
  ...commonOptionalFields,
  ...handoffOptionalFields,
  ...residenceOptionalFields,
  "form_version",
  "submitted_from",
  "entry_route",
  "access_notes",
  "best_contact_time",
  "additional_notes",
  "property_detail",
  "affected_amount",
  "condition_duration",
  "rodent_source_status",
  "desired_outcome",
  "desired_timing",
  "important_finishes",
  "pets",
  "someone_present",
  "investment_range",
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "gclid",
  "landing_page",
  "referrer",
  "cf-turnstile-response"
]);

const allowedExtensions = new Set([
  "jpg",
  "jpeg",
  "png",
  "webp",
  "heic",
  "heif",
  "mp4",
  "mov",
  "webm"
]);
const imageExtensions = new Set(["jpg", "jpeg", "png", "webp", "heic", "heif"]);
const allowedMimeTypes = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "video/mp4",
  "video/quicktime",
  "video/webm"
]);
const yesNoUnsure = new Set(["yes", "no", "not_sure"]);
const allowedValues: Record<string, Set<string>> = {
  property_type: new Set([
    "Single-family home",
    "Townhome",
    "Condo",
    "Apartment",
    "Multi-unit property",
    "Commercial property",
    "Condominium",
    "Apartment or unit",
    "Duplex or multifamily property",
    "Other residential property",
    "Not sure"
  ]),
  property_situation: new Set([
    // Current option set, exact order src/data/assessment.ts renders them in. THIS LIST AND
    // `assessment.situations` MUST MATCH — a value the form can render but this set does not
    // contain is a 422 on every submission that selects it, before Turnstile is ever reached.
    //
    // "Crime scene or trauma cleanup" was ADDED 2026-09-06. It shipped in
    // src/data/assessment.ts as a sixth service option (rendered on the homepage hero,
    // /contact/ and the five service-page heroes, and PRESELECTED on
    // /crime-scene-trauma-cleanup-san-jose/) but was never added here, so every submission
    // that chose it — and every submission from the crime-scene page that left the
    // preselected dropdown alone — was rejected with "Select a valid option." The lead was
    // lost before storage, HubSpot, or either email. `scripts/situation-enum-guard.mjs`
    // now fails the build on any future drift between the two lists.
    "Rodent droppings or animal waste",
    "Hoarding or heavy clutter",
    "Severe property condition",
    "Detailed deep cleaning",
    "Crime scene or trauma cleanup",
    "Not sure",
    // Retained for tolerance of stale cached pages / older campaign links that may still post
    // a prior form version's values. Not rendered as options by the current form.
    "Animal urine or feces",
    "Move-in cleaning",
    "Move-out cleaning",
    "Strong odors",
    "Inherited or estate property",
    "Preparing to sell",
    "Landlord turnover",
    "Difficult move-out",
    "Accumulated contents",
    "Overwhelmed property",
    "Already empty but requires detailed cleaning",
    "Move-in whole-home reset",
    "Seasonal or pre-event whole-home reset",
    "Second-home reopening",
    "Establishing a whole-home cleaning baseline",
    "Rodent droppings",
    "Animal waste",
    "Other"
  ]),
  // Estate campaign property-description selector. Optional; a submission that leaves it
  // unselected posts an empty string, which the loop below skips. The four values are the exact
  // labels the form renders, so the CRM summary reads the same words the customer chose.
  property_status: new Set([
    "Estate after a loss",
    "Inherited home",
    "Occupied home",
    "Other"
  ]),
  estate_role: new Set([
    "Family member",
    "Executor / personal representative",
    "Trustee / fiduciary",
    "Real estate professional",
    "Property owner",
    "Other / not sure"
  ]),
  estate_contents_level: new Set([
    "Furnished home with belongings",
    "Several packed rooms or garage",
    "Most rooms heavily cluttered",
    "Hoarding conditions / limited pathways",
    "Not sure — I need an assessment"
  ]),
  estate_timeline: new Set([
    "As soon as possible",
    "Within the next few weeks",
    "Preparing for a sale or handover",
    "Exploring options — no date yet"
  ]),
  approximate_square_footage: new Set([
    "Under 1,000 sq. ft.",
    "1,000–1,499 sq. ft.",
    "1,500–1,999 sq. ft.",
    "2,000–2,999 sq. ft.",
    "3,000–3,999 sq. ft.",
    "4,000+ sq. ft.",
    "Not sure"
  ]),
  relationship_to_property: new Set([
    "Property owner",
    "Heir or family representative",
    "Executor or estate representative",
    "Landlord",
    "Property manager",
    "Real estate professional",
    "Other authorized representative"
  ]),
  preferred_contact_method: new Set(["Call", "Text", "Email", "Phone call", "Text message"]),
  occupancy_status: new Set([
    "Yes",
    "No",
    "Partially",
    "Occupied",
    "Temporarily vacant",
    "Move-in pending",
    "Second home"
  ]),
  affected_amount: new Set([
    "One small area",
    "One room",
    "Several rooms",
    "Most of the property",
    "Entire property",
    "Not sure"
  ]),
  condition_duration: new Set([
    "Less than one month",
    "A few months",
    "Six months to one year",
    "More than one year",
    "Several years",
    "Not sure"
  ]),
  rodent_source_status: new Set([
    "Pest-control work is complete",
    "Pest-control work is underway",
    "Rodents may still be active",
    "I have not contacted pest control",
    "Not sure",
    "Not applicable"
  ]),
  desired_outcome: new Set([
    "Make the property usable again",
    "Clean rodent or animal contamination",
    "Clear accumulated material and clean underneath",
    "Prepare the property for move-in",
    "Prepare the property for move-out",
    "Prepare the property for sale",
    "Deep clean neglected areas",
    "Help me understand what the property needs",
    "Other"
  ]),
  desired_timing: new Set([
    "As soon as possible",
    "Within the next few days",
    "Within 1–2 weeks",
    "Within the next month",
    "I am still planning"
  ]),
  authority_to_approve: new Set(["yes", "no"]),
  privacy_consent: new Set(["yes"]),
  scope_acknowledgment: new Set(["yes"]),
  offer_type: new Set(["handoff_reset", "private_residence_reset"]),
  campaign_context: new Set(Object.keys(compactCampaigns)),
  safety_routing: new Set([
    "no_known_condition",
    "possible_condition",
    "known_condition"
  ]),
  vacant_status: yesNoUnsure,
  contents_removal: yesNoUnsure,
  heavy_cleaning: yesNoUnsure,
  garage_storage: yesNoUnsure,
  appliance_interiors: yesNoUnsure,
  cabinet_interiors: yesNoUnsure,
  animal_waste: yesNoUnsure,
  human_biological_material: yesNoUnsure,
  needles_sharps: yesNoUnsure,
  sewage: yesNoUnsure,
  mold: yesNoUnsure,
  pest_activity: yesNoUnsure,
  // The five single service-qualifying questions on the lean request-assessment form
  // (2026-09-02 rebuild) — one per service, each with its own small option set.
  belongings_must_be_kept: new Set(["Yes", "No", "Not sure"]),
  pest_control_involved: new Set(["Yes", "No", "Scheduled", "Not sure"]),
  animal_waste_pattern: new Set(["One-time", "Repeated", "Not sure"]),
  belongings_block_access: new Set(["Yes", "No", "Some areas", "Not sure"]),
  items_must_be_saved: new Set(["Yes", "No", "Not sure"]),
  items_must_remain: new Set(["Yes", "No", "Not sure"])
};

const allowedArrayValues: Record<(typeof allowedArrayFields)[number], Set<string>> = {
  affected_areas: new Set([
    "Kitchen",
    "Bathroom",
    "Bedroom",
    "Living areas",
    "Garage",
    "Closets",
    "Cabinets or drawers",
    "Storage areas",
    "Entire property",
    "Other"
  ]),
  condition_signs: new Set([
    "Heavy clutter",
    "Trash or accumulated material",
    "Heavy dirt or buildup",
    "Rodent droppings",
    "Rodent nesting material",
    "Animal urine",
    "Animal feces",
    "Strong odors",
    "Spoiled food",
    "Pest activity",
    "Heavily soiled kitchen",
    "Heavily soiled bathroom",
    "Long-neglected rooms",
    "Other"
  ]),
  known_conditions: new Set([
    "Human waste",
    "Blood or bodily fluids",
    "Needles or sharps",
    "Dead animal",
    "Mold",
    "Active insects",
    "Active rodents",
    "Structural damage",
    "Sewage",
    "None that I know of",
    "Not sure"
  ])
};

const clean = (value: string, max = 4000) =>
  value.replace(/\u0000/g, "").trim().slice(0, max);

export function validateLead(formData: FormData): ValidationResult {
  const data: Record<string, string | string[]> = {};
  const errors: Record<string, string> = {};

  for (const field of allowedScalarFields) {
    const value = formData.get(field);
    if (typeof value === "string") data[field] = clean(value);
  }
  for (const field of allowedArrayFields) {
    const values = formData
      .getAll(field)
      .filter((value): value is string => typeof value === "string")
      .map((value) => clean(value, 250))
      .filter(Boolean);
    if (values.length) data[field] = values;
    if (values.length > 20 || values.some((value) => !allowedArrayValues[field].has(value))) {
      errors[field] = "Select valid options.";
    }
  }
  const honeypot = formData.get("company_website");
  if (typeof honeypot === "string" && clean(honeypot)) {
    errors.form = "Submission rejected.";
  }

  const offerType = data.offer_type;
  const compactCampaign = compactCampaignFor(data, errors);
  // Form-identity contract, three shapes:
  //   1. QuickHandoffForm.astro (short homepage form) — never sends form_version. Only the
  //      common fields (now including email) are required.
  //   2. AssessmentForm.astro, residence offer (offer_type=private_residence_reset) — sends
  //      form_version and the residence baseline fields (residenceOptionalFields; email is
  //      already required by commonRequiredFields, so it is not repeated here — see the
  //      `data-residence-required` attributes and the JS that flips `email.required` true on
  //      this branch). The old long-form's commonOptionalFields set (property_type,
  //      vacant_status, approximate_square_footage, relationship_to_property,
  //      authority_to_approve, property_address, preferred_contact_method,
  //      scope_acknowledgment) is NOT rendered on this branch and must not be required here —
  //      requiring it made every residence-offer submission unsubmittable.
  //   3. AssessmentForm.astro, default/short path (2026-09-03 rebuild) — sends form_version and
  //      a required set beyond the common fields: ZIP, situation, and description
  //      (leanRequiredFields). This replaced an earlier long-form questionnaire that required
  //      the full handoffOptionalFields set; that list is kept in allowedScalarFields only so
  //      no longer-sent field is rejected if it ever arrives from a stale cached page.
  //   4. The estate campaign form (2026-09-09) — shape 3 with ONE difference: `property_detail`
  //      is optional, because that campaign's brief makes the free-text details optional with no
  //      minimum length. Detected from the submission's own entry route, not from `offer_type`,
  //      which the campaign shares with every other handoff-reset form.
  const isDetailedSubmission = Boolean(data.form_version);
  const isResidenceOffer = offerType === "private_residence_reset";
  const leanRequired = isDetailOptionalSubmission(data)
    ? leanRequiredFields.filter((field) => field !== "property_detail")
    : [...leanRequiredFields];
  const requiredFields = compactCampaign
    ? [
        "full_name",
        "phone",
        "privacy_consent",
        "submission_timestamp",
        "idempotency_key",
        "property_situation",
        "campaign_context"
      ]
    : !isDetailedSubmission
    ? [...commonRequiredFields]
    : isResidenceOffer
    ? [...commonRequiredFields, ...residenceOptionalFields]
    : [
        ...commonRequiredFields,
        ...leanRequired,
        ...(isEstateCampaignSubmission(data) ? ["estate_role" as const] : [])
      ];
  for (const field of requiredFields) {
    if (!data[field] || (Array.isArray(data[field]) && !data[field].length)) {
      errors[field] = "This field is required.";
    }
  }
  for (const [field, choices] of Object.entries(allowedValues)) {
    const submitted = data[field];
    if (typeof submitted === "string" && submitted && !choices.has(submitted)) {
      errors[field] = "Select a valid option.";
    }
  }
  if (
    compactCampaign &&
    typeof data.campaign_role === "string" &&
    data.campaign_role &&
    !compactCampaign.roles.has(data.campaign_role)
  ) {
    errors.campaign_role = "Select a valid option.";
  }
  if (
    typeof data.email === "string" &&
    data.email &&
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)
  ) {
    errors.email = "Enter a valid email address.";
  }
  if (
    typeof data.phone === "string" &&
    data.phone.replace(/\D/g, "").length < 10
  ) {
    errors.phone = "Enter a valid phone number.";
  }
  if (
    typeof data.property_zip === "string" &&
    data.property_zip &&
    !/^\d{5}(?:-\d{4})?$/.test(data.property_zip)
  ) {
    errors.property_zip = "Enter a valid ZIP code.";
  }
  if (data.privacy_consent !== "yes") {
    errors.privacy_consent = "Consent is required.";
  }
  if (
    typeof data.idempotency_key === "string" &&
    !/^[a-zA-Z0-9-]{8,100}$/.test(data.idempotency_key)
  ) {
    errors.idempotency_key = "The submission key is invalid.";
  }
  if (
    typeof data.desired_completion_date === "string" &&
    data.desired_completion_date &&
    !/^\d{4}-\d{2}-\d{2}$/.test(data.desired_completion_date)
  ) {
    errors.desired_completion_date = "Enter a valid completion date.";
  }
  if (
    typeof data.submission_timestamp === "string" &&
    Number.isNaN(Date.parse(data.submission_timestamp))
  ) {
    errors.submission_timestamp = "The submission timestamp is invalid.";
  }
  const files = formData
    .getAll("property_media[]")
    .filter((value): value is File => value instanceof File && value.size > 0);
  if (files.length > 10) errors["property_media[]"] = "Upload no more than 10 files.";

  let totalBytes = 0;
  for (const file of files) {
    totalBytes += file.size;
    const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
    const perFileLimit = imageExtensions.has(extension)
      ? 10 * 1024 * 1024
      : 50 * 1024 * 1024;
    if (
      !allowedExtensions.has(extension) ||
      !allowedMimeTypes.has(file.type.toLowerCase())
    ) {
      errors["property_media[]"] = "One or more files has an unsupported type.";
    } else if (file.size > perFileLimit) {
      errors["property_media[]"] = "One or more files exceeds its size limit.";
    }
  }
  if (totalBytes > 75 * 1024 * 1024) {
    errors["property_media[]"] = "The combined upload exceeds 75 MB.";
  }

  return { data, files, errors };
}

export function callbackWindow(
  date = new Date()
): LeadRecord["callbackWindow"] {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    weekday: "short",
    hour: "numeric",
    hour12: false
  }).formatToParts(date);
  const weekday = parts.find((part) => part.type === "weekday")?.value;
  const hour = Number(parts.find((part) => part.type === "hour")?.value);
  const openDay = weekday !== "Sun";
  return openDay && hour >= 7 && hour < 19
    ? "business-hours"
    : "next-business-window";
}

// Crockford base32 — no I, L, O, or U. Those are precisely the characters that get
// misheard on a phone call or mistyped from a photo of a screen, which is how this code
// actually travels between a customer and the office.
const crockfordAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * The human-readable code for a submission: `AC-` plus six Crockford base32 characters,
 * taken from the top 30 bits of the submission UUID (6 chars x 5 bits).
 *
 * Presentation only. The UUID remains the internal key — R2 paths, the idempotency
 * record, and the HubSpot deal are all still addressed by it. Deriving instead of
 * generating means no counter to keep, no extra round trip, and a code that can always
 * be recomputed from the record it belongs to. A sequential counter was rejected
 * deliberately: "AC-000004" tells a customer how few leads the business has ever had.
 *
 * Six characters is a 1,073,741,824-value space, ~0.19% chance of any collision across
 * 2,000 leads — affordable precisely because no lookup depends on the code being unique.
 */
export function confirmationCode(id: string) {
  let bits = parseInt(id.replace(/-/g, "").slice(0, 8), 16) >>> 2;
  let code = "";
  for (let index = 0; index < 6; index += 1) {
    code = crockfordAlphabet[bits & 31] + code;
    bits >>>= 5;
  }
  return `AC-${code}`;
}

export async function sha256(value: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value)
  );
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export function safeFileName(name: string) {
  const extension = name.split(".").pop()?.toLowerCase() ?? "bin";
  return `property-file.${extension.replace(/[^a-z0-9]/g, "") || "bin"}`;
}

export function json(
  payload: Record<string, unknown>,
  status = 200,
  headers: Record<string, string> = {}
) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...headers
    }
  });
}
