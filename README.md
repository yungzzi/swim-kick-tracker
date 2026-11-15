# Swim Kick Tracker · 自由泳打腿里程记录器

服务器版采用原生 HTML/CSS/JavaScript、FastAPI 和 SQLite。登录后，手机与电脑访问同一份记录。

支持训练录入与编辑、初始累计和调整、日/周/月/年分组、图表、最多 50 步服务器撤销、旧 JSON 迁移、业务数据导出、数据库备份与恢复。全部训练时间按北京时间显示和统计。

## 当前状态

Docker 镜像的构建、现有主机切换及换机流程见 [Docker 部署与换机](docs/Docker部署.md)。

- 本地开发版与服务器部署版本已实现；服务器实际验收与数据迁移状态见[验证记录](docs/验证记录.md)。
- 支持应用子路径：生产入口使用 `/swim-kick-tracker/`，HTTPS 根路径可以继续提供原静态网站；本机默认仍使用根路径。
- 单账号，由管理命令创建；没有开放注册。
- SQLite 是业务数据来源，浏览器不再保存一份独立的训练数据库。
- 同一地址响应式适配两端：手机使用卡片、底部导航和录入弹层；宽屏使用侧边导航、记录表格与并排图表。支持常用训练距离一键填入，改变窗口宽度会保留当前未提交表单。
- 旧 CLI、静态网页、`手机版/`、旧构建产物和旧虚拟环境已移除。旧源码由 Git 历史保留；本机旧数据归档见[恢复说明](docs/旧版与数据恢复说明.md)。**入口是运行后端后的 HTTP 地址，不能双击 `frontend/index.html` 使用。**
- 本机运行使用 `.venv/`，业务数据保存在 `data/`；这两处都不进入 Git。

## 本地运行（Windows PowerShell）

需要 Python 3.10–3.12；目标服务器使用 Ubuntu 24.04 自带的 Python 3.12。推荐为服务器版单独创建环境：

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt -c requirements.lock
.\.venv\Scripts\python.exe tools\run_local.py
```

已有开发环境时，也可双击 `启动服务器版.bat`。

需要预览生产的子路径布局时，运行 `.\.venv\Scripts\python.exe tools\run_local.py --base-path /swim-kick-tracker`，然后打开 `http://127.0.0.1:8000/swim-kick-tracker/`。应用来源 `SWIM_PUBLIC_URL` 与路径前缀 `SWIM_BASE_PATH` 独立配置；前者不包含路径。修改前缀不改变数据库目录和账号。

访问终端显示的 `http://127.0.0.1:8000`。首次本地启动会生成一个仅供本机使用的账号，登录信息在 **`data/local-login.txt`**，不会写入 Git 或发布包。它不是服务器部署账号。

端口占用时使用 `tools\run_local.py --port 8001`，并使用显示的新地址。启动器默认只监听本机回环地址。

修改本地密码：

```powershell
.\.venv\Scripts\python.exe -m backend.manage reset-password owner
```

密码通过终端交互输入，不写进命令历史。重置会撤销已登录会话；`local-login.txt` 中的旧密码随后不再有效。

## 手机局域网试用

电脑连接自己的手机热点，或两者连接同一可信 Wi-Fi。在电脑运行 `ipconfig`，找到实际 Wi-Fi 网卡的 IPv4，替换下面的示例地址：

```powershell
.\.venv\Scripts\python.exe tools\run_local.py --lan-ip 192.168.43.123 --port 8001
```

也可运行 `.\启动服务器版.bat --lan-ip 192.168.43.123 --port 8001`。手机打开终端显示的 `http://电脑IP:8001/`，用 `data/local-login.txt` 中的账号登录。电脑也可使用同一地址。手机上不能用 `127.0.0.1` 访问电脑。

此模式只监听指定网卡地址，接受 RFC 1918 私有 IPv4；不会自动绑定所有网卡。默认不启用，公网 HTTP 仍被拒绝，登录、Host、Origin 和 CSRF 校验继续生效。若 Windows 防火墙阻止访问，按需为该网卡地址、端口和手机来源添加临时入站规则，结束后删除规则；不要关闭整个防火墙。

HTTP 仅供自己的热点或可信局域网临时试用。手机使用真实账号和同一份 SQLite，增删改会直接保存；不是演示数据。试用结束按 Ctrl+C 停止该进程。热点 IP 改变后需用新地址重新启动；正式部署使用 HTTPS。若同时保留本机服务，请给局域网试用使用不同端口，例如 8001。

## 迁移旧记录

登录 → 数据 → 导入 JSON 备份 → 核对条数、累计、日期范围和类型 → 勾选替换确认。

- **后续部署使用当前新版的最新 JSON 导出**，包含升级后新增的记录。`data/deployment/` 可保存迁移快照；本机继续录入后，部署前需重新导出。数据不会随 Git 推送或源码发布包上传。
- 兼容旧网页版导出的 `records`，以及命令行版的 `logs`。
- 本机旧文件已归档到 `data/legacy-recovery/`，只用于历史核对，不作为部署迁移源。
- “初始累计”单独标记，计入总距离但不增加训练次数。
- 旧 CLI 的负数更正保留为“里程调整”。累计不一致、日期无效、重复 ID 或超限文件会拒绝导入，不静默丢弃记录。
- Via 中是否另有未迁移记录仍未知。恢复前保留 Via 应用数据、旧 HTML 和已经导出的文件，见[旧版与数据恢复说明](docs/旧版与数据恢复说明.md)。
- 文件最多 2 MB，最多 5000 条。导入为整体替换，导入前自动做数据库备份，也可以撤销。

## 测试

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt -c requirements.lock
.\.venv\Scripts\python.exe -m pytest -q
node tools\browser_smoke.js
```

子路径浏览器回归：在 PowerShell 设置 `$env:SWIM_TEST_BASE_PATH='/swim-kick-tracker'` 后运行同一脚本，完成后用 `Remove-Item Env:SWIM_TEST_BASE_PATH` 清除该测试变量。

浏览器测试需要 Node.js、Chrome/Edge 和 `playwright-core`。脚本优先使用已安装模块，并兼容 Codex 自带的测试运行时；其他环境可设置 `PLAYWRIGHT_MODULE` 和 `BROWSER_EXECUTABLE`。它自行启动本机临时服务，使用独立临时数据库，结束后关闭，不读写个人 `data/`。

Windows 上运行测试时，执行环境需要允许 Python 的本机回环连接。某些沙箱会阻断 asyncio 创建 socket，这与应用的远程网络访问无关。

完整版本锁定在 `requirements.lock`；运行依赖与测试依赖分别在 `requirements.txt`、`requirements-dev.txt`。锁文件用作 constraints，不会把全部测试包装入生产环境。

## 工程导航

| 位置 | 内容 |
|---|---|
| `frontend/` | 新版页面、样式、浏览器端状态和 API 调用 |
| `backend/` | 配置、鉴权、数据模型、SQLite、接口、统计和管理命令 |
| `tests/` | 后端测试与浏览器测试的临时服务 |
| `tools/browser_smoke.js` | 浏览器端到端验证 |
| `deploy/` | Nginx、systemd、定时备份和 IP 证书续期模板 |
| `data/` | 本机数据库、账号信息和备份，忽略提交 |
| `.venv/` | 本机开发环境，忽略提交；首次运行时按上面的步骤创建 |
| `docs/` | 工程说明、部署步骤、教学路线和验收记录 |

- [日常使用说明](使用说明.md)
- [工程说明](docs/工程说明.md)
- [手动部署图文手册（无 Docker）](docs/部署说明.md)：区分 Windows 与服务器操作，首次按第 1–10 章执行；后续更新、回滚与排障在第 11–12 章。
- [后续教学路线](docs/后续教学路线.md)
- [验证记录](docs/验证记录.md)

Git 功能分支采用 `codex/...`，完成验证后使用 `git merge --no-ff` 合并到 `main`，保留合并节点。`v2.1-web-legacy` 保存了本次升级前的基线。数据库及备份不进入 Git，回滚代码不会回滚数据。

`artifacts/` 和 `test-results/` 分别由打包和浏览器测试按需生成，不是运行必需目录；可以在使用后删除。Python 缓存同样可以重新生成。源码目录仅保留当前服务器版及其测试、部署和维护工具。
