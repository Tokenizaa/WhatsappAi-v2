# Migrações PostgreSQL do WhatsBot

Os arquivos SQL versionados ficam neste diretório, com nomes sequenciais no formato NNNN_descricao.sql.

Fluxo obrigatório:
1. Atualize src/db/schema.ts deliberadamente.
2. Gere a proposta SQL com npm run db:generate.
3. Revise manualmente cada instrução SQL, incluindo impacto em dados, locks e tempo de execução.
4. Faça commit do SQL revisado em main; nunca edite uma migração já aplicada.
5. Execute npm run db:migrate:plan e npm run db:migrate:check.
6. Em homologação, execute status, backup e aplicação.
7. Em produção, confirme um backup recente no Cloud SQL e use o comando protegido no README.

O runner usa public.whatsbot_schema_migrations como ledger, checksum SHA-256
para detectar alterações retroativas e advisory lock PostgreSQL para impedir
execuções concorrentes. Cada arquivo é aplicado em transação individual.

BASELINE: o banco existente precisa ser inspecionado antes da primeira migração
funcional. Não marque o schema atual como baseline nem execute um SQL inicial
criado apenas a partir do schema TypeScript sem comparar com as tabelas e
colunas reais do Cloud SQL. O primeiro arquivo funcional deve refletir uma
diferença real e verificada.
