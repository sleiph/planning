# Changelog

Todas as mudanças relevantes deste projeto são documentadas neste arquivo.

O formato segue o [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/).

## [Não lançado]

### Corrigido
- Queda do servidor (e perda das salas) ao receber um evento do socket sem dados ou mal formado.
- Voto com identificador de tarefa forjado (`__proto__`) alterava objetos internos do servidor e afetava outras salas.

## [1.0.0] - 2026-12-20

### Adicionado
- Estado de votação finalizada.
- Limite de caracteres nos inputs.
- Botão para revotar.
- Exibição da nota escolhida e resultado arredondado.
- Tema claro, com ajustes de cor e contraste.
- Título dinâmico da página, ícone novo da aplicação e metadados de SEO.

### Alterado
- Botões de ação removidos do header.
- Melhorias de responsividade.
- Adaptação do build para produção.
- Documentação (README) atualizada.

### Corrigido
- Comportamentos divergentes e estilos.
- Vulnerabilidades de segurança.

## [0.2.0] - 2026-05-17

### Adicionado
- Busca da sala diretamente no servidor.

### Alterado
- Novo fluxo do app e novo componente de exibição da sala.

## [0.1.0] - 2025-03-30

### Adicionado
- Servidor para persistir salas e usuários.
- Criação e exclusão de salas.
- Atualização de nota e lógica para esconder/revelar notas.
- Listagem de usuários vinda do banco, com melhor exibição.

### Corrigido
- Criação de usuário.

## [0.0.1] - 2024-08-09

### Adicionado
- Início do projeto com Vue 3, store, rotas e esqueleto da sala.
- Inputs das cartas.
- Identificação de usuário por cookies e entrada de usuário na sala.

### Removido
- Docker e `yarn.lock`.

[Não lançado]: https://github.com/sleiph/planning/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/sleiph/planning/compare/v0.2.0...v1.0.0
[0.2.0]: https://github.com/sleiph/planning/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/sleiph/planning/compare/v0.0.1...v0.1.0
[0.0.1]: https://github.com/sleiph/planning/releases/tag/v0.0.1
