---
locale: pt
slug: developers
source_file: developers.md
source_hash: 338fc3f45fefec7f04810ace8fe4e2df9cbacfcb49ab01a882190536d981cab9
source_version: 1.0.0
translated_by: translation service
reviewed_by: babelcraft
reviewed_on: 2026-12-03
native_reviewed_by: Filipe
native_reviewed_on: 2026-12-03
title: Para quem desenvolve
description: REST API, servidor MCP, TypeScript SDK, CLI e feeds legíveis por máquinas para o Murphy's Law Archive.
---

# Para quem desenvolve

O Murphy's Law Archive oferece uma REST API gratuita, um TypeScript SDK, uma CLI, um servidor MCP para agentes de IA e feeds legíveis por máquinas. Integre {{ARCHIVE_SIZE}} leis nas suas aplicações, nos seus bots e fluxos de trabalho sem precisar de uma chave de API.

## Servidor MCP

O servidor do [Model Context Protocol](https://modelcontextprotocol.io) (MCP) dá a agentes de IA e a ferramentas baseadas em modelos de linguagem acesso direto às leis de Murphy. Basta um comando para instalar:

```
npx murphys-laws-mcp
```

### Configuração do Claude Desktop

Adicione o seguinte ao documento de configuração do Claude Desktop (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "murphys-laws": {
      "command": "npx",
      "args": ["-y", "murphys-laws-mcp"]
    }
  }
}
```

É só isso. Sem chave de API, sem base de dados, sem configuração adicional.

### Ferramentas disponíveis

- `search_laws`: Pesquisa leis por palavra-chave, com filtro opcional por categoria
- `get_random_law`: Obtém uma variante aleatória da Lei de Murphy
- `get_law_of_the_day`: Obtém a lei em destaque hoje (muda diariamente)
- `get_law`: Obtém uma lei específica pelo identificador
- `list_categories`: Lista todas as categorias com os seus slugs e o número de leis
- `get_laws_by_category`: Explora as leis de uma categoria específica
- `submit_law`: Envia uma nova lei para análise

[Ver no npm](https://www.npmjs.com/package/murphys-laws-mcp) · [Código-fonte no GitHub](https://github.com/ravidorr/murphys-laws/tree/main/mcp)

## CLI

A ferramenta `murphys-laws-cli` usa a REST API para pesquisar, consultar ou enviar leis pelo terminal. Use-a em scripts, em atalhos da linha de comandos ou como incentivo rápido durante uma publicação.

```
npx murphys-laws-cli random
npx murphys-laws-cli search "computer" --limit 3
npx murphys-laws-cli today --json
```

As opções globais incluem `--json` para resultados legíveis por máquinas, `--base-url` para usar um servidor local ou que mantém por conta própria e `--user-agent` para substituir o valor predefinido de User-Agent.

[Ver no npm](https://www.npmjs.com/package/murphys-laws-cli) · [Código-fonte no GitHub](https://github.com/ravidorr/murphys-laws/tree/main/cli)

## TypeScript SDK

`murphys-laws-sdk` é um pequeno cliente tipado para a REST API. Não tem dependências em tempo de execução, usa o `fetch` da plataforma e inclui tipos para ESM.

```ts
import { MurphysLawsClient } from 'murphys-laws-sdk';

const client = new MurphysLawsClient({ userAgent: 'my-app/1.0' });
const law = await client.getRandomLaw();
console.log(law.text);
```

[Ver no npm](https://www.npmjs.com/package/murphys-laws-sdk) · [Código-fonte no GitHub](https://github.com/ravidorr/murphys-laws/tree/main/sdk)

## REST API

A REST API é gratuita e os endpoints de leitura não exigem autenticação. Os endpoints JSON devolvem JSON. Os feeds e as imagens Open Graph usam os tipos de conteúdo padrão de cada formato. Todos os endpoints com versão ficam sob `/api/v1/` e são estáveis.

**URL de base:** `https://murphys-laws.com`

| Método | Endpoint selecionado | Descrição |
|--------|----------|-------------|
| GET | `/api/v1/laws` | Listar e pesquisar leis. Parâmetros: `q`, `category_slug`, `limit`, `offset`, `sort`, `order` |
| GET | `/api/v1/laws/:id` | Obter uma lei com os créditos e a categoria |
| GET | `/api/v1/laws/random` | Obter uma lei publicada aleatória |
| GET | `/api/v1/law-of-day` | Lei em destaque hoje (escolhida diariamente por popularidade) |
| GET | `/api/v1/categories` | Todas as categorias com o número de leis |
| GET | `/api/v1/categories/:id` | Detalhes de uma categoria |
| POST | `/api/v1/laws` | Enviar uma nova lei para análise |

### Exemplo

```
curl -H 'User-Agent: my-app/1.0' "https://murphys-laws.com/api/v1/laws?q=computer&limit=2"
```

Os clientes automatizados devem enviar um `User-Agent` identificável. Um User-Agent genérico ou em branco pode estar sujeito a limites mais restritivos.

[Ver a especificação OpenAPI](/openapi.json) · [Documentação completa da API](https://github.com/ravidorr/murphys-laws/blob/main/shared/docs/API.md)

## Feeds

Receba novas leis em formatos de feed padrão:

- [RSS 2.0](/api/v1/feed.rss): Leis recentes e lei do dia
- [Atom 1.0](/api/v1/feed.atom): Leis recentes e lei do dia

## Incorporar uma lei

Apresente uma lei no seu próprio site com um iframe. O menu de partilha de cada lei inclui o botão «Copiar código de incorporação». Também pode criar o código:

```html
<iframe src="https://murphys-laws.com/embed/law/1" title="Murphy's Law" width="100%" height="220"
  frameborder="0" loading="lazy"></iframe>
```

Use `https://murphys-laws.com/embed/law-of-day` para mostrar a lei do dia, que muda diariamente. O cartão inclui um link para o arquivo e não é indexado pelos serviços de pesquisa.

### oEmbed

Sites compatíveis com oEmbed, como WordPress, Notion e Slack, podem transformar o URL de uma lei no mesmo cartão. As páginas das leis indicam o endpoint. Também pode chamá-lo diretamente:

```text
GET https://murphys-laws.com/api/v1/oembed?url=https://murphys-laws.com/law/1
```

O endpoint devolve apenas JSON e aceita `maxwidth` e `maxheight`. Responde com `400` se o URL não corresponder a uma página de lei, `404` se a lei for desconhecida e `501` para `format=xml`.

## Recursos legíveis por máquinas

Estes recursos ajudam os rastreadores de IA, os serviços de pesquisa e as ferramentas de desenvolvimento a entender o site:

- [llms.txt](/llms.txt): Referência concisa para agentes de IA
- [llms-full.txt](/llms-full.txt): Referência completa da API com exemplos e todos os slugs das categorias
- [openapi.json](/openapi.json): Especificação OpenAPI 3.0.3
- [robots.txt](/robots.txt): Regras para rastreadores e bots de IA

## Versões e estabilidade

`/api/v1/` é estável. Não mudaremos os nomes dos campos existentes nem os removeremos. Também não alteraremos o significado das respostas de forma incompatível. As mudanças incompatíveis são lançadas com um novo prefixo, como `/api/v2/`. Anunciamos a descontinuação de funcionalidades pelos cabeçalhos de resposta `Deprecation` e `Sunset`. Alterações aditivas, como novos campos opcionais, endpoints e cabeçalhos, podem surgir a qualquer momento em `/api/v1/`.

## Limites de pedidos

As **leituras** (GET) não têm limites de frequência neste momento. Use os valores dos cabeçalhos de resposta `X-RateLimit-*` em vez de fixar números no código.

As **escritas** têm limites por endereço IP para evitar abusos:

- Envios de leis: 3 por minuto
- Votos: 30 por minuto

As respostas a operações de escrita incluem `X-RateLimit-Limit`, `X-RateLimit-Remaining` e `X-RateLimit-Reset` para que os clientes possam reduzir a frequência dos pedidos antes de atingir o limite. Quando o limite é atingido, a API devolve `429 Too Many Requests` com o cabeçalho `Retry-After`.
