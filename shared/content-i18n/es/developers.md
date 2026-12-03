---
locale: es
slug: developers
source_file: developers.md
source_hash: 338fc3f45fefec7f04810ace8fe4e2df9cbacfcb49ab01a882190536d981cab9
source_version: 1.0.0
translated_by: translation service
reviewed_by: babelcraft
reviewed_on: 2026-12-03
native_reviewed_by: Santiago
native_reviewed_on: 2026-12-03
title: Para desarrolladores
description: REST API, servidor MCP, SDK de TypeScript, CLI y canales en formatos legibles por máquinas de Murphy's Law Archive.
---

# Para desarrolladores

Murphy's Law Archive ofrece una REST API gratuita, un SDK de TypeScript, una CLI, un servidor MCP para agentes de IA y canales en formatos legibles por máquinas. Integra {{ARCHIVE_SIZE}} leyes en tus aplicaciones, bots y flujos de trabajo sin una clave de API.

## Servidor MCP

El servidor [Model Context Protocol](https://modelcontextprotocol.io) (MCP) permite que los agentes de IA y las herramientas basadas en modelos de lenguaje accedan directamente a las leyes de Murphy. Se instala con un solo comando:

```
npx murphys-laws-mcp
```

### Configuración de Claude Desktop

Añade esto al archivo de configuración de Claude Desktop (`claude_desktop_config.json`):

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

Eso es todo. Sin clave de API, base de datos ni pasos adicionales.

### Herramientas disponibles

- `search_laws`: Busca leyes por palabra clave y permite filtrar por categoría
- `get_random_law`: Obtiene una ley de Murphy al azar
- `get_law_of_the_day`: Obtiene la ley destacada del día, que cambia a diario
- `get_law`: Obtiene una ley concreta por su identificador
- `list_categories`: Enumera todas las categorías con sus slugs y el número de leyes
- `get_laws_by_category`: Explora las leyes de una categoría
- `submit_law`: Envía una ley nueva para su revisión

[Ver en npm](https://www.npmjs.com/package/murphys-laws-mcp) · [Código fuente en GitHub](https://github.com/ravidorr/murphys-laws/tree/main/mcp)

## CLI

`murphys-laws-cli` te permite usar la REST API para buscar, consultar o enviar leyes desde la terminal. Úsala en scripts, alias de la terminal o para levantar el ánimo durante un despliegue.

```
npx murphys-laws-cli random
npx murphys-laws-cli search "computer" --limit 3
npx murphys-laws-cli today --json
```

Las opciones globales incluyen `--json` para obtener una salida legible por máquinas, `--base-url` para usar un servidor local o propio y `--user-agent` para sustituir el agente de usuario predeterminado.

[Ver en npm](https://www.npmjs.com/package/murphys-laws-cli) · [Código fuente en GitHub](https://github.com/ravidorr/murphys-laws/tree/main/cli)

## SDK de TypeScript

`murphys-laws-sdk` es un cliente pequeño y tipado para la REST API. No tiene dependencias en tiempo de ejecución, usa la función `fetch` nativa de la plataforma e incluye tipos para ESM.

```ts
import { MurphysLawsClient } from 'murphys-laws-sdk';

const client = new MurphysLawsClient({ userAgent: 'my-app/1.0' });
const law = await client.getRandomLaw();
console.log(law.text);
```

[Ver en npm](https://www.npmjs.com/package/murphys-laws-sdk) · [Código fuente en GitHub](https://github.com/ravidorr/murphys-laws/tree/main/sdk)

## REST API

La REST API es gratuita y no requiere autenticación para los puntos de acceso de lectura. Los puntos de acceso JSON devuelven JSON, mientras que los canales y las imágenes Open Graph usan sus tipos de medios estándar. Todos los puntos de acceso versionados están bajo `/api/v1/` y son estables.

**URL base:** `https://murphys-laws.com`

| Método | Punto de acceso | Descripción |
|--------|----------|-------------|
| GET | `/api/v1/laws` | Enumera y busca leyes. Parámetros: `q`, `category_slug`, `limit`, `offset`, `sort`, `order` |
| GET | `/api/v1/laws/:id` | Obtiene una ley con sus atribuciones y categoría |
| GET | `/api/v1/laws/random` | Obtiene una ley publicada al azar |
| GET | `/api/v1/law-of-day` | Devuelve la ley del día (se elige a diario por popularidad) |
| GET | `/api/v1/categories` | Enumera todas las categorías con el número de leyes |
| GET | `/api/v1/categories/:id` | Muestra los detalles de una categoría |
| POST | `/api/v1/laws` | Envía una ley nueva para su revisión |

### Ejemplo

```
curl -H 'User-Agent: my-app/1.0' "https://murphys-laws.com/api/v1/laws?q=computer&limit=2"
```

Los clientes automatizados deben enviar un `User-Agent` que los identifique. Los agentes de usuario genéricos o vacíos pueden estar sujetos a límites más estrictos.

[Ver la especificación OpenAPI](/openapi.json) · [Documentación completa de la API](https://github.com/ravidorr/murphys-laws/blob/main/shared/docs/API.md)

## Canales

Suscríbete a las nuevas leyes con los formatos estándar de sindicación:

- [RSS 2.0](/api/v1/feed.rss): Leyes recientes y ley del día
- [Atom 1.0](/api/v1/feed.atom): Leyes recientes y ley del día

## Insertar una ley

Muestra una ley en tu sitio con un solo iframe. El menú «Compartir» de cada ley tiene un botón para «Copiar código de inserción». También puedes crear el fragmento de código:

```html
<iframe src="https://murphys-laws.com/embed/law/1" title="Murphy's Law" width="100%" height="220"
  frameborder="0" loading="lazy"></iframe>
```

Usa `https://murphys-laws.com/embed/law-of-day` para mostrar la ley del día, que cambia a diario. La tarjeta enlaza al archivo y los motores de búsqueda no la indexan.

### oEmbed

Los sitios compatibles con oEmbed, como WordPress, Notion y Slack, pueden generar la misma tarjeta de vista previa a partir de la URL de una ley. Las páginas de las leyes indican el punto de acceso, que también puedes consultar directamente:

```text
GET https://murphys-laws.com/api/v1/oembed?url=https://murphys-laws.com/law/1
```

El punto de acceso solo devuelve JSON y acepta `maxwidth` y `maxheight`. Responde con `400` si la URL no corresponde a una página de una ley, con `404` si la ley es desconocida y con `501` para `format=xml`.

## Recursos legibles por máquinas

Estos archivos ayudan a los rastreadores de IA, motores de búsqueda y herramientas de desarrollo a entender el sitio:

- [llms.txt](/llms.txt): Referencia breve para agentes de IA
- [llms-full.txt](/llms-full.txt): Referencia completa de la API con ejemplos y todos los slugs de las categorías
- [openapi.json](/openapi.json): Especificación de OpenAPI 3.0.3
- [robots.txt](/robots.txt): Reglas para rastreadores y bots de IA

## Versionado y estabilidad

`/api/v1/` es estable. No cambiaremos el nombre de los campos existentes ni los eliminaremos, y tampoco cambiaremos el significado de las respuestas de manera incompatible. Los cambios incompatibles se publican bajo un prefijo nuevo, por ejemplo `/api/v2/`. Las retiradas se anuncian mediante las cabeceras de respuesta `Deprecation` y `Sunset`. En cualquier momento se pueden incorporar campos opcionales, puntos de acceso o cabeceras en `/api/v1/`.

## Límites de solicitudes

Las **lecturas** (GET) no están limitadas actualmente. Usa los valores de las cabeceras de respuesta `X-RateLimit-*` en lugar de fijarlos en el código.

Las **escrituras** están limitadas por dirección IP para evitar abusos:

- Envíos de leyes: 3 por minuto
- Votos: 30 por minuto

Las respuestas de escritura incluyen `X-RateLimit-Limit`, `X-RateLimit-Remaining` y `X-RateLimit-Reset` para que los clientes puedan reducir el ritmo de antemano. Al alcanzar el límite, la API devuelve `429 Too Many Requests` con la cabecera `Retry-After`.
