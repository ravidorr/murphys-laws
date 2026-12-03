---
locale: ja
slug: developers
source_file: developers.md
source_hash: 338fc3f45fefec7f04810ace8fe4e2df9cbacfcb49ab01a882190536d981cab9
source_version: 1.0.0
translated_by: translation service
reviewed_by: babelcraft
reviewed_on: 2026-12-03
native_reviewed_by: トマス
native_reviewed_on: 2026-12-03
title: 開発者向け
description: Murphy's Law ArchiveのREST API、MCPサーバー、TypeScript SDK、CLI、機械可読フィードをご案内します。
---

# 開発者向け

Murphy's Law Archiveでは、無料のREST API、TypeScript SDK、CLI、AIエージェント向けのMCPサーバー、機械可読フィードを提供しています。{{ARCHIVE_SIZE}}件の法則を、APIキーなしでアプリやボット、ワークフローに組み込めます。

## MCPサーバー

[Model Context Protocol](https://modelcontextprotocol.io)（MCP）サーバーを使うと、AIエージェントや大規模言語モデルを利用するツールから、マーフィーの法則に直接アクセスできます。次のコマンド一つでインストールできます。

```
npx murphys-laws-mcp
```

### Claude Desktopの設定

Claude Desktopの設定ファイル（`claude_desktop_config.json`）に以下を追加してください。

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

これだけです。APIキーも、データベースも、事前の準備も不要です。

### 利用できるツール

- `search_laws`：キーワードで法則を検索します。カテゴリでも絞り込めます。
- `get_random_law`：マーフィーの法則をランダムに1件取得します。
- `get_law_of_the_day`：日替わりで紹介する「今日の法則」を取得します。
- `get_law`：IDで指定した法則を取得します。
- `list_categories`：全カテゴリをスラッグと法則の件数付きで一覧表示します。
- `get_laws_by_category`：指定したカテゴリの法則を一覧表示します。
- `submit_law`：新しい法則を確認用に送信します。

[npmで見る](https://www.npmjs.com/package/murphys-laws-mcp) ・ [GitHubでソースを見る](https://github.com/ravidorr/murphys-laws/tree/main/mcp)

## CLI

`murphys-laws-cli`は、ターミナルからREST APIを使って法則を検索、確認、投稿できるツールです。スクリプトやシェルのエイリアス、デプロイ中のちょっとした気分転換にどうぞ。

```
npx murphys-laws-cli random
npx murphys-laws-cli search "computer" --limit 3
npx murphys-laws-cli today --json
```

共通オプションには、機械可読形式で出力する`--json`、ローカルまたは自己管理のサーバーを指定する`--base-url`、既定のユーザーエージェントを上書きする`--user-agent`があります。

[npmで見る](https://www.npmjs.com/package/murphys-laws-cli) ・ [GitHubでソースを見る](https://github.com/ravidorr/murphys-laws/tree/main/cli)

## TypeScript SDK

`murphys-laws-sdk`はREST API向けの小さな型付きクライアントです。実行時の依存ライブラリはなく、実行環境標準の`fetch`を使い、ESMの型定義を同梱しています。

```ts
import { MurphysLawsClient } from 'murphys-laws-sdk';

const client = new MurphysLawsClient({ userAgent: 'my-app/1.0' });
const law = await client.getRandomLaw();
console.log(law.text);
```

[npmで見る](https://www.npmjs.com/package/murphys-laws-sdk) ・ [GitHubでソースを見る](https://github.com/ravidorr/murphys-laws/tree/main/sdk)

## REST API

REST APIは無料で、読み取り用エンドポイントに認証は不要です。JSON用エンドポイントはJSONで返し、フィードとOpen Graph画像にはそれぞれ標準のメディアタイプを使います。バージョン付きのエンドポイントはすべて`/api/v1/`配下にあり、安定しています。

**ベースURL：** `https://murphys-laws.com`

| メソッド | 主なエンドポイント | 説明 |
|--------|----------|-------------|
| GET | `/api/v1/laws` | 法則の一覧表示と検索。パラメーター：`q`、`category_slug`、`limit`、`offset`、`sort`、`order` |
| GET | `/api/v1/laws/:id` | 出典情報とカテゴリを含む法則を1件取得 |
| GET | `/api/v1/laws/random` | 公開済みの法則をランダムに1件取得 |
| GET | `/api/v1/law-of-day` | 今日の法則（人気をもとに毎日選出） |
| GET | `/api/v1/categories` | 全カテゴリと各カテゴリの法則の件数 |
| GET | `/api/v1/categories/:id` | 1カテゴリの詳細 |
| POST | `/api/v1/laws` | 新しい法則を確認用に送信 |

### 使用例

```
curl -H 'User-Agent: my-app/1.0' "https://murphys-laws.com/api/v1/laws?q=computer&limit=2"
```

スクリプトで動くクライアントからは、識別できる`User-Agent`を送信してください。ユーザーエージェントが汎用的だったり空欄だったりすると、より厳しいレート制限が適用される場合があります。

[OpenAPI仕様を見る](/openapi.json) ・ [APIの全ドキュメント](https://github.com/ravidorr/murphys-laws/blob/main/shared/docs/API.md)

## フィード

標準のフィード形式で、新着の法則を購読できます。

- [RSS 2.0](/api/v1/feed.rss)：新着の法則と今日の法則
- [Atom 1.0](/api/v1/feed.atom)：新着の法則と今日の法則

## 法則を埋め込む

iframe一つで、法則を自分のサイトに表示できます。各法則の「共有」メニューで「埋め込みコードをコピー」を選ぶか、次の例を参考に自分でコードを作成してください。

```html
<iframe src="https://murphys-laws.com/embed/law/1" title="Murphy's Law" width="100%" height="220"
  frameborder="0" loading="lazy"></iframe>
```

日替わりの「今日の法則」を表示するには、`https://murphys-laws.com/embed/law-of-day`を使います。カードにはアーカイブへのリンクがあり、カード自体は検索エンジンのインデックスに登録されません。

### oEmbed

oEmbed対応のサービス（WordPress、Notion、Slackなど）では、法則のURLを同じカードとして展開できます。エンドポイントは各法則のページに記載され、直接呼び出すこともできます。

```text
GET https://murphys-laws.com/api/v1/oembed?url=https://murphys-laws.com/law/1
```

エンドポイントはJSONのみを返し、`maxwidth`と`maxheight`を受け付けます。法則のページではないURLには`400`、存在しない法則には`404`、`format=xml`には`501`を返します。

## 機械可読リソース

次のファイルは、AIクローラーや検索エンジン、開発ツールがサイトの内容を把握するために役立ちます。

- [llms.txt](/llms.txt)：AIエージェント向けの簡潔なリファレンス
- [llms-full.txt](/llms-full.txt)：使用例とすべてのカテゴリのスラッグを含む完全なAPIリファレンス
- [openapi.json](/openapi.json)：OpenAPI 3.0.3仕様
- [robots.txt](/robots.txt)：クローラーとAIボット向けのルール

## バージョン管理と安定性

`/api/v1/`は安定版です。既存のフィールドの名前変更や削除は行わず、レスポンスの意味も互換性が失われる形では変更しません。互換性を損なう変更は新しいプレフィックス（たとえば`/api/v2/`）で提供し、非推奨化はレスポンスヘッダーの`Deprecation`と`Sunset`で告知します。オプションのフィールド、新しいエンドポイント、ヘッダーなどの追加は、`/api/v1/`内で随時行う場合があります。

## レート制限

**読み取り**（GET）には現在レート制限がありません。制限値はコードに固定せず、`X-RateLimit-*`レスポンスヘッダーの値を参照してください。

**書き込み**には、悪用防止のためIPアドレスごとに次の制限を設けています。

- 法則の投稿：1分あたり3件
- 投票：1分あたり30件

書き込みのレスポンスには`X-RateLimit-Limit`、`X-RateLimit-Remaining`、`X-RateLimit-Reset`が含まれ、クライアントは上限に達する前に送信頻度を下げられます。制限に達すると、APIは`Retry-After`ヘッダーを付けて`429 Too Many Requests`を返します。
