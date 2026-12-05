# Arquitetura Técnica Viva — Rumo RH

## Decisões Arquiteturais Implementadas na Etapa 2 (ADRs)

### ADR-001: Aritmética Monetária Determinística (`NUMERIC(14,2)` + `decimal.js`)
- **Contexto:** Cálculos em ponto flutuante (`float`/`number`) causam erros de arredondamento em somas de folhas de pagamento.
- **Decisão:** Todas as colunas monetárias no PostgreSQL utilizam `NUMERIC(14,2)` e todo cálculo em memória utiliza a classe [`Money`](../packages/shared/src/money/index.ts) sobre `decimal.js`.

### ADR-002: Tratamento Explícito de Itens Pendentes da Contabilidade (Vale-Transporte)
- **Contexto:** Não devemos inventar alíquotas ou regras trabalhistas/contábeis antes da validação dos relatórios reais.
- **Decisão:** A coluna `transport_voucher_amount` permanece `NULL` por padrão com status `pending_accounting_confirmation` ("A confirmar com a contabilidade"), sinalizando a linha na prévia sem inventar valores.

### ADR-003: Imutabilidade Histórica de Setor e Cargo por Competência
- **Contexto:** Funcionários mudam de setor e cargo ao longo do tempo; relatórios de meses fechados não podem mudar retroativamente.
- **Decisão:** Além da tabela temporal `employee_assignments`, a tabela consolidada `employee_monthly_summaries` grava `snapshot_sector_id` e `snapshot_job_title` vigentes naquela competência.

### ADR-004: Segurança em Camadas (RBAC no Servidor + RLS no PostgreSQL + MFA `aal2`)
- **Contexto:** Dados salariais são sensíveis sob a ótica de negócio e LGPD.
- **Decisão:** Acesso a dados salariais exige perfil autorizado (`gestora_rh` ou `analista_rh`) + verificação de segundo fator (`aal2`). O perfil `consulta_setor` acessa apenas somas agregadas por setor; o perfil `admin_ti` gerencia usuários e auditoria sem ler salários.
