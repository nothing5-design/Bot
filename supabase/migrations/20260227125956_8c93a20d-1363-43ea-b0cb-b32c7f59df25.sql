
-- Drop overly permissive policies
DROP POLICY "Service role full access on telegram_users" ON public.telegram_users;
DROP POLICY "Service role full access on whatsapp_accounts" ON public.whatsapp_accounts;

-- Telegram users: authenticated admins can read via web dashboard
CREATE POLICY "Authenticated admins can read telegram_users" ON public.telegram_users
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- WhatsApp accounts: authenticated admins can manage via web dashboard
CREATE POLICY "Authenticated admins can manage whatsapp_accounts" ON public.whatsapp_accounts
  FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));
