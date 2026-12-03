---
locale: zh
slug: developers
source_file: developers.md
source_hash: 338fc3f45fefec7f04810ace8fe4e2df9cbacfcb49ab01a882190536d981cab9
source_version: 1.0.0
translated_by: translation service
reviewed_by: babelcraft
reviewed_on: 2026-12-03
native_reviewed_by: 安得烈
native_reviewed_on: 2026-12-03
title: 开发者
description: Murphy's Law Archive 提供 REST API、MCP 服务器、TypeScript SDK、CLI 和机器可读订阅源。
---

# 开发者

Murphy's Law Archive 提供免费的 REST API、TypeScript SDK、命令行界面、面向 AI 智能体的 MCP 服务器，以及机器可读的订阅源。无须 API 密钥，即可将{{ARCHIVE_SIZE}}条定律接入应用、机器人和工作流。

## MCP 服务器

借助[Model Context Protocol](https://modelcontextprotocol.io)（MCP）服务器，AI 智能体和基于大语言模型的工具可以直接访问墨菲定律。安装只需一条命令：

```
npx murphys-laws-mcp
```

### Claude Desktop 配置

将以下内容添加到 Claude Desktop 的配置文件（`claude_desktop_config.json`）：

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

这就行了。不用 API 密钥，不用数据库，也不用再配置。

### 可用工具

- `search_laws`：按关键词搜索定律，可按类别筛选
- `get_random_law`：随机获取一条墨菲定律
- `get_law_of_the_day`：获取今日定律（每天更换）
- `get_law`：按 ID 获取指定定律
- `list_categories`：列出所有类别及其短标识和定律条数
- `get_laws_by_category`：浏览指定类别中的定律
- `submit_law`：提交一条新定律，等待审核

[在 npm 上查看](https://www.npmjs.com/package/murphys-laws-mcp) · [在 GitHub 上查看源代码](https://github.com/ravidorr/murphys-laws/tree/main/mcp)

## CLI

`murphys-laws-cli`封装了 REST API，让你直接在终端搜索、查看或提交定律。可以拿它写脚本、设置 Shell 别名，或者在部署时打打气。

```
npx murphys-laws-cli random
npx murphys-laws-cli search "computer" --limit 3
npx murphys-laws-cli today --json
```

全局选项中，`--json`用于输出机器可读的数据，`--base-url`用于指定本地或自行托管的服务器，`--user-agent`用于覆盖默认的用户代理标识。

[在 npm 上查看](https://www.npmjs.com/package/murphys-laws-cli) · [在 GitHub 上查看源代码](https://github.com/ravidorr/murphys-laws/tree/main/cli)

## TypeScript SDK

`murphys-laws-sdk`是 REST API 的轻量级带类型客户端。它没有运行时依赖，使用平台自带的`fetch`，并附带 ESM 类型声明。

```ts
import { MurphysLawsClient } from 'murphys-laws-sdk';

const client = new MurphysLawsClient({ userAgent: 'my-app/1.0' });
const law = await client.getRandomLaw();
console.log(law.text);
```

[在 npm 上查看](https://www.npmjs.com/package/murphys-laws-sdk) · [在 GitHub 上查看源代码](https://github.com/ravidorr/murphys-laws/tree/main/sdk)

## REST API

REST API 免费，读取端点无需身份验证。JSON 端点返回 JSON，订阅源和 Open Graph 图片使用各自的标准媒体类型。所有带版本号的端点都在`/api/v1/`下，并保持稳定。

**基础网址：**`https://murphys-laws.com`

| 方法 | 常用端点 | 说明 |
|--------|----------|-------------|
| GET | `/api/v1/laws` | 列出和搜索定律。参数：`q`、`category_slug`、`limit`、`offset`、`sort`、`order` |
| GET | `/api/v1/laws/:id` | 获取一条定律及其署名和类别 |
| GET | `/api/v1/laws/random` | 随机获取一条已发布的定律 |
| GET | `/api/v1/law-of-day` | 今日定律（每天按人气选出） |
| GET | `/api/v1/categories` | 获取所有类别及各类别的定律条数 |
| GET | `/api/v1/categories/:id` | 获取单个类别的详细信息 |
| POST | `/api/v1/laws` | 提交一条新定律，等待审核 |

### 示例

```
curl -H 'User-Agent: my-app/1.0' "https://murphys-laws.com/api/v1/laws?q=computer&limit=2"
```

脚本客户端应发送可识别的`User-Agent`。用户代理标识过于通用或留空时，频率限制可能更严格。

[查看 OpenAPI 规范](/openapi.json) · [完整 API 文档](https://github.com/ravidorr/murphys-laws/blob/main/shared/docs/API.md)

## 订阅源

可通过以下标准订阅源格式订阅新定律：

- [RSS 2.0](/api/v1/feed.rss)：近期定律和今日定律
- [Atom 1.0](/api/v1/feed.atom)：近期定律和今日定律

## 嵌入定律

只需一个 iframe，就能在自己的网站上展示一条定律。每条定律的分享菜单都有“复制嵌入代码”按钮，你也可以自己编写代码片段：

```html
<iframe src="https://murphys-laws.com/embed/law/1" title="Murphy's Law" width="100%" height="220"
  frameborder="0" loading="lazy"></iframe>
```

用`https://murphys-laws.com/embed/law-of-day`展示每日更换的今日定律。卡片会链接回档案，且不会被搜索引擎收录。

### oEmbed

支持 oEmbed 的网站（如 WordPress、Notion 和 Slack）可以将定律网址展开成同样的预览卡片。定律页面提供端点信息，你也可以直接调用该端点：

```text
GET https://murphys-laws.com/api/v1/oembed?url=https://murphys-laws.com/law/1
```

此端点只返回 JSON，并接受`maxwidth`和`maxheight`。如果网址不是定律页面，返回`400`。找不到定律时，返回`404`。`format=xml`则返回`501`。

## 机器可读资源

这些文件帮助 AI 爬虫、搜索引擎和开发工具了解本站：

- [llms.txt](/llms.txt)：为 AI 智能体提供的简明参考
- [llms-full.txt](/llms-full.txt)：完整的 API 参考，包含示例和所有类别的短标识
- [openapi.json](/openapi.json)：OpenAPI 3.0.3 规范
- [robots.txt](/robots.txt)：供爬虫和 AI 机器人遵循的规则

## 版本管理与稳定性

`/api/v1/`是稳定版本。我们不会重命名或移除现有字段，也不会以不兼容的方式改变响应的含义。不兼容的变更会放到新前缀下（例如`/api/v2/`），弃用信息通过`Deprecation`和`Sunset`响应头发布。新的可选字段、端点和响应头等增量变更可随时加入`/api/v1/`。

## 频率限制

目前，**读取请求**（GET）不受频率限制。请以`X-RateLimit-*`响应头为准，避免在代码里写死这些数值。

为防止滥用，**写入请求**按 IP 地址限制频率：

- 提交定律：每分钟 3 条
- 投票：每分钟 30 次

写入请求的响应包含`X-RateLimit-Limit`、`X-RateLimit-Remaining`和`X-RateLimit-Reset`，方便客户端提前降低请求频率。达到上限时，API 返回`429 Too Many Requests`，并附带`Retry-After`响应头。
