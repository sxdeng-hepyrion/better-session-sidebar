# better-session-sidebar

给 DSH 侧栏补两处会话管理:工作区可以按"最近活动"排序(原来的顺序会被完整保留,随时可还原),每条会话左边都有一个状态格标记。

## 一、按活动给工作区排序,但不覆盖原顺序

侧栏的工作区分组直接按宿主的工作区持久顺序渲染,"最近更新"只作用于组内的会话。插件在宿主侧订阅会话事件,把"刚有活动的会话"所属工作区移到顺序最前。

关键在于它**不丢掉你原来的顺序**:

- 第一次真正重排之前,插件把当时的工作区顺序存成快照(`$DSH_HOME/better-session-sidebar/order.json`);
- 之后无论重排多少次,快照都不会被覆盖;
- 把 `mode` 设成 `manual` 重启一次,插件按快照把顺序原样写回去,并且不再按活动重排。

也就是说,"手动排序"这条路还在,只是现在多了一个按活动的模式,而切换回来是无损的。

## 二、状态标记:会话行里的状态点改成红色

会话行标题前的状态格由宿主渲染:运行中是转动的 spinner,跑完未读是一个绿色圆点,等待审批/计划待审/待回答是对应的圆点,空闲留空。

插件把会话行里除运行中 spinner 之外的状态点都染成红色。规则只作用于侧栏会话行(用行的 `data-row-key="session:<id>"` 定位,旧宿主结构用生成的 `sessionRow` 类名兜底),因为宿主在文件卡片、工具调用等地方也使用同样的 `data-state` 状态点。做法是一条样式,细节是被两次失败逼出来的——

- 宿主那颗点用 `background` 的背景图画出圆形,而且 `data-state` 不止一层(外层容器也带),所以第一次只改 `background-color` 的结果是"红方块里嵌一颗绿点"。
- 现在同时重置 `background`/`background-image`、给每层加圆角并固定为 14px,连伪元素和子元素一起覆盖。

空闲行不加任何标点(之前那版灰点去掉了),所以没打开过的会话保持空白。宿主以后改这些元素的结构,这条样式可能失效——失效时的表现是回到宿主原来的颜色,不会影响其他界面。

## 三、删除与批量处理

会话右键菜单里多一项「永久删除会话」:第一次点变成红色的「再点一次确认删除」,第二次才执行。宿主没有删除接口,所以删除是插件自己做的:先过同源校验,拒绝正在运行的会话,再从持久化快照拿到日志目录、校验它确实位于 `$DSH_HOME/sessions/<项目>/<会话>` 这一层,才删目录,最后清掉它的归档与置顶记录。

侧栏底部还有一个「批量」按钮,打开后按工作区列出会话数量,每个工作区可以「全部归档」「全部取消归档」「全部删除」。删除同样跳过正在运行的会话,并把失败条数报回来。

删除后不会刷新页面(之前那一下 `location.reload()` 就是你看到的"闪一下像重启"),列表里的那一行会在下一次自然刷新时消失;批量面板底部有「刷新页面」按钮,需要立刻同步时点它。

## 配置

在 profile 的 `cordis.patch.yml` 里覆盖 `better-session-sidebar` 行的 `config`:

```yaml
- id: better-session-sidebar
  config:
    mode: activity      # activity: 按活动排序;manual: 按快照还原并停止重排
    debounceMs: 4000
    features:           # 逐项开关,不写就是全开
      ordering: true    # 按活动给工作区排序
      delete: true      # 会话右键「永久删除会话」
      batch: true       # 侧栏底部「批量」按钮
      redMarker: true   # 跑完未读的圆点染红
```

关掉某一项不需要卸载插件,也不用禁用整个插件:改这个 `features` 里对应的布尔值即可。宿主侧改动(排序、删除、批量)在插件重新加载后生效——保存后若没有自动热重载,重启一次 DSH;浏览器侧的开关(`delete`/`batch`/`redMarker`)是页面加载时向宿主读取的,改完刷新页面即可。

想整体停用但保留安装:在「插件」页把 `better-session-sidebar` 关掉(dsh-market 会往 `cordis.patch.yml` 写一条 `- id: better-session-sidebar` + `disabled: true`),配置与顺序快照都留着,重新启用即恢复。真正的卸载才需要「移除插件」。

状态文件:`$DSH_HOME/better-session-sidebar/order.json`,存 `mode` 和 `manualOrder`。删掉它等价于"重新开始":下次启动会以当时的顺序作为新快照。

## 限制

- 只有会话产生新的持久事件时才重排;单纯打开一个旧会话不产生事件。
- 快照是"插件第一次重排前"的顺序。若你在此之后手动拖拽过,快照不会跟着变,`manual` 还原的是快照而不是你最新的拖拽结果。
- 红色状态点靠样式覆盖宿主的 `data-state` 圆点,并用会话行的 `data-row-key="session:<id>"` 属性限定范围,旧宿主结构用宿主 CSS module 生成的 `sessionRow` 类名兜底。宿主哪天两者都改,这条覆盖会静默失效(状态点退回宿主颜色),不影响其他功能。
- 空闲的灰点不区分"打开过"和"从未运行"——这两者在宿主状态里是同一个,你描述的口径正好也是"点进去后也是灰",所以一致。
- 运行中的 spinner 保持宿主原样。要它变红只需再加一条 `[class*="sessionRow"] [data-state="ongoing"] { color: #e5484d !important }`,但那是动画描边,改法不同,需要时再说。
- 圆点的尺寸、颜色、透明度与红点色值写在 `client.js` 顶部的 `DOT_PX` / `DOT_COLOR` / `DOT_OPACITY` / `UNREAD_DOT_COLOR`。

## 安装

本地目录:DSH 的「插件」→「添加插件」→ 选择本目录;或 `plugin_manager` 的 `install_bundle` 指向本目录。包已具备 npm 发布条件,但尚未发布;发布后可用 `dsh plugin add better-session-sidebar` 安装。

宿主部分装好即生效,浏览器部分需要刷新一次页面。

## 实现

- `index.js` — 宿主半:等 `workspaceRegistry`,读状态文件,订阅 `session/event`,去抖后 `insertBefore(workspaceId, 当前第一个工作区)`;`manual` 模式下按快照逐条 `insertBefore(id)` 追加回原位。
- `client.js` — 浏览器半:向 `sidebar.session.row.leading` 注册一个红点。
- `test/` — 排序与快照决策的单元测试。

## 许可证

MIT
