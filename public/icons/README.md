# VirtualTeam 本地角色图标

本目录的 6 个角色 SVG 全部来自开源彩色图标集 **Fluent Emoji Flat（Microsoft Corporation）**，通过 Iconify 构建期 API 下载原始 SVG 后本地托管；文件内容未做重绘或裁剪，运行时仅同源加载 `/icons/<role>.svg`，**零外链 / 零 CDN**。界面通过紫色玻璃底托（`.avatar` / `.rc-icon`）统一视觉风格。

## 图标清单与映射

| 本地文件 | 角色 | Iconify 图标 | 源 URL | 字节数 | SHA-256 |
| --- | --- | --- | --- | ---: | --- |
| `captain.svg` | 队长（human） | `fluent-emoji-flat:shield` | https://api.iconify.design/fluent-emoji-flat/shield.svg | 826 | `5fa7fc2ebc63d281c3d506187913962650ffa741e8b84ccbcdea817b01c5b50b` |
| `manager.svg` | 经理（manager） | `fluent-emoji-flat:crown` | https://api.iconify.design/fluent-emoji-flat/crown.svg | 1,387 | `1cfa2fd9093d8dedc94d7db951516694e7090bf34f73f9ab4c1df3a2dc20488d` |
| `dev.svg` | 研发（worker: 编码/自测） | `fluent-emoji-flat:laptop` | https://api.iconify.design/fluent-emoji-flat/laptop.svg | 2,032 | `96c7e7118ec80e2d23513de94f809eeca135a3ff012fb42de5a42105d0559883` |
| `test.svg` | 测试（worker: 测试/回归/QA） | `fluent-emoji-flat:test-tube` | https://api.iconify.design/fluent-emoji-flat/test-tube.svg | 663 | `1401e0d80f647647cc43ac27750bbbac29a6745932792c677ef6d2dff2598973` |
| `ci.svg` | CI（worker: 构建/发布） | `fluent-emoji-flat:gear` | https://api.iconify.design/fluent-emoji-flat/gear.svg | 1,121 | `4c9da72530824cc4e55273204a73aecc56cab9c9fcfdd64107f5263971cb227c` |
| `art.svg` | 美术（worker: UI/美术） | `fluent-emoji-flat:artist-palette` | https://api.iconify.design/fluent-emoji-flat/artist-palette.svg | 730 | `1997530daa2ceb68c926b8423f38e92937bd35eac998b431ae1bcd684222aea4` |

合计 6,759 B（SVG 均为 32×32 viewBox，透明底，多色填充，不是单色图标）。

## 角色识别映射

- 队长：`captain`（盾牌）
- 经理：`manager`（王冠，配合既有金色语义）
- 研发：`dev`（笔记本电脑）
- 测试：`test`（试管）
- CI：`ci`（齿轮）
- 美术：`art`（调色盘）

角色卡 key 映射：`manager → manager`、`dev → dev`、`qa → test`、`ci → ci`、`art → art`；已知成员按角色/职责/能力标签推断，未知回退 `dev`。

## 许可与版权

- 集合：**Fluent Emoji Flat**（`fluent-emoji-flat`），作者 **Microsoft Corporation**，源仓库 https://github.com/microsoft/fluentui-emoji
- 许可：**MIT License**（Iconify 元数据：<https://api.iconify.design/collections?prefix=fluent-emoji-flat>；许可原文：<https://github.com/microsoft/fluentui-emoji/blob/main/LICENSE>）
- 原文已随附本目录：`LICENSE-FluentEmoji.txt`（1,141 B，SHA-256 `c2cfccb812fe482101a8f04597dfc5a9991a6b2748266c47ac91b6a5aae15383`）
- 版权声明：Copyright (c) Microsoft Corporation.

## 使用方式

```html
<img class="role-icon" src="/icons/dev.svg" alt="" loading="lazy" decoding="async" onerror="this.remove()">
```

- 头像容器 `.avatar.agent-avatar` 与角色卡图标容器 `.rc-icon` 由 `public/styles.css` 提供紫色玻璃底托、圆角与居中裁切；图片加载失败被移除后自动回退到首字母 `.avatar-fallback`。
- 许可证要求保留版权与许可声明，再分发时请一并保留 `LICENSE-FluentEmoji.txt`。
