# App de Planning Poker

Aplicação web em tempo real pra estimativas de esforço em equipes ágeis (Scrum / Sprints) usando Planning Poker.


## Funcionalidades

- **Salas em Tempo Real:** Criar ou entrar em salas usando identificadores únicos via WebSocket (`Socket.io`).
- **Painel do Organizador:** Criação de tarefas (com descrição em Markdown), revelação de votos, reinício de votações e gerenciamento do baralho.
- **Votação Interativa:** Participantes votam simultaneamente com feedback visual.
- **Lista de Participantes:** Acompanhamento de quem está presente na sala e o status de voto de cada membro.


## Tecnologias

### Backend
- **Node.js** & **Express**
- **Socket.io** (Comunicação bidirecional em tempo real)
- **crypto.randomUUID()** (Identificadores únicos de salas, nativo do Node)
- **CORS**
- **Prometheus** e **Grafana** (Métricas, opcional)

### Frontend
- **React** (v19)
- **Vite** (com [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react) usando [Oxc](https://oxc.rs))
- **Tailwind CSS** (v4)
- **Lucide React** (Ícones)
- **Socket.io Client**


## Como rodar

Pra instalar todas as dependências (servidor e cliente) e iniciar os ambientes.

### Desenvolvimento

```shell
npm run install:all
npm run dev:server
npm run dev:client
```

### Produção

```shell
npm run install:all
npm run build
npm run start:prod
```

### Monitoramento (opcional)

```shell
docker compose up -d
```

O Prometheus coleta `/metrics` do servidor e o Grafana fica em `http://localhost:9030`.

Em produção o `/metrics` só responde se `METRICS_TOKEN` estiver definido. Copie `.env.example` para `.env` e preencha o token: o servidor (via `npm`) e o Docker Compose leem o mesmo arquivo. Depois de mudar o token, reinicie o servidor e rode `docker compose up -d --force-recreate prometheus` (sem o `--force-recreate`, o Compose mantém o token antigo).


## Testes

```shell
npm run install:all
npm test
```

`npm test` roda os testes do servidor (`npm run test:server`, que sobe o processo e conversa por HTTP e socket) e os do cliente (`npm run test:client`, com Vitest e Testing Library).


## Estrutura do Projeto

- `server/` - Servidor backend responsável pela lógica de salas e eventos em tempo real.
- `client/` - Aplicação frontend contendo as telas de Landing, Sala, Votação e Painel do Organizador.
