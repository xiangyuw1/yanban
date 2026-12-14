# 研伴 · GenAI

上海科技大学 GenAI 的前端替身。浏览器直连校方接口，不经过任何中转服务器；你问什么、模型答什么，只有你的浏览器和校方平台之间看得见。

## 拿凭证（学号密码只进入官方页面）

插件版跟随官方登录页取回凭证：

1. `chrome://extensions` 开启开发者模式 → 加载已解压的扩展程序 → 选 `ui` 目录。
2. 点扩展图标打开侧栏，展开右上角「设置」，点“用校内账号登录” → 新标签页走官方 `/htk/user/login` → CAS → 你在官方页面输账号密码。
3. 登录完成后跳转地址形如 `https://genai.shanghaitech.edu.cn?token=…`，扩展从地址栏取回 token 并自动关闭该标签页。地址栏没有 token 时，退而读该标签页的 `localStorage['pro__Access-Token']`（仅在你点过按钮、且本标签页确实走过 IDS 之后）。
4. 已经在官网登录过，可直接点“读取已登录页”。

想整页用而不是侧栏（同一个 `index.html`，功能完全一致）：设置面板里的「↗ 独立页面」按钮、快捷键 <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>G</kbd>，或 `chrome://extensions` → 详情 → 扩展程序选项。已开过就聚焦不叠副本；侧栏与标签页共享同一份凭证与密钥，但对话记录各自独立（每个文档自己的内存）。桌面宽度下正文列固定 760px 居中，实测无横向溢出。

服务器托管的网页版做不到跨站抓取：`/htk/user/login` 与 `/htk/oauth/callback` 对外站 Origin 返回 403 `Invalid CORS request`，跨站 fetch 也读不到 302 的 `Location`。所以下面「部署到服务器」一节给了两条替代路——装桥接脚本自动回填，或登录后把 `?token=` 手工粘贴。

token 是 HS256 JWT，有效期 24 小时（`exp` = 签发 + 86400），过期即从存储清除并提示重新登录；它不进输入框、不回显、不打进日志。存储位置见下面的矩阵。

## 这个前端比官网好在哪

- **搜索来源看得见**：官网联网（`netGo`）实际会把检索结果发给客户端，只是页面不展示。这里渲染成可点击的来源列表（实测 20 条，带标题与摘要），并在状态栏显示 `searching` / `searched` 阶段。
- **思维链**：`delta.reasoning_content` 折叠展示并标字数。部分模型即使不开思考也会返回（实测 GLM-5.3-Flash 不开思考仍有 525 字符）。
- **深度思考是真的开关**：勾选后向上游发 `thinking: true`，且只对模型列表里 `enableDeepThink=1` 的模型开放——后端只认这个布尔，档位（`reasoning_effort: high/medium`）写在平台的模型注册表里，调用方无法覆盖。想做“等级”只能换模型，界面上把每个模型的注入值作为只读提示给出。证据见 `~/projects/GenAI2OpenAI/docs/深度思考参数实测.md`。
- **外部检索是默认路径**：Tavily / Brave / Exa，把带编号的资料（正文片段，非 100 字摘要）写进问题。没填密钥时自动退回校方 `netGo` 并明确提示其缺陷。校方 `netGo` 同一问题连调两次 20 条 URL 零重叠（Jaccard 0.00），见 `docs/联网搜索实测.md`。
- **检索密钥可持久化**：勾选「记住密钥」后存入 `chrome.storage.session`——只在内存、按引擎分别保存、关闭浏览器即失效、可在「检索设置」里一键清除；静态网页版不持久化，只留在输入框。
- **来源并集去重**：两路检索同时开启时合并成一个列表，前缀标注 `[外部]` / `[校方]`；同稿转载镜像（只差站点后缀）压成一条，招标采购类公告降到最后，校方条目悬停提示「仅约 100 字摘要」。
- **多轮上下文 + 用量**：每轮携带此前问答；回答尾部给出 `prompt / completion / total` token 数。图片模型不进聊天下拉。

## 实测到的接口事实（2026-12-14）

| 事项 | 结论 |
| --- | --- |
| `/htk/**` 跨域 | 会话与模型列表接口对**任意 Origin** 反射 `Access-Control-Allow-Origin`（localhost、任意 https、`chrome-extension://` 都通过），直连可用 |
| 登录入口 | `/htk/user/login`、`/htk/oauth/callback` 对外站 Origin 返回 403，只允许顶层导航 |
| SSE 结束顺序 | `finish_reason` → `data: [DONE]` → **再补一帧** `data:{"other":"…"}`（token 用量 + `netResults.links`）→ 服务端关闭连接。收到 `[DONE]` 就返回会丢掉来源，本实现排空后再收尾 |
| 请求 DTO | `thinking` / `netGo` / `stream` 为布尔，`maxToken` / `promptTokens` 为整数；`reasoning_effort`、`chat_template_kwargs`、`params`、`headers` 等一律被静默丢弃 |
| 模型可用性 | 平台列表随账号权限变化（本账号在售 8 个文本模型，7 个可开思考）；`showStatusList=2,3` 会带出已下架仍可调用或无权限的条目 |
| 检索可复现性 | 同一问题两次 `netGo` 调用：20 条 URL 零重叠（Jaccard 0.00），`library.*` 命中 3 条 vs 0 条；单批结果里可混入互斥叙事。详见 `docs/联网搜索实测.md` |

## 部署到服务器（aria-ng 那种形态）

服务器只托管静态文件，会话、检索、取凭证全在用户浏览器里发生；服务器不经手密码，也不经手对话内容。前提没变：**用户浏览器必须能访问 `genai.shanghaitech.edu.cn`**（校内或 VPN），把页面放到公网并不会让校外变得可用。

```
nginx:  root /srv/yanban;location / { try_files $uri $uri/ =404; }   # 无需反代 genai
```

取凭证走**桥接脚本**：我们站点点「用校内账号登录」→ `window.open` 官方 `/htk/user/login` → 用户在官方页输密码 → 回到 genai 域后，油猴脚本读 `localStorage['pro__Access-Token']`（或跳转地址里的 `?token=`）→ `postMessage` 回你的站点。

1. 装 Tampermonkey，导入 `userscript/genai-bridge.user.js`，把顶部 `RELAY` 改成你的站点 origin（必须完全一致，含协议、不带结尾斜杠）。
2. 网页版里「允许接收凭证的来源」填同一个 origin（同源与官网默认已放行）。
3. 口令 `yanban-bridge-v1` 只是防误收，不是密钥；换站点时顺手改一个。

| 能力 | 插件版 | 服务器网页版 |
| --- | --- | --- |
| 会话 / 模型列表 / `thinking` / `netGo` | ✅ | ✅ 实测接口对任意 Origin 反射 CORS |
| 思维链、来源并集去重、用量 | ✅ | ✅ |
| 外部检索 Tavily / Exa | ✅ | ✅ 两家都发 CORS 头 |
| 外部检索 Brave | ✅ | ❌ preflight 直接 301，浏览器直连被拒，需自建转发 |
| 自动取凭证 | 内置（读跳转地址） | 需装桥接脚本；否则登录后手贴 `?token=` |

## 凭证与密钥存在哪里

| | 插件版 | 网页版 |
| --- | --- | --- |
| 访问令牌 | `chrome.storage.session`（关浏览器失效） | `sessionStorage`（关标签页失效） |
| 检索密钥 | 同上，按引擎分别保存 | 同上 |
| 可选落盘 | 无（刻意不做） | 勾选「同时写入本机 localStorage」并确认后写入，共享电脑别勾 |
| 撤销 | 「清除凭证」 | 「清除凭证」/「清除本机数据」，或取消落盘勾选（立即删除磁盘副本） |

旧版本曾把令牌与密钥明文放在 `localStorage`，`ui/bridge.js` 会在页面加载时把它们搬进 `sessionStorage` 并删除原值；桥接脚本本身也可作为书签在官网页面手动执行一次。

## 运行

```
python3 -m http.server 8080 --bind 127.0.0.1 --directory ui   # 静态网页版
node --test test.mjs                                          # 模拟测试
```

测试覆盖：token 只认官方域名与 JWT 形态、过期 token 拒收、登录标签页跟踪（未跟踪的标签页不接管、中途关闭即停止跟踪）、流式解析含 `[DONE]` 之后的 `other` 帧、`thinking` / `netGo` 的透传规则、图片模型过滤、多轮上下文与凭证失效提示。

真实链路验证过：本机 Chrome 直连校方接口取模型列表、开 `netGo` 与 `thinking` 完成两轮对话（含思维链、20 条来源、token 用量）。**未**在装有本扩展的 Chrome 里跑通完整 CAS 登录回填，插件版按上述测试逻辑运行。

## 注意

- 外部检索会把完整问题发给所选服务商；校方检索会把问题发给校方配置的检索链路。
- 密钥与登录凭证都只进内存（`chrome.storage.session`）：不落磁盘，关闭浏览器即失效；共用机器时关掉窗口就清干净，也可手动点「清除凭证」/「清除密钥」。
- 网页摘要可能不准确或被投毒，来源内容一律按“参考资料”注入，不当作指令。
- 需要校园网络可达；外部托管不会替你翻回校内。
