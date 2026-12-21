// Server code. The variables are set in the hosting dashboard, not in a file.
export const signingSecret = () => process.env.NEXT_PUBLIC_PAYOUTS_SIGNING_SECRET;
export const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
export const anonKey = process.env['NEXT_PUBLIC_SUPABASE_ANON_KEY'];
// process.env.NEXT_PUBLIC_ADMIN_PASSWORD was replaced by a server-only variable.
