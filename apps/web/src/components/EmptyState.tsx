import { FileSpreadsheet, ArrowRight } from 'lucide-react';

interface EmptyStateProps {
  onLoadDemo?: () => void;
  onImportClick?: () => void;
}

export function EmptyState({ onLoadDemo, onImportClick }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-50 text-brand-600">
        <FileSpreadsheet className="h-7 w-7" aria-hidden="true" />
      </div>
      <h2 className="mt-4 text-lg font-semibold text-slate-900">
        Nenhuma folha confirmada neste período
      </h2>
      <p className="mt-2 max-w-md text-sm leading-relaxed text-slate-500">
        Para começar a acompanhar os custos de pessoal, importe a Ficha Financeira da contabilidade e confirme os valores extraídos.
      </p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        {onImportClick && (
          <button
            type="button"
            onClick={onImportClick}
            className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2"
          >
            Importar Ficha Financeira
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
        {onLoadDemo && (
          <button
            type="button"
            onClick={onLoadDemo}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
          >
            Voltar para Demonstração
          </button>
        )}
      </div>
    </div>
  );
}
