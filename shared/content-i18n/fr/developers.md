---
locale: fr
slug: developers
source_file: developers.md
source_hash: 338fc3f45fefec7f04810ace8fe4e2df9cbacfcb49ab01a882190536d981cab9
source_version: 1.0.0
translated_by: translation service
reviewed_by: babelcraft
reviewed_on: 2026-12-03
native_reviewed_by: Barthélemy
native_reviewed_on: 2026-12-03
title: Développeurs
description: API REST, serveur MCP, SDK TypeScript, CLI et flux lisibles par machine pour Murphy's Law Archive.
---

# Développeurs

Murphy's Law Archive propose une API REST gratuite, un SDK TypeScript, une interface en ligne de commande, un serveur MCP pour les agents d'IA et des flux lisibles par machine. Intégrez {{ARCHIVE_SIZE}} lois à vos applications, robots et processus de travail, sans clé API.

## Serveur MCP

Le serveur [Model Context Protocol](https://modelcontextprotocol.io) (MCP) donne aux agents d'IA et aux outils fondés sur des modèles de langage un accès direct aux lois de Murphy. Une seule commande suffit pour l'installer :

```
npx murphys-laws-mcp
```

### Configuration de Claude Desktop

Ajoutez ceci au fichier de configuration de Claude Desktop (`claude_desktop_config.json`) :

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

Et voilà. Ni clé API, ni base de données, ni configuration supplémentaire.

### Outils disponibles

- `search_laws` : Rechercher des lois par mot-clé, avec filtre facultatif par catégorie
- `get_random_law` : Récupérer une variante de la Loi de Murphy au hasard
- `get_law_of_the_day` : Récupérer la loi à l'honneur aujourd'hui (elle change chaque jour)
- `get_law` : Récupérer une loi précise par son identifiant
- `list_categories` : Lister les catégories avec leurs identifiants d'URL et leur nombre de lois
- `get_laws_by_category` : Parcourir les lois d'une catégorie
- `submit_law` : Proposer une nouvelle loi pour examen

[Voir sur npm](https://www.npmjs.com/package/murphys-laws-mcp) · [Code source sur GitHub](https://github.com/ravidorr/murphys-laws/tree/main/mcp)

## CLI

`murphys-laws-cli` s'appuie sur l'API REST pour vous permettre de chercher, de consulter ou de proposer des lois depuis le terminal. Utilisez-le dans des scripts, dans des alias de votre interpréteur de commandes ou pour vous remonter le moral pendant un déploiement.

```
npx murphys-laws-cli random
npx murphys-laws-cli search "computer" --limit 3
npx murphys-laws-cli today --json
```

Parmi les options globales figurent `--json` pour une sortie lisible par machine, `--base-url` pour cibler un serveur local ou auto-hébergé et `--user-agent` pour remplacer l'identifiant de client par défaut.

[Voir sur npm](https://www.npmjs.com/package/murphys-laws-cli) · [Code source sur GitHub](https://github.com/ravidorr/murphys-laws/tree/main/cli)

## SDK TypeScript

`murphys-laws-sdk` est un client typé léger pour l'API REST. Il n'a aucune dépendance à l'exécution, utilise la fonction `fetch` de la plateforme et fournit des types ESM.

```ts
import { MurphysLawsClient } from 'murphys-laws-sdk';

const client = new MurphysLawsClient({ userAgent: 'my-app/1.0' });
const law = await client.getRandomLaw();
console.log(law.text);
```

[Voir sur npm](https://www.npmjs.com/package/murphys-laws-sdk) · [Code source sur GitHub](https://github.com/ravidorr/murphys-laws/tree/main/sdk)

## API REST

L'API REST est gratuite et ses points d'accès en lecture ne nécessitent aucune authentification. Les points d'accès JSON renvoient du JSON. Les flux et les images Open Graph utilisent leurs types de média standard. Tous les points d'accès versionnés se trouvent sous `/api/v1/` et sont stables.

**URL de base :** `https://murphys-laws.com`

| Méthode | Point d'accès | Description |
|--------|----------|-------------|
| GET | `/api/v1/laws` | Lister et rechercher les lois. Paramètres : `q`, `category_slug`, `limit`, `offset`, `sort`, `order` |
| GET | `/api/v1/laws/:id` | Récupérer une loi avec ses crédits et sa catégorie |
| GET | `/api/v1/laws/random` | Récupérer une loi publiée au hasard |
| GET | `/api/v1/law-of-day` | Loi du jour (choisie chaque jour selon sa popularité) |
| GET | `/api/v1/categories` | Toutes les catégories et leur nombre de lois |
| GET | `/api/v1/categories/:id` | Détails sur une catégorie |
| POST | `/api/v1/laws` | Proposer une nouvelle loi pour examen |

### Exemple

```
curl -H 'User-Agent: my-app/1.0' "https://murphys-laws.com/api/v1/laws?q=computer&limit=2"
```

Les clients automatisés doivent envoyer un `User-Agent` représentatif. Les identifiants de client génériques ou vides peuvent être soumis à des limites plus strictes.

[Voir la spécification OpenAPI](/openapi.json) · [Documentation complète de l'API](https://github.com/ravidorr/murphys-laws/blob/main/shared/docs/API.md)

## Flux

Abonnez-vous aux nouvelles lois dans un format de flux standard.

- [RSS 2.0](/api/v1/feed.rss) : Lois récentes et loi du jour
- [Atom 1.0](/api/v1/feed.atom) : Lois récentes et loi du jour

## Intégrer une loi

Affichez une loi sur votre site avec un seul iframe. Le menu de partage de chaque loi contient un bouton « Copier le code d'intégration ». Vous pouvez aussi écrire le code vous-même :

```html
<iframe src="https://murphys-laws.com/embed/law/1" title="Murphy's Law" width="100%" height="220"
  frameborder="0" loading="lazy"></iframe>
```

Utilisez `https://murphys-laws.com/embed/law-of-day` pour afficher la loi du jour, qui change quotidiennement. L'encart renvoie vers l'archive et n'est pas indexé par les moteurs de recherche.

### oEmbed

Les sites compatibles avec oEmbed, comme WordPress, Notion ou Slack, peuvent afficher le même encart à partir de l'URL d'une loi. Les pages des lois déclarent le point d'accès. Vous pouvez aussi l'appeler directement :

```text
GET https://murphys-laws.com/api/v1/oembed?url=https://murphys-laws.com/law/1
```

Le point d'accès renvoie uniquement du JSON et accepte `maxwidth` et `maxheight`. Il renvoie `400` si l'URL ne correspond pas à une page de loi, `404` si la loi est inconnue et `501` pour `format=xml`.

## Ressources lisibles par machine

Ces fichiers aident les robots d'IA, les moteurs de recherche et les outils de développement à comprendre le site.

- [llms.txt](/llms.txt) : Aide-mémoire pour les agents d'IA
- [llms-full.txt](/llms-full.txt) : Référence complète de l'API avec des exemples et tous les identifiants d'URL des catégories
- [openapi.json](/openapi.json) : Spécification OpenAPI 3.0.3
- [robots.txt](/robots.txt) : Règles pour les robots d'indexation et d'IA

## Gestion des versions et stabilité

`/api/v1/` est stable. Nous ne renommerons ni ne supprimerons de champs existants et nous ne changerons pas la signification des réponses d'une façon incompatible avec les clients existants. Les changements incompatibles paraissent sous un nouveau préfixe, par exemple `/api/v2/`. Les abandons de fonctionnalités sont annoncés par les en-têtes de réponse `Deprecation` et `Sunset`. Des ajouts (champs facultatifs, points d'accès, en-têtes) peuvent apparaître à tout moment dans `/api/v1/`.

## Limites de débit

Les **lectures** (GET) ne sont soumises à aucune limite de débit pour le moment. Appuyez-vous sur les en-têtes de réponse `X-RateLimit-*` pour connaître les limites au lieu d'inscrire ces chiffres en dur dans le code.

Les **écritures** sont limitées par adresse IP pour éviter les abus.

- Propositions de lois : 3 par minute
- Votes : 30 par minute

Les réponses aux écritures contiennent `X-RateLimit-Limit`, `X-RateLimit-Remaining` et `X-RateLimit-Reset` pour que les clients puissent réduire leur cadence avant d'atteindre la limite. Lorsque celle-ci est atteinte, l'API renvoie `429 Too Many Requests` avec un en-tête `Retry-After`.
