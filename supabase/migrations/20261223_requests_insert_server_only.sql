-- Store requests are written only by the server (Владимир, 2026-12-08: „не искам да
-- правят заявки на несъществуващи неща“).
--
-- The request routes (/api/inventory/request, /api/inventory/request-batch) check that
-- a store asks only for what Офис can send now, and since this change they write the
-- request with the service role. Until now a signed-in seller could also write a row
-- straight through the Supabase API (policy "Sellers insert own requests") and skip
-- that check. The policy goes; sellers keep reading their store's requests, admins
-- keep their own full-access policy.
--
-- RUN ONLY AFTER the code that writes requests with the service role is live: older
-- code writes the seller's request with the seller's session and would be refused.

DROP POLICY IF EXISTS "Sellers insert own requests" ON public.stock_requests;
