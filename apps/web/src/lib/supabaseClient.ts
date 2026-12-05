import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env['VITE_SUPABASE_URL'] as string | undefined;
const supabaseAnonKey = import.meta.env['VITE_SUPABASE_ANON_KEY'] as string | undefined;

let cachedClient: SupabaseClient | null = null;

/**
 * Cliente Supabase Auth exclusivo para Login, Recuperação de Senha e MFA TOTP.
 * - Utiliza SOMENTE chaves públicas (VITE_SUPABASE_ANON_KEY).
 * - persistSession: false garante zero gravação de tokens em armazenamento persistente do navegador.
 */
export function getSupabaseAuthClient(): SupabaseClient | null {
  if (!supabaseUrl || !supabaseAnonKey) {
    return null;
  }
  if (!cachedClient) {
    cachedClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    });
  }
  return cachedClient;
}
