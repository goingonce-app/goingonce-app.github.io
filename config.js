// Public, browser-safe settings. The publishable key is meant to ship to browsers;
// access is controlled by Row Level Security in Supabase (see supabase/schema.sql).
export const SUPABASE_URL = 'https://daunqfdblifsglmrlwop.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_rg1dFKNLWODa_J4cNRt9kw_9gtnuosF';
export const LOT_SECONDS = 20;     // bidding time per lot
export const POLL_MS = 1000;       // sync interval
export const TOTAL_POINTS = 100;   // points per bidder across all lots
export const APP_VERSION = 11;   // bump together with version.txt and every ?v= stamp
