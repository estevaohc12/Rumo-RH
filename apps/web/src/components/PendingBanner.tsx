import { AlertTriangle } from 'lucide-react';

export function PendingBanner() {
  return (
    <div
      role="status"
      className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
    >
      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />
      <div>
        <p className="font-semibold">
          Itens pendentes de confirmação com a contabilidade
        </p>
        <p className="mt-0.5 text-amber-900">
          O campo <strong>Vale-Transporte (custo empresa)</strong> permanece{' '}
          <span className="rounded bg-amber-200/70 px-1.5 py-0.5 font-mono text-xs font-semibold">
            VAZIO — A CONFIRMAR
          </span>{' '}
          (a rubrica <code className="font-mono font-semibold">232</code> é tratada exclusivamente como desconto em folha). As alíquotas definitivas de encargos e reflexos DSR (<code className="font-mono font-semibold">250</code>) aguardam validação nos relatórios reais.
        </p>
      </div>
    </div>
  );
}
