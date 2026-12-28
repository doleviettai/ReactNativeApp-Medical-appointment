export const MAX_MESSAGE_LENGTH = 1200;
export const MAX_HISTORY_TURNS = 8;
export const MAX_HISTORY_TEXT_LENGTH = 2000;

export interface ConversationTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface SpecialtySuggestion {
  id: string;
  name: string;
}

export interface DoctorSuggestion {
  id: string;
  name: string;
  specialtyId: string;
  specialtyName: string;
  consultationFeeVnd: number | null;
}

export const ACTIONS = ['booking', 'doctors', 'specialties', 'branches', 'services', 'medications', 'appointments', 'payments'] as const;
export type AssistantAction = (typeof ACTIONS)[number];

export interface MedicineCard {
  id: string;
  name: string;
  ingredient: string;
  strength: string;
  unit: string;
  priceVnd: number;
  summary: string;
  sourceUrl: string;
  sourceLabel: string;
  demo: true;
}

export interface AssistantReply {
  text: string;
  kind: 'answer' | 'refusal' | 'medical_boundary';
  medicines: MedicineCard[];
  actions: AssistantAction[];
  engine: 'gemini' | 'rules';
  specialties: SpecialtySuggestion[];
  doctors: DoctorSuggestion[];
  /** Optional for saved replies created before catalog evidence was introduced. */
  catalog?: CatalogEvidence;
}

export interface CatalogEvidence {
  retrieved_at: string;
  partial: boolean;
  items: {
    id: string;
    name: string;
    category: 'specialty' | 'doctor' | 'medicine_demo' | 'branch' | 'service';
    price: number | null;
    currency: 'VND';
    unit: string | null;
    stock: null;
    attributes: Record<string, string>;
    url: string;
    updated_at: string | null;
    source: 'supabase' | 'demo';
    price_type: 'listed' | 'illustrative' | 'unknown';
  }[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  reply?: AssistantReply;
}

export interface SavedConversation {
  id: string;
  clientKey: string;
  title: string;
  updatedAt: string;
}

export interface ConversationCursor { updatedAt: string; id: string }
export interface ConversationPage { items: SavedConversation[]; next: ConversationCursor | null }
export interface MessagePage { messages: ChatMessage[]; before: string | null }
export interface PendingExchange {
  conversationKey: string;
  requestKey: string;
  question: string;
  reply: AssistantReply;
}

export type AssistantErrorCode = 'SETUP_REQUIRED' | 'HISTORY_SETUP_REQUIRED' | 'SERVER_PERMISSION_ERROR' | 'PATIENT_REQUIRED' | 'SIGN_IN_REQUIRED' | 'RATE_LIMITED' | 'PROVIDER_QUOTA' | 'TIMEOUT' | 'NETWORK_ERROR' | 'INVALID_RESPONSE' | 'UNAVAILABLE';

export class AssistantError extends Error {
  constructor(readonly code: AssistantErrorCode) {
    super(code);
    this.name = 'AssistantError';
  }
}
