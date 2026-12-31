## Como contribuir

Crie sua branch a partir da **branch de versão mais recente** (`vX-Y-Z`, por exemplo `v1-0-4`), e não da `master`. A `master` é o que está em produção; as mudanças da próxima versão se juntam na branch de versão.

1. Atualize as referências e veja as branches de versão. A primeira da lista é a mais recente:

   ```shell
   git fetch origin
   git branch -r --list 'origin/v*' --sort=-version:refname
   ```

2. Crie sua branch a partir dela, trocando `v1-0-4` pelo que apareceu:

   ```shell
   git switch -c feat/minha-mudanca --no-track origin/v1-0-4
   ```

3. Ao abrir o pull request, escolha essa mesma branch de versão como base (o GitHub sugere a `master`).
