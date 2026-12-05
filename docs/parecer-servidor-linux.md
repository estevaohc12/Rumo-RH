# Parecer Técnico Formal — Avaliação do Servidor Linux Próprio (Rumo RH)

**Objeto Avaliado:** Servidor físico disponível na empresa para eventual migração futura fora da nuvem gerenciada.  
**Especificação Informada:** Sistema operacional Linux, 8 GB de memória RAM, 1 disco rígido mecânico (HD) de 500 GB (sem SSD), conexão de internet cabeada e fonte de 500 W.

---

## 1. Parecer Conclusivo

**RESULTADO: INAPTO PARA HOSPEDAR DADOS REAIS DE PRODUÇÃO NO ESTADO ATUAL.**

O equipamento atende perfeitamente como ambiente de **homologação/testes internos com dados sintéticos**, porém apresenta riscos críticos de **perda irreversível de dados** e **exposição jurídica (LGPD)** caso receba dados salariais reais sem as adequações obrigatórias abaixo.

---

## 2. Análise Técnica Detalhada e Pré-Requisitos Obrigatórios

| Critério | Situação Atual | Risco Identificado | Exigência Obrigatória Antes de Migrar |
| :--- | :--- | :--- | :--- |
| **1. Armazenamento (HD único 500 GB)** | Disco mecânico único sem redundância (sem RAID). | **Crítico:** Falha mecânica repentina causa perda total do banco e dos arquivos originais, além de baixo desempenho de IOPS. | Substituir por **mínimo de 2 SSDs corporativos em RAID 1 (espelhamento)** + criptografia de disco completo (**LUKS**). |
| **2. Energia (Fonte 500 W sem Nobreak)** | Sem proteção contra queda de energia. | **Alto:** Desligamento abrupto durante escrita em disco pode corromper o PostgreSQL e o sistema de arquivos. | Instalar **Nobreak (UPS) senoidal** com cabo USB conectado ao Linux (`nut`/`apcupsd`) para desligamento automático seguro. |
| **3. Backup Externo (Regra 3-2-1)** | Sem cópia externa automatizada. | **Crítico:** Incêndio, furto ou ransomware local destrói servidor e backups se estiverem no mesmo local. | Executar `scripts/backup-db.sh` (AES-256) diariamente com envio automático para nuvem externa isolada + **teste mensal de restauração** (`scripts/restore-test.sh`). |
| **4. Rede, IP/ISP, Firewall e SSH** | Internet cabeada padrão (provável IP dinâmico/CGNAT). | **Alto:** Expor portas `22` (SSH) ou `5432` (PostgreSQL) no roteador atrai ataques automatizados constantes. | Ativar firewall `ufw` (negar tudo por padrão), desabilitar login SSH por senha (apenas chave), e usar **Cloudflare Tunnel ou VPN WireGuard** sem abrir portas públicas no roteador. |
| **5. HTTPS e Monitoramento** | Não configurado. | **Alto:** Tráfego em texto claro expõe tokens JWT e salários na rede. | Proxy reverso com **TLS/HTTPS automático** (Caddy ou Nginx + Certbot) e monitoramento ativo de disco, saúde SMART, RAM e alertas de falha de serviço. |
| **6. Antivírus e Atualizações** | Não configurado. | **Médio/Alto:** Uploads maliciosos e pacotes Linux desatualizados. | Integrar **ClamAV (`clamdscan`)** ao fluxo de upload e habilitar atualizações automáticas de segurança (`unattended-upgrades`). |
| **7. Responsabilidade Legal (LGPD)** | Custódia física na sede da empresa. | **Crítico:** Furto físico do servidor sem criptografia LUKS configura vazamento de dados pessoais/salariais com dever de notificação à ANPD e titulares. | Criptografia LUKS obrigatória, sala com acesso físico restrito e nomeação formal do responsável/controlador antes da migração. |
