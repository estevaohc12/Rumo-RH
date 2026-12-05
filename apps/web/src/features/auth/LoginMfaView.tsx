import { useState } from 'react';
import { Lock, ShieldCheck, KeyRound, Mail } from 'lucide-react';
import { getSupabaseAuthClient } from '../../lib/supabaseClient.js';

interface LoginMfaViewProps {
  onAuthenticated: (accessToken: string, email: string) => void;
  onEnterDemo?: () => void;
}

/**
 * Tela de Autenticação Corporativa Fechada:
 * - Contém APENAS Login, Recuperação de Senha e Verificação em Duas Etapas.
 * - NUNCA oferece auto-cadastro público — usuários são provisionados apenas pelo administrador.
 */
export function LoginMfaView({ onAuthenticated, onEnterDemo }: LoginMfaViewProps) {
  const supabase = getSupabaseAuthClient();
  const [mode, setMode] = useState<'login' | 'recovery' | 'mfa_challenge'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [factorId, setFactorId] = useState<string | null>(null);
  const [qrUri, setQrUri] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) {
      setErrorMsg('O serviço de autenticação não está configurado neste ambiente.');
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    setMessage(null);

    try {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error || !data.session) {
        setErrorMsg('E-mail ou senha inválidos, ou usuário sem permissão de acesso.');
        return;
      }

      const { data: factorsData } = await supabase.auth.mfa.listFactors();
      const verifiedTotp = factorsData?.totp?.find((f) => f.status === 'verified');

      if (verifiedTotp) {
        setFactorId(verifiedTotp.id);
        setMode('mfa_challenge');
      } else {
        const { data: enrollData, error: enrollErr } = await supabase.auth.mfa.enroll({
          factorType: 'totp',
        });
        if (enrollErr || !enrollData) {
          setErrorMsg('Não foi possível iniciar a ativação da verificação em duas etapas.');
          return;
        }
        setFactorId(enrollData.id);
        setQrUri(enrollData.totp.qr_code);
        setMode('mfa_challenge');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase || !factorId) return;

    setLoading(true);
    setErrorMsg(null);
    try {
      const { data: challenge, error: chErr } = await supabase.auth.mfa.challenge({ factorId });
      if (chErr || !challenge) {
        setErrorMsg('Não foi possível iniciar a verificação. Tente novamente.');
        return;
      }

      const { data: verifyData, error: vErr } = await supabase.auth.mfa.verify({
        factorId,
        challengeId: challenge.id,
        code: totpCode.trim(),
      });

      if (vErr || !verifyData) {
        setErrorMsg('Código inválido ou expirado. Confira o aplicativo autenticador.');
        return;
      }

      const { data: sessionData } = await supabase.auth.getSession();
      if (sessionData.session?.access_token) {
        onAuthenticated(sessionData.session.access_token, email);
      } else {
        setErrorMsg('Não foi possível confirmar sua sessão segura.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      await supabase.auth.resetPasswordForEmail(email);
      setMessage('Se o e-mail corporativo estiver cadastrado, enviaremos as instruções de recuperação.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-md rounded-2xl border border-slate-200/80 bg-white p-7 shadow-sm">
      <div className="mb-6 flex items-center justify-center rounded-xl bg-slate-900 px-6 py-5">
        <img
          src="/logo.png"
          alt="Rumo RH"
          className="h-14 w-auto max-w-full object-contain sm:h-16"
        />
      </div>

      <div className="flex items-center gap-2 text-slate-900">
        <Lock className="h-4 w-4 text-brand-600" aria-hidden="true" />
        <h2 className="text-lg font-semibold tracking-tight">Acesso Corporativo</h2>
      </div>
      <p className="mt-1 text-xs leading-relaxed text-slate-500">
        Área restrita a usuários autorizados, protegida por verificação em duas etapas.
      </p>

      {errorMsg && (
        <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-900">
          {errorMsg}
        </div>
      )}
      {message && (
        <div role="status" className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900">
          {message}
        </div>
      )}

      {mode === 'login' && (
        <form onSubmit={handleLogin} className="mt-5 space-y-3.5">
          <div>
            <label htmlFor="auth-email" className="block text-xs font-medium text-slate-700">
              E-mail Corporativo
            </label>
            <input
              id="auth-email"
              type="email"
              required
              placeholder="nome@empresa.com.br"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="auth-pass" className="block text-xs font-medium text-slate-700">
              Senha
            </label>
            <input
              id="auth-pass"
              type="password"
              required
              minLength={12}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-brand-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2 disabled:opacity-50"
          >
            {loading ? 'Validando acesso...' : 'Continuar'}
          </button>
          <div className="flex items-center justify-between pt-2 text-xs">
            <button
              type="button"
              onClick={() => setMode('recovery')}
              className="inline-flex items-center gap-1 font-medium text-brand-700 hover:text-brand-900"
            >
              <Mail className="h-3.5 w-3.5" aria-hidden="true" />
              Esqueci minha senha
            </button>
          </div>

          {onEnterDemo && (
            <div className="border-t border-slate-100 pt-3 text-center">
              <button
                type="button"
                onClick={onEnterDemo}
                className="text-[11px] font-medium text-slate-400 transition-colors hover:text-slate-700"
              >
                Abrir Modo Demonstração (Somente Local)
              </button>
            </div>
          )}
        </form>
      )}

      {mode === 'mfa_challenge' && (
        <form onSubmit={handleVerifyMfa} className="mt-5 space-y-3.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-brand-800">
            <ShieldCheck className="h-4 w-4 text-brand-600" aria-hidden="true" />
            Verificação em Duas Etapas
          </div>
          {qrUri && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-center">
              <p className="mb-2 text-xs text-slate-600">
                Escaneie o código abaixo no Google Authenticator ou Microsoft Authenticator:
              </p>
              <img src={qrUri} alt="QR Code de verificação em duas etapas" className="mx-auto h-36 w-36" />
            </div>
          )}
          <div>
            <label htmlFor="auth-totp" className="block text-xs font-medium text-slate-700">
              Código de 6 dígitos
            </label>
            <input
              id="auth-totp"
              type="text"
              inputMode="numeric"
              pattern="\d{6}"
              required
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value)}
              placeholder="000000"
              className="mt-1 w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-center font-mono text-base tracking-[0.35em] focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-brand-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2 disabled:opacity-50"
          >
            {loading ? 'Confirmando...' : 'Confirmar e Entrar'}
          </button>
        </form>
      )}

      {mode === 'recovery' && (
        <form onSubmit={handlePasswordRecovery} className="mt-5 space-y-3.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
            <KeyRound className="h-4 w-4 text-brand-600" aria-hidden="true" />
            Recuperação de Senha
          </div>
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="seu.email@empresa.com.br"
            className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs focus:border-brand-600 focus:ring-2 focus:ring-brand-600/20 focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-brand-600 px-4 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2 disabled:opacity-50"
          >
            Enviar Instruções
          </button>
          <button
            type="button"
            onClick={() => setMode('login')}
            className="w-full text-center text-xs font-medium text-brand-700 hover:text-brand-900"
          >
            Voltar ao Login
          </button>
        </form>
      )}
    </div>
  );
}
