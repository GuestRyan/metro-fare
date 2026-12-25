# 城市轨道交通票价查询软件（metro-fare）

输入公里数，查询一座城市或比较多座城市的**普通成人单程票规则价格**。纯离线运行，无网络请求。

## 功能

- **票价—里程矩阵**：里程留空时直接展示各城市 2–10 元票档对应的可乘里程上限，票档上下限与刻度间隔（默认 1 元）均可自定义；选中的城市优先，未选择时展示全部城市。天津标注“站数计价”。
- **绘图对比**：结果区可切换“表格 / 折线图”。里程留空时折线图为“票价 → 可乘里程”（横轴按当前票价刻度），填写里程后为“里程 → 票价”；里程轴可选“按比例刻度”或“按数值刻度”（数值间隔默认 10 公里），折线带数据点、暗色主题下使用高对比配色。折线图最多绘制 10 座城市，可选“动态对比色”按色环均匀分配高对比度颜色（默认静态配色）；超过上限的城市与按站数计价的城市以文字说明，不绘制误导曲线。折线图支持十字光标：鼠标悬停自动吸附最近采样点，显示该点各城市数值；靠近某条折线时高亮该城市（其余曲线淡化）并同步显示其 XY 坐标。
- **明暗主题**：顶栏一键切换亮色/暗色主题，表格、表单与折线图配色同步切换。
- **单城查询**：输入里程，给出票价、命中区间与完整票档表（当前档位高亮）。
- **多城对比**：一次输入，按票价从低到高排序，最低价行高亮；也可按城市名排序。城市搜索支持空格或逗号分隔的多个关键词，一次筛出多座城市勾选对比。
- **城市组**：把当前勾选的若干城市命名保存为城市组，支持载入、重命名与删除，组合持久化在本机浏览器 localStorage 中。
- **公里数值刻度**：矩阵折线图纵轴为可乘里程（公里），切换“按数值刻度”后按设定间隔（默认 10 公里）整点铺开；里程折线图横轴数值刻度同样按间隔整点显示。
- **规则与来源**：每城展示政策原文、排除项与来源说明；原始网址保留在数据文件和导出结果中。
- **CSV 导出**：导出带 BOM 的 UTF-8 表格，含命中区间、数据依据、规则摘要、来源网址、整理日期与适用说明。
- **站数票制**：天津按站数计价，明确拒绝里程换算，不给出错误数字。

## 数据

46 座城市、362 个票档，全部来自 `src/fares.json`。原始数据为根目录《地铁票价对比.csv》；另按用户提供的公告补录「上海（涨价后）」独立行，标注为人工补录且不覆盖现行上海规则。

数据带完整溯源结构：

- `meta.inputSha256`：原始 CSV 的 SHA-256，测试中有对应断言——改数据必须能追溯到具体 CSV 版本。
- 每城均有 `rule`（政策原文）、`scope`（排除项）、`note`、`region`、`sources`、`audit`。
- 来源文字统一为「从发改委或地铁公司官网获取」，**不意味着各网址内容已独立验证**。

测算边界（`meta.scope` / `meta.disclaimer`）：只收录成人单程票规则，不计算折扣、换乘补贴和另行计价服务；不代表线路可达、政策仍有效或实时售票报价。

## 架构

壳/核分离，计价引擎与 UI 完全解耦：

```text
src/fare-engine.cjs   纯函数 UMD 模块，无 DOM 依赖，可在 Node 中完整测试
src/fares.json        46 城结构化票价数据
src/app.js            UI 薄壳（innerHTML 渲染，全部插值过 escapeHtml）
src/index.html        三个 __DATA__ / __ENGINE__ / __APP__ 占位符
scripts/web.mjs       把三个源文件组装成单文件离线网页
src-tauri/            Tauri 2 壳（Windows NSIS + Android APK）
```

`src/fare-engine.cjs` 导出 7 个函数：

| 函数 | 作用 |
| --- | --- |
| `parseDistance(value)` | 解析里程，限制 0.01～500 km，返回百分之一公里整数精度 |
| `validateCity(city)` | 数据防线：票档里程与票价双严格递增、封顶价不小于已列票价 |
| `calculate(city, input)` | 单城计价，返回 `kind` / `fare` / 命中区间 / `extended` 标记 |
| `compare(cities, input, order)` | 多城对比排序（票价优先，不适用者沉尾） |
| `interval(result)` | 命中区间文案，如 `6 < 里程 <= 12 公里` |
| `csvCell(value)` | CSV 单元格转义，含公式注入防护 |
| `toCsv(rows, km, checkedOn)` | 生成带 BOM 的导出表格 |

### 计价规则

票价计算**全程使用百分之一公里整数运算**（`Math.round(km * 100)`），规避浮点误差。三种票制分流：

| 票制 | 城市数 | 行为 |
| --- | --- | --- |
| `distance` + `stepKm` | 44 | 超出已列票档后按每 `stepKm` 公里 +1 元递推 |
| `distance` + `capFare` | 1 | 政策性封顶（仅 CSV 标记为「是」的才启用） |
| `stations` | 1（天津） | 按站数计价，里程查询直接返回 `unsupported` |

边界语义：**恰好到分界点仍用该档，多出 0.01 公里才进下一档**（与「6 公里(含)内 3 元」的惯例一致）。

递推与封顶结果都标记 `extended: true`，UI 因此能区分「政策内」与「推算外延」，不把推测伪装成政策。

## 开发

需要 Node.js >= 22.12.0。

```bash
npm ci
npm test                                       # 110 个 node:test 断言
node scripts/web.mjs --serve                   # 开发服务器 http://127.0.0.1:4173
node scripts/web.mjs                           # 生成单文件离线网页到 release/web
```

Windows 桌面构建（需 Rust + Windows C/C++ 工具链 + WebView2）：

```bash
npm run desktop:build       # NSIS 安装包
npm run desktop:dev         # 开发模式
```

Android 构建：

```bash
npm run android:doctor      # 环境检查
npm run android:build       # aarch64 APK
```

页面回归测试需要 Playwright 和 Edge：

```bash
node tests/ui-smoke.cjs                        # 需先构建 release/web
PLAYWRIGHT_PATH=<模块目录> node tests/ui-smoke.cjs
QA_DIR=<输出目录> node tests/ui-smoke.cjs
```

## 测试

`tests/fare-engine.test.cjs` 是 110 个 `node:test` 断言，覆盖：

- 原始 CSV SHA-256 溯源断言，人工补录行单独核对公告截图 SHA-256；
- 全量票档端点逐一验证 + `upTo + 0.01` 进位验证（362 个票档全部）；
- 1→500 km 票价单调不减；
- 排序稳定性（不适用城市沉尾）；
- CSV 公式注入防护（以 `=` `+` `-` `@` `\t` `\r` 开头的内容加 `'` 前缀）；
- 坏票档数据被 `validateCity` 拒绝。

另有 `tests/ui-smoke.cjs`（Playwright + Edge，file:// 入口）与 `tests/ui-cases.cjs`（页面回归用例集，被 ui-smoke 引用）。

## 安全性

- 计价引擎为纯函数，无 I/O、无网络、无 `eval`。
- UI 层所有 `innerHTML` 插值都过 `escapeHtml()`，覆盖 `&` `<` `>` `\"` `'` 五字符，`String(value ?? '')` 兜住 null/undefined。
- CSV 导出对 `=` `+` `-` `@` `\t` `\r` 开头的内容加 `'` 前缀，防止表格软件执行公式。
- Tauri capabilities 仅授予 `core:default`，CSP 为 `default-src 'self'`，禁止 shell / fs / network 访问。

## 目录

```text
src/            计价引擎、数据、UI 源文件
tests/          node:test 单元测试 + Playwright 页面回归
scripts/        构建、打包脚本
src-tauri/      Tauri 2 桌面 / Android 壳
release/        发布产物与说明
build/          构建临时目录（已忽略）
```

## 许可

本项目基于 [GNU Affero General Public License v3.0 (AGPL-3.0)](LICENSE) 开源。任何修改、衍生分发或基于修改版本提供网络服务，均需按 AGPL-3.0 协议开放对应源代码；如需闭源商业授权，请联系作者（GuestRyan）。

## 上海票价调整补录说明

「上海（涨价后）」按用户提供的《调整后的轨道交通票价》公告手工补录，规则为：起乘价 3 元、0–4 公里；后续按 4、4、4、7、7、10、10 公里递增 1 元；50 公里以上每 15 公里加 1 元。市域线票价保持不变，磁浮线、金山铁路、市域机场线及以后开通的市域线不在本次调整范围。原始 CSV 未收录该行，因此数据审计状态为 `manual`，来源哈希为公告截图 SHA-256（`0f75be3f16e3506d94363413a00e27e2258bcd3b2f06c468b8007af31943d975`），并与现行上海规则并列保留、不覆盖。
