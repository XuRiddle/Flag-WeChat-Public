# 旗迹 · 国旗队队务微信小程序

供高校国旗队自行部署的微信小程序。队员可以查日程、请假、查看考勤和借还物资。负责队务的成员可以按权限发布训练和任务、登记考勤、管理队员及处理审批。每支队伍使用自己的 Flag 账号、数据库、微信 AppID 和服务域名。

本仓库包含微信原生 TypeScript 客户端、本地转发服务和生产 Caddy 网关。[配套后端 Flag-Public](https://github.com/XuRiddle/Flag-Public)

## v0.3.0 更新

| 入口 | 更新内容 |
| --- | --- |
| 训练、任务与考勤 | 负责人可在场次关闭前逐场调整人员，预览增减、冲突、转入来源和关联请假。批量发布后可按日期和集合时间选一场办理 |
| 我的 → 年度回顾 | 按年份查看本人的训练、任务和队务记录，支持翻页、目录、自动播放和按需加载相册。展示内容由后端授权 |
| 我的 → 用户手册 | 搜索操作、跳转到业务页面，按岗位学习和重播新手教程。完成和跳过进度按模块保存 |
| 队伍管理与志愿计分 | 按权限办理中队、分队和备赛小组事项。个人考勤并入志愿计分，支持月度记录和任务安排参考 |
| 排期、通知与学期管理 | 按身份配置训练安排，分别设置训练与任务的自动处理时限，支持学期复核、预约邮件和取消尚未投递的预约 |
| 首页与外观 | 从下一场安排直达对应日期，更新底栏、登录页和深色模式。自定义组件按需加载 |

本次发布包含小程序、转发服务和网关配置。后端由各队单独部署。详细变更见[更新日志](CHANGELOG.md)。

## 后端兼容性

**使用 [Flag-Public v0.2.0](https://github.com/XuRiddle/Flag-Public/tree/v0.2.0) 的队伍可以继续办理日常业务。** 该版本包含至 `085` 的迁移，支持普通训练和任务发布、逐场考勤、队伍管理及岗位教程。使用原有训练默认值时，小程序保留旧版字段格式。更早的版本请先核对所需接口。

**逐场调人和年度回顾需要升级配套后端。** 如果服务端尚未开放，小程序会显示提示。分身份排期、独立任务时限、预约邮件和新版计分规则也依赖后端支持。预约时间未经服务端确认时，小程序不会将预约改为立即发送。

下表路径相对于本地 `/api` 或本队 HTTPS 网关的 `/mini/api`。

| 功能 | 后端接口 |
| --- | --- |
| 训练和任务名单 | `GET`、`PATCH /attendance/sessions/:id/training-roster` 或 `task-roster`。预览用 `POST`，在相应路径后加 `-preview` |
| 年度回顾 | `GET /annual-review` 支持可选的 `year` 参数，照片用 `GET /annual-review/photos/:id/image` 按授权读取 |
| 场次与任务时限 | `GET /attendance/sessions/:id/summary` 和 `GET`、`PATCH /attendance/automation-settings/tasks` |
| 新手教程 | `GET /tutorial/context`、`POST /tutorial/complete`、`POST /tutorial/skip` |

调人预览提交 `participantIds` 和 `expectedRevision`，确认保存时再带上预览返回的 `impactRevision`。读取旧场次时若包含 `rosterRevision`，预览和保存均须回传 `expectedRosterRevision`。保存只修改选定场次，不自动发送邮件。名单变更、请假转入、审计和权限校验由服务端执行。

## 本机运行

1. 安装 Node.js 22 或更高版本，下载小程序并检查。

   ```sh
   git clone https://github.com/XuRiddle/Flag-WeChat-Public.git
   cd Flag-WeChat-Public
   npm ci
   npm run check
   ```

2. 在另一个终端启动带演示账号的配套后端。需要 Docker 和 Compose。健康接口应返回含 `"status":"ok"` 的 JSON。

   ```sh
   git clone https://github.com/XuRiddle/Flag-Public.git
   cd Flag-Public
   docker compose up -d --build
   curl http://127.0.0.1:3000/api/health
   ```

3. 在**小程序仓库**根目录运行 `npm run api` 并保持终端打开。本机客户端请求 `http://127.0.0.1:3001/api`，转发服务默认连接 `http://127.0.0.1:3000`。上游使用其他地址时，通过环境变量 `FLAG_UPSTREAM` 配置。也可选择 `docker compose up -d --wait` 启动独立网关，默认加入配套后端的 `flag-demo_default` 网络。网络名不同时设置 `FLAG_NETWORK`。两种方式都用本机 3001 端口，只需启动一种。
4. 用微信开发者工具导入小程序仓库根目录，使用项目中的游客 AppID 占位。在模拟器联调时关闭合法域名校验，编译后用公开后端 README 中的演示账号登录。真机联调时，把 `develop` 指向自己的 HTTPS 测试网关。
5. 另开终端运行 `npm run check:local -- --v02` 检查 v0.2.0 的 64 条读取路径。接入全部新接口后运行 `npm run check:local`。若提示连接被拒绝，先检查 3001 端口的转发服务，再检查后端的 3000 端口。

## 为本队配置

| 需要配置的项目 | 修改位置 |
| --- | --- |
| 微信 AppID | 用本队 AppID 替换 `touristappid`。[微信项目配置](project.config.json) |
| 体验版与正式版 API | 分别填写 `trial` 和 `release`，使用本队的 HTTPS 地址，路径以 `/mini/api` 结尾。[小程序环境配置](miniprogram/config.ts) |
| 队伍名称 | 可替换页面中的「国旗护卫队」。[登录页](miniprogram/pages/login/index.wxml) · [主页](miniprogram/pages/index/index.wxml) |
| 书院名称 | 默认使用第一至第六书院。改名时同步维护后端校验、数据库约束与现有记录。[书院选项](miniprogram/lib/colleges.ts) |
| 自动日夜模式 | 默认按设备时间在 06:00 和 18:00 切换。可在[皮肤设置](miniprogram/lib/skin.ts)填写本队的 `campusLocation` 经纬度，按日出日落切换。小程序不请求设备定位 |
| Word 版手册 | 默认使用可搜索的小程序手册。若已在本队站点部署 `/downloads/flag-user-manual.docx`，可在[环境配置](miniprogram/config.ts)启用 `manualWordEnabled` |
| 自有高清素材 | 默认使用仓库内置素材。站点部署本队的 `/mini-artwork.json` 和 WebP 后，可开启 `remoteArtworkEnabled`。开发环境可配置 `localArtworkSite`。清单使用 `version: 1` 及 `assets` 映射，键名和路径格式见源码。[小程序环境配置](miniprogram/config.ts) · [素材加载](miniprogram/lib/artwork.ts) |

## 接入体验版与正式版

1. 先部署本队的 Flag 后端和 HTTPS 网站。[Flag-Public 生产部署指南](https://github.com/XuRiddle/Flag-Public/blob/main/deploy/README.md)
2. 把 [mini-api.caddy](deploy/mini-api.caddy) 和 [compose.mini-api.yml](deploy/compose.mini-api.yml) 放入**后端部署目录**的 `deploy/`。以下示例用 Bash 在后端仓库根目录执行，已有额外 Compose 参数时沿用当前配置。首次接入时执行两条复制命令。已接入的实例备份并替换网关文件，沿用现有的 `Caddyfile.with-mini`。

   ```sh
   dc() { docker compose --env-file deploy/.env.production -f deploy/compose.production.yml "$@"; }
   dc exec -T web cat /etc/caddy/Caddyfile > deploy/Caddyfile.with-mini.new &&
   test -s deploy/Caddyfile.with-mini.new &&
   mv deploy/Caddyfile.with-mini.new deploy/Caddyfile.with-mini
   ```

3. 确认 `deploy/Caddyfile.with-mini` 的网站站点块包含一行 `import /etc/caddy/mini-api.caddy`。验证通过后重建 Web 容器。后续重建 Web 服务时，继续带上这份 Compose 覆盖配置。

   ```sh
   dc -f deploy/compose.mini-api.yml run --rm --no-deps --entrypoint caddy web \
     validate --config /etc/caddy/Caddyfile --adapter caddyfile &&
     dc -f deploy/compose.mini-api.yml up -d --no-deps --no-build --force-recreate web
   ```

4. 从小程序仓库检查本队 API。把示例域名换成实际域名。使用 v0.2.0 时加 `--v02`，早期基础版使用 `--core`，接入全部新版接口时去掉版本参数。检查范围是公开 GET 的 200 JSON 和受保护 GET 的匿名 401 JSON。登录后的读写流程另用测试账号核对。

   ```sh
   npm run check:https -- https://team.example.org/mini/api --v02
   ```

5. 在微信公众平台登记本队域名为 `request`、`uploadFile` 和 `downloadFile` 合法域名。填入对应的 API 地址与 AppID，上传体验版。用本队测试账号真机验证登录、考勤和所用的上传下载功能后，再提交正式版。体验版可连接独立测试后端。

## 许可证

MIT 许可证允许各队自行部署、修改和再分发。分发时保留版权和许可声明。随附的微信 TypeScript 类型定义保留腾讯的原始许可声明。[LICENSE](LICENSE)
