# 城市轨道交通票价查询（metro-fare）

输一个公里数，就能查全国 46 个城市的普通地铁单程票要花多少钱，也能把几个城市拉到一起比价格、画折线图。全程离线运行，不联网。

## 能做什么

- **不填里程直接看票档表**：打开默认展示各城 2–10 元分别能坐多少公里，票价上下限和步长都可以自己改。点击表头可直接按城市、票档或最高票价排序；选了城市就只看选中的，没选就看全部。
- **单城查询与多城比价**：输入 0.01～500 公里（最多两位小数），单城模式会列出完整票档并标出当前档位；多城模式按从便宜到贵排序、高亮最低价并算出差价，也能按城市名排序。
- **折线图对比**：表格和折线图一键切换。不填里程画“票价 → 可乘里程”，填了里程画“里程 → 票价”，最多同时画 10 个城市。里程轴支持按比例或按固定公里刻度，也支持动态对比色；鼠标悬停会显示十字光标、各城数值并高亮最近的曲线和图例，悬停图例双向高亮对应曲线，改刻度或增删城市时曲线平滑过渡。
- **顺手的小功能**：
  - 城市搜索支持空格或逗号隔开多个关键词，一次筛出几个城市勾选。
  - 勾选好城市后可以存成「城市组」，支持载入、重命名和删除（保存在本地浏览器 `localStorage` 中）。
  - 右上角支持亮色 / 暗色主题切换（默认暗色）。
  - 可查看每座城市的计价规则和来源，支持导出带 UTF-8 BOM 的 CSV（Excel 直接打开不乱码）。
- **天津按站数计价**：天津市区地铁按站数算不按公里算，表里直接标「站数计价」。

## 数据说明

- 收录 46 座城市、362 个票档，原始表在根目录的 [`地铁票价对比.csv`](地铁票价对比.csv)，程序读取结构化后的 `src/fares.json`。
- **「上海」与「上海·旧」并排保留**：2026-12-01 起实施的调价规则现在直接显示为「上海」（0–4 公里 3 元，之后按 4、4、4、7、7、10、10 公里加 1 元，50 公里以上每 15 公里加 1 元；磁浮、金山铁路和市域线除外），原来的规则改名为「上海·旧」放在旁边，方便对比。
- **计价边界**：全部按百分之一公里整数计算，刚好到分界点按当前档算，多出 0.01 公里才进下一档。除沈阳按政策 7 元封顶、天津按站数计价外，其余城市超出已列票档后按规则中的续程阶梯继续外推。
- **计价范围**：按普通地铁成人单程票计算，不含折扣、换乘优惠以及机场线、磁浮、有轨电车等另行计价线路。各城原始链接保留在数据文件和导出 CSV 中。

## 怎么用和怎么编译

项目基于 **Go + [MyGo](https://github.com/egoist/mygo)** 打包，同时产出三种版本：

- **离线网页**：`release/index.html`，双击就能在浏览器里直接打开。
- **Windows 桌面版**：`release/地铁票价.exe`，单个可执行文件（约 8 MB），不用附带额外的 DLL，系统有 WebView2 就能跑；增量编译只要 4 秒左右。
- **Android 版**：`release/地铁票价.apk`（`arm64-v8a`，要求 Android 8.0 / API 26 及以上）。

### 环境要求

- **Node.js >= 22.12.0**：用来生成单文件离线网页和跑前端测试。
- **Go**（开启 `GOTOOLCHAIN=auto`，项目会自动拉取 `go 1.27.3`）：用来编译桌面端和 Android 端。
- **Windows 桌面端**：系统需有 Microsoft Edge WebView2 Runtime（Windows 11 自带）。
- **Android 端**（可选）：需要 JDK 17 或 21、Android SDK 与 Android NDK。

### 常用命令

```bash
# 检查 Go / MyGo / WebView2 / Android 环境
npm run doctor

# 网页版开发预览（http://127.0.0.1:4173）或生成离线单文件
npm run web:dev
npm run web

# Windows 桌面端开发、打包单文件 exe 或生成安装包
npm run desktop:dev
npm run desktop:build
npm run desktop:installer

# Android 环境检查、真机/模拟器调试、打包 APK
npm run android:doctor
npm run android:dev
npm run android:build

# Windows 下一次性打包网页 + 桌面端 + Android（可加 -DesktopOnly 或 -SkipAndroid）
npm run package
```

Android 打包默认使用 debug 密钥签名；正式发版可在 `mygo.json` 中配置 `android.keystore`，通过环境变量 `MYGO_ANDROID_KEYSTORE_PASSWORD`（及可选 `MYGO_ANDROID_KEY_PASSWORD`）传入密码。

### 运行测试

```bash
npm test                     # 前端计价引擎测试（111 条，含 CSV SHA-256 校验、全票档、公式转义与版本一致性校验）
npm run go:test              # Go 计价引擎与应用入口安全限制测试
node tests/ui-smoke.cjs      # Playwright 离线网页回归测试（需先执行 npm run web）
node tests/native-smoke.cjs  # 通过 WebView2 CDP 实测编译后的 Windows exe
```

跑 Playwright 测试时，可以通过 `PLAYWRIGHT_PATH` 指定 Playwright 模块位置，通过 `QA_DIR` 指定截图输出目录。

## 项目目录

```text
src/            前端页面、样式、计价引擎与 46 城票价数据（fares.json）
internal/fare/  Go 版计价引擎及测试（与前端规则一致）
main.go         MyGo 桌面/移动端入口与外部链接安全限制
mygo.json       MyGo 打包配置
resources/      应用图标
scripts/        网页组装与各平台打包脚本
tests/          单元测试、网页回归与桌面端实测脚本
docs/           票价总表、矩阵、排名与逐城规则文档
release/        打包输出目录
```

## 版本号规则

采用三段式版本号（`major.minor.patch`）：常规更新只递增最后一位 `patch`，`minor` 与 `major` 变更需先确认；不在同一版本号下重复发版。每次升版同步更新 `package.json`、`mygo.json`（含 Android `versionCode` 递增）、`main.go`、`src/fares.json` 与 `release/README.md`。

## 开源协议

本项目采用 [GNU Affero General Public License v3.0 (AGPL-3.0)](LICENSE) 开源。修改、再分发或基于修改版提供网络服务时，需按协议开放对应源码；如需闭源商业授权，请联系作者（GuestRyan）。
