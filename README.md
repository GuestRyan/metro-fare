# 城市轨道交通票价查询软件（metro-fare）

输入公里数，查询一座城市或比较多座城市的**普通成人单程票规则价格**。软件在离线环境下运行，不依赖网络请求。

## 功能

- **票价—里程矩阵**：里程留空时展示各城市 2–10 元票档对应的可乘里程上限，票档上下限与刻度间隔（默认 1 元）都可以自定义。选中的城市会优先显示，未选择时展示全部城市；天津按站数计价并单独标注。
- **绘图对比**：结果区可以在“表格”和“折线图”之间切换。里程留空时折线图显示“票价 → 可乘里程”（横轴按当前票价刻度），填写里程后显示“里程 → 票价”；里程轴支持“按比例刻度”和“按数值刻度”（数值间隔默认 10 公里）。折线图最多同时绘制 10 座城市，可选“动态对比色”按色环均匀分配更高对比度的颜色。鼠标悬停时显示十字光标并吸附到最近采样点，列出各城市数值；靠近某条曲线时高亮该城市及其图例，并显示 XY 坐标。
- **明暗主题**：顶栏提供亮色和暗色切换，默认使用暗色主题，表格、表单与折线图配色同步切换。
- **单城查询**：输入里程后显示票价、适用区间和完整票档表，并高亮当前所在档位。
- **多城对比**：一次输入里程即可按票价从低到高排序，最低价行高亮，也支持按城市名称排序。城市搜索框支持用空格或逗号分隔多个关键词，方便同时勾选多座城市。
- **城市组**：可将当前勾选的城市命名保存为城市组，支持载入、重命名和删除，数据保存在本地浏览器的 `localStorage` 中。
- **规则与来源**：每座城市展示计价规则原文、适用备注与来源说明。
- **CSV 导出**：导出带 UTF-8 BOM 的表格文件，包含适用区间、数据依据、规则摘要、来源网址、整理日期与适用说明。
- **站数票制**：天津按站数计价，程序会明确提示不支持里程换算，避免输出错误金额。

## 数据

目前收录 46 座城市、362 个票档，全部保存在 `src/fares.json` 中。基础数据来自根目录的《地铁票价对比.csv》；「上海（涨价后）」作为独立行 `city-46` 单独收录，标注为人工补录并保留现行上海规则。

数据文件记录了完整的溯源字段：

- `meta.inputSha256` 保存当前 `地铁票价对比.csv` 的 SHA-256（`00192e9ef8562261027b5f268af85ee6804df73a54eed497f771d6df71515341`），单元测试会核对该值。
- 本轮已修正 CSV 与 `src/fares.json` 中 6 处内部数值问题：温州、金华、台州的最高票价可乘里程分别为 72、88、52 公里；石家庄、徐州、南通的最大阶梯跨度分别为 10、20、20 公里。
- 每座城市都包含 `rule`（政策原文）、`scope`（排除项说明）、`note`、`region`、`sources` 与 `audit`。
- 来源文字统一写作「从发改委或地铁公司官网获取」，不代表外部网址内容已经全部逐条自动校验。

适用说明（`meta.scope` / `meta.disclaimer`）：仅计算普通成人单程票规则价格，不包含折扣、换乘补贴和另行计价服务，也不代表具体线路可达性、政策最新效力或实时售票价格。

### 上海（涨价后）说明

「上海（涨价后）」按《调整后的轨道交通票价》公告补录（2026-12-01 生效），规则为：起乘价 3 元（0–4 公里）；后续按 4、4、4、7、7、10、10 公里递增 1 元；50 公里以上每 15 公里加 1 元。磁浮线、金山铁路、市域机场线及后续开通的市域线不在该次调整范围内。该行在 `src/fares.json` 中以 `audit.status = "manual"` 标记，来源哈希为公告截图 SHA-256（`0f75be3f16e3506d94363413a00e27e2258bcd3b2f06c468b8007af31943d975`）。

## 架构

项目使用 **Go + MyGo** 作为桌面端与 Android 端运行外壳，计价引擎与界面文件分开存放：

```text
src/fare-engine.cjs     前端纯函数计价模块（UMD），可在 Node 中直接测试
src/fares.json          46 座城市结构化票价数据
src/app.js              前端交互脚本（所有动态 HTML 插值都经过 escapeHtml）
src/styles.css          亮色/暗色主题与响应式样式
src/index.html          包含 __STYLES__ / __DATA__ / __ENGINE__ / __APP__ 占位符的模板
scripts/web.mjs         将样式、数据、引擎与脚本组装为单文件离线网页
internal/fare/          Go 计价引擎及测试，与前端计算结果保持一致
main.go                 MyGo 应用入口、绑定服务与导航安全检查
mygo.json               MyGo 构建与打包配置（Windows 与 Android minSdk 26）
resources/              应用图标（icon.png / icon.ico）
```

`src/fare-engine.cjs` 与 `internal/fare/` 都提供 7 个核心函数/方法（Go 端首字母大写）：

| 函数 | 说明 |
| --- | --- |
| `parseDistance(value)` | 解析里程，限定 0.01～500 公里，转为百分之一公里整数 |
| `validateCity(city)` | 校验城市票档的里程与票价严格递增，以及封顶价不低于已列票价 |
| `calculate(city, input)` | 计算单城票价，返回 `kind`、`fare`、适用区间与 `extended` 标记 |
| `compare(cities, input, order)` | 多城对比排序，不适用城市排在末尾 |
| `interval(result)` | 生成适用区间文本，如 `6 < 里程 <= 12 公里` |
| `csvCell(value)` | 转义 CSV 单元格并对公式开头字符加 `'` 前缀 |
| `toCsv(rows, km, checkedOn)` | 生成带 UTF-8 BOM 的 CSV 内容 |

### 计价规则

计价过程全程使用百分之一公里整数运算（`Math.round(km * 100)`，Go 端使用 `int64`），避免浮点数误差。三种票制分别处理：

| 票制 | 城市数 | 行为 |
| --- | --- | --- |
| `distance` + `stepKm` | 44 | 超出已列票档后每 `stepKm` 公里加 1 元 |
| `distance` + `capFare` | 1（沈阳） | 按政策封顶价计算 |
| `stations` | 1（天津） | 按站数计价，里程查询返回 `unsupported` |

边界规则为：恰好到达分界点时仍按当前档计费，超过 0.01 公里才进入下一档。外推与封顶结果都会标记 `extended: true`，便于界面区分政策档位与外推区间。

## 构建与编译速度

使用 Go 1.27.3（本地 `go` 在 `GOTOOLCHAIN=auto` 下自动获取）和 `github.com/egoist/mygo@v1.0.0-beta.16` 后，实测构建速度如下（同一台 Windows 开发机）：

| 目标 | 首次编译 | 增量编译 | 产物 |
| --- | --- | --- | --- |
| 离线网页 | < 1 秒 | < 1 秒 | `release/web/index.html` |
| Windows x64 单文件程序 | 约 23.7 秒 | 约 4.1 秒 | `release/windows/里程票价查询.exe`（约 7.9 MB，无附加 DLL） |
| Android arm64 APK | 首次拉取 Gradle 依赖较慢 | 约 1 分 20 秒 | `release/android/地铁票价对比.apk`（约 11.4 MB，`minSdk 26`） |

## 开发与打包

运行环境要求：

- Node.js >= 22.12.0（用于构建离线网页与运行前端测试）
- Go（启用 `GOTOOLCHAIN=auto`，项目声明 `go 1.27.3`）
- Windows 桌面端需要系统已安装 WebView2 Runtime
- Android 构建需要 JDK 17 或 21、Android SDK 和 Android NDK

常用命令：

```bash
npm run doctor              # 检查 Go / MyGo / WebView2 / Android 工具链
npm test                    # 运行前端计价引擎测试（110 条断言）
npm run go:test             # 运行 Go 计价引擎与应用入口测试
npm run web                 # 生成单文件离线网页 release/web/index.html
npm run web:dev             # 启动本地网页预览服务 http://127.0.0.1:4173
```

Windows 桌面端：

```bash
npm run desktop:dev         # 启动桌面端开发模式
npm run desktop:build       # 生成单文件 release/windows/里程票价查询.exe（跳过 NSIS 安装包）
npm run desktop:installer   # 同时生成 NSIS 安装包
```

Android 端：

```bash
npm run android:doctor      # 检查 Android 工具链（JDK 17/21、SDK、NDK 与 MyGo 环境）
npm run android:dev         # 推送到设备或模拟器调试
npm run android:build       # 生成 arm64 APK 并发布到 release/android/地铁票价对比.apk
```

一键打包全部产物：

```bash
npm run package
powershell -ExecutionPolicy Bypass -File scripts/package-all.ps1 -DesktopOnly
powershell -ExecutionPolicy Bypass -File scripts/package-all.ps1 -SkipAndroid
```

Android 正式签名需要在 `mygo.json` 中配置 `android.keystore` 路径，并通过环境变量 `MYGO_ANDROID_KEYSTORE_PASSWORD`（以及可选的 `MYGO_ANDROID_KEY_PASSWORD`）传入密码；未配置时 MyGo 默认使用 debug 密钥签名。脚本也兼容通过 `METRO_FARE_ANDROID_KEYSTORE`、`METRO_FARE_ANDROID_STORE_PASSWORD` 与 `METRO_FARE_ANDROID_KEY_PASSWORD` 传入密码并提示补齐配置。

## 测试

- `npm test` 运行 `tests/fare-engine.test.cjs`（110 条 `node:test` 断言），覆盖 CSV SHA-256 核对、362 个票档与 `upTo + 0.01` 进位检查、1～500 公里单调性、排序稳定性、CSV 公式注入转义和坏数据拒绝。
- `npm run go:test` 运行 `go test ./...`，验证 Go 端计价引擎与应用入口 URL 检查，确认 46 座城市、362 个票档及特殊规则与前端完全一致。
- `node tests/ui-smoke.cjs` 使用 Playwright 和 Edge 对 `release/web/index.html` 运行页面回归检查（可通过 `PLAYWRIGHT_PATH` 和 `QA_DIR` 指定模块路径与输出目录）。
- `node tests/native-smoke.cjs` 通过 WebView2 CDP 启动 `release/windows/里程票价查询.exe`，检查原生调用、页面功能与外部链接安全限制。

## 安全性

- 前端计价引擎与 Go 计价引擎均为纯内存计算，不发起网络请求，不使用 `eval`。
- 前端所有 `innerHTML` 插值都经过 `escapeHtml()` 转义（覆盖 `&` `<` `>` `"` `'` 五个字符）。
- CSV 导出对以 `=`、`+`、`-`、`@`、`\t`、`\r` 开头的内容添加 `'` 前缀，防止表格软件将其当作公式执行。
- Go 应用入口通过 `OnWillNavigate` 拦截非应用自身来源的顶层导航，通过 `SetWindowOpenHandler` 和 `AppService.OpenExternal` 仅允许 `http://` 与 `https://` 外部链接，拒绝 `javascript:` 等其他协议。

## 目录

```text
src/            前端计价引擎、数据与界面源文件
internal/fare/  Go 计价引擎与单元测试
resources/      应用图标
tests/          前端单元测试、页面回归脚本与桌面端实机测试脚本
scripts/        离线网页、桌面端、Android 端与一键打包脚本
docs/           数据对比、矩阵与统计说明文档
release/        发布产物目录
dist/           MyGo 编译输出目录（已忽略）
build/          临时构建与测试输出目录（已忽略）
```

## 许可

本项目基于 [GNU Affero General Public License v3.0 (AGPL-3.0)](LICENSE) 开源。任何修改、衍生分发或基于修改版本提供网络服务，均需按 AGPL-3.0 协议开放对应源代码；如需闭源商业授权，请联系作者（GuestRyan）。
