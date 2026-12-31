# Changelog

Todas as mudanças relevantes deste projeto são documentadas neste arquivo.

O formato segue o [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/).

## [Não lançado]

## [1.0.4] - 2026-12-30

Versão gerada pra indexar a página no google e pequenas mudanças na documentação do repositório.

## [1.0.3] - 2026-12-26

### Adicionado
- Dashboard "Planning Poker" no Grafana, com salas, conexões, votos, memória, CPU e atraso do event loop.
- workflow do github

### Alterado
- O botão "Copiar Link" no cabeçalho agora mostra o código da sala, que saiu de baixo do nome.

## [1.0.2] - 2026-12-25

### Adicionado
- Métricas do servidor em `/metrics` (salas, conexões, votos e métricas do Node).
- Docker Compose com Prometheus e Grafana, opcional, para acompanhar as métricas. Em produção, o `/metrics` só responde com `METRICS_TOKEN` definido (veja `.env.example`).
- Testes automatizados do servidor e do cliente (`npm test`).

### Alterado
- A descrição da tarefa agora é um bloco de texto com suporte a Markdown, e o limite subiu de 300 para 2000 caracteres. Imagens aparecem como link.
- O servidor exige Node.js 22.9 ou mais novo, e os scripts do `npm` passam a ler o arquivo `.env`.

### Removido
- Dependência `uuid`, substituída pelo `crypto.randomUUID()` do Node.

## [1.0.1] - 2026-12-24

### Corrigido
- Queda do servidor (e perda das salas) ao receber um evento do socket sem dados ou mal formado.
- Voto com identificador de tarefa forjado (`__proto__`) alterava objetos internos do servidor e afetava outras salas.
- Token de organização deixa de ser enviado aos participantes, e os tokens antigos são trocados.
- Votos ocultos deixam de aparecer na consulta da sala.
- Ações de organização exigem que a pessoa seja quem organiza, e votar exige estar na sala.
- Dados forjados (como uma nota que não está no baralho) são ignorados e não quebram mais a tela.
- Limites de 500 salas, 100 tarefas por sala, 20 cartas no baralho e 16 KB por mensagem; salas vazias há mais de 24h são apagadas.
- Requisições malformadas deixam de despejar o stack trace no log.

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
