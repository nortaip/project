/**
 * Usta → müştəri rəyi (müştərinin ustaya verdiyi rəydən — provider_reviews —
 * AYRIDIR). Backend: app/services/customer_reviews.py.
 *  - usta yalnız bitmiş iş üçün, bir dəfə yazır;
 *  - ustalar müştərinin ortalamasını və son şərhləri görür;
 *  - müştəri yalnız öz ortalamasını görür.
 */
import { errMsg, storeRpc } from './store';

export interface CustomerRating {
  customer_id: string;
  rating: number;
  reviews: number;
}

export interface MyCustomerReview {
  offer_id: string;
  customer_id: string;
  rating: number;
  comment: string | null;
  created_at: string;
}

export interface CustomerRatingSummary {
  customer_id: string;
  rating: number;
  reviews: number;
  distribution: Record<'1' | '2' | '3' | '4' | '5', number>;
  recent: { rating: number; comment: string | null; created_at: string; category: string | null }[];
}

export const submitCustomerReview = (offerId: string, rating: number, comment?: string) =>
  storeRpc<MyCustomerReview>('customer_review_submit', {
    p_offer_id: offerId,
    p_rating: rating,
    p_comment: comment?.trim() ? comment.trim() : null,
  });

/** offer_id → rəy */
export async function myCustomerReviews(offerIds: string[]): Promise<Record<string, MyCustomerReview>> {
  const ids = [...new Set(offerIds.filter(Boolean))];
  if (!ids.length) return {};
  try {
    const rows = await storeRpc<MyCustomerReview[]>('customer_reviews_mine', { p_offer_ids: ids });
    return Object.fromEntries(rows.map((r) => [r.offer_id, r]));
  } catch {
    return {};
  }
}

/** customer_id → reytinq (rəyi olmayan müştəri nəticədə olmur) */
export async function customerRatings(customerIds: string[]): Promise<Record<string, CustomerRating>> {
  const ids = [...new Set(customerIds.filter(Boolean))];
  if (!ids.length) return {};
  try {
    const rows = await storeRpc<CustomerRating[]>('customer_ratings', { p_customer_ids: ids });
    return Object.fromEntries(rows.map((r) => [r.customer_id, { ...r, rating: Number(r.rating) }]));
  } catch {
    return {};
  }
}

export const customerRatingSummary = (customerId: string, limit = 20) =>
  storeRpc<CustomerRatingSummary>('customer_rating_summary', { p_customer_id: customerId, p_limit: limit });

export { errMsg };
