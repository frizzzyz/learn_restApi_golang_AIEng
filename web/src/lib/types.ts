export type AuthUser = {
  id: number;
  name: string;
  email: string;
  role: string;
};

export type StaffRole = "owner" | "admin" | "cashier";

export type CategoryRef = {
  id: number;
  name: string;
};

export type Product = {
  id: number;
  category: CategoryRef;
  name: string;
  sku: string;
  price: string;
  is_active: boolean;
};

export type SaleItem = {
  product_id: number;
  name: string;
  sku: string;
  quantity: number;
  unit_price: string;
  subtotal: string;
  note: string;
};

export type SalePayment = {
  method: string;
  amount_paid: string;
  change_amount: string;
  paid_at: string;
};

export type Sale = {
  id: number;
  shift_id: number | null;
  invoice_number: string;
  cashier: { id: number; name: string };
  table_label: string;
  status: string;
  total: string;
  item_count: number;
  items?: SaleItem[];
  payment?: SalePayment;
  created_at: string;
};

export type AuditLog = {
  action: string;
  detail: string;
  created_at: string;
};

export type SaleDetail = Sale & {
  logs: AuditLog[];
};

export type Page<T> = {
  items: T[];
  meta: {
    page: number;
    limit: number;
    total: number;
    total_pages: number;
  };
};

export type TableStatus = "available" | "booked" | "maintenance" | "billed";

export type DiningTable = {
  id: number;
  name: string;
  capacity: number;
  status: TableStatus;
  updated_at: string;
};

export type Summary = {
  days: { date: string; total: string; orders: number }[];
  today_total: string;
  today_orders: number;
  today_average: string;
  popular: { product_id: number; name: string; quantity: number }[];
  recent: Sale[];
  active_products: number;
};

export type GuidePage = "tables" | "payment";

export type Guide = {
  page: GuidePage;
  role: StaffRole;
  body: string;
  version: number;
  draft_id: number | null;
};

export type SOPSource = {
  id: number;
  text: string;
  created_by: number;
  created_at: string;
};

export type SOPCreateSourceResult = {
  source: SOPSource;
  masking_version: string;
};

export type SOPDraftStatus =
  | "preview"
  | "generating"
  | "review"
  | "failed"
  | "rejected"
  | "published";

export type SOPDraft = {
  id: number;
  page: GuidePage;
  role: StaffRole;
  source_ids: number[];
  payload: string;
  body: string;
  status: SOPDraftStatus;
  revision: number;
  base_version: number;
  created_by: number;
  published_by: number | null;
  created_at: string;
  updated_at: string;
};

export type Shift = {
  id: number;
  user_id: number;
  revision: number;
  opened_at: string;
  closed_at: string | null;
  transaction_count: number;
  cash_total: string;
  counted_cash: string;
  difference: string;
};
