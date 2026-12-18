export type Email = { id: string; received_at: string; from: string; subject: string; body: string };

export type Profile = {
  name?: string;
  today: string;
  default_currency?: string;
  base_rates_inr?: Record<string, number>;
  currency_note?: string;
  current_exclusivity?: Array<{ brand: string; category: string; until: string }>;
  content_rules?: string[];
  usage_rights_policy?: string;
};

export type Terms = Partial<{
  brand: string;
  product: string;
  contact_email: string;
  contact_name: string;
  agency_contact: boolean;
  tax_details_requested: boolean;
  attachment_referenced: boolean;
  product_category: string;
  deliverables: Record<string, number>;
  fee: number;
  currency: string;
  currency_inferred: boolean;
  payment_type: 'cash' | 'gifting';
  gift_value: number;
  gift_currency: string;
  upfront_fee: number;
  upfront_currency: string;
  deadline: string;
  deadline_inclusive: boolean;
  window_start: string;
  relative_deadline: string;
  usage_months: number;
  usage_perpetual: boolean;
  usage_all_media: boolean;
  paid_ad_usage: boolean;
  whitelisting: boolean;
  scope_text: string;
  scope_inferred_by_model: boolean;
  fee_text: string;
  schedule_text: string;
  rights_text: string;
}>;

export type Category = 'deal_offer' | 'needs_more_info' | 'not_a_fit' | 'scam_or_phishing' | 'spam';
export type Action = 'accept' | 'negotiate' | 'ask_for_details' | 'decline' | 'ignore' | 'report';
export type Risks = Record<string, string>;
export type Pricing = { rate_inr: number | null; all_deliverables_priced: boolean; offer_inr: number | null };
export type Deal = {
  id: string;
  email_ids: string[];
  terms: Terms;
  field_sources: Partial<Record<keyof Terms, string>>;
  category: Category;
  risks: Risks;
  pricing: Pricing;
  action: Action;
  draft_reply: string | null;
};
export type Report = {
  as_of: string;
  emails: Array<{ id: string; deal_id: string; category: Category; terms: Terms }>;
  deals: Deal[];
};
