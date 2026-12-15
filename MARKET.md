# 上架 dsh-market 的检查清单

dsh-market 自己不维护目录,列表来自 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 这个 curated 仓库:市场每次打开都去拉 `awesome-dsh-plugin.com/plugins.json`,安装源也只允许这个目录里的条目。所以"上架"= 在那个仓库开一个 PR,加一行条目。

## 收录要求(来自对方的 README)

原文四条:装得上(`dsh plugin add`)、描述和实际行为一致、放在正确的分类里、持续维护。评审会对着源码逐条核对,描述里写了什么就会去数什么,所以描述只写真的做了的事。

具体到本仓库:

- [x] `package.json` 声明 `dsh.bundle.patch`,可用 `dsh plugin add` 安装
- [x] `engines.dsh` 声明兼容范围(`>=0.2.0-0`)
- [x] `keywords` 含 `dsh` / `dsh-plugin` / `deepseek-harness`
- [x] 双语 README,图标 `icon.svg`,MIT 许可证
- [x] `locale/zh.json` 与 `locale/en.json` 提供 `meta.title` / `meta.description`
- [x] 描述只写已实现的行为,限制写在独立的"限度"一节
- [ ] 发布到 npm(目录索引只收有 npm 版本号的插件)
- [x] 建 GitHub 仓库并推上去(`sxdeng-hepyrion/better-session-sidebar`)
- [x] 向上游目录提 PR(awesome-dsh-plugin#23401)

## 建议条目

分类:`Sessions & Messages` / `UI Enhancements` 里选一个,建议按主要用途放。

```markdown
- [sxdeng-hepyrion/better-session-sidebar](https://github.com/sxdeng-hepyrion/better-session-sidebar) - Sidebar session management for DSH: workspace groups are reordered by latest activity while the original order is snapshotted and restorable with `mode: manual`; a row menu can permanently delete a session, a Batch panel archives, unarchives or deletes all sessions of a workspace, and the finished-unread marker is repainted red.
```

英文描述写的是排序可还原、删除与批量操作、红点这三类实际行为;不要写成"三色状态圆点",那会与源码不符。

## 发布步骤

```sh
npm login
npm publish --access public
```

之后 `dsh plugin add better-session-sidebar` 任何人都能装,再向上游提 PR。

## 备注

- 市场端会读 `engines.dsh` 判断与宿主是否兼容;当前 `>=0.2.0-0` 在本机 0.2.2-rc.5 上判定为通过(宿主用 `includePrerelease: true` 判定)。
- 目录条目里的安装来源只接受已发布包或明确的 GitHub Release,本地目录安装只用于自测。
